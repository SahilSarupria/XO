// ADR 0055 — the governed model step: typed outputs only, and what a model produced reaches an effect only through a person.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DETERMINISTIC_HOST, negotiateWorkflows, usedFeatures, validateWorkflowComponent, type WorkflowComponent } from '../src/index.js';

function doc(steps: unknown[], features: string[] = ['approve', 'model_step']): WorkflowComponent {
  return {
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [{ id: 'mail', kind: 'smtp', operations: [{ name: 'send', sideEffect: 'irreversible', secrets: ['SMTP_PASSWORD'] }] }],
    workflows: [
      {
        id: 'wf',
        version: '1.0.0',
        triggers: [{ id: 't', kind: 'api' }],
        inputs: { note: { type: 'string', required: true, maxBytes: 4000 }, who: { type: 'string', required: true } },
        steps,
        maxConcurrency: 2,
        runTimeoutMs: 60000,
        cancellation: { onCancel: 'abandon' },
        requiresFeatures: features,
      },
    ],
  } as unknown as WorkflowComponent;
}

const draft = {
  id: 'draft',
  type: 'model',
  determinism: 'model_assisted',
  task: 'draft',
  instruction: 'Write a short, polite reply that answers the note.',
  inputs: { note: { from: 'input.note' } },
  outputs: { body: { type: 'string', maxBytes: 4000 }, tone: { type: 'enum', enum: ['ok', 'unsure'] } },
  restore: ['body'],
  timeoutMs: 30000,
};
const approve = {
  id: 'review',
  type: 'approve',
  determinism: 'human',
  needs: ['draft'],
  inputs: { body: { from: 'steps.draft.body' } },
  roles: ['reviewer'],
  summary: 'Check the reply before it is sent',
  evidence: ['body'],
  onTimeout: 'escalate',
  onError: 'escalate',
  outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
  timeoutMs: 86_400_000,
};
const send = (needs: string[], inputs: Record<string, unknown> = { body: { from: 'steps.draft.body' }, to: { from: 'input.who' } }) => ({
  id: 'send',
  type: 'act',
  determinism: 'deterministic',
  needs,
  inputs,
  connector: 'mail',
  operation: 'send',
  sideEffect: 'irreversible',
  idempotencyKey: 'send:{{run.id}}',
  timeoutMs: 5000,
});
const codes = (c: WorkflowComponent) =>
  validateWorkflowComponent(c)
    .issues.filter((i) => i.severity === 'error')
    .map((i) => i.code);

describe('ADR 0055: the model step', () => {
  it('a draft, approved by a person, then sent, is valid and declares model_step', () => {
    const c = doc([draft, approve, send(['review'])]);
    assert.deepEqual(codes(c), []);
    assert.ok(usedFeatures(c.workflows[0]!).includes('model_step'));
  });

  it('refuses an effect that depends on a model step with no approval between them', () => {
    assert.ok(codes(doc([draft, send(['draft'])], ['model_step'])).includes('MODEL_OUTPUT_UNAPPROVED'));
    // an approval that does not itself depend on the model step does not count
    const unrelated = { ...approve, needs: [], inputs: { who: { from: 'input.who' } }, evidence: ['who'] };
    assert.ok(codes(doc([draft, unrelated, send(['draft', 'review'])])).includes('MODEL_OUTPUT_UNAPPROVED'));
  });

  it('refuses a model output as a recipient, an attachment or an amount, even after approval', () => {
    for (const name of ['to', 'cc', 'recipients', 'attachment', 'amount', 'refund_amount', 'totalAmount']) {
      const c = doc([draft, approve, send(['review'], { body: { from: 'steps.draft.body' }, [name]: { from: 'steps.draft.body' } })]);
      assert.ok(codes(c).includes('MODEL_OUTPUT_FORBIDDEN_INPUT'), name);
    }
  });

  it('refuses untyped or unbounded outputs, a restore that is not a string output, and a wrong determinism', () => {
    assert.ok(codes(doc([{ ...draft, outputs: {} }], ['model_step'])).includes('NO_OUTPUTS'));
    assert.ok(
      codes(doc([{ ...draft, outputs: { x: { type: 'json', maxBytes: 10 } }, restore: [] }], ['model_step'])).includes('MODEL_JSON_OUTPUT'),
    );
    assert.ok(codes(doc([{ ...draft, outputs: { body: { type: 'string' } } }], ['model_step'])).includes('MODEL_STRING_UNBOUNDED'));
    assert.ok(codes(doc([{ ...draft, restore: ['tone'] }], ['model_step'])).includes('MODEL_RESTORE_NOT_STRING'));
    assert.ok(codes(doc([{ ...draft, determinism: 'deterministic' }], ['model_step'])).includes('DETERMINISM_MISMATCH'));
    assert.ok(codes(doc([{ ...draft, idempotencyKey: 'k:{{run.id}}' }], ['model_step'])).includes('KEY_NOT_ALLOWED'));
    assert.ok(codes(doc([{ ...draft, task: 'decide' }], ['model_step'])).length > 0, 'the task is a closed set');
  });

  it('a host without a model refuses the workflow before it starts', () => {
    const neg = negotiateWorkflows(doc([draft, approve, send(['review'])]), DETERMINISTIC_HOST);
    assert.equal(neg.refused.length, 1);
    assert.match(neg.refused[0]!.reasons.join(), /model_step/);
  });
});
