/**
 * ADR 0139 — work on a file somebody dropped: tidied, sorted, joined with another, laid out like another, held against the one before. The
 * request becomes steps from a closed set, and the result is worked out from the file and the steps each time it is looked at: it is never
 * kept as something that could differ from them, and the file that was given is never changed.
 * ADR 0140 — the same for the next file of that shape, written as the one before.
 *
 *   list-jobs/<lj_…>.json       which files, which steps, which are switched off, and what was answered
 *   list-recipes/<lr_…>.json    what is done to every file of a shape, how it was written the last time, and what came of each
 */
import { createHash, randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  compareLists,
  csv,
  excel,
  fromAbove,
  isTidy,
  listOf,
  look,
  readJob,
  sameShape,
  settle,
  sheetNames,
  stepKeys,
  stepWords,
  titleOfJob,
  work,
  type Above,
  type Answers,
  type Compared,
  type Done,
  type Job,
  type List,
  type Looked,
  type Note,
  type Question,
  type Settled,
  type SheetOut,
  type Step,
} from '@xo/list-work';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { AuditActor } from '../audit/audit-entry.js';
import { currentSources, seriesOf } from '../finished/service.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType, type SourceRecord } from '../sources/source.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore } from '../workspace/workspace-context.js';
import type { Where } from '../ways/service.js';
import { LIST_FILES, listsIn } from './lists.js';

export interface JobFile {
  readonly sourceId: string;
  readonly key: string;
  readonly name: string;
}
export interface ListJob {
  readonly schema: 'xo.list-job.v1';
  readonly jobId: string;
  readonly title: string;
  readonly asked: string;
  readonly by: string;
  readonly at: string;
  readonly files: readonly JobFile[];
  readonly job: Job;
  /** How the file before this one was written (ADR 0140). */
  readonly kept?: readonly Step[];
  readonly answers: Answers;
  /** Steps switched off, by their names. */
  readonly off: readonly string[];
  readonly byModel?: true;
  /** The piece of work this one goes on from. */
  readonly after?: string;
  readonly recipeId?: string;
  readonly used?: { readonly at: string; readonly how: 'file' | 'here'; readonly sourceId?: string };
}
export interface RecipeRun {
  readonly at: string;
  readonly sourceId: string;
  readonly file: string;
  readonly jobId: string;
  readonly rows: number;
  readonly cells: number;
  /** What this file has that no file before it had, still to be answered. */
  readonly asks: number;
}
export interface ListRecipe {
  readonly schema: 'xo.list-recipe.v1';
  readonly recipeId: string;
  readonly name: string;
  readonly by: string;
  readonly at: string;
  /** The headings a file is known by. */
  readonly head: readonly string[];
  readonly series: string;
  /** The files brought in or held against, by the place they are kept: the newest is taken. */
  readonly others: readonly { readonly key: string; readonly series: string; readonly sheet: number }[];
  readonly sheet: number;
  readonly key: string;
  readonly job: Job;
  readonly kept: readonly Step[];
  readonly answers: Answers;
  readonly off: readonly string[];
  /** The tidy file takes the place of the one that came, in this workspace. */
  readonly here: boolean;
  readonly seen: readonly string[];
  readonly runs: readonly RecipeRun[];
  readonly ended?: string;
}
export const JOB_LIMITS = { jobs: 400, recipes: 40, runs: 30, table: 100, lists: 6 } as const;

const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const sources = (c: Where) => new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
const JOB = /^lj_[0-9a-f]{20}$/;
const RECIPE = /^lr_[0-9a-f]{20}$/;
const jobKey = (id: string) => {
  if (!JOB.test(id)) throw new NotFoundError('no such piece of work');
  return `list-jobs/${id}.json`;
};
const recipeKey = (id: string) => {
  if (!RECIPE.test(id)) throw new NotFoundError('nothing like that is kept going');
  return `list-recipes/${id}.json`;
};
const id = (p: string) => `${p}_${randomBytes(10).toString('hex')}`;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const dayNo = (now: Date) => Math.floor(now.getTime() / 86_400_000);

// ---- the files --------------------------------------------------------------------------------------------------------------------------

/** The lists of these files: the fullest sheet of each first, then the others. */
export async function listsOf(c: Where, ids: readonly string[]): Promise<readonly { readonly file: JobFile; readonly list: List }[]> {
  const first: { file: JobFile; list: List }[] = [];
  const more: { file: JobFile; list: List }[] = [];
  for (const sourceId of ids) {
    const rec = await sources(c).get(sourceId);
    if (!rec.ok || !LIST_FILES.has(rec.value.extension)) continue;
    const all = [...(await listsIn(c, rec.value))].sort((a, b) => b.rows.length * b.head.length - a.rows.length * a.head.length);
    all.forEach((list, i) => (i === 0 ? first : more).push({ file: { sourceId, key: list.key, name: rec.value.originalFilename }, list }));
  }
  return [...first, ...more].slice(0, JOB_LIMITS.lists);
}
async function listsFor(c: Where, j: ListJob): Promise<readonly List[]> {
  const out: List[] = [];
  for (const f of j.files) {
    const rec = await sources(c).get(f.sourceId);
    const l = rec.ok ? (await listsIn(c, rec.value)).find((x) => x.key === f.key) : undefined;
    if (l === undefined) return refuse(`“${f.name}” is not here any more, so this cannot be worked out again`, 'file_gone');
    out.push(l);
  }
  return out;
}

// ---- working it out --------------------------------------------------------------------------------------------------------------------

interface Worked {
  readonly lists: readonly List[];
  readonly on: List;
  readonly looked: Looked;
  readonly settled: Settled;
  readonly keys: readonly string[];
  /** With the steps that are switched on: `at` says which place each has among all. */
  readonly done: Done;
  readonly at: readonly number[];
  /** With every step: what one that is switched off would do. */
  readonly all: Done;
  readonly above: Above;
  readonly compared?: Compared;
}
const worked = new Map<string, Worked>();
export async function workOut(c: Where, j: ListJob, now = new Date()): Promise<Worked> {
  const lists = await listsFor(c, j);
  const k = createHash('sha256')
    .update(JSON.stringify([j.files.map((f) => f.key), j.job, j.kept ?? null, j.answers, j.off, dayNo(now)]))
    .digest('hex');
  const have = worked.get(k);
  if (have !== undefined && have.lists.every((l, i) => l === lists[i])) return have;
  const on = lists[j.job.on]!;
  const others = new Map(lists.map((l) => [l.key, l]));
  const looked = look(on);
  const settled = settle(on, j.job, { answers: j.answers, looked, ...(j.kept !== undefined ? { kept: j.kept } : {}) });
  const keys = stepKeys(settled.steps);
  const off = new Set(j.off);
  const at = settled.steps.flatMap((_, i) => (off.has(keys[i]!) ? [] : [i]));
  const o = { today: dayNo(now), orders: settled.orders };
  const some = at.map((i) => settled.steps[i]!);
  const done = work(on, some, others, o);
  const all = at.length === settled.steps.length ? done : work(on, settled.steps, others, o);
  const drawn = fromAbove(on, some, others, o);
  const above: Above = {
    ...drawn,
    lines: drawn.lines.map((x) => ({
      ...x,
      by: x.by.map((b) => (b < 0 ? -1 : at[b]!)),
      ...(x.outBy !== undefined ? { outBy: at[x.outBy]! } : {}),
    })),
  };
  const w: Worked = {
    lists,
    on,
    looked,
    settled,
    keys,
    done,
    at,
    all,
    above,
    ...(j.job.is === 'compare' && j.job.against !== undefined ? { compared: compareLists(on, lists[j.job.against]!) } : {}),
  };
  worked.set(k, w);
  if (worked.size > 24) worked.delete(worked.keys().next().value!);
  return w;
}

// ---- made, kept and found ---------------------------------------------------------------------------------------------------------------

export async function getJob(c: Where, jobId: string, by: string): Promise<ListJob> {
  const j = await readDoc<ListJob>(store(c), jobKey(jobId));
  if (j === undefined || j.by !== by) throw new NotFoundError('no such piece of work');
  return j;
}
export const allJobs = (c: Where): Promise<ListJob[]> => listDocs<ListJob>(store(c), 'list-jobs');
export const listJobs = async (c: Where, by: string): Promise<ListJob[]> =>
  (await allJobs(c)).filter((j) => j.by === by).sort((a, b) => b.at.localeCompare(a.at));

export async function makeJob(
  c: Where,
  by: string,
  j: Omit<ListJob, 'schema' | 'jobId' | 'by' | 'at' | 'title'>,
  now = new Date(),
): Promise<ListJob> {
  const lists = await listsFor(c, { ...j, schema: 'xo.list-job.v1', jobId: '', title: '', by, at: '' });
  const other = j.job.against !== undefined ? lists[j.job.against] : lists.find((_, i) => i !== j.job.on);
  const made: ListJob = {
    schema: 'xo.list-job.v1',
    jobId: id('lj'),
    title: titleOfJob(lists[j.job.on]!, j.job, other),
    by,
    at: now.toISOString(),
    ...j,
  };
  await updateDoc<ListJob>(store(c), c.workspace.workspaceId, jobKey(made.jobId), () => made);
  // the oldest nobody used goes when there are very many
  const mine = await listJobs(c, by);
  for (const old of mine.slice(JOB_LIMITS.jobs)) await store(c).delete(jobKey(old.jobId));
  return made;
}
const change = async (c: Where, j: ListJob, f: (x: ListJob) => ListJob): Promise<ListJob> =>
  (await updateDoc<ListJob>(store(c), c.workspace.workspaceId, jobKey(j.jobId), (x) => (x === undefined ? undefined : f(x)))) ?? j;

/** What was asked of these files, read without a model; nothing where the words do not say what to do with them. */
export async function askJob(
  c: Where,
  by: string,
  o: { readonly text: string; readonly documents: readonly string[]; readonly today?: Date },
): Promise<{ readonly job?: ListJob; readonly lists: Awaited<ReturnType<typeof listsOf>>; readonly needs?: 'second' }> {
  const now = o.today ?? new Date();
  const here = await listsOf(c, o.documents);
  if (here.length === 0) return { lists: here };
  const lists = here.map((x) => x.list);
  const files = here.map((x) => x.file);
  await inHand(c, by, o.documents);
  if (o.text === '') {
    // a file of a shape that is always done the same way
    const known = (await listRecipes(c, by)).find((r) => sameShape(r.head, lists[0]!) && r.job.is !== 'compare');
    if (known !== undefined) {
      const job = await runRecipe(c, known, files[0]!.sourceId, now);
      if (job !== undefined) return { job, lists: here };
    }
    const job = await makeJob(
      c,
      by,
      {
        asked: '',
        files,
        job: { is: 'look', on: 0, tidy: [{}], steps: [], unread: [] },
        answers: await saidBefore(c, by, files[0]!),
        off: [],
      },
      now,
    );
    return { job, lists: here };
  }
  const r = readJob(o.text, lists, { today: now.toISOString().slice(0, 10) });
  if (r === undefined) return { lists: here };
  if (r.needs !== undefined) return { lists: here, needs: r.needs };
  return {
    job: await makeJob(c, by, { asked: o.text, files, job: lookAsWork(r), answers: await saidBefore(c, by, files[r.on]!), off: [] }, now),
    lists: here,
  };
}
/** Files somebody works on in the conversation are not also done by themselves. */
async function inHand(c: Where, by: string, ids: readonly string[]): Promise<void> {
  for (const r of await listRecipes(c, by))
    if (ids.some((x) => !r.seen.includes(x)))
      await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(r.recipeId), (x) =>
        x === undefined ? undefined : { ...x, seen: [...new Set([...ids, ...x.seen])].slice(0, 4000) },
      );
}
/** What this person answered about a file of this name already: nothing is asked twice. */
export async function saidBefore(c: Where, by: string, file: JobFile): Promise<Answers> {
  const last = (await listJobs(c, by)).find((j) => {
    const f = j.files[j.job.on];
    return (
      Object.keys(j.answers).length > 0 &&
      f !== undefined &&
      (f.sourceId === file.sourceId || f.name.toLowerCase() === file.name.toLowerCase())
    );
  });
  return last?.answers ?? {};
}
/** "Anything wrong with it?" shows what would be put right, all of it. */
const lookAsWork = (j: Job): Job => (j.is === 'look' ? { ...j, tidy: [{}] } : j);

const FOLLOWS =
  /^(?:(?:ok|okay|now|also|and|then|please|can\s+you|could\s+you|great|thanks|perfect)[\s,]+)*(?:only|just|sort|order|remove|take\s+out|drop|keep|add|rename|call|split|put|make|change|replace|leave\s+out|get\s+rid|delete|move|fill|merge|combine|hide|fix|clean|tidy|without|one\s+sheet|a\s+sheet|total|sum)\b|\b(?:it|this|that|the)\s+(?:list|file|sheet|table)\b/i;
/** "Now take out Leeds": said after a piece of work, about what it gave. */
export async function goOn(c: Where, by: string, jobId: string, text: string, now = new Date()): Promise<ListJob | undefined> {
  const j = await getJob(c, jobId, by).catch(() => undefined);
  if (j === undefined || j.job.is === 'compare') return undefined;
  if (/^\s*(?:undo|go\s+back|take\s+(?:that|it)\s+back)\b/i.test(text) && j.after !== undefined)
    return getJob(c, j.after, by).catch(() => undefined);
  if (!FOLLOWS.test(text)) return undefined;
  const w = await workOut(c, j, now).catch(() => undefined);
  if (w === undefined || w.done.sheets !== undefined) return undefined;
  const so = listFrom(w.on, w.done);
  if (so === undefined) return undefined;
  const lists = w.lists.map((l, i) => (i === j.job.on ? so : l));
  const at = [so, ...lists.filter((l) => l !== so)];
  const r = readJob(text, at, { today: now.toISOString().slice(0, 10) });
  if (r === undefined || r.is === 'compare' || r.on !== 0 || r.unread.length > 0) return undefined;
  return makeJob(
    c,
    by,
    {
      asked: j.asked === '' ? text : `${j.asked}, ${text}`.slice(0, 2000),
      files: j.files,
      job: {
        ...j.job,
        is: 'work',
        tidy: [...(j.job.is === 'look' && r.tidy.length > 0 ? [] : j.job.tidy), ...r.tidy],
        steps: [...j.job.steps, ...r.steps],
      },
      answers: j.answers,
      off: j.off,
      after: j.jobId,
    },
    now,
  );
}
/** A result as a list again, for what is said about it next. */
const listFrom = (on: List, d: Done): List | undefined =>
  listOf({
    key: on.key,
    name: on.file,
    ...(on.name !== on.file.replace(/\.[a-z0-9]{1,5}$/i, '') ? { sheet: on.name } : {}),
    rows: [{ at: 1, cells: [...d.head] }, ...d.rows.map((r, i) => ({ at: i + 2, cells: r.cells.map((x) => x.now) }))],
  });

export async function switchStep(c: Where, j: ListJob, key: string, on: boolean): Promise<ListJob> {
  const w = await workOut(c, j);
  if (!w.keys.includes(key)) return bad('"key" is one of the steps');
  return change(c, j, (x) => ({ ...x, off: on ? x.off.filter((k) => k !== key) : [...new Set([...x.off, key])] }));
}
const ALLOWED: Readonly<Record<Question['ask'], readonly string[]>> = {
  order: ['dmy', 'mdy'],
  alike: ['yes', 'no'],
  differ: ['newest', 'first', 'last', 'keep'],
  same: ['one', 'keep'],
};
export async function answerJob(c: Where, j: ListJob, said: Readonly<Record<string, unknown>>, now = new Date()): Promise<ListJob> {
  const w = await workOut(c, j, now);
  const asked = new Map(
    settle(w.on, j.job, { looked: w.looked, ...(j.kept !== undefined ? { kept: j.kept } : {}) }).questions.map((q) => [q.id, q.ask]),
  );
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(said)) {
    const ask = asked.get(k);
    if (ask === undefined || typeof v !== 'string' || !ALLOWED[ask].includes(v))
      return bad(`"${k.slice(0, 80)}" is not a question here, or not one of its answers`);
    next[k] = v;
  }
  const done = await change(c, j, (x) => ({ ...x, answers: { ...x.answers, ...next } }));
  if (done.recipeId !== undefined) await learn(c, done, now);
  return done;
}
/** "Put it all right": what was only shown is done. */
export const putRight = (c: Where, j: ListJob): Promise<ListJob> =>
  change(c, j, (x) => (x.job.is === 'look' ? { ...x, job: { ...x.job, is: 'work' } } : x));

// ---- shown ------------------------------------------------------------------------------------------------------------------------------

export interface StepShown {
  readonly key: string;
  /** Its place among all steps, as cells and the picture name it. */
  readonly n: number;
  readonly say: string;
  /** Puts cells right and leaves what they say. */
  readonly tidy: boolean;
  readonly on: boolean;
  readonly cells: number;
  readonly out: number;
  readonly in: number;
  readonly open: number;
  readonly why?: Done['did'][number]['open'][number]['why'];
  readonly missing?: readonly string[];
  readonly samples: Done['did'][number]['samples'];
}
export interface RowShown {
  readonly at?: number;
  readonly cells: readonly { readonly now: string; readonly was?: string; readonly by?: number }[];
}
export interface JobShown {
  readonly jobId: string;
  readonly title: string;
  readonly asked: string;
  readonly at: string;
  readonly is: Job['is'];
  readonly files: readonly { readonly name: string; readonly rows: number; readonly columns: number }[];
  readonly unread: readonly string[];
  readonly byModel?: true;
  readonly steps: readonly StepShown[];
  readonly questions: readonly Question[];
  readonly notes: readonly Note[];
  readonly count: Done['count'];
  readonly cells: number;
  readonly above?: Above;
  readonly table: { readonly head: readonly string[]; readonly rows: readonly RowShown[]; readonly total: number };
  readonly sheets?: { readonly column: string; readonly names: readonly string[]; readonly of: readonly number[] };
  readonly compared?: {
    readonly want: NonNullable<Job['want']>;
    readonly a: string;
    readonly b: string;
    readonly gone: number;
    readonly new: number;
    readonly same: number;
    readonly changed: number;
    readonly by: readonly { readonly column: string; readonly n: number }[];
  };
  readonly used?: ListJob['used'];
  /** The same is done to the next file of this shape. */
  readonly every?: { readonly recipeId: string; readonly name: string };
  readonly after?: string;
  /** Kept here, it takes the place of the file that came; otherwise it is a list beside it. */
  readonly replaces: boolean;
  /** Said in the words a person would, each a tap: what else can be done with it. */
  readonly next: readonly string[];
}

const namesOf = (w: Worked): ReadonlyMap<string, string> => new Map(w.lists.map((l) => [l.key, l.name]));
/** Nothing that was in the file is missing in the result: only put right, joined where it came twice, or with more in it. */
const whole = (w: Worked, j: ListJob): boolean =>
  j.job.is !== 'compare' &&
  w.lists.filter((l) => l.file === w.on.file).length === 1 &&
  w.at.every((i) => {
    const s = w.settled.steps[i]!;
    return isTidy(s) || ['work_out', 'blank', 'bring', 'fill', 'replace', 'order', 'place', 'under'].includes(s.do);
  });

export async function showJob(c: Where, j: ListJob, now = new Date()): Promise<JobShown> {
  const w = await workOut(c, j, now);
  const names = namesOf(w);
  const on = new Set(w.at);
  const days = new Set(w.looked.columns.filter((x) => x.is === 'day').map((x) => x.name));
  const steps = w.settled.steps.map((s, i): StepShown => {
    const d = on.has(i) ? w.done.did[w.at.indexOf(i)]! : w.all.did[i]!;
    return {
      key: w.keys[i]!,
      n: i,
      say: stepWords(s, names, days),
      tidy: isTidy(s),
      on: on.has(i),
      cells: d.cells,
      out: d.out,
      in: d.in,
      open: d.open.length,
      ...(d.open[0] !== undefined ? { why: d.open[0].why } : {}),
      ...(d.missing !== undefined && d.missing.length > 0 ? { missing: d.missing } : {}),
      samples: d.samples.slice(0, 4),
    };
  });
  const recipe = (await listRecipes(c, j.by)).find((r) => r.recipeId === j.recipeId || r.runs.some((x) => x.jobId === j.jobId));
  const x = w.compared;
  return {
    jobId: j.jobId,
    title: j.title,
    asked: j.asked,
    at: j.at,
    is: j.job.is,
    files: w.lists
      .filter((l, i) => i === j.job.on || i === j.job.against || w.settled.steps.some((s) => 'list' in s && s.list === l.key))
      .map((l) => ({ name: l.name, rows: l.rows.filter((r) => r.no === undefined).length, columns: l.head.length })),
    unread: j.job.unread,
    ...(j.byModel === true ? { byModel: true as const } : {}),
    // a step that found nothing to do says nothing, unless it was asked for
    steps: steps.filter((s) => !s.tidy || s.cells + s.out + s.in + s.open > 0 || !s.on),
    questions: j.job.is === 'compare' ? [] : w.settled.questions,
    notes: j.job.is === 'compare' ? [] : w.looked.notes.slice(0, 8).map((n) => ({ ...n, at: n.at.slice(0, 5) })),
    count: w.done.count,
    cells: w.done.rows.reduce((n, r) => n + r.cells.filter((y) => y.was !== undefined).length, 0),
    ...(j.job.is === 'compare' ? {} : { above: w.above }),
    table: rowsOf(w, j, 'all', 0, 12),
    ...(w.done.sheets !== undefined
      ? { sheets: { ...w.done.sheets, names: w.done.sheets.names.slice(0, 40), of: w.done.sheets.of.slice(0, 40) } }
      : {}),
    ...(x !== undefined
      ? {
          compared: {
            want: j.job.want ?? 'all',
            a: w.on.name,
            b: w.lists[j.job.against!]!.name,
            gone: x.onlyA.length,
            new: x.onlyB.length,
            same: x.same.length,
            changed: x.changed.length,
            by: x.by.slice(0, 12),
          },
        }
      : {}),
    ...(j.used !== undefined ? { used: j.used } : {}),
    ...(recipe !== undefined ? { every: { recipeId: recipe.recipeId, name: recipe.name } } : {}),
    ...(j.after !== undefined ? { after: j.after } : {}),
    replaces: whole(w, j),
    next: nextFor(w, j),
  };
}
/** What is often done next to a list like this one, by what its columns hold. */
function nextFor(w: Worked, j: ListJob): string[] {
  if (j.job.is === 'compare' || w.done.sheets !== undefined || w.settled.steps.some((s) => s.do === 'sum_up' || s.do === 'like')) return [];
  const cols = w.looked.columns.filter((c) => w.done.head.includes(c.name) && c.filled > 0);
  const words = cols.filter((c) => c.is === 'words' && c.distinct > 1 && c.distinct <= 20)[0];
  const day = cols.find((c) => c.is === 'day');
  const money = cols.find((c) => c.is === 'amount' && c.money === true) ?? cols.find((c) => c.is === 'amount');
  const done = new Set(w.settled.steps.map((s) => s.do));
  return [
    ...(day !== undefined && !done.has('order') ? [`Sort by ${day.name}, newest first`] : []),
    ...(money !== undefined && words !== undefined ? [`Total ${money.name} for each ${words.name}`] : []),
    ...(words !== undefined ? [`One sheet for each ${words.name}`] : []),
    ...(money !== undefined ? [`The 10 highest by ${money.name}`] : []),
  ].slice(0, 4);
}

export const SHOW = ['all', 'changed', 'out', 'gone', 'new', 'same'] as const;
export type Show = (typeof SHOW)[number];
/** Rows to look at: all of the result, those with a change in them, those that went; or a side of two lists. */
function rowsOf(w: Worked, j: ListJob, show: Show, from: number, n: number): JobShown['table'] {
  const page = (head: readonly string[], rows: readonly RowShown[]) => ({ head, rows: rows.slice(from, from + n), total: rows.length });
  const plain = (l: List, k: number, columns?: readonly string[]): RowShown => {
    const r = l.rows[k]!;
    return { at: r.at, cells: (columns ?? l.head).map((h) => ({ now: r.cells[l.head.indexOf(h)] ?? '' })) };
  };
  if (w.compared !== undefined) {
    const x = w.compared;
    const b = w.lists[j.job.against!]!;
    const want =
      show === 'all'
        ? ({ only_a: 'gone', only_b: 'new', both: 'same', changed: 'changed', all: 'changed' } as const)[j.job.want ?? 'all']
        : show;
    const some =
      show === 'all' && (j.job.want ?? 'all') === 'all' && x.changed.length === 0
        ? x.onlyB.length > 0
          ? 'new'
          : x.onlyA.length > 0
            ? 'gone'
            : 'same'
        : want;
    if (some === 'gone')
      return page(
        w.on.head,
        x.onlyA.map((i) => plain(w.on, i)),
      );
    if (some === 'new')
      return page(
        b.head,
        x.onlyB.map((i) => plain(b, i)),
      );
    if (some === 'same')
      return page(
        b.head,
        x.same.map((y) => plain(b, y.b)),
      );
    const one = j.job.column;
    const changed =
      one === undefined
        ? x.changed
        : x.changed.filter((y) => y.in.some((z) => z.column === one || z.column.toLowerCase() === one.toLowerCase()));
    return page(
      b.head,
      changed.map((y) => {
        const was = new Map(y.in.map((z) => [x.columns.find((col) => col.a === z.column)?.b ?? z.column, z.was]));
        return {
          at: b.rows[y.b]!.at,
          cells: b.head.map((h, k) => ({ now: b.rows[y.b]!.cells[k] ?? '', ...(was.has(h) ? { was: was.get(h)!, by: 0 } : {}) })),
        };
      }),
    );
  }
  const d = w.done;
  if (show === 'out') {
    const gone = new Set(d.gone.filter((g) => g.list === 0).map((g) => g.at));
    return page(
      w.on.head,
      w.on.rows.flatMap((r, k) => (gone.has(r.at) ? [plain(w.on, k)] : [])),
    );
  }
  const rows = show === 'changed' ? d.rows.filter((r) => r.cells.some((x) => x.was !== undefined)) : d.rows;
  return {
    head: d.head,
    total: rows.length,
    rows: rows.slice(from, from + n).map((r) => ({
      ...(r.from[0] !== undefined && r.from.length === 1 && r.from[0].list === 0 ? { at: r.from[0].at } : {}),
      cells: r.cells.map((x) => ({
        now: x.now,
        ...(x.was !== undefined ? { was: x.was } : {}),
        ...(x.by !== undefined ? { by: w.at[x.by]! } : {}),
      })),
    })),
  };
}
export const jobRows = async (c: Where, j: ListJob, show: Show, from: number): Promise<JobShown['table']> =>
  rowsOf(await workOut(c, j), j, show, from, JOB_LIMITS.table);

// ---- as a file ---------------------------------------------------------------------------------------------------------------------------

const safe = (s: string): string =>
  s
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || 'List';
/** What the result is called, beside the file it came from. */
function nameOf(w: Worked, j: ListJob): string {
  if (w.compared !== undefined) return safe(`${w.on.name} and ${w.lists[j.job.against!]!.name} compared`);
  const own = w.at.map((i) => w.settled.steps[i]!).filter((s) => !isTidy(s));
  return safe(own.length === 0 ? `${w.on.name} tidy` : `${w.on.name} ${stepWords(own[0]!, namesOf(w)).toLowerCase()}`);
}
export interface FileOut {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}
export async function fileOf(c: Where, j: ListJob, as: 'xlsx' | 'csv', o: { readonly marked?: boolean } = {}): Promise<FileOut> {
  const w = await workOut(c, j);
  const name = nameOf(w, j);
  const table = (show: Show) => rowsOf(w, j, show, 0, 1_000_000);
  const cells = (rows: readonly RowShown[]) => rows.map((r) => r.cells.map((x) => x.now));
  const main = table('all');
  if (as === 'csv')
    return { name: `${name}.csv`, type: 'text/csv; charset=utf-8', bytes: new TextEncoder().encode(csv(main.head, cells(main.rows))) };
  const sheets: SheetOut[] = [];
  if (w.compared !== undefined) {
    for (const [title, show] of [
      ['Changed', 'changed'],
      ['New', 'new'],
      ['Gone', 'gone'],
      ['Same', 'same'],
    ] as const) {
      const t = table(show);
      if (t.total > 0)
        sheets.push({
          name: title,
          head: t.head,
          rows: cells(t.rows),
          ...(show === 'changed' ? { marked: (r, k) => t.rows[r]!.cells[k]!.was !== undefined } : {}),
        });
    }
    const moves = w.compared.changed.flatMap((y) => y.in.map((z) => [String(w.on.rows[y.a]!.at), z.column, z.was, z.now]));
    if (moves.length > 0) sheets.push({ name: 'What changed', head: ['Row', 'Column', 'Before', 'After'], rows: moves });
  } else {
    const d = w.done;
    const mark = (rows: readonly RowShown[]) =>
      o.marked === true ? { marked: (r: number, k: number) => rows[r]!.cells[k]!.was !== undefined } : {};
    if (d.sheets !== undefined) {
      const k = d.head.indexOf(d.sheets.column);
      const names = sheetNames(d.sheets.names);
      d.sheets.names.forEach((v, i) => {
        const rows = main.rows.filter((r) => (r.cells[k]!.now || '(empty)') === v || r.cells[k]!.now === v);
        sheets.push({ name: names[i]!, head: main.head, rows: cells(rows), ...mark(rows) });
      });
    } else sheets.push({ name: sheetNames([w.on.name])[0]!, head: main.head, rows: cells(main.rows), ...mark(main.rows) });
    const told = whatChanged(w);
    if (told.length > 0) sheets.push({ name: 'What changed', head: ['Row', 'Column', 'Before', 'After', 'Why'], rows: told });
  }
  if (sheets.length === 0) sheets.push({ name: 'List', head: main.head, rows: [] });
  return { name: `${name}.xlsx`, type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: excel(sheets) };
}
/** Every cell that says something else now and every row that went, with the number of its row in the file that came. */
function whatChanged(w: Worked): string[][] {
  const names = namesOf(w);
  const say = w.at.map((i) => stepWords(w.settled.steps[i]!, names));
  const out: string[][] = [];
  for (const r of w.done.rows) {
    const from = r.from[0];
    if (from === undefined || from.list !== 0) continue;
    r.cells.forEach((x, k) => {
      if (x.was !== undefined && x.was !== '' && out.length < 20_000)
        out.push([String(from.at), w.done.head[k]!, x.was, x.now, x.by !== undefined ? say[x.by]! : '']);
    });
  }
  const at = new Map(w.on.rows.map((r) => [r.at, r]));
  for (const g of w.done.gone.filter((x) => x.list === 0).slice(0, 20_000)) {
    const r = at.get(g.at);
    if (r !== undefined)
      out.push([
        String(g.at),
        '(the row)',
        r.cells
          .filter((v) => v.trim() !== '')
          .slice(0, 5)
          .join(' · '),
        g.into !== undefined ? `in row ${g.into}` : 'taken out',
        say[g.step] ?? '',
      ]);
  }
  return out.sort((a, b) => Number(a[0]) - Number(b[0]));
}
export const markUsed = (c: Where, j: ListJob, used: NonNullable<ListJob['used']>): Promise<ListJob> =>
  change(c, j, (x) => (x.used?.how === 'here' && used.how === 'file' ? x : { ...x, used }));

/** Kept in the workspace: in the place of the file that came where nothing of it is missing, beside it otherwise. */
export async function useHere(
  c: Where,
  j: ListJob,
  actor: AuditActor,
  now = new Date(),
): Promise<{ readonly job: ListJob; readonly source: SourceRecord }> {
  const w = await workOut(c, j, now);
  if (w.compared !== undefined) return refuse('two lists held against each other are taken as a file', 'compare');
  if (w.settled.questions.length > 0) return refuse('answer what XO asks first, so that what is kept is settled', 'questions');
  const from = await sources(c).get(j.files[j.job.on]!.sourceId);
  if (!from.ok) return refuse('the file is not here any more', 'file_gone');
  const same = whole(w, j);
  const ext = from.value.extension === '.csv' && w.done.sheets === undefined ? '.csv' : '.xlsx';
  const file = ext === '.csv' ? await fileOf(c, j, 'csv') : { ...(await fileOf(c, j, 'xlsx')), bytes: excel(plainSheets(w)) };
  const name = same && ext === from.value.extension ? from.value.originalFilename : file.name;
  const source = await storeSourceBytes(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      identityId: j.by,
      audit: async (entry) => {
        await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({ ...entry, actor });
      },
    },
    name,
    ext,
    inferMediaType(ext, undefined),
    file.bytes,
    { kind: 'list-work', jobId: j.jobId, sourceId: from.value.sourceId, ...(same ? { series: seriesOf(from.value) } : {}) },
  );
  return { job: await markUsed(c, j, { at: now.toISOString(), how: 'here', sourceId: source.sourceId }), source };
}
/** The list alone: what is read again from it must not hold a sheet about itself. */
function plainSheets(w: Worked): SheetOut[] {
  const rows = w.done.rows.map((r) => r.cells.map((x) => x.now));
  if (w.done.sheets === undefined) return [{ name: sheetNames([w.on.name])[0]!, head: w.done.head, rows }];
  const k = w.done.head.indexOf(w.done.sheets.column);
  const names = sheetNames(w.done.sheets.names);
  return w.done.sheets.names.map((v, i) => ({
    name: names[i]!,
    head: w.done.head,
    rows: rows.filter((r) => (r[k] || '(empty)') === v || r[k] === v),
  }));
}

// ---- every time -------------------------------------------------------------------------------------------------------------------------

export const allRecipes = async (c: Where): Promise<ListRecipe[]> =>
  (await listDocs<ListRecipe>(store(c), 'list-recipes')).filter((r) => r.ended === undefined);
export const listRecipes = async (c: Where, by: string): Promise<ListRecipe[]> =>
  (await allRecipes(c)).filter((r) => r.by === by).sort((a, b) => b.at.localeCompare(a.at));
async function getRecipe(c: Where, recipeId: string, by: string): Promise<ListRecipe> {
  const r = await readDoc<ListRecipe>(store(c), recipeKey(recipeId));
  if (r === undefined || r.by !== by || r.ended !== undefined) throw new NotFoundError('nothing like that is kept going');
  return r;
}
const ways = (steps: readonly Step[]): Step[] => steps.filter(isTidy).filter((s) => s.do !== 'doubles');
const sheetNo = (key: string): number => Number(key.slice(key.lastIndexOf(':') + 1));

/** From now on: every file of this shape that comes is done as this one was. */
export async function keepDoing(c: Where, j: ListJob, now = new Date()): Promise<ListRecipe> {
  const mine = await listRecipes(c, j.by);
  const have = mine.find((r) => r.recipeId === j.recipeId || r.runs.some((x) => x.jobId === j.jobId));
  if (have !== undefined) return have;
  if ((await allRecipes(c)).length >= JOB_LIMITS.recipes) return refuse('there are very many of these already; end one first', 'too_many');
  const w = await workOut(c, j, now);
  if (w.settled.questions.length > 0) return refuse('answer what XO asks first, so that it knows for the next file', 'questions');
  const records = new Map<string, SourceRecord>();
  for (const f of j.files) {
    const r = await sources(c).get(f.sourceId);
    if (r.ok) records.set(f.sourceId, r.value);
  }
  // of two lists, the later one is the next to come, and it is held against this one
  const main = j.job.is === 'compare' ? j.job.against! : j.job.on;
  const file = j.files[main]!;
  const recipe: ListRecipe = {
    schema: 'xo.list-recipe.v1',
    recipeId: id('lr'),
    name: j.title,
    by: j.by,
    at: now.toISOString(),
    head: w.lists[main]!.head,
    series: seriesOf(records.get(file.sourceId)!),
    sheet: sheetNo(file.key),
    key: file.key,
    others: j.files.flatMap((f, i) =>
      i === main ? [] : [{ key: f.key, series: seriesOf(records.get(f.sourceId)!), sheet: sheetNo(f.key) }],
    ),
    job: j.job.is === 'look' ? { ...j.job, is: 'work' } : j.job,
    kept: ways(w.settled.steps),
    answers: j.answers,
    off: j.off,
    here: j.used?.how === 'here',
    // what is here already was not asked about: only what comes from now on
    seen: ((l) => (l.ok ? l.value.map((r) => r.sourceId) : j.files.map((f) => f.sourceId)))(await sources(c).list()),
    runs: [runOf(j, w, file, now)],
  };
  await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(recipe.recipeId), () => recipe);
  await change(c, j, (x) => ({ ...x, recipeId: recipe.recipeId }));
  return recipe;
}
const runOf = (j: ListJob, w: Worked, file: JobFile, now: Date): RecipeRun => ({
  at: now.toISOString(),
  sourceId: file.sourceId,
  file: file.name,
  jobId: j.jobId,
  rows: w.done.count.are,
  cells: w.done.rows.reduce((n, r) => n + r.cells.filter((x) => x.was !== undefined).length, 0),
  asks: w.settled.questions.length,
});
export async function endRecipe(c: Where, recipeId: string, by: string, now = new Date()): Promise<void> {
  const r = await getRecipe(c, recipeId, by);
  await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(r.recipeId), (x) =>
    x === undefined ? undefined : { ...x, ended: now.toISOString() },
  );
}

/** The next file of the shape, done as the one before; nothing where it is another kind of file. */
export async function runRecipe(c: Where, r: ListRecipe, sourceId: string, now = new Date()): Promise<ListJob | undefined> {
  const rec = await sources(c).get(sourceId);
  if (!rec.ok) return undefined;
  const lists = await listsIn(c, rec.value);
  const list = lists.find((l) => sheetNo(l.key) === r.sheet && sameShape(r.head, l)) ?? lists.find((l) => sameShape(r.head, l));
  if (list === undefined) return undefined;
  const here = await currentSources(c);
  const swap = new Map<string, JobFile>([[r.key, { sourceId, key: list.key, name: rec.value.originalFilename }]]);
  for (const o of r.others) {
    const compare = r.job.is === 'compare';
    // a list is held against the one that came before it; every other file is taken as it is now
    const last = r.runs[0]?.sourceId;
    const cur =
      compare && last !== undefined ? ((x) => (x.ok ? x.value : undefined))(await sources(c).get(last)) : here.get(o.series)?.record;
    if (cur === undefined) return undefined;
    const ls = await listsIn(c, cur);
    const l = ls.find((x) => sheetNo(x.key) === (compare ? r.sheet : o.sheet)) ?? ls[0];
    if (l === undefined) return undefined;
    swap.set(o.key, { sourceId: cur.sourceId, key: l.key, name: cur.originalFilename });
  }
  const main = r.job.is === 'compare' ? r.job.against! : r.job.on;
  const order = r.others.map((o) => o.key);
  order.splice(main, 0, r.key);
  const files = order.map((k) => swap.get(k)!);
  const steps = r.job.steps.map((s): Step => ('list' in s && swap.has(s.list) ? { ...s, list: swap.get(s.list)!.key } : s));
  let job = await makeJob(
    c,
    r.by,
    { asked: '', files, job: { ...r.job, steps }, kept: r.kept, answers: r.answers, off: r.off, recipeId: r.recipeId },
    now,
  );
  const w = await workOut(c, job, now);
  if (r.here && w.settled.questions.length === 0 && r.job.is !== 'compare')
    job = (await useHere(c, job, { identityId: 'list-work', kind: 'system' }, now)).job;
  await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(r.recipeId), (x) =>
    x === undefined
      ? undefined
      : {
          ...x,
          seen: [...new Set([sourceId, ...(job.used?.sourceId !== undefined ? [job.used.sourceId] : []), ...x.seen])].slice(0, 4000),
          runs: [runOf(job, w, files[main]!, now), ...x.runs.filter((y) => y.sourceId !== sourceId)].slice(0, JOB_LIMITS.runs),
          ...(w.settled.questions.length === 0 ? { kept: ways(w.settled.steps) } : {}),
        },
  );
  return job;
}
/** An answer given for one file holds for the next. */
async function learn(c: Where, j: ListJob, now: Date): Promise<void> {
  const w = await workOut(c, j, now);
  let finish = false;
  await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(j.recipeId!), (x) => {
    if (x === undefined || x.ended !== undefined) return undefined;
    finish = x.here && w.settled.questions.length === 0 && j.used === undefined && x.runs[0]?.jobId === j.jobId;
    return {
      ...x,
      answers: { ...x.answers, ...j.answers },
      ...(w.settled.questions.length === 0 ? { kept: ways(w.settled.steps) } : {}),
      runs: x.runs.map((r) => (r.jobId === j.jobId ? { ...r, asks: w.settled.questions.length, rows: w.done.count.are } : r)),
    };
  });
  if (finish) {
    const used = await useHere(c, j, { identityId: 'list-work', kind: 'system' }, now);
    await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(j.recipeId!), (x) =>
      x === undefined ? undefined : { ...x, seen: [...new Set([used.source.sourceId, ...x.seen])].slice(0, 4000) },
    );
  }
}

/** Files that came since, of a shape that is always done the same way: done, or asked about once. */
export async function recipesDue(c: Where, now = new Date()): Promise<readonly { readonly recipe: ListRecipe; readonly job: ListJob }[]> {
  const recipes = await allRecipes(c);
  if (recipes.length === 0) return [];
  const listed = await sources(c).list();
  if (!listed.ok) return [];
  const out: { recipe: ListRecipe; job: ListJob }[] = [];
  for (const r of recipes) {
    const seen = new Set(r.seen);
    const fresh = listed.value
      .filter((s) => !seen.has(s.sourceId) && LIST_FILES.has(s.extension) && s.origin?.kind !== 'list-work' && s.retired === undefined)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const s of fresh.slice(0, 5)) {
      const now2 = (await allRecipes(c)).find((x) => x.recipeId === r.recipeId);
      if (now2 === undefined) break;
      const job = await runRecipe(c, now2, s.sourceId, now).catch(() => undefined);
      if (job !== undefined) out.push({ recipe: now2, job });
      else
        await updateDoc<ListRecipe>(store(c), c.workspace.workspaceId, recipeKey(r.recipeId), (x) =>
          x === undefined ? undefined : { ...x, seen: [s.sourceId, ...x.seen].slice(0, 4000) },
        );
    }
  }
  return out;
}
/** Files that were done like the last time and hold something nobody was asked about yet. */
export const asksFor = async (c: Where, by: string): Promise<{ name: string; file: string; asks: number; jobId: string }[]> =>
  (await listRecipes(c, by)).flatMap((r) =>
    r.runs.filter((x) => x.asks > 0).map((x) => ({ name: r.name, file: x.file, asks: x.asks, jobId: x.jobId })),
  );
export const showRecipe = (r: ListRecipe) => ({
  recipeId: r.recipeId,
  name: r.name,
  at: r.at,
  here: r.here,
  runs: r.runs.slice(0, 12),
});
/** Pieces of work somebody used, for the count of what XO finished. */
export const usedJobs = async (c: Where): Promise<readonly { readonly at: string; readonly how: 'file' | 'here' }[]> =>
  (await allJobs(c)).flatMap((j) => (j.used === undefined ? [] : [{ at: j.used.at, how: j.used.how }]));
