/**
 * ADR 0102 — goals XO keeps until they are reached. A run ends when its steps are done; a goal ends when the number it is about gets
 * there. XO takes that number itself, every day, from the business's own records, starting with the day the goal was set, so what was
 * achieved can be shown and not only claimed. Where it falls short, XO says who or what is holding it back and what to do next.
 *
 *   kept-goals/<goalId>.json   the goal, how it is measured, one reading a day, and what became of it
 *
 * What can be measured: money open, overdue or in dispute in a ledger, and the share of it settled (all of it or one party's); what a
 * workflow's latest run reached or left over; how much the other companies agree with (ADR 0101); how much of the judging still needs
 * a model (ADR 0100); or a number a person reads off somewhere XO cannot see, which is always shown as theirs.
 */
import { randomBytes } from 'node:crypto';
import {
  courseInWords,
  courseOf,
  dayInWords,
  resultOf,
  type Course,
  type Direction,
  type GoalTerms,
  type Reading,
  type Result,
  type Unit,
} from '@xo/kept-goals';
import type { Want } from '@xo/ways';
import { partyKey } from '@xo/agreements';
import { standingOf } from '@xo/both-sides';
import { settle } from '@xo/decision-ledger';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { caseViews, type ExpectedView } from '@xo/ledger';
import { heldByLedger } from '../agreements/service.js';
import { board, dueNow } from '../duties/service.js';
import { wordsNow } from '../own-word/service.js';
import { goneQuiet, rhythms } from '../quiet/service.js';
import { everyInWords } from '@xo/rhythm';
import { listAsked, isOpen, type Asked } from '../both-sides/service.js';
import { goalOutcome, type GoalOutcome } from '../goals/outcome.js';
import { recentRuns } from '../goals/runs.js';
import { decisionLedger } from '../learning/decisions.js';
import { JUDGMENT } from '../judgments/store.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { bookOf } from '../ledgers/promises.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export type Measure =
  | {
      readonly kind: 'ledger';
      readonly ledgerId: string;
      readonly what: 'open' | 'overdue' | 'disputed' | 'settled_share';
      readonly party?: string;
    }
  | { readonly kind: 'workflow'; readonly workflowId: string; readonly what: 'reached_share' | 'left_over' }
  | { readonly kind: 'agreed_share'; readonly ledgerId?: string }
  | { readonly kind: 'model_share' }
  /** ADR 0109: money short of the rates agreed, in one ledger, that has not come in. */
  | { readonly kind: 'agreed_short'; readonly ledgerId: string }
  /** ADR 0112: due dates kept on time over a year, or how many are late now. */
  | { readonly kind: 'duties'; readonly what: 'on_time_share' | 'late' }
  /** ADR 0119: how much of what was said to other companies was done by the day first given. */
  | { readonly kind: 'own_word' }
  /** ADR 0120: companies whose work stopped and nobody has said why. */
  | { readonly kind: 'quiet' }
  /** ADR 0133: how many rows of a list are like this. */
  | { readonly kind: 'rows'; readonly want: Want }
  | { readonly kind: 'person'; readonly unit: Unit };

export interface KeptGoal {
  readonly schema: 'xo.kept-goal.v1';
  readonly goalId: string;
  /** The goal in the words of whoever set it. */
  readonly title: string;
  readonly measure: Measure;
  /** What is measured, in words, as it was when the goal was set. */
  readonly measuredFrom: string;
  readonly unit: Unit;
  readonly terms: GoalTerms;
  readonly setAt: string;
  readonly setBy: string;
  /** ADR 0110: who keeps it now, when somebody took it over. */
  readonly keptBy?: string;
  readonly readings: readonly Reading[];
  readonly status: 'open' | 'closed';
  readonly closed?: { readonly at: string; readonly by: string; readonly reached: boolean; readonly note?: string };
  /** What was changed after it was set: a target moved later is seen as moved. */
  readonly changes?: readonly { readonly at: string; readonly by: string; readonly was: GoalTerms }[];
}

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const GOAL_ID = /^kg_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!GOAL_ID.test(id)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'not a goal id');
  return `kept-goals/${id}.json`;
};
const DAY = 86_400_000;
const r2 = (n: number) => Math.round(n * 100) / 100;
const share = (part: number, of: number) => (of === 0 ? 0 : Math.round((part / of) * 1000) / 10);
const settledStatuses = new Set(['reversed', 'written_off']);
const isOpenLine = (x: ExpectedView) => !settledStatuses.has(x.status) && x.outstanding > 0;
const sameParty = (a: string, b: string) => a.trim().toUpperCase() === b.trim().toUpperCase();

export interface Measured {
  readonly value: number;
  readonly unit: Unit;
  readonly from: string;
  readonly basis: Reading['basis'];
}

/** Takes the number now. Throws a 412 that says why when there is nothing to take it from. */
export async function measureNow(c: Where, m: Measure, now: Date): Promise<Measured> {
  const none = (why: string): never => {
    throw new XoError(ErrorCode.PRECONDITION_FAILED, why, { context: { reason: 'nothing_to_measure' } });
  };
  switch (m.kind) {
    case 'ledger': {
      const ledgers = ledgerStore(c.workspace, c.dataConfig);
      const d = await ledgers.get(m.ledgerId);
      if (d === undefined) throw new NotFoundError('no such ledger');
      const st = await ledgers.stateAt(m.ledgerId, d.policy, now.toISOString().slice(0, 10));
      const all = st.expected.filter((x) => (m.party === undefined || sameParty(x.party, m.party)) && !settledStatuses.has(x.status));
      if (all.length === 0) none(m.party === undefined ? 'this ledger has nothing in it yet' : `this ledger has nothing from ${m.party}`);
      const open = all.filter(isOpenLine);
      const picked =
        m.what === 'overdue'
          ? open.filter((x) => (x.daysOverdue ?? 0) > 0)
          : m.what === 'disputed'
            ? open.filter((x) => x.status === 'disputed')
            : open;
      const sum = r2(picked.reduce((n, x) => n + x.outstanding, 0));
      const total = r2(all.reduce((n, x) => n + x.amount, 0));
      const words = { open: 'still open', overdue: 'overdue', disputed: 'in dispute', settled_share: 'the share settled' }[m.what];
      const from = `${words} in “${d.name}”${m.party !== undefined ? ` with ${m.party}` : ''}`;
      if (m.what === 'settled_share')
        return {
          value: share(total - sum, total),
          unit: { kind: 'percent' },
          from,
          basis: { lines: all.length, open: open.length, total, stillOpen: sum },
        };
      return {
        value: sum,
        unit: { kind: 'money', currency: d.policy.currency },
        from,
        basis: { lines: all.length, counted: picked.length },
      };
    }
    case 'workflow': {
      const { workflow, outcome, runId } = await latestOutcome(c, m.workflowId);
      if (outcome === undefined) return none('this workflow has no finished run to measure yet');
      const { target, reached, noun } = outcome.measure;
      if (target === 0) return none('its latest run had nothing to do');
      return m.what === 'reached_share'
        ? {
            value: share(reached, target),
            unit: { kind: 'percent' },
            from: `what the latest run of “${workflow.name}” reached`,
            basis: { runId, target, reached },
          }
        : {
            value: target - reached,
            unit: { kind: 'count', noun: `${noun} left over` },
            from: `what the latest run of “${workflow.name}” left over`,
            basis: { runId, target, reached },
          };
    }
    case 'agreed_share': {
      const latest = latestByCompany(await listAsked(c), m.ledgerId);
      if (latest.length === 0) return none('no company has been asked to confirm anything yet');
      let total = 0;
      let agreed = 0;
      for (const a of latest) {
        const s = standingOf(a.request, a.replies);
        total += a.request.lines.reduce((n, l) => n + (l.amount ?? 0), 0);
        agreed += s.amounts.agree;
      }
      if (total <= 0) return none('the lines asked about carry no amounts');
      return {
        value: share(agreed, total),
        unit: { kind: 'percent' },
        from: 'what the companies you asked agree with',
        basis: { companies: latest.length, total: r2(total), agreed: r2(agreed) },
      };
    }
    case 'model_share': {
      const since = new Date(now.getTime() - 30 * DAY).toISOString();
      const { records } = await decisionLedger(c.workspace, c.dataConfig).read();
      const mine = settle(records).filter((s) => s.decision.kind === JUDGMENT && s.decision.at >= since);
      if (mine.length === 0) return none('no workflow has judged anything in the last 30 days');
      const model = mine.filter((s) => s.decision.tier === 'model' || !s.decision.decided).length;
      return {
        value: share(model, mine.length),
        unit: { kind: 'percent' },
        from: 'judgments that still needed an AI model in the last 30 days',
        basis: { judgments: mine.length, byModel: model },
      };
    }
    case 'agreed_short': {
      const [h] = await heldByLedger(c, now, m.ledgerId);
      if (h === undefined) throw new NotFoundError('no such ledger');
      const checked = h.holding.held.filter((x) => x.finding !== 'cannot_tell').length;
      if (checked === 0) return none('no line of this ledger can be held against a rate yet: record what was agreed first');
      return {
        value: h.holding.missing,
        unit: { kind: 'money', currency: h.ledger.policy.currency },
        from: `short of the rates agreed, in “${h.ledger.name}”`,
        basis: { lines: checked, counted: h.holding.held.filter((x) => x.missing > 0).length },
      };
    }
    case 'duties': {
      const all = (await board(c, now)).filter((x) => x.duty.endedAt === undefined);
      if (all.length === 0) return none('no due date is kept here yet');
      const late = all.reduce((n, x) => n + x.occurrences.filter((o) => o.state === 'late').length, 0);
      if (m.what === 'late')
        return { value: late, unit: { kind: 'count', noun: 'late' }, from: 'due dates that are late now', basis: { duties: all.length } };
      const [onTime, times] = [all.reduce((n, x) => n + x.kept.onTime, 0), all.reduce((n, x) => n + x.kept.times, 0)];
      if (times === 0) return none('nothing has fallen due yet');
      return {
        value: share(onTime, times),
        unit: { kind: 'percent' },
        from: 'due dates kept on time over the last year',
        basis: { times, onTime },
      };
    }
    case 'own_word': {
      const { record } = await wordsNow(c, now);
      if (record.times === 0) return none('nothing that was said to another company has come to its day yet');
      return {
        value: share(record.kept, record.times),
        unit: { kind: 'percent' },
        from: 'what we said we would do, done by the day first given',
        basis: { times: record.times, kept: record.kept },
      };
    }
    case 'quiet': {
      const all = await rhythms(c, now);
      const watched = all.filter((x) => x.rhythm.state === 'steady' || x.rhythm.state === 'quiet').length;
      if (watched === 0) return none('no company’s work comes often enough yet to know when it stops');
      return {
        value: all.filter((x) => x.state === 'quiet').length,
        unit: { kind: 'count', noun: 'companies' },
        from: 'companies that went quiet and nobody has said why',
        basis: { watched },
      };
    }
    case 'rows': {
      const { countRows } = await import('../ways/count.js');
      const r = await countRows(c, m.want, now);
      return 'why' in r
        ? none(r.why)
        : { value: r.count, unit: { kind: 'count', noun: r.noun }, from: r.from, basis: { rows: r.count, of: r.of } };
    }
    default:
      return none('a person reads this number: give it with the day it is from');
  }
}

/** Each company's latest request, from the last 120 days. */
function latestByCompany(asked: readonly Asked[], ledgerId?: string): Asked[] {
  const since = new Date(Date.now() - 120 * DAY).toISOString();
  const by = new Map<string, Asked>();
  for (const a of asked) {
    if (a.status === 'withdrawn' || a.askedAt < since || (ledgerId !== undefined && a.source?.ledgerId !== ledgerId)) continue;
    const k = a.request.to.trim().toUpperCase();
    if (!by.has(k)) by.set(k, a);
  }
  return [...by.values()];
}

async function latestOutcome(c: Where, workflowId: string) {
  // G6: a workflow changed since the goal was set goes on under the version in use
  const workflow = await constructedWorkflowsStore(c.workspace, c.dataConfig).current(workflowId);
  const ctx = { ...c, by: 'kept-goals' };
  for (const r of await recentRuns(ctx, workflow.workflowId, 20)) {
    const outcome = await goalOutcome(ctx, workflow, r.runId).catch(() => undefined);
    if (outcome !== undefined) return { workflow, outcome, runId: r.runId };
  }
  return { workflow, outcome: undefined as GoalOutcome | undefined, runId: '' };
}

// ---- keeping --------------------------------------------------------------------------------------------------------------------

export const listGoals = async (c: Where): Promise<KeptGoal[]> =>
  (await listDocs<KeptGoal>(store(c), 'kept-goals')).sort((a, b) => b.setAt.localeCompare(a.setAt));
export const readGoal = (c: Where, id: string) => readDoc<KeptGoal>(store(c), keyOf(id));
async function change(c: Where, id: string, compute: (g: KeptGoal) => KeptGoal): Promise<KeptGoal> {
  const next = await updateDoc<KeptGoal>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such goal');
    return compute(cur);
  });
  return next!;
}

/** Sets a goal, with where it starts from: the number as it is now, taken by XO, or given by the person for one only they can read. */
export async function setGoal(
  c: Where,
  i: {
    readonly title: string;
    readonly measure: Measure;
    readonly direction: Direction;
    readonly target: number;
    readonly by?: string;
    readonly startsAt?: number;
  },
  by: string,
  now = new Date(),
): Promise<KeptGoal> {
  const start: Measured =
    i.measure.kind === 'person'
      ? { value: i.startsAt!, unit: i.measure.unit, from: 'a number you read yourself', basis: { by } }
      : await measureNow(c, i.measure, now);
  if (i.direction === 'down_to' ? start.value <= i.target : start.value >= i.target)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `it is there already: it stands at ${start.value} now`, {
      context: { reason: 'already_reached' },
    });
  const g: KeptGoal = {
    schema: 'xo.kept-goal.v1',
    goalId: `kg_${randomBytes(10).toString('hex')}`,
    title: i.title,
    measure: i.measure,
    measuredFrom: start.from,
    unit: start.unit,
    terms: { direction: i.direction, target: i.target, ...(i.by !== undefined ? { by: i.by } : {}) },
    setAt: now.toISOString(),
    setBy: by,
    readings: [{ at: now.toISOString(), value: start.value, basis: start.basis }],
    status: 'open',
  };
  await updateDoc<KeptGoal>(store(c), c.workspace.workspaceId, keyOf(g.goalId), () => g);
  return g;
}

/** One reading a day: a later one the same day replaces it, but never the one the goal started from. */
export function withReading(g: KeptGoal, r: Reading): KeptGoal {
  const day = r.at.slice(0, 10);
  const last = g.readings.at(-1);
  const kept = g.readings.length > 1 && last !== undefined && last.at.slice(0, 10) === day ? g.readings.slice(0, -1) : g.readings;
  return { ...g, readings: [...kept, r] };
}

export async function takeReading(c: Where, id: string, now = new Date()): Promise<KeptGoal> {
  const g = await readGoal(c, id);
  if (g === undefined) throw new NotFoundError('no such goal');
  if (g.status === 'closed') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this goal is closed');
  const m = await measureNow(c, g.measure, now);
  return change(c, id, (cur) => withReading(cur, { at: now.toISOString(), value: m.value, basis: m.basis }));
}
export async function recordByHand(c: Where, id: string, value: number, by: string, now = new Date()): Promise<KeptGoal> {
  return change(c, id, (g) => {
    if (g.status === 'closed') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this goal is closed');
    if (g.measure.kind !== 'person')
      throw new XoError(ErrorCode.PRECONDITION_FAILED, 'XO takes this number from your records; it cannot be typed in');
    return withReading(g, { at: now.toISOString(), value, basis: { by } });
  });
}
export async function changeTerms(c: Where, id: string, terms: GoalTerms, by: string): Promise<KeptGoal> {
  return change(c, id, (g) => {
    if (g.status === 'closed') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this goal is closed');
    return { ...g, terms, changes: [...(g.changes ?? []), { at: new Date().toISOString(), by, was: g.terms }] };
  });
}
export async function closeGoal(c: Where, id: string, by: string, note?: string): Promise<KeptGoal> {
  return change(c, id, (g) => {
    if (g.status === 'closed') throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this goal is closed');
    const now = new Date();
    // whether it was reached is what the readings say, not what the person closing it says
    const reached = courseOf(g.terms, g.readings, now).state === 'reached';
    return { ...g, status: 'closed', closed: { at: now.toISOString(), by, reached, ...(note !== undefined ? { note } : {}) } };
  });
}

// ---- what is holding it back ------------------------------------------------------------------------------------------------------

export interface Holding {
  /** A company, a reason, a step: what it is about. */
  readonly what: string;
  readonly amount?: number;
  readonly count: number;
  readonly why: string;
  readonly next: {
    readonly say: string;
    readonly action:
      | 'ask'
      | 'remind'
      | 'take_answers'
      | 'find_payment'
      | 'settle_dispute'
      | 'follow_up'
      | 'open_run'
      | 'approve_rules'
      | 'measure'
      | 'promised'
      /** ADR 0106: they agree and have not paid; a proof takes it to a bank or to whoever helps collect. */
      | 'prove'
      /** ADR 0109: paid or asked for below the rate agreed. */
      | 'ask_agreed'
      /** ADR 0112: something due that is late. */
      | 'due_date'
      /** ADR 0119, 0120: something we said we would do; a company to ring. */
      | 'own_word'
      | 'company';
    readonly ref?: string;
  };
}

export async function holdingBack(c: Where, g: KeptGoal, now = new Date()): Promise<Holding[]> {
  const m = g.measure;
  if (m.kind === 'ledger') return byCompany(c, m, now);
  if (m.kind === 'agreed_share') {
    return latestByCompany(await listAsked(c), m.ledgerId)
      .map((a) => ({ a, s: standingOf(a.request, a.replies, a.taken) }))
      .filter(({ s }) => s.counts.agree < s.of)
      .map(({ a, s }) => fromRequest(a, s, r2(Object.entries(s.amounts).reduce((n, [k, v]) => n + (k === 'agree' ? 0 : v), 0))))
      .sort((x, y) => (y.amount ?? 0) - (x.amount ?? 0))
      .slice(0, 5);
  }
  if (m.kind === 'workflow') {
    const { outcome, runId, workflow } = await latestOutcome(c, m.workflowId);
    return (outcome?.gaps ?? []).slice(0, 5).map((x) => ({
      what: x.labels.slice(0, 3).join(', ') + (x.count > 3 ? ` and ${x.count - 3} more` : ''),
      count: x.count,
      why: x.reason,
      next: { say: outcome!.next[0]?.say ?? 'Open the run and settle these.', action: 'open_run', ref: `${workflow.workflowId}/${runId}` },
    }));
  }
  if (m.kind === 'duties')
    return (await dueNow(c, now)).late.slice(0, 5).map((d) => ({
      what: d.title,
      count: 1,
      why: `was due on ${dayInWords(d.due)}, ${plural(-d.days, 'day')} ago`,
      next: { say: 'Do it, then say what shows it.', action: 'due_date', ref: d.dutyId },
    }));
  if (m.kind === 'own_word')
    return (await wordsNow(c, now)).words
      .filter((x) => x.state === 'late')
      .slice(0, 5)
      .map((x) => ({
        what: x.word.company,
        count: 1,
        why: `${x.word.what}: it was said for ${dayInWords(x.word.by)}, ${plural(-x.days, 'day')} ago`,
        next: { say: 'Do it, or tell them another day.', action: 'own_word', ref: x.word.wordId },
      }));
  if (m.kind === 'quiet')
    return (await goneQuiet(c, now)).slice(0, 5).map((x) => ({
      what: x.company,
      count: x.rhythm.missed ?? 1,
      why: `something came ${everyInWords(x.rhythm.usual!)}, and nothing since ${dayInWords(x.rhythm.last)}`,
      next: { say: 'Ring them, then say what happened.', action: 'company', ref: x.company },
    }));
  if (m.kind === 'agreed_short') {
    const [h] = await heldByLedger(c, now, m.ledgerId);
    return (h?.holding.parties ?? [])
      .filter((p) => p.missing > 0)
      .slice(0, 5)
      .map((p): Holding => {
        const k = h!.cases.get(partyKey(p.party));
        const open = k !== undefined && k.status !== 'resolved' ? k : undefined;
        return {
          what: p.party,
          amount: p.missing,
          count: p.missingLines,
          why:
            open === undefined
              ? `${plural(p.missingLines, 'line')} below the rate agreed; nobody has asked`
              : `${plural(p.missingLines, 'line')} below the rate agreed`,
          next:
            open === undefined
              ? { say: 'Ask them for the difference.', action: 'ask_agreed', ref: m.ledgerId }
              : {
                  say:
                    open.status === 'awaiting_approval'
                      ? 'Read the letter and approve it.'
                      : `${open.next.charAt(0).toUpperCase()}${open.next.slice(1)}.`,
                  action: 'ask_agreed',
                  ref: m.ledgerId,
                },
        };
      });
  }
  if (m.kind === 'model_share')
    return [
      {
        what: 'Judgments nobody has settled',
        count: g.readings.at(-1)?.basis['byModel'] as number,
        why: 'each one approved or corrected is never sent to a model again',
        next: { say: 'Look at what XO learned: approve a rule, or settle the answers it is unsure of.', action: 'approve_rules' },
      },
    ];
  const age = g.readings.length === 0 ? Infinity : (now.getTime() - Date.parse(g.readings.at(-1)!.at)) / DAY;
  return age >= 7
    ? [
        {
          what: 'No recent number',
          count: 1,
          why: `last read ${Math.floor(age)} days ago`,
          next: { say: 'Read it again and enter it.', action: 'measure' },
        },
      ]
    : [];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function fromRequest(a: Asked, s: ReturnType<typeof standingOf>, amount: number): Holding {
  const ref = a.request.requestId;
  const toTake = s.lines.filter((l) => l.answer !== undefined && !l.taken).length;
  const base = { what: a.request.to, amount, count: s.of - s.counts.agree };
  const days = Math.floor((Date.now() - Date.parse(a.askedAt)) / DAY);
  if (s.answered === 0)
    return isOpen(a)
      ? {
          ...base,
          why: `asked ${days === 0 ? 'today' : `${plural(days, 'day')} ago`}, no answer yet`,
          next: { say: 'Remind them.', action: 'remind', ref },
        }
      : { ...base, why: 'asked, and the link ended with no answer', next: { say: 'Ask again.', action: 'ask', ref: a.request.to } };
  if (toTake > 0)
    return {
      ...base,
      why: `they answered ${plural(s.answered, 'line')}`,
      next: { say: 'Read their answers and take them in.', action: 'take_answers', ref },
    };
  if (s.counts.paid > 0)
    return {
      ...base,
      why: `they say ${plural(s.counts.paid, 'line is', 'lines are')} paid already`,
      next: { say: 'Look for these payments, by the references they gave.', action: 'find_payment', ref },
    };
  if (s.counts.dispute > 0)
    return {
      ...base,
      why: `they do not accept ${plural(s.counts.dispute, 'line')}`,
      next: { say: 'Settle the dispute with them.', action: 'settle_dispute', ref },
    };
  return {
    ...base,
    why: `${plural(s.of - s.counts.agree, 'line')} not agreed`,
    next: { say: 'Compare the figures with them.', action: 'settle_dispute', ref },
  };
}

/** Agreed and this late: asking again adds less than taking the record to someone who can act on it. */
const PROVE_AFTER_DAYS = 30;

/** The companies with the most of what the goal counts, each with where things stand with it and the one thing to do next. */
async function byCompany(c: Where, m: Extract<Measure, { kind: 'ledger' }>, now: Date): Promise<Holding[]> {
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  const d = await ledgers.get(m.ledgerId);
  if (d === undefined) return [];
  const asOf = now.toISOString().slice(0, 10);
  const st = await ledgers.stateAt(m.ledgerId, d.policy, asOf);
  const by = new Map<string, ExpectedView[]>();
  for (const x of st.expected) {
    if (!isOpenLine(x) || (m.party !== undefined && !sameParty(x.party, m.party))) continue;
    if (m.what === 'overdue' && !((x.daysOverdue ?? 0) > 0)) continue;
    if (m.what === 'disputed' && x.status !== 'disputed') continue;
    const k = x.party.trim().toUpperCase();
    by.set(k, [...(by.get(k) ?? []), x]);
  }
  const top = [...by.values()]
    .map((lines) => ({ lines, amount: r2(lines.reduce((n, x) => n + x.outstanding, 0)) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);
  const asked = latestByCompany(await listAsked(c), m.ledgerId);
  // ADR 0103: what each company said it would pay, and what its word has been worth
  const words = new Map((await bookOf(ledgers, d, asOf)).companies.map((x) => [x.party.trim().toUpperCase(), x]));
  const cases = d.followUp === undefined ? [] : caseViews(await ledgers.caseEvents(m.ledgerId), st, d.followUp, asOf);
  return top.map(({ lines, amount }): Holding => {
    const party = lines[0]!.party;
    const base = { what: party, amount, count: lines.length };
    const a = asked.find((x) => sameParty(x.request.to, party));
    const k = cases.find((x) => sameParty(x.party, party) && x.status !== 'resolved');
    const oldest = Math.max(0, ...lines.map((x) => x.daysOverdue ?? 0));
    const late = oldest > 0 ? `${plural(lines.length, 'line')}, the oldest ${plural(oldest, 'day')} late` : plural(lines.length, 'line');
    const word = words.get(party.trim().toUpperCase());
    const said = lines.flatMap((x) => (x.promise !== undefined && x.status !== 'disputed' ? [x.promise] : []));
    const ahead = said
      .filter((x) => x.live)
      .map((x) => x.payBy)
      .sort()
      .at(-1);
    if (ahead !== undefined && said.filter((x) => x.live).length === lines.length)
      return {
        ...base,
        why: `promised by ${dayInWords(ahead)}; ${word!.inWords}`,
        next:
          word!.standing === 'often_late'
            ? { say: 'Ask them to confirm the day: it has not held often enough to wait for.', action: 'promised', ref: m.ledgerId }
            : {
                say: d.followUp !== undefined ? 'Wait until then. XO follows up if it has not come.' : 'Wait until then.',
                action: 'promised',
                ref: m.ledgerId,
              },
      };
    // they agreed to every line that is open and still have not paid: the record is as strong as it gets
    const agreed =
      a !== undefined &&
      lines.every((x) =>
        standingOf(a.request, a.replies).lines.some((y) => y.answer?.says === 'agree' && a.source?.items[y.line] === x.id),
      );
    if (a !== undefined) {
      const h = fromRequest(a, standingOf(a.request, a.replies, a.taken), amount);
      // everything they answered agrees and is taken in, and it is still open: now it is about being paid
      // (answers about lines that are closed by now hold nothing back)
      if (
        h.next.action === 'take_answers' ||
        (!agreed && (h.next.action !== 'settle_dispute' || standingOf(a.request, a.replies).counts.agree < a.request.lines.length))
      )
        return { ...h, ...base };
    }
    const missed = said
      .filter((x) => !x.live)
      .map((x) => x.payBy)
      .sort()
      .at(-1);
    const prove = {
      say: 'They agree they owe it. Make a proof for your bank, or for whoever helps you collect.',
      action: 'prove' as const,
      ref: m.ledgerId,
    };
    if (missed !== undefined && agreed)
      return { ...base, why: `they agree it is owed, promised it by ${dayInWords(missed)}, and it has not come`, next: prove };
    if (agreed && oldest >= PROVE_AFTER_DAYS) return { ...base, why: `${late}; they agree it is owed`, next: prove };
    if (missed !== undefined)
      return {
        ...base,
        why: `promised by ${dayInWords(missed)} and it has not come; ${word!.inWords}`,
        next: { say: 'Follow up, and ask for a new day.', action: 'promised', ref: m.ledgerId },
      };
    if (lines.every((x) => x.status === 'disputed'))
      return {
        ...base,
        why: `${late}, in dispute`,
        next: { say: 'Settle the dispute with them.', action: 'settle_dispute', ref: m.ledgerId },
      };
    if (k !== undefined)
      return {
        ...base,
        why: late,
        next: { say: `${k.next.charAt(0).toUpperCase()}${k.next.slice(1)}.`, action: 'follow_up', ref: k.caseId },
      };
    if (a !== undefined)
      return {
        ...base,
        why: `${late}; they agree it is owed`,
        next: { say: 'Ask when it will be paid.', action: 'follow_up', ref: m.ledgerId },
      };
    return {
      ...base,
      why: `${late}; they have not been asked`,
      next: { say: 'Ask them to confirm these lines.', action: 'ask', ref: party },
    };
  });
}

export interface GoalView {
  readonly goal: Omit<KeptGoal, 'schema'>;
  readonly course: Course;
  readonly inWords: string;
  readonly result: Result | null;
}
export function viewOf(g: KeptGoal, now = new Date()): GoalView {
  const { schema: _s, ...goal } = g;
  const at = g.closed !== undefined ? new Date(g.closed.at) : now;
  const course = courseOf(g.terms, g.readings, at);
  return { goal, course, inWords: courseInWords(g.terms, g.unit, course), result: resultOf(g.readings) ?? null };
}

/** The daily reading of every open goal of a workspace that XO can take itself. Returns the goals whose course changed. */
export async function readGoalsDue(
  c: Where,
  now: Date,
): Promise<{ readonly goalId: string; readonly was: Course['state']; readonly is: Course['state'] }[]> {
  const out = [];
  for (const g of await listGoals(c)) {
    if (g.status === 'closed' || g.measure.kind === 'person') continue;
    if (g.readings.at(-1)?.at.slice(0, 10) === now.toISOString().slice(0, 10)) continue;
    const was = courseOf(g.terms, g.readings, now).state;
    // a number that cannot be taken today is left out, not made up; the goal shows when it was last read
    const next = await takeReading(c, g.goalId, now).catch(() => undefined);
    if (next === undefined) continue;
    const is = courseOf(next.terms, next.readings, now).state;
    if (is !== was) out.push({ goalId: g.goalId, was, is });
  }
  return out;
}
