/** ADR 0160 to 0163 — sums as Studio reads them: every number was worked out by XO, and nothing is worked out here. */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export type SumKindWire = 'money' | 'percent' | 'number';
export type SumChangeWire = Readonly<Record<string, unknown>>;
export type SumOpenWire = 'most' | 'why' | 'board' | 'keep' | 'page';
export type PlaceWire = 'in' | 'out' | 'many' | 'want' | 'top' | 'off' | 'share' | 'none';
export type FindWire = 'total' | 'left' | 'many' | 'price';
export interface SumTileWire {
  readonly id: string;
  readonly name: string;
  readonly kind: SumKindWire;
  readonly words: string;
  readonly value?: number;
  readonly unit?: string;
  readonly per?: string;
  readonly whole: boolean;
  readonly off: boolean;
  readonly said?: string;
  readonly guess?: string;
  readonly from?: { readonly asked: string; readonly list: string; readonly words: string; readonly at: string; readonly was?: string };
  readonly found: boolean;
  readonly side?: 'in' | 'out';
  readonly turns: boolean;
  readonly low: number;
  readonly high: number;
  readonly step: number;
}
export type SumPieceWire = { readonly q: string } | { readonly line: string } | { readonly n: string } | { readonly op: string };
export interface SumLineShownWire {
  readonly id: string;
  readonly name: string;
  readonly words?: string;
  readonly pieces: readonly SumPieceWire[];
  readonly answer: boolean;
  readonly short: boolean;
}
export interface SumLeverWire {
  readonly id: string;
  readonly name: string;
  readonly up: string;
  readonly down: string;
  readonly good?: 'up' | 'down';
  readonly size: number;
  readonly far: { readonly up: number; readonly down: number };
}
export interface SumCurveWire {
  readonly along: string;
  readonly name: string;
  readonly of: string;
  readonly points: readonly { readonly x: number; readonly y: number; readonly xw: string; readonly yw: string }[];
  readonly now?: { readonly x: number; readonly y: number };
  readonly turn?: { readonly x: number; readonly words: string };
  readonly level?: number;
}
export interface SumBarWire {
  readonly name: string;
  readonly words: string;
  readonly size: number;
  readonly parts: readonly {
    readonly name: string;
    readonly words: string;
    readonly size: number;
    readonly tile?: string;
    readonly off: boolean;
  }[];
}
export interface SumChipWire {
  readonly id: string;
  readonly name: string;
  readonly said: string;
  readonly kind: SumKindWire;
  readonly place: PlaceWire;
  readonly places: readonly PlaceWire[];
  readonly by: readonly string[];
}
export interface SumBoardWire {
  readonly find: FindWire;
  readonly over?: string;
  readonly chips: readonly SumChipWire[];
  readonly comes?: string;
  readonly missing?: string;
}
export interface SumPageWire {
  readonly on: boolean;
  readonly title: string;
  readonly note?: string;
  readonly asks: readonly { readonly id: string; readonly label: string; readonly low: number; readonly high: number }[];
  readonly url?: string;
}
export interface EnquiryWire {
  readonly id: string;
  readonly at: string;
  readonly name: string;
  readonly contact: string;
  readonly note?: string;
  readonly answer: string;
  readonly set: readonly { readonly label: string; readonly words: string }[];
  readonly seen: boolean;
  readonly draftId?: string;
}
export interface SumWire {
  readonly sumId: string;
  readonly name: string;
  readonly at: string;
  readonly how: string;
  readonly handed?: string;
  readonly byModel: boolean;
  readonly asked: string;
  readonly currency?: string;
  readonly says: string;
  readonly big?: { readonly words: string; readonly name: string };
  readonly open: readonly string[];
  readonly never: boolean;
  readonly tiles: readonly SumTileWire[];
  readonly lines: readonly SumLineShownWire[];
  readonly goal?: { readonly name: string; readonly value: number; readonly words: string; readonly op: string };
  readonly levers: readonly SumLeverWire[];
  readonly curves: readonly SumCurveWire[];
  readonly bars: readonly SumBarWire[];
  readonly unused: readonly string[];
  /** Laid out by XO, and nobody said yet that this is right. */
  readonly unsure: boolean;
  readonly board?: SumBoardWire;
  readonly kept: boolean;
  readonly calculator?: { readonly sumId: string; readonly name: string };
  readonly undo: boolean;
  readonly page?: SumPageWire;
  readonly enquiries: readonly EnquiryWire[];
}
export interface SumChangedWire {
  readonly sum: SumWire;
  readonly said: string;
  readonly tile?: string;
  readonly open?: SumOpenWire;
  readonly quiet: boolean;
}
export interface SumKeptWire {
  readonly sumId: string;
  readonly name: string;
  readonly at: string;
  readonly says: string;
  readonly kept: boolean;
  readonly page: boolean;
  readonly waiting: number;
  readonly enquiries: number;
}
const OPENS = ['most', 'why', 'board', 'keep', 'page'] as const;
export const sumOpenOf = (v: unknown): SumOpenWire | undefined => OPENS.find((x) => x === v);
const kindOf = (v: unknown): SumKindWire => (v === 'money' || v === 'percent' ? v : 'number');
const maybe = <K extends string>(o: Record<string, unknown>, k: K): { readonly [P in K]?: string } => {
  const v = optStr(o[k], k);
  return (v === undefined ? {} : { [k]: v }) as { readonly [P in K]?: string };
};
function parseTile(v: unknown): SumTileWire {
  const o = obj(v, 'tile');
  const from = o['from'] === undefined ? undefined : obj(o['from'], 'from');
  return {
    id: str(o['id'], 'tile.id'),
    name: str(o['name'], 'tile.name'),
    kind: kindOf(o['kind']),
    words: str(o['words'], 'tile.words'),
    ...(o['value'] !== undefined ? { value: num(o['value'], 'tile.value') } : {}),
    ...maybe(o, 'unit'),
    ...maybe(o, 'per'),
    whole: o['whole'] === true,
    off: o['off'] === true,
    ...maybe(o, 'said'),
    ...maybe(o, 'guess'),
    ...(from !== undefined
      ? {
          from: {
            asked: str(from['asked'], 'asked'),
            list: str(from['list'], 'list'),
            words: str(from['words'], 'words'),
            at: str(from['at'], 'at'),
            ...maybe(from, 'was'),
          },
        }
      : {}),
    found: o['found'] === true,
    ...(o['side'] === 'in' || o['side'] === 'out' ? { side: o['side'] } : {}),
    turns: o['turns'] === true,
    low: num(o['low'], 'low'),
    high: num(o['high'], 'high'),
    step: num(o['step'], 'step'),
  };
}
const parsePiece = (v: unknown): SumPieceWire => {
  const o = obj(v, 'piece');
  if (typeof o['q'] === 'string') return { q: o['q'] };
  if (typeof o['line'] === 'string') return { line: o['line'] };
  if (typeof o['n'] === 'string') return { n: o['n'] };
  return { op: str(o['op'], 'op') };
};
export function parseSum(v: unknown): SumWire {
  const o = obj(v, 'sum');
  const big = o['big'] === undefined ? undefined : obj(o['big'], 'big');
  const goal = o['goal'] === undefined ? undefined : obj(o['goal'], 'goal');
  const board = o['board'] === undefined ? undefined : obj(o['board'], 'board');
  const page = o['page'] === undefined ? undefined : obj(o['page'], 'page');
  const calc = o['calculator'] === undefined ? undefined : obj(o['calculator'], 'calculator');
  return {
    sumId: str(o['sumId'], 'sumId'),
    name: str(o['name'], 'name'),
    at: str(o['at'], 'at'),
    how: str(o['how'], 'how'),
    ...maybe(o, 'handed'),
    byModel: o['byModel'] === true,
    asked: str(o['asked'], 'asked'),
    ...maybe(o, 'currency'),
    says: str(o['says'], 'says'),
    ...(big !== undefined ? { big: { words: str(big['words'], 'big.words'), name: str(big['name'], 'big.name') } } : {}),
    open: strArr(o['open'], 'open'),
    never: o['never'] === true,
    tiles: arr(o['tiles'], 'tiles').map(parseTile),
    lines: arr(o['lines'], 'lines').map((x) => {
      const l = obj(x, 'line');
      return {
        id: str(l['id'], 'line.id'),
        name: str(l['name'], 'line.name'),
        ...maybe(l, 'words'),
        pieces: arr(l['pieces'], 'pieces').map(parsePiece),
        answer: l['answer'] === true,
        short: l['short'] === true,
      };
    }),
    ...(goal !== undefined
      ? {
          goal: {
            name: str(goal['name'], 'goal.name'),
            value: num(goal['value'], 'goal.value'),
            words: str(goal['words'], 'goal.words'),
            op: str(goal['op'], 'goal.op'),
          },
        }
      : {}),
    levers: arr(o['levers'], 'levers').map((x) => {
      const l = obj(x, 'lever');
      return {
        id: str(l['id'], 'lever.id'),
        name: str(l['name'], 'lever.name'),
        up: str(l['up'], 'up'),
        down: str(l['down'], 'down'),
        ...(l['good'] === 'up' || l['good'] === 'down' ? { good: l['good'] } : {}),
        size: num(l['size'], 'size'),
        far: { up: num(obj(l['far'], 'far')['up'], 'far.up'), down: num(obj(l['far'], 'far')['down'], 'far.down') },
      };
    }),
    curves: arr(o['curves'], 'curves').map((x) => {
      const c = obj(x, 'curve');
      const now = c['now'] === undefined ? undefined : arr(c['now'], 'now');
      const turn = c['turn'] === undefined ? undefined : obj(c['turn'], 'turn');
      return {
        along: str(c['along'], 'along'),
        name: str(c['name'], 'curve.name'),
        of: str(c['of'], 'of'),
        points: arr(c['points'], 'points').map((p) => {
          const [a, b, aw, bw] = arr(p, 'point');
          return { x: num(a, 'x'), y: num(b, 'y'), xw: str(aw, 'xw'), yw: str(bw, 'yw') };
        }),
        ...(now !== undefined ? { now: { x: num(now[0], 'now.x'), y: num(now[1], 'now.y') } } : {}),
        ...(turn !== undefined ? { turn: { x: num(turn['x'], 'turn.x'), words: str(turn['words'], 'turn.words') } } : {}),
        ...(c['level'] !== undefined ? { level: num(c['level'], 'level') } : {}),
      };
    }),
    bars: arr(o['bars'], 'bars').map((x) => {
      const b = obj(x, 'bar');
      return {
        name: str(b['name'], 'bar.name'),
        words: str(b['words'], 'bar.words'),
        size: num(b['size'], 'bar.size'),
        parts: arr(b['parts'], 'parts').map((y) => {
          const p = obj(y, 'part');
          return {
            name: str(p['name'], 'part.name'),
            words: str(p['words'], 'part.words'),
            size: num(p['size'], 'part.size'),
            ...maybe(p, 'tile'),
            off: p['off'] === true,
          };
        }),
      };
    }),
    unused: strArr(o['unused'], 'unused'),
    unsure: o['unsure'] === true,
    ...(board !== undefined
      ? {
          board: {
            find: str(board['find'], 'find') as FindWire,
            ...maybe(board, 'over'),
            chips: arr(board['chips'], 'chips').map((x) => {
              const c = obj(x, 'chip');
              return {
                id: str(c['id'], 'chip.id'),
                name: str(c['name'], 'chip.name'),
                said: str(c['said'], 'chip.said'),
                kind: kindOf(c['kind']),
                place: str(c['place'], 'place') as PlaceWire,
                places: strArr(c['places'], 'places') as PlaceWire[],
                by: strArr(c['by'], 'by'),
              };
            }),
            ...maybe(board, 'comes'),
            ...maybe(board, 'missing'),
          },
        }
      : {}),
    kept: o['kept'] !== undefined,
    ...(calc !== undefined
      ? { calculator: { sumId: str(calc['sumId'], 'calculator.sumId'), name: str(calc['name'], 'calculator.name') } }
      : {}),
    undo: bool(o['undo'], 'undo'),
    ...(page !== undefined
      ? {
          page: {
            on: bool(page['on'], 'page.on'),
            title: str(page['title'], 'page.title'),
            ...maybe(page, 'note'),
            asks: arr(page['asks'], 'asks').map((x) => {
              const a = obj(x, 'ask');
              return {
                id: str(a['id'], 'ask.id'),
                label: str(a['label'], 'ask.label'),
                low: num(a['low'], 'ask.low'),
                high: num(a['high'], 'ask.high'),
              };
            }),
            ...maybe(page, 'url'),
          },
        }
      : {}),
    enquiries: arr(o['enquiries'], 'enquiries').map((x) => {
      const e = obj(x, 'enquiry');
      return {
        id: str(e['id'], 'enquiry.id'),
        at: str(e['at'], 'enquiry.at'),
        name: str(e['name'], 'enquiry.name'),
        contact: str(e['contact'], 'contact'),
        ...maybe(e, 'note'),
        answer: str(e['answer'], 'answer'),
        set: arr(e['set'], 'set').map((y) => {
          const z = obj(y, 'set');
          return { label: str(z['label'], 'label'), words: str(z['words'], 'words') };
        }),
        seen: e['seen'] !== undefined,
        ...maybe(e, 'draftId'),
      };
    }),
  };
}
export function parseSumChanged(v: unknown): SumChangedWire {
  const o = obj(v, 'body');
  const open = sumOpenOf(o['open']);
  return {
    sum: parseSum(o['sum']),
    said: str(o['said'], 'said'),
    ...maybe(o, 'tile'),
    ...(open !== undefined ? { open } : {}),
    quiet: o['quiet'] === true,
  };
}
export const parseSums = (v: unknown): readonly SumKeptWire[] =>
  arr(obj(v, 'body')['sums'], 'sums').map((x) => {
    const o = obj(x, 'sum');
    return {
      sumId: str(o['sumId'], 'sumId'),
      name: str(o['name'], 'name'),
      at: str(o['at'], 'at'),
      says: str(o['says'], 'says'),
      kept: o['kept'] === true,
      page: o['page'] === true,
      waiting: num(o['waiting'], 'waiting'),
      enquiries: num(o['enquiries'], 'enquiries'),
    };
  });
export interface FigureWire {
  readonly ask: string;
  readonly shown: string;
  readonly list: string;
}
export const parseFigures = (v: unknown): readonly FigureWire[] =>
  arr(obj(v, 'body')['figures'], 'figures').map((x) => {
    const o = obj(x, 'figure');
    return { ask: str(o['ask'], 'ask'), shown: str(o['shown'], 'shown'), list: str(o['list'], 'list') };
  });
