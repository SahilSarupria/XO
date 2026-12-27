/** ADR 0148 to 0151 — a plan of who goes where and when, as Studio reads it. */
import { arr, num, obj, optStr, str, strArr } from './wire';
import type { MessageWire } from './wire-gather';

export type PlanKindWire = 'shifts' | 'groups' | 'slots' | 'turns' | 'share';
/** A rule goes back as it came: only its sentence is shown. */
export type RuleWire = Readonly<Record<string, unknown>> & { readonly id: string };
export interface PartWire {
  readonly name?: string;
  readonly from?: number;
  readonly to?: number;
  readonly need: number;
}
export interface PlanSpecWire {
  readonly kind: PlanKindWire;
  readonly name: string;
  readonly from?: string;
  readonly to?: string;
  readonly days?: readonly number[];
  readonly parts?: readonly PartWire[];
  readonly word?: string;
  readonly count?: number;
  readonly size?: number;
  readonly start?: number;
  readonly end?: number;
  readonly minutes?: number;
  readonly every?: string;
  readonly times?: number;
  readonly [more: string]: unknown;
}
export interface FolkWire {
  readonly id: string;
  readonly label: string;
  readonly short: string;
  readonly mail: boolean;
  readonly n: number;
  readonly sorts: Readonly<Record<string, number>>;
  readonly before?: number;
  readonly most?: number;
  readonly can?: string;
  readonly unsaid: boolean;
  readonly gone: boolean;
  readonly tags: readonly string[];
  readonly paint?: number;
  readonly set?: string;
}
export interface PlaceWire {
  readonly id: string;
  readonly col: string;
  readonly row?: string;
  readonly day?: string;
  readonly words: string;
  readonly min: number;
  readonly max: number;
  readonly here: readonly string[];
  readonly pinned: readonly string[];
  readonly missing: number;
  readonly wrong: readonly string[];
  readonly sum?: number;
}
export interface TileWire {
  readonly id: string;
  readonly kind: string;
  readonly short: string;
  readonly off: boolean;
  readonly must: boolean;
  readonly faults: number;
  readonly at: readonly string[];
  readonly now?: string;
  readonly from?: string;
  readonly eased: boolean;
}
export interface GapWire {
  readonly place: string;
  readonly words: string;
  readonly missing: number;
  readonly why: readonly string[];
  readonly ways: readonly { readonly unit: string; readonly words: string }[];
}
export interface HintWire {
  readonly words: string;
  readonly tap?: string;
  readonly set?: Readonly<Record<string, unknown>>;
  readonly turn?: { readonly id: string; readonly on: boolean };
}
export interface PlacingLineWire {
  readonly placingId: string;
  readonly name: string;
  readonly kind: PlanKindWire;
  readonly from?: string;
  readonly to?: string;
  readonly people: number;
  readonly missing: number;
  readonly used: boolean;
  readonly over: boolean;
}
export interface PlacingWire extends PlacingLineWire {
  readonly asked: string;
  readonly spec: PlanSpecWire;
  readonly cols: readonly { readonly id: string; readonly label: string; readonly sub?: string }[];
  readonly rows: readonly { readonly name: string; readonly sub?: string }[];
  readonly folk: readonly FolkWire[];
  readonly places: readonly PlaceWire[];
  readonly tiles: readonly TileWire[];
  readonly offers: readonly { readonly id: string; readonly short: string; readonly rule: RuleWire }[];
  readonly gaps: readonly GapWire[];
  readonly left: readonly string[];
  readonly best: boolean;
  readonly even?: { readonly least: number; readonly most: number; readonly of: string };
  readonly met?: number;
  readonly history?: number;
  readonly paint?: { readonly column: string; readonly kinds: readonly string[] };
  readonly guessed: readonly string[];
  readonly unknown: readonly string[];
  readonly twice: readonly string[];
  readonly doubts: readonly string[];
  /** A model said the request again in words XO reads. */
  readonly byModel?: boolean;
  readonly hints: readonly HintWire[];
  readonly lists: readonly { readonly id: string; readonly name: string }[];
  readonly unsure: boolean;
  readonly list?: string;
  readonly undo: boolean;
  readonly cannot?: string;
  readonly letters: { readonly people: number; readonly mail: number; readonly thing: string };
  readonly sent?: {
    readonly at: string;
    readonly no: number;
    readonly jobId?: string;
    readonly changed: number;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
    readonly over: boolean;
  };
  readonly asking?: { readonly gatherId: string; readonly done: number; readonly of: number; readonly fresh: number };
}
/** What a change did, and the place it is about. */
export interface ChangedWire {
  readonly placing: PlacingWire;
  readonly said: string;
  readonly place?: string;
}
export interface CouldWire {
  readonly place: string;
  readonly can: readonly { readonly unit: string; readonly has: number; readonly less: number }[];
  readonly cannot: readonly { readonly unit: string; readonly why: string }[];
  readonly ways: readonly { readonly unit: string; readonly words: string }[];
}
export interface PartLetterWire {
  readonly message: MessageWire;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly to: readonly { readonly id: string; readonly label: string }[];
  readonly without: readonly string[];
  readonly changed: boolean;
}

const KINDS: readonly PlanKindWire[] = ['shifts', 'groups', 'slots', 'turns', 'share'];
const kind = (v: unknown): PlanKindWire => KINDS.find((k) => k === v) ?? 'groups';
const text = <K extends string>(o: Readonly<Record<string, unknown>>, k: K): { readonly [P in K]?: string } =>
  (optStr(o[k], k) !== undefined ? { [k]: str(o[k], k) } : {}) as { readonly [P in K]?: string };
const count = <K extends string>(o: Readonly<Record<string, unknown>>, k: K): { readonly [P in K]?: number } =>
  (typeof o[k] === 'number' ? { [k]: o[k] } : {}) as { readonly [P in K]?: number };
const line = (v: unknown, p: string): PlacingLineWire => {
  const o = obj(v, p);
  return {
    placingId: str(o['placingId'], `${p}.placingId`),
    name: str(o['name'], `${p}.name`),
    kind: kind(o['kind']),
    ...text(o, 'from'),
    ...text(o, 'to'),
    people: num(o['people'], `${p}.people`),
    missing: num(o['missing'], `${p}.missing`),
    used: o['used'] === true,
    over: o['over'] === true,
  };
};
const unitWords = (v: unknown, p: string) =>
  arr(v, p).map((x) => {
    const o = obj(x, p);
    return { unit: str(o['unit'], `${p}.unit`), words: str(o['words'], `${p}.words`) };
  });
export function parsePlacing(v: unknown, p = 'placing'): PlacingWire {
  const o = obj(v, p);
  const spec = obj(o['spec'], `${p}.spec`);
  const letters = obj(o['letters'], `${p}.letters`);
  const sent = o['sent'] === undefined ? undefined : obj(o['sent'], `${p}.sent`);
  const asking = o['asking'] === undefined ? undefined : obj(o['asking'], `${p}.asking`);
  const even = o['even'] === undefined ? undefined : obj(o['even'], `${p}.even`);
  const paint = o['paint'] === undefined ? undefined : obj(o['paint'], `${p}.paint`);
  return {
    ...line(v, p),
    asked: str(o['asked'], `${p}.asked`),
    spec: { ...(spec as unknown as PlanSpecWire), kind: kind(spec['kind']), name: str(spec['name'], 'spec.name') },
    cols: arr(o['cols'], `${p}.cols`).map((x) => {
      const c = obj(x, 'col');
      return { id: str(c['id'], 'col.id'), label: str(c['label'], 'col.label'), ...text(c, 'sub') };
    }),
    rows: arr(o['rows'], `${p}.rows`).map((x) => {
      const r = obj(x, 'row');
      return { name: str(r['name'], 'row.name'), ...text(r, 'sub') };
    }),
    folk: arr(o['folk'], `${p}.folk`).map((x): FolkWire => {
      const f = obj(x, 'one');
      return {
        id: str(f['id'], 'one.id'),
        label: str(f['label'], 'one.label'),
        short: str(f['short'], 'one.short'),
        mail: f['mail'] === true,
        n: num(f['n'], 'one.n'),
        sorts: obj(f['sorts'], 'one.sorts') as Readonly<Record<string, number>>,
        ...count(f, 'before'),
        ...count(f, 'most'),
        ...text(f, 'can'),
        unsaid: f['unsaid'] === true,
        gone: f['gone'] === true,
        tags: strArr(f['tags'], 'one.tags'),
        ...count(f, 'paint'),
        ...text(f, 'set'),
      };
    }),
    places: arr(o['places'], `${p}.places`).map((x): PlaceWire => {
      const q = obj(x, 'place');
      return {
        id: str(q['id'], 'place.id'),
        col: str(q['col'], 'place.col'),
        ...text(q, 'row'),
        ...text(q, 'day'),
        words: str(q['words'], 'place.words'),
        min: num(q['min'], 'place.min'),
        max: num(q['max'], 'place.max'),
        here: strArr(q['here'], 'place.here'),
        pinned: strArr(q['pinned'], 'place.pinned'),
        missing: num(q['missing'], 'place.missing'),
        wrong: q['wrong'] === undefined ? [] : strArr(q['wrong'], 'place.wrong'),
        ...count(q, 'sum'),
      };
    }),
    tiles: arr(o['tiles'], `${p}.tiles`).map((x): TileWire => {
      const t = obj(x, 'tile');
      return {
        id: str(t['id'], 'tile.id'),
        kind: str(t['kind'], 'tile.kind'),
        short: str(t['short'], 'tile.short'),
        off: t['off'] === true,
        must: t['must'] === true,
        faults: num(t['faults'], 'tile.faults'),
        at: strArr(t['at'], 'tile.at'),
        ...text(t, 'from'),
        ...text(t, 'now'),
        eased: t['eased'] === true,
      };
    }),
    offers: arr(o['offers'], `${p}.offers`).map((x) => {
      const f = obj(x, 'offer');
      return { id: str(f['id'], 'offer.id'), short: str(f['short'], 'offer.short'), rule: obj(f['rule'], 'offer.rule') as RuleWire };
    }),
    gaps: arr(o['gaps'], `${p}.gaps`).map((x): GapWire => {
      const g = obj(x, 'gap');
      return {
        place: str(g['place'], 'gap.place'),
        words: str(g['words'], 'gap.words'),
        missing: num(g['missing'], 'gap.missing'),
        why: strArr(g['why'], 'gap.why'),
        ways: unitWords(g['ways'], 'gap.ways'),
      };
    }),
    left: strArr(o['left'], `${p}.left`),
    best: o['best'] === true,
    ...(even !== undefined
      ? { even: { least: num(even['least'], 'even.least'), most: num(even['most'], 'even.most'), of: str(even['of'], 'even.of') } }
      : {}),
    ...count(o, 'met'),
    ...count(o, 'history'),
    ...(paint !== undefined
      ? { paint: { column: str(paint['column'], 'paint.column'), kinds: strArr(paint['kinds'], 'paint.kinds') } }
      : {}),
    guessed: strArr(o['guessed'], `${p}.guessed`),
    unknown: strArr(o['unknown'], `${p}.unknown`),
    twice: strArr(o['twice'], `${p}.twice`),
    doubts: strArr(o['doubts'], `${p}.doubts`),
    ...(o['byModel'] === true ? { byModel: true } : {}),
    hints: arr(o['hints'], `${p}.hints`).map((x): HintWire => {
      const h = obj(x, 'hint');
      const turn = h['turn'] === undefined ? undefined : obj(h['turn'], 'hint.turn');
      return {
        words: str(h['words'], 'hint.words'),
        ...text(h, 'tap'),
        ...(h['set'] !== undefined ? { set: obj(h['set'], 'hint.set') } : {}),
        ...(turn !== undefined ? { turn: { id: str(turn['id'], 'turn.id'), on: turn['on'] === true } } : {}),
      };
    }),
    lists: arr(o['lists'], `${p}.lists`).map((x) => {
      const l = obj(x, 'list');
      return { id: str(l['id'], 'list.id'), name: str(l['name'], 'list.name') };
    }),
    unsure: o['unsure'] === true,
    ...text(o, 'list'),
    undo: o['undo'] === true,
    ...text(o, 'cannot'),
    letters: {
      people: num(letters['people'], 'letters.people'),
      mail: num(letters['mail'], 'letters.mail'),
      thing: str(letters['thing'], 'letters.thing'),
    },
    ...(sent !== undefined
      ? {
          sent: {
            at: str(sent['at'], 'sent.at'),
            no: num(sent['no'], 'sent.no'),
            ...text(sent, 'jobId'),
            changed: num(sent['changed'], 'sent.changed'),
            waits: arr(sent['waits'], 'sent.waits').map((x) => {
              const w = obj(x, 'wait');
              return { workflowId: str(w['workflowId'], 'workflowId'), runId: str(w['runId'], 'runId'), count: num(w['count'], 'count') };
            }),
            ...text(sent, 'held'),
            over: sent['over'] === true,
          },
        }
      : {}),
    ...(asking !== undefined
      ? {
          asking: {
            gatherId: str(asking['gatherId'], 'asking.gatherId'),
            done: num(asking['done'], 'asking.done'),
            of: num(asking['of'], 'asking.of'),
            fresh: num(asking['fresh'], 'asking.fresh'),
          },
        }
      : {}),
  };
}
export function parseChanged(b: unknown): ChangedWire {
  const o = obj(b, 'body');
  return { placing: parsePlacing(o['placing']), said: optStr(o['said'], 'said') ?? '', ...text(o, 'place') };
}
export const parsePlacingLines = (b: unknown): readonly PlacingLineWire[] =>
  arr(obj(b, 'body')['placings'], 'placings').map((x, i) => line(x, `placings[${i}]`));
export function parseCould(b: unknown): CouldWire {
  const o = obj(b, 'could');
  return {
    place: str(o['place'], 'could.place'),
    can: arr(o['can'], 'could.can').map((x) => {
      const c = obj(x, 'can');
      return { unit: str(c['unit'], 'can.unit'), has: num(c['has'], 'can.has'), less: num(c['less'], 'can.less') };
    }),
    cannot: arr(o['cannot'], 'could.cannot').map((x) => {
      const c = obj(x, 'cannot');
      return { unit: str(c['unit'], 'cannot.unit'), why: str(c['why'], 'cannot.why') };
    }),
    ways: unitWords(o['ways'], 'could.ways'),
  };
}
export function parsePartLetter(b: unknown): PartLetterWire {
  const o = obj(obj(b, 'body')['letter'], 'letter');
  const m = obj(o['message'], 'letter.message');
  const like = o['like'] === undefined ? undefined : obj(o['like'], 'letter.like');
  return {
    message: { subject: str(m['subject'], 'message.subject'), body: str(m['body'], 'message.body') },
    ...(like !== undefined
      ? {
          like: {
            name: str(like['name'], 'like.name'),
            headers: strArr(like['headers'], 'like.headers'),
            row: strArr(like['row'], 'like.row'),
          },
        }
      : {}),
    to: arr(o['to'], 'letter.to').map((x) => {
      const t = obj(x, 'to');
      return { id: str(t['id'], 'to.id'), label: str(t['label'], 'to.label') };
    }),
    without: strArr(o['without'], 'letter.without'),
    changed: o['changed'] === true,
  };
}
