/**
 * ADR 0112 — work that comes back, kept for years: when it is due, who keeps it, and what shows it was done.
 *
 *   duties/<dutyId>.json   its terms, one mark for each time it was done, moved or not needed, and who keeps it
 *
 * XO knows no law's dates. A person writes the days, and moves one when an authority does. What was done keeps the day it was due
 * then, so a day changed later does not change how the duty was kept.
 */
import { randomBytes } from 'node:crypto';
import {
  keptSince,
  occurrences,
  problemWith,
  wordsMissing,
  type Done,
  type DutyTerms,
  type Kept,
  type Mark,
  type Marks,
  type Occurrence,
} from '@xo/duties';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { documentInputOf } from '../document-fields/input.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface KeptDuty {
  readonly schema: 'xo.duty.v1';
  readonly dutyId: string;
  readonly terms: DutyTerms;
  readonly marks: Marks;
  readonly createdAt: string;
  readonly createdBy: string;
  /** Who keeps it now: whoever wrote it, until somebody else does. */
  readonly keptBy: string;
  readonly changes?: readonly { readonly at: string; readonly by: string; readonly was: DutyTerms }[];
  readonly endedAt?: string;
  readonly endedBy?: string;
  /** ADR 0113: taken from a firm's method. */
  readonly from?: { readonly linkId: string; readonly itemId: string; readonly rev: number; readonly firm: string };
}
export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const DUTY_ID = /^du_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!DUTY_ID.test(id)) throw new NotFoundError('no such due date');
  return `duties/${id}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const checked = (t: DutyTerms): DutyTerms => {
  const wrong = problemWith(t);
  if (wrong !== undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, wrong);
  return t;
};
export const MAX_DUTIES = 500;

export const listDuties = async (c: Where): Promise<KeptDuty[]> =>
  (await listDocs<KeptDuty>(store(c), 'duties')).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
export const readDuty = (c: Where, id: string) => readDoc<KeptDuty>(store(c), keyOf(id));
async function change(c: Where, id: string, compute: (d: KeptDuty) => KeptDuty): Promise<KeptDuty> {
  const next = await updateDoc<KeptDuty>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('no such due date');
    if (cur.endedAt !== undefined) return refuse('this has ended', 'ended');
    return compute(cur);
  });
  return next!;
}

export async function addDuty(
  c: Where,
  terms: DutyTerms,
  by: string,
  o: { readonly keptBy?: string; readonly from?: KeptDuty['from'] } = {},
  now = new Date(),
): Promise<KeptDuty> {
  checked(terms);
  if ((await listDuties(c)).length >= MAX_DUTIES) return refuse(`a workspace keeps up to ${MAX_DUTIES} of these`, 'too_many');
  const d: KeptDuty = {
    schema: 'xo.duty.v1',
    dutyId: `du_${randomBytes(10).toString('hex')}`,
    terms,
    marks: {},
    createdAt: now.toISOString(),
    createdBy: by,
    keptBy: o.keptBy ?? by,
    ...(o.from !== undefined ? { from: o.from } : {}),
  };
  await updateDoc<KeptDuty>(store(c), c.workspace.workspaceId, keyOf(d.dutyId), () => d);
  return d;
}
/** New terms hold from now on: what is done stays as it was kept. */
export const changeDuty = (
  c: Where,
  id: string,
  terms: DutyTerms,
  by: string,
  from?: KeptDuty['from'],
  now = new Date(),
): Promise<KeptDuty> =>
  change(c, id, (d) => ({
    ...d,
    terms: checked(terms),
    changes: [...(d.changes ?? []), { at: now.toISOString(), by, was: d.terms }].slice(-50),
    ...(from !== undefined ? { from } : {}),
  }));
export const keepDuty = (c: Where, id: string, by: string): Promise<KeptDuty> => change(c, id, (d) => ({ ...d, keptBy: by }));
export const endDuty = (c: Where, id: string, by: string, now = new Date()): Promise<KeptDuty> =>
  change(c, id, (d) => ({ ...d, endedAt: now.toISOString(), endedBy: by }));

const today = (now: Date) => now.toISOString().slice(0, 10);
export const occurrencesOf = (d: KeptDuty, now = new Date()): Occurrence[] =>
  occurrences(d.endedAt !== undefined ? { ...d.terms, until: d.endedAt.slice(0, 10) } : d.terms, d.marks, today(now));
const mark = (c: Where, id: string, period: string, now: Date, compute: (m: Mark, o: Occurrence) => Mark | undefined): Promise<KeptDuty> =>
  change(c, id, (d) => {
    const o = occurrencesOf(d, now).find((x) => x.period === period);
    if (o === undefined) throw new NotFoundError('it is not due for that period');
    const next = compute(d.marks[period] ?? {}, o);
    const { [period]: _was, ...rest } = d.marks;
    return { ...d, marks: next === undefined || Object.keys(next).length === 0 ? rest : { ...rest, [period]: next } };
  });

async function holds(c: Where, sourceId: string, words: readonly string[]): Promise<readonly string[]> {
  const sources = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const [meta, bytes] = [await sources.get(sourceId), await sources.getContent(sourceId)];
  if (!meta.ok || !bytes.ok) throw new NotFoundError('no such document');
  if (words.length === 0) return [];
  const input = documentInputOf(meta.value.extension, bytes.value, meta.value.originalFilename);
  if ('problem' in input) return refuse(`this document cannot be read here: ${input.problem}`, 'unreadable');
  return wordsMissing([input.text, ...(input.tables ?? []).flatMap((t) => t.rows.map((r) => r.join(' ')))].join('\n'), words);
}

/** Says it was done, with what shows it. The day it was done is what counts, not the day somebody wrote it down. */
export async function markDone(
  c: Where,
  id: string,
  i: { readonly period: string; readonly on?: string; readonly sourceId?: string; readonly note?: string },
  by: string,
  now = new Date(),
): Promise<KeptDuty> {
  const d = await readDuty(c, id);
  if (d === undefined) throw new NotFoundError('no such due date');
  const on = i.on ?? today(now);
  if (on > today(now)) throw new XoError(ErrorCode.INVALID_ARGUMENT, 'it cannot be done on a day that is still to come');
  const need = d.terms.shownBy;
  if (need.kind === 'document') {
    if (i.sourceId === undefined) return refuse('this one is shown by a document: choose the one that shows it', 'needs_document');
    const missing = await holds(c, i.sourceId, need.words);
    if (missing.length > 0)
      return refuse(`that document does not say ${missing.map((w) => `“${w}”`).join(' or ')}: is it the right one?`, 'words_missing');
  } else if (i.sourceId !== undefined) await holds(c, i.sourceId, []);
  return mark(c, id, i.period, now, (m, o) => {
    if (m.done !== undefined) return refuse('it is marked done already', 'done');
    const done: Done = {
      on,
      due: o.due,
      recordedAt: now.toISOString(),
      by,
      shown:
        i.sourceId !== undefined
          ? { kind: 'document', sourceId: i.sourceId }
          : { kind: 'word', ...(i.note !== undefined ? { note: i.note } : {}) },
    };
    const { notNeeded: _n, ...rest } = m;
    return { ...rest, done };
  });
}
/** Takes back a mark that was a mistake: done, or not needed. A day that was moved stays moved. */
export const unmark = (c: Where, id: string, period: string, now = new Date()): Promise<KeptDuty> =>
  mark(c, id, period, now, (m) => (m.moved !== undefined ? { moved: m.moved } : undefined));
export const moveDay = (
  c: Where,
  id: string,
  i: { readonly period: string; readonly to: string; readonly why: string },
  by: string,
  now = new Date(),
) =>
  mark(c, id, i.period, now, (m) => {
    if (m.done !== undefined) return refuse('it is done: its day stays the day it was due', 'done');
    return { ...m, moved: { to: i.to, why: i.why, by, at: now.toISOString() } };
  });
export const notNeeded = (c: Where, id: string, i: { readonly period: string; readonly why: string }, by: string, now = new Date()) =>
  mark(c, id, i.period, now, (m) => {
    if (m.done !== undefined) return refuse('it is marked done already', 'done');
    return { ...m, notNeeded: { why: i.why, by, at: now.toISOString() } };
  });

// ---- where it all stands --------------------------------------------------------------------------------------------------------

export interface DutyNow {
  readonly duty: KeptDuty;
  readonly occurrences: readonly Occurrence[];
  /** Over the last year. */
  readonly kept: Kept;
}
export const yearBack = (now: Date): string => new Date(now.getTime() - 365 * 86_400_000).toISOString().slice(0, 10);
export const standingOf = (d: KeptDuty, now = new Date()): DutyNow => {
  const all = occurrencesOf(d, now);
  return { duty: d, occurrences: all, kept: keptSince(all, yearBack(now)) };
};
export const board = async (c: Where, now = new Date()): Promise<DutyNow[]> => (await listDuties(c)).map((d) => standingOf(d, now));

export interface DueItem {
  readonly dutyId: string;
  readonly title: string;
  readonly keptBy: string;
  readonly period: string;
  readonly due: string;
  /** Below 0: late by so many. */
  readonly days: number;
}
/** What is late, and what is due in the next `within` days, whoever keeps it. What concerns one person: `dueFor`. */
export async function dueNow(c: Where, now = new Date(), within = 3): Promise<{ readonly late: DueItem[]; readonly soon: DueItem[] }> {
  const live = (await board(c, now)).filter((x) => x.duty.endedAt === undefined);
  const of = (f: (o: Occurrence) => boolean) =>
    live
      .flatMap((x) =>
        x.occurrences.filter(f).map((o): DueItem => ({
          dutyId: x.duty.dutyId,
          title: x.duty.terms.title,
          keptBy: x.duty.keptBy,
          period: o.period,
          due: o.due,
          days: o.days,
        })),
      )
      .sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title));
  return { late: of((o) => o.state === 'late'), soon: of((o) => o.state === 'due_soon' && o.days <= within) };
}
export const heldDuties = async (c: Where, person: string): Promise<KeptDuty[]> =>
  (await listDuties(c)).filter((d) => d.endedAt === undefined && d.keptBy === person);
