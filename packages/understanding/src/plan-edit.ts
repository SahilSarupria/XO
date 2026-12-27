/**
 * G6 — changing a plan XO built, in plain words ("skip the Pune branch", "send on Mondays") or field by field, and saying exactly
 * what changed before anyone approves it again.
 *
 * An edit is data (`PlanEdit`): add, change or remove a condition; order the rows; when it runs; whether it sends, attaches,
 * waits or follows up; its wording. `readPlanEdit` reads a person's sentence into edits, using the rows themselves to tell which
 * column "Pune" is a value of; what it cannot read is returned, never guessed. `applyPlanEdits` checks every edit against the
 * plan's columns as they stand where the edit applies, and returns the changed plan or why not. `planChanges` and `rowChanges`
 * say what is different: each step, the email, the schedule, and the rows it would work on today.
 */
import {
  executePlan,
  factOf,
  filterWords,
  followUpWords,
  scheduleIn,
  scheduleProblem,
  scheduleWords,
  waitWords,
  type BoundPlan,
  type PlanBatch,
  type Schedule,
  type Stage,
} from './goal-pipeline.js';
import {
  filtersIn,
  findHeader,
  FILTER_TESTS,
  labelColumn,
  numberIn,
  singular,
  wordsOfGoal,
  type ColumnFact,
  type FilterTest,
  type PlanFilter,
  type PlanWorkspace,
} from './goal-plan.js';
import { parseTemplate } from './template.js';

export type PlanEdit =
  /** A condition, placed where its column first exists (after any list is added). */
  | { readonly op: 'add_filter'; readonly filter: PlanFilter }
  /** The condition at step `at` (counted from 0 in the plan as it was), replaced. */
  | { readonly op: 'change_filter'; readonly at: number; readonly filter: PlanFilter }
  /** A condition, an order or a duplicates step at `at`, removed. */
  | { readonly op: 'remove_step'; readonly at: number }
  /** The plan's order (replaced when it has one, else added last). */
  | { readonly op: 'sort'; readonly column: string; readonly descending: boolean; readonly limit?: number }
  /** When it runs on its own; null: only when someone runs it. */
  | {
      readonly op: 'schedule';
      readonly schedule: {
        readonly every: Schedule['every'];
        readonly at?: string;
        readonly weekday?: number;
        readonly day?: number;
        readonly working?: true;
        readonly timezone?: string;
      } | null;
    }
  | { readonly op: 'sending'; readonly send: boolean }
  | { readonly op: 'attach'; readonly attach: boolean }
  | { readonly op: 'wording'; readonly subject?: string; readonly body?: string }
  | { readonly op: 'wait'; readonly wait: { readonly days?: number; readonly workingDays?: number } | null }
  | { readonly op: 'follow_up'; readonly followUp: { readonly days?: number; readonly workingDays?: number } | null };

export const PLAN_EDIT_OPS: readonly PlanEdit['op'][] = [
  'add_filter',
  'change_filter',
  'remove_step',
  'sort',
  'schedule',
  'sending',
  'attach',
  'wording',
  'wait',
  'follow_up',
];
export const MAX_PLAN_EDITS = 20;

export interface EditContext {
  readonly ws: PlanWorkspace;
  readonly today: string;
  /** The person's time zone, for a schedule they state. */
  readonly timezone: string;
}

const q = (s: string) => `“${s}”`;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const intIn = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined;

// ---------------------------------------------------------------------------------------------------------------------------
// Reading edits sent as data (the editor in Studio, or a model's answer)

function filterOf(v: unknown, at: string): PlanFilter | string {
  if (!isObj(v)) return `${at} is a condition: { column, test, value?, days? }`;
  const column = v['column'];
  const test = v['test'];
  if (typeof column !== 'string' || column.trim() === '' || column.length > 120) return `${at}.column names a column`;
  if (typeof test !== 'string' || !FILTER_TESTS.includes(test as FilterTest)) return `${at}.test is one of ${FILTER_TESTS.join(', ')}`;
  const value = v['value'];
  if (value !== undefined && !(typeof value === 'string' && value.length <= 200) && !(typeof value === 'number' && Number.isFinite(value)))
    return `${at}.value is a text or a number`;
  const or = v['or'];
  if (
    or !== undefined &&
    !(Array.isArray(or) && or.length > 0 && or.length <= 20 && or.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= 200))
  )
    return `${at}.or is up to 20 texts`;
  const days = v['days'];
  if (days !== undefined && intIn(days, 1, 3650) === undefined) return `${at}.days is a whole number of days, 1 to 3650`;
  return {
    column: column.trim(),
    test: test as FilterTest,
    ...(value !== undefined && value !== '' ? { value: typeof value === 'string' ? value.trim() : value } : {}),
    ...(or !== undefined && (or as string[]).length > 1 ? { or: or as string[] } : {}),
    ...(days !== undefined ? { days: days as number } : {}),
  };
}

function periodOf(v: unknown, at: string): { days?: number; workingDays?: number } | null | string {
  if (v === null) return null;
  if (!isObj(v)) return `${at} is { days } or { workingDays }, or null`;
  const days = v['days'];
  const working = v['workingDays'];
  if ((days === undefined) === (working === undefined)) return `${at} is { days } or { workingDays }, one of them`;
  if (days !== undefined && intIn(days, 1, 14) === undefined) return `${at}.days is a whole number of days`;
  if (working !== undefined && intIn(working, 1, 10) === undefined) return `${at}.workingDays is a whole number of days`;
  return days !== undefined ? { days: days as number } : { workingDays: working as number };
}

/** Edits sent as JSON, checked for shape (what they mean is checked by `applyPlanEdits`). */
export function parsePlanEdits(raw: unknown): { readonly edits: PlanEdit[] } | { readonly problem: string } {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_PLAN_EDITS)
    return { problem: `"changes" is a list of 1 to ${MAX_PLAN_EDITS} changes` };
  const edits: PlanEdit[] = [];
  for (const [i, e] of raw.entries()) {
    const at = `changes[${i}]`;
    if (!isObj(e) || typeof e['op'] !== 'string' || !PLAN_EDIT_OPS.includes(e['op'] as PlanEdit['op']))
      return { problem: `${at}.op is one of ${PLAN_EDIT_OPS.join(', ')}` };
    switch (e['op'] as PlanEdit['op']) {
      case 'add_filter': {
        const f = filterOf(e['filter'], `${at}.filter`);
        if (typeof f === 'string') return { problem: f };
        edits.push({ op: 'add_filter', filter: f });
        break;
      }
      case 'change_filter': {
        const f = filterOf(e['filter'], `${at}.filter`);
        if (typeof f === 'string') return { problem: f };
        const s = intIn(e['at'], 0, 200);
        if (s === undefined) return { problem: `${at}.at is the number of the step to change` };
        edits.push({ op: 'change_filter', at: s, filter: f });
        break;
      }
      case 'remove_step': {
        const s = intIn(e['at'], 0, 200);
        if (s === undefined) return { problem: `${at}.at is the number of the step to remove` };
        edits.push({ op: 'remove_step', at: s });
        break;
      }
      case 'sort': {
        const column = e['column'];
        if (typeof column !== 'string' || column.trim() === '' || column.length > 120) return { problem: `${at}.column names a column` };
        const limit = e['limit'];
        if (limit !== undefined && limit !== null && intIn(limit, 1, 10_000) === undefined)
          return { problem: `${at}.limit is how many rows to keep, 1 to 10,000` };
        edits.push({
          op: 'sort',
          column: column.trim(),
          descending: e['descending'] !== false,
          ...(typeof limit === 'number' ? { limit } : {}),
        });
        break;
      }
      case 'schedule': {
        const s = e['schedule'];
        if (s === null) {
          edits.push({ op: 'schedule', schedule: null });
          break;
        }
        if (!isObj(s) || !['hour', 'day', 'week', 'month'].includes(String(s['every'])))
          return { problem: `${at}.schedule is { every: hour|day|week|month, at?, weekday?, day? }, or null` };
        const sch = {
          every: s['every'] as Schedule['every'],
          ...(typeof s['at'] === 'string' ? { at: s['at'] } : {}),
          ...(typeof s['weekday'] === 'number' ? { weekday: s['weekday'] } : {}),
          ...(typeof s['day'] === 'number' ? { day: s['day'] } : {}),
          ...(s['working'] === true && s['every'] === 'day' ? { working: true as const } : {}),
          ...(typeof s['timezone'] === 'string' ? { timezone: s['timezone'] } : {}),
        };
        const problem = scheduleProblem(sch);
        if (problem !== undefined) return { problem: `${at}.schedule: ${problem}` };
        edits.push({ op: 'schedule', schedule: sch });
        break;
      }
      case 'sending':
        if (typeof e['send'] !== 'boolean') return { problem: `${at}.send is true or false` };
        edits.push({ op: 'sending', send: e['send'] });
        break;
      case 'attach':
        if (typeof e['attach'] !== 'boolean') return { problem: `${at}.attach is true or false` };
        edits.push({ op: 'attach', attach: e['attach'] });
        break;
      case 'wording': {
        const subject = e['subject'];
        const body = e['body'];
        if (subject === undefined && body === undefined) return { problem: `${at} changes the subject, the body or both` };
        if (subject !== undefined && (typeof subject !== 'string' || subject.trim() === '' || subject.length > 200))
          return { problem: `${at}.subject is up to 200 characters` };
        if (body !== undefined && (typeof body !== 'string' || body.trim() === '' || body.length > 5000))
          return { problem: `${at}.body is up to 5,000 characters` };
        edits.push({
          op: 'wording',
          ...(subject !== undefined ? { subject: (subject as string).trim() } : {}),
          ...(body !== undefined ? { body: (body as string).trim() } : {}),
        });
        break;
      }
      case 'wait': {
        const p = periodOf(e['wait'], `${at}.wait`);
        if (typeof p === 'string') return { problem: p };
        edits.push({ op: 'wait', wait: p });
        break;
      }
      case 'follow_up': {
        const p = periodOf(e['followUp'], `${at}.followUp`);
        if (typeof p === 'string') return { problem: p };
        edits.push({ op: 'follow_up', followUp: p });
        break;
      }
    }
  }
  return { edits };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Applying edits

export type ApplyOutcome =
  | { readonly ok: true; readonly plan: BoundPlan; readonly batch: PlanBatch; readonly notes: readonly string[] }
  | { readonly ok: false; readonly problem: string };

/** The rows after the first `k` stages (no model asked): what columns exist there and what they hold. */
async function tableAfter(plan: BoundPlan, k: number, c: EditContext): Promise<PlanBatch | undefined> {
  const b = await executePlan({ version: 'xo.goal-plan.v2', name: plan.name, stages: plan.stages.slice(0, k) }, c.ws, {
    today: c.today,
    judgeLimit: 0,
  });
  return 'problem' in b ? undefined : b;
}

/** What each column holds, with its values when it has at most 50 (what "in Pune" can name). */
const factsOf = (b: PlanBatch): ColumnFact[] =>
  b.headers.map((h) => {
    const vals = b.items.map((i) => (i.values[h] ?? '').trim());
    const distinct = [...new Set(vals.filter((v) => v !== ''))];
    return { ...factOf(h, vals), ...(distinct.length > 0 && distinct.length <= 50 ? { values: distinct } : {}) };
  });

/** A condition checked against the columns where it applies; its column and value as the rows write them. */
function checkFilter(f: PlanFilter, b: PlanBatch, notes: string[]): PlanFilter | string {
  const h = findHeader(b.headers, f.column);
  if (h === undefined) return `the rows have no column ${q(f.column)} there`;
  const fact = factsOf(b).find((x) => x.header === h)!;
  const amount = f.test === 'above' || f.test === 'below' || f.test === 'at_least' || f.test === 'at_most';
  if (amount) {
    const v = typeof f.value === 'number' ? f.value : typeof f.value === 'string' ? numberIn(f.value) : undefined;
    if (v === undefined) return `${q(h)} ${f.test.replace('_', ' ')} needs a number`;
    if (fact.number < 0.6 && b.items.length > 0) return `${q(h)} does not hold amounts`;
    return { column: h, test: f.test, value: v };
  }
  if (f.test.startsWith('date_')) {
    if (fact.date < 0.6 && b.items.length > 0) return `${q(h)} does not hold dates`;
    if (f.test === 'date_within' || f.test === 'date_older_than') {
      if (!(typeof f.days === 'number' && f.days >= 1 && f.days <= 3650)) return `the date condition on ${q(h)} needs a number of days`;
      return { column: h, test: f.test, days: f.days };
    }
    if (f.test === 'date_before' || f.test === 'date_after') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.value ?? ''))) return `the date condition on ${q(h)} needs a day (YYYY-MM-DD)`;
      return { column: h, test: f.test, value: String(f.value) };
    }
    return { column: h, test: f.test };
  }
  if (f.test === 'empty' || f.test === 'not_empty') return { column: h, test: f.test };
  const raw = String(f.value ?? '').trim();
  if (raw === '') return `the condition on ${q(h)} needs a value`;
  if (f.test === 'contains') return { column: h, test: f.test, value: raw };
  // equals / not_equals: the value as the rows write it, when a row has it
  const known = b.items.map((i) => (i.values[h] ?? '').trim()).find((v) => v.toLowerCase() === raw.toLowerCase());
  if (known === undefined) notes.push(`no row has ${q(h)} ${q(raw)} today: the condition applies when one does`);
  if (f.or !== undefined && f.or.length > 1) {
    const all = f.or.map(
      (x) => b.items.map((i) => (i.values[h] ?? '').trim()).find((v) => v.toLowerCase() === x.trim().toLowerCase()) ?? x.trim(),
    );
    return { column: h, test: f.test, value: all[0]!, or: all };
  }
  return { column: h, test: f.test, value: known ?? raw };
}

interface Slot {
  stage: Stage;
  /** Its step in the plan as it was. */
  readonly orig?: number;
}

/** Applies edits in order, each checked against the plan's columns where it applies. */
export async function applyPlanEdits(plan: BoundPlan, edits: readonly PlanEdit[], c: EditContext): Promise<ApplyOutcome> {
  if (edits.length === 0) return { ok: false, problem: 'there is nothing to change' };
  if (edits.length > MAX_PLAN_EDITS) return { ok: false, problem: `at most ${MAX_PLAN_EDITS} changes at once` };
  const notes: string[] = [];
  let slots: Slot[] = plan.stages.map((stage, orig) => ({ stage, orig }));
  let next: BoundPlan = plan;
  const current = (): BoundPlan => ({ ...next, stages: slots.map((s) => s.stage) });
  const slotAt = (at: number) => slots.findIndex((s) => s.orig === at);
  for (const e of edits) {
    switch (e.op) {
      case 'add_filter': {
        // where its column first exists, after every list is added (a condition before a list is added would not apply to it)
        const lastCombine = Math.max(-1, ...slots.map((s, i) => (s.stage.op === 'combine' ? i : -1)));
        let placed = false;
        for (let k = Math.max(1, lastCombine + 1); k <= slots.length; k++) {
          const b = await tableAfter(current(), k, c);
          if (b === undefined) return { ok: false, problem: 'the workflow’s documents could not be read' };
          if (findHeader(b.headers, e.filter.column) === undefined) continue;
          const f = checkFilter(e.filter, b, notes);
          if (typeof f === 'string') return { ok: false, problem: f };
          if (slots.some((s) => s.stage.op === 'filter' && JSON.stringify(stripOp(s.stage)) === JSON.stringify(f)))
            return { ok: false, problem: `the workflow already keeps only rows ${filterWords(f)}` };
          slots.splice(k, 0, { stage: { op: 'filter', ...f } });
          placed = true;
          break;
        }
        if (!placed) return { ok: false, problem: `the rows have no column ${q(e.filter.column)}` };
        break;
      }
      case 'change_filter': {
        const i = slotAt(e.at);
        if (i < 0 || slots[i]!.stage.op !== 'filter') return { ok: false, problem: `step ${e.at + 1} is not a condition` };
        const b = await tableAfter(current(), i, c);
        if (b === undefined) return { ok: false, problem: 'the workflow’s documents could not be read' };
        const f = checkFilter(e.filter, b, notes);
        if (typeof f === 'string') return { ok: false, problem: f };
        slots[i] = { ...slots[i]!, stage: { op: 'filter', ...f } };
        break;
      }
      case 'remove_step': {
        const i = slotAt(e.at);
        const op = i < 0 ? undefined : slots[i]!.stage.op;
        if (op !== 'filter' && op !== 'sort' && op !== 'dedupe')
          return { ok: false, problem: `step ${e.at + 1} is not a condition, an order or a duplicates step: it cannot be removed alone` };
        slots = slots.filter((_s, k) => k !== i);
        break;
      }
      case 'sort': {
        const i = slots.findIndex((s) => s.stage.op === 'sort');
        const k = i >= 0 ? i : slots.length;
        const b = await tableAfter(current(), k, c);
        if (b === undefined) return { ok: false, problem: 'the workflow’s documents could not be read' };
        const h = findHeader(b.headers, e.column);
        if (h === undefined) return { ok: false, problem: `the rows have no column ${q(e.column)} to order by` };
        const stage: Stage = { op: 'sort', column: h, descending: e.descending, ...(e.limit !== undefined ? { limit: e.limit } : {}) };
        if (i >= 0) slots[i] = { ...slots[i]!, stage };
        else slots.push({ stage });
        break;
      }
      case 'schedule': {
        const was = next.triggers ?? {};
        if (e.schedule === null) {
          if (was.schedule === undefined) return { ok: false, problem: 'the workflow has no schedule: it runs only when someone runs it' };
          const { schedule: _s, ...rest } = was;
          const { triggers: _t, ...plain } = next;
          next = rest.onNew === true ? { ...plain, triggers: rest } : plain;
          break;
        }
        const sch: Schedule = {
          every: e.schedule.every,
          ...(e.schedule.at !== undefined ? { at: e.schedule.at } : {}),
          ...(e.schedule.every === 'week' ? { weekday: e.schedule.weekday ?? 1 } : {}),
          ...(e.schedule.every === 'month' ? { day: e.schedule.day ?? 1 } : {}),
          ...(e.schedule.every === 'day' && e.schedule.working === true ? { working: true as const } : {}),
          timezone: e.schedule.timezone ?? was.schedule?.timezone ?? c.timezone,
        };
        const problem = scheduleProblem(sch);
        if (problem !== undefined) return { ok: false, problem: `the schedule: ${problem}` };
        next = { ...next, triggers: { ...was, schedule: sch } };
        break;
      }
      case 'sending': {
        if (next.message === undefined) return { ok: false, problem: 'the workflow drafts no email' };
        if (next.message.send === e.send)
          return {
            ok: false,
            problem: e.send ? 'the workflow already sends its emails' : 'the workflow already keeps its emails as drafts',
          };
        next = { ...next, message: { ...next.message, send: e.send } };
        if (!e.send) {
          if (next.followUp !== undefined) {
            const { followUp: _f, ...rest } = next;
            next = rest;
            notes.push('the reminder to those who do not reply is dropped: nothing is sent');
          }
          if (next.wait !== undefined && next.destination === undefined) {
            const { wait: _w, ...rest } = next;
            next = rest;
            notes.push('the wait before sending is dropped: nothing is sent');
          }
        }
        break;
      }
      case 'attach': {
        if (next.message === undefined) return { ok: false, problem: 'the workflow drafts no email' };
        if (next.message.attach === e.attach)
          return { ok: false, problem: e.attach ? 'the emails already carry each row’s files' : 'the emails already go without files' };
        if (e.attach && !slots.some((s) => s.stage.op === 'match_files'))
          return {
            ok: false,
            problem: 'this workflow does not look for each row’s files, so it has none to attach: ask for a workflow that attaches them',
          };
        next = { ...next, message: { ...next.message, attach: e.attach } };
        break;
      }
      case 'wording': {
        if (next.message === undefined) return { ok: false, problem: 'the workflow drafts no email' };
        next = {
          ...next,
          message: {
            ...next.message,
            ...(e.subject !== undefined ? { subject: e.subject } : {}),
            ...(e.body !== undefined ? { body: e.body } : {}),
          },
        };
        break;
      }
      case 'wait': {
        if (e.wait === null) {
          if (next.wait === undefined) return { ok: false, problem: 'the workflow does not wait before sending' };
          const { wait: _w, ...rest } = next;
          next = rest;
          break;
        }
        if (next.message?.send !== true && next.destination === undefined)
          return { ok: false, problem: 'the workflow sends nothing, so it has nothing to wait for' };
        if (e.wait.days !== undefined && e.wait.days > 7) return { ok: false, problem: 'a workflow waits at most 7 days before it sends' };
        if (e.wait.workingDays !== undefined && e.wait.workingDays > 5)
          return { ok: false, problem: 'a workflow waits at most 5 working days before it sends' };
        next = {
          ...next,
          wait: { ...e.wait, at: next.wait?.at ?? '09:00', timezone: next.wait?.timezone ?? c.timezone },
        };
        break;
      }
      case 'follow_up': {
        if (e.followUp === null) {
          if (next.followUp === undefined) return { ok: false, problem: 'the workflow sends no reminder' };
          const { followUp: _f, ...rest } = next;
          next = rest;
          break;
        }
        if (next.message?.send !== true)
          return { ok: false, problem: 'a reminder follows an email that was sent, and this workflow sends none' };
        if (e.followUp.days !== undefined && e.followUp.days > 14)
          return { ok: false, problem: 'a workflow waits at most 14 days for a reply' };
        if (e.followUp.workingDays !== undefined && e.followUp.workingDays > 10)
          return { ok: false, problem: 'a workflow waits at most 10 working days for a reply' };
        const m = next.message;
        next = {
          ...next,
          followUp: {
            ...e.followUp,
            at: next.followUp?.at ?? '09:00',
            timezone: next.followUp?.timezone ?? c.timezone,
            subject: next.followUp?.subject ?? `Re: ${m.subject}`,
            body: next.followUp?.body ?? `A short reminder about my message below; I have not had a reply yet.\n\n---\n${m.body}`,
          },
        };
        break;
      }
    }
  }
  const plan2 = current();
  // the result as a whole: it reads, and every column its wording names is in its rows
  const batch = await executePlan(plan2, c.ws, { today: c.today, judgeLimit: 0, members: c.ws.members ?? [] });
  if ('problem' in batch) return { ok: false, problem: batch.problem };
  if (plan2.message !== undefined) {
    const known = new Set(batch.headers.map((h) => h.toLowerCase()));
    for (const [what, text] of [
      ['subject', plan2.message.subject],
      ['wording', plan2.message.body],
    ] as const) {
      const t = parseTemplate(text);
      if (!t.ok) return { ok: false, problem: `the ${what} cannot be read: ${t.problem}` };
      const unknown = t.fields.filter((h) => h !== 'today' && h !== 'count' && !/^event\.[\w.-]+$/i.test(h) && !known.has(h.toLowerCase()));
      if (unknown.length > 0)
        return {
          ok: false,
          problem: `the rows have no column ${unknown.map(q).join(', ')}: put a value in with its column name in braces, as the list writes it`,
        };
    }
    if (findHeader(batch.headers, plan2.message.to) === undefined && !plan2.message.to.includes('@'))
      return { ok: false, problem: `the rows no longer have the column ${q(plan2.message.to)} the emails go to` };
  }
  if (JSON.stringify(plan2) === JSON.stringify(plan)) return { ok: false, problem: 'this changes nothing in the workflow' };
  return { ok: true, plan: plan2, batch, notes };
}

const stripOp = (s: Stage): Omit<Extract<Stage, { op: 'filter' }>, 'op'> | Stage => {
  if (s.op !== 'filter') return s;
  const { op: _op, ...f } = s;
  return f;
};

export interface PlanColumn {
  readonly column: string;
  readonly holds: 'amount' | 'date' | 'text';
  /** Its values, when it has at most 50 (what a condition on it can name). */
  readonly values?: readonly string[];
}

/** Every column a condition can be put on (in the order they first exist), what each holds, and its values when they are few. */
export async function planColumns(plan: BoundPlan, c: EditContext): Promise<PlanColumn[]> {
  const unfiltered: BoundPlan = { ...plan, stages: plan.stages.filter((s) => s.op !== 'filter' && s.op !== 'sort') };
  const out = new Map<string, PlanColumn>();
  for (let k = 1; k <= unfiltered.stages.length; k++) {
    const b = await tableAfter(unfiltered, k, c);
    if (b === undefined) break;
    for (const f of factsOf(b))
      if (!out.has(f.header)) {
        const holds = f.number >= 0.6 ? 'amount' : f.date >= 0.6 ? 'date' : 'text';
        out.set(f.header, {
          column: f.header,
          holds,
          ...(holds === 'text' && f.values !== undefined ? { values: [...f.values].sort() } : {}),
        });
      }
  }
  return [...out.values()];
}

// ---------------------------------------------------------------------------------------------------------------------------
// Reading a person's words

export interface EditReading {
  readonly edits: readonly PlanEdit[];
  /** What was read from each part of the request, in words. */
  readonly read: readonly string[];
  /** The parts of the request not understood, each with why. */
  readonly unread: readonly string[];
}

const NUM_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
];
const N = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|a\s+week|a\s+fortnight)`;
const countOf = (w: string): number => {
  const s = w.toLowerCase().replace(/\s+/g, ' ');
  if (/^\d+$/.test(s)) return Number(s);
  if (s === 'a week') return 7;
  if (s === 'a fortnight') return 14;
  return NUM_WORDS.indexOf(s);
};

/** The words a request is split into: one change each. */
const VERB = String.raw`(?:also\s+)?(?:skip|exclude|leave|drop|ignore|omit|remove|include|add|bring|put|only|just|keep|send|run|stop|don['’]?t|do\s+not|never|attach|change|set|make|update|wait|follow|remind|sort|order|rank|draft|limit|cancel|turn|no)\b`;
function clausesOf(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .split(new RegExp(String.raw`[;\n]+|\.\s+(?=[A-Za-z])|,?\s+(?:and\s+)?then\s+|,\s*(?=${VERB})|,?\s+and\s+(?=${VERB})`, 'i'))
    .map((x) =>
      x
        .trim()
        .replace(/[.!]+$/, '')
        .trim(),
    )
    .filter((x) => x.length > 0);
}

/**
 * Words that name rows in general ("the Pune ones", "anyone in Pune") and say nothing about which. Words of the plan's own column
 * and list names are dropped as well ("the Pune branch" when a column is called Branch), so no business's nouns are written here.
 */
const GENERIC = new Set(
  'the any all our their those these them anyone anybody everyone everybody anything nobody rows row records record entries entry ones one items item people person from in at for of with based located again too as well'.split(
    ' ',
  ),
);

interface ValueHit {
  readonly column: string;
  readonly value: string;
}

/** Text columns' values (as written), keyed by their lower case: what "Pune" can name. */
function valueIndex(b: PlanBatch): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const f of factsOf(b)) {
    if (f.email >= 0.3 || f.number >= 0.6 || f.date >= 0.6) continue;
    const m = new Map<string, string>();
    for (const it of b.items) {
      const v = (it.values[f.header] ?? '').trim();
      if (v !== '' && v.length <= 80) m.set(v.toLowerCase().replace(/\s+/g, ' '), v);
    }
    if (m.size > 0) out.set(f.header, m);
  }
  return out;
}

type Resolved = { readonly hits: readonly ValueHit[] } | { readonly problem: string };

/** The column and value one phrase names ("the Pune branch"), or why it names none or more than one. */
function resolveValue(
  phrase: string,
  index: Map<string, Map<string, string>>,
  clause: string,
  names: ReadonlySet<string>,
): ValueHit | string {
  const words = phrase
    .replace(/["“”‘’']/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '');
  const droppable = (w: string) => GENERIC.has(w.toLowerCase()) || names.has(singular(w.toLowerCase()));
  // the longest span of the phrase that is a value, every word left out of it being a general one
  for (let len = words.length; len >= 1; len--)
    for (let from = 0; from + len <= words.length; from++) {
      if (![...words.slice(0, from), ...words.slice(from + len)].every(droppable)) continue;
      const span = words
        .slice(from, from + len)
        .join(' ')
        .toLowerCase()
        .replace(/[,.;:!?]+$/, '');
      const hits = [...index.entries()].filter(([, m]) => m.has(span)).map(([h, m]) => ({ column: h, value: m.get(span)! }));
      if (hits.length === 0) continue;
      if (hits.length === 1) return hits[0]!;
      const said = new Set(wordsOfGoal(clause));
      const scored = hits.map((x) => ({ x, n: wordsOfGoal(x.column).filter((w) => said.has(w)).length })).sort((a, b) => b.n - a.n);
      if (scored[0]!.n > scored[1]!.n) return scored[0]!.x;
      return `${q(hits[0]!.value)} is in ${hits.map((x) => q(x.column)).join(' and ')}: say which, for example “skip rows where ${hits[0]!.column} is ${hits[0]!.value}”`;
    }
  return `no row has ${q(words.join(' '))} today`;
}

/** One value, or several ("Pune and Nagpur"), each a value of a column. */
function resolveValues(phrase: string, index: Map<string, Map<string, string>>, clause: string, names: ReadonlySet<string>): Resolved {
  const one = resolveValue(phrase, index, clause, names);
  if (typeof one !== 'string') return { hits: [one] };
  const parts = phrase.split(/\s*(?:,|&|\/|\band\b|\bor\b|\bnor\b)\s*/i).filter((p) => p.trim() !== '');
  if (parts.length < 2) return { problem: one };
  const hits: ValueHit[] = [];
  for (const p of parts) {
    const h = resolveValue(p, index, clause, names);
    if (typeof h === 'string') return { problem: h };
    hits.push(h);
  }
  return { hits };
}

const VALUE_TESTS: readonly FilterTest[] = ['equals', 'not_equals', 'contains'];
/** The opposite of a condition, for "skip rows where …"; undefined when there is none. */
function inverse(f: PlanFilter): PlanFilter | undefined {
  const flip: Partial<Record<FilterTest, FilterTest>> = {
    equals: 'not_equals',
    not_equals: 'equals',
    above: 'at_most',
    at_most: 'above',
    below: 'at_least',
    at_least: 'below',
    empty: 'not_empty',
    not_empty: 'empty',
    date_before: 'date_after',
    date_after: 'date_before',
  };
  const t = flip[f.test];
  if (t === undefined) return undefined;
  // "skip anything before 1 March": keep 1 March itself (after the day before)
  if (f.test === 'date_before' || f.test === 'date_after') {
    const d = new Date(`${String(f.value)}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + (f.test === 'date_before' ? -1 : 1));
    return { column: f.column, test: t, value: d.toISOString().slice(0, 10) };
  }
  return { ...f, test: t };
}

/** Conditions that hold the same kind of limit on a column: a new one of the kind replaces the old. */
const FAMILY: Readonly<Record<FilterTest, string>> = {
  above: 'low',
  at_least: 'low',
  below: 'high',
  at_most: 'high',
  equals: 'equals',
  not_equals: 'not_equals',
  contains: 'contains',
  empty: 'filled',
  not_empty: 'filled',
  date_past: 'date_past',
  date_within: 'date_within',
  date_older_than: 'date_older_than',
  date_before: 'date_before',
  date_after: 'date_after',
};

/**
 * Reads a request to change a plan ("skip the Pune branch and send on Mondays") into edits. Every part is read or listed as not
 * understood, with why; a part is never half read.
 */
export async function readPlanEdit(instruction: string, plan: BoundPlan, c: EditContext): Promise<EditReading> {
  const edits: PlanEdit[] = [];
  // one edit read twice ("don't send them, just draft") is one edit
  const add = (x: PlanEdit) => {
    if (!edits.some((e) => JSON.stringify(e) === JSON.stringify(x))) edits.push(x);
  };
  const read: string[] = [];
  const unread: string[] = [];
  // every row the plan reads, before any condition: what its values can name
  const unfiltered: BoundPlan = { ...plan, stages: plan.stages.filter((s) => s.op !== 'filter' && s.op !== 'sort') };
  const all = await executePlan(unfiltered, c.ws, { today: c.today, judgeLimit: 0 });
  const end = await executePlan(plan, c.ws, { today: c.today, judgeLimit: 0 });
  if ('problem' in all || 'problem' in end) return { edits: [], read: [], unread: ['the workflow’s documents could not be read'] };
  const index = valueIndex(all);
  const facts = factsOf(all);
  // the words of the plan's own column and list names: "the Pune branch", "Pune's customers", when those are its names
  const names = new Set(
    [...all.headers, ...plan.stages.flatMap((s) => (s.op === 'records' || s.op === 'combine' || s.op === 'lookup' ? [s.label] : []))]
      .flatMap((n) => n.toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((w) => w.length > 0)
      .map(singular),
  );
  const filters = plan.stages
    .map((s, at) => ({ s, at }))
    .filter((x): x is { s: Extract<Stage, { op: 'filter' }>; at: number } => x.s.op === 'filter');
  const removed = new Set<number>();
  const columnNamed = (text: string): string | undefined => {
    const said = new Set(wordsOfGoal(text));
    const exact = all.headers.find((h) => text.toLowerCase().includes(h.toLowerCase()));
    if (exact !== undefined) return exact;
    return all.headers
      .map((h) => ({ h, n: wordsOfGoal(h).filter((w) => said.has(w)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n)[0]?.h;
  };
  /** A condition to add: one of the same kind on the column is changed instead; value conditions on the column it overrides go. */
  const keep = (f: PlanFilter, why: string) => {
    if (filters.some((x) => !removed.has(x.at) && JSON.stringify(stripOp(x.s)) === JSON.stringify(f))) {
      unread.push(`${why}: the workflow already keeps only rows ${filterWords(f)}`);
      return;
    }
    const sameKind = filters.find(
      (x) => !removed.has(x.at) && x.s.column === f.column && FAMILY[x.s.test] === FAMILY[f.test] && f.test !== 'not_equals',
    );
    if (f.test === 'equals')
      for (const x of filters)
        if (!removed.has(x.at) && x.s.column === f.column && VALUE_TESTS.includes(x.s.test) && x !== sameKind) {
          removed.add(x.at);
          add({ op: 'remove_step', at: x.at });
        }
    if (f.test === 'not_equals') {
      const only = filters.find((x) => !removed.has(x.at) && x.s.column === f.column && x.s.test === 'equals');
      if (only !== undefined && String(only.s.value).toLowerCase() !== String(f.value).toLowerCase()) {
        unread.push(`${why}: the workflow already keeps only rows ${filterWords(only.s)}`);
        return;
      }
      if (only !== undefined) {
        removed.add(only.at);
        add({ op: 'remove_step', at: only.at });
      }
    }
    if (sameKind !== undefined) {
      removed.add(sameKind.at);
      add({ op: 'change_filter', at: sameKind.at, filter: f });
      read.push(`${why}: rows ${filterWords(f)}, instead of rows ${filterWords(sameKind.s)}`);
    } else {
      add({ op: 'add_filter', filter: f });
      read.push(`${why}: keep only rows ${filterWords(f)}`);
    }
  };
  const tz = plan.triggers?.schedule?.timezone ?? c.timezone;

  for (const clause of clausesOf(instruction).slice(0, MAX_PLAN_EDITS)) {
    const said = q(clause);
    const l = clause.toLowerCase();
    let m: RegExpExecArray | null;
    // reminders to those who do not reply
    if (
      /\b(?:no|remove|drop|stop|cancel|delete|without|turn\s+off|skip)\s+(?:the\s+|any\s+)?(?:follow[\s-]?ups?|reminders?)\b|\b(?:don['’]?t|do\s+not|never)\s+(?:send\s+(?:a\s+|any\s+)?)?(?:follow[\s-]?up|remind)/i.test(
        clause,
      )
    ) {
      add({ op: 'follow_up', followUp: null });
      read.push(`${said}: no reminder to those who do not reply`);
      continue;
    }
    if (
      (m = new RegExp(
        String.raw`\b(?:follow[\s-]?up|remind|chase)\b[^.]*?\b(?:after|in|within)\s+${N}\s*(working\s+|business\s+|work\s+)?(?:days?)?\b`,
        'i',
      ).exec(clause)) !== null
    ) {
      const n = countOf(m[1]!);
      const working = m[2] !== undefined;
      add({ op: 'follow_up', followUp: working ? { workingDays: n } : { days: n } });
      read.push(`${said}: remind those who have not replied after ${n} ${working ? 'working ' : ''}day${n === 1 ? '' : 's'}`);
      continue;
    }
    // waiting before sending
    if (
      /\b(?:send|go)\s+(?:them\s+|it\s+)?(?:right\s+away|immediately|straight\s+away|at\s+once|as\s+soon\s+as)\b|\b(?:no|remove\s+the|drop\s+the|without\s+(?:the\s+|a\s+|any\s+)?)\s*wait(?:ing)?\b|\b(?:don['’]?t|do\s+not)\s+wait\b/i.test(
        clause,
      )
    ) {
      add({ op: 'wait', wait: null });
      read.push(`${said}: send as soon as a person approves`);
      continue;
    }
    if ((m = new RegExp(String.raw`\bwait\s+(?:for\s+)?${N}\s+(working\s+|business\s+|work\s+)?days?\b`, 'i').exec(clause)) !== null) {
      const n = countOf(m[1]!);
      const working = m[2] !== undefined;
      add({ op: 'wait', wait: working ? { workingDays: n } : { days: n } });
      read.push(`${said}: wait ${n} ${working ? 'working ' : ''}day${n === 1 ? '' : 's'} after approval before sending`);
      continue;
    }
    // when it runs
    if (
      /\b(?:stop|remove|cancel|drop|delete|turn\s+off|no)\s+(?:the\s+)?(?:schedule|scheduled\s+runs?|automatic\s+runs?|timer)\b|\bonly\s+when\s+(?:i|we|someone|somebody)\s+(?:run|start)s?\s+it\b|\b(?:don['’]?t|do\s+not|never)\s+run\s+(?:it\s+)?(?:automatically|on\s+(?:its|a)\s+(?:own|schedule)|by\s+itself)\b|\bmanually\b/i.test(
        clause,
      )
    ) {
      add({ op: 'schedule', schedule: null });
      read.push(`${said}: run only when someone runs it`);
      continue;
    }
    const sch = scheduleIn(clause, tz);
    if (sch !== undefined) {
      add({ op: 'schedule', schedule: sch });
      read.push(`${said}: run ${scheduleWords(sch)}`);
      continue;
    }
    if ((m = /^(?:(?:run|send)\s+(?:it\s+|them\s+)?)?at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:instead)?$/i.exec(clause)) !== null) {
      const was = plan.triggers?.schedule;
      if (was === undefined || was.every === 'hour') {
        unread.push(`${said}: the workflow has no daily, weekly or monthly schedule to move; say when, for example “every Monday at 9”`);
        continue;
      }
      let h = Number(m[1]);
      if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12;
      if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0;
      if (h > 23) {
        unread.push(`${said}: that is not a time of day`);
        continue;
      }
      const at = `${String(h).padStart(2, '0')}:${m[2] ?? '00'}`;
      const moved = { ...was, at };
      add({ op: 'schedule', schedule: moved });
      read.push(`${said}: run ${scheduleWords(moved)}`);
      continue;
    }
    // sending
    if (
      /\b(?:don['’]?t|do\s+not|never)\s+send\b(?!\s+(?:\w+\s+)?(?:to|for)\b)|\b(?:just|only)\s+draft\b|\bdrafts?\s+only\b|\bkeep\s+(?:them\s+|it\s+|the\s+e-?mails?\s+)?as\s+drafts?\b/i.test(
        clause,
      )
    ) {
      add({ op: 'sending', send: false });
      read.push(`${said}: keep the emails as drafts; nothing is sent`);
      continue;
    }
    if (
      /^(?:please\s+)?(?:actually\s+|do\s+)?send\s+(?:them|it|the\s+e-?mails?|the\s+messages?)(?:\s+(?:out|too))?(?:\s+(?:after|once|when)\s+(?:i\s+|we\s+|someone\s+|a\s+person\s+)?approv\w*(?:\s+them|\s+it)?)?$/i.test(
        clause,
      )
    ) {
      add({ op: 'sending', send: true });
      read.push(`${said}: send the emails once a person approves them`);
      continue;
    }
    // attachments
    if (
      /\b(?:don['’]?t|do\s+not|no|without|stop)\s+(?:attach\w*|attachments?|(?:the\s+)?files?\s+attached)\b|\bremove\s+the\s+(?:attachments?|files?)\b/i.test(
        clause,
      )
    ) {
      add({ op: 'attach', attach: false });
      read.push(`${said}: send the emails without files`);
      continue;
    }
    if (
      /^(?:please\s+)?(?:attach|include)\s+(?:the\s+|their\s+|its\s+|each\s+row['’]s\s+)?(?:files?|documents?|attachments?|pdfs?|papers?)\b|\bwith\s+(?:the\s+|their\s+)?files?\s+attached\b/i.test(
        clause,
      )
    ) {
      add({ op: 'attach', attach: true });
      read.push(`${said}: attach each row’s files`);
      continue;
    }
    // wording
    if (
      (m = /\b(?:change|set|make|update)\s+the\s+(?:e-?mail['’]?s?\s+)?subject(?:\s+line)?\s+(?:to|as|into)\s*:?\s*(.+)$/i.exec(clause)) !==
        null ||
      (m = /^subject\s*[:=]\s*(.+)$/i.exec(clause)) !== null
    ) {
      const subject = m[1]!
        .trim()
        .replace(/^["“‘']|["”’']$/g, '')
        .trim();
      if (subject === '' || subject.length > 200) {
        unread.push(`${said}: a subject is 1 to 200 characters`);
        continue;
      }
      add({ op: 'wording', subject });
      read.push(`${said}: the subject becomes ${q(subject)}`);
      continue;
    }
    // order
    if (
      (m =
        /\b(?:sort|order|rank)\s+(?:them\s+|it\s+|the\s+rows?\s+)?by\s+(?:the\s+)?(.+?)(?:,?\s+(largest|biggest|highest|most|newest|latest|smallest|lowest|least|oldest|earliest)\s+first|\s+(descending|ascending|desc|asc))?$/i.exec(
          clause,
        )) !== null
    ) {
      const col = columnNamed(m[1]!);
      if (col === undefined) {
        unread.push(`${said}: the rows have no column ${q(m[1]!)}`);
        continue;
      }
      const dir = (m[2] ?? m[3] ?? 'largest').toLowerCase();
      const descending = /^(?:largest|biggest|highest|most|newest|latest|descending|desc)$/.test(dir);
      const limit = plan.stages.find((s): s is Extract<Stage, { op: 'sort' }> => s.op === 'sort')?.limit;
      add({ op: 'sort', column: col, descending, ...(limit !== undefined ? { limit } : {}) });
      read.push(`${said}: order by ${q(col)}, ${descending ? 'largest' : 'smallest'} first`);
      continue;
    }
    if (
      (m = /\b(?:only\s+)?(?:the\s+)?(top|first|bottom|last)\s+(\d{1,4})(?:\s+\w+)?(?:\s+by\s+(?:the\s+)?(.+))?$/i.exec(clause)) !== null
    ) {
      const sort = plan.stages.find((s): s is Extract<Stage, { op: 'sort' }> => s.op === 'sort');
      const col = m[3] !== undefined ? columnNamed(m[3]) : sort?.column;
      if (col === undefined) {
        unread.push(`${said}: say what to order by, for example “the top 10 by Amount”`);
        continue;
      }
      const limit = Number(m[2]);
      const descending = /^(?:top|first)$/i.test(m[1]!) ? (sort !== undefined && m[3] === undefined ? sort.descending : true) : false;
      add({ op: 'sort', column: col, descending, limit });
      read.push(`${said}: order by ${q(col)}, ${descending ? 'largest' : 'smallest'} first, and keep the first ${limit}`);
      continue;
    }
    if (/\b(?:remove|drop|delete|lift|no)\s+(?:the\s+)?limit\b|\bkeep\s+(?:all|every)\s+(?:the\s+)?rows\b/i.test(clause)) {
      const sort = plan.stages.find((s): s is Extract<Stage, { op: 'sort' }> => s.op === 'sort');
      if (sort?.limit === undefined) {
        unread.push(`${said}: the workflow keeps every row it finds`);
        continue;
      }
      add({ op: 'sort', column: sort.column, descending: sort.descending });
      read.push(`${said}: keep every row, not only the first ${sort.limit}`);
      continue;
    }
    if (/\b(?:remove|drop|delete|stop|no)\s+(?:the\s+)?(?:sorting|ordering|order)\b/i.test(clause)) {
      const at = plan.stages.findIndex((s) => s.op === 'sort');
      if (at < 0) {
        unread.push(`${said}: the workflow does not order its rows`);
        continue;
      }
      add({ op: 'remove_step', at });
      read.push(`${said}: keep the rows in the order the list has them`);
      continue;
    }
    // removing a condition
    if (
      (m =
        /\b(?:remove|drop|delete|take\s+out|get\s+rid\s+of|forget|lift)\s+(?:the\s+)?(?:condition|filter|rule|limit)s?\s+(?:on|about|for|of)\s+(?:the\s+)?(.+)$/i.exec(
          clause,
        )) !== null ||
      (m = /\b(?:remove|drop|delete|lift)\s+the\s+(.+?)\s+(?:condition|filter|rule|limit)s?\b/i.exec(clause)) !== null
    ) {
      const col = columnNamed(m[1]!);
      const on = filters.filter((x) => !removed.has(x.at) && x.s.column === col);
      if (col === undefined || on.length === 0) {
        unread.push(`${said}: the workflow has no condition on ${q(m[1]!)}`);
        continue;
      }
      for (const x of on) {
        removed.add(x.at);
        add({ op: 'remove_step', at: x.at });
      }
      read.push(`${said}: no longer keep only rows ${on.map((x) => filterWords(x.s)).join(', or ')}`);
      continue;
    }
    // including rows again
    if (
      (m =
        /^(?:please\s+)?(?:include|add\s+back|bring\s+back|put\s+back|stop\s+(?:skipping|excluding|leaving\s+out|ignoring)|(?:don['’]?t|do\s+not)\s+(?:skip|exclude|leave\s+out|ignore))\s+(?:the\s+)?(.+?)$/i.exec(
          clause,
        )) !== null
    ) {
      const what = m[1]!.replace(/\s+(?:again|too|as\s+well)$/i, '').trim();
      if (/^(?:everyone|everybody|everything|all(?:\s+(?:of\s+)?(?:them|the\s+rows|rows|records))?|every\s+row)$/i.test(what)) {
        const value = filters.filter((x) => !removed.has(x.at) && VALUE_TESTS.includes(x.s.test));
        if (value.length === 0) {
          unread.push(`${said}: the workflow does not leave anyone out by a value`);
          continue;
        }
        for (const x of value) {
          removed.add(x.at);
          add({ op: 'remove_step', at: x.at });
        }
        read.push(`${said}: no longer keep only rows ${value.map((x) => filterWords(x.s)).join(', or ')}`);
        continue;
      }
      const r = resolveValues(what, index, clause, names);
      if ('problem' in r) {
        unread.push(`${said}: ${r.problem}`);
        continue;
      }
      for (const h of r.hits) {
        const skip = filters.find(
          (x) =>
            !removed.has(x.at) &&
            x.s.column === h.column &&
            x.s.test === 'not_equals' &&
            String(x.s.value).toLowerCase() === h.value.toLowerCase(),
        );
        if (skip !== undefined) {
          removed.add(skip.at);
          add({ op: 'remove_step', at: skip.at });
          read.push(`${said}: no longer leave out rows whose ${q(h.column)} is ${q(h.value)}`);
          continue;
        }
        const only = filters.find((x) => !removed.has(x.at) && x.s.column === h.column && x.s.test === 'equals');
        unread.push(
          only !== undefined
            ? `${said}: the workflow keeps only rows ${filterWords(only.s)}; a condition keeps one value, so say “only ${h.value}” or remove the condition on ${h.column}`
            : `${said}: rows whose ${q(h.column)} is ${q(h.value)} are not left out`,
        );
      }
      continue;
    }
    // leaving rows out: "skip the Pune branch", "except Pune", "skip rows where Status is Closed", "skip anything under 500"
    if (
      (m =
        /^(?:please\s+)?(?:skip|exclude|leave\s+out|ignore|drop|omit|remove|(?:don['’]?t|do\s+not|never)\s+(?:include|send\s+(?:\w+\s+)?(?:to|for)|e-?mail|contact|write\s+to)|nothing\s+(?:for|to)|no\s+e-?mails?\s+(?:to|for)|except(?:\s+for)?|but\s+not|without)\s+(.+)$/i.exec(
          clause,
        )) !== null
    ) {
      const what = m[1]!.trim();
      const conditions = filtersIn(`only ${what}`, facts);
      if (
        /\b(?:where|whose|with|over|above|under|below|more|less|at\s+least|at\s+most|older|newer|before|after|between)\b/i.test(what) &&
        conditions.length > 0
      ) {
        const flipped = conditions.map((f) => ({ f, inv: inverse(f) }));
        const bad = flipped.find((x) => x.inv === undefined);
        if (bad !== undefined) {
          unread.push(`${said}: XO cannot leave out rows ${filterWords(bad.f)} with one condition; say which rows to keep instead`);
          continue;
        }
        for (const x of flipped) keep(x.inv!, said);
        continue;
      }
      const r = resolveValues(
        what.replace(/^(?:rows?|records?|entries|anything|everyone|those|ones)\s+(?:from|in|at|for|of)\s+/i, ''),
        index,
        clause,
        names,
      );
      if ('problem' in r) {
        unread.push(`${said}: ${r.problem}`);
        continue;
      }
      for (const h of r.hits) keep({ column: h.column, test: 'not_equals', value: h.value }, said);
      continue;
    }
    // keeping only some rows: "only Mumbai", "only those over 50,000", "just the ones in Pune"
    if (
      (m = /^(?:please\s+)?(?:only|just)\s+(?:for\s+|include\s+|keep\s+|send\s+(?:to|for)\s+|e-?mail\s+)?(.+)$/i.exec(clause)) !== null ||
      (m = /^(?:keep|limit\s+(?:it|this|them|the\s+rows)\s+to)\s+(?:only\s+)?(.+)$/i.exec(clause)) !== null
    ) {
      const what = m[1]!.trim();
      const conditions = filtersIn(`only ${what}`, facts);
      if (conditions.length > 0) {
        for (const f of conditions) keep(f, said);
        continue;
      }
      const r = resolveValues(
        what.replace(/^(?:(?:the\s+)?(?:rows?|records?|entries|ones|those)\s+)?(?:from|in|at|for|of)\s+/i, ''),
        index,
        clause,
        names,
      );
      if ('problem' in r) {
        unread.push(`${said}: ${r.problem}`);
        continue;
      }
      if (r.hits.length > 1) {
        unread.push(
          `${said}: a condition keeps the rows of one value; say one (“only ${r.hits[0]!.value}”), or leave the others out (“skip …”)`,
        );
        continue;
      }
      keep({ column: r.hits[0]!.column, test: 'equals', value: r.hits[0]!.value }, said);
      continue;
    }
    // any other condition the words state: "where Status is Open", "over 50,000 instead", "older than 30 days"
    const conditions = filtersIn(clause, facts);
    if (conditions.length > 0 && !/^(?:what|why|how|can|could|is|are|does|do)\b/i.test(l)) {
      for (const f of conditions) keep(f, said);
      continue;
    }
    unread.push(`${said}: XO did not understand this change`);
  }
  return { edits, read, unread };
}

// ---------------------------------------------------------------------------------------------------------------------------
// What changed

export interface PlanChange {
  readonly kind: 'added' | 'removed' | 'changed';
  readonly part: 'step' | 'email' | 'schedule' | 'wait' | 'follow_up' | 'other';
  readonly what: string;
  readonly before?: string;
  readonly after?: string;
}

/** A step in a few words (the conditions, orders and duplicates steps an edit can touch, and the rest briefly). */
export function stageWords(s: Stage): string {
  switch (s.op) {
    case 'filter':
      return `Keep only rows ${filterWords(s)}`;
    case 'sort':
      return `Order by ${q(s.column)}, ${s.descending ? 'largest' : 'smallest'} first${s.limit !== undefined ? `, and keep the first ${s.limit}` : ''}`;
    case 'dedupe':
      return `Keep one row per ${s.columns.map(q).join(', ')}`;
    case 'records':
      return `Read the rows of ${q(s.label)}`;
    case 'documents':
      return 'Take the workspace’s documents, one row per document';
    case 'combine':
      return `Add the rows of ${q(s.label)}`;
    case 'lookup':
      return `Bring in ${s.columns.map(q).join(', ')} from ${q(s.label)}`;
    case 'compute':
      return `Add the column ${q(s.column)}`;
    case 'group':
      return `One row per ${s.by.map(q).join(', ')}`;
    case 'match_files':
      return 'Find each row’s own files';
    case 'check_files':
      return `Check each row has ${s.kinds.map((k) => q(k.label)).join(', ')}`;
    case 'judge':
      return `The workspace’s model fills ${s.into.map(q).join(', ')}`;
  }
}

/** What differs between two versions of a plan, in words: each step added, removed or changed, the email, when it runs. */
export function planChanges(before: BoundPlan, after: BoundPlan): PlanChange[] {
  const out: PlanChange[] = [];
  // steps: the longest run in common kept, the rest removed or added (a condition on the same column changed)
  const a = before.stages.map((s) => JSON.stringify(s));
  const b = after.stages.map((s) => JSON.stringify(s));
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const removed: Stage[] = [];
  const added: Stage[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++;
      j++;
    } else if (j < b.length && (i >= a.length || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) added.push(after.stages[j++]!);
    else removed.push(before.stages[i++]!);
  }
  // a condition of the same kind on the same column (not one of several values left out), or the order, changed in place
  const pairs = (r: Stage, x: Stage) =>
    (r.op === 'sort' && x.op === 'sort') ||
    (r.op === 'filter' && x.op === 'filter' && r.column === x.column && FAMILY[r.test] === FAMILY[x.test] && r.test !== 'not_equals');
  for (const r of removed) {
    const k = added.findIndex((x) => pairs(r, x));
    if (k >= 0) {
      const x = added.splice(k, 1)[0]!;
      out.push({ kind: 'changed', part: 'step', what: 'A step changed', before: stageWords(r), after: stageWords(x) });
    } else out.push({ kind: 'removed', part: 'step', what: stageWords(r) });
  }
  for (const x of added) out.push({ kind: 'added', part: 'step', what: stageWords(x) });

  const m0 = before.message;
  const m1 = after.message;
  if (m0 !== undefined && m1 !== undefined) {
    if (m0.send !== m1.send)
      out.push({
        kind: 'changed',
        part: 'email',
        what: 'Sending',
        before: m0.send ? 'sends the emails once a person approves them' : 'keeps the emails as drafts',
        after: m1.send ? 'sends the emails once a person approves them' : 'keeps the emails as drafts: nothing is sent',
      });
    if (m0.attach !== m1.attach)
      out.push({
        kind: 'changed',
        part: 'email',
        what: 'Files',
        before: m0.attach ? 'each row’s files attached' : 'no files',
        after: m1.attach ? 'each row’s files attached' : 'no files',
      });
    if (m0.subject !== m1.subject) out.push({ kind: 'changed', part: 'email', what: 'Subject', before: m0.subject, after: m1.subject });
    if (m0.body !== m1.body) out.push({ kind: 'changed', part: 'email', what: 'Wording', before: m0.body, after: m1.body });
    if (m0.to !== m1.to || m0.groupBy !== m1.groupBy)
      out.push({ kind: 'changed', part: 'email', what: 'Who the emails go to', before: m0.to, after: m1.to });
  } else if (m0 !== m1) out.push({ kind: m1 === undefined ? 'removed' : 'added', part: 'email', what: 'The emails' });

  const s0 = before.triggers?.schedule;
  const s1 = after.triggers?.schedule;
  if (JSON.stringify(s0) !== JSON.stringify(s1))
    out.push({
      kind: s0 === undefined ? 'added' : s1 === undefined ? 'removed' : 'changed',
      part: 'schedule',
      what: 'When it runs on its own',
      before: s0 !== undefined ? scheduleWords(s0) : 'only when someone runs it',
      after: s1 !== undefined ? scheduleWords(s1) : 'only when someone runs it',
    });
  if (JSON.stringify(before.wait) !== JSON.stringify(after.wait))
    out.push({
      kind: before.wait === undefined ? 'added' : after.wait === undefined ? 'removed' : 'changed',
      part: 'wait',
      what: 'The wait before sending',
      before: before.wait !== undefined ? waitWords(before.wait) : 'none: it sends once approved',
      after: after.wait !== undefined ? waitWords(after.wait) : 'none: it sends once approved',
    });
  if (JSON.stringify(before.followUp) !== JSON.stringify(after.followUp))
    out.push({
      kind: before.followUp === undefined ? 'added' : after.followUp === undefined ? 'removed' : 'changed',
      part: 'follow_up',
      what: 'The reminder to those who do not reply',
      before: before.followUp !== undefined ? `after ${followUpWords(before.followUp)}` : 'none',
      after: after.followUp !== undefined ? `after ${followUpWords(after.followUp)}` : 'none',
    });
  for (const k of ['alert', 'destination', 'filing', 'report'] as const)
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k]))
      out.push({ kind: before[k] === undefined ? 'added' : after[k] === undefined ? 'removed' : 'changed', part: 'other', what: k });
  return out;
}

export interface RowChanges {
  /** Rows it works on today, before and after. */
  readonly before: number;
  readonly after: number;
  /** Rows no longer worked on today, and rows worked on now that were not, with up to five names of each. */
  readonly left: number;
  readonly added: number;
  readonly leftExamples: readonly string[];
  readonly addedExamples: readonly string[];
  /** Emails it would draft today, before and after (when it drafts any). */
  readonly emails?: { readonly before: number; readonly after: number };
}

/** How today's rows differ between two versions: rows compared by the columns both have, named by the column that names a row. */
export function rowChanges(before: PlanBatch, after: PlanBatch): RowChanges {
  const common = before.headers.filter((h) => after.headers.includes(h));
  const keyOf = (it: PlanBatch['items'][number]) => JSON.stringify(common.map((h) => it.values[h] ?? ''));
  const label =
    labelColumn(
      common.map((h) =>
        factOf(
          h,
          [...before.items, ...after.items].map((i) => i.values[h] ?? ''),
        ),
      ),
    ) ?? common[0];
  const nameOf = (it: PlanBatch['items'][number]) => (label !== undefined ? (it.values[label] ?? '').slice(0, 80) : '');
  const inAfter = new Set(after.items.map(keyOf));
  const inBefore = new Set(before.items.map(keyOf));
  const left = before.items.filter((it) => !inAfter.has(keyOf(it)));
  const added = after.items.filter((it) => !inBefore.has(keyOf(it)));
  const drafts = before.messages.length > 0 || after.messages.length > 0;
  return {
    before: before.items.length,
    after: after.items.length,
    left: left.length,
    added: added.length,
    leftExamples: left
      .slice(0, 5)
      .map(nameOf)
      .filter((x) => x !== ''),
    addedExamples: added
      .slice(0, 5)
      .map(nameOf)
      .filter((x) => x !== ''),
    ...(drafts ? { emails: { before: before.messages.length, after: after.messages.length } } : {}),
  };
}
