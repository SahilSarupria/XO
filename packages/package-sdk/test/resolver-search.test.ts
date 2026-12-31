import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DependencyDeclaration, XoManifest } from '@xo/types';
import { resolveDependencies } from '../src/resolver/resolver.js';
import { searchResolution } from '../src/resolver/search.js';
import type { ManifestLookup } from '../src/resolver/dependency-graph.js';
import { buildSampleManifest } from './fixtures.js';

const req = (name: string, versionRange: string, kind: DependencyDeclaration['kind'] = 'required'): DependencyDeclaration => ({
  name,
  versionRange,
  kind,
});
const m = (name: string, version: string, ...dependencies: DependencyDeclaration[]) => buildSampleManifest({ name, version, dependencies });
function registry(all: readonly XoManifest[]): ManifestLookup & { calls: string[] } {
  const calls: string[] = [];
  const f = async (name: string) => {
    calls.push(name);
    return all.filter((x) => x.name === name);
  };
  return Object.assign(f, { calls });
}
const versions = (r: { resolved: readonly { name: string; version: string }[] }) =>
  Object.fromEntries(r.resolved.map((x) => [x.name, x.version]));

test('X23: when the highest version of one package rules out every version of another, the earlier choice is revisited', async () => {
  const lookup = registry([
    m('a', '1.1.0', req('c', '^2.0.0')),
    m('a', '1.0.0', req('c', '^1.0.0')),
    m('b', '1.0.0', req('c', '^1.0.0')),
    m('c', '1.5.0'),
    m('c', '2.0.0'),
  ]);
  const root = m('root', '1.0.0', req('a', '^1.0.0'), req('b', '^1.0.0'));
  const r = await resolveDependencies(root, lookup);
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  assert.deepEqual(versions(r.value), { a: '1.0.0', b: '1.0.0', c: '1.5.0' });
  assert.deepEqual(r.value.installOrder, ['c', 'a', 'b'], 'each package after what it needs');
  assert.equal(new Set(lookup.calls).size, lookup.calls.length, 'each name is looked up once');
});

test('X23: a cycle is refused by name, and avoided when an older version breaks it', async () => {
  const cyclic = registry([m('a', '2.0.0', req('b', '^1.0.0')), m('b', '1.0.0', req('a', '^2.0.0'))]);
  const refused = await resolveDependencies(m('root', '1.0.0', req('a', '^2.0.0')), cyclic);
  assert.equal(refused.ok, false);
  if (!refused.ok) {
    assert.equal(refused.error.code, 'XO_PACKAGE_DEPENDENCY_CYCLE');
    assert.match(refused.error.message, /a -> b -> a/);
  }
  const avoidable = registry([m('a', '2.0.0', req('b', '^1.0.0')), m('a', '1.9.0'), m('b', '1.0.0', req('a', '^2.0.0'))]);
  const avoided = await resolveDependencies(m('root', '1.0.0', req('a', '>=1.0.0')), avoidable);
  assert.ok(avoided.ok);
  assert.deepEqual(versions(avoided.value), { a: '1.9.0' });
  // a package that needs the XO being installed is a cycle too
  const back = await resolveDependencies(m('root', '1.0.0', req('a', '^1.0.0')), registry([m('a', '1.0.0', req('root', '^1.0.0'))]));
  assert.equal(!back.ok && back.error.code, 'XO_PACKAGE_DEPENDENCY_CYCLE');
});

test('X23: what is already installed constrains the choice, so installing one XO never breaks another', async () => {
  const lookup = registry([m('c', '1.4.0'), m('c', '2.0.0')]);
  const root = m('root', '1.0.0', req('c', '>=1.0.0'));
  const free = await resolveDependencies(root, lookup);
  assert.equal(free.ok && versions(free.value)['c'], '2.0.0');
  const kept = await resolveDependencies(root, lookup, { constraints: [{ requester: 'other@1.0.0', name: 'c', versionRange: '^1.0.0' }] });
  assert.equal(kept.ok && versions(kept.value)['c'], '1.4.0');
  const impossible = await resolveDependencies(m('root', '1.0.0', req('c', '^2.0.0')), lookup, {
    constraints: [{ requester: 'other@1.0.0', name: 'c', versionRange: '^1.0.0' }],
  });
  assert.equal(impossible.ok, false);
  if (!impossible.ok) assert.match(impossible.error.message, /"other" requires "c@\^1\.0\.0"/);
  const rootBreaks = await resolveDependencies(m('root', '2.0.0'), lookup, {
    constraints: [{ requester: 'other@1.0.0', name: 'root', versionRange: '^1.0.0' }],
  });
  assert.equal(!rootBreaks.ok && rootBreaks.error.code, 'XO_PACKAGE_DEPENDENCY_CONFLICT');
});

test('X23: a lock file pins exact versions; a version it names that is gone, or a need it does not name, is reported', async () => {
  const lookup = registry([m('c', '1.2.0'), m('c', '1.5.0'), m('d', '1.0.0')]);
  const root = m('root', '1.0.0', req('c', '^1.0.0'));
  const pinned = await resolveDependencies(root, lookup, { only: new Map([['c', '1.2.0']]) });
  assert.equal(pinned.ok && versions(pinned.value)['c'], '1.2.0');
  const gone = await resolveDependencies(root, lookup, { only: new Map([['c', '1.3.0']]) });
  assert.equal(!gone.ok && gone.error.code, 'XO_PACKAGE_LOCKFILE_STALE');
  const unnamed = await resolveDependencies(m('root', '1.0.0', req('c', '^1.0.0'), req('d', '^1.0.0')), lookup, {
    only: new Map([['c', '1.2.0']]),
  });
  assert.equal(!unnamed.ok && unnamed.error.code, 'XO_PACKAGE_LOCKFILE_STALE');
  // renewing a lock keeps what still fits
  const preferred = await resolveDependencies(root, lookup, { prefer: new Map([['c', '1.2.0']]) });
  assert.equal(preferred.ok && versions(preferred.value)['c'], '1.2.0');
});

test('X23: an optional package another one requires must fit its range too; with no version that fits, it is left out', async () => {
  const lookup = registry([m('c', '2.0.0'), m('b', '1.0.0', req('c', '^2.0.0'))]);
  const clash = await resolveDependencies(m('root', '1.0.0', req('c', '^1.0.0', 'optional'), req('b', '^1.0.0')), lookup);
  assert.equal(clash.ok, false);
  const left = await resolveDependencies(m('root', '1.0.0', req('c', '^1.0.0', 'optional')), lookup);
  assert.ok(left.ok);
  assert.deepEqual(versions(left.value), {});
  assert.deepEqual(
    left.value.skippedOptional.map((s) => [s.name, s.requestedBy]),
    [['c', 'root']],
  );
});

test('X23: the search is bounded: a graph too entangled to resolve is refused, never left running', async () => {
  // twelve packages with ten versions each, every version of each needing a version of the next that does not exist
  const all: XoManifest[] = [];
  for (let p = 0; p < 12; p++)
    for (let v = 0; v < 10; v++) all.push(m(`p${p}`, `1.${v}.0`, ...(p < 11 ? [req(`p${p + 1}`, '^1.0.0')] : [req('missing', '^9.0.0')])));
  const r = await searchResolution(m('root', '1.0.0', req('p0', '^1.0.0')), registry(all), { maxSteps: 500 });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error.message, /too entangled to resolve within 500 choices/);
});
