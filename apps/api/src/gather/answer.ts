/**
 * ADR 0147 — what somebody does on their page. An answer is held against what makes sense while they are still there; a paper is read, so that
 * its last day need not be typed; and whatever is odd is kept with the reason, for somebody here to look at.
 */
import { randomBytes } from 'node:crypto';
import { extname } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';
import {
  checkAnswer,
  complete,
  GATHER_LIMITS,
  NONE,
  nextPiece,
  peopleOf,
  plusDays,
  restsOn,
  RUNS_OUT,
  sameAnswer,
  type Answer,
  type Ask,
  type Checked,
  type Person,
  type Piece,
} from '@xo/gather';
import { know, readKnown, wantOf, type Known } from '@xo/papers';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { isPaper, wordsOf } from '../papers/store.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import { backOnTheLine } from '../whole-jobs/service.js';
import type { Where } from '../ways/service.js';
import { ANYBODY, changeGathering, changePerson, KEPT, type Gathering } from './store.js';

const FILES = new Set(['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.heic', '.heif', '.docx']);
const BY_TYPE: Readonly<Record<string, string>> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
export const askOf = (g: Gathering, p: Piece): Ask => g.asks.find((a) => a.id === p.ask)!;
export const pieceOf = (p: Person, id: string | null): Piece | undefined => p.pieces.find((x) => x.id === id);

/** Somebody who begins on the page anybody may open. */
export function newcomer(g: Gathering, id: string): Person {
  const [p] = peopleOf([{ row: id, label: '', values: {} }], g.asks, { today: g.at.slice(0, 10), idOf: () => id });
  return { ...p!, rows: [] };
}
/** Said after a firm's name, and written in more ways than one. */
const FIRM = new Set(['ltd', 'limited', 'llc', 'llp', 'inc', 'plc', 'gmbh', 'pvt', 'pty', 'corp']);
/** The word stands there, or one a single letter away, as a reader of photos gets them. */
export function standsIn(word: string, text: string): boolean {
  if (text.includes(word)) return true;
  if (word.length < 5) return false;
  const near = (x: string): boolean => {
    if (Math.abs(x.length - word.length) > 1) return false;
    let i = 0;
    while (i < word.length && word[i] === x[i]) i++;
    let j = 0;
    while (j < word.length - i && j < x.length - i && word[word.length - 1 - j] === x[x.length - 1 - j]) j++;
    return word.length - i - j <= 1 && x.length - i - j <= 1;
  };
  return text.split(/[^\p{L}]+/u).some(near);
}
const NAME = /\bnames?\b/i;
/** What somebody is called who came by the open page: the name they gave, or their address. */
export function calledFrom(g: Gathering, p: Person): string {
  if (g.mode === 'list') return p.label;
  const of = (f: (a: Ask) => boolean) =>
    p.pieces.filter((x) => f(askOf(g, x))).flatMap((x) => (p.answers[x.id]?.value !== undefined ? [p.answers[x.id]!.value!] : []))[0];
  return (of((a) => NAME.test(a.title)) ?? of((a) => a.kind === 'email') ?? of((a) => a.kind === 'phone') ?? 'Somebody').slice(0, 80);
}

export type Took =
  | { readonly kind: 'next'; readonly person: Person }
  | { readonly kind: 'problem'; readonly problem: string; readonly said?: string }
  | { readonly kind: 'sure'; readonly sure: string; readonly said: string }
  | { readonly kind: 'odd'; readonly person: Person; readonly odd: string };

const audit = (c: Where, g: Gathering, person: string, how: string) =>
  openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
    event: 'gathering.answered',
    actor: { identityId: `gathering:${g.gatherId}`, kind: 'system' },
    result: 'succeeded',
    target: { kind: 'gathering', id: g.gatherId },
    detail: { person, how },
  });

/** Puts an answer in its place: what they said before is kept beside it, and what would change the list is to be looked at. */
export async function put(
  c: Where,
  g: Gathering,
  person: string,
  piece: string,
  a: Omit<Answer, 'at'>,
  o: { readonly reads?: Readonly<Record<string, string>>; readonly now?: Date } = {},
): Promise<Person> {
  const at = (o.now ?? new Date()).toISOString();
  const stands = restsOn(g.people.find((p) => p.id === person) ?? newcomer(g, person), piece, g.asks).map((x) => x.id);
  const next = await changeGathering(c, g.gatherId, (now) =>
    changePerson(now, person, (p) => {
      const was = p.answers[piece];
      const before = [
        ...(p.was?.[piece] ?? []),
        ...(was?.before ?? []),
        ...(was?.value !== undefined && was.value !== a.value ? [was.value] : []),
      ].slice(-6);
      const { [piece]: _again, ...again } = p.again ?? {};
      // a new paper has its own last day: what was said about the one before is asked once more, with what stands on this one
      const kept = Object.entries(p.answers).filter(([k, y]) => {
        if (a.files === undefined || !stands.includes(k)) return true;
        const said = o.reads?.[k];
        return y.cannot === undefined && (said !== undefined ? said === y.value : was?.files === undefined);
      });
      const { later: _l, off: _o, nudge, ...rest } = p;
      const q: Person = {
        ...rest,
        answers: { ...Object.fromEntries(kept), [piece]: { ...a, at, ...(before.length > 0 ? { before } : {}) } },
        ...(o.reads !== undefined ? { reads: { ...p.reads, ...o.reads } } : {}),
        again,
        ...(nudge !== undefined && Object.keys(again).length > 0 ? { nudge } : {}),
      };
      const done = complete(q);
      return { ...q, label: calledFrom(now, q), ...(done ? { done: p.done ?? at } : {}) };
    }),
  );
  return next.people.find((p) => p.id === person)!;
}

export function tried(g: Gathering, piece: Piece, raw: string, sure: boolean, now = new Date()): Checked {
  const a = askOf(g, piece);
  return checkAnswer(a, raw, {
    today: now.toISOString().slice(0, 10),
    ...(piece.had !== undefined ? { had: piece.had } : {}),
    ...(g.usual[a.id] !== undefined ? { others: g.usual[a.id]! } : {}),
    ...(g.order[a.id] !== undefined ? { order: g.order[a.id]! } : {}),
    sure,
  });
}
/** Words, a choice, a day: as they came, checked. */
export async function takeValue(
  c: Where,
  g: Gathering,
  person: Person,
  piece: Piece,
  raw: string,
  sure: boolean,
  now = new Date(),
): Promise<Took> {
  const a = askOf(g, piece);
  const order = g.order[a.id];
  const had = piece.had;
  const x = tried(g, piece, raw, sure, now);
  if (!x.ok)
    return 'sure' in x ? { kind: 'sure', sure: x.sure, said: x.value } : { kind: 'problem', problem: x.problem, said: raw.slice(0, 2000) };
  const same = had !== undefined && sameAnswer(a, had, x.value, order);
  const look = x.look ?? (had !== undefined && !same ? `The list says ${had}` : undefined);
  const read = person.reads?.[piece.id];
  const p = await put(
    c,
    g,
    person.id,
    piece.id,
    {
      value: same ? had : x.value,
      ...(look !== undefined ? { look } : {}),
      ...(read !== undefined && read === x.value ? { read: true as const } : {}),
    },
    { now },
  );
  await audit(c, g, person.id, 'value');
  return { kind: 'next', person: p };
}
export async function takeCannot(c: Where, g: Gathering, person: Person, piece: Piece, why: string, now = new Date()): Promise<Person> {
  const cannot = why.replace(/\s+/g, ' ').trim().slice(0, GATHER_LIMITS.text);
  // what stands on it cannot be given either, and is not asked for
  for (const x of restsOn(person, piece.id, g.asks))
    if (person.answers[x.id] === undefined) await put(c, g, person.id, x.id, { cannot }, { now });
  const p = await put(c, g, person.id, piece.id, { cannot }, { now });
  await audit(c, g, person.id, 'cannot');
  return p;
}
/** What the list has is still right. */
export async function takeSame(c: Where, g: Gathering, person: Person, piece: Piece, now = new Date()): Promise<Person> {
  const p = await put(c, g, person.id, piece.id, { value: piece.had ?? NONE }, { now });
  await audit(c, g, person.id, 'same');
  return p;
}

const plainName = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const known = async (
  c: Where,
  s: { readonly sourceId: string; readonly originalFilename: string; readonly digestSha256: string },
): Promise<Known | undefined> => {
  const words = await wordsOf(c, { sourceId: s.sourceId, name: s.originalFilename, digest: s.digestSha256 }).catch(() => undefined);
  return words === undefined ? undefined : know(s.sourceId, words);
};
/** The day, the number or the name that stands on what they sent, for what is asked about it. */
function readOff(k: Known, title: string, kind: Ask['kind']): string | undefined {
  const want = wantOf(title);
  if (want === undefined) return undefined;
  const r = readKnown([k], [kind === 'date' ? { ...want, kind: 'date' } : want], {})[0]?.values[0];
  if (r === undefined || r.doubt === 'guess') return undefined;
  const v = String(r.value).trim();
  return kind === 'date' ? (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined) : v.slice(0, 200);
}

export interface FileIn {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}
/** Photos or files: kept as documents here, read where they are papers, and looked at for what is plainly wrong. */
export async function takeFiles(
  c: Where,
  g: Gathering,
  person: Person,
  piece: Piece,
  files: readonly FileIn[],
  now = new Date(),
): Promise<Took> {
  const a = askOf(g, piece);
  const some = files.filter((f) => f.bytes.length > 0);
  if (some.length === 0) return { kind: 'problem', problem: 'Please add a photo or a file' };
  if (some.length > KEPT.files) return { kind: 'problem', problem: `Up to ${KEPT.files} files at once` };
  const kept: { sourceId: string; name: string }[] = [];
  const reads: Record<string, string> = {};
  let look: string | undefined;
  let odd: string | undefined;
  const today = now.toISOString().slice(0, 10);
  const wants = person.pieces.filter((x) => askOf(g, x).on === a.id && x.rows.join() === piece.rows.join());
  for (const [i, f] of some.entries()) {
    const ext = FILES.has(extname(f.name).toLowerCase())
      ? extname(f.name).toLowerCase()
      : BY_TYPE[f.type.toLowerCase().split(';')[0]!.trim()];
    if (ext === undefined) return { kind: 'problem', problem: 'That kind of file cannot be read here. A photo, a PDF or a Word file can' };
    if (f.bytes.length > KEPT.bytes) return { kind: 'problem', problem: 'That file is too large: up to 15 MB' };
    const name = `${plainName(`${person.label !== '' ? person.label : 'Somebody'} - ${piece.of !== undefined ? `${piece.of} - ` : ''}${a.title}`).slice(0, 120)}${some.length > 1 ? ` ${i + 1}` : ''}${ext}`;
    let source;
    try {
      source = await storeSourceBytes(
        {
          workspace: c.workspace,
          dataConfig: c.dataConfig,
          identityId: g.by,
          audit: async (entry) => {
            await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({
              ...entry,
              actor: { identityId: `gathering:${g.gatherId}`, kind: 'system' },
            });
          },
        },
        name,
        ext,
        inferMediaType(ext, undefined),
        f.bytes,
        { kind: 'gathered', gatherId: g.gatherId, folder: `Asked for/${plainName(g.name).slice(0, 80)}` },
      );
    } catch (e) {
      if (e instanceof XoError && e.code === ErrorCode.INVALID_ARGUMENT)
        return { kind: 'problem', problem: 'That file cannot be opened. Is it whole? A photo of it will do' };
      throw e;
    }
    kept.push({ sourceId: source.sourceId, name });
    const paper = RUNS_OUT.test(a.title) || wants.length > 0;
    if (!paper || !isPaper({ extension: ext })) continue;
    const k = await known(c, source);
    if (k === undefined || k.laid.cells.length < 3) {
      if (some.length === 1) {
        odd = 'We cannot read anything on this. Is the whole paper on it, and is it sharp?';
        look = 'XO could not read anything on it';
      }
      continue;
    }
    for (const w of wants) {
      const x = askOf(g, w);
      const v = reads[w.id] ?? readOff(k, x.day === 'ends' ? 'expiry date' : x.title.replace(a.title, '').trim() || x.title, x.kind);
      if (v !== undefined) reads[w.id] = v;
    }
    const ends = wants.length === 0 ? readOff(k, 'expiry date', 'date') : undefined;
    if (ends !== undefined && ends < today) {
      odd = `This seems to have ended on ${new Date(`${ends}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}. Do you have a newer one?`;
      look = `It seems to have ended on ${ends}`;
    }
    // a paper with somebody else's name on it is worth a look; nothing is said to the one who sent it
    if (look === undefined && g.mode === 'list') {
      const said = k.laid.cells
        .map((x) => x.text)
        .join(' ')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase();
      const parts = person.label
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .filter((w) => w.length > 2 && !FIRM.has(w));
      // of somebody's own name every part counts: the paper of a brother or a wife has one of them too
      const own = parts.length >= 2 && parts.length <= 3 && !/\d/.test(person.label);
      if (parts.length > 0 && (own ? parts.some((w) => !standsIn(w, said)) : !parts.some((w) => said.includes(w))))
        look = `“${person.label}” does not stand on it`;
    }
  }
  const p = await put(
    c,
    g,
    person.id,
    piece.id,
    {
      files: kept,
      ...(look !== undefined
        ? { look }
        : piece.had !== undefined && !/^(?:yes|y|true|on file)$/i.test(piece.had)
          ? { look: `The list says ${piece.had}` }
          : {}),
    },
    { reads, now },
  );
  await audit(c, g, person.id, 'file');
  return odd !== undefined ? { kind: 'odd', person: p, odd } : { kind: 'next', person: p };
}

// ---- later, not for me -----------------------------------------------------------------------------------------------------------------

const DAY_NAME = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
/** Days a reminder can be put off to: tomorrow, two or three days on, and the Monday after; none past the last day. */
export function laterDays(g: Gathering, today: string): readonly { readonly day: string; readonly said: string }[] {
  const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
  const monday = plusDays(today, (8 - wd) % 7 || 7);
  const all = [
    { day: plusDays(today, 1), said: 'Tomorrow' },
    { day: plusDays(today, 3), said: DAY_NAME(plusDays(today, 3)) },
    { day: monday, said: 'Next Monday' },
    { day: plusDays(today, 14), said: 'In two weeks' },
  ];
  const last = g.until !== undefined && g.until > today ? g.until : g.closes;
  return all.filter((d, i) => d.day <= last && all.findIndex((y) => y.day === d.day) === i);
}
export async function putOff(c: Where, g: Gathering, person: string, day: string): Promise<Person> {
  const next = await changeGathering(c, g.gatherId, (now) => changePerson(now, person, (p) => ({ ...p, later: day })));
  await audit(c, g, person, 'later');
  const p = next.people.find((x) => x.id === person)!;
  // the last reminder may be behind them: the day they chose holds all the same
  if (g.jobId !== undefined) await backOnTheLine(c, g.jobId, p.rows).catch(() => undefined);
  return p;
}
export async function notForMe(c: Where, g: Gathering, person: string, note: string | undefined, now = new Date()): Promise<Person> {
  const next = await changeGathering(c, g.gatherId, (x) =>
    changePerson(x, person, (p) => {
      const { off: _o, ...rest } = p;
      return note === undefined ? rest : { ...rest, off: { at: now.toISOString(), ...(note !== '' ? { note: note.slice(0, 500) } : {}) } };
    }),
  );
  await audit(c, g, person, note === undefined ? 'for_me' : 'not_for_me');
  return next.people.find((p) => p.id === person)!;
}
export const opened = (c: Where, g: Gathering, person: string, now = new Date()): Promise<Gathering> =>
  changeGathering(c, g.gatherId, (x) => changePerson(x, person, (p) => (p.opened !== undefined ? p : { ...p, opened: now.toISOString() })));
/** Somebody new, on the page anybody may open: they get a page of their own with their first answer. */
export async function begins(c: Where, g: Gathering, now = new Date()): Promise<Person | undefined> {
  const id = `p${randomBytes(10).toString('hex')}`;
  let p: Person | undefined;
  await changeGathering(c, g.gatherId, (x) => {
    if (x.people.length >= GATHER_LIMITS.open) return x;
    p = { ...newcomer(x, id), opened: now.toISOString() };
    return { ...x, people: [...x.people, p] };
  });
  return p;
}
export { ANYBODY, nextPiece };
