/** ADR 0180 to 0182 — what people said in their own words, as Studio reads it: groups with a dot for each person, and the words behind every number. */
import { arr, num, obj, optStr, str, strArr } from './wire';

export type ToneWire = 'good' | 'bad' | 'wish' | 'ask' | 'plain';
export type MovedWire = 'more' | 'fewer' | 'same' | 'unsure';
export interface CountWire {
  readonly people: number;
  readonly of: number;
}
export interface ShiftWire {
  readonly before: CountWire;
  readonly now: CountWire;
  readonly moved: MovedWire;
}
export interface SaidWire {
  readonly id: string;
  readonly voice: string;
  readonly text: string;
  readonly from: number;
  readonly to: number;
  readonly lit?: { readonly from: number; readonly to: number };
  readonly tone: ToneWire;
  readonly group?: string;
  readonly who?: string;
  readonly day?: string;
  readonly mark?: number;
  readonly rest: readonly string[];
  readonly serious?: 'hurt' | 'wronged' | 'leaving';
  readonly seen: boolean;
  readonly answered: boolean;
  readonly byModel: boolean;
}
export interface DidWire {
  readonly day: string;
  readonly words: string;
  readonly note?: string;
  readonly shift: ShiftWire;
}
export interface GroupWire {
  readonly id: string;
  readonly name: string;
  readonly people: number;
  readonly good: number;
  readonly bad: number;
  readonly wish: number;
  readonly ask: number;
  readonly plain: number;
  readonly mark?: number;
  readonly dots: string;
  readonly shift?: ShiftWire;
  readonly fresh: boolean;
  readonly did: readonly DidWire[];
  readonly byModel: boolean;
}
export interface MonthWire {
  readonly key: string;
  readonly words: string;
  readonly people: number;
  readonly good: number;
  readonly unhappy: number;
  readonly mark?: number;
}
export type CountsWire = Readonly<Record<'good' | 'bad' | 'wish' | 'ask', number>>;
export interface PileWire {
  readonly pileId: string;
  readonly name: string;
  readonly today: string;
  readonly kept: boolean;
  readonly ended: boolean;
  readonly handed?: string;
  readonly people: number;
  readonly mark?: number;
  readonly from?: string;
  readonly to?: string;
  readonly counts: CountsWire;
  readonly groups: readonly GroupWire[];
  readonly alone: { readonly people: number; readonly dots: string };
  readonly serious: readonly SaidWire[];
  readonly months: readonly MonthWire[];
  readonly between?: readonly [string, string];
  readonly overall?: ShiftWire & { readonly marks?: readonly [number, number] };
  readonly ideas: readonly string[];
  readonly byModel: number;
  readonly mails: number;
  readonly came: number;
  readonly sum: string;
}
export interface PileLineWire {
  readonly pileId: string;
  readonly name: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly people: number;
  readonly sum: string;
  readonly serious: number;
  readonly counts: CountsWire;
  readonly news: readonly string[];
}
export interface VoicesLookWire {
  readonly groups?: readonly string[];
  readonly tone?: ToneWire;
  readonly lit?: readonly string[];
  readonly only?: string;
  readonly open?: string;
  readonly none?: true;
  readonly words?: readonly SaidWire[];
}
type O = Record<string, unknown>;
const opt = (o: O, k: string, at: string): Record<string, string> => {
  const v = optStr(o[k], `${at}.${k}`);
  return v === undefined ? {} : { [k]: v };
};
const optNum = (o: O, k: string, at: string): Record<string, number> => (o[k] === undefined ? {} : { [k]: num(o[k], `${at}.${k}`) });
const TONES: readonly ToneWire[] = ['good', 'bad', 'wish', 'ask', 'plain'];
const toneOf = (v: unknown): ToneWire => (TONES.includes(v as ToneWire) ? (v as ToneWire) : 'plain');
const MOVED: readonly MovedWire[] = ['more', 'fewer', 'same', 'unsure'];
const count = (v: unknown): CountWire => {
  const o = obj(v, 'count');
  return { people: num(o['people'], 'count.people'), of: num(o['of'], 'count.of') };
};
const shiftOf = (v: unknown): ShiftWire => {
  const o = obj(v, 'shift');
  return { before: count(o['before']), now: count(o['now']), moved: MOVED.includes(o['moved'] as MovedWire) ? (o['moved'] as MovedWire) : 'unsure' };
}; // prettier-ignore
export const parseSaid = (v: unknown): SaidWire => {
  const o = obj(v, 'said');
  const lit = o['lit'] === undefined ? undefined : obj(o['lit'], 'said.lit');
  const s = o['serious'];
  return {
    id: str(o['id'], 'said.id'),
    voice: str(o['voice'], 'said.voice'),
    text: str(o['text'], 'said.text'),
    from: num(o['from'], 'said.from'),
    to: num(o['to'], 'said.to'),
    ...(lit !== undefined ? { lit: { from: num(lit['from'], 'lit.from'), to: num(lit['to'], 'lit.to') } } : {}),
    tone: toneOf(o['tone']),
    ...opt(o, 'group', 'said'),
    ...opt(o, 'who', 'said'),
    ...opt(o, 'day', 'said'),
    ...optNum(o, 'mark', 'said'),
    rest: o['rest'] === undefined ? [] : strArr(o['rest'], 'said.rest'),
    ...(s === 'hurt' || s === 'wronged' || s === 'leaving' ? { serious: s } : {}),
    seen: o['seen'] === true,
    answered: o['answered'] === true,
    byModel: o['byModel'] === true,
  };
};
const countsOf = (v: unknown): CountsWire => {
  const o = obj(v, 'counts');
  return { good: num(o['good'], 'counts.good'), bad: num(o['bad'], 'counts.bad'), wish: num(o['wish'], 'counts.wish'), ask: num(o['ask'], 'counts.ask') };
}; // prettier-ignore
const parseGroup = (v: unknown): GroupWire => {
  const o = obj(v, 'group');
  return {
    id: str(o['id'], 'group.id'),
    name: str(o['name'], 'group.name'),
    people: num(o['people'], 'group.people'),
    ...countsOf(o),
    plain: num(o['plain'], 'group.plain'),
    ...optNum(o, 'mark', 'group'),
    dots: str(o['dots'], 'group.dots'),
    ...(o['shift'] !== undefined ? { shift: shiftOf(o['shift']) } : {}),
    fresh: o['fresh'] === true,
    did: o['did'] === undefined ? [] : arr(o['did'], 'group.did').map((x) => { const d = obj(x, 'did'); return { day: str(d['day'], 'did.day'), words: str(d['words'], 'did.words'), ...opt(d, 'note', 'did'), shift: shiftOf(d['shift']) }; }), // prettier-ignore
    byModel: o['byModel'] === true,
  };
};
export function parsePile(v: unknown): PileWire {
  const o = obj(v, 'pile');
  const alone = obj(o['alone'], 'pile.alone');
  const between = o['between'] === undefined ? undefined : strArr(o['between'], 'pile.between');
  const all = o['overall'] === undefined ? undefined : obj(o['overall'], 'pile.overall');
  const marks = all?.['marks'] === undefined ? undefined : arr(all['marks'], 'overall.marks').map((x) => num(x, 'overall.mark'));
  return {
    pileId: str(o['pileId'], 'pile.pileId'),
    name: str(o['name'], 'pile.name'),
    today: str(o['today'], 'pile.today'),
    kept: o['kept'] === true,
    ended: o['ended'] === true,
    ...opt(o, 'handed', 'pile'),
    people: num(o['people'], 'pile.people'),
    ...optNum(o, 'mark', 'pile'),
    ...opt(o, 'from', 'pile'),
    ...opt(o, 'to', 'pile'),
    counts: countsOf(o['counts']),
    groups: arr(o['groups'], 'pile.groups').map(parseGroup),
    alone: { people: num(alone['people'], 'alone.people'), dots: str(alone['dots'], 'alone.dots') },
    serious: arr(o['serious'], 'pile.serious').map(parseSaid),
    months: arr(o['months'], 'pile.months').map((x) => {
      const m = obj(x, 'month');
      return { key: str(m['key'], 'month.key'), words: str(m['words'], 'month.words'), people: num(m['people'], 'month.people'), good: num(m['good'], 'month.good'), unhappy: num(m['unhappy'], 'month.unhappy'), ...optNum(m, 'mark', 'month') }; // prettier-ignore
    }),
    ...(between?.[0] !== undefined && between[1] !== undefined ? { between: [between[0], between[1]] as const } : {}),
    ...(all !== undefined ? { overall: { ...shiftOf(all), ...(marks?.[0] !== undefined && marks[1] !== undefined ? { marks: [marks[0], marks[1]] as const } : {}) } } : {}), // prettier-ignore
    ideas: strArr(o['ideas'], 'pile.ideas'),
    byModel: o['byModel'] === undefined ? 0 : num(o['byModel'], 'pile.byModel'),
    mails: num(o['mails'], 'pile.mails'),
    came: num(o['came'], 'pile.came'),
    sum: str(o['sum'], 'pile.sum'),
  };
}
export const parsePileLine = (v: unknown): PileLineWire => {
  const o = obj(v, 'pile');
  return {
    pileId: str(o['pileId'], 'pile.pileId'),
    name: str(o['name'], 'pile.name'),
    kept: o['kept'] === true,
    ...opt(o, 'handed', 'pile'),
    people: num(o['people'], 'pile.people'),
    sum: str(o['sum'], 'pile.sum'),
    serious: num(o['serious'], 'pile.serious'),
    counts: countsOf(o['counts']),
    news: strArr(o['news'], 'pile.news'),
  };
};
export const parsePileLines = (v: unknown, k = 'piles'): readonly PileLineWire[] => arr(obj(v, 'body')[k], k).map(parsePileLine);
export function parseVoicesLook(o: O): VoicesLookWire {
  return {
    ...(o['groups'] !== undefined ? { groups: strArr(o['groups'], 'look.groups') } : {}),
    ...(o['tone'] !== undefined ? { tone: toneOf(o['tone']) } : {}),
    ...(o['lit'] !== undefined ? { lit: strArr(o['lit'], 'look.lit') } : {}),
    ...opt(o, 'only', 'look'),
    ...opt(o, 'open', 'look'),
    ...(o['none'] === true ? { none: true as const } : {}),
    ...(o['words'] !== undefined ? { words: arr(o['words'], 'look.words').map(parseSaid) } : {}),
  };
}
export const parseSaids = (v: unknown): { readonly said: readonly SaidWire[]; readonly all: number } => {
  const o = obj(v, 'body');
  return { said: arr(o['said'], 'said').map(parseSaid), all: num(o['all'], 'all') };
};
