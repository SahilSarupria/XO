/**
 * G2a — joining two lists many to many ("each claim of each policy": one row per claim, the policy's own columns beside it), and
 * combining lists of different layouts (a branch's list whose "E-mail ID" and "Mobile No." fill the head office's "Email" and
 * "Phone"). Every row is accounted for: a policy with no claim is kept once and counted as not found.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alignColumns, bindPlan, groupDatasets, readGoal, type ConstructionDoc, type PlanWorkspace } from '../src/index.js';
import { columnFacts } from '../src/goal-plan.js';

const TODAY = '2026-06-15';
const file = (sourceId: string, name: string) => ({
  sourceId,
  name,
  extension: '.xlsx',
  sha256: `sha-${sourceId}`,
  size: 100,
  mediaType: 'application/octet-stream',
});
const members = [{ id: 'me@a.example', email: 'me@a.example', me: true }];

const policies: ConstructionDoc = {
  sourceId: 'p1',
  filename: 'policies.xlsx',
  rows: [
    ['Policy No', 'Client', 'Email', 'City'],
    ['P-01', 'Asha Rao', 'asha@a.example', 'Pune'],
    ['P-02', 'Ravi Shah', 'ravi@a.example', 'Mumbai'],
    ['P-03', 'Meera Iyer', 'meera@a.example', 'Pune'],
    ['P-04', 'John Dsouza', 'john@a.example', 'Goa'],
  ],
};
const claims: ConstructionDoc = {
  sourceId: 'c1',
  filename: 'claims.xlsx',
  rows: [
    ['Claim Ref', 'Policy Number', 'Claim Amount', 'Claim Status'],
    ['C-1', 'P-01', '12000', 'Open'],
    ['C-2', 'P-01', '3000', 'Closed'],
    ['C-3', 'P-02', '45000', 'Open'],
    ['C-4', 'P-03', '9000', 'Open'],
    ['C-5', 'P-01', '700', 'Open'],
  ],
};

test('G2a: "for each policy, each of its claims" gives one row per claim, the policy beside it; a policy with no claim is kept once', async () => {
  const ws: PlanWorkspace = {
    datasets: groupDatasets([policies, claims]),
    files: [file('p1', 'policies.xlsx'), file('c1', 'claims.xlsx')],
    members,
  };
  const goal = 'For each policy, list each of its claims';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b).slice(0, 800));
  if (b.outcome !== 'composed') return;
  const lk = b.plan.stages.find((s) => s.op === 'lookup');
  assert.ok(lk !== undefined && lk.op === 'lookup' && lk.each === true, JSON.stringify(b.plan.stages));
  const rows = b.batch.items.map((i) => `${i.values['Policy No']}:${i.values['Claim Ref'] ?? ''}`).sort();
  assert.deepEqual(rows, ['P-01:C-1', 'P-01:C-2', 'P-01:C-5', 'P-02:C-3', 'P-03:C-4', 'P-04:']);
  assert.equal(b.batch.lookupMissed, 1);
  const p1 = b.batch.items.find((i) => i.values['Claim Ref'] === 'C-2')!;
  assert.deepEqual([p1.values['Client'], p1.values['Claim Amount'], p1.values['Claim Status']], ['Asha Rao', '3000', 'Closed']);
  assert.ok(
    b.steps.some((s) => /One row for each row of/.test(s)),
    JSON.stringify(b.steps),
  );
});

test('G2a: a filter after the join applies to the claims ("each open claim of each policy in Pune")', async () => {
  const ws: PlanWorkspace = {
    datasets: groupDatasets([policies, claims]),
    files: [file('p1', 'policies.xlsx'), file('c1', 'claims.xlsx')],
    members,
  };
  const goal = 'For each policy, list each of its claims where claim status is Open';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b).slice(0, 800));
  if (b.outcome !== 'composed') return;
  assert.deepEqual(b.batch.items.map((i) => i.values['Claim Ref']).sort(), ['C-1', 'C-3', 'C-4', 'C-5']);
});

const headOffice: ConstructionDoc = {
  sourceId: 'm1',
  filename: 'members head office.xlsx',
  rows: [
    ['Member ID', 'Full Name', 'Email', 'Phone', 'Joined'],
    ['M-001', 'Asha Rao', 'asha@a.example', '9820000001', '2025-01-10'],
    ['M-002', 'Ravi Shah', 'ravi@a.example', '9820000002', '2025-02-11'],
    ['M-003', 'Meera Iyer', 'meera@a.example', '9820000003', '2025-03-12'],
  ],
};
const branch: ConstructionDoc = {
  sourceId: 'm2',
  filename: 'members pune branch.xlsx',
  rows: [
    ['member_id', 'Name', 'E-mail ID', 'Mobile No.', 'Date of joining', 'Branch'],
    ['M-101', 'Neha Gupta', 'neha@b.example', '9820000101', '2025-04-01', 'Pune'],
    ['M-102', 'Arjun Mehta', 'arjun@b.example', '9820000102', '2025-05-02', 'Pune'],
  ],
};

test('G2a: combining lists of different layouts fills the same columns, and keeps the rest as columns of their own', async () => {
  const ws: PlanWorkspace = {
    datasets: groupDatasets([headOffice, branch]),
    files: [file('m1', 'members head office.xlsx'), file('m2', 'members pune branch.xlsx')],
    members,
  };
  const ho = ws.datasets.find((d) => d.documents.some((x) => x.sourceId === 'm1'))!;
  const br = ws.datasets.find((d) => d.documents.some((x) => x.sourceId === 'm2'))!;
  assert.notEqual(ho.id, br.id, 'two layouts');
  const al = alignColumns(columnFacts(ho), columnFacts(br));
  assert.deepEqual(al.rename, {
    member_id: 'Member ID',
    Name: 'Full Name',
    'E-mail ID': 'Email',
    'Mobile No.': 'Phone',
    'Date of joining': 'Joined',
  });
  assert.deepEqual(al.added, ['Branch']);

  const goal = 'Combine the members of the head office and the Pune branch and list them';
  const b = await bindPlan(readGoal(goal, ws), ws, goal, TODAY);
  assert.equal(b.outcome, 'composed', JSON.stringify(b).slice(0, 800));
  if (b.outcome !== 'composed') return;
  assert.equal(b.batch.items.length, 5);
  const neha = b.batch.items.find((i) => i.values['Full Name'] === 'Neha Gupta');
  assert.ok(neha, JSON.stringify(b.batch.items.map((i) => i.values)));
  assert.deepEqual(
    [neha.values['Email'], neha.values['Phone'], neha.values['Member ID'], neha.values['Branch']],
    ['neha@b.example', '9820000101', 'M-101', 'Pune'],
  );
  assert.equal(neha.values['E-mail ID'], undefined, 'no half-empty second email column');
  assert.ok(b.batch.headers.includes('Branch'));
  assert.ok(
    b.steps.some((s) => /its “E-mail ID” as “Email”/.test(s)),
    JSON.stringify(b.steps),
  );
});

test('G2a: two equally fitting columns are left apart rather than guessed', () => {
  const f = (header: string, email = 0) => ({
    header,
    key: header.toLowerCase(),
    dominant: 'text',
    distinct: 1,
    filled: 1,
    email,
    date: 0,
    number: 0,
  });
  const a = alignColumns([f('Email', 1), f('Work email', 1)], [f('E-mail', 1)]);
  assert.deepEqual(a.rename, { 'E-mail': 'Email' }, 'the same words win over the same kind');
  const b = alignColumns([f('Home email', 1), f('Work email', 1)], [f('Contact', 1)]);
  assert.deepEqual(b.rename, {});
  assert.deepEqual(b.ambiguous, ['Contact']);
});
