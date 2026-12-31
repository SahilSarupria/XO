/**
 * X21 — incremental compilation and compilation attestations, end to end through the API.
 *
 * A refund policy is uploaded and compiled; then a new version of it, with one section changed, is uploaded and compiled. The
 * second compilation reads again only the changed section's units (the rest come from the workspace's compile cache), and what it
 * produces is exactly what a compilation from scratch produces: the same artifact digest as on an instance that keeps no cache.
 * Every compilation carries a signed attestation (an in-toto statement in a DSSE envelope) that verifies under the instance's key —
 * here, and independently with nothing but Node's crypto and the public key — and stops verifying when the stored artifact, the
 * stored graph or the envelope is changed. Deleting a source removes what only it had put in the cache.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

const policy = (exceptions: string) => `# Refund policy

## Eligibility
A customer must request a refund within 30 days of purchase. If the order total exceeds 500 USD, a manager must approve the refund.

## Process
1. Verify the order number in the billing system.
2. Check the payment method.
3. Issue the refund to the original payment method.

## Exceptions
${exceptions}

## Notifications
Send the customer a confirmation email after the refund is issued.
`;

interface Compilation {
  compilationId: string;
  status: string;
  artifactDigest?: string;
  incremental?: {
    stages: { stage: string; units: number; reused: number; extracted: number }[];
    cacheEntriesReused: number;
    cacheEntriesKept: number;
  };
  attestation?: { status: 'signed'; keyId: string; statementDigest: string } | { status: 'not_signed'; why: string };
}
interface Envelope {
  payloadType: string;
  payload: string;
  signatures: { keyid: string; sig: string }[];
}
interface AttestationView {
  envelope: Envelope;
  verification: { ok: boolean; keyId?: string; checks: { check: string; ok: boolean; detail: string }[] };
  publicKeyPem?: string;
}

async function workspace(server: TestServer) {
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const upload = async (name: string, text: string) =>
    (await server.request('POST', `/workspaces/${ws}/sources?filename=${name}`, Buffer.from(text))).json<{ sourceId: string }>().sourceId;
  const compile = async (sourceId: string) => {
    const res = await server.request('POST', `/workspaces/${ws}/sources/${sourceId}/compile`);
    assert.equal(res.status, 201, res.bodyText);
    return res.json<Compilation>();
  };
  return { ws, upload, compile };
}

const stage = (c: Compilation, s: string) => c.incremental!.stages.find((x) => x.stage === s)!;
const pae = (type: string, body: Buffer) => Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(type)} ${type} ${body.length} `), body]);

test('X21: a new version of a document reads again only its changed section, and makes what a compilation from scratch makes', async () => {
  await withTempDir('xo-x21-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'data') });
    const cold = await TestServer.start({ workspaceDataDir: join(dir, 'cold'), env: { XO_COMPILE_CACHE_MB: '0' } });
    try {
      const { upload, compile } = await workspace(server);
      const first = await compile(await upload('refunds.md', policy('Digital goods are never refunded.')));
      assert.equal(first.status, 'succeeded');
      for (const s of ['knowledge', 'capability', 'reasoning']) assert.equal(stage(first, s).reused, 0);
      assert.ok(first.incremental!.cacheEntriesKept > 0);

      const changed = policy('Digital goods are refunded only when the download failed.');
      const second = await compile(await upload('refunds.md', changed));
      const units = stage(second, 'knowledge').units;
      for (const s of ['knowledge', 'capability', 'reasoning']) {
        assert.equal(stage(second, s).extracted, 1, `${s}: only the changed section is read again`);
        assert.equal(stage(second, s).reused, units - 1);
      }
      assert.ok(second.incremental!.cacheEntriesReused >= 3 * (units - 1));

      // the same document on an instance that keeps nothing between compilations: the same artifact, to the digest
      const other = await workspace(cold);
      const fresh = await other.compile(await other.upload('refunds.md', changed));
      assert.equal(fresh.incremental, undefined);
      assert.equal(fresh.artifactDigest, second.artifactDigest);
    } finally {
      await server.stop();
      await cold.stop();
    }
  });
});

test('X21: every compilation is attested, verifiably without XO, and the attestation fails when what it attests is changed', async () => {
  await withTempDir('xo-x21-', async (dir) => {
    const data = join(dir, 'data');
    const server = await TestServer.start({ workspaceDataDir: data });
    try {
      const { ws, upload, compile } = await workspace(server);
      const sourceId = await upload('refunds.md', policy('Digital goods are never refunded.'));
      const c = await compile(sourceId);
      assert.equal(c.attestation?.status, 'signed');
      const url = `/workspaces/${ws}/compilations/${c.compilationId}/attestation`;
      const view = (await server.request('GET', url)).json<AttestationView>();
      assert.equal(view.verification.ok, true, JSON.stringify(view.verification.checks));
      assert.deepEqual(
        view.verification.checks.map((x) => [x.check, x.ok]),
        [
          ['signature', true],
          ['statement', true],
          ['compilation', true],
          ['artifact', true],
          ['graph', true],
        ],
      );

      // independently: DSSE over the statement, Ed25519, with only the public key
      const body = Buffer.from(view.envelope.payload, 'base64');
      assert.equal(view.envelope.payloadType, 'application/vnd.in-toto+json');
      assert.ok(
        verify(
          null,
          pae(view.envelope.payloadType, body),
          createPublicKey(view.publicKeyPem!),
          Buffer.from(view.envelope.signatures[0]!.sig, 'base64'),
        ),
      );
      const statement = JSON.parse(body.toString('utf8')) as {
        _type: string;
        subject: { name: string; digest: { sha256?: string } }[];
        predicateType: string;
        predicate: { compilationId: string; materials: { name: string; digest: { sha256: string } }[]; compiler: { build?: string } };
      };
      assert.equal(statement._type, 'https://in-toto.io/Statement/v1');
      assert.equal(statement.predicateType, 'https://xo.dev/attestations/compilation/v1');
      assert.equal(statement.predicate.compilationId, c.compilationId);
      assert.equal(statement.subject[0]!.digest.sha256, c.artifactDigest!.replace('sha256:', ''));
      assert.match(statement.predicate.compiler.build ?? '', /^[0-9a-f]{64}$/);
      const source = (await server.request('GET', `/workspaces/${ws}/sources/${sourceId}`)).json<{ digestSha256: string }>();
      assert.deepEqual(
        statement.predicate.materials.map((m) => [m.name, m.digest.sha256]),
        [['refunds.md', source.digestSha256.replace('sha256:', '')]],
      );

      // a changed graph, a changed artifact, a changed envelope: each is caught
      const cdir = join(data, ws, 'compilations', c.compilationId);
      const resultFile = join(cdir, 'result.json');
      const original = await readFile(resultFile, 'utf8');
      const result = JSON.parse(original) as { graph: { nodes: { properties: Record<string, unknown> }[] } };
      result.graph.nodes[0]!.properties['tampered'] = true;
      await writeFile(resultFile, JSON.stringify(result));
      const graphChanged = (await server.request('GET', url)).json<AttestationView>();
      assert.equal(graphChanged.verification.ok, false);
      assert.equal(graphChanged.verification.checks.find((x) => x.check === 'graph')!.ok, false);
      await writeFile(resultFile, original);

      const artifactFile = join(cdir, 'artifact.json');
      const artifact = JSON.parse(await readFile(artifactFile, 'utf8')) as { valid: boolean };
      await writeFile(artifactFile, JSON.stringify({ ...artifact, valid: !artifact.valid }));
      const artifactChanged = (await server.request('GET', url)).json<AttestationView>();
      assert.equal(artifactChanged.verification.checks.find((x) => x.check === 'artifact')!.ok, false);
      await writeFile(artifactFile, JSON.stringify(artifact));

      const envelopeFile = join(cdir, 'attestation.json');
      const envelope = JSON.parse(await readFile(envelopeFile, 'utf8')) as Envelope;
      const forged = { ...JSON.parse(body.toString('utf8')), predicate: { ...statement.predicate, compilationId: 'cmp_other' } };
      await writeFile(envelopeFile, JSON.stringify({ ...envelope, payload: Buffer.from(JSON.stringify(forged)).toString('base64') }));
      const envelopeChanged = (await server.request('GET', url)).json<AttestationView>();
      assert.equal(envelopeChanged.verification.checks.find((x) => x.check === 'signature')!.ok, false);
      assert.equal(envelopeChanged.verification.checks.find((x) => x.check === 'compilation')!.ok, false);
      await writeFile(envelopeFile, JSON.stringify(envelope));
      assert.equal((await server.request('GET', url)).json<AttestationView>().verification.ok, true);

      // another workspace's caller cannot read it
      const stranger = await server.issueAdditionalIdentity('someone-else');
      assert.equal((await server.request('GET', url, undefined, TestServer.authHeader(stranger.apiKey))).status, 404);
    } finally {
      await server.stop();
    }
  });
});

test('X21: deleting a source removes what only it put in the compile cache; what another source also used stays', async () => {
  await withTempDir('xo-x21-', async (dir) => {
    const data = join(dir, 'data');
    const server = await TestServer.start({ workspaceDataDir: data });
    try {
      const { ws, upload, compile } = await workspace(server);
      const a = await upload('refunds.md', policy('Digital goods are never refunded.'));
      await compile(a);
      const cacheDir = join(data, ws, 'compile-cache');
      const files = async () => {
        const out: string[] = [];
        for (const kind of ['u']) {
          for (const shard of await readdir(join(cacheDir, kind)).catch(() => [] as string[]))
            for (const f of await readdir(join(cacheDir, kind, shard))) out.push(`${kind}/${shard}/${f}`);
        }
        return out.sort();
      };
      const afterA = await files();
      assert.ok(afterA.length > 0);
      const b = await upload('refunds.md', policy('Digital goods are refunded only when the download failed.'));
      const second = await compile(b);
      const shared = 3 * (stage(second, 'knowledge').units - 1);
      const afterB = await files();
      assert.equal(afterB.length, afterA.length + 3, 'the changed section adds one reading per stage');

      assert.equal((await server.request('DELETE', `/workspaces/${ws}/sources/${a}`)).status, 204);
      const afterDelete = await files();
      assert.equal(afterDelete.length, afterA.length, 'what only the first version used is gone; the readings both used stay');
      assert.equal(afterDelete.length, shared + 3);
      const index = JSON.parse(await readFile(join(cacheDir, 'index.json'), 'utf8')) as { entries: Record<string, { src: string[] }> };
      assert.ok(Object.values(index.entries).every((e) => !e.src.includes(a)));

      assert.equal((await server.request('DELETE', `/workspaces/${ws}/sources/${b}`)).status, 204);
      assert.deepEqual(await files(), []);
    } finally {
      await server.stop();
    }
  });
});
