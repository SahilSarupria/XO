/** S11 — the instance key wrapped by a KMS (Vault Transit), rotated without downtime; every read of a connection secret logged. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { loadCredentialsConfig } from '../src/credentials/credentials.js';
import { kmsConfig, rewrapInstanceKey, unwrapInstanceKey, wrapInstanceKey } from '../src/secrets/kms.js';
import { TestServer, withTempDir } from './test-helpers.js';

/** A Vault Transit stand-in: versioned keys, encrypt, decrypt, rewrap, rotate, a minimum decryption version, an audit of decrypts. */
function fakeVault(token: string) {
  const versions: Buffer[] = [randomBytes(32)];
  let minDecrypt = 1;
  const decrypts: string[] = [];
  const enc = (v: number, plain: Buffer) => {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', versions[v - 1]!, iv);
    const data = Buffer.concat([c.update(plain), c.final()]);
    return `vault:v${v}:${Buffer.concat([iv, c.getAuthTag(), data]).toString('base64')}`;
  };
  const dec = (ct: string): Buffer => {
    const m = /^vault:v(\d+):(.+)$/.exec(ct);
    if (m === null) throw new Error('bad');
    const v = Number(m[1]);
    if (v < minDecrypt || v > versions.length) throw new Error('version');
    const raw = Buffer.from(m[2]!, 'base64');
    const d = createDecipheriv('aes-256-gcm', versions[v - 1]!, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]);
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-vault-token'] !== token) return send(403, { errors: ['permission denied'] });
      const m = /^\/v1\/transit\/(encrypt|decrypt|rewrap)\/xo-instance$/.exec(req.url ?? '');
      if (m === null) return send(404, {});
      const b = JSON.parse(raw) as Record<string, string>;
      try {
        if (m[1] === 'encrypt') return send(200, { data: { ciphertext: enc(versions.length, Buffer.from(b['plaintext']!, 'base64')) } });
        if (m[1] === 'decrypt') {
          decrypts.push(b['ciphertext']!.slice(0, 9));
          return send(200, { data: { plaintext: dec(b['ciphertext']!).toString('base64') } });
        }
        return send(200, { data: { ciphertext: enc(versions.length, dec(b['ciphertext']!)) } });
      } catch {
        return send(400, { errors: ['invalid ciphertext'] });
      }
    });
  });
  return {
    server,
    decrypts,
    rotate: () => versions.push(randomBytes(32)),
    retire: (v: number) => {
      minDecrypt = v;
    },
  };
}

test('S11: the instance key lives wrapped in the KMS, is unwrapped into memory, and survives a rotation of the KMS key', async () => {
  const vault = fakeVault('s.root');
  await new Promise<void>((r) => vault.server.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(vault.server.address() as AddressInfo).port}`;
  try {
    const env = { XO_KMS: 'vault-transit', XO_KMS_URL: url, XO_KMS_TOKEN: 's.root', XO_KMS_KEY: 'xo-instance' };
    const cfg = kmsConfig(env)!;
    const instanceKey = randomBytes(32);
    const v1 = await wrapInstanceKey(cfg, instanceKey);
    assert.match(v1, /^vault:v1:/);
    await withTempDir('xo-kms-', async (dir) => {
      const loaded = await loadCredentialsConfig(dir, { ...env, XO_CREDENTIALS_KEY_WRAPPED: v1, XO_ENV: 'production' });
      assert.ok(loaded?.masterKey.equals(instanceKey), 'the instance runs on the unwrapped key');
      assert.equal(vault.decrypts.length, 1, 'one unwrap, in the KMS’s own log');
      // the key is never written down by the instance
      const { readdir } = await import('node:fs/promises');
      assert.deepEqual(await readdir(dir), []);
      // rotation: the KMS key gets a new version; the same instance key rewrapped; old and new both open during the rollout
      vault.rotate();
      const v2 = await rewrapInstanceKey(cfg, v1);
      assert.match(v2, /^vault:v2:/);
      assert.ok((await unwrapInstanceKey(cfg, v2)).equals(instanceKey));
      assert.ok((await unwrapInstanceKey(cfg, v1)).equals(instanceKey), 'instances not yet restarted keep working');
      // retiring the old version makes the old ciphertext useless
      vault.retire(2);
      await assert.rejects(unwrapInstanceKey(cfg, v1), /refused to decrypt/);
      // misconfiguration refuses to start, never falls back
      await assert.rejects(
        loadCredentialsConfig(dir, { ...env, XO_CREDENTIALS_KEY_WRAPPED: v2, XO_CREDENTIALS_KEY: instanceKey.toString('base64') }),
        /not both/,
      );
      await assert.rejects(loadCredentialsConfig(dir, { ...env, XO_KMS_TOKEN: 's.wrong', XO_CREDENTIALS_KEY_WRAPPED: v2 }), /refused/);
      assert.throws(() => kmsConfig({ ...env, XO_KMS_URL: 'http://kms.example' }), /https/);
    });
  } finally {
    vault.server.close();
  }
});

test('S11: every read of an integration’s secret is logged by id and purpose, never the secret', async () => {
  const fake = createServer((req, res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ paid: true })));
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
  const port = (fake.address() as AddressInfo).port;
  try {
    await withTempDir('xo-secret-reads-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/cb',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const added = await server.request('POST', `${base}/integrations`, {
          name: 'Ledgerly',
          system: 'accounting',
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-Api-Key' },
          key: 'ledgerly-key-123',
        });
        const integrationId = added.json<{ integration: { integrationId: string } }>().integration.integrationId;
        const I = `${base}/integrations/${integrationId}`;
        const op = (
          await server.request('PUT', `${I}/operations`, {
            capability: 'finance.payment.verify',
            label: 'Check payment',
            method: 'GET',
            path: '/payments',
            query: { ref: '{reference}' },
            outputs: { Paid: '/paid' },
          })
        ).json<{ operation: { operationId: string } }>().operation.operationId;
        for (let k = 0; k < 3; k++) await server.request('POST', `${I}/operations/${op}/verify`, { sample: { reference: `M-${k}` } });
        const res = await server.request('GET', `${base}/audit/secret-reads`);
        assert.equal(res.status, 200, res.bodyText);
        const reads = res.json<{ reads: { kind: string; id: string; reads: number; purposes: string[] }[] }>().reads;
        const mine = reads.find((r) => r.id === integrationId)!;
        assert.equal(mine.kind, 'integration');
        assert.equal(mine.reads, 3);
        assert.deepEqual(mine.purposes, ['call']);
        assert.ok(!res.bodyText.includes('ledgerly-key-123'));
        assert.equal((await server.request('GET', `${base}/audit/secret-reads?days=0`)).status, 400);
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.close();
  }
});
