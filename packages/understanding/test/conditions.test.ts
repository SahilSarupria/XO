/**
 * G2c — conditions beyond yes or no: comparisons (strict and inclusive), ranges, calendar days and months, a value of a column,
 * negations, and two or three fields at once. Twenty goals, each with the rows a person labelled; each selects exactly those.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindPlan, groupDatasets, readGoal, type ConstructionDoc, type PlanWorkspace } from '../src/index.js';

const TODAY = '2026-06-15';
const policies: ConstructionDoc = {
  sourceId: 'p1',
  filename: 'policies.xlsx',
  rows: [
    ['Policy No', 'Client', 'Email', 'City', 'Status', 'Premium', 'Renewal Date', 'Start Date'],
    ['P-01', 'Asha Rao', 'asha@a.example', 'Pune', 'Active', '12000', '2026-06-20', '2025-06-20'],
    ['P-02', 'Ravi Shah', 'ravi@a.example', 'Mumbai', 'Lapsed', '45000', '2026-05-01', '2024-05-01'],
    ['P-03', 'Meera Iyer', 'meera@a.example', 'Pune', 'Active', '50000', '2026-07-10', '2025-07-10'],
    ['P-04', 'John Dsouza', 'john@a.example', 'Goa', 'Active', '8000', '2026-09-30', '2025-09-30'],
    ['P-05', 'Fatima Khan', 'fatima@a.example', 'Mumbai', 'Pending', '150000', '2026-06-30', '2026-01-15'],
    ['P-06', 'Vikram Rao', 'vikram@a.example', 'Delhi', 'Active', '99000', '2027-01-15', '2026-01-15'],
    ['P-07', 'Neha Gupta', 'neha@a.example', 'Pune', 'Lapsed', '30000', '2026-03-31', '2025-03-31'],
    ['P-08', 'Arjun Mehta', 'arjun@a.example', 'Delhi', 'Active', '250000', '2026-06-16', '2025-06-16'],
  ],
};
const ws: PlanWorkspace = {
  datasets: groupDatasets([policies]),
  files: [
    {
      sourceId: 'p1',
      name: 'policies.xlsx',
      extension: '.xlsx',
      sha256: 'sha-p1',
      size: 100,
      mediaType: 'application/octet-stream',
    },
  ],
  members: [{ id: 'me@a.example', email: 'me@a.example', me: true }],
};

const CASES: readonly [string, readonly string[]][] = [
  ['List the policies with premium over 50,000', ['P-05', 'P-06', 'P-08']],
  ['List the policies with premium of at least 50,000', ['P-03', 'P-05', 'P-06', 'P-08']],
  ['List the policies with premium under 12,000', ['P-04']],
  ['List the policies with premium up to 12,000', ['P-01', 'P-04']],
  ['List the policies with premium between 30,000 and 99,000', ['P-02', 'P-03', 'P-06', 'P-07']],
  ['List the policies with premium of 1 lakh or more', ['P-05', 'P-08']],
  ['List the policies whose renewal date is before 30 June 2026', ['P-01', 'P-02', 'P-07', 'P-08']],
  ['List the policies with renewal after 30/06/2026', ['P-03', 'P-04', 'P-06']],
  ['List the policies renewing in July 2026', ['P-03']],
  ['List the policies with renewal date between 1 June 2026 and 31 July 2026', ['P-01', 'P-03', 'P-05', 'P-08']],
  ['List the policies due for renewal within 30 days', ['P-01', 'P-03', 'P-05', 'P-08']],
  ['List the policies whose start date is older than 365 days', ['P-02', 'P-07']],
  ['List the policies in Pune', ['P-01', 'P-03', 'P-07']],
  ['List the policies not in Pune', ['P-02', 'P-04', 'P-05', 'P-06', 'P-08']],
  ['List the policies whose status is Lapsed', ['P-02', 'P-07']],
  ['List the policies where status is not Active', ['P-02', 'P-05', 'P-07']],
  ['List the policies in Pune with premium over 20,000', ['P-03', 'P-07']],
  ['List the policies from Delhi with renewal within 30 days', ['P-08']],
  ['List the policies marked Active with premium between 10,000 and 1 lakh and renewal before 31 December 2026', ['P-01', 'P-03']],
  ['List the policies whose status is Active and renewal date is after 1 September 2026', ['P-04', 'P-06']],
];

for (const [goal, want] of CASES)
  test(`G2c: ${goal}`, async () => {
    const p = readGoal(goal, ws);
    const b = await bindPlan(p, ws, goal, TODAY);
    assert.equal(b.outcome, 'composed', JSON.stringify(b).slice(0, 600));
    if (b.outcome !== 'composed') return;
    const got = b.batch.items.map((i) => i.values['Policy No']).sort();
    assert.deepEqual(got, [...want].sort(), JSON.stringify(b.plan.stages.filter((s) => s.op === 'filter')));
  });
