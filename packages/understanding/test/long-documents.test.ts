/**
 * G2h — a judgment reads a row's documents whole, up to 60,000 characters (it read 12,000 before), and says when one runs past
 * that; a judgment that reads files runs after the step that finds them, whichever order the goal said them in.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindPlan, groupDatasets, JUDGED_DOCUMENT_CHARS, readGoal, type Judge, type PlanWorkspace } from '../src/index.js';

const body = (n: number, end: string) => `Contract. ${'Terms and conditions apply. '.repeat(Math.ceil(n / 28))}`.slice(0, n) + end;
const LONG = body(50_000, ' The renewal date is 2027-03-31.');
const TOO_LONG = body(75_000, ' The renewal date is 2027-05-31.');
const ws: PlanWorkspace = {
  datasets: groupDatasets([
    {
      sourceId: 'm',
      filename: 'members.csv',
      rows: [
        ['Member No', 'Name', 'Email'],
        ['M-1', 'Asha Rao', 'asha@x.example'],
        ['M-2', 'Ben Das', 'ben@x.example'],
      ],
    },
  ]),
  files: [
    { sourceId: 'm', name: 'members.csv', extension: '.csv', sha256: 'a', size: 1, mediaType: 'text/csv' },
    { sourceId: 'c1', name: 'M-1 contract.txt', extension: '.txt', sha256: 'b', size: LONG.length, mediaType: 'text/plain' },
    { sourceId: 'c2', name: 'M-2 contract.txt', extension: '.txt', sha256: 'c', size: TOO_LONG.length, mediaType: 'text/plain' },
  ],
  textOf: async (id) => (id === 'c1' ? LONG : id === 'c2' ? TOO_LONG : undefined),
  members: [{ id: 'me@x.example', email: 'me@x.example', me: true }],
};
const GOAL = 'Extract the renewal date from the contract file of each member';

test('G2h: the judgment reads a 50,000-character document whole, after the files are found', async () => {
  const seen = new Map<number, string>();
  const judge: Judge = async (r) => {
    for (const it of r.items) seen.set(it.key, it.text ?? '');
    return new Map(r.items.map((it) => [it.key, { 'Renewal Date': /renewal date is (\S+)\./.exec(it.text ?? '')?.[1] ?? '' }]));
  };
  const b = await bindPlan(readGoal(GOAL, ws, { timezone: 'UTC' }), ws, GOAL, '2026-06-15', { timezone: 'UTC', judge });
  assert.equal(b.outcome, 'composed', JSON.stringify(b));
  if (b.outcome !== 'composed') return;
  assert.deepEqual(
    b.plan.stages.map((s) => s.op),
    ['records', 'match_files', 'judge'],
    'the files are found before the model reads them',
  );
  assert.equal(JUDGED_DOCUMENT_CHARS, 60_000);
  assert.ok(seen.get(0)!.length > 50_000 && seen.get(0)!.endsWith('The renewal date is 2027-03-31.'), 'all of it, to its last line');
  assert.equal(seen.get(1)!.length, 60_000, 'a longer one is read to the limit');
  const row = b.batch.items.find((i) => i.values['Member No'] === 'M-1')!;
  assert.equal(Object.entries(row.values).find(([k]) => /renewal/i.test(k))?.[1], '2027-03-31');
  assert.equal(b.batch.judged?.longDocuments, 1);
  assert.ok(
    b.warnings.some((w) => /1 row has documents longer than the model reads \(the first 60,000 characters/.test(w)),
    b.warnings.join(' | '),
  );
});
