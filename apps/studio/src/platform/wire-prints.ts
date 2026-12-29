/** ADR 0176 to 0179 — letters and contracts others wrote, as Studio reads them: every point with the place it stands at, and days that XO worked out. */
import { arr, num, obj, optStr, str, strArr } from './wire';

export type PrintKindWire = 'letter' | 'contract' | 'terms' | 'text';
export type PointKindWire = 'do' | 'not' | 'may' | 'day' | 'cost' | 'else';
export type SideWire = 'us' | 'them' | 'both' | 'open';
export type FlagKindWire = 'tell' | 'end' | 'start' | 'do' | 'may' | 'they' | 'day' | 'renew';
export type TopicWire = 'cost' | 'change' | 'ends' | 'out' | 'late';
export type PrintShowWire = 'changes' | 'asks' | 'days' | 'paper';
export interface PlaceWire {
  readonly b: number;
  readonly from: number;
  readonly to: number;
}
export interface PointWire {
  readonly id: string;
  readonly kind: PointKindWire;
  readonly who: SideWire;
  readonly what: string;
  readonly items: readonly string[];
  readonly cond?: string;
  readonly day?: string;
  readonly days?: string;
  readonly away?: string;
  readonly by: boolean;
  readonly clock?: string;
  readonly rule?: string;
  readonly counted?: string;
  readonly money: readonly string[];
  readonly how?: string;
  readonly at: PlaceWire;
  readonly quote: string;
  readonly late: boolean;
  readonly done?: { readonly at: string; readonly by: string };
  readonly byModel: boolean;
}
export interface FlagWire {
  readonly day: string;
  readonly to?: string;
  readonly words: string;
  readonly away: string;
  readonly kind: FlagKindWire;
  readonly what: string;
  readonly point?: string;
  readonly how?: string;
  readonly past: boolean;
  readonly done: boolean;
}
export interface TileWire {
  readonly topic: TopicWire;
  readonly big: string;
  readonly small?: string;
  readonly silent: boolean;
  readonly points: readonly string[];
  readonly places: readonly PlaceWire[];
}
export interface PartWire {
  readonly kind: 'same' | 'gone' | 'new';
  readonly text: string;
}
export interface SwapWire {
  readonly from: string;
  readonly to: string;
  readonly by?: string;
}
export interface ChangeWire {
  readonly id: string;
  readonly kind: string;
  readonly small: boolean;
  readonly no?: string;
  readonly under?: string;
  readonly parts: readonly PartWire[];
  readonly swaps: readonly SwapWire[];
  readonly a?: number;
  readonly b?: number;
  readonly at?: PlaceWire;
}
export interface AgainstWire {
  readonly printId: string;
  readonly name: string;
  readonly same: number;
  readonly changes: readonly ChangeWire[];
  readonly pairs: readonly { readonly a?: number; readonly b?: number; readonly same: boolean }[];
  readonly was: readonly { readonly size: number; readonly head: boolean }[];
  readonly tiles: readonly { readonly topic: TopicWire; readonly was: string; readonly now: string }[];
  readonly far: boolean;
}
export interface BlockWire {
  readonly no?: string;
  readonly head: boolean;
  readonly item: boolean;
  readonly text: string;
}
export interface OpenWire {
  readonly id: string;
  readonly ask: string;
  readonly why: string;
  readonly at?: PlaceWire;
}
export interface PrintWire {
  readonly printId: string;
  readonly name: string;
  readonly kind: PrintKindWire;
  readonly file?: string;
  readonly ocr: boolean;
  readonly cut: boolean;
  readonly today: string;
  readonly day?: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly ended: boolean;
  readonly replaced: boolean;
  readonly sum: string;
  readonly us: { readonly name?: string; readonly called?: string };
  readonly them: { readonly name?: string; readonly called: string };
  readonly guessed: boolean;
  readonly contact?: string;
  readonly points: readonly PointWire[];
  readonly tiles: readonly TileWire[];
  readonly flags: readonly FlagWire[];
  /** The day it starts is not said for sure: why it is asked. */
  readonly ask?: string;
  readonly start?: { readonly day: string; readonly guessed: boolean };
  readonly opens: readonly OpenWire[];
  readonly left: readonly { readonly at: PlaceWire; readonly text: string }[];
  readonly blocks: readonly BlockWire[];
  readonly against?: AgainstWire;
}
/** What of it is to be seen: what an answer is about. */
export interface PrintLookWire {
  readonly lit?: readonly string[];
  readonly places?: readonly PlaceWire[];
  readonly topic?: TopicWire;
  readonly open?: PrintShowWire;
  readonly none?: true;
}
export interface PrintLineWire {
  readonly printId: string;
  readonly name: string;
  readonly kind: PrintKindWire;
  readonly kept: boolean;
  readonly handed?: string;
  readonly sum: string;
  readonly next?: FlagWire & { readonly near: boolean; readonly late: boolean };
  readonly flags: readonly FlagWire[];
}
const one =
  <T extends string>(all: readonly T[], other: T) =>
  (v: unknown): T =>
    all.includes(v as T) ? (v as T) : other;
const kindOf = one<PrintKindWire>(['letter', 'contract', 'terms', 'text'], 'text');
const pointKind = one<PointKindWire>(['do', 'not', 'may', 'day', 'cost', 'else'], 'day');
const sideOf = one<SideWire>(['us', 'them', 'both', 'open'], 'open');
const flagKind = one<FlagKindWire>(['tell', 'end', 'start', 'do', 'may', 'they', 'day', 'renew'], 'day');
const topicOf = one<TopicWire>(['cost', 'change', 'ends', 'out', 'late'], 'cost');
const partKind = one<PartWire['kind']>(['same', 'gone', 'new'], 'same');
const opt = (o: Record<string, unknown>, k: string, at: string): Record<string, string> => {
  const v = optStr(o[k], `${at}.${k}`);
  return v === undefined ? {} : { [k]: v };
};
const optNum = (o: Record<string, unknown>, k: string, at: string): Record<string, number> =>
  o[k] === undefined ? {} : { [k]: num(o[k], `${at}.${k}`) };
const placeOf = (v: unknown): PlaceWire => {
  const o = obj(v, 'place');
  return { b: num(o['b'], 'place.b'), from: num(o['from'], 'place.from'), to: num(o['to'], 'place.to') };
};
const places = (v: unknown): readonly PlaceWire[] => (v === undefined ? [] : arr(v, 'places').map(placeOf));
const at = (o: Record<string, unknown>) => (o['at'] === undefined ? {} : { at: placeOf(o['at']) });
const parsePoint = (v: unknown): PointWire => {
  const o = obj(v, 'point');
  const done = o['done'] === undefined ? undefined : obj(o['done'], 'point.done');
  const counted = o['counted'] === undefined ? undefined : obj(o['counted'], 'point.counted');
  const texts = ['cond', 'day', 'days', 'away', 'clock', 'rule', 'how'].map((k) => opt(o, k, 'point'));
  return {
    id: str(o['id'], 'point.id'),
    kind: pointKind(o['kind']),
    who: sideOf(o['who']),
    what: str(o['what'], 'point.what'),
    items: o['items'] === undefined ? [] : strArr(o['items'], 'point.items'),
    ...Object.assign({}, ...texts),
    by: o['by'] === true,
    ...(counted !== undefined ? { counted: str(counted['words'], 'counted.words') } : {}),
    money: o['money'] === undefined ? [] : strArr(o['money'], 'point.money'),
    at: placeOf(o['at']),
    quote: str(o['quote'], 'point.quote'),
    late: o['late'] === true,
    ...(done !== undefined ? { done: { at: str(done['at'], 'done.at'), by: str(done['by'], 'done.by') } } : {}),
    byModel: o['byModel'] === true,
  };
};
const parseFlag = (v: unknown): FlagWire => {
  const o = obj(v, 'flag');
  return {
    day: str(o['day'], 'flag.day'),
    ...opt(o, 'to', 'flag'),
    words: str(o['words'], 'flag.words'),
    away: str(o['away'], 'flag.away'),
    kind: flagKind(o['kind']),
    what: str(o['what'], 'flag.what'),
    ...opt(o, 'point', 'flag'),
    ...opt(o, 'how', 'flag'),
    past: o['past'] === true,
    done: o['done'] === true,
  };
};
const parseChange = (v: unknown): ChangeWire => {
  const o = obj(v, 'change');
  return {
    id: str(o['id'], 'change.id'),
    kind: str(o['kind'], 'change.kind'),
    small: o['small'] === true,
    ...opt(o, 'no', 'change'),
    ...opt(o, 'under', 'change'),
    parts: arr(o['parts'], 'change.parts').map((x) => {
      const p = obj(x, 'part');
      return { kind: partKind(p['kind']), text: str(p['text'], 'part.text') };
    }),
    swaps: arr(o['swaps'], 'change.swaps').map((x) => {
      const s = obj(x, 'swap');
      return { from: str(s['from'], 'swap.from'), to: str(s['to'], 'swap.to'), ...opt(s, 'by', 'swap') };
    }),
    ...optNum(o, 'a', 'change'),
    ...optNum(o, 'b', 'change'),
    ...at(o),
  };
};
const parseAgainst = (v: unknown): AgainstWire => {
  const o = obj(v, 'against');
  return {
    printId: str(o['printId'], 'against.printId'),
    name: str(o['name'], 'against.name'),
    same: num(o['same'], 'against.same'),
    changes: arr(o['changes'], 'against.changes').map(parseChange),
    pairs: arr(o['pairs'], 'against.pairs').map((x) => {
      const p = obj(x, 'pair');
      return { ...optNum(p, 'a', 'pair'), ...optNum(p, 'b', 'pair'), same: p['same'] === true };
    }),
    was: arr(o['was'], 'against.was').map((x) => {
      const w = obj(x, 'was');
      return { size: num(w['size'], 'was.size'), head: w['head'] === true };
    }),
    tiles: arr(o['tiles'], 'against.tiles').map((x) => {
      const t = obj(x, 'tile');
      return { topic: topicOf(t['topic']), was: str(t['was'], 'tile.was'), now: str(t['now'], 'tile.now') };
    }),
    far: o['far'] === true,
  };
};
export function parsePrint(v: unknown): PrintWire {
  const o = obj(v, 'print');
  const [us, them] = [obj(o['us'], 'print.us'), obj(o['them'], 'print.them')];
  const ask = o['ask'] === undefined ? undefined : obj(o['ask'], 'print.ask');
  const start = o['start'] === undefined ? undefined : obj(o['start'], 'print.start');
  return {
    printId: str(o['printId'], 'print.printId'),
    name: str(o['name'], 'print.name'),
    kind: kindOf(o['kind']),
    ...opt(o, 'file', 'print'),
    ocr: o['ocr'] === true,
    cut: o['cut'] === true,
    today: str(o['today'], 'print.today'),
    ...opt(o, 'day', 'print'),
    kept: o['kept'] === true,
    ...opt(o, 'handed', 'print'),
    ended: o['ended'] === true,
    replaced: o['replaced'] === true,
    sum: str(o['sum'], 'print.sum'),
    us: { ...opt(us, 'name', 'us'), ...opt(us, 'called', 'us') },
    them: { ...opt(them, 'name', 'them'), called: str(them['called'], 'them.called') },
    guessed: o['guessed'] === true,
    ...opt(o, 'contact', 'print'),
    points: arr(o['points'], 'print.points').map(parsePoint),
    tiles: arr(o['tiles'], 'print.tiles').map((x) => {
      const t = obj(x, 'tile');
      return {
        topic: topicOf(t['topic']),
        big: str(t['big'], 'tile.big'),
        ...opt(t, 'small', 'tile'),
        silent: t['silent'] === true,
        points: strArr(t['points'], 'tile.points'),
        places: places(t['places']),
      };
    }),
    flags: arr(o['flags'], 'print.flags').map(parseFlag),
    ...(ask !== undefined ? { ask: str(ask['why'], 'ask.why') } : {}),
    ...(start !== undefined ? { start: { day: str(start['day'], 'start.day'), guessed: start['guessed'] === true } } : {}),
    opens: arr(o['opens'], 'print.opens').map((x) => {
      const q = obj(x, 'open');
      return { id: str(q['id'], 'open.id'), ask: str(q['ask'], 'open.ask'), why: str(q['why'], 'open.why'), ...at(q) };
    }),
    left: arr(o['left'], 'print.left').map((x) => {
      const l = obj(x, 'left');
      return { at: placeOf(l['at']), text: str(l['text'], 'left.text') };
    }),
    blocks: arr(o['blocks'], 'print.blocks').map((x) => {
      const b = obj(x, 'block');
      return { ...opt(b, 'no', 'block'), head: b['head'] === true, item: b['item'] === true, text: str(b['text'], 'block.text') };
    }),
    ...(o['against'] !== undefined ? { against: parseAgainst(o['against']) } : {}),
  };
}
const SHOWS: readonly PrintShowWire[] = ['changes', 'asks', 'days', 'paper'];
export function parsePrintLook(o: Record<string, unknown>): PrintLookWire {
  return {
    ...(o['lit'] !== undefined ? { lit: strArr(o['lit'], 'look.lit') } : {}),
    ...(o['places'] !== undefined ? { places: places(o['places']) } : {}),
    ...(o['topic'] !== undefined ? { topic: topicOf(o['topic']) } : {}),
    ...(SHOWS.includes(o['open'] as PrintShowWire) ? { open: o['open'] as PrintShowWire } : {}),
    ...(o['none'] === true ? { none: true as const } : {}),
  };
}
export const parsePrintLine = (v: unknown): PrintLineWire => {
  const o = obj(v, 'print');
  const next = o['next'] === undefined ? undefined : obj(o['next'], 'print.next');
  return {
    printId: str(o['printId'], 'print.printId'),
    name: str(o['name'], 'print.name'),
    kind: kindOf(o['kind']),
    kept: o['kept'] === true,
    ...opt(o, 'handed', 'print'),
    sum: str(o['sum'], 'print.sum'),
    ...(next !== undefined ? { next: { ...parseFlag(next), near: next['near'] === true, late: next['late'] === true } } : {}),
    flags: arr(o['flags'], 'print.flags').map(parseFlag),
  };
};
export const parsePrintLines = (v: unknown, k = 'prints'): readonly PrintLineWire[] => arr(obj(v, 'body')[k], k).map(parsePrintLine);
