/**
 * RT11 — "remind those who have not replied": a follow-up after the send (never a wait before it), in calendar or working days,
 * with a reminder in the same thread.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindPlan, followUpWords, groupDatasets, readGoal, type PlanWorkspace } from '../src/index.js';

const ws: PlanWorkspace = {
  datasets: groupDatasets([
    {
      sourceId: 'c1',
      filename: 'clients.csv',
      rows: [
        ['Client', 'Email', 'Policy'],
        ['Asha Rao', 'asha@a.example', 'P-01'],
        ['Ravi Shah', 'ravi@a.example', 'P-02'],
      ],
    },
  ]),
  files: [{ sourceId: 'c1', name: 'clients.csv', extension: '.csv', sha256: 's', size: 10, mediaType: 'text/csv' }],
  members: [{ id: 'me@a.example', email: 'me@a.example', me: true }],
};

const CASES: readonly [string, { days?: number; workingDays?: number } | undefined, boolean][] = [
  [
    'Email each client a request for their KYC form, and if they have not replied in 3 working days, remind them',
    { workingDays: 3 },
    false,
  ],
  ['Send every client their renewal notice; if there is no reply within 5 days, send a reminder', { days: 5 }, false],
  ['Email each client the renewal notice and remind anyone who hasn’t answered after a week', { days: 7 }, false],
  [
    'Email each client their renewal notice after 2 working days, and if they don’t respond in 4 working days remind them',
    { workingDays: 4 },
    true,
  ],
  ['Email each client their renewal notice', undefined, false],
];

for (const [goal, want, waitsFirst] of CASES)
  test(`RT11: ${goal}`, async () => {
    const p = readGoal(goal, ws, { timezone: 'Asia/Kolkata' });
    const b = await bindPlan(p, ws, goal, '2026-06-15', { timezone: 'Asia/Kolkata' });
    assert.equal(b.outcome, 'composed', JSON.stringify(b));
    if (b.outcome !== 'composed') return;
    if (want === undefined) {
      assert.equal(b.plan.followUp, undefined);
      return;
    }
    const f = b.plan.followUp!;
    assert.ok(f !== undefined, JSON.stringify(p.steps));
    assert.deepEqual({ days: f.days, workingDays: f.workingDays }, { days: want.days, workingDays: want.workingDays });
    assert.equal(f.timezone, 'Asia/Kolkata');
    assert.match(f.subject, /^Re: /);
    assert.equal(b.plan.wait !== undefined, waitsFirst, 'the follow-up’s days are not a wait before sending');
    assert.ok(
      b.steps.some((s) => s.startsWith(`Then wait ${followUpWords(f)} for replies`)),
      b.steps.join(' | '),
    );
  });

test('RT11: more than 10 working days of waiting for replies is refused, with why', async () => {
  const goal = 'Email each client their notice, and if they have not replied in 12 working days remind them';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, '2026-06-15', {});
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  assert.equal(b.plan.followUp, undefined);
  assert.ok(
    b.dropped.some((d) => /at most 14 days, or 10 working days/.test(d)),
    b.dropped.join(' | '),
  );
});
