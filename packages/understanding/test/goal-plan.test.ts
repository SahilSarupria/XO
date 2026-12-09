import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bindPlan,
  executePlan,
  groupDatasets,
  planBrief,
  proposalFromModel,
  readGoal,
  reportRows,
  type BoundPlan,
  type ConstructionDoc,
  type Stage,
  type PlanFile,
  type PlanWorkspace,
} from '../src/index.js';

// A made-up music school: a list of pupils, a separate sheet of who to write to, and a folder of term reports named by pupil number.
const pupils: ConstructionDoc = {
  sourceId: 'p1',
  filename: 'pupils_2026.xlsx',
  rows: [
    ['Pupil No', 'Pupil', 'Instrument', 'Lesson Fee', 'Next Grade Exam'],
    ['MS-1042', 'Ira Vance', 'Cello', '1200', '2026-05-20'],
    ['MS-1043', 'Juno Park', 'Violin', '900', '2026-09-01'],
    ['MS-1044', 'Kai Moreno', 'Piano', '1500', '2026-05-02'],
    ['MS-1045', 'Lior Bell', 'Flute', '800', '2026-04-10'],
  ],
};
const guardians: ConstructionDoc = {
  sourceId: 'g1',
  filename: 'guardians.xlsx',
  rows: [
    ['Pupil No', 'Guardian', 'Write To'],
    ['MS-1042', 'Rhea Vance', 'rhea.vance@mail.example'],
    ['MS-1043', 'Sol Park', 'sol@park.example'],
    ['MS-1044', 'Tam Moreno', 'tam.moreno@mail.example'],
    ['MS-1045', 'Uma Bell', ''],
  ],
};
const file = (sourceId: string, name: string, folder?: string): PlanFile => ({
  sourceId,
  name,
  ...(folder !== undefined ? { folder } : {}),
  extension: name.slice(name.lastIndexOf('.')).toLowerCase(),
  sha256: `sha-${sourceId}`,
  size: 1000,
  mediaType: 'application/pdf',
});
const files: PlanFile[] = [
  file('p1', 'pupils_2026.xlsx'),
  file('g1', 'guardians.xlsx'),
  file('r1', 'Term report MS-1042.pdf', 'Term reports'),
  file('r2', 'Term report MS1043.pdf', 'Term reports'),
  file('r3', 'scan_0007.pdf', 'Term reports'),
  file('x1', 'timetable.pdf'),
];
const texts: Record<string, string> = {
  r3: 'Spring term report\nPupil: Kai Moreno\nPupil number MS-1044\nWell done.',
  x1: 'Mondays: cello',
};
const ws: PlanWorkspace = {
  datasets: groupDatasets([pupils, guardians]),
  files,
  textOf: async (id) => texts[id],
};
const TODAY = '2026-04-25';
const stages = <K extends Stage['op']>(p: BoundPlan, op: K) => p.stages.filter((s): s is Extract<Stage, { op: K }> => s.op === op);
const stage = <K extends Stage['op']>(p: BoundPlan, op: K) => stages(p, op)[0];

test('goal plan: each record’s own files, an address brought in from another list, approval before every send', async () => {
  const goal = 'Email every pupil’s guardian their own term report';
  const p = readGoal(goal, ws);
  assert.deepEqual(
    p.steps.map((s) => s.op),
    ['records', 'lookup', 'match_files', 'draft_messages', 'send_messages'],
    'the goal asked for no approval: binding adds one before the send',
  );
  const b = await bindPlan(p, ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  assert.equal(b.plan.message?.to, 'Write To');
  assert.deepEqual(stage(b.plan, 'lookup')?.match, { record: 'Pupil No', other: 'Pupil No' });
  assert.deepEqual(stage(b.plan, 'match_files')?.columns, ['Pupil No'], 'the pupil number names the files, not the pupil’s name');
  // MS-1042 and MS1043 by name, MS-1044 by what the scan says; Lior has no file and no address
  const byLabel = Object.fromEntries(b.batch.items.map((i) => [i.label, i.files.map((f) => f.name)]));
  assert.deepEqual(byLabel, {
    'Ira Vance': ['Term report MS-1042.pdf'],
    'Juno Park': ['Term report MS1043.pdf'],
    'Kai Moreno': ['scan_0007.pdf'],
    'Lior Bell': [],
  });
  assert.equal(b.batch.messages.length, 3);
  assert.deepEqual(
    b.batch.messages.map((m) => m.to[0]),
    ['rhea.vance@mail.example', 'sol@park.example', 'tam.moreno@mail.example'],
  );
  assert.ok(
    b.warnings.some((w) => w.includes('found only by what the file says')),
    b.warnings.join(' | '),
  );
  assert.ok(
    b.warnings.some((w) => w.includes('1 row has no file')),
    b.warnings.join(' | '),
  );
  assert.ok(b.warnings.some((w) => w.includes('XO added an approval before anything leaves')));
  assert.ok(b.steps.some((s) => s.startsWith('A person approves exactly what would leave the workspace')));
  assert.ok(!b.batch.messages.some((m) => m.attachments.some((a) => a.name === 'timetable.pdf')), 'a file no record names is not attached');
});

test('goal plan: a date condition and reminders without files', async () => {
  const goal = 'Remind each guardian whose pupil has a grade exam in the next 30 days';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, TODAY);
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  assert.deepEqual(stages(b.plan, 'filter'), [{ op: 'filter', column: 'Next Grade Exam', test: 'date_within', days: 30 }]);
  assert.equal(stage(b.plan, 'match_files'), undefined);
  // the guardians are the records; their pupils' exam dates are brought in from the pupils' list
  assert.deepEqual(
    stages(b.plan, 'lookup').map((l) => l.columns),
    [['Next Grade Exam']],
  );
  assert.deepEqual(
    b.batch.items.map((i) => i.label),
    ['Rhea Vance', 'Tam Moreno'],
  );
  assert.match(b.batch.messages[0]!.body, /Next Grade Exam: 2026-05-20/);
});

test('goal plan: an amount condition and a list for me; what XO cannot do is named, not built', async () => {
  const goal = 'Give me a list of pupils with a lesson fee over 1,000 and pay their teachers';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, TODAY);
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  assert.equal(b.plan.message, undefined, 'a list for me is not an email to each record');
  assert.deepEqual(stages(b.plan, 'filter'), [{ op: 'filter', column: 'Lesson Fee', test: 'above', value: 1000 }]);
  assert.ok(b.plan.report !== undefined);
  assert.ok(
    b.notBuilt.some((x) => x.includes('payment')),
    b.notBuilt.join(' | '),
  );
  const table = reportRows(b.plan, b.batch);
  assert.equal(table.length, 3);
});

test('goal plan: a model’s proposal is checked against the documents; what they do not support is dropped and said', async () => {
  const brief = await planBrief(ws);
  assert.ok(
    brief.datasets.every((d) => d.columns.every((c) => !('value' in c))),
    'structure only',
  );
  assert.ok(brief.datasets.find((d) => d.name.startsWith('Pupils'))!.filesNamedBy.some((x) => x.header === 'Pupil No'));
  const answer = JSON.stringify({
    name: 'Term reports to guardians',
    steps: [
      { op: 'records', dataset: ws.datasets[0]!.id },
      { op: 'lookup', dataset: ws.datasets[1]!.id, match: { record: 'Pupil No', other: 'Pupil No' }, columns: ['Write To', 'Guardian'] },
      { op: 'match_files', columns: ['Pupil No'], words: ['term report'] },
      {
        op: 'draft_messages',
        to: 'Write To',
        subject: 'Term report for {Pupil}',
        body: 'Dear {Guardian},\n\n{Pupil}’s report is attached. {Grade Average}',
        attach: true,
      },
      { op: 'teleport' },
      { op: 'send_messages' },
    ],
    notPossible: [{ part: 'post a printed copy', needs: 'printing is done by people' }],
  });
  const m = proposalFromModel(answer);
  assert.ok(m.problems.some((x) => x.includes('teleport')));
  const b = await bindPlan(m.proposal!, ws, 'send the term reports', TODAY);
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  assert.equal(b.plan.name, 'Term reports to guardians');
  assert.ok(b.dropped.some((x) => x.includes('{Grade Average}')));
  assert.equal(b.batch.messages[0]!.subject, 'Term report for Ira Vance');
  assert.match(b.batch.messages[0]!.body, /^Dear Rhea Vance,/);
  assert.ok(b.notBuilt.some((x) => x.includes('printing')));
  // the same plan again on the next run reads the documents again
  const again = await executePlan(b.plan, ws, TODAY);
  assert.ok(!('problem' in again) && again.messages.length === 3);
});

test('goal plan: with no list in the documents, XO says what would help', async () => {
  const b = await bindPlan(readGoal('send everyone their file', { datasets: [], files }), { datasets: [], files }, 'x', TODAY);
  assert.equal(b.outcome, 'gap');
});

test('goal plan: a file named with fewer of a record’s words still finds its record, unless two records fit it', async () => {
  const people: ConstructionDoc = {
    sourceId: 'l1',
    filename: 'people.csv',
    rows: [
      ['Name', 'Email'],
      ['Raj Kumar Shah', 'raj@x.example'],
      ['Anil Kumar Shah', 'anil@x.example'],
      ['Mira Joshi', 'mira@x.example'],
    ],
  };
  const fs: PlanFile[] = [
    file('l1', 'people.csv'),
    file('a', 'Shah Raj.pdf', 'Cards 2026'),
    file('b', 'Kumar Shah.pdf', 'Cards 2026'),
    file('c', 'JOSHI MIRA card.pdf', 'Cards 2026'),
    file('d', 'Mira.pdf', 'Cards 2026'),
  ];
  const w: PlanWorkspace = { datasets: groupDatasets([people]), files: fs };
  const goal = 'Send each person their card';
  const b = await bindPlan(readGoal(goal, w), w, goal, TODAY);
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  const by = Object.fromEntries(b.batch.items.map((i) => [i.label, i.files.map((f) => f.name)]));
  assert.deepEqual(by, { 'Raj Kumar Shah': ['Shah Raj.pdf'], 'Anil Kumar Shah': [], 'Mira Joshi': ['JOSHI MIRA card.pdf'] });
  assert.deepEqual(b.batch.files?.ambiguous, ['Kumar Shah.pdf']);
});
