/**
 * X12 — with the workspace's policy on, an XO is installed and used only with its author's and a different reviewer's signatures,
 * each by a key the workspace holds and in force now: a single-signed package is refused, a self-review is refused, a rotated key
 * waits for its delay, and a revoked key stops what it signed at once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ManifestBuilder, packBundle, PackageSigner, type PackageBundle } from '@xo/package-sdk';
import { TestServer } from './test-helpers.js';

const keyPair = () => {
  const p = generateKeyPairSync('ed25519');
  return {
    pub: p.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: p.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};

function bundle(name: string): PackageBundle {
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
    .setIdentity({ formatVersion: '1.0', name, version: '1.0.0', creatorDid: 'did:xo:author' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'testing', description: 'X12 test', scope: ['testing'], limitations: ['a test package'] })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc(trees), required: true })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}

function signed(
  b: PackageBundle,
  sigs: readonly { did: string; role: 'creator' | 'reviewer'; k: { pub: string; priv: string } }[],
): PackageBundle {
  const signer = new PackageSigner();
  const entries = sigs.map((s) => {
    const e = signer.sign(b.manifest, s.did, s.role, s.k.priv, s.k.pub);
    return { signerDid: e.signerDid, role: e.role, signature: e.signature };
  });
  return { ...b, manifest: { ...b.manifest, signatures: entries } };
}

test('X12: author plus a different reviewer, by keys the workspace holds and in force; rotation waits; revocation stops at once', async () => {
  const server = await TestServer.start();
  try {
    const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
    const base = `/workspaces/${ws}`;
    const author = keyPair();
    const reviewer = keyPair();
    const reg = async (did: string, pub: string) => server.request('POST', `${base}/signing-keys`, { signerDid: did, publicKeyPem: pub });
    const a = await reg('did:xo:author', author.pub);
    assert.equal(a.status, 201, a.bodyText);
    const r = await reg('did:xo:reviewer', reviewer.pub);
    const reviewerKey = r.json<{ key: { keyId: string } }>().key.keyId;
    assert.equal((await reg('did:xo:reviewer', reviewer.pub)).status, 409, 'a key is registered once');
    assert.equal((await server.request('POST', `${base}/signing-keys`, { publicKeyPem: '-----BEGIN PRIVATE KEY-----' })).status, 400);

    const publish = async (b: PackageBundle) => {
      const res = await server.request('POST', `${base}/registry/packages`, Buffer.from(await packBundle(b)));
      assert.equal(res.status, 201, res.bodyText.slice(0, 1500));
      return res.json<{ id: string }>().id;
    };
    const both = await publish(
      signed(bundle('x12_both'), [
        { did: 'did:xo:author', role: 'creator', k: author },
        { did: 'did:xo:reviewer', role: 'reviewer', k: reviewer },
      ]),
    );
    const single = await publish(signed(bundle('x12_single'), [{ did: 'did:xo:author', role: 'creator', k: author }]));
    const self = await publish(
      signed(bundle('x12_self'), [
        { did: 'did:xo:author', role: 'creator', k: author },
        { did: 'did:xo:author', role: 'reviewer', k: author },
      ]),
    );

    const settings = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>();
    const put = await server.request('PUT', `${base}/settings`, {
      expectedRevision: settings.revision,
      trust: { requireAuthorAndReviewer: true },
    });
    assert.equal(put.status, 200, put.bodyText);

    const install = (id: string) => server.request('POST', `${base}/library/installs`, { packageId: id });
    const s1 = await install(single);
    assert.equal(s1.status, 412, s1.bodyText);
    assert.match(s1.bodyText, /reviewer/);
    const s2 = await install(self);
    assert.equal(s2.status, 412);
    assert.match(s2.bodyText, /author’s own/);
    assert.equal((await install(both)).status, 201);
    const verdict = (await server.request('GET', `${base}/library/packages/${both}/signing`)).json<{
      acceptable: boolean;
      author: string;
      reviewer: string;
    }>();
    assert.deepEqual([verdict.acceptable, verdict.author, verdict.reviewer], [true, 'did:xo:author', 'did:xo:reviewer']);
    const xos = async () => (await server.request('GET', `${base}/xos`)).json<{ xos: { name: string }[] }>().xos.map((x) => x.name);
    assert.deepEqual(await xos(), ['x12_both']);

    // a rotated key is in force only after its delay: a package signed with it waits
    const author2 = keyPair();
    const rot = (await reg('did:xo:author', author2.pub)).json<{ key: { notBefore: string } }>().key;
    assert.ok(Date.parse(rot.notBefore) - Date.now() > 71 * 3_600_000, rot.notBefore);
    const listed = (await server.request('GET', `${base}/signing-keys`)).json<{ delayHours: number; keys: { inForce: boolean }[] }>();
    assert.equal(listed.delayHours, 72);
    assert.deepEqual(
      listed.keys.map((k) => k.inForce),
      [true, true, false],
    );
    const rotated = await publish(
      signed(bundle('x12_rotated'), [
        { did: 'did:xo:author', role: 'creator', k: author2 },
        { did: 'did:xo:reviewer', role: 'reviewer', k: reviewer },
      ]),
    );
    const s3 = await install(rotated);
    assert.equal(s3.status, 412);
    assert.match(s3.bodyText, /after its delay/);

    // revoking the reviewer's key stops what it signed at once, though it is installed
    assert.equal((await server.request('DELETE', `${base}/signing-keys/${encodeURIComponent(reviewerKey)}`)).status, 200);
    assert.deepEqual(await xos(), []);
    // with the policy off again, the installed package decides as before
    const rev = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>().revision;
    await server.request('PUT', `${base}/settings`, { expectedRevision: rev, trust: { requireAuthorAndReviewer: false } });
    assert.deepEqual(await xos(), ['x12_both']);
  } finally {
    await server.stop();
  }
});
