/**
 * M8 — a case study and a return calculation, built from a pilot's measured numbers.
 *
 * The case study is the pilot report (E4) turned into something the customer can agree to publish: the measures that have both a
 * baseline from before XO and a number measured in the pilot, what the team said in the survey, which exit the pilot's rules point
 * to, and the return on what XO costs. Every number says where it comes from:
 *
 *   measured   recorded in the pilot (hours the team logged, the running cost, errors XO's record shows)
 *   baseline   the team's own numbers from before XO (the pilot baseline)
 *   assumed    given by whoever works out the return (what an error costs, XO's price, a one-off cost), and named as such
 *
 * Nothing is estimated in place of a measure: hours a month-end takes count only when the team logged them, and a return that lacks
 * a measured input says what is missing instead of guessing it. Publishing needs the customer's recorded consent, named or not.
 *
 * Generic: nothing here names a business.
 */
import { createHash } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import type { PilotFacts } from './scorecard.js';
import type { CaseStudyConsent } from './pilot.js';
import type { Comparison, Exit, PilotReport } from './pilot-report.js';

const round1 = (n: number) => Math.round(n * 10) / 10;
const money = (n: number) => Math.round(n * 100) / 100;

/** What whoever works out the return supplies; each is shown as assumed. */
export interface ReturnAssumptions {
  /** What one hour of the team's time costs; overrides the baseline's. */
  readonly hourlyCost?: number;
  /** What one mistake the team made used to cost (time to put right, a write-off, a penalty). Not counted when absent. */
  readonly costPerError?: number;
  /** XO's price a month. Required: a return without the price would overstate it. 0 is a valid price. */
  readonly priceMonthly?: number;
  /** A one-off cost of starting (set-up, training); used for the payback. 0 when absent. */
  readonly setupCost?: number;
}

export type InputSource = 'measured' | 'baseline' | 'assumed';

export interface ReturnInput {
  readonly key:
    'hoursBefore' | 'hoursNow' | 'hourlyCost' | 'errorsBefore' | 'errorsNow' | 'costPerError' | 'runningCost' | 'price' | 'setupCost';
  readonly label: string;
  readonly value: number;
  readonly unit: string;
  readonly source: InputSource;
  readonly basis: string;
}

export interface ReturnEstimate {
  readonly currency: string;
  readonly inputs: readonly ReturnInput[];
  /** What the return still needs; while anything is missing, `monthly` is null. */
  readonly missing: readonly string[];
  readonly monthly: {
    readonly hoursSaved: number;
    readonly timeValue: number;
    readonly errorsAvoided: number;
    /** Null when no cost per error was given: the errors avoided are shown but not counted as money. */
    readonly errorValue: number | null;
    readonly runningCost: number;
    readonly price: number;
    /** Time saved and errors avoided, less the running cost and the price. Negative when XO costs more than it saves. */
    readonly net: number;
  } | null;
  /** Months for the net to repay the one-off cost: 0 with no one-off cost; null when the net is not positive. */
  readonly paybackMonths: number | null;
  /** Over a year: (benefit − cost) / cost, in percent, the one-off cost included. Null when nothing is spent. */
  readonly annualReturnPercent: number | null;
}

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};

/** Assumptions from a query string (`hourlyCost`, `costPerError`, `priceMonthly`, `setupCost`), or a 400 that says which is wrong. */
export function parseAssumptions(get: (name: string) => string | null): ReturnAssumptions {
  const out: Record<string, number> = {};
  for (const name of ['hourlyCost', 'costPerError', 'priceMonthly', 'setupCost'] as const) {
    const raw = get(name);
    if (raw === null || raw.trim() === '') continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0 || v > 1e9) bad(`"${name}" is an amount, 0 or more`);
    out[name] = v;
  }
  return out;
}

const measureOf = (r: PilotReport, measure: string): Comparison | undefined => r.comparison.find((c) => c.measure === measure);

/** The return on a pilot, from its report, what people recorded, and the assumptions given. */
export function returnOnPilot(
  report: PilotReport,
  facts: Pick<PilotFacts, 'loggedMonthHours' | 'runningCost'>,
  currency: string,
  a: ReturnAssumptions,
): ReturnEstimate {
  const b = report.baseline;
  const inputs: ReturnInput[] = [];
  const missing: string[] = [];

  if (b === null) missing.push('the team’s baseline from before XO');
  else
    inputs.push({
      key: 'hoursBefore',
      label: 'Hours a month-end took before XO',
      value: b.monthEndHours,
      unit: 'hours a month',
      source: 'baseline',
      basis: b.source,
    });
  const logged = facts.loggedMonthHours;
  if (logged === undefined) missing.push('the hours the team logs on a month with XO');
  else
    inputs.push({
      key: 'hoursNow',
      label: 'Hours a month-end takes with XO',
      value: logged.hoursPerMonth,
      unit: 'hours a month',
      source: 'measured',
      basis: `Logged by the team over ${logged.months} ${logged.months === 1 ? 'month' : 'months'}.`,
    });
  const hourly = a.hourlyCost ?? b?.hourlyCost;
  if (hourly === undefined) missing.push('the cost of an hour of the team’s time');
  else
    inputs.push({
      key: 'hourlyCost',
      label: 'Cost of an hour of the team’s time',
      value: hourly,
      unit: currency,
      source: a.hourlyCost !== undefined ? 'assumed' : 'baseline',
      basis: a.hourlyCost !== undefined ? 'Given when the return was worked out.' : 'From the team’s baseline.',
    });

  const made = measureOf(report, 'Errors made');
  if (b !== null)
    inputs.push({
      key: 'errorsBefore',
      label: 'Mistakes the team made in a month before XO',
      value: b.errorsMade,
      unit: 'a month',
      source: 'baseline',
      basis: b.source,
    });
  if (made?.measured !== undefined)
    inputs.push({
      key: 'errorsNow',
      label: 'Mistakes made in a month with XO',
      value: made.measured,
      unit: 'a month',
      source: 'measured',
      basis: made.basis,
    });
  if (a.costPerError !== undefined)
    inputs.push({
      key: 'costPerError',
      label: 'What one mistake cost',
      value: a.costPerError,
      unit: currency,
      source: 'assumed',
      basis: 'Given when the return was worked out.',
    });

  const running = facts.runningCost;
  if (running === undefined) missing.push('the running cost for a month');
  else if (running.currency !== currency) missing.push(`the running cost in ${currency} (it was recorded in ${running.currency})`);
  else
    inputs.push({
      key: 'runningCost',
      label: 'Running cost of XO',
      value: running.perMonth,
      unit: `${currency} a month`,
      source: 'measured',
      basis: `Recorded for ${running.months} ${running.months === 1 ? 'month' : 'months'}.`,
    });
  if (a.priceMonthly === undefined) missing.push('XO’s price a month');
  else
    inputs.push({
      key: 'price',
      label: 'XO’s price',
      value: a.priceMonthly,
      unit: `${currency} a month`,
      source: 'assumed',
      basis: 'Given when the return was worked out.',
    });
  const setup = a.setupCost ?? 0;
  if (a.setupCost !== undefined)
    inputs.push({
      key: 'setupCost',
      label: 'One-off cost of starting',
      value: a.setupCost,
      unit: currency,
      source: 'assumed',
      basis: 'Given when the return was worked out.',
    });

  if (
    missing.length > 0 ||
    b === null ||
    logged === undefined ||
    hourly === undefined ||
    running === undefined ||
    a.priceMonthly === undefined
  )
    return { currency, inputs, missing, monthly: null, paybackMonths: null, annualReturnPercent: null };

  const hoursSaved = round1(b.monthEndHours - logged.hoursPerMonth);
  const timeValue = money(hoursSaved * hourly);
  const errorsAvoided = made?.measured !== undefined ? round1(b.errorsMade - made.measured) : 0;
  const errorValue = a.costPerError !== undefined ? money(errorsAvoided * a.costPerError) : null;
  const net = money(timeValue + (errorValue ?? 0) - running.perMonth - a.priceMonthly);
  const yearlyCost = 12 * (running.perMonth + a.priceMonthly) + setup;
  return {
    currency,
    inputs,
    missing,
    monthly: { hoursSaved, timeValue, errorsAvoided, errorValue, runningCost: running.perMonth, price: a.priceMonthly, net },
    paybackMonths: net <= 0 ? null : setup === 0 ? 0 : round1(setup / net),
    annualReturnPercent: yearlyCost > 0 ? round1(((12 * net - setup) / yearlyCost) * 100) : null,
  };
}

/** Who the case study names: the customer, by the name they agreed to, or a description they agreed to. */
export type CaseStudyCustomer =
  { readonly named: true; readonly displayName: string } | { readonly named: false; readonly description: string };

export interface CaseStudy {
  readonly format: 'xo-case-study/1';
  readonly generatedAt: string;
  readonly period: { readonly from: string; readonly to: string };
  readonly currency: string;
  /** Null until the customer's consent is recorded. */
  readonly customer: CaseStudyCustomer | null;
  readonly consent: { readonly givenBy: string; readonly givenOn: string; readonly recordedBy: string; readonly recordedAt: string } | null;
  readonly quote?: string;
  readonly baseline: { readonly from: string; readonly to: string; readonly source: string } | null;
  /** The measures with both a baseline and a measured number. */
  readonly results: readonly Comparison[];
  /** The measures a side is missing for, by name: shown as not measured, never guessed. */
  readonly notMeasured: readonly string[];
  readonly satisfaction: { readonly mean: number; readonly answers: number } | null;
  readonly gates: {
    readonly mustMet: number;
    readonly mustFailed: number;
    readonly mustNotMeasured: number;
    readonly shouldMissed: number;
  };
  readonly exit: { readonly decision: Exit; readonly why: string };
  readonly return: ReturnEstimate;
  /** Whether the case study may be published as it stands, and what stops it when not. */
  readonly publishable: boolean;
  readonly blockers: readonly string[];
  /** `sha256:` of the pilot report it was built from, in canonical JSON: anyone with the workspace can check the numbers. */
  readonly reportDigest: string;
}

/** JSON with keys sorted at every level, so the same report always has the same digest. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v !== null && typeof v === 'object')
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

export const reportDigest = (report: PilotReport): string => `sha256:${createHash('sha256').update(canonicalJson(report)).digest('hex')}`;

/** The minimum a published case study rests on: two measures against the baseline, one of them the team's logged hours. */
export const MIN_RESULTS = 2;

export function caseStudy(i: {
  readonly report: PilotReport;
  readonly facts: Pick<PilotFacts, 'loggedMonthHours' | 'runningCost' | 'satisfaction'>;
  readonly currency: string;
  readonly assumptions: ReturnAssumptions;
  readonly consent: CaseStudyConsent | undefined;
  readonly now: string;
}): CaseStudy {
  const r = i.report;
  const ret = returnOnPilot(r, i.facts, i.currency, i.assumptions);
  // hours count only when logged: the report falls back to an estimate from decisions, which a case study does not publish
  const results = r.comparison.filter(
    (c) =>
      c.baseline !== undefined &&
      c.measured !== undefined &&
      (c.measure !== 'Hours a month-end takes' || i.facts.loggedMonthHours !== undefined),
  );
  const notMeasured = r.comparison.filter((c) => !results.includes(c)).map((c) => c.measure);
  const consent = i.consent !== undefined && i.consent.withdrawnAt === undefined ? i.consent : undefined;
  const blockers = [
    ...(consent === undefined ? ['the customer’s consent to publish is not recorded'] : []),
    ...(r.baseline === null ? ['there is no baseline from before XO'] : []),
    ...(i.facts.loggedMonthHours === undefined ? ['the team has not logged its hours with XO'] : []),
    ...(results.length < MIN_RESULTS ? [`fewer than ${MIN_RESULTS} measures have both a baseline and a measured number`] : []),
    ...(ret.monthly === null ? [`the return needs ${ret.missing.join(', ')}`] : []),
  ];
  return {
    format: 'xo-case-study/1',
    generatedAt: i.now,
    period: { from: r.from, to: r.to },
    currency: i.currency,
    customer:
      consent === undefined
        ? null
        : consent.named
          ? { named: true, displayName: consent.displayName ?? '' }
          : { named: false, description: consent.description ?? '' },
    consent:
      consent === undefined ? null : { givenBy: consent.givenBy, givenOn: consent.givenOn, recordedBy: consent.by, recordedAt: consent.at },
    ...(consent?.quote !== undefined ? { quote: consent.quote } : {}),
    baseline: r.baseline === null ? null : { from: r.baseline.from, to: r.baseline.to, source: r.baseline.source },
    results,
    notMeasured,
    satisfaction: i.facts.satisfaction ?? null,
    gates: r.summary,
    exit: { decision: r.exit.decision, why: r.exit.why },
    return: ret,
    publishable: blockers.length === 0,
    blockers,
    reportDigest: reportDigest(r),
  };
}

const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 }));
const signed = (n: number) => `${n > 0 ? '+' : ''}${fmt(n)}`;
const SOURCE: Readonly<Record<InputSource, string>> = { measured: 'Measured', baseline: 'Baseline', assumed: 'Assumed' };
const EXIT_WORDS: Readonly<Record<Exit, string>> = {
  convert: 'Convert: every must-pass and should-pass gate is met',
  extend: 'Extend: every must-pass gate is met and one or two should-pass gates missed',
  stop: 'Stop',
  not_decided: 'Not decided yet',
};
const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** The case study as Markdown, to read, send, or put on the site. */
export function renderCaseStudy(cs: CaseStudy): string {
  const who =
    cs.customer === null ? 'A team (not yet agreed to be named)' : cs.customer.named ? cs.customer.displayName : cs.customer.description;
  const out: string[] = [];
  out.push(`# ${who}: a pilot of XO, ${cs.period.from} to ${cs.period.to}`, '');
  if (!cs.publishable) out.push(`> Draft, not for publishing: ${cs.blockers.join('; ')}.`, '');
  if (cs.baseline !== null)
    out.push(
      `Measured against the team’s own numbers from before XO (${cs.baseline.from} to ${cs.baseline.to}; ${cs.baseline.source}).`,
      '',
    );
  if (cs.quote !== undefined) out.push(`> “${cs.quote}”${cs.consent !== null ? ` — ${cs.consent.givenBy}` : ''}`, '');
  out.push('## Results', '');
  if (cs.results.length === 0) out.push('No measure has both a baseline and a measured number yet.', '');
  else {
    out.push('| Measure | Before XO | With XO | Change | How it was measured |', '|---|---|---|---|---|');
    for (const c of cs.results)
      out.push(
        `| ${cell(c.measure)} (${cell(c.unit)}) | ${fmt(c.baseline!)} | ${fmt(c.measured!)} | ${c.change !== undefined ? `${signed(c.change)}%` : '—'} | ${cell(c.basis)} |`,
      );
    out.push('');
  }
  if (cs.notMeasured.length > 0) out.push(`Not measured in this pilot: ${cs.notMeasured.map((m) => m.toLowerCase()).join(', ')}.`, '');
  if (cs.satisfaction !== null)
    out.push(
      `The team rated XO ${fmt(cs.satisfaction.mean)} out of 5 (${cs.satisfaction.answers} ${cs.satisfaction.answers === 1 ? 'answer' : 'answers'}).`,
      '',
    );
  out.push(`Pilot decision: ${EXIT_WORDS[cs.exit.decision]}. ${cs.exit.why}`, '');

  const ret = cs.return;
  out.push('## Return', '');
  out.push('| Input | Value | Source | Basis |', '|---|---|---|---|');
  for (const x of ret.inputs) out.push(`| ${cell(x.label)} | ${fmt(x.value)} ${cell(x.unit)} | ${SOURCE[x.source]} | ${cell(x.basis)} |`);
  out.push('');
  if (ret.monthly === null) out.push(`Not worked out: it needs ${ret.missing.join(', ')}.`, '');
  else {
    const m = ret.monthly;
    out.push(
      `A month: ${fmt(m.hoursSaved)} hours saved, worth ${fmt(m.timeValue)} ${ret.currency}` +
        (m.errorValue !== null
          ? `; ${fmt(m.errorsAvoided)} fewer mistakes, worth ${fmt(m.errorValue)} ${ret.currency}`
          : `; ${fmt(m.errorsAvoided)} fewer mistakes (not counted as money)`) +
        `; less ${fmt(m.runningCost)} running cost and ${fmt(m.price)} price: **${signed(m.net)} ${ret.currency} a month**.`,
      '',
    );
    out.push(
      ret.paybackMonths === null
        ? 'It does not pay back: XO costs more a month than it saves.'
        : ret.paybackMonths === 0
          ? 'With no one-off cost, it pays back from the first month.'
          : `It pays back the one-off cost in ${fmt(ret.paybackMonths)} months.`,
    );
    if (ret.annualReturnPercent !== null) out.push(`Over a year the return is ${signed(ret.annualReturnPercent)}% of what XO costs.`);
    out.push('');
  }
  out.push(
    '---',
    '',
    `Built from the pilot report ${cs.reportDigest} on ${cs.generatedAt.slice(0, 10)}. Assumed inputs are named as such; nothing in this case study is estimated in place of a measure.`,
    '',
  );
  return out.join('\n');
}
