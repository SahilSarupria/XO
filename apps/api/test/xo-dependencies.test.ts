/**
 * X23 — installing an XO that depends on two others, through the API.
 *
 * "Claims desk" needs "Policy rules" (^1.0.0) and "Fraud checks" (^2.0.0), and both need "Core vocabulary". The registry holds
 * versions such that the highest "Fraud checks" needs a "Core vocabulary" that "Policy rules" cannot use, so the resolver goes back
 * and takes an older one. Installing writes a lock file; a day later, with a newer "Policy rules" published, the same install takes
 * exactly the locked versions; asked to renew the lock, it takes the newer one. A cycle is refused by name, an uninstall that would
 * leave an XO without what it needs is refused, and an install that fails part way changes nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ManifestBuilder, packBundle, type PackageBundle } from '@xo/package-sdk';
import type { DependencyDeclaration } from '@xo/types';
import { TestServer } from './test-helpers.js';

function bundle(name: string, version: string, dependencies: readonly DependencyDeclaration[] = []): PackageBundle {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const trees = {
    trees: [
      {
        id: `eligible_${name.replace(/[^a-z]/g, '_')}`,
        description: `Decide whether a case is eligible (${name} ${version})`,
        inputs: [{ name: 'score', type: 'number', description: 'the score' }],
        start: 's',
        nodes: {
          s: { type: 'branch', test: 'score >= 5', then: 'yes', else: 'no', rule: 'R1' },
          yes: { type: 'leaf', output: { eligible: true } },
          no: { type: 'leaf', output: { eligible: false } },
        },
      },
    ],
  };
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version, creatorDid: 'did:xo:author' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'testing', description: 'X23 test', scope: ['testing'], limitations: ['a test package'] })
    .setDependencies(dependencies)
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc(trees), required: true })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}
const needs = (name: string, versionRange: string, kind: DependencyDeclaration['kind'] = 'required'): DependencyDeclaration => ({
  name,
  versionRange,
  kind,
});

interface Installed {
  name: string;
  version: string;
  dependencies: { name: string; version: string; state: string }[];
  lock: { state: string; dependencies: { name: string; version: string; contentHash: string }[] };
}

async function setUp() {
  const server = await TestServer.start();
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const publish = async (b: PackageBundle) => {
    const res = await server.request('POST', `${base}/registry/packages`, Buffer.from(await packBundle(b)));
    assert.equal(res.status, 201, res.bodyText);
    return res.json<{ id: string }>().id;
  };
  const install = (packageId: string, extra: Record<string, unknown> = {}) =>
    server.request('POST', `${base}/library/installs`, { packageId, ...extra });
  const installed = async () =>
    Object.fromEntries(
      (await server.request('GET', `${base}/library/installs`))
        .json<{ installs: { name: string; version: string }[] }>()
        .installs.map((i) => [i.name, i.version]),
    );
  const uninstallAll = async () => {
    // dependents first
    for (const name of ['claims-desk', 'fraud-checks', 'policy-rules', 'core-vocabulary']) {
      const v = (await installed())[name];
      if (v !== undefined) assert.equal((await server.request('DELETE', `${base}/library/installs/${name}/${v}`)).status, 200);
    }
  };
  return { server, base, publish, install, installed, uninstallAll };
}

test('X23: an XO that needs two others installs them at versions that all fit, writes a lock, and installs identically later', async () => {
  const { server, base, publish, install, installed, uninstallAll } = await setUp();
  try {
    await publish(bundle('core-vocabulary', '1.4.0'));
    await publish(bundle('core-vocabulary', '2.0.0'));
    await publish(bundle('policy-rules', '1.0.0', [needs('core-vocabulary', '^1.0.0')]));
    await publish(bundle('fraud-checks', '2.1.0', [needs('core-vocabulary', '^2.0.0')]));
    await publish(bundle('fraud-checks', '2.0.0', [needs('core-vocabulary', '^1.2.0')]));
    const desk = await publish(
      bundle('claims-desk', '1.0.0', [
        needs('policy-rules', '^1.0.0'),
        needs('fraud-checks', '^2.0.0'),
        needs('weather-feed', '^1.0.0', 'optional'),
      ]),
    );

    // what it would bring, before anything is installed
    const preview = (await server.request('POST', `${base}/library/installs/preview`, { packageId: desk })).json<{
      dependencies: { name: string; version: string; state: string }[];
      skippedOptional: { name: string }[];
      lock: { state: string };
    }>();
    assert.deepEqual(
      preview.dependencies.map((d) => [d.name, d.version, d.state]),
      [
        ['core-vocabulary', '1.4.0', 'to_install'],
        ['fraud-checks', '2.0.0', 'to_install'],
        ['policy-rules', '1.0.0', 'to_install'],
      ],
    );
    assert.deepEqual(
      preview.skippedOptional.map((s) => s.name),
      ['weather-feed'],
    );
    assert.equal(preview.lock.state, 'written');
    assert.deepEqual(await installed(), {}, 'a preview installs nothing');

    const first = await install(desk);
    assert.equal(first.status, 201, first.bodyText);
    const body = first.json<Installed>();
    assert.equal(body.name, 'claims-desk');
    assert.equal(body.lock.state, 'written');
    assert.deepEqual(
      body.dependencies.map((d) => d.state),
      ['installed_now', 'installed_now', 'installed_now'],
    );
    assert.deepEqual(await installed(), {
      'claims-desk': '1.0.0',
      'core-vocabulary': '1.4.0',
      'fraud-checks': '2.0.0',
      'policy-rules': '1.0.0',
    });
    const lockHashes = body.lock.dependencies.map((d) => `${d.name}@${d.version}:${d.contentHash}`);

    // a day later: a newer Policy rules is published; the same install takes exactly what the lock names
    await publish(bundle('policy-rules', '1.1.0', [needs('core-vocabulary', '^1.0.0')]));
    await uninstallAll();
    const again = await install(desk);
    assert.equal(again.status, 201, again.bodyText);
    const second = again.json<Installed>();
    assert.equal(second.lock.state, 'followed');
    assert.deepEqual(
      second.lock.dependencies.map((d) => `${d.name}@${d.version}:${d.contentHash}`),
      lockHashes,
      'the same packages, byte for byte',
    );
    assert.equal((await installed())['policy-rules'], '1.0.0');

    // renewing the lock on purpose resolves afresh: the newest versions that all fit
    await uninstallAll();
    const renewed = (await install(desk, { relock: true })).json<Installed>();
    assert.equal(renewed.lock.state, 'renewed');
    assert.equal((await installed())['policy-rules'], '1.1.0');
    assert.equal((await installed())['core-vocabulary'], '1.4.0');

    // an XO another one needs is not uninstalled by mistake
    const refused = await server.request('DELETE', `${base}/library/installs/core-vocabulary/1.4.0`);
    assert.equal(refused.status, 412);
    assert.equal(
      refused.json<{ error: { message: string } }>().error.message,
      'core-vocabulary 1.4.0 is needed by fraud-checks 2.0.0 and policy-rules 1.1.0: uninstall those first',
    );
    // installing it again is a no-op for what is already there
    const repeat = (await install(desk, { force: true })).json<Installed>();
    assert.ok(repeat.dependencies.every((d) => d.state === 'already_installed'));

    // an install that fails part way changes nothing: here the XO itself is already installed (and not forced), after its
    // dependencies, removed with force, were put back; they are taken out again
    for (const [n, v] of [
      ['fraud-checks', '2.0.0'],
      ['policy-rules', '1.1.0'],
      ['core-vocabulary', '1.4.0'],
    ])
      assert.equal((await server.request('DELETE', `${base}/library/installs/${n}/${v}?force=true`)).status, 200);
    const partway = await install(desk);
    assert.equal(partway.status, 409, partway.bodyText);
    assert.deepEqual(await installed(), { 'claims-desk': '1.0.0' });
  } finally {
    await server.stop();
  }
});

test('X23: a cycle is refused by name; what is installed already constrains the choice; an unknown dependency is named', async () => {
  const { server, publish, install, installed } = await setUp();
  try {
    await publish(bundle('loop-a', '1.0.0', [needs('loop-b', '^1.0.0')]));
    await publish(bundle('loop-b', '1.0.0', [needs('loop-a', '^1.0.0')]));
    const root = await publish(bundle('loop-root', '1.0.0', [needs('loop-a', '^1.0.0')]));
    const cycle = await install(root);
    assert.equal(cycle.status, 409);
    assert.match(cycle.bodyText, /cycle/i);
    assert.match(cycle.bodyText, /loop-a -> loop-b -> loop-a/);
    assert.deepEqual(await installed(), {});

    // an installed XO needs core-vocabulary ^1: a new XO is given a 1.x, never the 2.0 that would break the first
    await publish(bundle('core-vocabulary', '1.4.0'));
    await publish(bundle('core-vocabulary', '2.0.0'));
    const first = await publish(bundle('policy-rules', '1.0.0', [needs('core-vocabulary', '^1.0.0')]));
    assert.equal((await install(first)).status, 201);
    const second = await publish(bundle('glossary', '1.0.0', [needs('core-vocabulary', '>=1.0.0')]));
    const r = (await install(second)).json<Installed>();
    assert.deepEqual(
      r.dependencies.map((d) => [d.name, d.version, d.state]),
      [['core-vocabulary', '1.4.0', 'already_installed']],
    );
    const breaking = await publish(bundle('modern-desk', '1.0.0', [needs('core-vocabulary', '^2.0.0')]));
    const refused = await install(breaking);
    assert.equal(refused.status, 409);
    assert.match(refused.json<{ error: { message: string } }>().error.message, /"policy-rules" requires "core-vocabulary@\^1\.0\.0"/);
    assert.equal((await installed())['core-vocabulary'], '1.4.0');

    // a dependency that is refused (here: a version nothing can install, as its archive was never kept) leaves nothing behind
    const missing = await publish(bundle('needs-unknown', '1.0.0', [needs('nowhere-to-be-found', '^1.0.0')]));
    const unresolved = await install(missing);
    assert.equal(unresolved.status, 422);
    assert.match(unresolved.json<{ error: { message: string } }>().error.message, /No package named "nowhere-to-be-found"/);
  } finally {
    await server.stop();
  }
});
