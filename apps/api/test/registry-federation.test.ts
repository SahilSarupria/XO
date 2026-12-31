/**
 * X20 — the protocol beyond one registry (XO_PROTOCOL §4, §8, §9): a second registry mirrors and verifies packages from the first,
 * and a conformance suite passes for each role.
 *
 * Instance A hosts Acme's catalogue with two XOs. On instance B, Mirror Co's catalogue mirrors Acme's: it reads Acme's index, works
 * out what it lacks by Merkle root alone, fetches each archive, checks it and keeps it byte for byte (so its signatures and id are
 * Acme's), and records where it came from. A second sync fetches nothing; a new version at Acme is the only thing the next sync
 * fetches; a version Mirror Co already holds with other content is refused, never overwritten; a source that serves an archive other
 * than the one it lists is refused. Discovery names the protocol, its versions, the public catalogues and their federation peers.
 * The Registry suite passes against both catalogues (from B's Library, and with a publish token, immutability too); the
 * Distribution, Loader and Benchmark Engine suites pass on each instance.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ManifestBuilder, packBundle, type PackageBundle } from '@xo/package-sdk';
import { checkRegistry, type RoleReport } from '@xo/conformance';
import { TestServer, withTempDir } from './test-helpers.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
function bundle(name: string, version: string, text: string): PackageBundle {
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version, creatorDid: 'did:xo:acme' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'testing', description: `${name} ${version}`, scope: ['testing'], limitations: ['a test package'] })
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: `decide_${name.replace(/[^a-z]/g, '_')}`,
            description: text,
            inputs: [{ name: 'score', type: 'number', description: 'the score' }],
            start: 's',
            nodes: {
              s: { type: 'branch', test: 'score >= 5', then: 'y', else: 'n', rule: 'R1' },
              y: { type: 'leaf', output: { ok: true } },
              n: { type: 'leaf', output: { ok: false } },
            },
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}
const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
type Report = {
  listed: number;
  fetched: { name: string; version: string }[];
  already: number;
  refused: { name: string; why: string }[];
  remaining: number;
};

test('X20: a second registry mirrors and verifies packages from the first, and a conformance suite passes for each role', async () => {
  await withTempDir('xo-x20-', async (dir) => {
    const a = await TestServer.start({
      workspaceDataDir: join(dir, 'a'),
      env: { XO_REGISTRY_HOSTING: 'on', XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_REGISTRY_HOSTING: 'on', XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    try {
      const catalogueOn = async (server: TestServer, name: string) => {
        const org = (await server.request('POST', '/organizations', { name })).json<{ orgId: string }>().orgId;
        const tok = async (scope: string) =>
          (await server.request('POST', `/organizations/${org}/registry/tokens`, { scope, label: `${scope} token` })).json<{
            secret: string;
          }>().secret;
        return { org, url: `${server.baseUrl}/registry/v1/catalogues/${org}`, read: await tok('read'), publish: await tok('publish') };
      };
      const acme = await catalogueOn(a, 'Acme');
      const mirror = await catalogueOn(b, 'Mirror Co');
      const put = async (url: string, token: string, bnd: PackageBundle) => {
        const r = await fetch(`${url}/packages`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
          body: await packBundle(bnd),
        });
        const text = await r.text();
        assert.equal(r.status, 201, text);
        return (JSON.parse(text) as { package: { id: string } }).package.id;
      };
      const core = await put(acme.url, acme.publish, bundle('core-vocabulary', '1.0.0', 'Acme core'));
      const desk = await put(acme.url, acme.publish, bundle('deal-desk', '1.0.0', 'Acme deal desk'));
      // Mirror Co already holds its own deal-desk 2.0.0; Acme will publish a different 2.0.0 later
      await put(mirror.url, mirror.publish, bundle('deal-desk', '2.0.0', 'Mirror Co’s own deal desk'));

      // ---- the index a mirror diffs against
      const index = (await fetch(`${acme.url}/index`, { headers: { authorization: `Bearer ${acme.read}` } }).then((r) => r.json())) as {
        roots: { id: string; name: string; version: string }[];
      };
      assert.deepEqual(new Set(index.roots.map((r) => r.id)), new Set([core, desk]));

      // ---- Mirror Co mirrors Acme
      const bad = await b.request('POST', `/organizations/${mirror.org}/registry/mirrors`, {
        url: `${acme.url}`,
        token: 'xoreg_wrongwrongwrongwrongwrongwrong',
      });
      assert.equal(bad.status, 412, 'a wrong token is said now, not at the first sync');
      const added = await b.request('POST', `/organizations/${mirror.org}/registry/mirrors`, { url: `${acme.url}/`, token: acme.read });
      assert.equal(added.status, 201, added.bodyText);
      const m = added.json<{ mirror: { mirrorId: string; name: string; withToken: boolean } }>().mirror;
      assert.equal(m.name, 'Acme');
      assert.ok(!added.bodyText.includes(acme.read), 'the source token is never shown again');
      const sync = async () => {
        const r = await b.request('POST', `/organizations/${mirror.org}/registry/mirrors/${m.mirrorId}/sync`, {});
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ report: Report }>().report;
      };
      let report = await sync();
      assert.deepEqual([report.listed, report.fetched.length, report.already, report.refused.length, report.remaining], [2, 2, 0, 0, 0]);
      // kept byte for byte: the same archive, so the same id and the original signatures
      for (const id of [core, desk]) {
        const from = new Uint8Array(
          await (
            await fetch(`${acme.url}/archives/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${acme.read}` } })
          ).arrayBuffer(),
        );
        const here = new Uint8Array(
          await (
            await fetch(`${mirror.url}/archives/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${mirror.read}` } })
          ).arrayBuffer(),
        );
        assert.deepEqual(here, from);
      }
      const listed = (await fetch(`${mirror.url}/packages`, { headers: { authorization: `Bearer ${mirror.read}` } }).then((r) =>
        r.json(),
      )) as {
        packages: { id: string; name: string; mirroredFrom?: string }[];
      };
      assert.equal(listed.packages.find((p) => p.id === desk)!.mirroredFrom, acme.url, 'where it came from is shown');
      assert.equal(listed.packages.find((p) => p.name === 'deal-desk' && p.id !== desk)!.mirroredFrom, undefined);

      // nothing new: nothing fetched
      report = await sync();
      assert.deepEqual([report.fetched.length, report.already], [0, 2]);
      // a new version at Acme is the only thing fetched; Acme's 2.0.0 clashes with Mirror Co's own and is refused, never overwritten
      await put(acme.url, acme.publish, bundle('core-vocabulary', '1.1.0', 'Acme core, newer'));
      await put(acme.url, acme.publish, bundle('deal-desk', '2.0.0', 'Acme deal desk 2'));
      report = await sync();
      assert.deepEqual(
        report.fetched.map((f) => `${f.name} ${f.version}`),
        ['core-vocabulary 1.1.0'],
      );
      assert.equal(report.refused.length, 1);
      assert.match(report.refused[0]!.why, /deal-desk 2\.0\.0 is already in this catalogue with other content/);
      const status = (await b.request('GET', `/organizations/${mirror.org}/registry/mirrors`)).json<{ mirrors: { lastSync: Report }[] }>();
      assert.equal(status.mirrors[0]!.lastSync.fetched.length, 1);

      // ---- a source that serves an archive other than the one it lists is refused
      const honestArchive = await packBundle(bundle('liar-xo', '1.0.0', 'what the liar serves'));
      const listedId = `sha256:${'7'.repeat(64)}`;
      const liar = createServer((req, res) => {
        const path = (req.url ?? '').split('?')[0]!;
        res.setHeader('content-type', 'application/json');
        if (path.endsWith('/catalogues/org_liar'))
          return res.end(JSON.stringify({ protocol: 'xo-registry/1', name: 'Liar', visibility: 'public' }));
        if (path.endsWith('/index')) return res.end(JSON.stringify({ roots: [{ id: listedId, name: 'liar-xo', version: '1.0.0' }] }));
        if (path.includes('/archives/')) {
          res.setHeader('content-type', 'application/vnd.xo.package');
          return res.end(Buffer.from(honestArchive));
        }
        res.statusCode = 404;
        res.end('{}');
      });
      await new Promise<void>((r) => liar.listen(0, '127.0.0.1', () => r()));
      try {
        const port = (liar.address() as { port: number }).port;
        const lm = await b.request('POST', `/organizations/${mirror.org}/registry/mirrors`, {
          url: `http://127.0.0.1:${port}/registry/v1/catalogues/org_liar`,
        });
        assert.equal(lm.status, 201, lm.bodyText);
        const lr = await b.request(
          'POST',
          `/organizations/${mirror.org}/registry/mirrors/${lm.json<{ mirror: { mirrorId: string } }>().mirror.mirrorId}/sync`,
          {},
        );
        const lrep = lr.json<{ report: Report }>().report;
        assert.equal(lrep.fetched.length, 0);
        assert.match(lrep.refused[0]!.why, /not the package the source listed/);
      } finally {
        await new Promise<void>((r) => liar.close(() => r()));
      }
      const itself = await b.request('POST', `/organizations/${mirror.org}/registry/mirrors`, { url: mirror.url, token: mirror.read });
      assert.equal(itself.status, 400);
      assert.match(itself.bodyText, /does not mirror itself/);

      // ---- discovery: the protocol, its versions, the public catalogues and their federation peers
      await b.request('PUT', `/organizations/${mirror.org}/registry`, { visibility: 'public' });
      const peers = await b.request('PUT', `/organizations/${mirror.org}/registry/peers`, { peers: [acme.url, `${acme.url}/`] });
      assert.equal(peers.status, 200, peers.bodyText);
      assert.deepEqual(peers.json<{ peers: string[] }>().peers, [acme.url]);
      const info = (await fetch(`${b.baseUrl}/registry/v1/info`).then((r) => r.json())) as {
        protocol: string;
        specVersions: string[];
        catalogues: { id: string; name: string }[];
        peers: string[];
      };
      assert.equal(info.protocol, 'xo-registry/1');
      assert.deepEqual(info.specVersions, ['1.0']);
      assert.deepEqual(
        info.catalogues.map((c) => c.name),
        ['Mirror Co'],
        'only public catalogues are listed',
      );
      assert.deepEqual(info.peers, [acme.url]);

      // ---- conformance: the Registry suite against both catalogues ...
      const passed = (r: RoleReport) =>
        assert.equal(
          r.passed,
          true,
          JSON.stringify(
            r.checks.filter((c) => !c.ok),
            null,
            2,
          ),
        );
      const ws = (await b.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const conn = await b.request('POST', `/workspaces/${ws}/hosted-registries`, { url: acme.url, token: acme.read });
      const registryId = conn.json<{ registry: { registryId: string } }>().registry.registryId;
      const fromLibrary = await b.request('POST', `/workspaces/${ws}/hosted-registries/${registryId}/conformance`, {});
      assert.equal(fromLibrary.status, 200, fromLibrary.bodyText);
      const acmeReport = fromLibrary.json<{ report: RoleReport }>().report;
      passed(acmeReport);
      assert.ok(
        acmeReport.checks.some((c) => c.id === 'registry.private' && c.ok && c.skipped === undefined),
        'Acme is private: anonymous reads refused',
      );
      const mirrorReport = await checkRegistry({ catalogueUrl: mirror.url, token: mirror.read, publishToken: mirror.publish });
      passed(mirrorReport);
      assert.equal(mirrorReport.checks.find((c) => c.id === 'registry.immutable')!.skipped, undefined, 'immutability was checked');
      assert.match(mirrorReport.checks.find((c) => c.id === 'registry.integrity')!.detail, /4 archive\(s\) verified/);

      // ... and the Distribution, Loader and Benchmark Engine suites on each instance
      for (const server of [a, b]) {
        const self = (await fetch(`${server.baseUrl}/registry/v1/conformance`).then((r) => r.json())) as {
          suite: string;
          roles: { registry: { implemented: boolean }; distribution: RoleReport; loader: RoleReport; benchmark: RoleReport };
        };
        assert.equal(self.suite, 'xo-conformance/1');
        assert.equal(self.roles.registry.implemented, true);
        passed(self.roles.distribution);
        passed(self.roles.loader);
        passed(self.roles.benchmark);
      }

      // the audit log
      const events = (await b.request('GET', `/organizations/${mirror.org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of ['registry.mirror_added', 'registry.mirror_synced', 'registry.peers_set']) assert.ok(events.includes(e), e);
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
