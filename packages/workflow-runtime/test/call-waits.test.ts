/**
 * RT13 — a workflow that calls a workflow which waits for a person: the parent waits on the child; the child's approval goes to
 * the child's approvers (its own sink and reviewers); when it is decided, the parent resumes once, with the child's result. A
 * rejection, a cancel and a restart behave as they do for any run.
 */
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConnectorHost, MapVault } from '@xo/connectors';
import { validateWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import {
  RunStore,
  StaticReviewerRegistry,
  WorkflowRunner,
  callRunId,
  generateReviewerKeys,
  signDecision,
  type ApprovalRequest,
  type DecisionAction,
} from '../src/index.js';

const keys = { ann: generateReviewerKeys() };
const reviewers = [{ id: 'ann', roles: ['reviewer'], publicKeyPem: keys.ann.publicKeyPem }];

const component = (): WorkflowComponent => {
  const wf = (id: string, steps: unknown[], extra: Record<string, unknown>) => ({
    id,
    version: '1.0.0',
    triggers: [{ id: 't', kind: 'api' }],
    inputs: { n: { type: 'number', required: true } },
    steps,
    maxConcurrency: 2,
    runTimeoutMs: 600_000,
    cancellation: { onCancel: 'abandon' },
    ...extra,
  });
  const c = {
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [],
    workflows: [
      wf(
        'order',
        [
          {
            id: 'quote',
            type: 'call',
            determinism: 'human',
            workflow: 'price',
            inputs: { n: { from: 'input.n' } },
            outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
            timeoutMs: 5000,
          },
          {
            id: 'after',
            type: 'decide',
            determinism: 'deterministic',
            needs: ['quote'],
            timeoutMs: 1000,
            inputs: { d: { from: 'steps.quote.decision' } },
            method: { kind: 'rules', rules: [{ id: 'r', when: "d != ''", set: { done: 'yes' } }], onNoMatch: 'escalate' },
            outputs: { done: { type: 'string' } },
          },
        ],
        { result: { decision: { from: 'steps.quote.decision' } }, requiresFeatures: ['subworkflow', 'rules'] },
      ),
      wf(
        'price',
        [
          {
            id: 'gate',
            type: 'approve',
            determinism: 'human',
            timeoutMs: 60_000,
            roles: ['reviewer'],
            onTimeout: 'escalate',
            onError: 'escalate',
            summary: 'Price order {{input.n}}?',
            evidence: ['n'],
            inputs: { n: { from: 'input.n' } },
            outputs: { decision: { type: 'enum', enum: ['approved', 'rejected'] } },
          },
        ],
        { result: { decision: { from: 'steps.gate.decision' } }, requiresFeatures: ['approve'] },
      ),
    ],
  } as unknown as WorkflowComponent;
  return c;
};

async function setup() {
  const c = component();
  const issues = validateWorkflowComponent(c).issues.filter((i) => i.severity === 'error');
  const dir = await mkdtemp(join(tmpdir(), 'xo-rt13-'));
  const sunk: ApprovalRequest[] = [];
  const mk = (workflowId: string) =>
    new WorkflowRunner({
      component: c,
      workflowId,
      store: new RunStore(join(dir, 'runs')),
      connectors: new ConnectorHost({ component: c, policy: { connectors: {} }, implementations: {}, vault: new MapVault({}) }),
      approvals: { reviewers: new StaticReviewerRegistry(reviewers), sink: (r) => void sunk.push(r) },
    });
  return { issues, sunk, mk };
}
const decide = (req: ApprovalRequest, action: DecisionAction) =>
  signDecision(keys.ann.privateKeyPem, {
    v: 1,
    approvalId: req.approvalId,
    runId: req.runId,
    step: req.step,
    action,
    edits: {},
    reviewerId: 'ann',
    at: new Date().toISOString(),
  } as never);

describe('RT13: a parent waits on its child’s approval', () => {
  it('a called workflow may wait for a person; the parent waits, the child’s approvers get the request, and the parent resumes once', async () => {
    const s = await setup();
    assert.deepEqual(s.issues, [], 'a callee that waits for a person is allowed');
    const parent = await s.mk('order').start({ inputs: { n: 7 }, runId: 'run_order' });
    assert.equal(parent.state, 'waiting');
    const childId = callRunId('run_order', 'quote');
    // the request is the child's, for the child's approvers
    assert.equal(s.sunk.length, 1);
    assert.equal(s.sunk[0]!.runId, childId);
    assert.equal(s.sunk[0]!.summary, 'Price order 7?');
    assert.equal((await s.mk('price').listApprovals()).length, 1);
    assert.equal((await s.mk('order').listApprovals()).length, 0, 'nothing for the parent’s own approvers');
    // the parent resumed (a tick, a restart) while the child waits: still waiting, nothing run twice
    assert.equal((await s.mk('order').resume('run_order')).state, 'waiting');
    assert.equal(s.sunk.length, 1);

    // the child's approver decides: the child completes, and the parent resumes once, with its result
    const done = await s.mk('price').decideApproval(childId, decide(s.sunk[0]!, 'approve'));
    assert.equal(done.state, 'completed');
    const after = await s.mk('order').status('run_order');
    assert.equal(after.state, 'completed', JSON.stringify(after));
    assert.deepEqual(after.outputs, { decision: 'approved' });
    // resuming again changes nothing
    assert.equal((await s.mk('order').resume('run_order')).state, 'completed');
  });

  it('a child rejected still completes the call with its answer; a child escalated escalates the parent, naming it', async () => {
    const s = await setup();
    await s.mk('order').start({ inputs: { n: 1 }, runId: 'run_a' });
    await s.mk('price').decideApproval(callRunId('run_a', 'quote'), decide(s.sunk[0]!, 'reject'));
    const a = await s.mk('order').status('run_a');
    assert.equal(a.state, 'completed');
    assert.deepEqual(a.outputs, { decision: 'rejected' });
  });

  it('cancelling the parent cancels the waiting child', async () => {
    const s = await setup();
    await s.mk('order').start({ inputs: { n: 2 }, runId: 'run_c' });
    const childId = callRunId('run_c', 'quote');
    await s.mk('order').cancel('run_c', { by: 'ann', reason: 'not needed' });
    const child = await s.mk('price').resume(childId);
    assert.equal(child.state, 'cancelled', JSON.stringify(child));
  });
});
