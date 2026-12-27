/**
 * ADR 0150 — each one hears their own part, and nobody else's. Letters are a whole job of the one engine and wait for a person's yes. After a
 * change only those are written to for whom something is new since what they were told last.
 */
import { complete } from '@xo/gather';
import {
  differs,
  letterOf,
  newsWords,
  NEWS_COLUMN,
  partOf,
  PART_COLUMN,
  toPlaces,
  wordsOf,
  type Placed,
  type PlanSpec,
  type RowHere,
} from '@xo/placing';
import { columnFacts } from '@xo/understanding';
import { personColumn, type Message } from '@xo/ways';
import { readDoc } from '../state/json-doc.js';
import type { Where } from '../ways/service.js';
import { gatherKey, state as gatherState, type Gathering } from '../gather/store.js';
import { lineShown } from '../whole-jobs/look.js';
import { nowIn, print, type Sight } from '../whole-jobs/rows.js';
import { getWhole, worldWith } from '../whole-jobs/service.js';
import { getPlacing, type Placing, type Sent } from './store.js';
import type { PlacingNow } from './view.js';
import { isBlind, lay, rowsFor, type Worked } from './work.js';

/** Which sending a whole job is about: `pc_….3`. */
export const boardId = (placingId: string, no: number): string => `${placingId}.${no}`;
const partsOf = (board: string): { readonly id: string; readonly no: number } => ({
  id: board.split('.')[0]!,
  no: Number(board.split('.')[1]),
});

export const receiversOf = (s: PlanSpec, w: Pick<Worked, 'rows' | 'placeRows'>): readonly RowHere[] => (toPlaces(s) ? w.placeRows : w.rows);
/** Those who have a part in it. */
export function inIt(s: PlanSpec, w: Pick<Worked, 'rows' | 'placeRows'>, placed: Placed): readonly RowHere[] {
  if (toPlaces(s)) return w.placeRows.filter((r) => (placed[r.id] ?? []).length > 0);
  const somewhere = new Set(Object.values(placed).flat());
  return w.rows.filter((r) => somewhere.has(r.id));
}
const THING: Readonly<Record<PlanSpec['kind'], string>> = {
  shifts: 'their shifts',
  groups: 'their place',
  slots: 'their time',
  turns: 'their turns',
  share: 'what is theirs',
};
export function lettersOf(s: PlanSpec, w: Worked, placed: Placed): PlacingNow['letters'] {
  const all = inIt(s, w, placed);
  return { people: all.length, mail: all.filter((r) => r.mail !== undefined).length, thing: THING[s.kind] };
}
const list = (s: PlanSpec): string | undefined => (toPlaces(s) ? s.places?.about : s.who.about);
/** What somebody was told last; nothing, where they were told nothing yet. */
const toldTo = (p: Pick<Placing, 'sends'>, id: string): readonly string[] | undefined =>
  [...p.sends].reverse().find((x) => x.told[id] !== undefined)?.told[id];
const folkOf = (w: Worked): ReadonlyMap<string, RowHere> => new Map(w.rows.map((r) => [r.id, r]));
const theirs = (p: Placing, w: Worked, id: string): readonly string[] => wordsOf(id, p.spec, w.built.problem.places, p.placed, folkOf(w));
/** Those for whom something is other than what they were told. */
export function newsFor(p: Placing, w: Worked): readonly RowHere[] {
  return receiversOf(p.spec, w).filter((r) => {
    const d = differs(toldTo(p, r.id) ?? [], theirs(p, w, r.id));
    return d.now.length + d.gone.length > 0;
  });
}
/** The columns a list of things is told with: two that say what one of them is. */
const saying = (s: PlanSpec, ws: Awaited<ReturnType<typeof worldWith>>): readonly string[] => {
  if (!toPlaces(s)) return [];
  const d = ws.datasets.find((x) => x.id === s.who.about);
  if (d === undefined) return [];
  const facts = columnFacts(d);
  const name = personColumn(facts);
  return facts
    .filter((f) => f.header !== name && f.filled >= 0.8 && f.email < 0.3 && f.header.length <= 40)
    .slice(0, 2)
    .map((f) => f.header);
};
export interface LetterDraft {
  readonly message: Message;
  /** The first of them, as it reads for them. */
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly to: readonly RowHere[];
  /** Those with no address, by name. */
  readonly without: readonly string[];
  readonly parts: Readonly<Record<string, readonly string[]>>;
  readonly told: Readonly<Record<string, readonly string[]>>;
  readonly news: Readonly<Record<string, string>>;
}
const NOTHING = 'Nothing any more.';
export async function letterFor(c: Where, p: Placing, me: string, changed: boolean, message?: Message): Promise<LetterDraft> {
  const ws = await worldWith(c, me);
  const w = await lay(p.spec, ws, nowIn(p.timezone, new Date()).day, []);
  if ('blind' in w) return { message: message ?? { subject: p.spec.name, body: '' }, to: [], without: [], parts: {}, told: {}, news: {} };
  const all = changed ? newsFor(p, w) : inIt(p.spec, w, p.placed);
  const to = all.filter((r) => r.mail !== undefined);
  const d = ws.datasets.find((x) => x.id === list(p.spec));
  const name = d === undefined ? undefined : personColumn(columnFacts(d));
  const sender = (c.workspace.name ?? '').trim() || 'We';
  const text = message ?? letterOf(p.spec, { sender, changed, ...(name !== undefined ? { hello: `Hello {${name}|there},` } : {}) });
  const people = folkOf(w);
  const more = saying(p.spec, ws);
  // whoever has no address is told by a person here: what they were told then is kept like the others'
  const told = Object.fromEntries(all.map((r) => [r.id, theirs(p, w, r.id)]));
  const parts = Object.fromEntries(to.map((r) => [r.id, partOf(r.id, p.spec, w.built.problem.places, p.placed, people, more)]));
  const news = Object.fromEntries(to.map((r) => [r.id, newsWords(differs(toldTo(p, r.id) ?? [], told[r.id]!))]));
  const first = to[0];
  return {
    message: text,
    ...(first !== undefined
      ? {
          like: {
            name: first.label,
            headers: [PART_COLUMN, NEWS_COLUMN, ...(name !== undefined ? [name] : [])],
            row: [parts[first.id]!.join('\n') || NOTHING, news[first.id]!, first.values[name ?? ''] ?? ''],
          },
        }
      : {}),
    to,
    without: all.filter((r) => r.mail === undefined).map((r) => r.label),
    parts,
    told,
    news,
  };
}

// ---- what the whole job asks -----------------------------------------------------------------------------------------------------------

const sending = async (c: Where, board: string): Promise<{ readonly p: Placing; readonly x: Sent } | undefined> => {
  const { id, no } = partsOf(board);
  const p = await getPlacing(c, id).catch(() => undefined);
  const x = p?.sends.find((y) => y.no === no);
  return p === undefined || x === undefined ? undefined : { p, x };
};
export async function sightOfBoard(c: Where, board: string): Promise<Sight> {
  const s = await sending(c, board);
  return { within: new Set(s?.x.to ?? []) };
}
/** The columns that are only there while letters are written, by the value somebody is known by: as the plan stood when it was sent. */
export async function boardColumns(
  c: Where,
  board: string,
  values: readonly string[],
): Promise<{ header: string; values: Record<string, string> }[]> {
  const s = await sending(c, board);
  const part: Record<string, string> = {};
  const news: Record<string, string> = {};
  for (const v of values) {
    const id = print(v.trim());
    if (s === undefined || !s.x.to.includes(id)) continue;
    part[v] = (s.x.parts[id] ?? []).join('\n') || NOTHING;
    news[v] = (s.x.news?.[id] ?? '') || 'Please look at it once more.';
  }
  return [
    { header: PART_COLUMN, values: part },
    { header: NEWS_COLUMN, values: news },
  ];
}
export async function sentOf(c: Where, p: Placing, me: string, w: Worked): Promise<PlacingNow['sent']> {
  const last = p.sends.at(-1);
  if (last === undefined) return undefined;
  const j = last.jobId === undefined ? undefined : await getWhole(c, last.jobId).catch(() => undefined);
  const l = j === undefined ? undefined : lineShown(j, me, (x) => x);
  return {
    at: last.at,
    no: last.no,
    ...(last.jobId !== undefined ? { jobId: last.jobId } : {}),
    changed: newsFor(p, w).filter((r) => r.mail !== undefined).length,
    waits: (l?.stops ?? []).flatMap((s) => s.waits),
    ...(l?.held !== undefined ? { held: l.held } : {}),
    over: l === undefined || l.state === 'finished',
  };
}
/** They were asked when they can: how many have said it. */
export async function askedOf(c: Where, p: Placing): Promise<PlacingNow['asking']> {
  if (p.gatherId === undefined) return undefined;
  const g = await readDoc<Gathering>(gatherState(c), gatherKey(p.gatherId));
  if (g === undefined) return undefined;
  const done = g.people.filter((x) => x.off === undefined && complete(x));
  return {
    gatherId: g.gatherId,
    done: done.length,
    of: g.people.filter((x) => x.off === undefined).length,
    fresh: done.filter((x) => x.rows.some((r) => (x.answers[g.asks[0]?.id ?? '']?.value ?? '') !== (p.heard?.values[r] ?? ''))).length,
  };
}
export { isBlind, rowsFor };
