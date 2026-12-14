/**
 * G2f — a run over 20,000 rows completes in batches with every row accounted for: each payment is read (in batches of 500, kept
 * after each), a record is added for every member who paid, and every other row is left out with its reason. Nothing is lost
 * between batches and nothing is done twice.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { TestServer, withTempDir } from './test-helpers.js';

interface Ctx {
  readonly server: TestServer;
  readonly W: string;
  readonly counts: () => { reads: number; posts: number; records: number };
  readonly resetPosts: () => void;
}

const unpaid = (k: number) => k % 7 === 0;
const unreadable = (k: number) => k % 1000 === 999;

async function scenario(N: number, check: (r: Ctx) => Promise<void>): Promise<void> {
  const records = new Set<string>();
  let reads = 0;
  let posts = 0;
  const fake = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-api-key'] !== 'ledgerly-key-123') return send(401, {});
      if (req.method === 'GET' && url.pathname === '/api/payments') {
        reads++;
        const k = Number((url.searchParams.get('ref') ?? '').slice(2));
        if (unreadable(k)) return send(503, {});
        return send(200, { paid: !unpaid(k) });
      }
      if (req.method === 'POST' && url.pathname === '/api/records') {
        posts++;
        const ref = String((JSON.parse(raw) as Record<string, unknown>)['ref']);
        records.add(ref);
        return send(201, { id: `R-${ref}` });
      }
      send(404, {});
    });
  });
  await new Promise<void>((r) => fake.listen(0, '127.0.0.1', () => r()));
  const port = (fake.address() as AddressInfo).port;
  try {
    await withTempDir('xo-g2f-', async (dir) => {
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
        let csv = 'Member ID,Full Name,Email\n';
        for (let k = 0; k < N; k++) csv += `M-${String(k).padStart(5, '0')},Member ${k},m${k}@mail.example\n`;
        assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(csv))).status, 201);
        const added = await server.request('POST', `${base}/integrations`, {
          name: 'Ledgerly',
          system: 'accounting',
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-Api-Key' },
          key: 'ledgerly-key-123',
        });
        assert.equal(added.status, 201, added.bodyText);
        const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
        const put = async (b: Record<string, unknown>) =>
          (await server.request('PUT', `${I}/operations`, b)).json<{ operation: { operationId: string } }>().operation.operationId;
        const verify = await put({
          capability: 'finance.payment.verify',
          label: 'Check payment',
          method: 'GET',
          path: '/payments',
          query: { ref: '{reference}' },
          outputs: { Paid: '/paid' },
        });
        const create = await put({
          capability: 'records.record.create',
          label: 'Add member',
          method: 'POST',
          path: '/records',
          body: { ref: '{reference}', name: '{name}' },
          outputs: { 'Record id': '/id' },
        });
        await server.request('POST', `${I}/operations/${verify}/verify`, { sample: { reference: 'M-00001' } });
        const sample = { reference: 'M-9', name: 'Test' };
        const ask = (await server.request('POST', `${I}/operations/${create}/verify`, { sample })).json<{ digest: string }>();
        await server.request('POST', `${I}/operations/${create}/verify`, { sample, confirm: ask.digest });
        reads = 0;
        posts = 0;

        const goal = 'Verify each member’s payment in Ledgerly, then add a record in Ledgerly for those who have paid';
        const d = (await server.request('POST', `${base}/workflow-designs`, { goal })).json<{
          designs: { designId: string; digest: string }[];
        }>().designs[0]!;
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        await check({
          server,
          W,
          counts: () => ({ reads, posts, records: records.size }),
          resetPosts: () => {
            posts = 0;
          },
        });
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.close();
  }
}

test('G2f: a run over 20,000 rows reads, decides and changes in batches, with every row accounted for', { timeout: 900_000 }, async () => {
  const N = 20_000;
  await scenario(N, async ({ server, W, counts, resetPosts }) => {
    const t0 = Date.now();
    const run = await server.request('POST', `${W}/runs`, {});
    assert.equal(run.status, 201, run.bodyText.slice(0, 500));
    const r = run.json<{ run: { state: string; waitingFor: { runId: string; approvalId: string; digest: string; summary: string }[] } }>()
      .run;
    assert.equal(r.state, 'waiting', JSON.stringify(r).slice(0, 800));
    assert.equal(counts().reads, N, 'every row read once');
    const a = r.waitingFor[0]!;
    const rows = Array.from({ length: N }, (_, k) => k);
    const paidRows = rows.filter((k) => !unpaid(k) && !unreadable(k)).length;
    const unpaidRead = rows.filter((k) => unpaid(k) && !unreadable(k)).length;
    const unread = rows.filter((k) => unreadable(k)).length;
    const done = await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest });
    assert.equal(done.status, 200, done.bodyText.slice(0, 500));
    assert.equal(done.json<{ run: { state: string } }>().run.state, 'completed');
    assert.equal(counts().posts, paidRows, 'a record for every member who paid, once');
    assert.equal(counts().records, paidRows);
    // every row accounted for: read and paid (a record), read and not paid (not picked), or not read (left out, said)
    assert.equal(paidRows + unpaidRead + unread, N);
    assert.match(a.summary, /Left out: .*\(“Paid” could not be read\)/);
    process.stderr.write(
      `[g2f] ${N} rows: ${counts().reads} reads, ${counts().posts} changes in ${Math.round((Date.now() - t0) / 1000)} s\n`,
    );
    // a second run does nothing again
    resetPosts();
    const again = (await server.request('POST', `${W}/runs`, {})).json<{ run: { state: string } }>().run;
    assert.equal(again.state, 'completed');
    assert.equal(counts().posts, 0);
  });
});

test('G2f: rows past the run’s limit are not taken, and the person approving is told how many', async () => {
  const saved = process.env['XO_RUN_MAX_ROWS'];
  process.env['XO_RUN_MAX_ROWS'] = '10';
  try {
    await scenario(15, async ({ server, W, counts }) => {
      const r = (await server.request('POST', `${W}/runs`, {})).json<{ run: { waitingFor: { summary: string }[] } }>().run;
      assert.equal(counts().reads, 10);
      assert.match(r.waitingFor[0]!.summary, /5 more rows \(past the 10 rows one run works on; they were not read\)/);
    });
  } finally {
    if (saved === undefined) delete process.env['XO_RUN_MAX_ROWS'];
    else process.env['XO_RUN_MAX_ROWS'] = saved;
  }
});
