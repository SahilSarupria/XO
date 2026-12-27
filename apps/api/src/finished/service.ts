/**
 * ADR 0127 — finished documents: a report, a letter, a price list somebody made with an assistant or by hand, kept here with what each
 * figure in it came from. When that changes, the document says which figures are not true any more and what they should say.
 *
 *   finished/<fd_…>.json                   what it is, its versions, and where each figure came from
 *   finished-files/<fd_…>/<version>.bin    the file, as it was given, and each version after it
 *
 * What holds: XO changes no document by itself. A person ticks what is put right, the file keeps its format and layout, and every version
 * before it is kept. A finished document is never used as evidence for anything: it was made from the records, it is not one.
 */
import { createHash, randomBytes } from 'node:crypto';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import {
  CannotRead,
  changeFinished,
  check,
  FINISHED,
  figuresIn,
  readFinished,
  Shelf,
  trace,
  type Change,
  type Finished,
  type Now,
  type Rest,
  type Source,
} from '@xo/made-from';
import { documentInputOf } from '../document-fields/input.js';
import { checkStorage } from '../plans/enforce.js';
import { noteStorageAdded } from '../plans/plans.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { listDocs, readDoc, updateDoc } from '../state/json-doc.js';
import { workspaceSourcesStore, workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const MADE_WITH = ['claude', 'chatgpt', 'other', 'person'] as const;
export type MadeWith = (typeof MADE_WITH)[number];
export const FINISHED_LIMITS = {
  documents: 500,
  waiting: 50,
  versions: 20,
  title: 200,
  sources: 400,
  /** How many versions back a figure is looked for. */
  back: 3,
  sourceBytes: 20 * 1024 * 1024,
} as const;

export interface Version {
  readonly n: number;
  readonly sha256: string;
  readonly bytes: number;
  readonly by: string;
  readonly at: string;
  readonly how: 'kept' | 'put_right' | 'replaced';
  /** How many places were put right. */
  readonly changed?: number;
}
export interface FinishedDoc {
  readonly schema: 'xo.finished.v1';
  readonly docId: string;
  readonly title: string;
  readonly extension: string;
  readonly madeWith: MadeWith;
  /** The assistant, as it calls itself, when it handed the document over itself. */
  readonly app?: string;
  readonly madeOn?: string;
  /** Where its maker keeps it. */
  readonly link?: string;
  /** Names of the files it was made from, as the person or the download gave them. */
  readonly from?: readonly string[];
  readonly by: string;
  readonly at: string;
  /** Handed over by an assistant: read by nobody else until a person keeps it. */
  readonly waiting?: true;
  readonly versions: readonly Version[];
  readonly trace: {
    readonly at: string;
    readonly figures: number;
    readonly rests: readonly Rest[];
    /** The documents they came from, as they were then. */
    readonly sources: readonly { readonly key: string; readonly name: string; readonly sha256: string; readonly asOf: string }[];
  };
  /** A record of its day (a letter sent, last year's accounts): it is right as it stands, whatever changed since. */
  readonly ofItsDay?: { readonly by: string; readonly at: string };
  /** Places a person looked at and left as they are, until the source says yet another thing. */
  readonly left?: readonly { readonly piece: number; readonly from: number; readonly n: number | null }[];
  readonly ended?: { readonly by: string; readonly at: string };
}

const store = (c: Where) => workspaceStateStore(c.workspace, c.dataConfig);
const DOC = /^fd_[0-9a-f]{20}$/;
const keyOf = (id: string) => {
  if (!DOC.test(id)) throw new NotFoundError('no such document');
  return `finished/${id}.json`;
};
const fileKey = (id: string, n: number) => `finished-files/${id}/${n}.bin`;
const refuse = (m: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, m, { context: { reason } });
};
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

export const listFinished = async (c: Where): Promise<FinishedDoc[]> =>
  (await listDocs<FinishedDoc>(store(c), 'finished')).filter((d) => d.ended === undefined).sort((a, b) => b.at.localeCompare(a.at));
export async function getFinished(c: Where, id: string): Promise<FinishedDoc> {
  const d = await readDoc<FinishedDoc>(store(c), keyOf(id));
  if (d === undefined || d.ended !== undefined) throw new NotFoundError('no such document');
  return d;
}
export async function fileOf(c: Where, d: FinishedDoc, n = d.versions.at(-1)!.n): Promise<Uint8Array> {
  if (!d.versions.some((v) => v.n === n)) throw new NotFoundError('no such version');
  const b = await store(c).get(fileKey(d.docId, n));
  if (!b.ok) throw new NotFoundError('the file of this version is not here');
  return b.value;
}

// ---- reading ------------------------------------------------------------------------------------------------------------------------

export function piecesOf(extension: string, bytes: Uint8Array, name: string): Finished {
  try {
    if (extension !== '.pdf') return readFinished(extension, bytes);
    const input = documentInputOf(extension, bytes, name);
    return 'problem' in input ? bad(input.problem) : readFinished(extension, bytes, input.text);
  } catch (e) {
    if (e instanceof CannotRead) return bad(e.message);
    throw e;
  }
}

/** What stays the same when a document gets a newer version: its place in a connected folder, or its name. */
export const seriesOf = (r: SourceRecord): string =>
  // a list XO put right stands in the place of the file it came from
  r.origin?.kind === 'list-work' && r.origin.series !== undefined
    ? r.origin.series
    : r.origin?.kind === 'connection'
      ? `c:${r.origin.connectionId}:${r.origin.itemKey}`
      : `f:${r.originalFilename.trim().toLowerCase()}`;
export interface Current {
  readonly key: string;
  readonly record: SourceRecord;
}
/** Every document here with its versions, the newest first. */
async function versionsHere(c: Where): Promise<Map<string, SourceRecord[]>> {
  const listed = await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).list();
  const out = new Map<string, SourceRecord[]>();
  for (const r of (listed.ok ? [...listed.value] : []).sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    if (r.byteSize > FINISHED_LIMITS.sourceBytes) continue;
    const key = seriesOf(r);
    out.set(key, [...(out.get(key) ?? []), r]);
  }
  return out;
}
const newestOf = (all: Map<string, SourceRecord[]>): Map<string, Current> =>
  new Map(
    [...all].flatMap(([key, rs]) => {
      const record = rs.find((r) => r.retired === undefined);
      return record === undefined ? [] : [[key, { key, record }] as const];
    }),
  );
export const currentSources = async (c: Where): Promise<Map<string, Current>> => newestOf(await versionsHere(c));
/** By what the bytes are: a document is read once in this process, however often it is looked at. */
const readSources = new Map<string, Omit<Source, 'key'>>();
const shelves = new Map<string, Shelf>();
const keep = <T>(m: Map<string, T>, k: string, v: T, max: number): T => {
  m.set(k, v);
  if (m.size > max) m.delete(m.keys().next().value!);
  return v;
};
export async function readSource(c: Where, x: Current): Promise<Source> {
  const k = `${x.record.digestSha256}/${x.record.originalFilename}`;
  const have = readSources.get(k);
  if (have !== undefined) return { ...have, key: x.key };
  const name = x.record.originalFilename;
  let out: Omit<Source, 'key'> = { name, tables: [] };
  const bytes = await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).getContent(x.record.sourceId);
  if (bytes.ok)
    try {
      const input = documentInputOf(x.record.extension, bytes.value, name);
      if (!('problem' in input)) {
        const sheets = (input.tables ?? []).some((t) => t.name !== undefined) || /^\.(?:csv|xlsx|xlsb)$/.test(x.record.extension);
        out = {
          name,
          tables: (input.tables ?? []).map((t) => ({ ...(t.name !== undefined ? { name: t.name } : {}), rows: t.rows })),
          // a sheet's text is its rows again
          ...(sheets ? {} : { text: input.text }),
        };
      }
    } catch {
      // what cannot be read holds nothing a figure could be looked for in
    }
  return { ...keep(readSources, k, out, 400), key: x.key };
}
async function shelfOf(c: Where, x: Current): Promise<Shelf> {
  const k = `${x.key}/${x.record.digestSha256}`;
  return shelves.get(k) ?? keep(shelves, k, new Shelf([await readSource(c, x)]), 200);
}

/** Where each figure came from, looked for in everything that is here now. `from`: the files it is known to be made from. */
async function traceNow(c: Where, doc: Finished, own: string, from: readonly string[], now: Date): Promise<FinishedDoc['trace']> {
  const versions = await versionsHere(c);
  const all = [...newestOf(versions).values()].filter((x) => x.record.digestSha256 !== own);
  const named = new Set(from.map((n) => n.trim().toLowerCase()));
  const likely = new Set(all.filter((x) => named.has(x.record.originalFilename.trim().toLowerCase())).map((x) => x.key));
  // the files it names first, then the newest
  const taken = all
    .sort((a, b) => Number(likely.has(b.key)) - Number(likely.has(a.key)) || b.record.createdAt.localeCompare(a.record.createdAt))
    .slice(0, FINISHED_LIMITS.sources);
  const found = trace(doc, new Shelf(await Promise.all(taken.map((x) => readSource(c, x)))), likely);
  const rests = [...found.rests];
  const cameFrom = new Map(taken.map((x) => [x.key, x.record]));
  // a document brought in today may have been made from last month's version: that one is still here, and says what is not true any more
  for (let back = 0; back < FINISHED_LIMITS.back && rests.length < found.figures; back++) {
    const older = taken.flatMap((x): Current[] => {
      const before = versions.get(x.key)!.filter((r) => r.createdAt < x.record.createdAt && r.digestSha256 !== x.record.digestSha256);
      return before[back] === undefined ? [] : [{ key: x.key, record: before[back]! }];
    });
    if (older.length === 0) break;
    const has = new Set(rests.map((r) => `${r.piece}/${r.from}`));
    const more = trace(doc, new Shelf(await Promise.all(older.map((x) => readSource(c, x)))), likely).rests.filter(
      (r) => !has.has(`${r.piece}/${r.from}`),
    );
    rests.push(...more);
    for (const x of older) if (more.some((r) => r.source === x.key)) cameFrom.set(x.key, x.record);
  }
  const used = new Set(rests.map((r) => r.source));
  return {
    at: now.toISOString(),
    figures: found.figures,
    rests: rests.sort((a, b) => a.piece - b.piece || a.from - b.from),
    sources: [...cameFrom].flatMap(([key, r]) =>
      used.has(key) ? [{ key, name: r.originalFilename, sha256: r.digestSha256, asOf: r.createdAt }] : [],
    ),
  };
}

// ---- what is true now ----------------------------------------------------------------------------------------------------------------

export interface Standing {
  readonly of: Rest;
  readonly now: Now;
  readonly source: { readonly name: string; readonly asOf: string };
  /** The version it was found in. */
  readonly was: { readonly name: string; readonly asOf: string };
}
const standings = new Map<string, { readonly key: string; readonly of: Standing[] }>();
/** Every figure whose place is known, with whether that place still says the same. */
export async function standingsOf(c: Where, d: FinishedDoc, sources?: Map<string, Current>): Promise<Standing[]> {
  const all = sources ?? (await currentSources(c));
  const key = JSON.stringify([d.versions.at(-1)!.n, d.trace.at, d.trace.sources.map((s) => all.get(s.key)?.record.digestSha256 ?? null)]);
  const id = `${c.workspace.workspaceId}/${d.docId}`;
  const have = standings.get(id);
  if (have?.key === key) return have.of;
  const out: Standing[] = [];
  for (const s of d.trace.sources) {
    const cur = all.get(s.key);
    const same = cur?.record.digestSha256 === s.sha256;
    const shelf = cur === undefined || same ? undefined : await shelfOf(c, cur);
    const was = { name: s.name, asOf: s.asOf };
    const source = cur === undefined ? was : { name: cur.record.originalFilename, asOf: cur.record.createdAt };
    for (const r of d.trace.rests)
      if (r.source === s.key)
        out.push({ of: r, was, source, now: same ? { is: 'right' } : shelf === undefined ? { is: 'gone' } : check(r, shelf) });
  }
  out.sort((a, b) => a.of.piece - b.of.piece || a.of.from - b.of.from);
  return keep(standings, id, { key, of: out }, 500).of;
}
const isLeft = (d: FinishedDoc, s: Standing): boolean =>
  (d.left ?? []).some((l) => l.piece === s.of.piece && l.from === s.of.from && l.n === (s.now.is === 'wrong' ? s.now.n : null));
/** What a person has to look at: said by a source to be something else now, and not left as it is. */
export const wrongIn = (d: FinishedDoc, all: readonly Standing[]): Standing[] =>
  d.ofItsDay !== undefined ? [] : all.filter((s) => s.now.is === 'wrong' && !isLeft(d, s));
export const leftIn = (d: FinishedDoc, all: readonly Standing[]): Standing[] => all.filter((s) => s.now.is !== 'right' && isLeft(d, s));

export interface OutOfDate {
  readonly doc: FinishedDoc;
  readonly wrong: number;
}
export async function outOfDate(c: Where): Promise<OutOfDate[]> {
  const docs = (await listFinished(c)).filter((d) => d.waiting === undefined && d.ofItsDay === undefined && d.trace.rests.length > 0);
  if (docs.length === 0) return [];
  const sources = await currentSources(c);
  const out: OutOfDate[] = [];
  for (const doc of docs) {
    const wrong = wrongIn(doc, await standingsOf(c, doc, sources)).length;
    if (wrong > 0) out.push({ doc, wrong });
  }
  return out;
}

// ---- keeping and changing ------------------------------------------------------------------------------------------------------------

export interface New {
  readonly title: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
  readonly madeWith: MadeWith;
  readonly app?: string;
  readonly madeOn?: string;
  readonly link?: string;
  readonly from?: readonly string[];
  readonly waiting?: boolean;
}
async function put(c: Where, id: string, n: number, bytes: Uint8Array): Promise<void> {
  await checkStorage(c.dataConfig, c.workspace, bytes.length);
  const r = await store(c).put(fileKey(id, n), bytes);
  if (!r.ok) throw r.error;
  noteStorageAdded(c.dataConfig.dataRootDir, c.workspace.workspaceId, bytes.length);
}
/** `here`: the same file is kept already, and it is returned as it is. */
export async function keepFinished(
  c: Where,
  n: New,
  by: string,
  now = new Date(),
): Promise<{ readonly doc: FinishedDoc; readonly here: boolean }> {
  if (!(FINISHED.extensions as readonly string[]).includes(n.extension))
    return bad(`a finished document is ${FINISHED.extensions.join(', ')}`);
  if (n.bytes.length === 0 || n.bytes.length > FINISHED.bytes)
    return bad(`a finished document is up to ${FINISHED.bytes / 1024 / 1024} MB`);
  const digest = sha(n.bytes);
  const all = await listFinished(c);
  const same = all.find((d) => d.versions.some((v) => v.sha256 === digest));
  if (same !== undefined) return { doc: same, here: true };
  if (n.waiting === true && all.filter((d) => d.waiting !== undefined).length >= FINISHED_LIMITS.waiting)
    return refuse('enough documents wait for a person already: they are looked at first', 'too_many');
  if (all.length >= FINISHED_LIMITS.documents) return refuse(`up to ${FINISHED_LIMITS.documents} finished documents are kept`, 'full');
  const read = piecesOf(n.extension, n.bytes, n.title);
  if (read.pieces.length === 0) return bad('there is no text in this document');
  const docId = `fd_${randomBytes(10).toString('hex')}`;
  const doc: FinishedDoc = {
    schema: 'xo.finished.v1',
    docId,
    title: n.title,
    extension: n.extension,
    madeWith: n.madeWith,
    ...(n.app !== undefined ? { app: n.app } : {}),
    ...(n.madeOn !== undefined ? { madeOn: n.madeOn } : {}),
    ...(n.link !== undefined ? { link: n.link } : {}),
    ...(n.from !== undefined && n.from.length > 0 ? { from: n.from } : {}),
    by,
    at: now.toISOString(),
    ...(n.waiting === true ? { waiting: true } : {}),
    versions: [{ n: 1, sha256: digest, bytes: n.bytes.length, by, at: now.toISOString(), how: 'kept' }],
    trace: await traceNow(c, read, digest, n.from ?? [], now),
  };
  await put(c, docId, 1, n.bytes);
  await updateDoc<FinishedDoc>(store(c), c.workspace.workspaceId, keyOf(docId), () => doc);
  return { doc, here: false };
}
const change = async (c: Where, id: string, compute: (d: FinishedDoc) => FinishedDoc): Promise<FinishedDoc> =>
  (await updateDoc<FinishedDoc>(store(c), c.workspace.workspaceId, keyOf(id), (cur) => {
    if (cur === undefined || cur.ended !== undefined) throw new NotFoundError('no such document');
    return compute(cur);
  }))!;

async function nextVersion(
  c: Where,
  d: FinishedDoc,
  bytes: Uint8Array,
  v: Pick<Version, 'how' | 'changed'>,
  by: string,
  now: Date,
  more: Partial<FinishedDoc> = {},
): Promise<FinishedDoc> {
  const digest = sha(bytes);
  const last = d.versions.at(-1)!;
  if (digest === last.sha256) return refuse('this is the same file', 'same');
  const extension = more.extension ?? d.extension;
  const traced = await traceNow(
    c,
    piecesOf(extension, bytes, d.title),
    digest,
    [...(d.from ?? []), ...d.trace.sources.map((s) => s.name)],
    now,
  );
  const n = last.n + 1;
  await put(c, d.docId, n, bytes);
  const next = await change(c, d.docId, (cur) => {
    if (cur.versions.at(-1)!.n !== last.n) return refuse('somebody else changed it a moment ago: look at it again', 'changed');
    const { left: _l, ofItsDay: _o, ...rest } = cur;
    const versions = [...cur.versions, { n, sha256: digest, bytes: bytes.length, by, at: now.toISOString(), ...v }];
    return { ...rest, ...more, versions: versions.slice(-FINISHED_LIMITS.versions), trace: traced };
  });
  for (const old of d.versions) if (!next.versions.some((x) => x.n === old.n)) await store(c).delete(fileKey(d.docId, old.n));
  return next;
}
/** The document with these places changed: `was` is what a person saw there, so a change meant for another version is refused. */
export async function putRight(
  c: Where,
  id: string,
  version: number,
  changes: readonly Change[],
  by: string,
  now = new Date(),
): Promise<FinishedDoc> {
  const d = await getFinished(c, id);
  if (d.versions.at(-1)!.n !== version) return refuse('there is a newer version of this document: look at it again', 'changed');
  if (changes.length === 0) return bad('nothing was ticked');
  let bytes: Uint8Array;
  try {
    bytes = changeFinished(d.extension, await fileOf(c, d), changes);
  } catch (e) {
    if (e instanceof CannotRead) return refuse(e.message, 'cannot_change');
    throw e;
  }
  return nextVersion(c, d, bytes, { how: 'put_right', changed: changes.length }, by, now);
}
/** A newer file somebody made in its place, wherever they made it. */
export async function replaceFinished(
  c: Where,
  id: string,
  extension: string,
  bytes: Uint8Array,
  by: string,
  now = new Date(),
): Promise<FinishedDoc> {
  if (!(FINISHED.extensions as readonly string[]).includes(extension))
    return bad(`a finished document is ${FINISHED.extensions.join(', ')}`);
  if (bytes.length === 0 || bytes.length > FINISHED.bytes) return bad(`a finished document is up to ${FINISHED.bytes / 1024 / 1024} MB`);
  return nextVersion(c, await getFinished(c, id), bytes, { how: 'replaced' }, by, now, { extension });
}
export async function lookAgain(c: Where, id: string, from: readonly string[] | undefined, now = new Date()): Promise<FinishedDoc> {
  const d = await getFinished(c, id);
  const names = from ?? d.from ?? [];
  const traced = await traceNow(
    c,
    piecesOf(d.extension, await fileOf(c, d), d.title),
    d.versions.at(-1)!.sha256,
    [...names, ...d.trace.sources.map((s) => s.name)],
    now,
  );
  // what was found before and says something else now is kept: looking again must not make a wrong figure look like one from nowhere
  const lost = (await standingsOf(c, d)).filter(
    (s) => s.now.is !== 'right' && !traced.rests.some((r) => r.piece === s.of.piece && r.from === s.of.from),
  );
  const keys = new Set(lost.map((s) => s.of.source));
  const sources = [
    ...d.trace.sources.filter((s) => keys.has(s.key)),
    // a source read in its new version for one figure and its old one for another is held to the old one, which both are checked against
    ...traced.sources.filter((s) => !keys.has(s.key)),
  ];
  return change(c, id, (cur) => ({
    ...cur,
    ...(names.length > 0 ? { from: names } : {}),
    trace: { ...traced, rests: [...traced.rests, ...lost.map((s) => s.of)], sources },
  }));
}
export const leaveAsIs = (
  c: Where,
  id: string,
  places: readonly { readonly piece: number; readonly from: number; readonly n: number | null }[],
) =>
  change(c, id, (d) => ({
    ...d,
    left: [...(d.left ?? []).filter((l) => !places.some((p) => p.piece === l.piece && p.from === l.from)), ...places].slice(-2000),
  }));
export const sayAbout = (
  c: Where,
  id: string,
  i: { readonly title?: string; readonly ofItsDay?: boolean },
  by: string,
  now = new Date(),
): Promise<FinishedDoc> =>
  change(c, id, (d) => {
    const { ofItsDay, ...rest } = d;
    const day = i.ofItsDay === undefined ? ofItsDay : i.ofItsDay ? (ofItsDay ?? { by, at: now.toISOString() }) : undefined;
    return { ...rest, ...(i.title !== undefined ? { title: i.title } : {}), ...(day !== undefined ? { ofItsDay: day } : {}) };
  });
/** Kept by a person after an assistant handed it over. */
export const acceptFinished = (c: Where, id: string, by: string, now = new Date()): Promise<FinishedDoc> =>
  change(c, id, (d) => {
    if (d.waiting === undefined) return refuse('it is kept already', 'kept');
    const { waiting: _w, ...rest } = d;
    return { ...rest, by, at: now.toISOString() };
  });
export async function endFinished(c: Where, id: string, by: string, now = new Date()): Promise<FinishedDoc> {
  const d = await change(c, id, (cur) => ({
    ...cur,
    trace: { ...cur.trace, rests: [], sources: [] },
    ended: { by, at: now.toISOString() },
  }));
  for (const v of d.versions) await store(c).delete(fileKey(id, v.n));
  return d;
}

/** The figures of a piece that a person can be shown and may change. */
export const figuresAt = (text: string) => figuresIn(text);
