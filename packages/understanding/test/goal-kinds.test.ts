/**
 * G2j — kinds of goal read from the plan XO bound, and the release gate: a kind is released only by a real, blind set with at least
 * 30 goals of it passing its threshold; a record that claims more is not honoured. And the readings the gate's set showed missing:
 * values used as words for the rows, what a record lacks, filing into one named folder, travel XO cannot book, a follow-up phrased
 * after the send.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bindPlan,
  decideGoalRelease,
  designRelease,
  goalKindsOf,
  groupDatasets,
  readGoal,
  readGoalReleases,
  type PlanFile,
  type PlanWorkspace,
} from '../src/index.js';

const members = {
  sourceId: 'l1',
  filename: 'members.csv',
  rows: [
    ['Member', 'Email', 'City', 'Status', 'Paid?'],
    ['Asha Rao', 'asha@a.example', 'Pune', 'Active', 'Paid'],
    ['Ben Ortiz', 'ben@a.example', 'Mumbai', 'Paused', 'Not paid'],
    ['Chen Wei', 'chen@a.example', 'Pune', 'Active', 'Paid'],
    ['Dina Shah', 'dina@a.example', 'Thane', 'Paused', 'Not paid'],
    ['Eli Park', 'eli@a.example', 'Pune', 'Active', 'Paid'],
  ],
};
const file = (sourceId: string, name: string): PlanFile => ({
  sourceId,
  name,
  extension: '.pdf',
  sha256: sourceId,
  size: 10,
  mediaType: 'application/pdf',
});
const ws: PlanWorkspace = {
  datasets: groupDatasets([members]),
  files: [file('f1', 'Asha Rao ID proof.pdf'), file('f2', 'Chen Wei ID proof.pdf'), file('f3', 'Asha Rao certificate.pdf')],
  members: [{ id: 'me', email: 'owner@a.example', me: true }],
  destinations: [{ id: 'd1', name: 'CRM', kind: 'webhook' }],
};
const plan = async (goal: string) => {
  const p = readGoal(goal, ws, { timezone: 'UTC' });
  const b = await bindPlan(p, ws, goal, '2026-12-15', { timezone: 'UTC' });
  assert.equal(b.outcome, 'composed', goal);
  return { p, plan: b.outcome === 'composed' ? b.plan : undefined! };
};
const filters = (pl: Awaited<ReturnType<typeof plan>>['plan']) =>
  pl.stages.flatMap((s) => (s.op === 'filter' ? [`${s.column} ${s.test} ${String(s.value ?? '')}`.trim()] : []));

test('G2j: kinds of goal come from what the plan does', async () => {
  assert.deepEqual(goalKindsOf((await plan('List the members in Pune')).plan), ['list']);
  assert.deepEqual(goalKindsOf((await plan('Email each member in Pune about the new timetable')).plan), ['message']);
  assert.deepEqual(goalKindsOf((await plan('Send each member their certificate')).plan), ['documents']);
  assert.deepEqual(
    goalKindsOf((await plan('Send the paused members to the CRM')).plan),
    ['system-change'],
    'hands rows over, writes to nobody',
  );
  assert.deepEqual(goalKindsOf((await plan("Email each member in Pune and remind those who don't reply after 3 days")).plan), [
    'message',
    'follow-up',
  ]);
  assert.deepEqual(goalKindsOf((await plan('List the members in Pune')).plan, { effects: true }), ['system-change']);
});

test('G2j: a value is a word for the rows ("every paused member", "not paid", "unpaid")', async () => {
  assert.deepEqual(filters((await plan('Write to every paused member asking if they would like to come back')).plan), [
    'Status equals Paused',
  ]);
  assert.deepEqual(filters((await plan('Show the members that are not paid')).plan), ['Paid? equals Not paid']);
  assert.deepEqual(filters((await plan('Tell me which members are not paid')).plan), ['Paid? equals Not paid']);
  assert.deepEqual(filters((await plan('Post each unpaid member to the CRM')).plan), ['Paid? equals Not paid']);
  assert.deepEqual(filters((await plan('Email each member about the new timetable')).plan), [], 'no value named, no rows dropped');
});

test('G2j: what a record lacks, in the words of the workspace’s own files', async () => {
  const x = await plan('Which members are missing their ID proof?');
  const check = x.plan.stages.find((s) => s.op === 'check_files');
  assert.ok(check !== undefined && check.op === 'check_files');
  assert.deepEqual(
    check.kinds.map((k) => k.label),
    ['ID proof'],
  );
  assert.deepEqual(goalKindsOf(x.plan), ['missing-documents']);
  const both = await plan('Check which members are missing their certificate or their ID proof');
  const c2 = both.plan.stages.find((s) => s.op === 'check_files');
  assert.ok(c2 !== undefined && c2.op === 'check_files' && c2.kinds.length === 2);
  // a word no file uses is a column's emptiness, not a kind of file
  assert.equal(
    (await plan('List the members without an email')).plan.stages.some((s) => s.op === 'check_files'),
    false,
  );
});

test('G2j: filing into one named folder; travel XO cannot book is said, not planned around', async () => {
  const f = await plan('File new certificates into the Certificates folder');
  assert.equal(f.plan.filing?.folder, 'Certificates');
  assert.deepEqual(goalKindsOf(f.plan), ['filing']);
  const t = readGoal('Book a flight for each member', ws);
  assert.match(t.notPossible.map((n) => n.needs).join(' '), /booking travel/);
});

test('G2j: a follow-up phrased after the send', async () => {
  const u = await plan("Send each member their certificate and follow up after a week with those who haven't replied");
  assert.equal(u.plan.followUp?.days, 7);
});

const SET = { id: 'b', version: '1', contentHash: 'h', provenance: 'real' as const, labelledWith: 'blind' as const };

test('G2j: a kind is released only by a real blind set of 30 goals of it, passing its threshold', () => {
  const at = '2026-12-19';
  assert.equal(decideGoalRelease({ kind: 'message', goals: 32, passed: 30, threshold: 0.9, set: SET, at }).released, true);
  assert.match(decideGoalRelease({ kind: 'message', goals: 29, passed: 29, threshold: 0.9, set: SET, at }).why, /30 are needed/);
  assert.match(
    decideGoalRelease({ kind: 'message', goals: 40, passed: 30, threshold: 0.9, set: SET, at }).why,
    /30 of 40 goals passed \(75%\)/,
  );
  assert.match(
    decideGoalRelease({ kind: 'message', goals: 40, passed: 40, threshold: 0.9, set: { ...SET, provenance: 'synthetic' }, at }).why,
    /synthetic/,
  );
  assert.match(
    decideGoalRelease({ kind: 'message', goals: 40, passed: 40, threshold: 0.9, set: { ...SET, labelledWith: 'construction' }, at }).why,
    /blind set/,
  );
});

test('G2j: a release record that claims more than it rests on is not honoured; the gate says what may be approved', () => {
  const claimed = readGoalReleases({
    format: 'xo-goal-releases/1',
    kinds: {
      message: { released: true, why: 'trust me', goals: 5, passed: 5, threshold: 0.9, set: SET },
      list: { released: true, why: 'ok', goals: 31, passed: 30, threshold: 0.9, set: SET },
      wizardry: { released: true, why: 'x' },
    },
  });
  assert.equal(claimed.releases.kinds.message?.released, false);
  assert.equal(claimed.releases.kinds.list?.released, true);
  assert.equal(claimed.problems.length, 2);
  assert.deepEqual(readGoalReleases({ nope: 1 }).releases.kinds, {});
  const r = claimed.releases;
  assert.deepEqual(designRelease(['list'], r, 'enforce'), {
    gate: 'enforce',
    kinds: [{ kind: 'list', released: true, why: 'ok' }],
    released: true,
    approvable: true,
  });
  assert.equal(designRelease(['list', 'message'], r, 'enforce').approvable, false);
  assert.equal(designRelease(['list', 'message'], r, 'warn').approvable, true);
  assert.match(designRelease(['judgment'], r, 'warn').kinds[0]!.why, /no blind set/);
});
