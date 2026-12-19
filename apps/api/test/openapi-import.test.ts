/**
 * C10 — a connector from an OpenAPI document: operations proposed as XO's own contracts (or said not to fit), taken by a manager
 * into an integration, checked, and then used by a design like any declared operation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { proposeFromOpenApi, readOpenApi } from '../src/capabilities/openapi-import.js';
import { TestServer, withTempDir } from './test-helpers.js';

const doc = (server: string) => `
openapi: 3.0.3
info: { title: Contactly, version: '2' }
servers: [{ url: '${server}' }]
components:
  securitySchemes:
    key: { type: apiKey, in: header, name: X-Api-Key }
  schemas:
    Contact:
      type: object
      properties:
        id: { type: string }
        externalRef: { type: string }
        name: { type: string }
        email: { type: string }
        status: { type: string }
paths:
  /contacts/{contactId}:
    get:
      operationId: getContact
      summary: Get a contact
      parameters: [{ name: contactId, in: path, required: true, schema: { type: string } }]
      responses:
        '200': { description: ok, content: { application/json: { schema: { $ref: '#/components/schemas/Contact' } } } }
    patch:
      operationId: updateContactStatus
      summary: Update a contact's status
      parameters: [{ name: contactId, in: path, required: true, schema: { type: string } }]
      requestBody: { content: { application/json: { schema: { type: object, properties: { status: { type: string } } } } } }
      responses: { '200': { description: ok } }
    delete:
      operationId: deleteContact
      parameters: [{ name: contactId, in: path, required: true, schema: { type: string } }]
      responses: { '204': { description: gone } }
  /contacts:
    post:
      operationId: createContact
      summary: Create a contact
      requestBody:
        content:
          application/json:
            schema: { type: object, properties: { externalRef: { type: string }, name: { type: string }, email: { type: string } } }
      responses:
        '201': { description: made, content: { application/json: { schema: { type: object, properties: { data: { type: object, properties: { id: { type: string } } } } } } } }
  /health:
    get: { operationId: health, responses: { '200': { description: ok } } }
  /reports/{reportId}/render:
    post:
      operationId: renderReport
      parameters: [{ name: reportId, in: path, required: true, schema: { type: string } }]
      responses: { '200': { description: ok } }
`;

test('C10: each operation is proposed as one of XO’s contracts, with its request and answer mapped, or said not to fit', () => {
  const p = proposeFromOpenApi(readOpenApi(doc('https://api.contactly.example/v2')));
  assert.equal(p.title, 'Contactly');
  assert.equal(p.url, 'https://api.contactly.example/v2');
  assert.deepEqual([p.auth, p.header], ['header', 'X-Api-Key']);
  const by = Object.fromEntries(p.operations.map((o) => [o.key, o]));
  assert.deepEqual(by['GET /contacts/{contactId}']!.proposed, {
    capability: 'records.record.find',
    label: 'Get a contact',
    method: 'GET',
    path: '/contacts/{reference}',
    outputs: { 'Record id': '/id', 'Record found': 'status', 'Record status': '/status' },
  });
  assert.deepEqual(by['POST /contacts']!.proposed, {
    capability: 'records.record.create',
    label: 'Create a contact',
    method: 'POST',
    path: '/contacts',
    body: { externalRef: '{reference}', name: '{name}', email: '{email}' },
    outputs: { 'Record id': '/data/id' },
  });
  assert.equal(by['PATCH /contacts/{contactId}']!.proposed?.capability, 'records.record.update');
  assert.deepEqual(by['PATCH /contacts/{contactId}']!.proposed?.body, { status: '{status}' });
  assert.equal(by['DELETE /contacts/{contactId}']!.proposed?.capability, 'records.record.delete');
  assert.equal(by['GET /health']!.proposed, undefined);
  assert.match(by['GET /health']!.why, /no contract XO has fits/);
  assert.equal(by['POST /reports/{reportId}/render']!.proposed, undefined, 'nothing about reports in XO’s contracts');
  for (const bad of ['', 'not: [yaml', '{"swagger":"2.0","paths":{}}', doc('http://plain.example')])
    assert.throws(() => proposeFromOpenApi(readOpenApi(bad)));
});

function contactly() {
  const made: Record<string, unknown>[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-api-key'] !== 'contactly-key') return send(401, { error: 'no key' });
      const url = new URL(req.url ?? '/', 'http://x');
      if (req.method === 'GET' && /^\/v2\/contacts\/[^/]+$/.test(url.pathname)) return send(200, { id: 'C-1', status: 'active' });
      if (req.method === 'POST' && url.pathname === '/v2/contacts') {
        made.push(JSON.parse(raw));
        return send(201, { data: { id: `C-${made.length + 1}` } });
      }
      send(404, {});
    });
  });
  return { server, made };
}

test('C10: a manager takes two proposals into an integration, checks them, and a design uses them', async () => {
  const fake = contactly();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-c10-', async (dir) => {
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
        await server.request(
          'POST',
          `${base}/sources?filename=leads.csv`,
          Buffer.from('Lead ID,Full Name,Email\nL-1,Asha Rao,asha@mail.example\nL-2,Ben Ortiz,ben@mail.example\n'),
        );
        const document = doc(`http://127.0.0.1:${port}/v2`);
        const proposals = await server.request('POST', `${base}/integrations/openapi/proposals`, { document });
        assert.equal(proposals.status, 200, proposals.bodyText);
        assert.equal(proposals.json<{ proposals: { operations: unknown[] } }>().proposals.operations.length, 6);
        assert.equal(
          (await server.request('POST', `${base}/integrations/openapi`, { document, take: ['GET /health'], key: 'contactly-key' })).status,
          400,
          'an operation no contract fits cannot be taken',
        );
        const made = await server.request('POST', `${base}/integrations/openapi`, {
          document,
          take: ['GET /contacts/{contactId}', 'POST /contacts'],
          key: 'contactly-key',
        });
        assert.equal(made.status, 201, made.bodyText);
        const m = made.json<{
          integration: { integrationId: string; name: string };
          operations: { operationId: string; capability: string; verified?: unknown }[];
        }>();
        assert.equal(m.integration.name, 'Contactly');
        assert.ok(!made.bodyText.includes('contactly-key'), 'the key is never shown back');
        assert.ok(
          m.operations.every((o) => o.verified === undefined),
          'taken, not yet checked',
        );
        const I = `${base}/integrations/${m.integration.integrationId}`;
        const [find, create] = [
          m.operations.find((o) => o.capability === 'records.record.find')!,
          m.operations.find((o) => o.capability === 'records.record.create')!,
        ];
        // the manager checks each: the read by a live call, the change by confirming the request (nothing is sent)
        const v1 = await server.request('POST', `${I}/operations/${find.operationId}/verify`, { sample: { reference: 'C-0' } });
        assert.equal(v1.status, 200, v1.bodyText);
        let r = v1.json<{ verified: boolean; digest?: string }>();
        if (!r.verified)
          r = (
            await server.request('POST', `${I}/operations/${find.operationId}/verify`, { sample: { reference: 'C-0' }, confirm: r.digest })
          ).json();
        assert.equal(r.verified, true);
        const sample = { reference: 'L-9', name: 'Test', email: 't@x.example' };
        const ask = (await server.request('POST', `${I}/operations/${create.operationId}/verify`, { sample })).json<{
          verified: boolean;
          digest?: string;
        }>();
        assert.equal(
          (await server.request('POST', `${I}/operations/${create.operationId}/verify`, { sample, confirm: ask.digest })).json<{
            verified: boolean;
          }>().verified,
          true,
        );
        assert.equal(fake.made.length, 0, 'checking a change sends nothing');
        // a design uses them, as any declared operation
        const d = (await server.request('POST', `${base}/workflow-designs`, { goal: 'Add a record in Contactly for each lead' })).json<{
          designs: { trace: { capabilities?: { uses: { capability: string; means: { name: string } }[] } } }[];
        }>().designs[0]!;
        const uses = d.trace.capabilities?.uses ?? [];
        assert.ok(
          uses.some((u) => u.capability === 'records.record.create' && u.means.name === 'Contactly'),
          JSON.stringify(uses),
        );
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.server.close();
  }
});
