/**
 * A11 (ADR 0055) through the API: a procedure whose person's tasks are judgments (classify, summarise, draft) composes into
 * governed model steps, each checked by the person, once the workspace turns model steps on in Settings; with them off it composes
 * exactly as before, and turning them on composes afresh (the earlier definition is not reused).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkflowComponent, type WorkflowComponent } from '@xo/workflow-ir';
import { TestServer, withTempDir } from './test-helpers.js';

const NO_OCR = { extraction: { pageTiers: [], ocr: { mode: 'off' as const } } };
const DESK =
  '# Incoming requests\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Classify the request as billing, technical or general. | The request has a category. | Desk officer |\n| 2 | Summarise the request for the team lead. | The summary is in the log. | Desk officer |\n| 3 | Draft a reply to the customer. | The reply is ready. | Desk officer |\n';

test('A11: with model steps on, composition emits a model step for each judgment, checked by a person', async () => {
  await withTempDir('xo-a11-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, ...NO_OCR });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=desk.md`, Buffer.from(DESK))).json<{
        sourceId: string;
      }>();
      const cid = (await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>()
        .compilationId;
      const url = `/workspaces/${ws}/compilations/${cid}/generated-workflows`;
      const goal = { text: 'Handle incoming requests', needs: ['Draft a reply to the customer'] };
      const steps = (b: { definition: { lowered: { component: WorkflowComponent } } }) =>
        b.definition.lowered.component.workflows[0]!.steps;

      const off = await server.request('POST', url, { goal });
      assert.equal(off.status, 201, off.bodyText);
      const offBody = off.json<{ definition: { definitionId: string; lowered: { component: WorkflowComponent } } }>();
      assert.ok(!steps(offBody).some((s) => s.type === 'model'));

      const set = await server.request('PUT', `/workspaces/${ws}/settings`, { modelSteps: { mode: 'local', dailyCalls: 100 } });
      assert.equal(set.status, 200, set.bodyText);
      const on = await server.request('POST', url, { goal });
      assert.equal(on.status, 201, on.bodyText);
      const onBody = on.json<{
        definition: { definitionId: string; lowered: { complete: boolean; component: WorkflowComponent } };
        reused?: boolean;
      }>();
      assert.notEqual(onBody.reused, true, 'composed afresh');
      assert.notEqual(onBody.definition.definitionId, offBody.definition.definitionId);
      assert.equal(validateWorkflowComponent(onBody.definition.lowered.component).valid, true);
      const s = steps(onBody);
      const models = s.filter((x) => x.type === 'model') as { id: string; task: string }[];
      assert.deepEqual(
        models.map((m) => m.task),
        ['classify', 'summarise', 'draft'],
      );
      for (const m of models)
        assert.ok(
          s.some((x) => x.type === 'approve' && (x.needs ?? []).includes(m.id)),
          `a person checks ${m.id}`,
        );
    } finally {
      await server.stop();
    }
  });
});
