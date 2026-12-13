/**
 * ADR 0092 end to end. A climbing gym declares its accounting system (a fake one on this machine, “Ledgerly”), checks each
 * operation, and asks in its own words for work no XO step does: verify each member's payment there, then add a record there for
 * those who paid. XO reads the needs, finds the means among the capability contracts, builds the workflow on the one engine, and
 * a person approves exactly what will change before anything does. Each change is done once, read back, and one whose outcome is
 * unknown is handed to a person and never tried again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { lowerGoalPlan } from '../src/constructed/engine.js';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS =
  'Member ID,Full Name,Email,Fee\nM-1001,Asha Rao,asha@mail.example,1200\nM-1002,Ben Ortiz,ben@mail.example,1200\nM-1003,Chen Wei,chen@mail.example,900\nM-1004,Dina Shah,dina@mail.example,1500\nM-1005,Eli Park,eli@mail.example,900\n';
const PAID: Record<string, boolean> = { 'M-1001': true, 'M-1002': false, 'M-1003': true, 'M-1005': true };

interface Seen {
  method: string;
  url: string;
  key?: string;
  idempotencyKey?: string;
  body?: Record<string, unknown>;
}

/** Ledgerly: payments to look up, records to add and read back. M-1004's payment cannot be read; adding M-1005 never answers. */
function ledgerly() {
  const seen: Seen[] = [];
  const records = new Map<string, Record<string, unknown>>();
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const body = raw !== '' ? (JSON.parse(raw) as Record<string, unknown>) : undefined;
      seen.push({
        method: req.method ?? '',
        url: `${url.pathname}${url.search}`,
        ...(typeof req.headers['x-api-key'] === 'string' ? { key: req.headers['x-api-key'] } : {}),
        ...(typeof req.headers['idempotency-key'] === 'string' ? { idempotencyKey: req.headers['idempotency-key'] } : {}),
        ...(body !== undefined ? { body } : {}),
      });
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-api-key'] !== 'ledgerly-key-123') return send(401, { error: 'no key' });
      if (req.method === 'GET' && url.pathname === '/api/payments') {
        const ref = url.searchParams.get('ref') ?? '';
        if (ref === 'M-1004') return send(503, { error: 'try later' });
        return send(200, { reference: ref, paid: PAID[ref] === true, amount: PAID[ref] === true ? 1200 : 0 });
      }
      if (req.method === 'POST' && url.pathname === '/api/records') {
        const ref = String(body?.['ref'] ?? '');
        if (ref === 'M-1005') return send(502, { error: 'upstream timeout' });
        records.set(ref, { id: `R-${ref}`, ref, name: body?.['name'] });
        return send(201, { id: `R-${ref}` });
      }
      const m = /^\/api\/records\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && m !== null) {
        const r = records.get(decodeURIComponent(m[1]!));
        return send(200, r === undefined ? { found: false } : { found: true, id: r['id'] });
      }
      send(404, { error: 'not found' });
    });
  });
  return { server, seen, records };
}

type Cap = { id: string; state: string; means: { providerId: string; state: string; why: string; integrationId?: string }[] };
type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
  outputs?: Record<string, unknown>;
};

test('capabilities: declared, checked, discovered from the goal, approved, done once, read back, unknowns to a person', async () => {
  const fake = ledgerly();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-capabilities-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/oauth/callback',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
        const caps = async () =>
          (await server.request('GET', `${base}/capabilities`)).json<{ capabilities: Cap[]; counts: Record<string, number> }>();
        const stateOf = async (id: string) => (await caps()).capabilities.find((c) => c.id === id)!.state;

        // before anything is declared: XO can do it once something is connected
        const first = await caps();
        assert.ok(first.counts['total']! >= 35);
        assert.equal(await stateOf('finance.payment.verify'), 'available');
        assert.equal(await stateOf('data.rows.filter'), 'authorized');

        // a manager declares the system; its address and key are never shown back
        const added = await server.request('POST', `${base}/integrations`, {
          name: 'Ledgerly',
          system: 'accounting',
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-Api-Key' },
          key: 'ledgerly-key-123',
        });
        assert.equal(added.status, 201, added.bodyText);
        const integrationId = added.json<{ integration: { integrationId: string } }>().integration.integrationId;
        const listed = (await server.request('GET', `${base}/integrations`)).bodyText;
        for (const secret of ['ledgerly-key-123', `${port}/api`]) {
          assert.ok(!added.bodyText.includes(secret) && !listed.includes(secret), `“${secret}” was shown back`);
        }
        const I = `${base}/integrations/${integrationId}`;
        const put = async (b: Record<string, unknown>) => {
          const r = await server.request('PUT', `${I}/operations`, b);
          assert.equal(r.status, 201, r.bodyText);
          return r.json<{ operation: { operationId: string } }>().operation.operationId;
        };
        // operations are checked against their contracts when declared
        const refused = await server.request('PUT', `${I}/operations`, {
          capability: 'records.record.create',
          label: 'Add member',
          method: 'GET',
          path: '/records',
          outputs: {},
        });
        assert.equal(refused.status, 400);
        assert.match(refused.json<{ error: { message: string } }>().error.message, /changes something, so it is not a GET/);
        const verify = await put({
          capability: 'finance.payment.verify',
          label: 'Check payment',
          method: 'GET',
          path: '/payments',
          query: { ref: '{reference}' },
          outputs: { Paid: '/paid', 'Amount paid': '/amount' },
        });
        const find = await put({
          capability: 'records.record.find',
          label: 'Find member',
          method: 'GET',
          path: '/records/{reference}',
          outputs: { 'Record id': '/id', 'Record found': '/found' },
        });
        const create = await put({
          capability: 'records.record.create',
          label: 'Add member',
          method: 'POST',
          path: '/records',
          body: { ref: '{reference}', name: '{name}', email: '{email}' },
          outputs: { 'Record id': '/id' },
        });
        assert.equal(await stateOf('finance.payment.verify'), 'unverified');

        // reads are checked by a live call; a change by confirming its exact request (nothing is sent)
        const v1 = await server.request('POST', `${I}/operations/${verify}/verify`, { sample: { reference: 'M-1001' } });
        assert.equal(v1.status, 200, v1.bodyText);
        assert.deepEqual(v1.json<{ result: { outputs: Record<string, string> } }>().result.outputs, { Paid: 'yes', 'Amount paid': '1200' });
        assert.equal(fake.seen.at(-1)!.key, 'ledgerly-key-123');
        assert.equal((await server.request('POST', `${I}/operations/${find}/verify`, { sample: { reference: 'M-0000' } })).status, 200);
        const posts = () => fake.seen.filter((s) => s.method === 'POST').length;
        const ask = await server.request('POST', `${I}/operations/${create}/verify`, {
          sample: { reference: 'M-9', name: 'Test', email: 't@x.example' },
        });
        assert.equal(ask.status, 200, ask.bodyText);
        assert.equal(ask.json<{ verified: boolean }>().verified, false);
        const { digest, request } = ask.json<{ digest: string; request: { method: string; path: string; body: unknown } }>();
        assert.deepEqual(request, { method: 'POST', path: '/records', body: { ref: 'M-9', name: 'Test', email: 't@x.example' } });
        assert.equal(posts(), 0, 'checking a change sends nothing');
        assert.equal(
          (
            await server.request('POST', `${I}/operations/${create}/verify`, {
              sample: { reference: 'M-9', name: 'Test', email: 't@x.example' },
              confirm: digest,
            })
          ).status,
          200,
        );
        assert.equal(await stateOf('finance.payment.verify'), 'authorized');
        assert.equal(await stateOf('records.record.create'), 'authorized');

        // the goal, in the gym's own words: the needs first, then the means
        const goal = 'Verify each member’s payment in Ledgerly, then add a record in Ledgerly for those who have paid';
        const discovered = await server.request('POST', `${base}/capabilities/discover`, { goal });
        assert.deepEqual(
          discovered.json<{ needs: { chosen?: { capability: string } }[] }>().needs.map((n) => n.chosen?.capability),
          ['finance.payment.verify', 'records.record.create'],
        );
        const made = await server.request('POST', `${base}/workflow-designs`, { goal });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{
          designs: {
            designId: string;
            digest: string;
            component: { connectors: { id: string; operations: { name: string; sideEffect: string }[] }[] };
            trace: {
              steps: string[];
              evidence: string[];
              notBuilt: string[];
              capabilities?: { uses: { capability: string; when?: { column: string; is: string } }[] };
            };
          }[];
        }>().designs[0]!;
        assert.deepEqual(
          d.trace.capabilities?.uses.map((u) => [u.capability, u.when?.column, u.when?.is]),
          [
            ['finance.payment.verify', undefined, undefined],
            ['records.record.create', 'Paid', 'yes'],
          ],
        );
        // the integration is its own connector; no undo is bound, since Ledgerly declared no delete operation
        assert.deepEqual(d.component.connectors.find((c) => c.id === integrationId)?.operations, [
          { name: 'finance_payment_verify', sideEffect: 'read' },
          { name: 'records_record_create', sideEffect: 'write' },
        ]);
        assert.ok(
          d.trace.steps.some((s) => s === 'Do: Create a record in another system through Ledgerly, for rows where “Paid” is yes'),
          d.trace.steps.join(' | '),
        );
        assert.ok(!d.trace.notBuilt.some((x) => /changing records/i.test(x)), d.trace.notBuilt.join(' | '));
        assert.equal(posts(), 0, 'designing changes nothing');

        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{
          workflow: { workflowId: string };
        }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        const run1 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run1.state, 'waiting', JSON.stringify(run1));
        const a = run1.waitingFor[0]!;
        // the person reads exactly what will change: the paid members, and who was left out and why
        assert.match(a.summary, /3 rows: Asha Rao \(reference: M-1001/);
        assert.match(a.summary, /Chen Wei/);
        assert.match(a.summary, /Eli Park/);
        assert.doesNotMatch(a.summary, /Ben Ortiz \(reference/);
        assert.match(a.summary, /Left out: Dina Shah \(“Paid” could not be read\)/);
        assert.equal(posts(), 0, 'nothing changes before approval');
        const done = (
          await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
        ).json<{
          run: Run;
        }>().run;
        // two added and read back; Eli's outcome is unknown, so a person is told, and it is not tried again
        assert.equal(done.state, 'escalated', JSON.stringify(done));
        assert.deepEqual([...fake.records.keys()].sort(), ['M-1001', 'M-1003']);
        const created = fake.seen.filter((s) => s.method === 'POST');
        assert.equal(created.length, 3);
        assert.ok(created.every((s) => typeof s.idempotencyKey === 'string' && s.idempotencyKey.startsWith('ce_')));
        assert.deepEqual(
          fake.seen
            .filter((s) => s.method === 'GET' && /^\/api\/records\/M-100[1-5]$/.test(s.url))
            .map((s) => s.url)
            .sort(),
          ['/api/records/M-1001', '/api/records/M-1003'],
          'each change that answered was read back',
        );

        const run2 = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run2.state, 'completed', `nothing new to do: ${JSON.stringify(run2)}`);
        assert.equal(fake.seen.filter((s) => s.method === 'POST').length, 3, 'nothing done twice, and the unknown is not retried');

        // a stop on the integration: its capabilities are not usable, and a run is held before its first call there
        const stop = await server.request('POST', `${base}/emergency-stops`, {
          scope: 'connector',
          target: integrationId,
          reason: 'checking the books',
        });
        assert.ok(stop.status === 201 || stop.status === 200, stop.bodyText);
        assert.equal(await stateOf('finance.payment.verify'), 'unavailable');
        const calls = fake.seen.length;
        // G14: the stop refuses the start itself, with the reason, before a run exists
        const stoppedStart = await server.request('POST', `${W}/runs`, {});
        assert.equal(stoppedStart.status, 412, stoppedStart.bodyText);
        assert.match(stoppedStart.bodyText, /emergency_stop/);
        assert.match(stoppedStart.bodyText, /checking the books/);
        assert.equal(fake.seen.length, calls, 'nothing was called while stopped');

        const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
        for (const e of ['integration.added', 'integration.operation_set', 'integration.operation_verified'])
          assert.ok(audit.includes(e), e);
        assert.ok(!audit.includes('ledgerly-key-123'));
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.server.close();
  }
});

test('capabilities: what cannot run here is said with what would close it, and an alternative when one fits', async () => {
  await withTempDir('xo-capabilities-gaps-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS));
      const r = await server.request('POST', `${base}/capabilities/discover`, {
        goal: 'Text each member a reminder, then send a fax to each member',
      });
      const needs = r.json<{ needs: { chosen?: unknown; candidates: { capability: string; gaps: string[] }[]; proposed?: string }[] }>()
        .needs;
      assert.equal(needs[0]!.chosen, undefined);
      assert.equal(needs[0]!.candidates[0]!.capability, 'communication.text.send');
      assert.match(needs[0]!.candidates[0]!.gaps.join(' '), /Integrations/);
      assert.match(needs[1]!.proposed ?? '', /no capability/);
      const made = await server.request('POST', `${base}/workflow-designs`, { goal: 'Update each member’s status in the CRM' });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { trace: { notBuilt: string[]; capabilities?: { uses: unknown[] } } }[] }>().designs[0]!;
      assert.equal(d.trace.capabilities?.uses.length ?? 0, 0, 'nothing is invented to run');
      assert.ok(
        d.trace.notBuilt.some((x) => /Integrations/.test(x)),
        d.trace.notBuilt.join(' | '),
      );
    } finally {
      await server.stop();
    }
  });
});

test('capabilities lower onto the one engine: reads, one approval, independent changes, an undo, a money ceiling, a person for failures', () => {
  const c = lowerGoalPlan({
    drafts: false,
    sends: false,
    report: false,
    capabilities: {
      reads: [{ id: 'read_u1', use: 'u1', connector: 'int_aaaaaaaaaaaaaaaaaaaaaaaa', operation: 'finance_payment_verify' }],
      effects: [
        {
          use: 'u2',
          connector: 'int_aaaaaaaaaaaaaaaaaaaaaaaa',
          operation: 'finance_bill_create',
          sideEffect: 'write',
          undo: 'finance_bill_void',
        },
        {
          use: 'u3',
          connector: 'int_aaaaaaaaaaaaaaaaaaaaaaaa',
          operation: 'finance_payment_initiate',
          sideEffect: 'irreversible',
          ceiling: 5000,
        },
        { use: 'u4', connector: 'xo', operation: 'invoke_capability', sideEffect: 'irreversible' },
      ],
    },
  }) as unknown as {
    workflows: {
      steps: { id: string; type: string; needs?: string[]; compensatedBy?: string }[];
      authority?: { ceilings: { max: number }[] };
      cancellation: { onCancel: string };
      requiresFeatures: string[];
    }[];
  };
  const wf = c.workflows[0]!;
  assert.deepEqual(
    wf.steps.map((s) => [s.id, s.type, s.needs?.join('+')]),
    [
      ['gather', 'act', undefined],
      ['read_u1', 'act', 'gather'],
      ['prepare', 'act', 'read_u1'],
      ['approve', 'approve', 'prepare'],
      ['do_u2', 'act', 'approve'],
      ['do_u3', 'act', 'approve'],
      ['do_u4', 'act', 'approve'],
      ['recover', 'escalate', 'do_u2+do_u3+do_u4'],
      ['undo_u2', 'compensate', undefined],
    ],
  );
  assert.equal(wf.steps.find((s) => s.id === 'do_u2')?.compensatedBy, 'undo_u2');
  assert.deepEqual(
    wf.authority?.ceilings.map((x) => x.max),
    [5000],
  );
  assert.equal(wf.cancellation.onCancel, 'compensate');
  assert.deepEqual([...wf.requiresFeatures].sort(), ['approve', 'authority_ceilings', 'compensation', 'join_any']);
});

test('an integration operation is held to its contract when declared', async () => {
  const { checkOperation } = await import('../src/capabilities/integrations.js');
  const err = (o: Record<string, unknown>) => {
    try {
      checkOperation({ label: 'x', method: 'POST', path: '/x', outputs: {}, ...o } as never);
      return '';
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.match(err({ capability: 'data.rows.filter' }), /XO’s own work/);
  assert.match(err({ capability: 'nothing.at.all' }), /not a capability XO knows/);
  assert.match(
    err({ capability: 'records.record.update', body: { ref: '{reference}', x: '{colour}' }, outputs: { Updated: '/ok' } }),
    /\{colour\} is not an input/,
  );
  assert.match(
    err({ capability: 'records.record.update', body: { status: '{status}' }, outputs: { Updated: '/ok' } }),
    /never sends “reference”/,
  );
  assert.match(err({ capability: 'records.record.delete', path: '/r/{reference}', method: 'DELETE' }), /say where “Deleted” is/);
  // money: the most one call and one run may move, always
  const pay = { capability: 'finance.payment.initiate', body: { to: '{payee}', amount: '{amount}' }, outputs: { 'Payment id': '/id' } };
  assert.match(err(pay), /maxAmount/);
  assert.match(err({ ...pay, maxAmount: 500 }), /maxRunTotal/);
  assert.match(err({ ...pay, maxAmount: 500, maxRunTotal: 100 }), /at least maxAmount/);
  assert.equal(err({ ...pay, maxAmount: 500, maxRunTotal: 5000 }), '');
  assert.match(err({ capability: 'finance.payment.verify', method: 'POST', query: { ref: '{reference}' } }), /only reads, so it is a GET/);
  assert.match(err({ capability: 'records.record.find', method: 'GET', path: '/r/../{reference}' }), /holds no query, spaces or \.\./);
});
