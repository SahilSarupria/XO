/**
 * RT12 — undo, end to end through the API, against a system on this machine that behaves like a vendor's test mode (it gives each
 * new record its own id, and deletes by that id): a person cancels a run after two changes; XO stops before the next, undoes both
 * by the ids the system gave them, and reads each back to see it is gone. An undo the system accepts but does not do is caught by
 * the read-back and handed to a person.
 *
 * The same flow against a real vendor's test mode runs only with its key (see stripe-sandbox.test.ts); this workspace cannot reach
 * one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS =
  'Member ID,Full Name,Email\nM-1001,Asha Rao,asha@mail.example\nM-1002,Ben Ortiz,ben@mail.example\nM-1003,Chen Wei,chen@mail.example\nM-1004,Dina Shah,dina@mail.example\n';

interface Seen {
  method: string;
  path: string;
  idempotencyKey?: string;
}

/** A records system: ids of its own (rec_1, rec_2…), found by the member's reference, deleted by its own id. */
function recordsSystem(opts: { ignoreDeletes?: boolean } = {}) {
  const seen: Seen[] = [];
  const records = new Map<string, { id: string; ref: string }>();
  let n = 0;
  let hold: { arrived: () => void; release: Promise<void> } | undefined;
  let arrivedResolve!: () => void;
  const arrived = new Promise<void>((r) => (arrivedResolve = r));
  let releaseResolve!: () => void;
  const release = new Promise<void>((r) => (releaseResolve = r));
  hold = { arrived: arrivedResolve, release };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      void (async () => {
        const url = new URL(req.url ?? '/', 'http://x');
        seen.push({
          method: req.method ?? '',
          path: url.pathname,
          ...(typeof req.headers['idempotency-key'] === 'string' ? { idempotencyKey: req.headers['idempotency-key'] } : {}),
        });
        const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
        if (req.headers['x-api-key'] !== 'rs-key-123') return send(401, { error: 'no key' });
        if (req.method === 'POST' && url.pathname === '/api/records') {
          const ref = String((JSON.parse(raw) as { ref?: unknown }).ref ?? '');
          if (ref === 'M-1003' && hold !== undefined) {
            // the third change waits here until the test has cancelled the run, then the system refuses it
            hold.arrived();
            await hold.release;
            return send(503, { error: 'try later' });
          }
          const id = `rec_${++n}`;
          records.set(id, { id, ref });
          return send(201, { id });
        }
        const byRef = /^\/api\/records\/by-ref\/([^/]+)$/.exec(url.pathname);
        if (req.method === 'GET' && byRef !== null) {
          const r = [...records.values()].find((x) => x.ref === decodeURIComponent(byRef[1]!));
          return send(200, r === undefined ? { found: false } : { found: true, id: r.id });
        }
        const one = /^\/api\/records\/(rec_\d+)$/.exec(url.pathname);
        if (req.method === 'DELETE' && one !== null) {
          if (!records.has(one[1]!)) return send(404, { error: 'no such record' });
          if (opts.ignoreDeletes !== true) records.delete(one[1]!);
          return send(200, { deleted: true });
        }
        send(404, { error: 'not found' });
      })();
    });
  });
  return { server, seen, records, arrived, release: () => releaseResolve() };
}

/** Waits for a promise, or fails with what the system looked like when it did not come. */
async function within(p: Promise<void>, ms: number, state: () => Promise<string>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), ms)));
  const r = await Promise.race([p.then(() => 'ok' as const), late]);
  clearTimeout(timer);
  if (r === 'late') assert.fail(`the third change never reached the system: ${await state()}`);
}

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  escalation?: { code: string; reason: string };
  outcome?: { headline: string; gaps: { reason: string; count: number; labels: string[] }[] };
};

async function setUp(fake: ReturnType<typeof recordsSystem>, dir: string) {
  const port = (fake.server.address() as AddressInfo).port;
  const server = await TestServer.start({
    workspaceDataDir: dir,
    credentials: { masterKey: randomBytes(32), clients: { google: undefined, microsoft: undefined }, redirectUri: 'https://xo.example/cb' },
    emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
  });
  try {
    return await prepare(server, fake);
  } catch (e) {
    await server.stop();
    throw e;
  }
}

async function prepare(server: TestServer, fake: ReturnType<typeof recordsSystem>) {
  const port = (fake.server.address() as AddressInfo).port;
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
  const added = await server.request('POST', `${base}/integrations`, {
    name: 'Rosterly',
    system: 'crm',
    url: `http://127.0.0.1:${port}/api`,
    auth: { kind: 'header', header: 'X-Api-Key' },
    key: 'rs-key-123',
  });
  assert.equal(added.status, 201, added.bodyText);
  const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
  const put = async (b: Record<string, unknown>) => {
    const r = await server.request('PUT', `${I}/operations`, b);
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ operation: { operationId: string } }>().operation.operationId;
  };
  const find = await put({
    capability: 'records.record.find',
    label: 'Find member',
    method: 'GET',
    path: '/records/by-ref/{reference}',
    outputs: { 'Record id': '/id', 'Record found': '/found' },
  });
  const create = await put({
    capability: 'records.record.create',
    label: 'Add member',
    method: 'POST',
    path: '/records',
    body: { ref: '{reference}', name: '{name}' },
    outputs: { 'Record id': '/id' },
  });
  const remove = await put({
    capability: 'records.record.delete',
    label: 'Remove member',
    method: 'DELETE',
    path: '/records/{reference}',
    outputs: { Deleted: '/deleted' },
  });
  assert.equal((await server.request('POST', `${I}/operations/${find}/verify`, { sample: { reference: 'M-0000' } })).status, 200);
  for (const [op, sample] of [
    [create, { reference: 'M-9', name: 'Test' }],
    [remove, { reference: 'rec_0' }],
  ] as const) {
    const ask = (await server.request('POST', `${I}/operations/${op}/verify`, { sample })).json<{ digest: string }>();
    const ok = await server.request('POST', `${I}/operations/${op}/verify`, { sample, confirm: ask.digest });
    assert.equal(ok.status, 200, ok.bodyText);
  }
  assert.equal(fake.seen.filter((s) => s.method !== 'GET').length, 0, 'checking the changes sent nothing');

  const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Add a record in Rosterly for each member' });
  assert.equal(made.status, 201, made.bodyText);
  const d = made.json<{
    designs: {
      designId: string;
      digest: string;
      component: { workflows: { steps: { id: string; type: string; compensatedBy?: string }[]; cancellation: { onCancel: string } }[] };
    }[];
  }>().designs[0]!;
  // the change can be undone: the design binds the system's delete as its undo
  const wfDef = d.component.workflows[0]!;
  assert.equal(wfDef.cancellation.onCancel, 'compensate');
  assert.ok(
    wfDef.steps.some((s) => s.type === 'compensate'),
    JSON.stringify(wfDef.steps.map((s) => s.type)),
  );
  const approved = await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, {
    digest: d.digest,
    acknowledgeWarnings: true,
  });
  assert.equal(approved.status, 201, approved.bodyText);
  const W = `${base}/constructed-workflows/${approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId}`;
  const started = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
  assert.equal(started.state, 'waiting', JSON.stringify(started));
  return { server, base, W, waiting: started.waitingFor[0]! };
}

test('RT12: a person cancels a run after two changes; XO starts no more, undoes both by the ids the system gave, and reads each back', async () => {
  const fake = recordsSystem();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  try {
    await withTempDir('xo-undo-e2e-', async (dir) => {
      const { server, W, waiting } = await setUp(fake, dir);
      try {
        // approving starts the changes; the third waits in the other system
        const deciding = server.request('POST', `${W}/runs/${waiting.runId}/approvals/${waiting.approvalId}`, {
          action: 'approve',
          digest: waiting.digest,
        });
        await within(fake.arrived, 15_000, async () =>
          JSON.stringify({ seen: fake.seen, run: (await server.request('GET', `${W}/runs/${waiting.runId}`)).bodyText.slice(0, 1500) }),
        );
        assert.deepEqual(
          [...fake.records.values()].map((r) => [r.id, r.ref]),
          [
            ['rec_1', 'M-1001'],
            ['rec_2', 'M-1002'],
          ],
        );
        // a person cancels while the third is in flight
        const cancel = await server.request('POST', `${W}/runs/${waiting.runId}/cancel`, { reason: 'wrong list of members' });
        assert.ok(cancel.status === 200 || cancel.status === 202, cancel.bodyText);
        fake.release();
        const decided = await deciding;
        assert.equal(decided.status, 200, decided.bodyText);

        const run = (await server.request('GET', `${W}/runs/${waiting.runId}`)).json<{ run: Run }>().run;
        assert.equal(run.state, 'compensated', JSON.stringify(run));
        // nothing is left in the other system, the fourth change was never started, and each undo named the system's own id
        assert.equal(fake.records.size, 0, JSON.stringify([...fake.records.values()]));
        const creates = fake.seen.filter((s) => s.method === 'POST').map((s) => s.path);
        assert.equal(creates.length, 3, 'M-1004 was not started after the cancel');
        const deletes = fake.seen.filter((s) => s.method === 'DELETE');
        assert.deepEqual(deletes.map((s) => s.path).sort(), ['/api/records/rec_1', '/api/records/rec_2']);
        assert.ok(deletes.every((s) => s.idempotencyKey !== undefined && s.idempotencyKey.length > 0));
        // each undo was read back after it, and found gone
        const order = fake.seen.map((s) => `${s.method} ${s.path}`);
        for (const [rec, ref] of [
          ['rec_1', 'M-1001'],
          ['rec_2', 'M-1002'],
        ] as const) {
          const del = order.indexOf(`DELETE /api/records/${rec}`);
          assert.ok(order.indexOf(`GET /api/records/by-ref/${ref}`, del) > del, `${ref} was read back after its undo`);
        }
        // the run's outcome says so in words
        const outcome = (await server.request('GET', `${W}/runs/${waiting.runId}?detail=1`)).json<{ run: Run }>().run.outcome;
        const gaps = Object.fromEntries((outcome?.gaps ?? []).map((g) => [g.reason, g.labels]));
        assert.deepEqual(gaps['made, then undone when the run was cancelled'], ['Asha Rao', 'Ben Ortiz'], JSON.stringify(outcome));
        assert.deepEqual(gaps['not made (the run was cancelled first)'], ['Dina Shah'], JSON.stringify(outcome));
        assert.match(outcome?.headline ?? '', /^0 of 4 members were changed/);
        // a second cancel changes nothing
        const again = await server.request('POST', `${W}/runs/${waiting.runId}/cancel`, {});
        assert.ok(again.status < 500, again.bodyText);
        assert.equal(fake.seen.filter((s) => s.method === 'DELETE').length, 2, 'nothing is undone twice');
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.server.close();
  }
});

test('RT12: an undo the system accepts but does not do is caught by the read-back and handed to a person', async () => {
  const fake = recordsSystem({ ignoreDeletes: true });
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  try {
    await withTempDir('xo-undo-e2e-ignored-', async (dir) => {
      const { server, W, waiting } = await setUp(fake, dir);
      try {
        const deciding = server.request('POST', `${W}/runs/${waiting.runId}/approvals/${waiting.approvalId}`, {
          action: 'approve',
          digest: waiting.digest,
        });
        await within(fake.arrived, 15_000, async () => JSON.stringify(fake.seen));
        await server.request('POST', `${W}/runs/${waiting.runId}/cancel`, {});
        fake.release();
        assert.equal((await deciding).status, 200);
        const run = (await server.request('GET', `${W}/runs/${waiting.runId}`)).json<{ run: Run }>().run;
        assert.equal(run.state, 'escalated', JSON.stringify(run));
        assert.equal(run.escalation?.code, 'COMPENSATION_FAILED', JSON.stringify(run));
        assert.match(run.escalation?.reason ?? '', /reading it back still shows the change as it was made/);
        assert.equal(fake.records.size, 2, 'the system still has both');
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.server.close();
  }
});
