// ADR 0124: XO's result next to the one people get today. Nothing is sent, neither result is kept, a person says who was right, and only a
// person lets XO take over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assistant, joins, said, world, type World } from './assistant-world.js';

const ROOMS =
  'Guest,Email,Nights,Arrives,Deposit\nNoor Achebe,noor@inn.example,3,2027-01-04,4500\nOtto Lind,otto@inn.example,1,2027-01-04,1500\nQuin Doyle,quin@inn.example,5,2027-01-06,7500\nRae Sato,rae@inn.example,2,2027-01-09,3000\n';
async function workflow(x: World, goal = 'Email every guest a reminder about their arrival') {
  assert.equal((await x.server.request('POST', `${x.base}/sources?filename=guests.csv`, Buffer.from(ROOMS))).status, 201);
  return approve(x, (await x.ok('POST', `${x.base}/workflow-designs`, { goal })).designs[0]);
}
const approve = async (x: World, d: any) =>
  (await x.ok('POST', `${x.base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })).workflow;
const SAME = `| Guest | Nights | Arrival |
|---|---|---|
| Noor Achebe | 3 | 4 Jan 2027 |
| Otto Lind | 1 | 4 Jan 2027 |
| Quin Doyle | 5 | 6 Jan 2027 |
| Rae Sato | 2 | 9 Jan 2027 |`;
const at = (x: World) => `${x.base}/side-by-side`;

test('three times in a row without a mistake, and then a person lets XO take over; until then nothing starts for real', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    const list = await x.ok('GET', at(x));
    assert.deepEqual(
      list.could.map((c: any) => [c.workflowId, c.used]),
      [[wf.workflowId, false]],
    );
    let s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'claude' });
    assert.deepEqual([s.need, s.holds, s.inARow, s.ready, s.today], [3, true, 0, false, 'claude']);
    assert.equal((await x.server.request('POST', at(x), { workflowId: wf.workflowId, today: 'hand' })).status, 412, 'once at a time');

    // held back: a person, a schedule or an assistant starts nothing
    const start = await x.server.request('POST', `${x.base}/constructed-workflows/${wf.workflowId}/runs`, {});
    assert.equal(start.status, 412);
    assert.equal((start.json() as any).error.context?.reason ?? (start.json() as any).error.details?.reason, 'side_by_side');
    assert.equal((await x.ok('GET', `${x.base}/constructed-workflows/${wf.workflowId}/triggers`)).triggers.paused, true);

    assert.equal(
      (await x.server.request('PUT', `${x.base}/constructed-workflows/${wf.workflowId}/triggers`, { paused: false })).status,
      412,
      'and nobody switches it on by the way',
    );
    assert.deepEqual((await x.ok('GET', `${x.base}/constructed-workflows`)).workflows[0].compared, { sideId: s.sideId, holds: true });

    // the first time everything is the same: nobody has to say anything
    const one = `${at(x)}/${s.sideId}`;
    s = await x.ok('POST', `${one}/times`, { text: SAME });
    assert.deepEqual([s.inARow, s.all[0].state, s.all[0].differences.length], [1, 'right', 0]);
    assert.deepEqual(s.all[0].found.rows, { ours: 4, theirs: 4, both: 4 });
    assert.equal(s.all[0].found.cells.compared, 8);
    // the same two results again prove nothing new
    s = await x.ok('POST', `${one}/times`, { text: SAME });
    assert.deepEqual([s.inARow, s.all[0].state], [1, 'again']);
    s = await x.ok('POST', `${one}/times/${s.all[0].timeId}/take-out`);
    assert.deepEqual([s.times, s.takenOut], [1, 1]);

    // the second time they differ, and the other one is the wrong one
    s = await x.ok('POST', `${one}/times`, { text: SAME.replace('| Quin Doyle | 5 |', '| Quin Doyle | 4 |').replace(/\n\| Rae.*$/, '') });
    const [t] = s.all;
    assert.deepEqual(
      t.differences.map((d: any) => [d.kind, d.row, d.column, d.ours, d.theirs, d.right]),
      [
        ['cell', 'Quin Doyle', 'Nights', '5', '4', null],
        ['only_ours', 'Rae Sato', null, null, null, null],
      ],
    );
    assert.deepEqual([t.state, s.toSay, s.inARow, s.ready], ['waiting', 2, 1, false]);
    assert.equal((await x.server.request('POST', `${one}/take-over`, {})).status, 412, 'not before somebody says who was right');
    s = await x.ok('POST', `${one}/times/${t.timeId}`, {
      say: [
        { id: t.differences[0].id, right: 'ours' },
        { kind: t.differences[1].of, right: 'ours' },
      ],
    });
    assert.deepEqual([s.toSay, s.inARow, s.ready], [0, 2, false]);

    // the third, as a file this time
    const file = {
      name: 'from-claude.csv',
      base64: Buffer.from('Name,Stay (nights)\nOtto Lind,1\nNoor Achebe,3\nQuin Doyle,5\nRae Sato,2\n').toString('base64'),
    };
    s = await x.ok('POST', `${one}/times`, { file });
    assert.deepEqual([s.inARow, s.ready], [3, true]);
    const brief = JSON.stringify(await x.ok('GET', `${x.base}/daily-brief`).catch(() => ({})));
    assert.ok(brief === '{}' || brief.includes('take over'));

    s = await x.ok('POST', `${one}/take-over`, {});
    assert.deepEqual([s.ended.how, s.ended.inARow, s.ended.early], ['took_over', 3, false]);
    assert.equal((await x.ok('GET', `${x.base}/constructed-workflows`)).workflows[0].compared, undefined);
    assert.equal((await x.ok('GET', `${x.base}/constructed-workflows/${wf.workflowId}/triggers`)).triggers.paused, false);
    const run = await x.ok('POST', `${x.base}/constructed-workflows/${wf.workflowId}/runs`, {});
    assert.ok(run.run.runId);

    // a workflow in use is held against the old way again without being held back, and by what a run really did
    s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'hand', need: 1 });
    assert.equal(s.holds, false);
    s = await x.ok('POST', `${at(x)}/${s.sideId}/times`, { text: SAME, runId: run.run.runId });
    assert.equal(s.ready, true);
  });
});

test('neither result is kept, only what differs; and the log holds counts, no values', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    const s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'chatgpt' });
    await x.ok('POST', `${at(x)}/${s.sideId}/times`, { text: `${SAME.replace('| 5 |', '| 6 |')}\n\nThe grand hotel says hello.` });
    const { dir } = x;
    const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
    let kept = 0;
    for (const f of files) {
      const t = await readFile(join(f.parentPath, f.name), 'utf8').catch(() => '');
      assert.ok(!t.includes('grand hotel'), f.name);
      if (f.name.startsWith('sbs_')) {
        kept++;
        assert.ok(t.includes('Quin Doyle') && !t.includes('Rae Sato'), 'the row that differs and no other');
      }
      if (f.name.endsWith('.jsonl') && t.includes('side_by_side.')) assert.ok(!t.includes('Quin'), f.name);
    }
    assert.equal(kept, 1);
    assert.ok(!files.some((f) => f.parentPath.includes('dry_')), 'what XO worked out is removed');
  });
});

test('what cannot be compared is said, and counts for nothing', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    const s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'claude' });
    const reasonOf = async (body: unknown) => {
      const r = await x.server.request('POST', `${at(x)}/${s.sideId}/times`, body as never);
      return [r.status, /"reason":"([a-z_]+)"/.exec(r.bodyText)?.[1] ?? null];
    };
    assert.deepEqual(await reasonOf({ text: 'It all looks fine to me. Nothing to report.' }), [412, 'nothing']);
    assert.deepEqual(await reasonOf({ text: '| Plant | Water |\n|---|---|\n| Fern | daily |\n| Cactus | rarely |' }), [412, 'columns']);
    assert.deepEqual(await reasonOf({ text: '| Guest | Nights |\n|---|---|\n| Ada Wren | 3 |\n| Bo Finch | 5 |' }), [412, 'rows']);
    assert.deepEqual(await reasonOf({}), [400, null]);
    assert.equal((await x.ok('GET', `${at(x)}/${s.sideId}`)).times, 0);
  });
});

test('a mistake of XO’s starts the count again, and so does a changed workflow, which goes on being compared', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    let s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'claude', need: 1 });
    const one = `${at(x)}/${s.sideId}`;
    s = await x.ok('POST', `${one}/times`, { text: SAME.replace('| 5 |', '| 6 |') });
    s = await x.ok('POST', `${one}/times/${s.all[0].timeId}`, { say: [{ id: 'd1', right: 'theirs' }] });
    assert.deepEqual([s.all[0].state, s.inARow, s.ready], ['wrong', 0, false]);
    s = await x.ok('POST', `${one}/times`, { text: SAME });
    assert.equal(s.ready, true);
    const { design } = await x.ok('POST', `${x.base}/workflow-designs/${wf.designId}/edits`, { instruction: 'skip Otto Lind' });
    const next = await approve(x, design);
    assert.notEqual(next.workflowId, wf.workflowId);
    s = await x.ok('GET', one);
    assert.deepEqual([s.workflowId, s.changed, s.inARow, s.ready, s.all[0].state], [next.workflowId, true, 0, false, 'before']);
    assert.equal(
      (await x.server.request('POST', `${x.base}/constructed-workflows/${next.workflowId}/runs`, {})).status,
      412,
      'still held back',
    );
    assert.equal((await x.server.request('POST', `${one}/take-over`, {})).status, 412);
    s = await x.ok('POST', `${one}/times`, { text: SAME });
    assert.deepEqual(
      s.all[0].differences.map((d: any) => [d.kind, d.row]),
      [['only_theirs', 'Otto Lind']],
      'the changed workflow is the one compared',
    );
    s = await x.ok('POST', `${one}/take-over`, { anyway: true });
    assert.equal(s.ended.early, true, 'a person may, and it is written down');
  });
});

test('who may only look says nothing and lets nothing take over', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    const s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'claude' });
    const viewer = await joins(x, 'vera', 'viewer');
    await x.ok('GET', at(x), undefined, viewer);
    for (const [path, body] of [
      [at(x), { workflowId: wf.workflowId, today: 'claude' }],
      [`${at(x)}/${s.sideId}/times`, { text: SAME }],
      [`${at(x)}/${s.sideId}/take-over`, { anyway: true }],
      [`${at(x)}/${s.sideId}/stop`, {}],
    ] as const)
      assert.equal((await x.server.request('POST', path, body, viewer)).status, 403, path);
    const after = await x.ok('POST', `${at(x)}/${s.sideId}/stop`, {});
    assert.equal(after.ended.how, 'stopped');
    assert.equal(
      (await x.ok('GET', `${x.base}/constructed-workflows/${wf.workflowId}/triggers`)).triggers.paused,
      true,
      'it is not switched on by stopping',
    );
    assert.equal((await x.server.request('POST', `${at(x)}/${s.sideId}/times`, { text: SAME })).status, 412);
  });
});

test('the assistant hands its own result over, hears what differs, and is not asked who was right', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    await x.ok('POST', `${x.base}/inside`, { on: true });
    const { client } = await assistant(x).signIn();
    assert.ok((await client!.listTools()).tools.some((t) => t.name === 'compare_with_xo'));
    const hand = (result: string, more = {}) => client!.callTool({ name: 'compare_with_xo', arguments: { result, ...more } });
    assert.match(said(await hand(SAME)), /Nothing is being compared/);
    const s = await x.ok('POST', at(x), { workflowId: wf.workflowId, today: 'claude' });
    assert.match(said(await hand(SAME)), /^The same: 4 rows, 8 values compared, nothing differs/);
    const r = said(await hand(SAME.replace('| 5 |', '| 6 |'), { workflow: 'reminder' }));
    assert.match(r, /agree in 7 of 8 values\. One thing differs:\n- Quin Doyle, Nights: yours 6, XO’s 5/);
    assert.match(r, /Do not decide who is right/);
    assert.match(said(await hand('All done, nothing to add.')), /no table or list/);
    const now = await x.ok('GET', `${at(x)}/${s.sideId}`);
    assert.deepEqual(
      now.all.map((t: any) => [t.app, t.state]),
      [
        ['Claude', 'waiting'],
        ['Claude', 'right'],
      ],
    );
  });
});
