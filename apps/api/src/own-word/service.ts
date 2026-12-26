/**
 * ADR 0119 — what this business said it would do for another company, by which day, and whether it did.
 *
 *   own-word/<ow_…>.json   what was said, to whom, by when, who keeps it, and what became of it
 *
 * It is written down by a person, or comes from the answer a person gave to a question from outside (ADR 0118). XO reads no promise
 * out of a letter. The other company sees what was said to it, if it may ask, in the same words.
 */
import { randomBytes } from 'node:crypto';
import { partyKey } from '@xo/agreements';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { recordOf, stateOf, type OwnWord, type WordRecord, type WordState } from '@xo/own-word';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export interface KeptWord extends OwnWord {
  readonly schema: 'xo.own-word.v1';
  readonly wordId: string;
  readonly company: string;
  readonly saidAt: string;
  readonly saidBy: string;
  readonly keptBy: string;
  /** The question it answered (ADR 0118). */
  readonly questionId?: string;
  readonly doneBy?: string;
  readonly note?: string;
  readonly moved?: readonly { readonly at: string; readonly by: string; readonly was: string; readonly to: string; readonly why: string }[];
}
export const OWN_WORD_LIMITS = { open: 500 } as const;
const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const ID = /^ow_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!ID.test(id)) throw new NotFoundError('nothing like this was said here');
  return `own-word/${id}.json`;
};
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const today = (now: Date) => now.toISOString().slice(0, 10);
const isOpen = (w: KeptWord) => w.doneAt === undefined && w.dropped === undefined;

export const listWords = async (c: Where): Promise<KeptWord[]> =>
  (await listDocs<KeptWord>(store(c), 'own-word')).sort((a, b) => a.by.localeCompare(b.by) || a.saidAt.localeCompare(b.saidAt));
export const readWord = (c: Where, id: string) => readDoc<KeptWord>(store(c), keyOf(id));
export const wordsTo = async (c: Where, company: string): Promise<KeptWord[]> =>
  (await listWords(c)).filter((w) => partyKey(w.company) === partyKey(company));

export async function sayWord(
  c: Where,
  i: { readonly company: string; readonly what: string; readonly by: string; readonly keptBy?: string; readonly questionId?: string },
  person: string,
  now = new Date(),
): Promise<KeptWord> {
  if (i.by < today(now)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"by" is a day that has passed: say one that is still to come');
  if ((await listWords(c)).filter(isOpen).length >= OWN_WORD_LIMITS.open)
    refuse(`up to ${OWN_WORD_LIMITS.open} are kept open at once`, 'too_many');
  const w: KeptWord = {
    schema: 'xo.own-word.v1',
    wordId: `ow_${randomBytes(10).toString('hex')}`,
    company: i.company,
    what: i.what,
    by: i.by,
    saidAt: now.toISOString(),
    saidBy: person,
    keptBy: i.keptBy ?? person,
    ...(i.questionId !== undefined ? { questionId: i.questionId } : {}),
  };
  await updateDoc<KeptWord>(store(c), c.workspace.workspaceId, keyOf(w.wordId), () => w);
  return w;
}
async function change(c: Where, id: string, compute: (w: KeptWord) => KeptWord): Promise<KeptWord> {
  const next = await updateDoc<KeptWord>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined) throw new NotFoundError('nothing like this was said here');
    return compute(cur);
  });
  return next!;
}
const open = (w: KeptWord): KeptWord => (isOpen(w) ? w : refuse('this is settled already', 'settled'));
export const wordDone = (c: Where, id: string, by: string, note: string | undefined, now = new Date()): Promise<KeptWord> =>
  change(c, id, (w) => ({ ...open(w), doneAt: now.toISOString(), doneBy: by, ...(note !== undefined ? { note } : {}) }));
/** A mark that was a mistake. */
export const wordNotDone = (c: Where, id: string): Promise<KeptWord> =>
  change(c, id, (w) => {
    const { doneAt: _a, doneBy: _b, dropped: _d, ...rest } = w;
    return rest;
  });
/** Another day, told to the company or not: the first one stays, because that is the one they were given. */
export const moveWord = (c: Where, id: string, to: string, why: string, by: string, now = new Date()): Promise<KeptWord> =>
  change(c, id, (w) => {
    open(w);
    if (to < today(now)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"to" is a day that has passed: say one that is still to come');
    if (to === w.by) return w;
    return { ...w, by: to, first: w.first ?? w.by, moved: [...(w.moved ?? []), { at: now.toISOString(), by, was: w.by, to, why }] };
  });
export const dropWord = (c: Where, id: string, why: string, now = new Date()): Promise<KeptWord> =>
  change(c, id, (w) => ({ ...open(w), dropped: { at: now.toISOString(), why } }));
export const keepWord = (c: Where, id: string, by: string): Promise<KeptWord> => change(c, id, (w) => ({ ...open(w), keptBy: by }));
export const heldWords = async (c: Where, person: string): Promise<KeptWord[]> =>
  (await listWords(c)).filter((w) => isOpen(w) && w.keptBy === person);

export interface WordNow {
  readonly word: KeptWord;
  readonly state: WordState;
  readonly days: number;
}
export const wordsNow = async (c: Where, now = new Date()): Promise<{ readonly words: WordNow[]; readonly record: WordRecord }> => {
  const all = await listWords(c);
  return { words: all.map((word) => ({ word, ...stateOf(word, today(now)) })), record: recordOf(all, today(now)) };
};
