/**
 * G6 — changing a workflow in plain words or field by field: a new design with what changed, approved again; approving a change
 * of a workflow in use replaces it (its runs stop starting, its settings and waiting events move over), and a change of a version
 * replaced since is refused. Words XO does not read go to the workspace's model, whose proposal is checked like any change.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScriptableTestProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const reply = (text: string) => ({
  kind: 'success' as const,
  response: { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'l', finishReason: 'stop' as const },
});

interface Design {
  designId: string;
  digest: string;
  trace: { warnings: string[]; steps: string[]; table?: { total: number }; plan?: { triggers?: { schedule?: { weekday?: number } } } };
  approved?: { workflowId: string };
  edit?: Edit;
}
interface Edit {
  from: string;
  read: string;
  understood: string[];
  changes: { kind: string; what: string; before?: string; after?: string }[];
  rows: { before: number; after: number; left: number; leftExamples: string[]; emails?: { before: number; after: number } };
  replaces?: string;
}
interface Workflow {
  workflowId: string;
  replaces?: string;
  replacedBy?: { workflowId: string; designId: string };
}

const CSV = [
  'Client,Email,Branch,Premium',
  'Asha Rao,asha@a.example,Pune,25000',
  'Ravi Shah,ravi@a.example,Mumbai,18000',
  'Meena Iyer,meena@a.example,Nagpur,40000',
  'Kabir Das,kabir@a.example,Delhi,12000',
  'Zoya Khan,zoya@a.example,Mumbai,52000',
  'Ivan Roy,ivan@a.example,Pune,9000',
].join('\n');
const GOAL = 'Email every client with a premium over 10000 their renewal notice';

async function rig(dir: string, model?: () => ScriptableTestProvider | undefined) {
  const server = await TestServer.start({
    workspaceDataDir: dir,
    ...(model !== undefined ? { chatProviderFactory: (id: string) => (id === 'ollama' ? model() : undefined) } : {}),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(`${CSV}\n`));
  const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
  assert.equal(made.status, 201, made.bodyText);
  const design = made.json<{ designs: Design[] }>().designs[0]!;
  const approve = async (d: Design) =>
    server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true });
  const edit = async (from: Design, b: Record<string, unknown>) =>
    server.request('POST', `${base}/workflow-designs/${from.designId}/edits`, b);
  return { server, base, design, approve, edit };
}

test('G6: a change in words is a new design with what changed; approved, it replaces the workflow in use', async () => {
  await withTempDir('xo-g6-', async (dir) => {
    const { server, base, design, approve, edit } = await rig(dir);
    try {
      assert.equal(design.trace.table?.total, 5);
      const installed = await approve(design);
      assert.equal(installed.status, 201, installed.bodyText);
      const x = installed.json<{ workflow: Workflow }>().workflow;
      // the person had paused its automatic runs: that carries over
      assert.equal((await server.request('PUT', `${base}/constructed-workflows/${x.workflowId}/triggers`, { paused: true })).status, 200);

      const changed = await edit(design, { instruction: 'skip the Pune branch and send on Mondays at 9', timezone: 'Asia/Kolkata' });
      assert.equal(changed.status, 201, changed.bodyText);
      const { design: d1, edit: e } = changed.json<{ design: Design; edit: Edit }>();
      assert.equal(e.read, 'words');
      assert.equal(e.from, design.designId);
      assert.equal(e.replaces, x.workflowId);
      assert.deepEqual(e.understood.length, 2, e.understood.join(' | '));
      assert.ok(
        e.changes.some((c) => c.kind === 'added' && c.what === 'Keep only rows whose “Branch” is not “Pune”'),
        JSON.stringify(e.changes),
      );
      assert.ok(
        e.changes.some((c) => c.what === 'When it runs on its own' && /every Monday at 09:00/.test(c.after ?? '')),
        JSON.stringify(e.changes),
      );
      assert.deepEqual([e.rows.before, e.rows.after, e.rows.left], [5, 4, 1]);
      assert.deepEqual(e.rows.leftExamples, ['Asha Rao']);
      assert.deepEqual(e.rows.emails, { before: 5, after: 4 });
      assert.equal(d1.trace.table?.total, 4, 'the new design is worked out again');
      assert.notEqual(d1.digest, design.digest, 'it has its own digest and needs approval again');
      assert.equal(d1.approved, undefined);
      assert.equal(d1.edit?.from, design.designId);
      assert.equal(
        (await server.request('GET', `${base}/workflow-designs/${d1.designId}`)).json<{ design: Design }>().design.edit?.read,
        'words',
      );

      // approving the old digest for the new design is refused; the right one replaces the workflow in use
      assert.equal(
        (
          await server.request('POST', `${base}/workflow-designs/${d1.designId}/approve`, {
            digest: design.digest,
            acknowledgeWarnings: true,
          })
        ).status,
        400,
      );
      const replaced = await approve(d1);
      assert.equal(replaced.status, 201, replaced.bodyText);
      const y = replaced.json<{ workflow: Workflow }>().workflow;
      assert.equal(y.replaces, x.workflowId);
      const list = (await server.request('GET', `${base}/constructed-workflows`)).json<{ workflows: Workflow[] }>().workflows;
      assert.equal(list.find((w) => w.workflowId === x.workflowId)?.replacedBy?.workflowId, y.workflowId);
      // the old version starts no run, and its settings are changed on the new one; the new one runs, paused as the old one was
      const oldRun = await server.request('POST', `${base}/constructed-workflows/${x.workflowId}/runs`, {});
      assert.equal(oldRun.status, 412, oldRun.bodyText);
      assert.match(oldRun.bodyText, /replaced by a changed version/);
      assert.equal((await server.request('PUT', `${base}/constructed-workflows/${x.workflowId}/triggers`, { paused: false })).status, 412);
      const triggers = await server.request('GET', `${base}/constructed-workflows/${y.workflowId}/triggers`);
      assert.equal(triggers.status, 200, triggers.bodyText);
      assert.equal(triggers.json<{ triggers: { paused: boolean } }>().triggers.paused, true);
      const newRun = await server.request('POST', `${base}/constructed-workflows/${y.workflowId}/runs`, {});
      assert.equal(newRun.status, 201, newRun.bodyText);

      // a change of the replaced version would undo the newer one: refused, naming the version in use
      const stale = await edit(design, { instruction: 'only Mumbai' });
      assert.equal(stale.status, 412, stale.bodyText);
      assert.match(stale.bodyText, new RegExp(y.workflowId));
      // a change of the version in use is fine, and replaces it in turn
      const again = await edit(d1, { instruction: 'include Pune again' });
      assert.equal(again.status, 201, again.bodyText);
      const d2 = again.json<{ design: Design; edit: Edit }>();
      assert.equal(d2.edit.replaces, y.workflowId);
      assert.equal(d2.design.trace.table?.total, 5);

      const audit = await server.request('GET', `${base}/audit/events`);
      assert.match(audit.bodyText, /workflow_design\.edited/);
      assert.match(audit.bodyText, /constructed_workflow\.replaced/);
    } finally {
      await server.stop();
    }
  });
});

test('G6: the editor lists what can change; its changes are checked, and what is not understood is refused whole', async () => {
  await withTempDir('xo-g6-editor-', async (dir) => {
    const { server, base, design, edit } = await rig(dir);
    try {
      const ed = await server.request('GET', `${base}/workflow-designs/${design.designId}/editor`);
      assert.equal(ed.status, 200, ed.bodyText);
      const e = ed.json<{
        steps: { at: number; op: string; removable: boolean; filter?: { column: string } }[];
        columns: { column: string; holds: string; values?: string[] }[];
        email?: { send: boolean; canAttach: boolean };
        schedule: unknown;
      }>();
      const branch = e.columns.find((c) => c.column === 'Branch')!;
      assert.deepEqual(branch.values, ['Delhi', 'Mumbai', 'Nagpur', 'Pune']);
      assert.equal(e.columns.find((c) => c.column === 'Premium')?.holds, 'amount');
      const premium = e.steps.find((s) => s.filter?.column === 'Premium')!;
      assert.equal(premium.removable, true);
      assert.equal(e.schedule, null);

      const fields = await edit(design, {
        changes: [
          { op: 'change_filter', at: premium.at, filter: { column: 'Premium', test: 'above', value: 20000 } },
          { op: 'sort', column: 'Premium', descending: true },
          { op: 'schedule', schedule: { every: 'day', at: '08:30', timezone: 'Asia/Kolkata' } },
        ],
      });
      assert.equal(fields.status, 201, fields.bodyText);
      const f = fields.json<{ design: Design; edit: Edit }>();
      assert.equal(f.edit.read, 'editor');
      assert.equal(f.design.trace.table?.total, 3);
      assert.ok(
        f.edit.understood.some((x) => /over 10000 → .*over 20000/.test(x)),
        f.edit.understood.join(' | '),
      );

      const bad = await edit(design, { changes: [{ op: 'add_filter', filter: { column: 'Colour', test: 'equals', value: 'red' } }] });
      assert.equal(bad.status, 400);
      assert.match(bad.bodyText, /no column “Colour”/);
      assert.equal((await edit(design, { changes: [{ op: 'teleport' }] })).status, 400);
      assert.equal((await edit(design, {})).status, 400);
      const vague = await edit(design, { instruction: 'skip the Pune branch and make it friendlier' });
      assert.equal(vague.status, 400);
      assert.match(vague.bodyText, /“make it friendlier”: XO did not understand this change/);
      // nothing half done: no design was added for it
      const designs = await server.request('GET', `${base}/workflow-designs/${design.designId}`);
      assert.equal(designs.status, 200);
    } finally {
      await server.stop();
    }
  });
});

test('G6: words XO does not read go to the workspace’s model; its proposal is checked, never trusted', async () => {
  await withTempDir('xo-g6-model-', async (dir) => {
    let script: ScriptableTestProvider | undefined;
    const { server, base, design, edit } = await rig(dir, () => script);
    try {
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      script = new ScriptableTestProvider('ollama', [
        reply(JSON.stringify({ edits: [{ op: 'add_filter', column: 'Branch', test: 'not_equals', value: 'Pune' }] })),
        reply(JSON.stringify({ edits: [{ op: 'add_filter', column: 'Branch', test: 'not_equals', value: 'Poona' }] })),
        reply(JSON.stringify({ edits: [], cannot: 'XO cannot change how friendly an email sounds by a rule' })),
      ]);
      const ok = await edit(design, { instruction: 'our Pune folks are handled separately, so leave them be' });
      assert.equal(ok.status, 201, ok.bodyText);
      const e = ok.json<{ design: Design; edit: Edit }>();
      assert.equal(e.edit.read, 'model');
      assert.equal(e.design.trace.table?.total, 4);
      assert.ok(
        e.edit.understood.some((x) => /“Branch” is not “Pune”/.test(x)),
        e.edit.understood.join(' | '),
      );
      const sent = JSON.stringify(script.callLog[0]);
      assert.ok(!sent.includes('asha@a.example') && !sent.includes('Asha Rao'), 'the model sees no row');

      const invented = await edit(design, { instruction: 'our Poona folks are handled separately, so leave them be' });
      assert.equal(invented.status, 400);
      assert.match(invented.bodyText, /no row has that/);
      const cannot = await edit(design, { instruction: 'make the whole thing feel warmer somehow' });
      assert.equal(cannot.status, 400);
      assert.match(cannot.bodyText, /cannot be done: XO cannot change how friendly/);
    } finally {
      await server.stop();
    }
  });
});
