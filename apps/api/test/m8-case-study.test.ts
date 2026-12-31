/**
 * M8 — a case study and a return calculation from a pilot's measured numbers: every input says whether it was measured, came from
 * the team's baseline or was assumed; nothing is estimated in place of a measure; a return lacking an input says what is missing;
 * publishing needs the customer's recorded consent; the Markdown says the same as the JSON; and the routes keep roles and audit.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LedgerEvent, LedgerPolicy } from '@xo/ledger';
import { pilotReport, recordFacts } from '../src/ledgers/pilot-report.js';
import { EMPTY_PILOT, parseBaseline, parseConsent, parseEntry, currentConsent, type PilotRecord } from '../src/ledgers/pilot.js';
import { canonicalJson, caseStudy, parseAssumptions, renderCaseStudy, reportDigest, returnOnPilot } from '../src/ledgers/case-study.js';
import type { Criterion } from '../src/ledgers/scorecard.js';
import { TestServer, withTempDir } from './test-helpers.js';

const policy: LedgerPolicy = { currency: 'INR', tolerance: 1, dueSoonDays: 3 };
const rec = { by: 'u1', at: '2026-12-02T00:00:00.000Z' };
const baseline = (over: Record<string, unknown> = {}) => ({
  ...parseBaseline({
    from: '2026-09-01',
    to: '2026-10-31',
    source: 'timesheets for September and October',
    monthEndHours: 40,
    daysToClose: 12,
    errorsCaught: 2,
    errorsMade: 3,
    hourlyCost: 500,
    ...over,
  }),
  ...rec,
});
const entry = (b: unknown) => parseEntry(b, rec, '2026-12-31');

function reportOf(record: PilotRecord) {
  const facts = recordFacts(record, '2026-11-01', '2026-11-30', 'INR');
  const criteria: Criterion[] = [];
  const events: LedgerEvent[] = [];
  const report = pilotReport({
    from: '2026-11-01',
    to: '2026-11-30',
    record,
    criteria,
    events,
    cases: [],
    policy,
    unexplainedBalance: 0,
    facts,
  });
  return { report, facts };
}

const full: PilotRecord = {
  ...EMPTY_PILOT,
  baselines: [baseline()],
  entries: [
    entry({ kind: 'time', period: '2026-11', hours: 12 }),
    entry({ kind: 'month_closed', period: '2026-11', closedOn: '2026-12-03' }),
    entry({ kind: 'running_cost', period: '2026-11', amount: 1200 }),
  ],
  satisfaction: { u1: { score: 4, ...rec }, u2: { score: 5, ...rec } },
};

test('the return: time saved at the hourly cost, mistakes avoided at their cost, less the running cost and the price', () => {
  const { report, facts } = reportOf(full);
  const r = returnOnPilot(report, facts, 'INR', { priceMonthly: 3000, costPerError: 2000, setupCost: 20000 });
  assert.deepEqual(r.missing, []);
  // 40 → 12 hours a month at 500 = 14,000; 3 → 0 mistakes at 2,000 = 6,000; less 1,200 running and 3,000 price
  assert.deepEqual(r.monthly, {
    hoursSaved: 28,
    timeValue: 14000,
    errorsAvoided: 3,
    errorValue: 6000,
    runningCost: 1200,
    price: 3000,
    net: 15800,
  });
  assert.equal(r.paybackMonths, 1.3, '20,000 one-off at 15,800 a month');
  // a year: benefit 240,000; cost 12 × 4,200 + 20,000 = 70,400; (240,000 − 70,400) / 70,400
  assert.equal(r.annualReturnPercent, 240.9);
  const src = Object.fromEntries(r.inputs.map((x) => [x.key, x.source]));
  assert.deepEqual(src, {
    hoursBefore: 'baseline',
    hoursNow: 'measured',
    hourlyCost: 'baseline',
    errorsBefore: 'baseline',
    errorsNow: 'measured',
    costPerError: 'assumed',
    runningCost: 'measured',
    price: 'assumed',
    setupCost: 'assumed',
  });
  assert.match(r.inputs.find((x) => x.key === 'hoursNow')!.basis, /Logged by the team over 1 month/);

  // an hourly cost given overrides the baseline's and is shown as assumed; no cost per error: the mistakes avoided are not money
  const o = returnOnPilot(report, facts, 'INR', { priceMonthly: 3000, hourlyCost: 100 });
  assert.equal(o.inputs.find((x) => x.key === 'hourlyCost')!.source, 'assumed');
  assert.deepEqual([o.monthly!.timeValue, o.monthly!.errorValue, o.monthly!.net], [2800, null, -1400]);
  assert.equal(o.paybackMonths, null, 'it costs more than it saves: no payback');
  assert.equal(o.annualReturnPercent, -33.3);
  assert.equal(returnOnPilot(report, facts, 'INR', { priceMonthly: 0 }).paybackMonths, 0, 'no one-off cost: pays back at once');
});

test('nothing is guessed: a missing measure, price or currency stops the return and says what is missing', () => {
  const none = reportOf({ ...EMPTY_PILOT });
  const r = returnOnPilot(none.report, none.facts, 'INR', {});
  assert.equal(r.monthly, null);
  assert.deepEqual(r.missing, [
    'the team’s baseline from before XO',
    'the hours the team logs on a month with XO',
    'the cost of an hour of the team’s time',
    'the running cost for a month',
    'XO’s price a month',
  ]);
  const noHours = reportOf({ ...full, entries: full.entries.filter((e) => e.kind !== 'time') });
  const nh = returnOnPilot(noHours.report, noHours.facts, 'INR', { priceMonthly: 10 });
  assert.deepEqual(nh.missing, ['the hours the team logs on a month with XO'], 'the report’s estimate from decisions is not used');
  const other = returnOnPilot(
    reportOf(full).report,
    { ...reportOf(full).facts, runningCost: { perMonth: 10, months: 1, currency: 'USD' } },
    'INR',
    {
      priceMonthly: 10,
    },
  );
  assert.deepEqual(other.missing, ['the running cost in INR (it was recorded in USD)']);

  assert.deepEqual(
    parseAssumptions((n) => ({ priceMonthly: '3000', hourlyCost: ' ', setupCost: '0' })[n] ?? null),
    { priceMonthly: 3000, setupCost: 0 },
  );
  assert.throws(() => parseAssumptions((n) => (n === 'costPerError' ? '-5' : null)), /"costPerError" is an amount/);
  assert.throws(() => parseAssumptions((n) => (n === 'priceMonthly' ? 'lots' : null)), /"priceMonthly" is an amount/);
});

test('the case study: results with both sides, blockers until consent and measures exist, a stable digest, the same in Markdown', () => {
  const { report, facts } = reportOf(full);
  const now = '2026-12-31T12:00:00.000Z';
  const draft = caseStudy({ report, facts, currency: 'INR', assumptions: { priceMonthly: 3000 }, consent: undefined, now });
  assert.equal(draft.publishable, false);
  assert.deepEqual(draft.blockers, ['the customer’s consent to publish is not recorded']);
  assert.equal(draft.customer, null);
  assert.deepEqual(
    draft.results.map((c) => c.measure),
    ['Hours a month-end takes', 'Errors caught', 'Errors made', 'Days to close a month'],
  );
  assert.deepEqual(draft.notMeasured, ['Unexplained balance', 'Days sales outstanding']);
  assert.deepEqual(draft.satisfaction, { mean: 4.5, answers: 2 });

  const consent = parseConsent(
    {
      named: true,
      displayName: 'Harbour Finance',
      givenBy: 'A. Rao, finance lead',
      givenOn: '2026-12-20',
      quote: 'Month-end is a morning now.',
    },
    rec,
    '2026-12-31',
  );
  const cs = caseStudy({ report, facts, currency: 'INR', assumptions: { priceMonthly: 3000 }, consent, now });
  assert.equal(cs.publishable, true, cs.blockers.join('; '));
  assert.deepEqual(cs.customer, { named: true, displayName: 'Harbour Finance' });
  assert.equal(cs.consent?.givenBy, 'A. Rao, finance lead');
  assert.match(cs.reportDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(cs.reportDigest, reportDigest(JSON.parse(JSON.stringify(report))), 'the digest is of the report’s content');
  assert.equal(canonicalJson({ b: 1, a: [2, { d: 3, c: undefined }] }), '{"a":[2,{"d":3}],"b":1}');

  const md = renderCaseStudy(cs);
  assert.match(md, /^# Harbour Finance: a pilot of XO, 2026-11-01 to 2026-11-30/);
  assert.match(md, /\| Hours a month-end takes \(hours a month\) \| 40 \| 12 \| -70% \|/);
  assert.match(md, /> “Month-end is a morning now\.” — A\. Rao, finance lead/);
  assert.match(md, /\| XO’s price \| 3,000 INR a month \| Assumed \|/);
  assert.match(md, /\*\*\+9,800 INR a month\*\*/, '14,000 − 1,200 − 3,000');
  assert.match(md, /3 fewer mistakes \(not counted as money\)/);
  assert.match(md, new RegExp(`Built from the pilot report ${cs.reportDigest}`));
  assert.doesNotMatch(md, /Draft, not for publishing/);
  assert.match(renderCaseStudy(draft), /> Draft, not for publishing: the customer’s consent to publish is not recorded\./);

  // a withdrawn consent stops publishing; a description stands in for a name; the estimate from decisions is never a result
  const withdrawn = { ...consent, withdrawnAt: now, withdrawnBy: 'u1' };
  assert.equal(
    caseStudy({ report, facts, currency: 'INR', assumptions: { priceMonthly: 3000 }, consent: withdrawn, now }).publishable,
    false,
  );
  const anon = parseConsent(
    { named: false, description: 'a twelve-person finance team', givenBy: 'B', givenOn: '2026-12-01' },
    rec,
    '2026-12-31',
  );
  assert.deepEqual(caseStudy({ report, facts, currency: 'INR', assumptions: {}, consent: anon, now }).customer, {
    named: false,
    description: 'a twelve-person finance team',
  });
  const noHours = reportOf({ ...full, entries: full.entries.filter((e) => e.kind !== 'time') });
  const nh = caseStudy({ report: noHours.report, facts: noHours.facts, currency: 'INR', assumptions: { priceMonthly: 1 }, consent, now });
  assert.ok(!nh.results.some((c) => c.measure === 'Hours a month-end takes'));
  assert.ok(nh.blockers.includes('the team has not logged its hours with XO'));

  assert.throws(() => parseConsent({ named: true, givenBy: 'x', givenOn: '2026-12-01' }, rec, '2026-12-31'), /"displayName" is text/);
  assert.throws(
    () => parseConsent({ named: false, displayName: 'x', givenBy: 'x', givenOn: '2026-12-01' }, rec, '2026-12-31'),
    /"description" is text/,
  );
  assert.throws(
    () => parseConsent({ named: true, displayName: 'x', givenBy: 'x', givenOn: '2027-01-05' }, rec, '2026-12-31'),
    /today or earlier/,
  );
  assert.throws(() => parseConsent({ named: 'yes' }, rec, '2026-12-31'), /"named" is true/);
  assert.equal(currentConsent({ ...EMPTY_PILOT, consents: [consent, withdrawn] }), undefined);
  assert.equal(currentConsent({ ...EMPTY_PILOT, consents: [withdrawn, consent] }), consent);
});

test('routes: the case study as JSON and Markdown, consent recorded and withdrawn by a manager, audited', async () => {
  await withTempDir('xo-case-study-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const created = await server.request('POST', `${base}/ledgers`, { name: 'Receivable', policy: { currency: 'INR' }, intake: {} });
      const lid = created.json<{ ledger: { ledgerId: string } }>().ledger.ledgerId;
      const p = `${base}/ledgers/${lid}/pilot`;
      const month = new Date().toISOString().slice(0, 7);
      assert.equal(
        (
          await server.request('PUT', `${p}/baseline`, {
            from: '2026-09-01',
            to: '2026-10-31',
            source: 'timesheets',
            monthEndHours: 36,
            daysToClose: 12,
            errorsCaught: 6,
            errorsMade: 3,
            hourlyCost: 500,
          })
        ).status,
        200,
      );
      for (const b of [
        { kind: 'time', period: month, hours: 12 },
        { kind: 'running_cost', period: month, amount: 1200 },
      ])
        assert.equal((await server.request('POST', `${p}/entries`, b)).status, 201);

      const draft = await server.request('GET', `${p}/case-study?priceMonthly=3000&costPerError=1000`);
      assert.equal(draft.status, 200, draft.bodyText);
      const d = draft.json<{ format: string; publishable: boolean; blockers: string[]; return: { monthly: { net: number } | null } }>();
      assert.equal(d.format, 'xo-case-study/1');
      assert.equal(d.publishable, false);
      assert.deepEqual(d.blockers, ['the customer’s consent to publish is not recorded']);
      assert.equal(d.return.monthly!.net, 36 * 500 - 12 * 500 + 3 * 1000 - 1200 - 3000);
      const needsPrice = (await server.request('GET', `${p}/case-study`)).json<{ return: { missing: string[] }; blockers: string[] }>();
      assert.deepEqual(needsPrice.return.missing, ['XO’s price a month']);
      assert.equal((await server.request('GET', `${p}/case-study?priceMonthly=-1`)).status, 400);
      assert.equal((await server.request('GET', `${p}/case-study?format=pdf`)).status, 400);
      assert.equal((await server.request('GET', `${base}/ledgers/led_nope/pilot/case-study`)).status, 404);

      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'viewer-1', role: 'viewer' })).status, 201);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('viewer-1')).apiKey);
      const consent = { named: true, displayName: 'Harbour Finance', givenBy: 'A. Rao', givenOn: '2026-12-20', quote: 'Quicker.' };
      assert.equal((await server.request('PUT', `${p}/case-study/consent`, consent, viewer)).status, 403, 'a viewer cannot record consent');
      assert.equal((await server.request('PUT', `${p}/case-study/consent`, { ...consent, displayName: undefined })).status, 400);
      const recorded = await server.request('PUT', `${p}/case-study/consent`, consent);
      assert.equal(recorded.status, 200, recorded.bodyText);
      assert.equal(recorded.json<{ consent: { displayName: string } }>().consent.displayName, 'Harbour Finance');
      assert.equal((await server.request('GET', p, undefined, viewer)).json<{ consent: { givenBy: string } }>().consent.givenBy, 'A. Rao');

      const ready = (await server.request('GET', `${p}/case-study?priceMonthly=3000`, undefined, viewer)).json<{
        publishable: boolean;
        customer: { displayName: string };
      }>();
      assert.deepEqual([ready.publishable, ready.customer.displayName], [true, 'Harbour Finance'], 'everyone who reads the pilot sees it');

      const md = await server.request('GET', `${p}/case-study?priceMonthly=3000&format=markdown`);
      assert.equal(md.status, 200);
      assert.match(md.headers['content-type'] ?? '', /^text\/markdown/);
      assert.match(md.headers['content-disposition'] ?? '', /^attachment; filename="case-study-[A-Za-z0-9._-]+\.md"$/);
      assert.match(md.bodyText, /^# Harbour Finance: a pilot of XO/);
      assert.match(md.bodyText, /> “Quicker\.” — A\. Rao/);

      assert.equal((await server.request('DELETE', `${p}/case-study/consent`, undefined, viewer)).status, 403);
      assert.equal((await server.request('DELETE', `${p}/case-study/consent`)).status, 200);
      assert.equal((await server.request('DELETE', `${p}/case-study/consent`)).status, 404, 'nothing in force to withdraw');
      assert.equal((await server.request('GET', p)).json<{ consent: unknown }>().consent, null);
      assert.equal((await server.request('GET', `${p}/case-study?priceMonthly=3000`)).json<{ publishable: boolean }>().publishable, false);

      const audit = (await server.request('GET', `${base}/audit/events`)).json<{
        events: { event: string; detail?: Record<string, unknown> }[];
      }>().events;
      const events = audit.map((e) => e.event);
      assert.ok(events.includes('ledger.case_study_consent_recorded'), events.join(', '));
      assert.ok(events.includes('ledger.case_study_consent_withdrawn'));
      const r = audit.find((e) => e.event === 'ledger.case_study_consent_recorded')!;
      assert.deepEqual(r.detail, { named: true, givenOn: '2026-12-20', version: 1 });
    } finally {
      await server.stop();
    }
  });
});
