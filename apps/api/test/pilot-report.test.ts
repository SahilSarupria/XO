/**
 * E4 — the pilot measured against the team's manual baseline: the baseline and what people record are kept (versioned, validated,
 * audited); the report compares hours, errors caught, errors made and days to close with the baseline; every one of the fourteen
 * criteria is measured once its facts are recorded; and the exit follows the pilot's rules, counting a gate failed in two reports.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CaseEvent, LedgerEvent, LedgerPolicy } from '@xo/ledger';
import { differencesFound, dsoFacts, heldFacts, monthsIn, pilotReport, recordFacts } from '../src/ledgers/pilot-report.js';
import { EMPTY_PILOT, parseBaseline, parseEntry, type PilotRecord } from '../src/ledgers/pilot.js';
import type { Criterion } from '../src/ledgers/scorecard.js';
import { TestServer, withTempDir } from './test-helpers.js';

const policy: LedgerPolicy = { currency: 'INR', tolerance: 1, dueSoonDays: 3 };
const expected = (id: string, amount: number, dueDate: string, at: string): LedgerEvent => ({
  type: 'expected.recorded',
  at,
  item: { id, reference: id, party: 'P', amount, dueDate, evidence: [{ sourceId: `s-${id}` }] },
});
const received = (id: string, amount: number, date: string, refs: string[], at = `${date}T10:00:00.000Z`): LedgerEvent => ({
  type: 'received.recorded',
  at,
  item: { id, date, amount, party: 'P', references: refs, evidence: [{ sourceId: `s-${id}` }] },
});
const match = (matchId: string, receivedId: string, expectedId: string, amount: number, at: string): LedgerEvent => ({
  type: 'match.made',
  at,
  matchId,
  receivedId,
  allocations: [{ expectedId, amount }],
  by: { kind: 'rule', rule: 'single_reference' },
  explanation: '',
});

test('months, and what the record supplies: logged hours a month, running cost, evaluations, the core check, satisfaction', () => {
  assert.deepEqual(monthsIn('2026-11-15', '2027-01-03'), ['2026-11', '2026-12', '2027-01']);
  const rec = { by: 'u1', at: '2026-12-10T00:00:00.000Z' };
  const e = (b: unknown) => parseEntry(b, rec, '2026-12-31');
  const r: PilotRecord = {
    ...EMPTY_PILOT,
    entries: [
      e({ kind: 'time', period: '2026-11', hours: 10 }),
      e({ kind: 'time', period: '2026-11', hours: 4 }),
      e({ kind: 'time', period: '2026-12', hours: 8 }),
      e({ kind: 'time', period: '2026-09', hours: 99 }),
      e({ kind: 'running_cost', period: '2026-12', amount: 3000 }),
      e({ kind: 'evaluation', measure: 'field_accuracy', period: '2026-10', checked: 400, right: 391, missesReported: 9 }),
      e({ kind: 'evaluation', measure: 'false_matches', period: '2026-10', matches: 120, falseMatches: 0 }),
      e({ kind: 'core_check', commit: 'abcdef1234', passed: true }),
    ],
    satisfaction: { u1: { score: 4, ...rec }, u2: { score: 5, ...rec } },
  };
  const f = recordFacts(r, '2026-11-01', '2026-12-31', 'INR');
  assert.deepEqual(f.loggedMonthHours, { hoursPerMonth: 11, months: 2 }, 'entries for a month add up; months outside are left out');
  assert.deepEqual(f.runningCost, { perMonth: 3000, months: 1, currency: 'INR' });
  assert.equal(f.fieldAccuracy?.right, 391);
  assert.equal(f.blindMonth?.falseMatches, 0);
  assert.equal(f.coreCheck?.passed, true);
  assert.deepEqual(f.satisfaction, { mean: 4.5, answers: 2 });
  assert.equal(recordFacts(r, '2026-11-01', '2026-11-30', 'INR').runningCost, undefined);
});

test('validation: a baseline and each entry say what is wrong', () => {
  assert.throws(() => parseBaseline({}), /"from" is a date/);
  assert.throws(() => parseBaseline({ from: '2026-10-01', to: '2026-09-01', source: 'x' }), /on or before/);
  assert.throws(
    () => parseBaseline({ from: '2026-09-01', to: '2026-10-31', source: 'timesheets', monthEndHours: -1 }),
    /"monthEndHours" is a number/,
  );
  const ok = parseBaseline({
    from: '2026-09-01',
    to: '2026-10-31',
    source: 'timesheets',
    monthEndHours: 40,
    daysToClose: 12,
    errorsCaught: 6,
    errorsMade: 3,
    hourlyCost: 600,
  });
  assert.equal(ok.hourlyCost, 600);
  const rec = { by: 'u', at: '2026-12-01T00:00:00.000Z' };
  assert.throws(() => parseEntry({ kind: 'time', period: '2026-13', hours: 2 }, rec, '2026-12-31'), /month/);
  assert.throws(() => parseEntry({ kind: 'month_closed', period: '2026-11', closedOn: '2027-02-01' }, rec, '2026-12-31'), /future/);
  assert.throws(
    () => parseEntry({ kind: 'month_closed', period: '2026-11', closedOn: '2026-10-30' }, rec, '2026-12-31'),
    /after the month began/,
  );
  assert.throws(
    () =>
      parseEntry(
        { kind: 'evaluation', measure: 'field_accuracy', period: '2026-10', checked: 10, right: 9, missesReported: 2 },
        rec,
        '2026-12-31',
      ),
    /at most the misses/,
  );
  assert.throws(() => parseEntry({ kind: 'core_check', commit: 'not a hash', passed: true }, rec, '2026-12-31'), /commit hash/);
  assert.throws(() => parseEntry({ kind: 'report' }, rec, '2026-12-31'), /"kind" is time/);
});

test('money held for others: late items, and late items that reached the ledger too late to be warned', () => {
  const events: LedgerEvent[] = [
    expected('h1', 1000, '2026-11-10', '2026-11-01T09:00:00.000Z'), // paid on time
    expected('h2', 1000, '2026-11-12', '2026-11-02T09:00:00.000Z'), // paid late, warned in time
    expected('h3', 1000, '2026-11-14', '2026-11-13T09:00:00.000Z'), // never paid, recorded a day before due: no warning possible
    expected('h4', 1000, '2026-12-20', '2026-11-02T09:00:00.000Z'), // due after the period
    received('p1', 1000, '2026-11-09', ['h1']),
    received('p2', 1000, '2026-11-20', ['h2']),
    match('m1', 'p1', 'h1', 1000, '2026-11-09T11:00:00.000Z'),
    match('m2', 'p2', 'h2', 1000, '2026-11-20T11:00:00.000Z'),
  ];
  assert.deepEqual(heldFacts(events, policy, '2026-11-01', '2026-11-30', 'Held'), {
    ledger: 'Held',
    due: 3,
    late: 2,
    unwarned: 1,
    warningDays: 3,
  });
});

test('days sales outstanding, and differences found on any day of the period', () => {
  const events: LedgerEvent[] = [
    expected('a', 1000, '2026-11-30', '2026-11-01T09:00:00.000Z'),
    expected('b', 3000, '2026-11-30', '2026-11-02T09:00:00.000Z'),
    received('r1', 1000, '2026-11-05', ['a']),
    match('m1', 'r1', 'a', 1000, '2026-11-05T11:00:00.000Z'),
    received('r2', 500, '2026-11-08', ['nothing-like-it']), // nobody can place it
  ];
  const dso = dsoFacts(events, policy, '2026-11-01', '2026-11-30', 'Clients');
  assert.deepEqual(dso, { days: 22.5, ledger: 'Clients', outstanding: 3000, billed: 4000 });
  assert.equal(dsoFacts([], policy, '2026-11-01', '2026-11-30', 'Clients'), undefined, 'nothing raised: not measurable');
  const cases: CaseEvent[] = [
    {
      type: 'case.query_lines',
      at: '2026-11-20T09:00:00.000Z',
      caseId: 'c1',
      lines: [{ reference: 'q-1', kind: 'short', short: 50 }],
      basis: '2026-11-20',
    },
  ];
  assert.equal(differencesFound(events, cases, policy, '2026-11-01', '2026-11-30'), 2, 'the unplaced receipt and one query line');
});

const crit = (n: number, gate: 'must' | 'should', met: boolean | null, value?: number): Criterion => ({
  n,
  measure: `criterion ${n}`,
  target: 't',
  gate,
  met,
  basis: 'b',
  ...(value !== undefined ? { value } : {}),
});
const MUST = [1, 2, 3, 4, 5, 6, 10, 11];
const all = (over: Record<number, boolean | null> = {}): Criterion[] =>
  Array.from({ length: 14 }, (_, k) => k + 1).map((n) =>
    crit(n, MUST.includes(n) ? 'must' : 'should', n in over ? over[n]! : true, n === 6 ? 600 : undefined),
  );

test('the exit follows the pilot’s rules, and a must-pass gate failing in two reports stops it', () => {
  const base = { from: '2026-11-01', to: '2026-11-28', events: [], cases: [], policy, unexplainedBalance: 0, facts: {} };
  const rec: PilotRecord = EMPTY_PILOT;
  assert.equal(pilotReport({ ...base, record: rec, criteria: all() }).exit.decision, 'convert');
  assert.equal(pilotReport({ ...base, record: rec, criteria: all({ 9: false, 13: null }) }).exit.decision, 'extend');
  assert.equal(pilotReport({ ...base, record: rec, criteria: all({ 7: false, 8: false, 9: false }) }).exit.decision, 'not_decided');
  const once = pilotReport({ ...base, record: rec, criteria: all({ 6: false }) });
  assert.equal(once.exit.decision, 'not_decided');
  assert.match(once.exit.why, /failed once/);
  assert.match(pilotReport({ ...base, record: rec, criteria: all({ 3: null }) }).exit.why, /not measured yet/);
  const failedBefore: PilotRecord = {
    ...EMPTY_PILOT,
    entries: [
      {
        kind: 'report',
        from: '2026-10-01',
        to: '2026-10-28',
        gates: [{ n: 6, gate: 'must', met: false }],
        by: 'u',
        at: '2026-10-29T00:00:00.000Z',
      },
    ],
  };
  const twice = pilotReport({ ...base, record: failedBefore, criteria: all({ 6: false }) });
  assert.equal(twice.exit.decision, 'stop');
  const sameEnd: PilotRecord = {
    ...EMPTY_PILOT,
    entries: [
      {
        kind: 'report',
        from: '2026-11-01',
        to: '2026-11-28',
        gates: [{ n: 6, gate: 'must', met: false }],
        by: 'u',
        at: '2026-11-29T00:00:00.000Z',
      },
    ],
  };
  assert.equal(
    pilotReport({ ...base, record: sameEnd, criteria: all({ 6: false }) }).exit.decision,
    'not_decided',
    'recording this report is not a second failure',
  );
});

test('the report compares the pilot with the baseline: hours, errors caught, errors made, days to close', () => {
  const rec = { by: 'u', at: '2026-12-02T00:00:00.000Z' };
  const record: PilotRecord = {
    ...EMPTY_PILOT,
    baselines: [
      {
        ...parseBaseline({
          from: '2026-09-01',
          to: '2026-10-31',
          source: 'timesheets',
          monthEndHours: 40,
          daysToClose: 12,
          errorsCaught: 2,
          errorsMade: 3,
        }),
        ...rec,
      },
    ],
    entries: [
      parseEntry({ kind: 'time', period: '2026-11', hours: 15 }, rec, '2026-12-31'),
      parseEntry({ kind: 'month_closed', period: '2026-11', closedOn: '2026-12-04' }, rec, '2026-12-31'),
    ],
  };
  const events: LedgerEvent[] = [received('r2', 500, '2026-11-08', ['nothing-like-it'])];
  const facts = recordFacts(record, '2026-11-01', '2026-11-30', 'INR');
  const r = pilotReport({
    from: '2026-11-01',
    to: '2026-11-30',
    record,
    criteria: all(),
    events,
    cases: [],
    policy,
    unexplainedBalance: 500,
    facts,
  });
  const row = (m: string) => r.comparison.find((c) => c.measure === m)!;
  assert.deepEqual(
    [row('Hours a month-end takes').baseline, row('Hours a month-end takes').measured, row('Hours a month-end takes').better],
    [40, 15, true],
  );
  assert.equal(row('Hours a month-end takes').change, -62.5);
  assert.equal(row('Errors caught').measured, 1);
  assert.equal(row('Errors caught').better, false, 'fewer differences found than the team found by hand');
  assert.deepEqual([row('Errors made').measured, row('Errors made').better], [0, true]);
  assert.deepEqual([row('Days to close a month').measured, row('Days to close a month').better], [4, true]);
  assert.equal(row('Days sales outstanding').better, null, 'no baseline and no ledger named: not compared');
  assert.ok(r.toRecord.includes('the labelled month’s field accuracy'));
  assert.ok(!r.toRecord.includes('the team’s baseline from before XO'));
});

test('routes: baseline versions, entries, one survey answer per person, the report and its record; roles and audit', async () => {
  await withTempDir('xo-pilot-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const created = await server.request('POST', `${base}/ledgers`, { name: 'Receivable', policy: { currency: 'INR' }, intake: {} });
      assert.equal(created.status, 201, created.bodyText);
      const lid = created.json<{ ledger: { ledgerId: string } }>().ledger.ledgerId;
      const p = `${base}/ledgers/${lid}/pilot`;
      const empty = (await server.request('GET', p)).json<{ baseline: unknown; entries: unknown[] }>();
      assert.equal(empty.baseline, null);

      const baseline = {
        from: '2026-09-01',
        to: '2026-10-31',
        source: 'timesheets',
        monthEndHours: 40,
        daysToClose: 12,
        errorsCaught: 6,
        errorsMade: 3,
        hourlyCost: 500,
      };
      assert.equal((await server.request('PUT', `${p}/baseline`, baseline)).status, 200);
      const v2 = await server.request('PUT', `${p}/baseline`, { ...baseline, monthEndHours: 36 });
      const rec = v2.json<{ baseline: { monthEndHours: number }; baselines: unknown[] }>();
      assert.deepEqual([rec.baseline.monthEndHours, rec.baselines.length], [36, 2], 'a new version; the latest applies');
      assert.equal((await server.request('PUT', `${p}/baseline`, { ...baseline, daysToClose: 'twelve' })).status, 400);

      const month = new Date().toISOString().slice(0, 7);
      for (const b of [
        { kind: 'time', period: month, hours: 12 },
        { kind: 'running_cost', period: month, amount: 1200 },
        { kind: 'evaluation', measure: 'field_accuracy', period: month, checked: 200, right: 196, missesReported: 4 },
        { kind: 'evaluation', measure: 'false_matches', period: month, matches: 80, falseMatches: 0 },
        { kind: 'core_check', commit: 'deadbeefcafe', passed: true },
      ])
        assert.equal((await server.request('POST', `${p}/entries`, b)).status, 201, JSON.stringify(b));

      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'viewer-1', role: 'viewer' })).status, 201);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('viewer-1')).apiKey);
      assert.equal((await server.request('PUT', `${p}/baseline`, baseline, viewer)).status, 403, 'a viewer cannot set the baseline');
      assert.equal((await server.request('POST', `${p}/entries`, { kind: 'time', period: month, hours: 1 }, viewer)).status, 403);
      assert.equal((await server.request('POST', `${p}/satisfaction`, { score: 3 }, viewer)).status, 200, 'everyone answers the survey');
      assert.equal((await server.request('POST', `${p}/satisfaction`, { score: 5, comment: 'quicker' }, viewer)).status, 200);
      assert.equal((await server.request('POST', `${p}/satisfaction`, { score: 4 })).status, 200);
      assert.equal((await server.request('POST', `${p}/satisfaction`, { score: 6 })).status, 400);
      const seenByViewer = (await server.request('GET', p, undefined, viewer)).json<{
        satisfaction: { answers: number; mean: number; mine: { score: number }; each?: unknown };
      }>();
      assert.deepEqual(
        [seenByViewer.satisfaction.answers, seenByViewer.satisfaction.mean, seenByViewer.satisfaction.mine.score],
        [2, 4.5, 5],
      );
      assert.equal(seenByViewer.satisfaction.each, undefined, 'only a manager sees each answer');
      assert.equal((await server.request('GET', p)).json<{ satisfaction: { each: unknown[] } }>().satisfaction.each.length, 2);

      const report = await server.request('GET', `${p}/report`);
      assert.equal(report.status, 200, report.bodyText);
      const r = report.json<{
        criteria: Criterion[];
        comparison: { measure: string; baseline?: number; measured?: number }[];
        exit: { decision: string; rule: string };
        toRecord: string[];
      }>();
      assert.equal(r.criteria.length, 14);
      const c = (n: number) => r.criteria.find((x) => x.n === n)!;
      assert.equal(c(3).value, 98, 'field accuracy from the evaluation');
      assert.equal(c(3).met, true);
      assert.equal(c(11).met, true);
      assert.equal(c(13).value, 4.5);
      assert.equal(c(6).met, true, '12 hours logged against a baseline of 36');
      assert.equal(c(14).met, true, '1200 a month against 24 hours saved at 500 an hour');
      assert.equal(r.comparison.find((x) => x.measure === 'Hours a month-end takes')!.measured, 12);
      assert.match(r.exit.rule, /for the pilot owner to confirm/);
      assert.ok(r.toRecord.includes('which ledger holds money for others'));

      assert.equal((await server.request('GET', `${p}/report?heldLedgerId=led_nope`)).status, 404);
      const held = await server.request('GET', `${p}/report?heldLedgerId=${lid}&dsoLedgerId=${lid}`);
      assert.equal(held.status, 200, held.bodyText);
      assert.equal(held.json<{ criteria: Criterion[] }>().criteria.find((x) => x.n === 10)!.met, true, 'nothing fell due: nothing late');

      assert.equal((await server.request('POST', `${p}/report`, {}, viewer)).status, 403);
      const recorded = await server.request('POST', `${p}/report`, {});
      assert.equal(recorded.status, 201, recorded.bodyText);
      assert.equal((await server.request('GET', p)).json<{ reports: unknown[] }>().reports.length, 1);

      const scorecard = (await server.request('GET', `${base}/ledgers/${lid}/scorecard`)).json<{ criteria: Criterion[] }>();
      assert.equal(
        scorecard.criteria.find((x) => x.n === 6)!.basis.includes('baseline of 2160'),
        true,
        'the scorecard uses the stored baseline',
      );

      const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
      for (const e of ['ledger.pilot_baseline_set', 'ledger.pilot_recorded', 'ledger.pilot_answered', 'ledger.pilot_report_recorded'])
        assert.ok(audit.includes(e), e);
      assert.ok(!audit.includes('quicker'), 'no survey comment in the audit log');
    } finally {
      await server.stop();
    }
  });
});
