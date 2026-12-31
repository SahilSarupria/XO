/** The conformance suites pass against XO's own implementations and fail against broken ones, naming what failed. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unpackArchive } from '@xo/package-sdk';
import { checkDistribution, checkLoader, checkRegistry, fixtureArchive, type DistributionClient } from '../src/index.js';

const failed = (r: { checks: readonly { id: string; ok: boolean }[] }) => r.checks.filter((c) => !c.ok).map((c) => c.id);

test('the distribution and loader suites pass against XO’s own implementations', async () => {
  const d = await checkDistribution();
  assert.equal(d.passed, true, JSON.stringify(d.checks, null, 2));
  assert.deepEqual(
    d.checks.map((c) => c.id),
    [
      'distribution.verify-valid',
      'distribution.reject-corrupted',
      'distribution.reject-partial',
      'distribution.reject-tampered-component',
      'distribution.reject-forged-root',
      'distribution.offline',
    ],
  );
  const l = await checkLoader();
  assert.equal(l.passed, true, JSON.stringify(l.checks, null, 2));
  assert.equal(l.suite, 'xo-conformance/1');
});

test('a client that only unpacks, without checking hashes, fails the distribution suite', async () => {
  const careless: DistributionClient = {
    name: 'careless',
    async verify(bytes) {
      const u = await unpackArchive(bytes);
      return u.ok ? { ok: true, merkleRoot: String(u.value.manifest.merkleRoot) } : { ok: false, why: u.error.message };
    },
  };
  const r = await checkDistribution(careless);
  assert.equal(r.passed, false);
  // (a byte changed inside a compressed component usually still unpacks too: only the hash check finds it)
  assert.ok(failed(r).includes('distribution.reject-tampered-component'));
  assert.ok(failed(r).includes('distribution.reject-forged-root'));
  assert.ok(!failed(r).includes('distribution.verify-valid'));
});

/** A registry in memory: a catalogue with one package, honest or lying about its id. */
function registry(opts: { lie?: boolean; publicIndexMismatch?: boolean } = {}) {
  return async (archive: Uint8Array) => {
    const u = await unpackArchive(archive);
    if (!u.ok) throw u.error;
    const id = opts.lie === true ? `sha256:${'1'.repeat(64)}` : String(u.value.manifest.merkleRoot);
    const entry = { id, name: u.value.manifest.name, version: u.value.manifest.version, signed: false };
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });
    return async (url: string, init?: { headers?: Record<string, string> }) => {
      const path = new URL(url).pathname;
      const authed = init?.headers?.['authorization'] === 'Bearer t';
      if (path === '/registry/v1/info') return json({ protocol: 'xo-registry/1', specVersions: ['1.0'], catalogues: [], peers: [] });
      if (!authed) return json({ error: {} }, 401);
      if (path === '/registry/v1/catalogues/org_1') return json({ protocol: 'xo-registry/1', name: 'Mem', visibility: 'private' });
      if (path === '/registry/v1/catalogues/org_1/index') return json({ roots: [entry] });
      if (path === '/registry/v1/catalogues/org_1/packages') return json({ packages: opts.publicIndexMismatch === true ? [] : [entry] });
      if (
        path === `/registry/v1/catalogues/org_1/archives/${encodeURIComponent(id)}` ||
        path === `/registry/v1/catalogues/org_1/archives/${id}`
      )
        return new Response(archive, { status: 200 });
      return json({ error: {} }, 404);
    };
  };
}

test('the registry suite passes against an honest registry and names what a dishonest one gets wrong', async () => {
  const archive = await fixtureArchive();
  const honest = await checkRegistry({
    catalogueUrl: 'https://mem.example/registry/v1/catalogues/org_1',
    token: 't',
    fetch: await registry()(archive),
  });
  assert.equal(honest.passed, true, JSON.stringify(honest.checks, null, 2));
  assert.equal(honest.checks.find((c) => c.id === 'registry.immutable')!.skipped, 'no publish token given (it publishes a probe package)');
  const liar = await checkRegistry({
    catalogueUrl: 'https://mem.example/registry/v1/catalogues/org_1',
    token: 't',
    fetch: await registry({ lie: true })(archive),
  });
  assert.deepEqual(failed(liar), ['registry.integrity']);
  assert.match(liar.checks.find((c) => c.id === 'registry.integrity')!.detail, /is listed as sha256:1{64} but its root is/);
  const split = await checkRegistry({
    catalogueUrl: 'https://mem.example/registry/v1/catalogues/org_1',
    token: 't',
    fetch: await registry({ publicIndexMismatch: true })(archive),
  });
  assert.deepEqual(failed(split), ['registry.index']);
  const notCatalogue = await checkRegistry({ catalogueUrl: 'https://mem.example/somewhere' });
  assert.deepEqual(failed(notCatalogue), ['registry.address']);
});
