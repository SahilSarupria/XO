/**
 * L6 — trust across the ecosystem (XO_PROTOCOL §7.2–7.5, SPECIFICATION §8).
 *
 * Instance A hosts the "Acme Standards" catalogue. Its owner vouches for an author's and a reviewer's keys on the catalogue's trust
 * list, which A signs. An XO signed by both is published there. On instance C, a workspace that requires author and reviewer
 * signatures relies on Acme's trust list (its instance keys pinned on first use) and installs the XO: it decides, with each
 * signature shown as verified under Acme's list. A workspace that does not rely on the list is refused the same XO; one that relies
 * on it gets the same bytes another way (uploaded directly) and trusts them just the same: trust follows the keys, not the route.
 *
 * A rotated author key waits its delay. A list nobody could read again in time stops counting (fail closed) until it is read. An
 * older list is refused. The reviewer retires their key: the XO installed before keeps deciding, a new XO it signed is refused.
 * The author's key is found compromised: at C's next read (the scheduler's), the installed XO stops deciding.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManifestBuilder, packBundle, PackageSigner, PackageTrustPolicy, type PackageBundle } from '@xo/package-sdk';
import { LocalFsBlobStore } from '@xo/storage';
import type { DsseEnvelope } from '../src/compilations/attestation.js';
import { checkTrustList } from '../src/capabilities/trust-anchors.js';
import { refreshDueTrustAnchors } from '../src/workflow-controls/scheduler.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { TestServer, withTempDir } from './test-helpers.js';

const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
const keyPair = () => {
  const p = generateKeyPairSync('ed25519');
  return {
    pub: p.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: p.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};
type Key = ReturnType<typeof keyPair>;

function bundle(name: string, version = '1.0.0'): PackageBundle {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const trees = {
    trees: [
      {
        id: 'eligible',
        description: `Decide whether a case is eligible (${name})`,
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
    .setMetadata({ domain: 'testing', description: 'L6 test', scope: ['testing'], limitations: ['a test package'] })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc(trees), required: true })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}

function signed(b: PackageBundle, author: Key, reviewer: Key): PackageBundle {
  const signer = new PackageSigner();
  const entries = [
    signer.sign(b.manifest, 'did:xo:author', 'creator', author.priv, author.pub),
    signer.sign(b.manifest, 'did:xo:reviewer', 'reviewer', reviewer.priv, reviewer.pub),
  ].map((e) => ({ signerDid: e.signerDid, role: e.role, signature: e.signature }));
  return { ...b, manifest: { ...b.manifest, signatures: entries } };
}

test('L6: a catalogue vouches for signers; installations that rely on its list trust them, and stop when it revokes them', async () => {
  await withTempDir('xo-l6-', async (dir) => {
    const creds = credentials();
    const env = { XO_ALLOW_PRIVATE_SYSTEMS: 'true' };
    const workspaceStore = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'c-workspaces')));
    const a = await TestServer.start({ workspaceDataDir: join(dir, 'a'), env: { XO_REGISTRY_HOSTING: 'on' } });
    const c = await TestServer.start({ workspaceDataDir: join(dir, 'c'), workspaceStore, credentials: creds, env });
    try {
      // ---- A: Acme Standards vouches for an author and a reviewer
      const org = (await a.request('POST', '/organizations', { name: 'Acme Standards' })).json<{ orgId: string }>().orgId;
      const catalogue = `${a.baseUrl}/registry/v1/catalogues/${org}`;
      const token = async (scope: string) =>
        (await a.request('POST', `/organizations/${org}/registry/tokens`, { scope, label: `${scope} token` })).json<{ secret: string }>()
          .secret;
      const read = await token('read');
      const publish = await token('publish');
      const author = keyPair();
      const reviewer = keyPair();
      const vouch = (signerDid: string, publicKeyPem: string) =>
        a.request('POST', `/organizations/${org}/registry/signers`, { signerDid, publicKeyPem, comment: 'checked in person' });
      assert.equal((await vouch('did:xo:author', '-----BEGIN PRIVATE KEY-----')).status, 400, 'an Ed25519 public key');
      const va = await vouch('did:xo:author', author.pub);
      assert.equal(va.status, 201, va.bodyText);
      const authorKeyId = va.json<{ signer: { keyId: string } }>().signer.keyId;
      const vr = await vouch('did:xo:reviewer', reviewer.pub);
      const reviewerKeyId = vr.json<{ signer: { keyId: string } }>().signer.keyId;
      assert.equal((await vouch('did:xo:reviewer', reviewer.pub)).status, 409, 'a key is vouched for once');
      const signers = (await a.request('GET', `/organizations/${org}/registry/signers`)).json<{
        sequence: number;
        maxAgeHours: number;
        signers: { inForce: boolean }[];
      }>();
      assert.deepEqual([signers.sequence, signers.maxAgeHours, signers.signers.map((k) => k.inForce)], [2, 24, [true, true]]);

      // the list as anyone with read access sees it: signed by A, naming the keys A signs with
      const listed = (await fetch(`${catalogue}/trust`, { headers: { authorization: `Bearer ${read}` } }).then((r) => r.json())) as {
        trustList: DsseEnvelope;
      };
      const first = checkTrustList(listed.trustList, org, 'first-use');
      assert.ok(first.ok, JSON.stringify(first));
      assert.equal(first.statement.signers.length, 2);
      assert.equal((await fetch(`${catalogue}/trust`)).status, 401, 'a private catalogue’s list needs its read token');
      // tampered with: refused
      const forged = { ...listed.trustList, payload: Buffer.from(JSON.stringify({ ...first.statement, sequence: 99 })).toString('base64') };
      assert.match(JSON.stringify(checkTrustList(forged, org, 'first-use')), /not signed by a key it names/);
      assert.match(JSON.stringify(checkTrustList(listed.trustList, 'org_other', 'first-use')), /the list of another catalogue/);
      const stranger = keyPair();
      assert.match(
        JSON.stringify(checkTrustList(listed.trustList, org, [{ keyId: 'x'.repeat(32), publicKeyPem: stranger.pub }])),
        /not signed by a key this workspace pinned/,
      );

      // ---- an XO signed by both is published on Acme
      const pkgBytes = async (b: PackageBundle) => Buffer.from(await packBundle(b));
      const toAcme = async (b: PackageBundle) => {
        const res = await fetch(`${catalogue}/packages`, {
          method: 'POST',
          headers: { authorization: `Bearer ${publish}` },
          body: await pkgBytes(b),
        });
        assert.equal(res.status, 201, await res.text());
      };
      const eligibility = signed(bundle('l6_eligibility'), author, reviewer);
      await toAcme(eligibility);

      // ---- C: a workspace that requires author and reviewer, relying on Acme's trust list
      const workspace = async (name: string) => {
        const id = (await c.request('POST', '/workspaces', { name })).json<{ workspaceId: string }>().workspaceId;
        const s = (await c.request('GET', `/workspaces/${id}/settings`)).json<{ revision: number }>();
        const put = await c.request('PUT', `/workspaces/${id}/settings`, {
          expectedRevision: s.revision,
          trust: { requireAuthorAndReviewer: true },
        });
        assert.equal(put.status, 200, put.bodyText);
        const conn = await c.request('POST', `/workspaces/${id}/hosted-registries`, { url: catalogue, token: read });
        assert.equal(conn.status, 201, conn.bodyText);
        return { id, base: `/workspaces/${id}`, registryId: conn.json<{ registry: { registryId: string } }>().registry.registryId };
      };
      const beta = await workspace('Beta Lending');
      const anchored = await c.request('POST', `${beta.base}/trust-anchors`, { registryId: beta.registryId });
      assert.equal(anchored.status, 201, anchored.bodyText);
      const anchor = anchored.json<{ anchor: { anchorId: string; sequence: number; stale: boolean; catalogue: { name: string } } }>()
        .anchor;
      assert.deepEqual([anchor.sequence, anchor.stale, anchor.catalogue.name], [2, false, 'Acme Standards']);
      assert.equal((await c.request('POST', `${beta.base}/trust-anchors`, { registryId: beta.registryId })).status, 409);
      assert.equal(
        (await c.request('DELETE', `${beta.base}/hosted-registries/${beta.registryId}`)).status,
        412,
        'the connection a list is read through stays while it is relied on',
      );

      const bring = async (w: { base: string; registryId: string }, name: string, version = '1.0.0') => {
        const got = await c.request('POST', `${w.base}/hosted-registries/${w.registryId}/fetch`, { name, version });
        assert.equal(got.status, 201, got.bodyText);
        return got.json<{ root: { packageId: string } }>().root.packageId;
      };
      const install = (w: { base: string }, packageId: string) => c.request('POST', `${w.base}/library/installs`, { packageId });
      const xos = async (w: { base: string }) =>
        (await c.request('GET', `${w.base}/xos`))
          .json<{ xos: { name: string }[] }>()
          .xos.map((x) => x.name)
          .sort();

      const eligibilityId = await bring(beta, 'l6_eligibility');
      const installed = await install(beta, eligibilityId);
      assert.equal(installed.status, 201, installed.bodyText);
      assert.deepEqual(await xos(beta), ['l6_eligibility']);
      const verdict = (await c.request('GET', `${beta.base}/library/packages/${eligibilityId}/signing`)).json<{
        acceptable: boolean;
        verifiedUnder: { role: string; signerDid: string; under: string[] }[];
      }>();
      assert.equal(verdict.acceptable, true);
      assert.deepEqual(
        verdict.verifiedUnder.map((v) => [v.role, v.signerDid, v.under]),
        [
          ['creator', 'did:xo:author', ['Acme Standards’s trust list']],
          ['reviewer', 'did:xo:reviewer', ['Acme Standards’s trust list']],
        ],
      );

      // a workspace that does not rely on the list is refused the same XO
      const gamma = await workspace('Gamma Insurance');
      const refused = await install(gamma, await bring(gamma, 'l6_eligibility'));
      assert.equal(refused.status, 412, refused.bodyText);
      assert.match(refused.bodyText, /no key/i);
      // trust follows the keys, not where the bytes came from: the same XO uploaded directly is trusted under the list
      const delta = await workspace('Delta Credit');
      assert.equal((await c.request('POST', `${delta.base}/trust-anchors`, { registryId: delta.registryId })).status, 201);
      const uploaded = await c.request('POST', `${delta.base}/registry/packages`, await pkgBytes(eligibility));
      assert.equal(uploaded.status, 201, uploaded.bodyText);
      assert.equal((await install(delta, uploaded.json<{ id: string }>().id)).status, 201);
      assert.deepEqual(await xos(delta), ['l6_eligibility']);

      // ---- a rotated author key waits for its delay, on every installation that relies on the list
      const author2 = keyPair();
      const rotated = (await vouch('did:xo:author', author2.pub)).json<{ signer: { notBefore: string } }>().signer;
      assert.ok(Date.parse(rotated.notBefore) - Date.now() > 71 * 3_600_000, rotated.notBefore);
      const refresh = (w: { base: string }, id: string) => c.request('POST', `${w.base}/trust-anchors/${id}/refresh`, {});
      const r1 = await refresh(beta, anchor.anchorId);
      assert.equal(r1.status, 200, r1.bodyText);
      assert.deepEqual(
        [r1.json<{ added: number; anchor: { sequence: number } }>().added, r1.json<{ anchor: { sequence: number } }>().anchor.sequence],
        [1, 3],
      );
      await toAcme(signed(bundle('l6_rotated'), author2, reviewer));
      const early = await install(beta, await bring(beta, 'l6_rotated'));
      assert.equal(early.status, 412);
      assert.match(early.bodyText, /after its delay/);

      // ---- a list nobody could read again in time stops counting (fail closed), until it is read
      const anchorsFile = join(dir, 'c', beta.id, 'trust', 'anchors.json');
      const held = JSON.parse(await readFile(anchorsFile, 'utf8')) as { fetchedAt: string; sequence: number }[];
      await writeFile(
        anchorsFile,
        JSON.stringify(held.map((x) => ({ ...x, fetchedAt: new Date(Date.now() - 25 * 3_600_000).toISOString() }))),
      );
      assert.deepEqual(await xos(beta), [], 'stale: its keys verify nothing');
      assert.equal(
        (await c.request('GET', `${beta.base}/trust-anchors`)).json<{ anchors: { stale: boolean }[] }>().anchors[0]!.stale,
        true,
      );
      assert.equal((await refresh(beta, anchor.anchorId)).status, 200);
      assert.deepEqual(await xos(beta), ['l6_eligibility']);

      // ---- an older list is refused (as if it were replayed after a newer one was seen)
      const now = JSON.parse(await readFile(anchorsFile, 'utf8')) as { sequence: number }[];
      await writeFile(anchorsFile, JSON.stringify(now.map((x) => ({ ...x, sequence: x.sequence + 5 }))));
      const replay = await refresh(beta, anchor.anchorId);
      assert.equal(replay.status, 422, replay.bodyText);
      assert.match(replay.bodyText, /older than list 8 held here/);
      await writeFile(anchorsFile, JSON.stringify(now));

      // ---- the reviewer retires their key: what was installed before keeps deciding; nothing new signed with it is trusted
      await toAcme(signed(bundle('l6_after_retirement'), author, reviewer));
      const retire = await a.request('POST', `/organizations/${org}/registry/signers/${reviewerKeyId}/revoke`, {
        reason: 'retired',
        comment: 'moved to another firm',
      });
      assert.equal(retire.status, 200, retire.bodyText);
      const r2 = await refresh(beta, anchor.anchorId);
      assert.deepEqual(r2.json<{ revoked: { signerDid: string; reason: string }[] }>().revoked, [
        { keyId: reviewerKeyId, signerDid: 'did:xo:reviewer', reason: 'retired' },
      ]);
      assert.deepEqual(await xos(beta), ['l6_eligibility'], 'installed before the retirement: still trusted');
      const late = await install(beta, await bring(beta, 'l6_after_retirement'));
      assert.equal(late.status, 412, late.bodyText);
      assert.match(late.bodyText, /revoked as retired, by Acme Standards’s trust list/);

      // ---- the author's key is found compromised: at the next scheduled read, the installed XO stops deciding everywhere
      const compromise = await a.request('POST', `/organizations/${org}/registry/signers/${authorKeyId}/revoke`, { reason: 'compromised' });
      assert.equal(compromise.status, 200, compromise.bodyText);
      assert.deepEqual(await xos(delta), ['l6_eligibility'], 'not yet read again');
      const deps = {
        workspaceStore,
        dataConfig: { dataRootDir: join(dir, 'c'), packageTrustPolicy: PackageTrustPolicy.development(), credentials: async () => creds },
        env,
      } as unknown as Parameters<typeof refreshDueTrustAnchors>[0];
      assert.equal(await refreshDueTrustAnchors(deps, new Date(Date.now() + 60_000)), 0, 'not due before half its interval');
      assert.equal(await refreshDueTrustAnchors(deps, new Date(Date.now() + 13 * 3_600_000)), 2, 'both relying workspaces read it');
      assert.deepEqual(await xos(beta), [], 'compromised: nothing it signed is trusted');
      assert.deepEqual(await xos(delta), []);
      const audit = (await c.request('GET', `${delta.base}/audit/events?event=trust_anchor.refreshed`)).json<{
        events: { detail?: Record<string, unknown> }[];
      }>().events;
      assert.match(String(audit.at(-1)?.detail?.['revoked']), /did:xo:author \(compromised\)/);
      // a retired key can still be found compromised later; nothing else changes a revocation
      const again = await a.request('POST', `/organizations/${org}/registry/signers/${authorKeyId}/revoke`, { reason: 'retired' });
      assert.equal(again.json<{ signer: { revocation: { reason: string } } }>().signer.revocation.reason, 'compromised');

      // ---- the owner's side is audited; removing an anchor needs nothing more
      const orgAudit = (await a.request('GET', `/organizations/${org}/audit/events`)).json<{ events: { event: string }[] }>().events;
      assert.ok(orgAudit.filter((e) => e.event === 'registry.signer_revoked').length >= 2);
      assert.equal((await c.request('DELETE', `${gamma.base}/trust-anchors/ta_${'0'.repeat(16)}`)).status, 404);
      assert.equal(
        (
          await c.request(
            'DELETE',
            `${delta.base}/trust-anchors/${(await c.request('GET', `${delta.base}/trust-anchors`)).json<{ anchors: { anchorId: string }[] }>().anchors[0]!.anchorId}`,
          )
        ).status,
        200,
      );
      assert.equal((await c.request('DELETE', `${delta.base}/hosted-registries/${delta.registryId}`)).status, 200);
    } finally {
      await a.stop();
      await c.stop();
    }
  });
});
