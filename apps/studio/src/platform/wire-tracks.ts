/** ADR 0172 to 0175 — things that are kept track of, as Studio reads them: where each stands, what is late and what has not moved was worked out by XO. */
import { arr, num, obj, optStr, str, strArr } from './wire';

export type FieldKindWire = 'text' | 'person' | 'number' | 'date' | 'choice' | 'yes_no' | 'contact';
export type LineStandWire = 'late' | 'today' | 'soon' | 'still' | 'fine' | 'over';
export type TrackShowWire = 'link' | 'shape' | 'file';
export interface FieldWire {
  readonly id: string;
  readonly name: string;
  readonly kind: FieldKindWire;
  readonly unit?: string;
  readonly choices?: readonly string[];
  readonly due: boolean;
}
export interface StageWire {
  readonly id: string;
  readonly name: string;
  readonly end: boolean;
  /** It came to nothing: lost, cancelled, turned down. */
  readonly fell?: boolean;
  readonly count: number;
  readonly late: number;
}
export interface LineWire {
  readonly id: string;
  readonly no: number;
  readonly title: string;
  readonly sub?: string;
  readonly facts: readonly { readonly field: string; readonly name: string; readonly shown: string; readonly value: string }[];
  readonly stage?: string;
  readonly stand: LineStandWire;
  readonly due?: { readonly day: string; readonly words: string };
  readonly since: string;
  readonly long?: { readonly days: number; readonly usual: number };
  readonly still?: { readonly days: number };
  readonly word?: { readonly text: string; readonly who?: string; readonly day: string };
  readonly fresh: boolean;
  readonly from?: string;
  readonly photos: readonly { readonly sourceId: string; readonly name: string }[];
}
export interface MarkWire {
  readonly kind: string;
  readonly at: string;
  readonly day: string;
  readonly by?: string;
  readonly via?: string;
  readonly from?: string;
  readonly to?: string;
  readonly field?: string;
  readonly text?: string;
}
export interface OpenedWire {
  readonly id: string;
  readonly marks: readonly MarkWire[];
  readonly url?: string;
}
export interface TrackWire {
  readonly trackId: string;
  readonly name: string;
  readonly one: string;
  readonly many: string;
  readonly today: string;
  readonly kept: boolean;
  readonly ended: boolean;
  readonly guessed: boolean;
  readonly door: boolean;
  readonly wantsDoor: boolean;
  readonly handed?: string;
  readonly brought?: { readonly from: string; readonly lines: number; readonly odd: number };
  readonly fields: readonly FieldWire[];
  readonly stages: readonly StageWire[];
  readonly ideas: readonly { readonly id: string; readonly name: string; readonly kind: FieldKindWire }[];
  readonly left: readonly string[];
  readonly lines: readonly LineWire[];
  readonly counts: { readonly open: number; readonly late: number; readonly today: number; readonly still: number; readonly over: number };
  readonly sum: string;
  readonly undo: boolean;
}
export type TurnWire = Readonly<Record<string, unknown>>;
export interface TrackLookWire {
  readonly line?: string;
  readonly opened?: OpenedWire;
  readonly lit?: readonly string[];
  readonly only?: readonly string[];
  readonly open?: TrackShowWire;
  readonly which?: { readonly lines: readonly string[]; readonly turn: TurnWire };
  readonly where?: { readonly line: string; readonly said: string };
}
export interface TrackChangedWire extends TrackLookWire {
  readonly track: TrackWire;
  readonly said: string;
  readonly quiet: boolean;
}
export interface TrackLineWire {
  readonly trackId: string;
  readonly name: string;
  readonly kept: boolean;
  readonly handed?: string;
  readonly sum: string;
  readonly open: number;
  readonly late: number;
  readonly today: number;
  readonly fresh: number;
  readonly stages: readonly {
    readonly name: string;
    readonly count: number;
    readonly late: number;
    readonly end: boolean;
    readonly fell?: boolean;
  }[];
}
export interface TrackLinkWire {
  readonly open: boolean;
  readonly url?: string;
  readonly asks: readonly string[];
  readonly pages: readonly string[];
}
const KINDS: readonly FieldKindWire[] = ['text', 'person', 'number', 'date', 'choice', 'yes_no', 'contact'];
const STANDS: readonly LineStandWire[] = ['late', 'today', 'soon', 'still', 'fine', 'over'];
const kindOf = (v: unknown): FieldKindWire => (KINDS.includes(v as FieldKindWire) ? (v as FieldKindWire) : 'text');
const opt = (o: Record<string, unknown>, k: string, at: string): Record<string, string> => {
  const v = optStr(o[k], `${at}.${k}`);
  return v === undefined ? {} : { [k]: v };
};
const parseField = (v: unknown): FieldWire => {
  const o = obj(v, 'field');
  return {
    id: str(o['id'], 'field.id'),
    name: str(o['name'], 'field.name'),
    kind: kindOf(o['kind']),
    ...opt(o, 'unit', 'field'),
    ...(o['choices'] !== undefined ? { choices: strArr(o['choices'], 'field.choices') } : {}),
    due: o['due'] === true,
  };
};
const parseLine = (v: unknown): LineWire => {
  const o = obj(v, 'line');
  const due = o['due'] === undefined ? undefined : obj(o['due'], 'line.due');
  const long = o['long'] === undefined ? undefined : obj(o['long'], 'line.long');
  const still = o['still'] === undefined ? undefined : obj(o['still'], 'line.still');
  const word = o['word'] === undefined ? undefined : obj(o['word'], 'line.word');
  return {
    id: str(o['id'], 'line.id'),
    no: num(o['no'], 'line.no'),
    title: str(o['title'], 'line.title'),
    ...opt(o, 'sub', 'line'),
    facts: arr(o['facts'], 'line.facts').map((x) => {
      const f = obj(x, 'fact');
      return {
        field: str(f['field'], 'fact.field'),
        name: str(f['name'], 'fact.name'),
        shown: str(f['shown'], 'fact.shown'),
        value: str(f['value'], 'fact.value'),
      };
    }),
    ...opt(o, 'stage', 'line'),
    stand: STANDS.includes(o['stand'] as LineStandWire) ? (o['stand'] as LineStandWire) : 'fine',
    ...(due !== undefined ? { due: { day: str(due['day'], 'due.day'), words: str(due['words'], 'due.words') } } : {}),
    since: str(o['since'], 'line.since'),
    ...(long !== undefined ? { long: { days: num(long['days'], 'long.days'), usual: num(long['usual'], 'long.usual') } } : {}),
    ...(still !== undefined ? { still: { days: num(still['days'], 'still.days') } } : {}),
    ...(word !== undefined
      ? { word: { text: str(word['text'], 'word.text'), ...opt(word, 'who', 'word'), day: str(word['day'], 'word.day') } }
      : {}),
    fresh: o['fresh'] === true,
    ...opt(o, 'from', 'line'),
    photos: (o['photos'] === undefined ? [] : arr(o['photos'], 'line.photos')).map((x) => {
      const p = obj(x, 'photo');
      return { sourceId: str(p['sourceId'], 'photo.sourceId'), name: str(p['name'], 'photo.name') };
    }),
  };
};
export function parseTrack(v: unknown): TrackWire {
  const o = obj(v, 'track');
  const c = obj(o['counts'], 'track.counts');
  const b = o['brought'] === undefined ? undefined : obj(o['brought'], 'track.brought');
  const n = (k: string) => num(c[k], `counts.${k}`);
  return {
    trackId: str(o['trackId'], 'track.trackId'),
    name: str(o['name'], 'track.name'),
    one: str(o['one'], 'track.one'),
    many: str(o['many'], 'track.many'),
    today: str(o['today'], 'track.today'),
    kept: o['kept'] === true,
    ended: o['ended'] === true,
    guessed: o['guessed'] === true,
    door: o['door'] === true,
    wantsDoor: o['wantsDoor'] === true,
    ...opt(o, 'handed', 'track'),
    ...(b !== undefined
      ? { brought: { from: str(b['from'], 'brought.from'), lines: num(b['lines'], 'brought.lines'), odd: num(b['odd'], 'brought.odd') } }
      : {}),
    fields: arr(o['fields'], 'track.fields').map(parseField),
    stages: arr(o['stages'], 'track.stages').map((x) => {
      const s = obj(x, 'stage');
      return {
        id: str(s['id'], 'stage.id'),
        name: str(s['name'], 'stage.name'),
        end: s['end'] === true,
        ...(s['fell'] === true ? { fell: true } : {}),
        count: num(s['count'], 'stage.count'),
        late: s['late'] === undefined ? 0 : num(s['late'], 'stage.late'),
      };
    }),
    ideas: arr(o['ideas'], 'track.ideas').map((x) => {
      const i = obj(x, 'idea');
      return { id: str(i['id'], 'idea.id'), name: str(i['name'], 'idea.name'), kind: kindOf(i['kind']) };
    }),
    left: strArr(o['left'], 'track.left'),
    lines: arr(o['lines'], 'track.lines').map(parseLine),
    counts: { open: n('open'), late: n('late'), today: n('today'), still: n('still'), over: n('over') },
    sum: str(o['sum'], 'track.sum'),
    undo: o['undo'] === true,
  };
}
export function parseOpened(v: unknown): OpenedWire {
  const o = obj(v, 'opened');
  return {
    id: str(o['id'], 'opened.id'),
    marks: arr(o['marks'], 'opened.marks').map((x) => {
      const m = obj(x, 'mark');
      return {
        kind: str(m['kind'], 'mark.kind'),
        at: str(m['at'], 'mark.at'),
        day: str(m['day'], 'mark.day'),
        ...opt(m, 'by', 'mark'),
        ...opt(m, 'via', 'mark'),
        ...opt(m, 'from', 'mark'),
        ...opt(m, 'to', 'mark'),
        ...opt(m, 'field', 'mark'),
        ...opt(m, 'text', 'mark'),
      };
    }),
    ...opt(o, 'url', 'opened'),
  };
}
const showOf = (v: unknown): TrackShowWire | undefined => (v === 'link' || v === 'shape' || v === 'file' ? v : undefined);
/** What of it is to be seen: the same words in an answer of the chat and after a tap. */
export function parseLook(o: Record<string, unknown>): TrackLookWire {
  const open = showOf(o['open'] ?? o['show']);
  const which = o['which'] === undefined ? undefined : obj(o['which'], 'which');
  const where = o['where'] === undefined ? undefined : obj(o['where'], 'where');
  return {
    ...opt(o, 'line', 'look'),
    ...(o['opened'] !== undefined ? { opened: parseOpened(o['opened']) } : {}),
    ...(o['lit'] !== undefined ? { lit: strArr(o['lit'], 'look.lit') } : {}),
    ...(o['only'] !== undefined ? { only: strArr(o['only'], 'look.only') } : {}),
    ...(open !== undefined ? { open } : {}),
    ...(which !== undefined ? { which: { lines: strArr(which['lines'], 'which.lines'), turn: obj(which['turn'], 'which.turn') } } : {}),
    ...(where !== undefined ? { where: { line: str(where['line'], 'where.line'), said: str(where['said'], 'where.said') } } : {}),
  };
}
export function parseTrackChanged(v: unknown): TrackChangedWire {
  const o = obj(v, 'body');
  return { track: parseTrack(o['track']), said: str(o['said'], 'said'), quiet: o['quiet'] === true, ...parseLook(o) };
}
export const parseTracks = (v: unknown): readonly TrackLineWire[] =>
  arr(obj(v, 'body')['tracks'], 'tracks').map((x) => {
    const o = obj(x, 'track');
    const n = (k: string) => num(o[k], `track.${k}`);
    return {
      trackId: str(o['trackId'], 'track.trackId'),
      name: str(o['name'], 'track.name'),
      kept: o['kept'] === true,
      ...opt(o, 'handed', 'track'),
      sum: str(o['sum'], 'track.sum'),
      open: n('open'),
      late: n('late'),
      today: n('today'),
      fresh: n('fresh'),
      stages: arr(o['stages'], 'track.stages').map((y) => {
        const s = obj(y, 'stage');
        return {
          name: str(s['name'], 'stage.name'),
          count: num(s['count'], 'stage.count'),
          late: s['late'] === undefined ? 0 : num(s['late'], 'stage.late'),
          end: s['end'] === true,
          ...(s['fell'] === true ? { fell: true } : {}),
        };
      }),
    };
  });
export function parseTrackLink(v: unknown): TrackLinkWire {
  const o = obj(obj(v, 'body')['link'], 'link');
  return {
    open: o['open'] === true,
    ...opt(o, 'url', 'link'),
    asks: strArr(o['asks'], 'link.asks'),
    pages: strArr(o['pages'], 'link.pages'),
  };
}
