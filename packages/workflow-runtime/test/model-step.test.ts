// ADR 0055 — the engine runs a governed model step through its host, re-checks every value, and escalates whatever it cannot trust.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConnectorHost, MapVault } from '@xo/connectors';
import { validateWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import { explainRun, ModelStepRefused, RunStore, WorkflowRunner, type ModelStepHost } from '../src/index.js';

const component = (): WorkflowComponent => {
  const c = {
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [],
    workflows: [
      {
        id: 'wf',
        version: '1.0.0',
        triggers: [{ id: 't', kind: 'api' }],
        inputs: { note: { type: 'string', required: true, maxBytes: 4000 } },
        steps: [
          {
            id: 'sort',
            type: 'model',
            determinism: 'model_assisted',
            task: 'classify',
            instruction: 'Say whether the note is a complaint.',
            inputs: { note: { from: 'input.note' } },
            outputs: { kind: { type: 'enum', enum: ['complaint', 'other'] }, reason: { type: 'string', maxBytes: 200 } },
            maxModelCalls: 2,
            timeoutMs: 5000,
          },
        ],
        result: { kind: { from: 'steps.sort.kind' } },
        maxConcurrency: 1,
        runTimeoutMs: 60_000,
        cancellation: { onCancel: 'abandon' },
        requiresFeatures: ['model_step'],
      },
    ],
  } as unknown as WorkflowComponent;
  assert.deepEqual(
    validateWorkflowComponent(c).issues.filter((i) => i.severity === 'error'),
    [],
  );
  return c;
};

async function runner(host?: ModelStepHost, extra: { preview?: boolean } = {}) {
  const c = component();
  const dir = await mkdtemp(join(tmpdir(), 'xo-model-step-'));
  return new WorkflowRunner({
    component: c,
    workflowId: 'wf',
    store: new RunStore(join(dir, 'runs')),
    connectors: new ConnectorHost({ component: c, policy: { connectors: {} }, implementations: {}, vault: new MapVault({}) }),
    ...(host !== undefined ? { modelSteps: host } : {}),
    ...extra,
  });
}

const answering = (values: Record<string, unknown>, modelCalls = 1, seen: unknown[] = []): ModelStepHost => ({
  run: async (req) => {
    seen.push(req);
    return { values: values as never, modelCalls };
  },
});

describe('ADR 0055: the engine and a model step', () => {
  it('RT17 (R1): the model that answered is journaled with the step, and the explanation names it; a bad report is not kept', async () => {
    for (const [reported, kept] of [
      [
        { provider: 'anthropic', model: 'claude-x-20261001' },
        { provider: 'anthropic', model: 'claude-x-20261001' },
      ],
      [{ provider: '', model: 'm' }, undefined],
      [{ provider: 7, model: 'm' }, undefined],
    ] as const) {
      const host: ModelStepHost = {
        run: async () => ({ values: { kind: 'other', reason: 'x' }, modelCalls: 1, model: reported as never }),
      };
      const c = component();
      const dir = await mkdtemp(join(tmpdir(), 'xo-model-step-id-'));
      const store = new RunStore(join(dir, 'runs'));
      const r = await new WorkflowRunner({
        component: c,
        workflowId: 'wf',
        store,
        connectors: new ConnectorHost({ component: c, policy: { connectors: {} }, implementations: {}, vault: new MapVault({}) }),
        modelSteps: host,
      }).start({ inputs: { note: 'n' } });
      assert.equal(r.state, 'completed');
      const x = await explainRun(store, c.workflows[0]!, r.runId);
      const step = x.steps.find((s) => s.step === 'sort')!;
      assert.equal(step.modelCalls, 1);
      assert.deepEqual(step.model, kept);
      const succeeded = (await store.read(r.runId)).find((e) => e.type === 'step_succeeded')!;
      assert.deepEqual((succeeded.data as { model?: unknown }).model, kept);
    }
  });

  it('passes the step to the host with its inputs, typed outputs and budget, and returns the checked values', async () => {
    const seen: unknown[] = [];
    const r = await (
      await runner(answering({ kind: 'complaint', reason: 'it says the parcel arrived broken' }, 1, seen))
    ).start({
      inputs: { note: 'My parcel arrived broken.' },
    });
    assert.equal(r.state, 'completed');
    assert.deepEqual(r.outputs, { kind: 'complaint' });
    const req = seen[0] as Record<string, unknown>;
    assert.equal(req['task'], 'classify');
    assert.equal(req['step'], 'sort');
    assert.equal(req['maxModelCalls'], 2);
    assert.deepEqual(req['inputs'], { note: 'My parcel arrived broken.' });
    assert.deepEqual(Object.keys(req['outputs'] as object), ['kind', 'reason']);
  });

  it('escalates a value outside its declared type or enum, and a missing value, whatever the host returned', async () => {
    for (const values of [{ kind: 'angry', reason: 'x' }, { kind: 'complaint', reason: 7 }, { kind: 'complaint' }]) {
      const r = await (await runner(answering(values))).start({ inputs: { note: 'n' } });
      assert.equal(r.state, 'escalated', JSON.stringify(values));
      assert.equal(r.escalation?.code, 'MODEL_OUTPUT_INVALID');
    }
  });

  it('escalates when the host reports more model calls than the step allows', async () => {
    const r = await (await runner(answering({ kind: 'other', reason: 'x' }, 3))).start({ inputs: { note: 'n' } });
    assert.equal(r.escalation?.code, 'MODEL_CALL_BUDGET');
  });

  it("escalates the host's refusal with its code, never retrying and never guessing", async () => {
    let calls = 0;
    const host: ModelStepHost = {
      run: async () => {
        calls++;
        throw new ModelStepRefused('MODEL_STEPS_OFF', 'model steps are off for this workspace');
      },
    };
    const r = await (await runner(host)).start({ inputs: { note: 'n' } });
    assert.equal(r.state, 'escalated');
    assert.equal(r.escalation?.code, 'MODEL_STEPS_OFF');
    assert.equal(calls, 1);
  });

  it('a preview never calls the model: what follows a model step cannot be shown exactly', async () => {
    let calls = 0;
    const host: ModelStepHost = { run: async () => (calls++, { values: { kind: 'other', reason: 'x' }, modelCalls: 1 }) };
    const r = await (await runner(host, { preview: true })).start({ inputs: { note: 'n' } });
    assert.equal(r.escalation?.code, 'PREVIEW_NOT_EXACT');
    assert.equal(calls, 0);
  });

  it('a runner with no model step host refuses the workflow before anything runs', async () => {
    await assert.rejects(runner(undefined), /model_step/);
  });
});
