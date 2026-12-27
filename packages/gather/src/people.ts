/**
 * ADR 0146 — who is asked for what, and how far each of them is. One person is asked once: whoever is on several rows gets one page for all of
 * them. A piece is one thing about one row; a person is done when every piece is there, or they have said that they cannot give it.
 */
import { readDay } from '@xo/list-work';
import { NONE, orderOf } from './check.js';
import type { Ask } from './kinds.js';
import { isGap } from './read.js';

export interface RowHere {
  /** What the row is known by. */
  readonly row: string;
  readonly label: string;
  readonly values: Readonly<Record<string, string>>;
}
export interface Piece {
  readonly id: string;
  readonly ask: string;
  /** The rows it is for: more than one where the same person comes several times. */
  readonly rows: readonly string[];
  /** Which row, where they are asked about more than one. */
  readonly of?: string;
  /** What the list has now. */
  readonly had?: string;
}
export interface Answer {
  readonly at: string;
  readonly value?: string;
  readonly files?: readonly { readonly sourceId: string; readonly name: string }[];
  /** They cannot give it, and why, in their words. */
  readonly cannot?: string;
  /** It was read from their file, and they said it is right. */
  readonly read?: true;
  /** Somebody here should look: what is odd about it. */
  readonly look?: string;
  /** Somebody here looked, or typed it in for them. */
  readonly by?: string;
  /** What they had said before: the list may still say it. */
  readonly before?: readonly string[];
}
export interface Person {
  readonly id: string;
  readonly label: string;
  readonly email?: string;
  readonly rows: readonly string[];
  readonly pieces: readonly Piece[];
  readonly answers: Readonly<Record<string, Answer>>;
  /** Read from what they sent, to be said yes to. */
  readonly reads?: Readonly<Record<string, string>>;
  /** Asked for once more, with the reason somebody here gave. */
  readonly again?: Readonly<Record<string, string>>;
  /** What they had said of a thing that was asked for once more: the list may still say it. */
  readonly was?: Readonly<Record<string, readonly string[]>>;
  readonly opened?: string;
  /** The day they asked to be reminded on. */
  readonly later?: string;
  /** Something is asked for once more: from this day a letter may say so. */
  readonly nudge?: string;
  /** "This is not for me", or taken off by somebody here. */
  readonly off?: { readonly at: string; readonly note?: string; readonly by?: string };
  readonly done?: string;
}

/** How long before its end something is asked for again. */
export const RENEW_DAYS = 30;
const DAY = 86_400_000;
/** Whether the list still needs it for this row. */
export function lacks(a: Ask, values: Readonly<Record<string, string>>, today: string, order?: 'dmy' | 'mdy'): boolean {
  if (a.column === undefined) return true;
  const v = values[a.column];
  if (isGap(v)) return !(a.none === true && (v ?? '').trim().toLowerCase() === NONE.toLowerCase());
  if (a.day === 'ends') {
    const d = readDay(v!, order ?? 'dmy');
    return d !== undefined && d.n < Math.floor(Date.parse(`${today}T00:00:00Z`) / DAY) + RENEW_DAYS;
  }
  return false;
}
const PERSONAL = new Set(['phone', 'email']);

export interface PeopleOptions {
  readonly today: string;
  /** The column with their address. */
  readonly email?: string;
  /** An id for a person of these rows, the same every time. */
  readonly idOf: (rows: readonly string[]) => string;
}
export function peopleOf(rows: readonly RowHere[], asks: readonly Ask[], o: PeopleOptions): Person[] {
  const groups = new Map<string, RowHere[]>();
  for (const r of rows) {
    const mail = o.email === undefined ? '' : (r.values[o.email] ?? '').trim().toLowerCase();
    const k = mail !== '' ? `m:${mail}` : `r:${r.row}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const orders = new Map(
    asks.map((a) => [a.id, a.column === undefined ? ('dmy' as const) : orderOf(rows.map((r) => r.values[a.column!] ?? ''))]),
  );
  const out: Person[] = [];
  for (const g of groups.values()) {
    const labels = new Set(g.map((r) => r.label.trim().toLowerCase()));
    const pieces: Piece[] = [];
    // rows of the same name are the same one, twice on the list
    const parts: RowHere[][] = labels.size <= 1 ? [g] : g.map((r) => [r]);
    const need = (a: Ask, r: RowHere) =>
      a.check === true || lacks(a, r.values, o.today, orders.get(a.id)) || ended(a, asks, r, o.today, orders);
    const add = (a: Ask, of: readonly RowHere[], label?: string) => {
      const mine = of.filter((r) => need(a, r));
      if (mine.length === 0) return;
      const had = a.column === undefined ? undefined : mine.map((r) => (r.values[a.column!] ?? '').trim()).find((v) => !isGap(v));
      pieces.push({
        id: `${a.id}${parts.length > 1 && label !== undefined ? `_${of[0]!.row}` : ''}`,
        ask: a.id,
        rows: mine.map((r) => r.row),
        ...(label !== undefined ? { of: label } : {}),
        ...(had !== undefined ? { had } : {}),
      });
    };
    // what is theirs is asked once, whatever they have on the list
    for (const a of asks) if (parts.length > 1 && (PERSONAL.has(a.kind) || a.day === 'born')) add(a, g);
    for (const p of parts)
      for (const a of asks)
        if (!(parts.length > 1 && (PERSONAL.has(a.kind) || a.day === 'born'))) add(a, p, parts.length > 1 ? p[0]!.label : undefined);
    if (pieces.length === 0) continue;
    const mail = o.email === undefined ? '' : (g[0]!.values[o.email] ?? '').trim();
    out.push({
      id: o.idOf(g.map((r) => r.row)),
      label: g[0]!.label,
      ...(mail !== '' ? { email: mail } : {}),
      rows: g.map((r) => r.row),
      pieces,
      answers: {},
    });
  }
  return out;
}
/** A paper whose last day is over is asked for again, with its new last day. */
function ended(a: Ask, asks: readonly Ask[], r: RowHere, today: string, orders: ReadonlyMap<string, 'dmy' | 'mdy'>): boolean {
  if (a.kind !== 'file') return false;
  const end = asks.find((x) => x.on === a.id && x.day === 'ends' && x.column !== undefined);
  return end !== undefined && !isGap(r.values[end.column!]) && lacks(end, r.values, today, orders.get(end.id));
}

export type PieceState = 'missing' | 'in' | 'look' | 'cannot';
export function stateOf(p: Person, piece: string): PieceState {
  const a = p.answers[piece];
  if (a === undefined) return 'missing';
  if (a.look !== undefined && a.by === undefined) return 'look';
  return a.cannot !== undefined ? 'cannot' : 'in';
}
/** What stands on this one, for the same row: the last day on a certificate goes the way of the certificate. */
export function restsOn(p: Person, piece: string, asks: readonly Ask[]): readonly Piece[] {
  const x = p.pieces.find((y) => y.id === piece);
  return x === undefined ? [] : p.pieces.filter((y) => y.of === x.of && asks.find((a) => a.id === y.ask)?.on === x.ask);
}
/** Somebody here has yet to look at it: an odd answer, or a thing they cannot give, counted once with all that stands on it. */
export function toLook(p: Person, piece: string, asks: readonly Ask[]): boolean {
  const s = stateOf(p, piece);
  if (s === 'look') return true;
  if (s !== 'cannot' || p.answers[piece]!.by !== undefined) return false;
  return !p.pieces.some((y) => stateOf(p, y.id) === 'cannot' && restsOn(p, y.id, asks).some((z) => z.id === piece));
}
export type Standing = 'waiting' | 'opened' | 'some' | 'done' | 'off';
export const complete = (p: Person): boolean => p.off !== undefined || p.pieces.every((x) => p.answers[x.id] !== undefined);
export function standing(p: Person): Standing {
  if (p.off !== undefined) return 'off';
  if (p.pieces.every((x) => p.answers[x.id] !== undefined)) return 'done';
  return Object.keys(p.answers).length > 0 ? 'some' : p.opened !== undefined ? 'opened' : 'waiting';
}
/** The piece they are asked next, after this one where one is given, and round again to what they passed over. */
export function nextPiece(p: Person, after?: string): Piece | undefined {
  const open = p.pieces.filter((x) => p.answers[x.id] === undefined);
  if (after === undefined || open.length === 0) return open[0];
  const at = p.pieces.findIndex((x) => x.id === after);
  return p.pieces.slice(at + 1).find((x) => p.answers[x.id] === undefined) ?? open.find((x) => x.id !== after) ?? undefined;
}

export interface Count {
  readonly people: number;
  readonly done: number;
  readonly some: number;
  readonly opened: number;
  readonly waiting: number;
  readonly off: number;
  /** Answers somebody here should look at, and things that cannot be given. */
  readonly look: number;
  readonly pieces: number;
  readonly in: number;
  readonly asks: readonly {
    readonly id: string;
    readonly of: number;
    readonly in: number;
    readonly look: number;
    readonly cannot: number;
  }[];
}
export function countOf(people: readonly Person[], asks: readonly Ask[]): Count {
  const by = { done: 0, some: 0, opened: 0, waiting: 0, off: 0 };
  const n = new Map(asks.map((a) => [a.id, { id: a.id, of: 0, in: 0, look: 0, cannot: 0 }]));
  let look = 0;
  let pieces = 0;
  let all = 0;
  for (const p of people) {
    by[standing(p)]++;
    for (const x of p.pieces) {
      const c = n.get(x.ask);
      const s = stateOf(p, x.id);
      if (p.off !== undefined && s === 'missing') continue;
      pieces++;
      if (c !== undefined) c.of++;
      if (toLook(p, x.id, asks)) look++;
      if (s === 'in' || s === 'look') all++;
      if (c !== undefined) {
        if (s === 'in') c.in++;
        if (s === 'look') c.look++;
        if (s === 'cannot') c.cannot++;
      }
    }
  }
  return { people: people.length, ...by, look, pieces, in: all, asks: [...n.values()] };
}
