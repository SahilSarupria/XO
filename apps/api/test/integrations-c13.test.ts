/**
 * C13 — integrations beyond a fixed key and JSON: OAuth 2 refresh per integration (a token that expires, a token the system stops
 * taking, a rotated refresh token), cursor pagination (find a record pages deep, or count them all), a multipart upload of a
 * workspace document, and answers in XML and plain text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { LocalFsBlobStore } from '@xo/storage';
import { withTempDir } from './test-helpers.js';
import { addIntegration, callOperation, putOperation } from '../src/capabilities/integrations.js';
import { xmlToJson } from '../src/capabilities/xml.js';
import { FsSourceStore } from '../src/sources/fs-source-store.js';
import { workspaceSourcesStore } from '../src/workspace/workspace-context.js';

const read = (req: IncomingMessage) =>
  new Promise<Buffer>((r) => {
    const c: Buffer[] = [];
    req.on('data', (d: Buffer) => c.push(d));
    req.on('end', () => r(Buffer.concat(c)));
  });

function fakeSystem() {
  const state = {
    tokens: new Set<string>(),
    refreshes: 0,
    refreshTokens: ['rt-original-1234'],
    uploads: [] as string[],
    auths: [] as string[],
  };
  const records = Array.from({ length: 25 }, (_, k) => ({ id: `rec_${k}`, ref: `R-${k}`, status: k % 2 === 0 ? 'open' : 'closed' }));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const body = await read(req);
    if (url.pathname === '/oauth/token') {
      const f = new URLSearchParams(body.toString('utf8'));
      if (
        f.get('grant_type') !== 'refresh_token' ||
        !state.refreshTokens.includes(f.get('refresh_token') ?? '') ||
        f.get('client_secret') !== 'client-secret-xyz'
      ) {
        res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"invalid_grant"}');
        return;
      }
      state.refreshes++;
      const token = `at-${state.refreshes}-${randomBytes(4).toString('hex')}`;
      state.tokens.add(token);
      // the second refresh rotates the refresh token
      const rotate = state.refreshes === 2 ? { refresh_token: 'rt-rotated-5678' } : {};
      if (state.refreshes === 2) state.refreshTokens = ['rt-rotated-5678'];
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: token, expires_in: 3600, ...rotate }));
      return;
    }
    const auth = req.headers['authorization'] ?? '';
    state.auths.push(auth);
    if (!state.tokens.has(auth.replace(/^Bearer /, ''))) {
      res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"unauthorized"}');
      return;
    }
    if (url.pathname === '/api/records') {
      const from = Number(url.searchParams.get('cursor') ?? '0');
      const page = records.slice(from, from + 10);
      const next = from + 10 < records.length ? String(from + 10) : null;
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: page, meta: { next } }));
      return;
    }
    if (url.pathname === '/api/bills') {
      res
        .writeHead(200, { 'content-type': 'application/xml' })
        .end(
          `<?xml version="1.0"?><ENVELOPE><BILL id="b-9"><ID>B-${url.searchParams.get('ref')}</ID><AMOUNT>1200.50</AMOUNT><PARTY>Rao &amp; Sons</PARTY></BILL></ENVELOPE>`,
        );
      return;
    }
    if (url.pathname === '/api/sign') {
      state.uploads.push(`${req.headers['content-type']}\n${body.toString('latin1')}`);
      res.writeHead(201, { 'content-type': 'application/json' }).end('{"id":"sig_1"}');
      return;
    }
    if (url.pathname === '/api/status') {
      res.writeHead(200, { 'content-type': 'text/plain' }).end('UPDATED');
      return;
    }
    res.writeHead(404).end();
  });
  return { server, state };
}

test('C13: OAuth refresh, cursor pagination, multipart upload, XML and text answers', async () => {
  const fake = fakeSystem();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-c13-', async (dir) => {
      const workspace = { workspaceId: 'ws_c13', identityId: 'u-1', createdAt: '2026-12-01T00:00:00Z' } as never;
      const masterKey = randomBytes(32);
      const dataConfig = { dataRootDir: dir, credentials: async () => ({ masterKey }) } as never;
      const c = { workspace, dataConfig, env: {} };
      const egress = { allowPrivateNetwork: true };
      await mkdir(join(dir, 'ws_c13'), { recursive: true });

      // the client secret is the key; the refresh token is sealed with it
      const i = await addIntegration(c, {
        name: 'Booksy',
        system: 'accounting',
        url: `http://127.0.0.1:${port}/api`,
        auth: { kind: 'oauth2', tokenUrl: `http://127.0.0.1:${port}/oauth/token`, clientId: 'client-abc' },
        key: 'client-secret-xyz',
        refreshToken: 'rt-original-1234',
        by: 'u-1',
        allowPrivate: true,
      });
      assert.ok(!JSON.stringify(i).includes('rt-original') && !JSON.stringify(i).includes('client-secret'), 'secrets never shown');

      // pagination: the record pages deep is found
      const find = await putOperation(c, i.integrationId, {
        capability: 'records.record.find',
        label: 'Find a record',
        method: 'GET',
        path: '/records',
        pagination: { cursorParam: 'cursor', nextCursor: '/meta/next', items: '/data', find: { field: '/ref', equals: '{reference}' } },
        outputs: { 'Record id': '/id', 'Record status': '/status' },
      });
      const found = await callOperation(c, i.integrationId, find.operationId, { reference: 'R-23' }, { egress });
      assert.deepEqual(found.outputs, { 'Record id': 'rec_23', 'Record status': 'closed' });
      assert.equal(fake.state.refreshes, 1, 'one token for every page');
      const missing = await callOperation(c, i.integrationId, find.operationId, { reference: 'R-99' }, { egress });
      assert.deepEqual(missing.outputs, { 'Record id': '', 'Record status': '' });

      // the system stops taking the token: refreshed once, and the call goes through; the rotated refresh token is kept
      fake.state.tokens.clear();
      const again = await callOperation(c, i.integrationId, find.operationId, { reference: 'R-3' }, { egress });
      assert.equal(again.outputs['Record id'], 'rec_3');
      assert.equal(fake.state.refreshes, 2);
      fake.state.tokens.clear();
      await callOperation(c, i.integrationId, find.operationId, { reference: 'R-4' }, { egress });
      assert.equal(fake.state.refreshes, 3, 'the rotated refresh token worked');

      // XML (a Tally-style answer)
      const bill = await putOperation(c, i.integrationId, {
        capability: 'finance.bill.find',
        label: 'Find a bill',
        method: 'GET',
        path: '/bills',
        query: { ref: '{reference}' },
        responseFormat: 'xml',
        outputs: { 'Bill id': '/ENVELOPE/BILL/ID', 'Amount due': '/ENVELOPE/BILL/AMOUNT' },
      });
      assert.deepEqual((await callOperation(c, i.integrationId, bill.operationId, { reference: '77' }, { egress })).outputs, {
        'Bill id': 'B-77',
        'Amount due': '1200.50',
      });

      // multipart: a workspace document attached
      const store = new FsSourceStore(workspaceSourcesStore(workspace, dataConfig));
      const put = await store.create('ws_c13', 'u-1', {
        bytes: new TextEncoder().encode('%PDF-1.4 a signed form'),
        originalFilename: 'Form - Asha.pdf',
        extension: '.pdf',
        mediaType: 'application/pdf',
      });
      assert.ok(put.ok, JSON.stringify(put));
      const sign = await putOperation(c, i.integrationId, {
        capability: 'documents.signature.request',
        label: 'Ask for a signature',
        method: 'POST',
        path: '/sign',
        bodyFormat: 'multipart',
        body: { email: '{email}' },
        files: { file: '{document}' },
        outputs: { 'Signature request': '/id' },
      });
      const signed = await callOperation(
        c,
        i.integrationId,
        sign.operationId,
        { email: 'asha@a.example', document: 'Form - Asha.pdf' },
        { egress, idempotencyKey: 'k1' },
      );
      assert.equal(signed.outputs['Signature request'], 'sig_1');
      const up = fake.state.uploads[0]!;
      assert.match(up, /^multipart\/form-data; boundary=/);
      assert.match(up, /name="email"\r\n\r\nasha@a\.example/);
      assert.match(up, /name="file"; filename="Form - Asha\.pdf"\r\nContent-Type: application\/pdf\r\n\r\n%PDF-1\.4 a signed form/);

      // a plain text answer
      const upd = await putOperation(c, i.integrationId, {
        capability: 'records.record.update',
        label: 'Set status',
        method: 'POST',
        path: '/status',
        body: { ref: '{reference}', status: '{status}' },
        responseFormat: 'text',
        outputs: { Updated: '/' },
      });
      assert.equal(
        (await callOperation(c, i.integrationId, upd.operationId, { reference: 'R-1', status: 'closed' }, { egress })).outputs['Updated'],
        'updated',
      );
      void LocalFsBlobStore;
    });
  } finally {
    await new Promise((r) => fake.server.close(r));
  }
});

test('C13: XML is read safely: a document type declaration is refused, entities decoded, repeats become lists', () => {
  assert.throws(() => xmlToJson('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), /document type declaration/);
  assert.deepEqual(xmlToJson('<a><b k="1">x &amp; y</b><b>z</b><c/></a>'), { a: { b: [{ '@k': '1', '#text': 'x & y' }, 'z'], c: '' } });
  assert.deepEqual(xmlToJson('<s:Envelope xmlns:s="u"><s:Body><R>&#65;&#x42;</R></s:Body></s:Envelope>'), {
    Envelope: { Body: { R: 'AB' } },
  });
  assert.throws(() => xmlToJson('<a><b></a>'), /does not close/);
});
