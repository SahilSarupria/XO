/** ADR 0176 to 0178 — a paper as it is shown: what counts first, each with its place, the days on a line, and what stands in the paper all the same. */
import { nameHere } from '../routines/service.js';
import {
  away,
  byWeight,
  calledThem,
  cap,
  compareBlocks,
  dayWords,
  flagsOf,
  isSmall,
  moneyWords,
  opensOf,
  placeOf,
  sentencesOf,
  spanWords,
  squash,
  standOf,
  tileOf,
  TOPICS,
  whoIs,
  type Block,
  type Change,
  type Flag,
  type Open,
  type Part,
  type Place,
  type Point,
  type Print,
  type Swap,
  type Topic,
} from '@xo/small-print';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { inForce, PRINTS, type KeptPrint } from './store.js';

/** Days ahead at which a day comes up on Home: more for the last day to give notice, which nobody can make up for. */
export const AHEAD = { tell: 45, do: 14 } as const;
export interface PointShown {
  readonly id: string;
  readonly kind: Point['kind'];
  readonly who: Point['who'];
  readonly what: string;
  readonly items?: readonly string[];
  readonly cond?: string;
  readonly day?: string;
  readonly days?: string;
  readonly away?: string;
  readonly by?: true;
  readonly clock?: string;
  /** "each month", "within 5 working days after each delivery". */
  readonly rule?: string;
  /** How the day was worked out. */
  readonly counted?: { readonly words: string; readonly from: string; readonly day: string };
  readonly money?: readonly string[];
  readonly how?: string;
  readonly at: Place;
  readonly quote: string;
  readonly late?: true;
  readonly done?: { readonly at: string; readonly by: string };
  readonly byModel?: true;
}
export interface FlagShown {
  readonly day: string;
  readonly to?: string;
  readonly words: string;
  readonly away: string;
  readonly kind: Flag['kind'];
  readonly what: string;
  readonly point?: string;
  readonly how?: string;
  readonly past?: true;
  readonly done?: true;
}
export interface TileShown {
  readonly topic: Topic;
  readonly big: string;
  readonly small?: string;
  readonly silent?: true;
  readonly points: readonly string[];
  readonly places: readonly Place[];
}
export interface ChangeShown {
  readonly id: string;
  readonly kind: Change['kind'];
  readonly small?: true;
  readonly no?: string;
  readonly under?: string;
  readonly parts: readonly Part[];
  readonly swaps: readonly Swap[];
  readonly a?: number;
  readonly b?: number;
  readonly at?: Place;
}
export interface AgainstShown {
  readonly printId: string;
  readonly name: string;
  readonly same: number;
  readonly changes: readonly ChangeShown[];
  /** Which paragraph became which, for the ribbons. */
  readonly pairs: readonly { readonly a?: number; readonly b?: number; readonly same: boolean }[];
  /** How long each paragraph of the older one is, to draw it. */
  readonly was: readonly { readonly size: number; readonly head?: true }[];
  /** What it comes to: "Tell them by 31 Oct 2027" was, and is now. */
  readonly tiles: readonly { readonly topic: Topic; readonly was: string; readonly now: string }[];
  /** Hardly anything is alike: it may be another paper. */
  readonly far?: true;
}
export interface PrintShown {
  readonly printId: string;
  readonly name: string;
  readonly kind: Print['kind'];
  readonly file?: string;
  readonly ocr?: true;
  readonly cut?: true;
  readonly today: string;
  readonly day?: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly ended?: true;
  readonly replaced?: true;
  /** "3 things for you, the first by Fri 8 Jan". */
  readonly sum: string;
  readonly us: { readonly name?: string; readonly called?: string };
  readonly them: { readonly name?: string; readonly called: string };
  /** XO guessed which of the two this business is. */
  readonly guessed?: true;
  readonly contact?: string;
  readonly points: readonly PointShown[];
  readonly tiles: readonly TileShown[];
  readonly flags: readonly FlagShown[];
  /** Days that were counted from one nobody named for sure. */
  readonly ask?: { readonly what: 'start'; readonly why: string };
  readonly start?: { readonly day: string; readonly guessed?: true };
  readonly opens: readonly Open[];
  /** Sentences nothing was read from. */
  readonly left: readonly { readonly at: Place; readonly text: string }[];
  readonly blocks: readonly Block[];
  readonly against?: AgainstShown;
}
const only = <T extends object>(v: T | undefined, k: string): Record<string, T> => (v === undefined ? {} : { [k]: v });
export const todayOf = (r: Pick<KeptPrint, 'timezone'>, now = new Date()): string => nowIn(r.timezone, now).day;
/** With what a model pointed at, in the order of the paper. */
export const wholeOf = (r: KeptPrint): Print => {
  if (r.more.length === 0) return r.print;
  const at = new Set(r.more.map((m) => `${m.at.b}:${m.at.from}`));
  return {
    ...r.print,
    points: [...r.print.points, ...r.more].sort((a, b) => a.at.b - b.at.b || a.at.from - b.at.from),
    left: r.print.left.filter((l) => !at.has(`${l.b}:${l.from}`)),
  };
};
export const quoteOf = (p: Print, a: Place): string => squash(p.blocks[a.b]?.text.slice(a.from, a.to) ?? '');
const pointShown = (x: Point, r: KeptPrint, p: Print, today: string, names: ReadonlyMap<string, string>): PointShown => {
  const w = x.when;
  const d = r.done[x.id];
  return {
    id: x.id,
    kind: x.kind,
    who: x.who,
    what: x.what,
    ...only(x.items as string[] | undefined, 'items'),
    ...(x.cond !== undefined ? { cond: x.cond } : {}),
    ...(w?.day !== undefined
      ? {
          day: w.day,
          days: `${dayWords(w.day, today)}${w.to !== undefined ? ` to ${dayWords(w.to, today)}` : ''}${(x.more ?? []).map((m) => ` and ${dayWords(m, today)}`).join('')}`,
          away: away(w.day, today),
        }
      : {}),
    ...(w?.by === true ? { by: true as const } : {}),
    ...(w?.clock !== undefined ? { clock: w.clock } : {}),
    ...(w?.rule !== undefined ? { rule: w.rule } : {}),
    ...(w?.counted !== undefined
      ? {
          counted: {
            words: `${spanWords(w.counted.span)} ${w.counted.before === true ? 'before' : 'after'} ${w.counted.called}, ${dayWords(w.counted.day, today)}`,
            from: w.counted.from,
            day: w.counted.day,
          },
        }
      : {}),
    ...(x.money !== undefined && (x.kind === 'cost' || /\b(?:pay|refund|fee|charge)/i.test(x.what)) ? { money: x.money.slice(0, 4).map(moneyWords) } : {}), // prettier-ignore
    ...(x.how !== undefined ? { how: x.how } : {}),
    at: x.at,
    quote: quoteOf(p, x.at),
    ...(x.kind === 'do' && x.who !== 'them' && w?.day !== undefined && w.day < today && d === undefined ? { late: true as const } : {}),
    ...(d !== undefined ? { done: { at: d.at.slice(0, 10), by: names.get(d.by) ?? '' } } : {}),
    ...(x.byModel === true ? { byModel: true as const } : {}),
  };
};
/** What XO holds a day against that is no point of its own. */
const flagId = (f: Flag): string => f.point ?? (f.kind === 'tell' ? 'tell' : f.kind);
export function flagsShown(r: KeptPrint, today: string): FlagShown[] {
  return flagsOf(wholeOf(r), r.turned, today).map((f) => ({
    day: f.day,
    ...(f.to !== undefined ? { to: f.to } : {}),
    words: dayWords(f.day, today),
    away: away(f.day, today),
    kind: f.kind,
    what: f.what,
    ...(f.point !== undefined ? { point: f.point } : {}),
    ...(f.counted !== undefined
      ? { how: `${spanWords(f.counted.span)} ${f.counted.before === true ? 'before' : 'after'} ${f.counted.called}, ${dayWords(f.counted.day, today)}` }
      : {}),
    ...((f.to ?? f.day) < today ? { past: true as const } : {}),
    ...(r.done[flagId(f)] !== undefined ? { done: true as const } : {}),
  }));
} // prettier-ignore
export function sumOf(r: KeptPrint, today: string): string {
  const mine = wholeOf(r).points.filter((x) => x.kind === 'do' && (x.who === 'us' || x.who === 'both') && r.done[x.id] === undefined);
  const next = flagsShown(r, today).find((f) => (f.kind === 'do' || f.kind === 'tell') && f.past !== true && f.done !== true);
  const n = mine.length;
  if (n === 0 && next === undefined && Object.keys(r.done).length > 0) return 'All that was yours in it is done';
  if (n === 0 && next === undefined) return wholeOf(r).points.length === 0 ? 'XO found nothing in it that anybody has to do' : 'Nothing in it for you to do';
  return `${n === 0 ? '' : `${n} ${n === 1 ? 'thing' : 'things'} for you`}${next !== undefined ? `${n === 0 ? 'Next: ' : ', next '}by ${next.words}` : ''}`;
} // prettier-ignore
/** The first words that tell whom a sentence binds. */
const binds = (p: Print): ((s: string) => string | undefined) => {
  const who = whoIs(p.parties, p.kind === 'letter');
  return (s) => {
    const first = sentencesOf(s)[0]?.text ?? s;
    const m = /^(.{2,80}?)\s+(?:shall|must|will|may|can(?:not)?|has|have|is|are|agrees?|undertakes?|should)\b/i.exec(first);
    return m === null ? undefined : (who(m[1]!) ?? undefined);
  };
};
export function againstShown(old: KeptPrint, r: KeptPrint, today: string): AgainstShown {
  const [a, b] = [old.print.blocks.slice(0, PRINTS.blocks), r.print.blocks.slice(0, PRINTS.blocks)];
  const c = compareBlocks(a, b, { today: r.print.day ?? today, who: binds(r.print) });
  const tile = (x: KeptPrint, t: Topic): string => tileOf(t, x.print, x.turned, today).big;
  return {
    printId: old.printId,
    name: old.name,
    same: c.same,
    changes: byWeight(c.changes).map((x): ChangeShown => {
      const at = placeOf(x);
      return {
        id: x.id, kind: x.kind, parts: x.parts, swaps: x.swaps,
        ...(isSmall(x) ? { small: true as const } : {}), ...(x.no !== undefined ? { no: x.no } : {}), ...(x.under !== undefined ? { under: x.under } : {}),
        ...(x.a !== undefined ? { a: x.a } : {}), ...(x.b !== undefined ? { b: x.b } : {}), ...(at !== undefined ? { at } : {}),
      };
    }), // prettier-ignore
    pairs: c.pairs,
    was: a.map((x) => ({ size: x.text.length, ...(x.head === true ? { head: true as const } : {}) })),
    tiles: TOPICS.flatMap((t) => (tile(old, t) === tile(r, t) ? [] : [{ topic: t, was: tile(old, t), now: tile(r, t) }])),
    ...(c.same + c.changes.filter((x) => x.a !== undefined && x.b !== undefined).length < Math.min(a.length, b.length) * 0.4
      ? { far: true as const }
      : {}),
  };
}
export async function printShown(c: Where, r: KeptPrint, o: { readonly now?: Date; readonly old?: KeptPrint } = {}): Promise<PrintShown> {
  const today = todayOf(r, o.now);
  const p = wholeOf(r);
  const s = standOf(p, r.turned, today);
  const names = new Map<string, string>();
  for (const x of new Set(Object.values(r.done).map((d) => d.by))) names.set(x, await nameHere(c, x));
  const agreement = p.kind === 'contract' || p.kind === 'terms';
  const said = (t: readonly string[]): string | undefined => t.find((x) => !/^(?:you|we|us|our)$/i.test(x));
  const [us, them] = [said(p.parties.us.terms), said(p.parties.them.terms)];
  const tiles = TOPICS.map((t): TileShown => {
    const x = tileOf(t, p, r.turned, today);
    const at = t === 'ends' ? [p.term.end?.at, p.term.length?.at, p.term.renews?.at] : t === 'out' ? (p.term.notice ?? []).filter((n) => n.who !== 'them').map((n) => n.at) : [];
    return { topic: t, big: x.big, ...(x.small !== undefined ? { small: x.small } : {}), ...(x.silent === true ? { silent: true as const } : {}), points: x.points, places: at.flatMap((y) => (y === undefined ? [] : [y])) };
  }); // prettier-ignore
  const unsure = s.needs === 'start' || s.startGuessed === true;
  return {
    printId: r.printId,
    name: r.name,
    kind: p.kind,
    ...(r.file !== undefined ? { file: r.file } : {}),
    ...(r.ocr === true ? { ocr: true as const } : {}),
    ...(r.cut === true || p.blocks.length > PRINTS.blocks ? { cut: true as const } : {}),
    today,
    ...(p.day !== undefined ? { day: p.day } : {}),
    kept: r.kept !== undefined,
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    ...(r.ended !== undefined ? { ended: true as const } : {}),
    ...(r.replaced !== undefined ? { replaced: true as const } : {}),
    sum: sumOf(r, today),
    us: { ...(p.parties.us.name !== undefined ? { name: p.parties.us.name } : {}), ...(us !== undefined ? { called: us } : {}) },
    them: { ...(p.parties.them.name !== undefined ? { name: p.parties.them.name } : {}), called: them ?? cap(calledThem(p.parties)) },
    ...(p.parties.guessed === true && agreement && us !== undefined && them !== undefined ? { guessed: true as const } : {}),
    ...(p.contact !== undefined ? { contact: p.contact } : {}),
    points: p.points.map((x) => pointShown(x, r, p, today, names)),
    // a letter shows only what it speaks of; an agreement also where it is silent
    tiles: tiles.filter(
      (t) => (agreement || t.silent !== true) && !(t.topic === 'change' && t.big === tiles.find((x) => x.topic === 'cost')?.big),
    ),
    flags: flagsShown(r, today),
    ...(unsure ? { ask: { what: 'start' as const, why: s.needs === 'start' ? 'It does not say on which day it starts.' : 'It does not say when it starts, so XO counted from the day at the top.' } } : {}), // prettier-ignore
    ...(s.start !== undefined ? { start: { day: s.start, ...(s.startGuessed === true ? { guessed: true as const } : {}) } } : {}),
    opens: opensOf(p, r.turned, today),
    left: p.left.map((at) => ({ at, text: quoteOf(p, at) })),
    blocks: p.blocks.slice(0, PRINTS.blocks),
    ...(o.old !== undefined ? { against: againstShown(o.old, r, today) } : {}),
  };
}
export interface PrintLine {
  readonly printId: string;
  readonly name: string;
  readonly kind: Print['kind'];
  readonly kept: boolean;
  readonly handed?: string;
  readonly sum: string;
  /** The next day somebody here has to do something by, and whether it is near. */
  readonly next?: FlagShown & { readonly near?: true; readonly late?: true };
  readonly flags: readonly FlagShown[];
}
export function printLine(r: KeptPrint, today: string): PrintLine {
  const flags = flagsShown(r, today);
  const open = flags.filter((f) => (f.kind === 'do' || f.kind === 'tell') && f.done !== true);
  // what was missed is said for two months, and not for ever
  const late = open.filter((f) => f.past === true && f.kind === 'do' && f.day >= new Date(Date.parse(`${today}T00:00:00Z`) - 60 * 86_400_000).toISOString().slice(0, 10)).at(0); // prettier-ignore
  const next = late ?? open.find((f) => f.past !== true);
  const days = next === undefined ? 0 : Math.round((Date.parse(next.day) - Date.parse(today)) / 86_400_000);
  return {
    printId: r.printId,
    name: r.name,
    kind: r.print.kind,
    kept: inForce(r),
    ...(r.handed !== undefined && r.kept === undefined ? { handed: r.handed } : {}),
    sum: sumOf(r, today),
    ...(next !== undefined ? { next: { ...next, ...(next === late ? { late: true as const } : days <= (next.kind === 'tell' ? AHEAD.tell : AHEAD.do) ? { near: true as const } : {}) } } : {}), // prettier-ignore
    flags: flags.filter((f) => f.past !== true).slice(0, 12),
  };
}
