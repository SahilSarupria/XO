/** P-4 — `xo serve` on the public internet: a per-token limit, certificate renewal without a restart, and a signed, rotating refusal log. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { auditLogFiles, signedAuditSink, verifyAuditLog, type AuditEvent } from '../src/index.js';
import { call, makePki, start } from './harness.js';

describe('P-4 per-token limit', () => {
  it('one token over its limit gets 429 CLIENT_RATE_LIMITED; another token from the same address is not affected', async () => {
    const f = await start({ clientRateLimitPerMinute: 3 });
    try {
      for (let i = 0; i < 3; i++) assert.equal((await call(f, 'GET', '/v1/receipts', { token: f.tokens['root']! })).status, 200);
      const over = await call(f, 'GET', '/v1/receipts', { token: f.tokens['root']! });
      assert.equal(over.status, 429);
      assert.match(over.body, /CLIENT_RATE_LIMITED/);
      assert.notEqual((await call(f, 'GET', '/v1/runs/r1', { token: f.tokens['reader']! })).status, 429);
      const ev = f.audit.find((e) => e.kind === 'rate_limited');
      assert.equal(ev?.clientId, 'root');
      assert.doesNotMatch(JSON.stringify(f.audit), new RegExp(f.tokens['root']!));
    } finally {
      await f.close();
    }
  });
});

describe('P-4 certificate renewal without a restart', () => {
  const pki = makePki();
  it('reloadTls swaps the certificate for new connections; a bad pair is refused and the old one stays', async () => {
    const f = await start({ tls: { key: pki.serverKey, cert: pki.serverCert } });
    try {
      assert.equal((await call(f, 'GET', '/v1/health', { tls: { ca: pki.ca } })).status, 200);
      const bad = f.reloadTls({ key: pki.renewedKey, cert: pki.serverCert }); // key does not match the certificate
      assert.equal(bad.ok, false);
      assert.equal((await call(f, 'GET', '/v1/health', { tls: { ca: pki.ca } })).status, 200, 'the old certificate is still served');
      assert.deepEqual(f.reloadTls({ key: pki.renewedKey, cert: pki.renewedCert }), { ok: true });
      assert.equal((await call(f, 'GET', '/v1/health', { tls: { ca: pki.otherCa } })).status, 200, 'the renewed certificate is served');
      await assert.rejects(call(f, 'GET', '/v1/health', { tls: { ca: pki.ca } }), /self-signed|unable to verify|certificate/i);
      assert.deepEqual(
        f.audit.filter((e) => e.kind.startsWith('tls_reload')).map((e) => e.kind),
        ['tls_reload_failed', 'tls_reloaded'],
      );
    } finally {
      await f.close();
    }
  });
  it('a server without built-in TLS says so', async () => {
    const f = await start();
    try {
      assert.equal(f.reloadTls({ key: pki.serverKey, cert: pki.serverCert }).ok, false);
    } finally {
      await f.close();
    }
  });
});

describe('P-4 signed, rotating refusal log', () => {
  const ev = (i: number): AuditEvent => ({
    ts: new Date(i).toISOString(),
    kind: 'auth_failure',
    remote: '10.0.0.1',
    method: 'GET',
    path: `/v1/x${i}`,
    reason: 'unknown',
  });

  it('rotates without losing a line, resumes the chain after a restart, and verifies as one log', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-p4-log-'));
    const path = join(dir, 'refusals.log');
    const key = randomBytes(32);
    let sink = signedAuditSink(path, { key, maxBytes: 600 });
    for (let i = 0; i < 10; i++) sink(ev(i));
    sink = signedAuditSink(path, { key, maxBytes: 600 }); // a restart
    for (let i = 10; i < 20; i++) sink(ev(i));
    const files = auditLogFiles(path);
    assert.ok(files.length >= 3, `rotated into ${files.length} files`);
    assert.deepEqual(verifyAuditLog(files, key), { ok: true, lines: 20, lastSeq: 20 });
    assert.equal(verifyAuditLog(files, randomBytes(32)).ok, false, 'another key does not verify');
  });

  it('an edited, deleted or reordered line is found, with the file and line', () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-p4-log-'));
    const path = join(dir, 'refusals.log');
    const key = randomBytes(32);
    const sink = signedAuditSink(path, { key });
    for (let i = 0; i < 5; i++) sink(ev(i));
    const original = readFileSync(path, 'utf8');
    const lines = original.trimEnd().split('\n');
    const check = (text: string) => {
      writeFileSync(path, text);
      const r = verifyAuditLog([path], key);
      writeFileSync(path, original);
      return r;
    };
    const edited = check(original.replace('/v1/x2', '/v1/xx'));
    assert.equal(edited.ok, false);
    assert.equal(!edited.ok && edited.line, 3);
    const deleted = check([...lines.slice(0, 2), ...lines.slice(3)].join('\n') + '\n');
    assert.equal(!deleted.ok && deleted.line, 3);
    assert.match(!deleted.ok ? deleted.problem : '', /missing or out of order/);
    const swapped = check([lines[0], lines[2], lines[1], lines[3], lines[4]].join('\n') + '\n');
    assert.equal(swapped.ok, false);
    assert.throws(() => signedAuditSink(join(dir, 'x.log'), { key: randomBytes(8) }), /32 bytes/);
  });
});
