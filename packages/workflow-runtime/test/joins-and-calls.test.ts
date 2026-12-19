// G-6 (ADR 0056): joins over branches, a branch that fails without failing the run, and calls into another workflow of the component.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConnectorHost, MapVault, type Connector } from '@xo/connectors';
import { validateWorkflowComponent, type WorkflowComponent, type WorkflowDef } from '@xo/workflow-ir';
import { callRunId, RunStore, WorkflowRunner } from '../src/index.js';

const base = (id: string, steps: unknown[], extra: Record<string, unknown> = {}): WorkflowDef =>
  ({
    id,
    version: '1.0.0',
    triggers: [{ id: 't', kind: 'api' }],
    inputs: { n: { type: 'number', required: true } },
    steps,
    maxConcurrency: 4,
    runTimeoutMs: 60_000,
    cancellation: { onCancel: 'abandon' },
    ...extra,
  }) as unknown as WorkflowDef;

const set = (id: string, value: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'decide',
  determinism: 'deterministic',
  inputs: { n: { from: 'input.n' } },
  method: { kind: 'rules', rules: [{ id: 'r', when: 'n > -1000000', set: value }], onNoMatch: 'escalate' },
  outputs: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, { type: typeof v === 'number' ? 'number' : 'string' }])),
  timeoutMs: 1000,
  ...extra,
});

const comp = (workflows: WorkflowDef[], connectors: unknown[] = []): WorkflowComponent =>
  ({ formatVersion: '1.0', semanticsVersion: '1.0', connectors, workflows }) as unknown as WorkflowComponent;

const errors = (c: WorkflowComponent) =>
  validateWorkflowComponent(c)
    .issues.filter((i) => i.severity === 'error')
    .map((i) => i.code);

async function runner(
  c: WorkflowComponent,
  workflowId: string,
  conn?: { policy: Record<string, { grant: string[] }>; impl: Record<string, Connector> },
) {
  assert.deepEqual(errors(c), []);
  const dir = await mkdtemp(join(tmpdir(), 'xo-g6-'));
  return new WorkflowRunner({
    component: c,
    workflowId,
    store: new RunStore(join(dir, 'runs')),
    connectors: new ConnectorHost({
      component: c,
      policy: { connectors: conn?.policy ?? {} },
      implementations: conn?.impl ?? {},
      vault: new MapVault({}),
    }),
  });
}

describe('G-6: joins', () => {
  // two branches, each run only for one sign of n; a merge after them
  const branches = (joinKind: 'all' | 'any') =>
    comp([
      base(
        'wf',
        [
          set('pos', { label: 'positive' }, { runIf: 'n > 0' }),
          set('neg', { label: 'negative' }, { runIf: 'n < 0' }),
          set('merge', { done: 'yes' }, { needs: ['pos', 'neg'], join: joinKind }),
        ],
        { result: { done: { from: 'steps.merge.done' } }, requiresFeatures: ['rules', ...(joinKind === 'any' ? ['join_any'] : [])] },
      ),
    ]);

  it('"any" runs the merge when one branch ran, and skips it with them when none did; "all" runs it either way', async () => {
    const any = await runner(branches('any'), 'wf');
    assert.equal((await any.start({ inputs: { n: 5 } })).state, 'completed');
    const none = await any.start({ inputs: { n: 0 } });
    assert.equal(none.state, 'escalated', 'the result needs the merge, which was skipped with both branches');
    assert.equal(none.escalation?.code, 'RESULT_UNAVAILABLE');
    const all = await runner(branches('all'), 'wf');
    assert.equal((await all.start({ inputs: { n: 0 } })).state, 'completed');
  });

  it('a branch with onError "skip" fails on its own and the run goes on through an "any" join', async () => {
    const failing: Connector = {
      kind: 'http',
      operations: { lookup: { sideEffect: 'read', execute: async () => ({ ok: false, code: 'NOT_FOUND', message: 'no such record' }) } },
    };
    const c = comp(
      [
        base(
          'wf',
          [
            {
              id: 'fetch',
              type: 'act',
              determinism: 'deterministic',
              connector: 'crm',
              operation: 'lookup',
              sideEffect: 'read',
              inputs: { n: { from: 'input.n' } },
              timeoutMs: 1000,
              onError: 'skip',
            },
            set('fallback', { label: 'from rules' }),
            set('merge', { done: 'yes' }, { needs: ['fetch', 'fallback'], join: 'any' }),
          ],
          { result: { done: { from: 'steps.merge.done' } }, requiresFeatures: ['join_any', 'rules', 'skip_on_error'] },
        ),
      ],
      [{ id: 'crm', kind: 'http', operations: [{ name: 'lookup', sideEffect: 'read' }] }],
    );
    const r = await (await runner(c, 'wf', { policy: { crm: { grant: ['lookup'] } }, impl: { crm: failing } })).start({ inputs: { n: 1 } });
    assert.equal(r.state, 'completed', JSON.stringify(r));
    assert.deepEqual(r.outputs, { done: 'yes' });
  });

  it('a step with a side effect may not skip on error: an unknown outcome must escalate', () => {
    const c = comp(
      [
        base(
          'wf',
          [
            {
              id: 'pay',
              type: 'act',
              determinism: 'deterministic',
              connector: 'bank',
              operation: 'pay',
              sideEffect: 'write',
              idempotencyKey: 'p-{{input.n}}',
              timeoutMs: 1000,
              onError: 'skip',
            },
          ],
          { requiresFeatures: ['skip_on_error'] },
        ),
      ],
      [{ id: 'bank', kind: 'http', operations: [{ name: 'pay', sideEffect: 'write' }] }],
    );
    assert.ok(errors(c).includes('SKIP_ON_EFFECT'));
  });
});

describe('G-6: calls', () => {
  const child = base('price', [set('calc', { price: 42 })], {
    result: { price: { from: 'steps.calc.price' } },
    requiresFeatures: ['rules'],
  });
  const caller = (extra: Record<string, unknown> = {}, workflow = 'price') =>
    base(
      'order',
      [
        {
          id: 'quote',
          type: 'call',
          determinism: 'deterministic',
          workflow,
          inputs: { n: { from: 'input.n' } },
          outputs: { price: { type: 'number' } },
          timeoutMs: 5000,
          ...extra,
        },
      ],
      {
        result:
          extra['outputs'] !== undefined && Object.keys(extra['outputs'] as object).length === 0
            ? {}
            : { price: { from: 'steps.quote.price' } },
        requiresFeatures: ['subworkflow'],
      },
    );

  it('runs the callee to completion as a derived child run and reads its result; a repeat start finds the same child', async () => {
    const c = comp([caller(), child]);
    const r = await runner(c, 'order');
    const out = await r.start({ inputs: { n: 1 }, runId: 'run_parent' });
    assert.equal(out.state, 'completed', JSON.stringify(out));
    assert.deepEqual(out.outputs, { price: 42 });
    assert.match(callRunId('run_parent', 'quote'), /^call_[0-9a-f]{40}$/);
    assert.equal((await r.start({ inputs: { n: 1 }, runId: 'run_parent' })).accepted, false);
  });

  it("the callee's escalation escalates the caller, naming the child run", async () => {
    const esc = base(
      'price',
      [{ id: 'ask', type: 'escalate', determinism: 'human', target: 'Pricing desk', reason: 'no price list', timeoutMs: 1000 }],
      {
        result: {},
      },
    );
    const c = comp([caller({ determinism: 'human', outputs: {} }), esc]);
    const out = await (await runner(c, 'order')).start({ inputs: { n: 1 } });
    assert.equal(out.state, 'escalated');
    assert.equal(out.escalation?.code, 'CALLEE_ESCALATED');
    assert.match(out.escalation?.reason ?? '', /call_[0-9a-f]{40}/);
  });

  it('refuses an unknown callee, a cycle, a callee that runs a batch, unbound or unknown inputs, unknown outputs and a wrong determinism', () => {
    assert.ok(errors(comp([caller({}, 'nope'), child])).includes('CALL_UNKNOWN_WORKFLOW'));
    const loop = base(
      'price',
      [{ id: 'back', type: 'call', determinism: 'deterministic', workflow: 'order', inputs: { n: { from: 'input.n' } }, timeoutMs: 1000 }],
      {
        requiresFeatures: ['subworkflow'],
      },
    );
    assert.ok(errors(comp([caller(), loop])).includes('CALL_CYCLE'));
    const waits = base(
      'price',
      [
        {
          id: 'nap',
          type: 'wait',
          determinism: 'deterministic',
          for: { kind: 'timer', delayMs: 1000 },
          onTimeout: 'fail',
          timeoutMs: 2000,
        },
      ],
      {
        requiresFeatures: ['wait_timer'],
        result: {},
      },
    );
    // RT13: a callee that waits is allowed (the caller waits on it, call-waits.test.ts); a batch is not called
    assert.ok(!errors(comp([caller({ outputs: {} }), waits])).includes('CALL_CALLEE_WAITS'));
    const batch = {
      ...base('price', [set('calc', { price: 1 })], {
        result: {},
        forEach: { over: 'items', concurrency: 1, maxItems: 10 },
        requiresFeatures: ['for_each', 'rules'],
      }),
      inputs: { n: { type: 'number', required: true }, items: { type: 'json', required: true, maxBytes: 10_000 } },
    } as WorkflowDef;
    assert.ok(errors(comp([caller({ outputs: {} }), batch])).includes('CALL_CALLEE_WAITS'));
    assert.ok(errors(comp([caller({ inputs: {} }), child])).includes('CALL_INPUT_MISSING'));
    assert.ok(errors(comp([caller({ inputs: { n: { from: 'input.n' }, extra: { const: 1 } } }), child])).includes('CALL_INPUT_UNKNOWN'));
    assert.ok(errors(comp([caller({ outputs: { cost: { type: 'number' } } }), child])).includes('CALL_OUTPUT_UNKNOWN'));
    const human = base('price', [{ id: 'ask', type: 'escalate', determinism: 'human', target: 'Desk', reason: 'r', timeoutMs: 1000 }], {
      result: {},
    });
    assert.ok(errors(comp([caller({ outputs: {} }), human])).includes('DETERMINISM_MISMATCH'));
  });

  it('property: a call never gains a grant — the callee is refused exactly what it would be refused when run directly', async () => {
    const pay: Connector = {
      kind: 'http',
      operations: {
        pay: { sideEffect: 'write', execute: async () => ({ ok: true }) },
        refund: { sideEffect: 'write', execute: async () => ({ ok: true }) },
      },
    };
    const decl = [
      {
        id: 'bank',
        kind: 'http',
        operations: [
          { name: 'pay', sideEffect: 'write' },
          { name: 'refund', sideEffect: 'write' },
        ],
      },
    ];
    const effect = (op: string) =>
      base(
        'effect',
        [
          {
            id: 'do',
            type: 'act',
            determinism: 'deterministic',
            connector: 'bank',
            operation: op,
            sideEffect: 'write',
            idempotencyKey: `${op}-{{input.n}}`,
            inputs: { n: { from: 'input.n' } },
            timeoutMs: 1000,
          },
        ],
        {
          result: {},
        },
      );
    for (const op of ['pay', 'refund'])
      for (const grant of [[], ['pay'], ['refund'], ['pay', 'refund']]) {
        const c = comp([caller({ workflow: 'effect', outputs: {} }, 'effect'), effect(op)], decl);
        const policy = { bank: { grant } };
        const direct = await (await runner(c, 'effect', { policy, impl: { bank: pay } })).start({ inputs: { n: 1 } });
        const called = await (await runner(c, 'order', { policy, impl: { bank: pay } })).start({ inputs: { n: 1 } });
        assert.equal(direct.state === 'completed', called.state === 'completed', `${op} with grant [${grant.join(',')}]`);
        assert.equal(direct.state === 'completed', grant.includes(op));
      }
  });
});
