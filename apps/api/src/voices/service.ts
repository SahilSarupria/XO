/** ADR 0180, 0181 — a pile of words: begun, added to, sorted by a person where XO sorted it wrong, asked, acted on and answered. */
import { createHash } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import type { Fact } from '@xo/drafts';
import { add, answerVoices, did, drop, EMPTY_BOOK, inGroup, join, kept, keyOf, LIMITS, put, readVoices, rename, squash, tallies, teach, undid, type Answered, type Book, type Said, type Tone, type Voice } from '@xo/voices'; // prettier-ignore
import type { GovernedDeps } from '../chat/governed.js';
import { keepWritten, type Draft } from '../drafts/service.js';
import type { Where } from '../ways/service.js';
import type { Brought } from './bring.js';
import { sortedByModel } from './model.js';
import { allPiles, changePile, getPile, inUse, newPileId, putPile, type KeptPile } from './store.js';
import { dayWords, pileLine, readPile, saidShown, todayOf, voicesBy, type PileLine, type SaidShown } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
const WHY: Readonly<Record<string, string>> = {
  no_group: 'That group is not there any more.',
  no_name: 'Give it a name.',
  same_name: 'There is a group of that name already. Join the two instead.',
  too_many: `A pile has up to ${LIMITS.groups} groups.`,
  no_words: 'XO found no word in that by which it could tell what belongs there.',
};
const book =
  (f: (b: Book) => Book) =>
  (b: Book): Book => {
    try {
      return f(b);
    } catch (e) {
      const why = (e as Error).message;
      return refuse(WHY[why] ?? 'That could not be changed.', why);
    }
  };
export interface Modelled {
  readonly model?: (() => Promise<GovernedDeps | undefined>) | undefined;
  readonly onModel?: (() => void) | undefined;
}
export interface Given extends Modelled {
  readonly name: string;
  readonly voices: readonly Voice[];
  readonly timezone: string;
  readonly from?: Brought['from'];
  readonly file?: string;
  readonly handed?: string;
  readonly now?: Date;
}
const same = (v: Voice): string => `${keyOf(v.text)}|${v.day ?? ''}|${(v.who ?? '').toLowerCase()}`;
const digest = (l: readonly Voice[]): string => createHash('sha256').update(l.map(same).join('\n')).digest('hex');
/** The words of each, with an id of their own here. The same thing written by the same person on the same day is there once. */
function taken(l: readonly Voice[], have: readonly Voice[], gen: number, today: string): Voice[] {
  const seen = new Set(have.map(same));
  return l
    .filter((v) => squash(v.text) !== '' && !seen.has(same(v)) && seen.add(same(v)) !== undefined)
    .map((v, i) => ({ ...v, id: `g${gen}n${i + 1}`, gen, ...(v.day === undefined ? { came: today } : {}) }));
}
/** Read once, and what came of it is the book from then on; what stays open the workspace's model may sort. */
async function settle(voices: readonly Voice[], b: Book, m: Modelled): Promise<{ readonly book: Book; readonly byModel: number }> {
  const r = readVoices(voices, b);
  const first = kept(r, b);
  if (m.model === undefined || !r.said.some((s) => s.group === undefined || s.tone === 'plain')) return { book: first, byModel: 0 };
  const deps = await m.model();
  if (deps === undefined) return { book: first, byModel: 0 };
  m.onModel?.();
  const x = await sortedByModel(deps, r, voices, first);
  return { book: x.book, byModel: x.put };
}
export async function startPile(c: Where, me: string, g: Given): Promise<KeptPile> {
  const now = g.now ?? new Date();
  const at = now.toISOString();
  const voices = taken(g.voices, [], 0, todayOf({ timezone: g.timezone }, now)).slice(0, LIMITS.voices);
  if (voices.length === 0) return refuse('XO found no words in that.', 'nothing');
  // the same pile once more is the one that is here, with what was put right
  const sum = digest(voices);
  const have = (await allPiles(c)).find((r) => r.ended === undefined && r.came.length === 1 && digest(r.voices) === sum);
  if (have !== undefined) return have;
  const s = await settle(voices, EMPTY_BOOK, g);
  return putPile(c, {
    schema: 'xo.voices.v1', pileId: newPileId(), at, by: me, changed: at, timezone: g.timezone, name: squash(g.name).slice(0, 80) || 'What people say',
    voices, book: s.book, came: [{ at, by: me, people: voices.length, ...(g.file !== undefined ? { file: g.file.slice(0, 120) } : {}) }],
    ...(g.from !== undefined ? { from: g.from } : {}), answered: {}, seen: {}, ...(s.byModel > 0 ? { byModel: s.byModel } : {}), ...(g.handed !== undefined ? { handed: g.handed.slice(0, 60) } : {}),
  }); // prettier-ignore
}
const heads = (l: readonly string[] | undefined): string => (l ?? []).map((h) => h.toLowerCase().trim()).join('|');
/** The pile a file goes on with: the same headings, and one that is kept. */
export async function goesOnWith(c: Where, b: Brought): Promise<KeptPile | undefined> {
  if (b.from.head === undefined) return undefined;
  return (await allPiles(c)).find((r) => inUse(r) && r.from?.head !== undefined && heads(r.from.head) === heads(b.from.head));
}
/** More of the same: what is new is added, sorted into the groups that are there. */
export async function addTo(c: Where, me: string, id: string, g: Pick<Given, 'voices' | 'from' | 'file' | 'model' | 'onModel' | 'now'>): Promise<{ readonly pile: KeptPile; readonly added: number }> {
  const now = g.now ?? new Date();
  const at = now.toISOString();
  const r = await getPile(c, id);
  const gen = r.came.length;
  const more = taken(g.voices, r.voices, gen, todayOf(r, now)).slice(0, LIMITS.voices - r.voices.length);
  if (more.length === 0) return { pile: r, added: 0 };
  const voices = [...r.voices, ...more];
  const s = await settle(voices, r.book, g);
  const pile = await changePile(c, id, (x) => {
    if (x.changed !== r.changed) return refuse('Somebody changed this just now. Try it once more.', 'changed');
    return { ...x, voices, book: s.book, changed: at, came: [...x.came, { at, by: me, people: more.length, ...(g.file !== undefined ? { file: g.file.slice(0, 120) } : {}) }], byModel: (x.byModel ?? 0) + s.byModel, ...(g.from !== undefined ? { from: g.from } : {}) }; // prettier-ignore
  });
  return { pile, added: more.length };
} // prettier-ignore
export async function keepPile(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptPile> {
  const at = now.toISOString();
  const names = new Set((await allPiles(c)).filter((x) => x.pileId !== id && inUse(x)).map((x) => x.name.toLowerCase()));
  return changePile(c, id, (x) => {
    if (!yes) {
      const { kept: _k, ...rest } = x;
      return { ...rest, changed: at };
    }
    const { ended: _e, ...rest } = x;
    let name = x.name;
    for (let k = 2; names.has(name.toLowerCase()); k++) name = `${x.name} ${k}`;
    return { ...rest, name, kept: x.kept ?? { at, by }, changed: at };
  });
}
export const endPile = (c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptPile> =>
  changePile(c, id, (x) => {
    const { ended: _e, ...rest } = x;
    return { ...rest, ...(yes ? { ended: { at: now.toISOString(), by } } : {}), changed: now.toISOString() };
  });
export const namePile = (c: Where, id: string, name: string, now = new Date()): Promise<KeptPile> =>
  changePile(c, id, (x) => ({ ...x, name: squash(name).slice(0, 80), changed: now.toISOString() }));

export type Sorting =
  | { readonly do: 'name'; readonly group: string; readonly name: string }
  | { readonly do: 'join'; readonly group: string; readonly with: string }
  | { readonly do: 'add'; readonly name: string; readonly words?: readonly string[] }
  | { readonly do: 'teach'; readonly group: string; readonly words: readonly string[] }
  | { readonly do: 'drop'; readonly group: string }
  | { readonly do: 'put'; readonly said: string; readonly group: string | null; readonly tone?: Tone }
  | { readonly do: 'did'; readonly group: string; readonly day: string; readonly note?: string }
  | { readonly do: 'undid'; readonly group: string; readonly day: string };
/** What a person puts right. All of it is kept as words, so the next pile is sorted the same way. */
export async function sortPile(c: Where, id: string, s: Sorting, now = new Date()): Promise<KeptPile> {
  const gid = `o:${now.getTime().toString(36)}`;
  return changePile(c, id, (r) => {
    const f = ((): ((b: Book) => Book) => {
      switch (s.do) {
        case 'name':
          return (b) => rename(b, s.group, s.name);
        case 'join':
          return (b) => join(b, s.group, s.with);
        case 'add':
          return (b) => add(b, s.name, s.words ?? [], gid);
        case 'teach':
          return (b) => teach(b, s.group, s.words);
        case 'drop':
          return (b) => drop(b, s.group);
        case 'did':
          return (b) => did(b, s.group, s.day, s.note);
        case 'undid':
          return (b) => undid(b, s.group, s.day);
        case 'put': {
          const x = readPile(r).said.find((y) => y.id === s.said);
          const v = x === undefined ? undefined : r.voices.find((y) => y.id === x.voice);
          if (x === undefined || v === undefined) return refuse('That is not in this pile.', 'no_said');
          return (b) => put(b, v.text.slice(x.from, x.to), s.group, s.tone);
        }
      }
    })();
    const next = book(f)(r.book);
    return { ...r, book: kept(readVoices(r.voices, next), next), changed: now.toISOString() };
  });
}
const mark = (field: 'seen' | 'answered') => (c: Where, id: string, voice: string, by: string, yes: boolean, now = new Date()): Promise<KeptPile> =>
  changePile(c, id, (r) => {
    if (!r.voices.some((v) => v.id === voice)) return refuse('That is not in this pile.', 'no_voice');
    const { [voice]: _was, ...rest } = r[field];
    return { ...r, [field]: yes ? { ...rest, [voice]: { at: now.toISOString(), by } } : rest, changed: now.toISOString() };
  }); // prettier-ignore
export const seenBy = mark('seen');
export const answeredBy = mark('answered');
export async function listPiles(c: Where): Promise<PileLine[]> {
  const all = (await allPiles(c)).filter((r) => inUse(r) || (r.handed !== undefined && r.kept === undefined && r.ended === undefined));
  return all.map(pileLine).sort((a, b) => b.serious - a.serious || a.name.localeCompare(b.name));
}

// ---- asked and shown -------------------------------------------------------------------------------------------------------------------------

export interface Wanted {
  readonly group?: string | undefined;
  readonly tone?: Tone | undefined;
  readonly month?: string | undefined;
  readonly ids?: readonly string[] | undefined;
  readonly word?: string | undefined;
}
export const PAGE = 24;
/** The words behind a number, those that say most first. */
export function saidIn(r: KeptPile, w: Wanted, skip = 0, now = new Date()): { readonly said: readonly SaidShown[]; readonly all: number } {
  const by = voicesBy(r);
  const read = readPile(r);
  const rank = (s: Said): number => (s.serious !== undefined && s.serious !== 'leaving' ? 0 : 1) + (s.tone === 'plain' ? 1 : 0);
  const day = (s: Said): string => { const v = by.get(s.voice)!; return v.day ?? v.came ?? ''; }; // prettier-ignore
  const ids = w.ids === undefined ? undefined : new Set(w.ids);
  const l = read.said
    .filter((s) => (ids === undefined || ids.has(s.id)) && (w.group === undefined || inGroup(s, w.group)) && (w.tone === undefined || s.tone === w.tone) && (w.month === undefined || day(s).startsWith(w.month)) && (w.word === undefined || by.get(s.voice)!.text.toLowerCase().includes(w.word.toLowerCase())))
    .sort((a, b) => rank(a) - rank(b) || day(b).localeCompare(day(a))); // prettier-ignore
  const today = todayOf(r, now);
  return { said: l.slice(skip, skip + PAGE).map((s) => saidShown(s, r, by, today)), all: l.length };
}
export const askPile = (r: KeptPile, q: string, now = new Date()): Answered =>
  answerVoices(q, { read: readPile(r), voices: r.voices, today: todayOf(r, now) });

// ---- answered --------------------------------------------------------------------------------------------------------------------------------

const first = (who: string | undefined): string => (who === undefined || /@/.test(who) ? '' : squash(who));
/** A letter to one of them, about what they said. A person fills in what is to be said, and sends it. */
export async function answerTo(c: Where, me: string, r: KeptPile, said: string, now = new Date()): Promise<Draft> {
  const s = readPile(r).said.find((x) => x.id === said);
  const v = s === undefined ? undefined : r.voices.find((x) => x.id === s.voice);
  if (s === undefined || v === undefined) return refuse('That is not in this pile.', 'no_said');
  const facts: Fact[] = [];
  const keep = (label: string, as: string): string => {
    if (as !== '' && !facts.some((f) => f.as === as)) facts.push({ id: `f${facts.length + 1}`, label, as, from: { kind: 'name' } });
    return as;
  };
  const quote = squash(v.text.slice(s.from, s.to)).replace(/[.!?\s]+$/, '');
  const name = first(v.who);
  const did = readPile(r)
    .groups.find((g) => g.id === s.group)
    ?.did?.at(-1);
  const lines = [
    name === '' ? 'Hello,' : `Dear ${name},`, '',
    `thank you for telling us${v.day !== undefined ? ` on ${keep('The day they wrote', dayWords(v.day, ''))}` : ''}: “${keep('What they wrote', quote)}”.`, '',
    ...(did?.note !== undefined ? [`This is what we did about it: ${keep('What was done', did.note.replace(/[.!?\s]+$/, ''))}.`, ''] : []),
    '[what you want to say]', '',
    s.tone === 'good' ? 'Thank you,' : 'Kind regards,', (c.workspace.name ?? '').trim() === '' ? 'We' : c.workspace.name!.trim(),
  ]; // prettier-ignore
  return keepWritten(c, me, {
    what: 'message', called: 'letter', title: `To ${name === '' ? 'whoever wrote it' : name}`, subject: s.tone === 'good' ? 'Thank you for your words' : 'What you told us',
    to: { name: name === '' ? 'whoever wrote it' : name, ...(v.mail !== undefined ? { email: v.mail } : {}) }, text: lines.join('\n'), facts, blanks: [{ label: 'what you want to say', say: [] }],
  }, `answer ${name === '' ? 'one of them' : name} about ${r.name}`, now); // prettier-ignore
}
/** What was said most and what was done about it, for everybody who spoke: a page to finish and to send or put up. */
export async function toldThem(c: Where, me: string, r: KeptPile, now = new Date()): Promise<Draft> {
  const w = readPile(r);
  const t = tallies(w, r.voices).filter((x) => x.group !== '-');
  const facts: Fact[] = [];
  const n = (label: string, x: number): string => {
    const as = String(x);
    if (!facts.some((f) => f.as === as)) facts.push({ id: `f${facts.length + 1}`, label, as, from: { kind: 'name' } });
    return as;
  };
  const name = (id: string): string => w.groups.find((g) => g.id === id)!.name;
  const good = [...t].sort((a, b) => b.good - a.good).filter((x) => x.good >= 2).slice(0, 3); // prettier-ignore
  const bad = [...t].sort((a, b) => b.bad + b.wish - (a.bad + a.wish)).filter((x) => x.bad + x.wish >= 2).slice(0, 4); // prettier-ignore
  const blanks: string[] = [];
  const lines = [
    `${n('How many spoke', r.voices.length)} of you told us how you found it. Thank you. This is what we heard, and what we do about it.`,
    '',
  ];
  if (good.length > 0) lines.push('What you like', '', ...good.map((x) => `- ${name(x.group)}: ${n(name(x.group), x.good)} of you`), '');
  if (bad.length > 0) lines.push('What we do about the rest', '');
  for (const x of bad) {
    const d = w.groups.find((g) => g.id === x.group)!.did?.at(-1);
    const blank = `what you do about ${name(x.group).toLowerCase()}`;
    if (d?.note === undefined) blanks.push(blank);
    lines.push(`- ${name(x.group)} (${n(name(x.group), x.bad + x.wish)} of you): ${d?.note ?? `[${blank}]`}`);
  }
  lines.push('', (c.workspace.name ?? '').trim() === '' ? 'Thank you' : c.workspace.name!.trim());
  return keepWritten(c, me, { what: 'notice', called: 'notice', title: 'You said, we did', subject: 'You said, we did', text: lines.join('\n'), facts, blanks: blanks.map((label) => ({ label, say: [] })) }, `you said, we did: ${r.name}`, now); // prettier-ignore
}
