/**
 * G6 — changing a plan in plain words: each sentence read into checked edits (the rows tell which column "Pune" is a value of),
 * applied where its column exists, and the difference said step by step and row by row. What is not understood is said, never
 * guessed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPlanEdits,
  bindPlan,
  executePlan,
  groupDatasets,
  parsePlanEdits,
  planChanges,
  readGoal,
  readPlanEdit,
  rowChanges,
  type BoundPlan,
  type EditContext,
  type PlanBatch,
  type PlanWorkspace,
} from '../src/index.js';

const ROWS = [
  ['Client', 'Email', 'Branch', 'City', 'Status', 'Premium', 'Renewal'],
  ['Asha Rao', 'asha@a.example', 'Pune', 'Hinjewadi', 'Open', '25000', '2026-07-01'],
  ['Ravi Shah', 'ravi@a.example', 'Mumbai', 'Thane', 'Open', '18000', '2026-07-03'],
  ['Meena Iyer', 'meena@a.example', 'Nagpur', 'Nagpur', 'Closed', '40000', '2026-07-05'],
  ['Kabir Das', 'kabir@a.example', 'Delhi', 'Noida', 'Open', '12000', '2026-07-08'],
  ['Zoya Khan', 'zoya@a.example', 'Mumbai', 'Andheri', 'Open', '52000', '2026-07-10'],
  ['Ivan Roy', 'ivan@a.example', 'Pune', 'Kothrud', 'Open', '9000', '2026-07-12'],
];
const ws: PlanWorkspace = {
  datasets: groupDatasets([{ sourceId: 'p1', filename: 'policies.csv', rows: ROWS }]),
  files: [{ sourceId: 'p1', name: 'policies.csv', extension: '.csv', sha256: 's', size: 10, mediaType: 'text/csv' }],
  members: [{ id: 'me@a.example', email: 'me@a.example', me: true }],
};
const c: EditContext = { ws, today: '2026-06-15', timezone: 'Asia/Kolkata' };
const GOAL = 'Email every client with a premium over 10000 their renewal notice, and send them after I approve';

async function base(): Promise<BoundPlan> {
  const b = await bindPlan(readGoal(GOAL, ws, { timezone: 'Asia/Kolkata' }), ws, GOAL, c.today, { timezone: 'Asia/Kolkata' });
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') throw new Error('not composed');
  return b.plan;
}
const clients = async (p: BoundPlan) => {
  const b = (await executePlan(p, ws, c.today)) as PlanBatch;
  return b.items.map((i) => i.values['Client']).sort();
};
async function edited(p: BoundPlan, words: string): Promise<BoundPlan> {
  const r = await readPlanEdit(words, p, c);
  assert.deepEqual(r.unread, [], `${words}: ${r.unread.join(' | ')}`);
  const a = await applyPlanEdits(p, r.edits, c);
  assert.ok(a.ok, `${words}: ${a.ok ? '' : a.problem}`);
  return a.ok ? a.plan : p;
}

const ALL = ['Asha Rao', 'Kabir Das', 'Meena Iyer', 'Ravi Shah', 'Zoya Khan'];

test('G6: the plan the edits start from', async () => {
  const p = await base();
  assert.deepEqual(await clients(p), ALL);
  assert.equal(p.message?.send, true);
});

const PHRASINGS: readonly [string, (p: BoundPlan) => Promise<void> | void][] = [
  ['skip the Pune branch', async (p) => assert.deepEqual(await clients(p), ['Kabir Das', 'Meena Iyer', 'Ravi Shah', 'Zoya Khan'])],
  ['leave out Mumbai and Delhi', async (p) => assert.deepEqual(await clients(p), ['Asha Rao', 'Meena Iyer'])],
  ['only Mumbai', async (p) => assert.deepEqual(await clients(p), ['Ravi Shah', 'Zoya Khan'])],
  ['just the ones in Mumbai', async (p) => assert.deepEqual(await clients(p), ['Ravi Shah', 'Zoya Khan'])],
  [
    'over 20,000 instead',
    async (p) => {
      assert.deepEqual(await clients(p), ['Asha Rao', 'Meena Iyer', 'Zoya Khan']);
      assert.equal(p.stages.filter((s) => s.op === 'filter').length, 1, 'the limit changed, not a second one added');
    },
  ],
  [
    'skip rows where Status is Closed',
    async (p) => assert.deepEqual(await clients(p), ['Asha Rao', 'Kabir Das', 'Ravi Shah', 'Zoya Khan']),
  ],
  ['send on Mondays', (p) => assert.deepEqual(p.triggers?.schedule, { every: 'week', weekday: 1, timezone: 'Asia/Kolkata' })],
  ['every day at 8am', (p) => assert.deepEqual(p.triggers?.schedule, { every: 'day', at: '08:00', timezone: 'Asia/Kolkata' })],
  ["don't send them, just draft", (p) => assert.equal(p.message?.send, false)],
  ['wait 2 working days before sending', (p) => assert.deepEqual([p.wait?.workingDays, p.wait?.at], [2, '09:00'])],
  [
    "remind them if they haven't replied in 3 days",
    (p) => {
      assert.equal(p.followUp?.days, 3);
      assert.match(p.followUp?.subject ?? '', /^Re: /);
    },
  ],
  ['change the subject to Your renewal is due, {Client}', (p) => assert.equal(p.message?.subject, 'Your renewal is due, {Client}')],
  ['sort by premium, largest first', (p) => assert.deepEqual(p.stages.at(-1), { op: 'sort', column: 'Premium', descending: true })],
  ['only the top 2 by premium', async (p) => assert.deepEqual(await clients(p), ['Meena Iyer', 'Zoya Khan'])],
  [
    'skip the Pune branch and send on Mondays',
    async (p) => {
      assert.deepEqual(await clients(p), ['Kabir Das', 'Meena Iyer', 'Ravi Shah', 'Zoya Khan']);
      assert.equal(p.triggers?.schedule?.weekday, 1);
    },
  ],
  ["don't email anyone in Delhi", async (p) => assert.deepEqual(await clients(p), ['Asha Rao', 'Meena Iyer', 'Ravi Shah', 'Zoya Khan'])],
];

for (const [words, check] of PHRASINGS)
  test(`G6: “${words}”`, async () => {
    const p = await base();
    await check(await edited(p, words));
  });

test('G6: edits build on each other, and are undone in words', async () => {
  const p = await base();
  const skipped = await edited(p, 'skip the Pune branch');
  const back = await edited(skipped, 'include Pune again');
  assert.deepEqual(await clients(back), ALL);
  const noLimit = await edited(p, 'remove the condition on premium');
  assert.equal((await clients(noLimit)).length, 6);
  const scheduled = await edited(p, 'every Monday at 9');
  assert.equal((await edited(scheduled, 'at 11am instead')).triggers?.schedule?.at, '11:00');
  assert.equal((await edited(scheduled, 'only when I run it')).triggers, undefined);
});

test('G6: what is not understood, or names two columns, is said and nothing is guessed', async () => {
  const p = await base();
  const vague = await readPlanEdit('make it friendlier', p, c);
  assert.deepEqual(vague.edits, []);
  assert.match(vague.unread[0]!, /did not understand/);
  // "Nagpur" is both a branch and a city
  const two = await readPlanEdit('skip Nagpur', p, c);
  assert.equal(two.edits.length, 0);
  assert.match(two.unread[0]!, /“Branch” and “City”: say which/);
  // named by its column, it is clear
  assert.deepEqual((await readPlanEdit('skip the Nagpur branch', p, c)).edits, [
    { op: 'add_filter', filter: { column: 'Branch', test: 'not_equals', value: 'Nagpur' } },
  ]);
  const none = await readPlanEdit('skip Chennai', p, c);
  assert.match(none.unread[0]!, /no row has “Chennai” today/);
  const mixed = await readPlanEdit('skip the Pune branch and make it friendlier', p, c);
  assert.equal(mixed.unread.length, 1, 'a request is read whole: the part not understood is listed');
});

test('G6: edits are checked: unknown columns, impossible changes and nothing-changes are refused with why', async () => {
  const p = await base();
  const refused = async (edits: unknown) => {
    const parsed = parsePlanEdits(edits);
    assert.ok('edits' in parsed, JSON.stringify(parsed));
    if (!('edits' in parsed)) return '';
    const a = await applyPlanEdits(p, parsed.edits, c);
    assert.equal(a.ok, false);
    return a.ok ? '' : a.problem;
  };
  assert.match(await refused([{ op: 'add_filter', filter: { column: 'Colour', test: 'equals', value: 'red' } }]), /no column “Colour”/);
  assert.match(await refused([{ op: 'add_filter', filter: { column: 'Client', test: 'above', value: 5 } }]), /does not hold amounts/);
  assert.match(await refused([{ op: 'attach', attach: true }]), /does not look for each row’s files/);
  assert.match(await refused([{ op: 'wait', wait: { days: 9 } }]), /at most 7 days/);
  assert.match(await refused([{ op: 'wording', subject: 'Hello {Nickname}' }]), /no column “Nickname”/);
  assert.match(await refused([{ op: 'remove_step', at: 0 }]), /cannot be removed alone/);
  assert.match(await refused([{ op: 'sending', send: true }]), /already sends/);
  assert.ok('problem' in parsePlanEdits([{ op: 'teleport' }]));
  assert.ok('problem' in parsePlanEdits([{ op: 'schedule', schedule: { every: 'week', weekday: 9 } }]));
  // turning sending off drops what only sending needs
  const r = await applyPlanEdits(
    { ...p, followUp: { days: 3, at: '09:00', timezone: 'UTC', subject: 'Re: x', body: 'y' } },
    [{ op: 'sending', send: false }],
    c,
  );
  assert.ok(r.ok);
  assert.equal(r.ok ? r.plan.followUp : 'x', undefined);
  assert.ok(r.ok && r.notes.some((n) => /reminder .* dropped/.test(n)));
  // a value no row has is kept, and said
  const later = await applyPlanEdits(p, [{ op: 'add_filter', filter: { column: 'Branch', test: 'not_equals', value: 'Chennai' } }], c);
  assert.ok(later.ok && later.notes.some((n) => /no row has “Branch” “Chennai” today/.test(n)));
});

test('G6: the difference is said step by step, for the email and the schedule, and row by row today', async () => {
  const p = await base();
  const q = await edited(p, 'skip the Pune branch; over 20,000 instead; send on Mondays; change the subject to Renewal');
  const changes = planChanges(p, q);
  const said = changes.map((x) => `${x.kind}:${x.what}${x.before !== undefined ? ` [${x.before} → ${x.after}]` : ''}`);
  assert.ok(said.includes('added:Keep only rows whose “Branch” is not “Pune”'), said.join('\n'));
  assert.ok(
    said.some((x) =>
      x.startsWith('changed:A step changed [Keep only rows whose “Premium” is over 10000 → Keep only rows whose “Premium” is over 20000]'),
    ),
    said.join('\n'),
  );
  assert.ok(
    said.some((x) => x.startsWith('added:When it runs on its own [only when someone runs it → every Monday at 09:00')),
    said.join('\n'),
  );
  assert.ok(
    said.some((x) => x.startsWith('changed:Subject')),
    said.join('\n'),
  );
  const before = (await executePlan(p, ws, c.today)) as PlanBatch;
  const after = (await executePlan(q, ws, c.today)) as PlanBatch;
  const rows = rowChanges(before, after);
  assert.deepEqual([rows.before, rows.after, rows.left, rows.added], [5, 2, 3, 0]);
  assert.deepEqual([...rows.leftExamples].sort(), ['Asha Rao', 'Kabir Das', 'Ravi Shah']);
  assert.deepEqual(rows.emails, { before: 5, after: 2 });
});
