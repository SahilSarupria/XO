// C8 (production-readiness register): a DNS-rebinding server cannot make any connector reach a private address.
//
// Each test runs a REAL listener on loopback and a resolver that plays the rebinding attacker: it answers a public address
// to the first question and the loopback address to every later one. A connector that resolves to check and then resolves
// again to connect would reach the listener. Every connector here must either connect to the vetted (public, unroutable in
// this sandbox) address or refuse, and the listener must see no connection at all.
import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createServer, type Server } from 'node:net';
import { after, describe, it } from 'node:test';
import {
  ConnectorError,
  httpConnector,
  imapSentLookup,
  nodeSmtpTransport,
  pinnedFetch,
  pinnedLookup,
  type Resolved,
} from '../src/index.js';

/** 192.0.2.0/24 is TEST-NET-1: public to the address check, unroutable in practice, so a pinned connect times out harmlessly. */
const PUBLIC = '192.0.2.10';

function rebinding(): { resolve: (h: string) => Promise<readonly Resolved[]>; calls: () => number } {
  let n = 0;
  return {
    resolve: async () => (n++ === 0 ? [{ address: PUBLIC, family: 4 as const }] : [{ address: '127.0.0.1', family: 4 as const }]),
    calls: () => n,
  };
}

async function tcpListener(): Promise<{ port: number; hits: () => number; close: () => Promise<void> }> {
  let hits = 0;
  const srv: Server = createServer((s) => {
    hits++;
    s.destroy();
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as { port: number }).port;
  return { port, hits: () => hits, close: () => new Promise((r) => srv.close(() => r())) };
}

const listeners: { close: () => Promise<void> }[] = [];
after(async () => {
  for (const l of listeners) await l.close();
});

describe('C8: pinnedLookup', () => {
  it('answers from ONE resolution and refuses a private answer', async () => {
    const r = rebinding();
    const lookup = pinnedLookup({ resolve: r.resolve });
    const first = await new Promise<unknown>((res) => lookup('x.example', { all: true }, (...a: unknown[]) => res(a)));
    assert.deepEqual(first, [null, [{ address: PUBLIC, family: 4 }]]);
    const second = await new Promise<unknown[]>((res) => lookup('x.example', {}, (...a: unknown[]) => res(a)));
    assert.equal((second[0] as NodeJS.ErrnoException).code, 'EXO_PRIVATE_ADDRESS');
  });

  it('refuses a name with one public and one private record', async () => {
    const lookup = pinnedLookup({
      resolve: async () => [
        { address: PUBLIC, family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
    });
    const out = await new Promise<unknown[]>((res) => lookup('x.example', { all: true }, (...a: unknown[]) => res(a)));
    assert.equal((out[0] as NodeJS.ErrnoException).code, 'EXO_PRIVATE_ADDRESS');
  });

  it('lets an operator open private networks explicitly', async () => {
    const lookup = pinnedLookup({ allowPrivate: true, resolve: async () => [{ address: '127.0.0.1', family: 4 }] });
    const out = await new Promise<unknown[]>((res) => lookup('x.example', {}, (...a: unknown[]) => res(a)));
    assert.deepEqual(out, [null, '127.0.0.1', 4]);
  });
});

describe('C8: the http connector cannot be rebound to a private address', () => {
  it('a resolver that flips to loopback after the check never reaches the loopback server', async () => {
    let hits = 0;
    const srv = createHttpServer((_q, s) => {
      hits++;
      s.end('{}');
    });
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    listeners.push({ close: () => new Promise((r) => srv.close(() => r())) });
    const port = (srv.address() as { port: number }).port;
    const r = rebinding();
    const conn = httpConnector(
      { baseUrl: `https://rebind.example:${port}`, methods: ['GET'], pathPatterns: ['/x'], maxResponseBytes: 1000 },
      { resolve: async (h) => (await r.resolve(h)).map((a) => a.address) },
    );
    await assert.rejects(
      conn.operations['get']!.execute({ path: '/x' }, { runId: 'r', stepId: 's', signal: AbortSignal.timeout(1500), secret: () => '' }),
      (e: unknown) => e instanceof ConnectorError,
    );
    assert.equal(r.calls(), 1, 'resolved exactly once');
    assert.equal(hits, 0, 'the loopback server was never reached');
  });

  it('an IP-literal private base URL is refused before any connection', async () => {
    const conn = httpConnector({ baseUrl: 'https://127.0.0.1:9', methods: ['GET'], pathPatterns: ['/x'], maxResponseBytes: 10 });
    await assert.rejects(
      conn.operations['get']!.execute({ path: '/x' }, { runId: 'r', stepId: 's', signal: AbortSignal.timeout(1000), secret: () => '' }),
      /private|unusable/,
    );
  });
});

describe('C8: MCP over HTTP (pinnedFetch)', () => {
  it('refuses a private answer and never connects', async () => {
    const l = await tcpListener();
    listeners.push(l);
    await assert.rejects(
      pinnedFetch(
        new URL(`http://mcp.example:${l.port}/mcp`),
        { method: 'POST', headers: {}, body: '{}', signal: AbortSignal.timeout(1000) },
        { resolve: async () => [{ address: '127.0.0.1', family: 4 }] },
      ),
      (e: unknown) => e instanceof ConnectorError && e.code === 'DENIED' && e.effect === 'none',
    );
    assert.equal(l.hits(), 0);
  });

  it('connects to the vetted address only, even if the name later rebinds', async () => {
    const l = await tcpListener();
    listeners.push(l);
    const r = rebinding();
    await assert.rejects(
      pinnedFetch(
        new URL(`http://mcp.example:${l.port}/mcp`),
        { method: 'POST', headers: {}, signal: AbortSignal.timeout(800) },
        { resolve: r.resolve },
      ),
    );
    assert.equal(r.calls(), 1);
    assert.equal(l.hits(), 0);
  });

  it('works against a private server when the operator allows it', async () => {
    const srv = createHttpServer((_q, s) => s.end('{"ok":true}'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    listeners.push({ close: () => new Promise((r) => srv.close(() => r())) });
    const port = (srv.address() as { port: number }).port;
    const res = await pinnedFetch(
      new URL(`http://mcp.example:${port}/`),
      { method: 'POST', headers: {}, body: '{}', signal: AbortSignal.timeout(2000) },
      { allowPrivate: true, resolve: async () => [{ address: '127.0.0.1', family: 4 }] },
    );
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
  });
});

describe('C8: SMTP and IMAP connect to a vetted address', () => {
  const msg = { from: 'desk@corp.example', to: ['a@corp.example'], subject: 's', text: 't' } as never;

  it('SMTP refuses a host whose name resolves to a private address, with no effect, and never connects', async () => {
    const l = await tcpListener();
    listeners.push(l);
    await assert.rejects(
      nodeSmtpTransport({
        host: 'smtp.example',
        port: l.port,
        security: 'none',
        from: 'desk@corp.example',
        allowedRecipientDomains: ['corp.example'],
        maxBodyBytes: 100,
        resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      }).send(msg, undefined, AbortSignal.timeout(1000)),
      (e: unknown) => e instanceof ConnectorError && e.code === 'DENIED' && e.effect === 'none',
    );
    assert.equal(l.hits(), 0);
  });

  it('SMTP refuses a private IP literal unless the operator allows private networks', async () => {
    await assert.rejects(
      nodeSmtpTransport({
        host: '10.1.2.3',
        port: 25,
        security: 'none',
        from: 'desk@corp.example',
        allowedRecipientDomains: ['corp.example'],
        maxBodyBytes: 100,
      }).send(msg, undefined, AbortSignal.timeout(1000)),
      /private/,
    );
  });

  it('IMAP refuses a rebinding name and never connects', async () => {
    const l = await tcpListener();
    listeners.push(l);
    await assert.rejects(
      imapSentLookup({
        host: 'imap.example',
        port: l.port,
        security: 'tls',
        user: 'u',
        password: 'p',
        resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      }).has('<a@b.example>', AbortSignal.timeout(1000)),
      (e: unknown) => e instanceof ConnectorError && e.code === 'DENIED',
    );
    assert.equal(l.hits(), 0);
  });
});
