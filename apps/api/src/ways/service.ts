/**
 * ADR 0133 — what a person wants, held against what is here, and the ways to get there. The words are read without a model, or by the
 * workspace's model, which sees headings and never a row; either way every part is checked against the list, each way is tried on today's
 * rows, and what was chosen and how it went counts the next time.
 *
 *   ways/chosen.json    what was chosen for which list, the latest 400: an act, a layout, a workflow, never a row
 */
import { ErrorCode, XoError } from '@xo/errors';
import {
  columnFacts,
  scheduleProblem,
  type Dataset,
  type FilterTest,
  type PlanFilter,
  type PlanProposal,
  type PlanWorkspace,
  type Schedule,
} from '@xo/understanding';
import {
  checkWant,
  columnsOf,
  condWords,
  messageOf,
  proposalOf,
  readWant,
  rowsOfWant,
  sentenceOf,
  WANT_LIMITS,
  waysFor,
  whenWords,
  type Act,
  type Channel,
  type ColumnChoice,
  type Cond,
  type Message,
  type Past,
  type ReadWant,
  type Rows,
  type Want,
  type Way,
  type When,
  topWords,
} from '@xo/ways';
import { workspaceMeans } from '../capabilities/means.js';
import { listDestinations } from '../goals/destinations.js';
import { planMembers } from '../goals/members.js';
import { goalOutcome } from '../goals/outcome.js';
import { recentRuns } from '../goals/runs.js';
import { planWorkspace } from '../goals/workspace-view.js';
import { workspaceOrganisation } from '../organisation/organisation.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { daysOurWay } from '../drafts/writing.js';
import { readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const today = (now: Date) => now.toISOString().slice(0, 10);

/** The lists, files, people and places of the workspace, as every plan is held against them. */
export async function worldOf(c: Where, by: string): Promise<PlanWorkspace> {
  const [base, members, destinations] = await Promise.all([
    planWorkspace(c.workspace, c.dataConfig),
    planMembers(c.workspace, by),
    listDestinations(c).catch(() => []),
  ]);
  const organisation = (await workspaceOrganisation(c.workspace, c.dataConfig, { ws: { ...base, members }, members })).model;
  return { ...base, members, organisation, destinations: destinations.map((d) => ({ id: d.destinationId, name: d.name, kind: d.kind })) };
}

/** What a person sees: their want in parts they can change, and the ways to it. */
export interface WaysShown {
  readonly asked: string;
  readonly want?: Want;
  readonly list?: { readonly id: string; readonly name: string };
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly columns: readonly ColumnChoice[];
  readonly words: { readonly where: readonly string[]; readonly when: string; readonly top?: string };
  readonly rows?: Rows;
  readonly ways: readonly Way[];
  readonly message?: Message;
  readonly unused: readonly string[];
  readonly lost?: true;
  readonly gap?: string;
  /** Somebody named to be written to, whose address this list does not hold. */
  readonly noAddress?: string;
  readonly channel?: Channel;
  readonly byModel?: true;
}
const listsOf = (ws: PlanWorkspace) => ws.datasets.slice(0, 40).map((d) => ({ id: d.id, name: d.label }));

interface Chosen {
  readonly act: Act;
  /** The layout of the list, so that a newer file of the same kind counts as the same list. */
  readonly layout: string;
  readonly at: string;
  readonly by: string;
  readonly workflowId?: string;
}
interface ChosenDoc {
  readonly schema: 'xo.ways-chosen.v1';
  readonly chosen: readonly Chosen[];
}
const CHOSEN = 'ways/chosen.json';
const layoutOf = (d: Dataset) => d.fingerprint.id;
export async function noteChosen(
  c: Where,
  x: { readonly act: Act; readonly layout: string; readonly workflowId?: string },
  by: string,
  now = new Date(),
) {
  await updateDoc<ChosenDoc>(workspaceStateStore(c.workspace, c.dataConfig), c.workspace.workspaceId, CHOSEN, (cur) => ({
    schema: 'xo.ways-chosen.v1',
    chosen: [...(cur?.chosen ?? []), { ...x, by, at: now.toISOString() }].slice(-400),
  }));
}
export const layoutOfWant = (w: Want, ws: PlanWorkspace): string => layoutOf(ws.datasets.find((d) => d.id === w.about)!);

/** What was chosen for lists like this one, and how the workflows made from it went. */
async function pastOf(c: Where, d: Dataset, by: string): Promise<Past> {
  const doc = await readDoc<ChosenDoc>(workspaceStateStore(c.workspace, c.dataConfig), CHOSEN);
  const mine = (doc?.chosen ?? []).filter((x) => x.layout === layoutOf(d));
  const chosen: Partial<Record<Act, number>> = {};
  for (const x of mine) chosen[x.act] = (chosen[x.act] ?? 0) + 1;
  const went: Past['went'][number][] = [];
  const store = constructedWorkflowsStore(c.workspace, c.dataConfig);
  for (const x of mine.filter((y) => y.workflowId !== undefined).slice(-6)) {
    const ctx = { ...c, by };
    const wf = await store.current(x.workflowId!).catch(() => undefined);
    if (wf === undefined) continue;
    for (const r of await recentRuns(ctx, wf.workflowId, 3).catch(() => [])) {
      const o = await goalOutcome(ctx, wf, r.runId).catch(() => undefined);
      // a run that waits for a person has not gone anywhere yet
      if (o !== undefined && o.measure.kind !== 'report' && o.measure.reached > 0)
        went.push({ act: x.act, reached: o.measure.reached, target: o.measure.target });
    }
  }
  return { chosen, went };
}

export async function showWant(
  c: Where,
  ws: PlanWorkspace,
  want: Want,
  by: string,
  o: { readonly asked: string; readonly read?: ReadWant; readonly byModel?: true; readonly now?: Date },
): Promise<WaysShown> {
  const now = o.now ?? new Date();
  const d = ws.datasets.find((x) => x.id === want.about)!;
  const m = await workspaceMeans(c, by);
  const { rows, ways } = await waysFor(
    want,
    ws,
    { sending: m.mailSending !== undefined, destinations: m.destinations.map((x) => ({ id: x.id, name: x.name })), model: m.model },
    today(now),
    { past: await pastOf(c, d, by), ...(o.read !== undefined ? { asked: o.read } : {}) },
  );
  return {
    asked: o.asked,
    want,
    list: { id: d.id, name: d.label },
    lists: listsOf(ws),
    columns: columnsOf(d),
    words: { where: want.where.map(condWords), when: whenWords(want.when), ...(want.top !== undefined ? { top: topWords(want.top) } : {}) },
    rows,
    ways,
    ...(ways.some((w) => w.act === 'reach') ? { message: await daysOurWay(c, messageOf(want, ws, c.workspace.name)) } : {}),
    unused: (o.read?.unused ?? []).slice(0, 8),
    ...(o.read?.lost === true ? { lost: true as const } : {}),
    ...(o.read?.gap !== undefined ? { gap: o.read.gap } : {}),
    ...(o.read?.noAddress !== undefined ? { noAddress: o.read.noAddress } : {}),
    ...(o.read?.channel !== undefined ? { channel: o.read.channel } : {}),
    ...(o.byModel === true ? { byModel: true as const } : {}),
  };
}

/**
 * A request answered with the ways to it, or nothing where it is not about the lists that are here. Without a model a request counts only
 * when its list is named or a condition of its fits; `loose` is for a request a person or the model has already said is of this kind.
 */
export async function askForWays(
  c: Where,
  by: string,
  asked: string,
  o: { readonly timezone?: string; readonly loose?: boolean; readonly about?: string; readonly now?: Date } = {},
): Promise<WaysShown | undefined> {
  const all = await worldOf(c, by);
  const ws = o.about !== undefined ? { ...all, datasets: all.datasets.filter((d) => d.id === o.about) } : all;
  if (ws.datasets.length === 0) return undefined;
  const read = readWant(asked, ws, o.timezone ?? 'UTC', today(o.now ?? new Date()));
  // "who is our landlord?" is a question, not work on a list: it is one only where every word of it was found in the list
  const question =
    /^\s*(?:please\s+)?(?:(?:check|see|find\s+out|tell\s+(?:me|us)|look\s+up)\s+(?:whether|if|why|how)\b|(?:who|whom|whose|which|what|how|where|when|why|is|are|was|were|do|does|did|has|have)\b)/i.test(
      asked,
    );
  const found = read.sure === true && read.unused.length === 0 && read.lost !== true;
  if (question && o.about === undefined && (read.acts.length === 0 || read.acts[0] === 'list') && !found) return undefined;
  if (read.want === undefined && o.about !== undefined)
    return showWant(c, all, { about: o.about, where: [], act: read.acts[0] ?? 'list', when: { kind: 'now' } }, by, { asked, read });
  if (read.want === undefined)
    // which list, is asked only where something is to be done with one
    return o.loose === true && read.acts.length > 0 && read.acts[0] !== 'write' && read.gap === undefined
      ? { asked, lists: read.about ?? listsOf(ws), columns: [], words: { where: [], when: '' }, ways: [], unused: [] }
      : undefined;
  if (read.want.act === 'write') return undefined;
  // work XO has no way for by its words may be a workflow that is here, or one to set up: a model is asked first where there is one
  if (o.loose !== true && o.about === undefined && (read.sure !== true || read.unused.length > 2 || read.gap !== undefined))
    return undefined;
  // two lists fit as well: the person says which, before anything is counted
  if (read.about !== undefined && o.about === undefined && read.sure !== true)
    return read.gap !== undefined
      ? undefined
      : { asked, lists: read.about, columns: [], words: { where: [], when: '' }, ways: [], unused: read.unused };
  return showWant(c, all, read.want, by, { asked, read, ...(o.now !== undefined ? { now: o.now } : {}) });
}

// ---- a want as it comes from outside ----------------------------------------------------------------------------------------------------

const ACTS: readonly Act[] = ['reach', 'list', 'watch', 'aim', 'hand', 'write'];
const obj = (v: unknown, what: string): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : bad(`${what} is an object`);
const str = (v: unknown, what: string, max: number): string =>
  typeof v === 'string' && v.trim() !== '' && v.length <= max ? v : bad(`${what} is up to ${max} characters`);
export function readCond(raw: unknown): Cond {
  const o = obj(raw, 'a condition');
  const extra = Object.keys(o).filter((k) => !['column', 'test', 'value', 'or', 'days', 'than'].includes(k));
  if (extra.length > 0) bad(`a condition: unknown field(s) ${extra.join(', ')}`);
  const value = o['value'];
  if (
    value !== undefined &&
    !(typeof value === 'number' && Number.isFinite(value)) &&
    !(typeof value === 'string' && value.length <= WANT_LIMITS.value)
  )
    bad('a condition holds a number or a short text');
  const or = o['or'];
  if (
    or !== undefined &&
    !(
      Array.isArray(or) &&
      or.length > 0 &&
      or.length <= 20 &&
      or.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= WANT_LIMITS.value)
    )
  )
    bad('a condition holds up to 20 short texts to choose from');
  if (o['days'] !== undefined && !Number.isInteger(o['days'])) bad('days is a whole number');
  return {
    column: str(o['column'], 'the column', 300),
    test: str(o['test'], 'the test', 30) as FilterTest,
    ...(value !== undefined ? { value: value as PlanFilter['value'] & (string | number) } : {}),
    ...(or !== undefined && (or as string[]).length > 1 ? { or: or as string[] } : {}),
    ...(o['days'] !== undefined ? { days: o['days'] as number } : {}),
    ...(o['than'] !== undefined ? { than: str(o['than'], 'the other column', 300) } : {}),
  };
}
export function readWhen(raw: unknown): When {
  const o = obj(raw, 'when');
  if (o['kind'] === 'now' || o['kind'] === 'new') return { kind: o['kind'] };
  if (o['kind'] !== 'every') return bad('when is now, new or every');
  const s = obj(o['schedule'], 'the schedule');
  const schedule = {
    every: s['every'],
    ...(s['at'] !== undefined ? { at: s['at'] } : {}),
    ...(s['weekday'] !== undefined ? { weekday: s['weekday'] } : {}),
    ...(s['day'] !== undefined ? { day: s['day'] } : {}),
    ...(s['working'] === true && s['every'] === 'day' ? { working: true } : {}),
    timezone: typeof s['timezone'] === 'string' ? s['timezone'] : 'UTC',
  } as Schedule;
  const wrong = scheduleProblem(schedule);
  return wrong !== undefined ? bad(wrong) : { kind: 'every', schedule };
}
export function readTop(raw: unknown): NonNullable<Want['top']> {
  const o = obj(raw, 'the first so many');
  return {
    column: str(o['column'], 'the column', 300),
    n: typeof o['n'] === 'number' ? o['n'] : bad('"n" is a number'),
    ...(o['least'] === true ? { least: true as const } : {}),
    ...(o['day'] === true ? { day: true as const } : {}),
  };
}
/** Its shape alone; what it names is held against the lists by `readWantBody`, or when it is counted. */
export function wantShape(raw: unknown): Want {
  const o = obj(raw, 'what is wanted');
  const extra = Object.keys(o).filter((k) => !['about', 'where', 'act', 'when', 'say', 'direction', 'top'].includes(k));
  if (extra.length > 0) bad(`what is wanted: unknown field(s) ${extra.join(', ')}`);
  if (!Array.isArray(o['where'])) bad('"where" is a list of conditions');
  if (!ACTS.includes(o['act'] as Act)) bad(`"act" is one of ${ACTS.join(', ')}`);
  return {
    about: str(o['about'], 'the list', 300),
    where: (o['where'] as unknown[]).slice(0, WANT_LIMITS.conditions + 1).map(readCond),
    act: o['act'] as Act,
    when: o['when'] === undefined ? { kind: 'now' } : readWhen(o['when']),
    ...(o['say'] !== undefined ? { say: str(o['say'], 'what is to be said', WANT_LIMITS.say) } : {}),
    ...(o['direction'] === 'up' || o['direction'] === 'down' ? { direction: o['direction'] } : {}),
    ...(o['top'] !== undefined ? { top: readTop(o['top']) } : {}),
  };
}
export function readWantBody(raw: unknown, ws: PlanWorkspace): Want {
  const want = wantShape(raw);
  const wrong = checkWant(want, ws);
  if (wrong !== undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${wrong.charAt(0).toUpperCase()}${wrong.slice(1)}.`, {
      context: { reason: 'not_here' },
    });
  return want;
}
export function readMessage(raw: unknown): Message | undefined {
  if (raw === undefined) return undefined;
  const o = obj(raw, 'the message');
  return { subject: str(o['subject'], 'the subject', 200).replace(/[\r\n]+/g, ' '), body: str(o['body'], 'the message', 8000) };
}

/** A chosen way as a proposal of steps, for the design every workflow starts as; with the sentence it is kept under. */
export function wayProposal(
  c: Where,
  ws: PlanWorkspace,
  want: Want,
  o: { readonly message?: Message; readonly destination?: string },
): { readonly goal: string; readonly proposal: PlanProposal; readonly layout: string } {
  if (want.act !== 'reach' && want.act !== 'hand' && want.act !== 'list') return bad('this way is no workflow');
  if (want.act === 'hand' && !(ws.destinations ?? []).some((d) => d.id === o.destination)) return bad('no such place to send them to');
  return {
    goal: sentenceOf(want, ws),
    proposal: proposalOf(want, ws, { ...o, ...(c.workspace.name !== undefined ? { sender: c.workspace.name } : {}) }),
    layout: layoutOfWant(want, ws),
  };
}

/** Today's rows of a want, to look at or take along. */
export async function rowsOf(ws: PlanWorkspace, want: Want, most: number, now = new Date()) {
  const b = await rowsOfWant(want, ws, today(now));
  const headers = b?.headers ?? [];
  return {
    headers,
    count: b?.items.length ?? 0,
    rows: (b?.items ?? []).slice(0, most).map((it) => headers.map((h) => it.values[h] ?? '')),
  };
}
/** What tells one row from another, for "another one": its own number where it has one, otherwise everything in it. */
export function rowKeys(d: Dataset, items: readonly { readonly values: Readonly<Record<string, string>>; readonly label: string }[]) {
  const key = columnFacts(d).find(
    (f) => (f.dominant === 'identifier' || f.dominant === 'code') && f.distinct >= 0.95 && f.filled >= 0.95,
  )?.header;
  return items.map((it) => ({
    key: key !== undefined ? (it.values[key] ?? '') : Object.values(it.values).join('\u0001'),
    label: key !== undefined && it.values[key] !== it.label ? `${it.label} (${it.values[key]})` : it.label,
  }));
}
export { sentenceOf, condWords };
