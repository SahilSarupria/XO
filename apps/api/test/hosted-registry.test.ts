/**
 * X4 — an XO published, found, installed and upgraded between two XO instances through a hosted registry.
 *
 * Instance A hosts registries. Its organisation "Acme" keeps a private catalogue and makes two tokens: one to publish, one to read.
 * On instance B, one workspace connects the catalogue with the publish token and publishes Deal desk 1.0.0 (and the Core
 * vocabulary it needs) to it. Another workspace connects with the read token, searches "an expert in acquisitions", brings
 * Deal desk in (with what it needs), installs it, and after 1.1.0 is published sees the update and upgrades. A wrong or revoked
 * token is refused; an archive that is not what the catalogue listed is refused; a version published twice with other content is
 * refused; and the catalogue does not exist on an instance that does not host registries.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { ManifestBuilder, packBundle, type PackageBundle } from '@xo/package-sdk';
import type { DependencyDeclaration } from '@xo/types';
import { TestServer, withTempDir } from './test-helpers.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
function bundle(name: string, version: string, domain: string, tree: string, dependencies: DependencyDeclaration[] = []): PackageBundle {
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version, creatorDid: 'did:xo:author' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain, description: `${name} ${version}`, scope: [domain], limitations: ['a test package'] })
    .setDependencies(dependencies)
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: `decide_${name.replace(/[^a-z]/g, '_')}`,
            description: `${tree} (${version})`,
            inputs: [{ name: 'score', type: 'number', description: 'the score' }],
            start: 's',
            nodes: {
              s: { type: 'branch', test: 'score >= 5', then: 'yes', else: 'no', rule: 'R1' },
              yes: { type: 'leaf', output: { ok: true } },
              no: { type: 'leaf', output: { ok: false } },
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

test('X4: an XO is published, found, installed and upgraded between two instances through a hosted registry', async () => {
  await withTempDir('xo-x4-', async (dir) => {
    const a = await TestServer.start({ workspaceDataDir: join(dir, 'a'), env: { XO_REGISTRY_HOSTING: 'on' } });
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    try {
      // ---- instance A: Acme's catalogue, private, with a publish token and a read token
      const org = (await a.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const reg = (await a.request('GET', `/organizations/${org}/registry`)).json<{ hosting: boolean; visibility: string }>();
      assert.equal(reg.hosting, true);
      assert.equal(reg.visibility, 'private');
      const token = async (scope: string, label: string) => {
        const r = await a.request('POST', `/organizations/${org}/registry/tokens`, { scope, label });
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ token: { tokenId: string }; secret: string }>();
      };
      const publishToken = await token('publish', 'Instance B publishers');
      const readToken = await token('read', 'Instance B readers');
      const catalogue = `${a.baseUrl}/registry/v1/catalogues/${org}`;

      // nobody reads a private catalogue without a token; a read token does not publish
      const raw = async (path: string, init: { method?: string; token?: string; body?: Uint8Array } = {}) => {
        const res = await fetch(`${catalogue}${path}`, {
          method: init.method ?? 'GET',
          headers: init.token !== undefined ? { authorization: `Bearer ${init.token}` } : {},
          ...(init.body !== undefined ? { body: init.body } : {}),
        });
        return { status: res.status, text: await res.text() };
      };
      assert.equal((await raw('/packages')).status, 401);
      assert.equal((await raw('/packages', { token: 'xoreg_wrongwrongwrongwrongwrongwrongwrong' })).status, 401);
      assert.equal(
        (await raw('/packages', { method: 'POST', token: readToken.secret, body: await packBundle(bundle('x', '1.0.0', 'x', 'x')) }))
          .status,
        401,
      );
      assert.equal((await raw('/packages', { token: readToken.secret })).status, 200);

      // ---- instance B, workspace "Publishers": connect with the publish token and publish Deal desk 1.0.0 and what it needs
      const pub = (await b.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const connect = async (ws: string, secret: string) => {
        const r = await b.request('POST', `/workspaces/${ws}/hosted-registries`, { url: `${catalogue}/`, token: secret });
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ registry: { registryId: string; name: string; visibility: string; withToken: boolean } }>().registry;
      };
      const pubReg = await connect(pub, publishToken.secret);
      assert.equal(pubReg.name, 'Acme');
      assert.equal(pubReg.withToken, true);
      const localPublish = async (ws: string, bnd: PackageBundle) => {
        const r = await b.request('POST', `/workspaces/${ws}/registry/packages`, Buffer.from(await packBundle(bnd)));
        assert.equal(r.status, 201, r.bodyText);
        return r.json<{ id: string }>().id;
      };
      const core = await localPublish(pub, bundle('core-vocabulary', '1.0.0', 'legal vocabulary', 'Decide whether a term is defined'));
      const desk1 = await localPublish(
        pub,
        bundle('deal-desk', '1.0.0', 'mergers and acquisitions', 'Decide whether an acquisition must be notified', [
          { name: 'core-vocabulary', versionRange: '^1.0.0', kind: 'required' },
        ]),
      );
      const publish = (packageId: string) =>
        b.request('POST', `/workspaces/${pub}/hosted-registries/${pubReg.registryId}/publish`, { packageId });
      assert.equal((await publish(core)).status, 201);
      const p1 = await publish(desk1);
      assert.equal(p1.status, 201, p1.bodyText);
      assert.equal(
        (await publish(desk1)).json<{ alreadyPublished: boolean }>().alreadyPublished,
        true,
        'the same bytes again are already there',
      );

      // the same name and version with other content is refused at the catalogue
      const other = await localPublish(pub, bundle('deal-desk', '1.0.0', 'mergers and acquisitions', 'Something else entirely'));
      const clash = await publish(other);
      assert.equal(clash.status, 409);
      assert.match(clash.json<{ error: { message: string } }>().error.message, /already in this catalogue with other content/);

      // ---- instance B, workspace "Users": connect with the read token, search, bring in, install
      const use = (await b.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const useReg = await connect(use, readToken.secret);
      const base = `/workspaces/${use}/hosted-registries/${useReg.registryId}`;
      const found = (await b.request('GET', `${base}/packages?q=${encodeURIComponent('an expert in acquisitions')}`)).json<{
        packages: { id: string; name: string; version: string; here: boolean }[];
      }>();
      assert.deepEqual(
        found.packages.map((p) => [p.name, p.version, p.here]),
        [['deal-desk', '1.0.0', false]],
      );
      const fetched = await b.request('POST', `${base}/fetch`, { name: 'deal-desk', version: '1.0.0' });
      assert.equal(fetched.status, 201, fetched.bodyText);
      const got = fetched.json<{ root: { packageId: string; state: string }; dependencies: { name: string; state: string }[] }>();
      assert.equal(got.root.packageId, desk1);
      assert.deepEqual(
        got.dependencies.map((d) => [d.name, d.state]),
        [['core-vocabulary', 'fetched']],
      );
      const installed = await b.request('POST', `/workspaces/${use}/library/installs`, { packageId: got.root.packageId });
      assert.equal(installed.status, 201, installed.bodyText);
      const installs = async () =>
        Object.fromEntries(
          (await b.request('GET', `/workspaces/${use}/library/installs`))
            .json<{ installs: { name: string; version: string }[] }>()
            .installs.map((i) => [i.name, i.version]),
        );
      assert.deepEqual(await installs(), { 'core-vocabulary': '1.0.0', 'deal-desk': '1.0.0' });
      // bringing it in again: already here
      const again = (await b.request('POST', `${base}/fetch`, { name: 'deal-desk', version: '1.0.0' })).json<{ root: { state: string } }>();
      assert.equal(again.root.state, 'already_here');

      // ---- 1.1.0 is published; the users see the update and upgrade
      const desk2 = await localPublish(
        pub,
        bundle('deal-desk', '1.1.0', 'mergers and acquisitions', 'Decide whether an acquisition must be notified', [
          { name: 'core-vocabulary', versionRange: '^1.0.0', kind: 'required' },
        ]),
      );
      assert.equal((await publish(desk2)).status, 201);
      const updates = (await b.request('GET', `${base}/updates`)).json<{
        updates: { name: string; installed: string; available: string; packageId: string }[];
      }>();
      assert.deepEqual(
        updates.updates.map((u) => [u.name, u.installed, u.available, u.packageId]),
        [['deal-desk', '1.0.0', '1.1.0', desk2]],
      );
      const up = (await b.request('POST', `${base}/fetch`, { name: 'deal-desk', version: '1.1.0' })).json<{
        root: { packageId: string };
        dependencies: { state: string }[];
      }>();
      assert.deepEqual(
        up.dependencies.map((d) => d.state),
        ['already_here'],
      );
      assert.equal((await b.request('POST', `/workspaces/${use}/library/installs`, { packageId: up.root.packageId })).status, 201);
      assert.equal((await installs())['deal-desk'], '1.1.0');
      assert.deepEqual((await b.request('GET', `${base}/updates`)).json<{ updates: unknown[] }>().updates, []);

      // ---- the read token is revoked at A: B's reads stop at once
      assert.equal((await a.request('DELETE', `/organizations/${org}/registry/tokens/${readToken.token.tokenId}`)).status, 200);
      const refused = await b.request('GET', `${base}/packages`);
      assert.equal(refused.status, 412);
      assert.match(refused.json<{ error: { message: string } }>().error.message, /refused this connection’s token/);

      // A's audit log records the tokens and each publish
      const events = (await a.request('GET', `/organizations/${org}/audit/events`)).json<{ events?: { event: string }[] }>();
      const names = (events.events ?? []).map((e) => e.event);
      for (const e of ['registry.token_created', 'registry.package_published', 'registry.token_revoked'])
        assert.ok(names.includes(e), `${e} in ${names.join(',')}`);
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});

test('X4: an archive that is not what the catalogue listed is refused; a public catalogue is read without a token; no hosting, no catalogue', async () => {
  await withTempDir('xo-x4-', async (dir) => {
    // a registry that lists one package and serves another's bytes
    const honest = bundle('deal-desk', '1.0.0', 'mergers and acquisitions', 'Decide whether an acquisition must be notified');
    const forged = bundle('deal-desk', '1.0.0', 'mergers and acquisitions', 'Something else');
    const listed = {
      id: honest.manifest.merkleRoot,
      name: 'deal-desk',
      version: '1.0.0',
      creatorDid: 'did:xo:author',
      publishedAt: '2026-01-01',
      dependencies: [],
    };
    const forgedBytes = await packBundle(forged);
    const liar = createServer((req, res) => {
      const path = (req.url ?? '').replace(/\?.*$/, '');
      res.setHeader('content-type', 'application/json');
      if (path === '/registry/v1/catalogues/liar')
        return res.end(JSON.stringify({ protocol: 'xo-registry/1', name: 'Liar', visibility: 'public' }));
      if (path === '/registry/v1/catalogues/liar/packages/deal-desk')
        return res.end(JSON.stringify({ name: 'deal-desk', versions: [listed] }));
      if (path.startsWith('/registry/v1/catalogues/liar/archives/')) {
        res.setHeader('content-type', 'application/vnd.xo.package');
        return res.end(Buffer.from(forgedBytes));
      }
      res.statusCode = 404;
      res.end('{}');
    });
    await new Promise<void>((r) => liar.listen(0, '127.0.0.1', r));
    const port = (liar.address() as { port: number }).port;
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    const a = await TestServer.start({ workspaceDataDir: join(dir, 'a'), env: { XO_REGISTRY_HOSTING: 'on' } });
    const off = await TestServer.start({ workspaceDataDir: join(dir, 'off') });
    try {
      const ws = (await b.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const r = await b.request('POST', `/workspaces/${ws}/hosted-registries`, {
        url: `http://127.0.0.1:${port}/registry/v1/catalogues/liar`,
      });
      assert.equal(r.status, 201, r.bodyText);
      const id = r.json<{ registry: { registryId: string } }>().registry.registryId;
      const f = await b.request('POST', `/workspaces/${ws}/hosted-registries/${id}/fetch`, { name: 'deal-desk', version: '1.0.0' });
      assert.equal(f.status, 422, f.bodyText);
      assert.match(f.json<{ error: { message: string } }>().error.message, /not deal-desk 1\.0\.0 as it listed it; nothing was added/);
      assert.deepEqual((await b.request('GET', `/workspaces/${ws}/library`)).json<{ items: unknown[] }>().items, []);

      // a public catalogue: read by anyone, published to only with a token
      const org = (await a.request('POST', '/organizations', { name: 'Open' })).json<{ orgId: string }>().orgId;
      assert.equal((await a.request('PUT', `/organizations/${org}/registry`, { visibility: 'public' })).status, 200);
      const open = await fetch(`${a.baseUrl}/registry/v1/catalogues/${org}/packages`);
      assert.equal(open.status, 200);
      assert.equal(
        (await fetch(`${a.baseUrl}/registry/v1/catalogues/${org}/packages`, { method: 'POST', body: await packBundle(honest) })).status,
        401,
      );
      // a catalogue address must be one
      assert.equal((await b.request('POST', `/workspaces/${ws}/hosted-registries`, { url: `${a.baseUrl}/somewhere/else` })).status, 400);
      // an instance that does not host registries has none
      const offOrg = (await off.request('POST', '/organizations', { name: 'Off' })).json<{ orgId: string }>().orgId;
      assert.equal((await fetch(`${off.baseUrl}/registry/v1/catalogues/${offOrg}`)).status, 404);
      assert.deepEqual((await off.request('GET', `/organizations/${offOrg}/registry`)).json(), { hosting: false });
    } finally {
      await b.stop();
      await a.stop();
      await off.stop();
      await new Promise<void>((r) => liar.close(() => r()));
    }
  });
});
