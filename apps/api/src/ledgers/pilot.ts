/**
 * E4 — what a pilot is measured against, and the facts only people can record. A ledger's pilot record keeps:
 *
 *   baseline       what the team measured by hand before XO: hours a month-end took, days to close a month, errors the team caught
 *                  and errors it made in a month, the unexplained balance, days sales outstanding, and what an hour of the team's
 *                  time costs. Versioned: every change is kept with who made it, and the latest applies.
 *   time           hours the team logged on a month's reconciliation during the pilot (a person's own record, not an estimate)
 *   month_closed   the day a month was closed
 *   running_cost   what running XO cost for a month
 *   evaluation     a labelled-month result: fields read right of fields checked (and misses reported), or false matches
 *   core_check     the release check that the engine carries nothing made for this customer (commit, passed or not)
 *   satisfaction   one answer per person, 1 to 5; the latest from each person counts
 *   report         a recorded pilot report (which gates were met), so "a must-pass gate fails twice" can be counted
 *   consent        M8: the customer's consent to publish a case study, named or described; versioned, and withdrawable
 *
 * Generic: nothing here names a business. Every entry carries who recorded it and when, and the record is written atomically.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import { writeJsonAtomic } from '../auth/session/fs-util.js';

export interface PilotBaseline {
  /** The period the numbers come from (`YYYY-MM-DD`). */
  readonly from: string;
  readonly to: string;
  /** How they were measured: "timesheets for October and November", "shadow weeks 1 and 2". */
  readonly source: string;
  /** Hours the team spent on one month's reconciliation. */
  readonly monthEndHours: number;
  /** Calendar days from a month's end to the day it was closed. */
  readonly daysToClose: number;
  /** Differences the team found in a month (short or over payments, rate differences, receipts nobody could place). */
  readonly errorsCaught: number;
  /** Mistakes the team made in a month and found later (a wrong email, a receipt put against the wrong item). */
  readonly errorsMade: number;
  /** Money received and not explained at a month's end. */
  readonly unexplainedBalance?: number;
  /** Days sales outstanding of what this ledger's counterparties owe. */
  readonly dsoDays?: number;
  /** What one hour of the team's time costs, in the ledger's currency. */
  readonly hourlyCost?: number;
}

export interface Recorded {
  readonly by: string;
  readonly at: string;
}

export type PilotEntry =
  | (Recorded & { readonly kind: 'time'; readonly period: string; readonly hours: number; readonly note?: string })
  | (Recorded & { readonly kind: 'month_closed'; readonly period: string; readonly closedOn: string })
  | (Recorded & { readonly kind: 'running_cost'; readonly period: string; readonly amount: number; readonly note?: string })
  | (Recorded & {
      readonly kind: 'evaluation';
      readonly measure: 'field_accuracy';
      readonly period: string;
      readonly checked: number;
      readonly right: number;
      readonly missesReported: number;
    })
  | (Recorded & {
      readonly kind: 'evaluation';
      readonly measure: 'false_matches';
      readonly period: string;
      readonly falseMatches: number;
      readonly matches: number;
    })
  | (Recorded & { readonly kind: 'core_check'; readonly commit: string; readonly passed: boolean; readonly note?: string })
  | (Recorded & {
      readonly kind: 'report';
      readonly from: string;
      readonly to: string;
      readonly gates: readonly { readonly n: number; readonly gate: 'must' | 'should'; readonly met: boolean | null }[];
    });

export interface SatisfactionAnswer extends Recorded {
  readonly score: number;
  readonly comment?: string;
}

/** M8: the customer's consent to publish a case study about the pilot. The latest applies; a withdrawn one stops publishing. */
export interface CaseStudyConsent extends Recorded {
  /** Named: the case study uses `displayName`; otherwise it uses `description` ("a twelve-person finance team"). */
  readonly named: boolean;
  readonly displayName?: string;
  readonly description?: string;
  /** Who at the customer agreed, and on what day (`YYYY-MM-DD`). */
  readonly givenBy: string;
  readonly givenOn: string;
  /** A sentence the customer agreed to be quoted saying. */
  readonly quote?: string;
  readonly withdrawnAt?: string;
  readonly withdrawnBy?: string;
}

export interface PilotRecord {
  readonly baselines: readonly (PilotBaseline & Recorded)[];
  readonly entries: readonly PilotEntry[];
  /** Keyed by the identity that answered: one answer per person. */
  readonly satisfaction: Readonly<Record<string, SatisfactionAnswer>>;
  /** M8: every consent recorded, oldest first. */
  readonly consents?: readonly CaseStudyConsent[];
}

export const EMPTY_PILOT: PilotRecord = { baselines: [], entries: [], satisfaction: {} };
const MAX_CONSENTS = 100;
const MAX_ENTRIES = 5000;
const MAX_TEXT = 500;

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const validDate = (s: string) =>
  DATE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

function date(v: unknown, name: string): string {
  if (typeof v !== 'string' || !validDate(v)) return bad(`"${name}" is a date (YYYY-MM-DD)`);
  return v;
}
function month(v: unknown, name: string): string {
  if (typeof v !== 'string' || !MONTH.test(v)) return bad(`"${name}" is a month (YYYY-MM)`);
  return v;
}
function amount(v: unknown, name: string, max = 1e12): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return bad(`"${name}" is a number, 0 or more`);
  return v;
}
function whole(v: unknown, name: string): number {
  const n = amount(v, name);
  if (!Number.isInteger(n)) bad(`"${name}" is a whole number`);
  return n;
}
function text(v: unknown, name: string, required = false): string | undefined {
  if (v === undefined && !required) return undefined;
  if (typeof v !== 'string' || v.trim() === '') return bad(`"${name}" is text`);
  if (v.length > MAX_TEXT) bad(`"${name}" is at most ${MAX_TEXT} characters`);
  return v.trim();
}
const opt = <K extends string, V>(k: K, v: V | undefined): Partial<Record<K, V>> => (v === undefined ? {} : ({ [k]: v } as Record<K, V>));

/** A baseline from a request body, or a 400 that says what is wrong. */
export function parseBaseline(body: unknown): PilotBaseline {
  if (!isObj(body)) return bad('the body is the baseline: { from, to, source, monthEndHours, daysToClose, errorsCaught, errorsMade, … }');
  const from = date(body['from'], 'from');
  const to = date(body['to'], 'to');
  if (from > to) bad('"from" is on or before "to"');
  return {
    from,
    to,
    source: text(body['source'], 'source', true)!,
    monthEndHours: amount(body['monthEndHours'], 'monthEndHours', 10_000),
    daysToClose: amount(body['daysToClose'], 'daysToClose', 366),
    errorsCaught: amount(body['errorsCaught'], 'errorsCaught', 1e6),
    errorsMade: amount(body['errorsMade'], 'errorsMade', 1e6),
    ...opt(
      'unexplainedBalance',
      body['unexplainedBalance'] === undefined ? undefined : amount(body['unexplainedBalance'], 'unexplainedBalance'),
    ),
    ...opt('dsoDays', body['dsoDays'] === undefined ? undefined : amount(body['dsoDays'], 'dsoDays', 3660)),
    ...opt('hourlyCost', body['hourlyCost'] === undefined ? undefined : amount(body['hourlyCost'], 'hourlyCost', 1e7)),
  };
}

/** An entry a person records (any kind but `report`, which XO records itself), or a 400. */
export function parseEntry(body: unknown, rec: Recorded, today: string): PilotEntry {
  if (!isObj(body)) return bad('the body is { kind, … }');
  const notFuture = (d: string, name: string) => (d > today ? bad(`"${name}" is not in the future`) : d);
  switch (body['kind']) {
    case 'time':
      return {
        kind: 'time',
        period: month(body['period'], 'period'),
        hours: amount(body['hours'], 'hours', 2000),
        ...opt('note', text(body['note'], 'note')),
        ...rec,
      };
    case 'month_closed': {
      const period = month(body['period'], 'period');
      const closedOn = notFuture(date(body['closedOn'], 'closedOn'), 'closedOn');
      if (closedOn < `${period}-01`) bad('"closedOn" is after the month began');
      return { kind: 'month_closed', period, closedOn, ...rec };
    }
    case 'running_cost':
      return {
        kind: 'running_cost',
        period: month(body['period'], 'period'),
        amount: amount(body['amount'], 'amount'),
        ...opt('note', text(body['note'], 'note')),
        ...rec,
      };
    case 'evaluation': {
      const period = month(body['period'], 'period');
      if (body['measure'] === 'field_accuracy') {
        const checked = whole(body['checked'], 'checked');
        const right = whole(body['right'], 'right');
        const missesReported = whole(body['missesReported'], 'missesReported');
        if (checked === 0) bad('"checked" is at least 1');
        if (right > checked) bad('"right" is at most "checked"');
        if (missesReported > checked - right) bad('"missesReported" is at most the misses (checked − right)');
        return { kind: 'evaluation', measure: 'field_accuracy', period, checked, right, missesReported, ...rec };
      }
      if (body['measure'] === 'false_matches') {
        const matches = whole(body['matches'], 'matches');
        const falseMatches = whole(body['falseMatches'], 'falseMatches');
        if (falseMatches > matches) bad('"falseMatches" is at most "matches"');
        return { kind: 'evaluation', measure: 'false_matches', period, matches, falseMatches, ...rec };
      }
      return bad('"measure" is field_accuracy or false_matches');
    }
    case 'core_check': {
      const commit = text(body['commit'], 'commit', true)!;
      if (!/^[0-9a-f]{7,64}$/i.test(commit)) bad('"commit" is a commit hash');
      if (typeof body['passed'] !== 'boolean') bad('"passed" is true or false');
      return { kind: 'core_check', commit, passed: body['passed'] as boolean, ...opt('note', text(body['note'], 'note')), ...rec };
    }
    default:
      return bad('"kind" is time, month_closed, running_cost, evaluation or core_check');
  }
}

/** M8: a consent from a request body, or a 400 that says what is wrong. */
export function parseConsent(body: unknown, rec: Recorded, today: string): CaseStudyConsent {
  if (!isObj(body)) return bad('the body is { named, displayName? | description?, givenBy, givenOn, quote? }');
  const named = body['named'];
  if (typeof named !== 'boolean') bad('"named" is true (use the customer\'s name) or false (use a description)');
  const displayName = text(body['displayName'], 'displayName', named === true);
  const description = text(body['description'], 'description', named === false);
  if (displayName !== undefined && displayName.length > 120) bad('"displayName" is at most 120 characters');
  const givenOn = date(body['givenOn'], 'givenOn');
  if (givenOn > today) bad('"givenOn" is today or earlier');
  return {
    named: named as boolean,
    ...(named === true ? opt('displayName', displayName) : opt('description', description)),
    givenBy: text(body['givenBy'], 'givenBy', true)!,
    givenOn,
    ...opt('quote', text(body['quote'], 'quote')),
    ...rec,
  };
}

/** The consent in force: the latest, unless it was withdrawn. */
export const currentConsent = (r: PilotRecord): CaseStudyConsent | undefined => {
  const c = r.consents?.at(-1);
  return c === undefined || c.withdrawnAt !== undefined ? undefined : c;
};

export function parseSatisfaction(body: unknown, rec: Recorded): SatisfactionAnswer {
  if (!isObj(body)) return bad('the body is { score, comment? }');
  const score = body['score'];
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) bad('"score" is a whole number from 1 to 5');
  return { score: score as number, ...opt('comment', text(body['comment'], 'comment')), ...rec };
}

/** The pilot record kept beside a ledger, one file per ledger, changed one write at a time. */
export class PilotStore {
  private static readonly queues = new Map<string, Promise<unknown>>();
  constructor(private readonly ledgerDir: string) {}

  async get(): Promise<PilotRecord> {
    try {
      const raw = JSON.parse(await readFile(join(this.ledgerDir, 'pilot.json'), 'utf8')) as Partial<PilotRecord>;
      return {
        baselines: Array.isArray(raw.baselines) ? raw.baselines : [],
        entries: Array.isArray(raw.entries) ? raw.entries : [],
        satisfaction: isObj(raw.satisfaction) ? (raw.satisfaction as PilotRecord['satisfaction']) : {},
        ...(Array.isArray(raw.consents) ? { consents: raw.consents } : {}),
      };
    } catch {
      return EMPTY_PILOT;
    }
  }

  /** Applies `change` to the current record and writes the result; concurrent changes to one ledger run one after another. */
  change(change: (r: PilotRecord) => PilotRecord): Promise<PilotRecord> {
    const key = this.ledgerDir;
    const run = (PilotStore.queues.get(key) ?? Promise.resolve()).then(async () => {
      const next = change(await this.get());
      if (next.entries.length > MAX_ENTRIES) bad(`a pilot keeps at most ${MAX_ENTRIES} entries`);
      if ((next.consents?.length ?? 0) > MAX_CONSENTS) bad(`a pilot keeps at most ${MAX_CONSENTS} consents`);
      await writeJsonAtomic(this.ledgerDir, 'pilot.json', next);
      return next;
    });
    PilotStore.queues.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }
}

/** The baseline in force: the latest recorded. */
export const currentBaseline = (r: PilotRecord): (PilotBaseline & Recorded) | undefined => r.baselines.at(-1);
