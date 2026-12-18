/**
 * A11 (ADR 0055) — composition emits a governed model step where a person's task is a judgment, when the workspace lets steps ask
 * a model: the model classifies, summarises, drafts or reads first, and the person checks its answer in the task, so nothing a
 * model wrote counts until a person has seen it. With model steps off the same procedure lowers exactly as before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileSources } from '@xo/compiler';
import { composeWorkflows, type CandidateWorkflow } from '@xo/workflow-composer';
import { validateWorkflowComponent } from '@xo/workflow-ir';
import { buildCapabilityInventory, judgmentOf, lowerCandidateWorkflow } from '../src/index.js';

const DOC =
  '# Incoming requests\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Classify the request as billing, technical or general. | The request has a category. | Desk officer |\n| 2 | Summarise the request for the team lead. | The summary is in the log. | Desk officer |\n| 3 | Draft a reply to the customer. | The reply is ready. | Desk officer |\n| 4 | File the request. | It is in the archive. | Desk officer |\n';

async function compiled() {
  const r = await compileSources([{ kind: 'document', text: DOC, sourcePath: 'desk.md' }]);
  assert.ok(r.ok);
  if (!r.ok) throw new Error('compile failed');
  const workflows = composeWorkflows(r.value.graph);
  assert.ok(workflows.ok);
  if (!workflows.ok) throw new Error('compose failed');
  return { graph: r.value.graph, workflows: workflows.value, inventory: buildCapabilityInventory(r.value.graph) };
}
const withStep = (ws: readonly CandidateWorkflow[], step: RegExp) => ws.find((w) => w.steps.some((s) => step.test(s.capabilityName)))!;

test('A11: what a judgment asks is read from the task: categories, a summary, a draft, a value from a document', () => {
  assert.deepEqual(judgmentOf('Classify the request as billing, technical or general.'), {
    task: 'classify',
    output: 'category',
    spec: { type: 'enum', enum: ['billing', 'technical', 'general'], description: 'the category the model chose' },
  });
  assert.equal(judgmentOf('Summarise the request for the team lead.')?.task, 'summarise');
  assert.equal(judgmentOf('Draft a reply to the customer.')?.task, 'draft');
  assert.deepEqual(
    [judgmentOf('Read the policy number from the form.')?.task, judgmentOf('Read the policy number from the form.')?.output],
    ['read', 'policy_number'],
  );
  assert.equal(judgmentOf('File the request.'), undefined);
  assert.equal(judgmentOf('Sort the mail.'), undefined, 'no categories named: a person’s task');
});

test('A11: with model steps on, each judgment task gets a model step first, checked by the person; off, nothing changes', async () => {
  const c = await compiled();
  const wf = withStep(c.workflows, /classify the request/i);
  const off = lowerCandidateWorkflow(c.graph, wf, c.inventory);
  assert.equal(off.complete, true, JSON.stringify(off.issues));
  assert.ok(!off.component!.workflows[0]!.steps.some((s) => s.type === 'model'), 'off: no model step');
  const on = lowerCandidateWorkflow(c.graph, wf, c.inventory, { modelSteps: true });
  assert.equal(on.complete, true, JSON.stringify(on.issues));
  assert.equal(validateWorkflowComponent(on.component!).valid, true, JSON.stringify(validateWorkflowComponent(on.component!).issues));
  const steps = on.component!.workflows[0]!.steps;
  const models = steps.filter((s): s is Extract<typeof s, { type: 'model' }> => s.type === 'model');
  const tasks = Object.fromEntries(models.map((m) => [m.task, Object.keys(m.outputs ?? {})]));
  for (const [task, out] of [
    ['classify', 'category'],
    ['summarise', 'summary'],
    ['draft', 'draft'],
  ] as const)
    if (tasks[task] !== undefined) assert.deepEqual(tasks[task], [out]);
  assert.deepEqual(
    models.map((m) => m.task),
    ['classify', 'summarise', 'draft'],
    steps.map((s) => s.type).join(','),
  );
  // every model step is followed by the person's task, which takes the answer as evidence and depends on it
  for (const m of models) {
    const check = steps.find((s) => s.type === 'approve' && (s.needs ?? []).includes(m.id));
    assert.ok(check !== undefined, `the person checks ${m.id}`);
    const out = Object.keys(m.outputs ?? {})[0]!;
    assert.ok((check as { evidence?: string[] }).evidence?.includes(out));
    assert.match((check as { summary: string }).summary, /^Check the model’s /);
  }
  assert.ok(on.component!.workflows[0]!.requiresFeatures?.includes('model_step'));
  assert.ok(on.rationale.some((r) => r.construct === 'model'));
  assert.notEqual(on.definitionDigest, off.definitionDigest);
});
