/** ADR 0136 to 0138 — a page written from the records, how this business writes, and scheduled tasks brought from another assistant. */
import { parsePicture, type PictureWire } from './wire-pictures';
import { parseSchedule, parseWays, type ScheduleWire, type WatchOnWire, type WaysWire } from './wire-ways';
import { arr, num, obj, str, strArr } from './wire';

export type SpanKind = 'fact' | 'blank' | 'sum' | 'yours' | 'unknown';
export interface SpanWire {
  readonly from: number;
  readonly to: number;
  readonly is: SpanKind;
  readonly fact?: string;
}
export interface DraftFact {
  readonly id: string;
  readonly label: string;
  readonly as: string;
  readonly kind: 'row' | 'figure' | 'text' | 'day' | 'name';
  readonly source?: string;
}
export interface DraftWire {
  readonly draftId: string;
  readonly asked: string;
  readonly at: string;
  readonly what: string;
  readonly called: string;
  readonly title: string;
  readonly subject?: string;
  readonly to?: { readonly name: string; readonly email?: string };
  readonly text: string;
  readonly spans: readonly SpanWire[];
  readonly facts: readonly DraftFact[];
  readonly blanks: readonly { readonly label: string; readonly say: readonly { readonly say: string; readonly why?: string }[] }[];
  readonly pick?: { readonly label: string; readonly on: string; readonly say: readonly { readonly id: string; readonly label: string }[] };
  readonly leftOut?: { readonly rows: number; readonly says: string };
  /** What the list says, where the person said otherwise. */
  readonly against?: { readonly column: string; readonly says: string };
  readonly every: boolean;
  readonly byModel: boolean;
  readonly rules: readonly string[];
  readonly open: readonly { readonly from: number; readonly to: number; readonly say: string }[];
  readonly sends: boolean;
  readonly many: boolean;
  readonly done?: { readonly how: string; readonly at: string };
}
const SPANS: readonly string[] = ['fact', 'blank', 'sum', 'yours', 'unknown'];
const FACTS: readonly string[] = ['row', 'figure', 'text', 'day', 'name'];
export function parseDraft(v: unknown, p = 'draft'): DraftWire {
  const o = obj(v, p);
  const to = o['to'] === undefined ? undefined : obj(o['to'], `${p}.to`);
  const pick = o['pick'] === undefined ? undefined : obj(o['pick'], `${p}.pick`);
  const left = o['leftOut'] === undefined ? undefined : obj(o['leftOut'], `${p}.leftOut`);
  const done = o['done'] === undefined ? undefined : obj(o['done'], `${p}.done`);
  const against = o['against'] === undefined ? undefined : obj(o['against'], `${p}.against`);
  return {
    draftId: str(o['draftId'], `${p}.draftId`),
    asked: str(o['asked'], `${p}.asked`),
    at: str(o['at'], `${p}.at`),
    what: str(o['what'], `${p}.what`),
    called: str(o['called'], `${p}.called`),
    title: str(o['title'], `${p}.title`),
    ...(o['subject'] !== undefined ? { subject: str(o['subject'], `${p}.subject`) } : {}),
    ...(to !== undefined
      ? { to: { name: str(to['name'], 'to.name'), ...(to['email'] !== undefined ? { email: str(to['email'], 'to.email') } : {}) } }
      : {}),
    text: str(o['text'], `${p}.text`),
    spans: arr(o['spans'], `${p}.spans`).map((x) => {
      const s = obj(x, `${p}.spans`);
      const is = str(s['is'], 'is');
      return {
        from: num(s['from'], 'from'),
        to: num(s['to'], 'to'),
        is: (SPANS.includes(is) ? is : 'yours') as SpanKind,
        ...(s['fact'] !== undefined ? { fact: str(s['fact'], 'fact') } : {}),
      };
    }),
    facts: arr(o['facts'], `${p}.facts`).map((x) => {
      const f = obj(x, `${p}.facts`);
      const kind = str(f['kind'], 'kind');
      return {
        id: str(f['id'], 'id'),
        label: str(f['label'], 'label'),
        as: str(f['as'], 'as'),
        kind: (FACTS.includes(kind) ? kind : 'name') as DraftFact['kind'],
        ...(f['source'] !== undefined ? { source: str(f['source'], 'source') } : {}),
      };
    }),
    blanks: arr(o['blanks'], `${p}.blanks`).map((x) => {
      const b = obj(x, `${p}.blanks`);
      return {
        label: str(b['label'], 'label'),
        say: arr(b['say'], 'say').map((y) => {
          const s = obj(y, 'say');
          return { say: str(s['say'], 'say'), ...(s['why'] !== undefined ? { why: str(s['why'], 'why') } : {}) };
        }),
      };
    }),
    ...(pick !== undefined
      ? {
          pick: {
            label: str(pick['label'], 'pick.label'),
            on: str(pick['on'], 'pick.on'),
            say: arr(pick['say'], 'pick.say').map((x) => {
              const s = obj(x, 'pick.say');
              return { id: str(s['id'], 'id'), label: str(s['label'], 'label') };
            }),
          },
        }
      : {}),
    ...(left !== undefined ? { leftOut: { rows: num(left['rows'], 'rows'), says: str(left['says'], 'says') } } : {}),
    ...(against !== undefined
      ? { against: { column: str(against['column'], 'against.column'), says: str(against['says'], 'against.says') } }
      : {}),
    every: o['every'] === true,
    byModel: o['byModel'] === true,
    rules: strArr(o['rules'], `${p}.rules`),
    open: arr(o['open'], `${p}.open`).map((x) => {
      const s = obj(x, `${p}.open`);
      return { from: num(s['from'], 'from'), to: num(s['to'], 'to'), say: str(s['say'], 'say') };
    }),
    sends: o['sends'] === true,
    many: o['many'] === true,
    ...(done !== undefined ? { done: { how: str(done['how'], 'how'), at: str(done['at'], 'at') } } : {}),
  };
}
export const parseDraftReply = (b: unknown): DraftWire => parseDraft(obj(b, 'body')['draft']);

export interface DraftListed {
  readonly draftId: string;
  readonly title: string;
  readonly what: string;
  readonly at: string;
  readonly open: number;
  readonly begins: string;
  readonly done?: string;
}
export const parseDrafts = (b: unknown): DraftListed[] =>
  arr(obj(b, 'body')['drafts'], 'drafts').map((x) => {
    const o = obj(x, 'drafts');
    return {
      draftId: str(o['draftId'], 'draftId'),
      title: str(o['title'], 'title'),
      what: str(o['what'], 'what'),
      at: str(o['at'], 'at'),
      open: num(o['open'], 'open'),
      begins: str(o['begins'], 'begins'),
      ...(o['done'] !== undefined ? { done: str(o['done'], 'done') } : {}),
    };
  });

/** Where a fact stands: its row, how it was worked out, or the sentence that says it. */
export type FactAtWire =
  | {
      readonly kind: 'row';
      readonly source: string;
      readonly headers: readonly string[];
      readonly cells: readonly string[];
      readonly at: number;
    }
  | { readonly kind: 'figure'; readonly source: string; readonly read: string; readonly picture: PictureWire }
  | { readonly kind: 'text'; readonly source: string; readonly sentence: string; readonly here: boolean }
  | { readonly kind: 'day' | 'name' };
export function parseFactAt(b: unknown): FactAtWire {
  const o = obj(obj(b, 'body')['fact'], 'fact');
  switch (o['kind']) {
    case 'row':
      return {
        kind: 'row',
        source: str(o['source'], 'source'),
        headers: strArr(o['headers'], 'headers'),
        cells: strArr(o['cells'], 'cells'),
        at: num(o['at'], 'at'),
      };
    case 'figure':
      return { kind: 'figure', source: str(o['source'], 'source'), read: str(o['read'], 'read'), picture: parsePicture(o['picture']) };
    case 'text':
      return { kind: 'text', source: str(o['source'], 'source'), sentence: str(o['sentence'], 'sentence'), here: o['here'] === true };
    default:
      return { kind: o['kind'] === 'day' ? 'day' : 'name' };
  }
}

export interface RuleAsk {
  readonly key: string;
  readonly say: string;
  readonly times: number;
}
const ask = (x: unknown): RuleAsk => {
  const o = obj(x, 'ask');
  return { key: str(o['key'], 'key'), say: str(o['say'], 'say'), times: num(o['times'], 'times') };
};
export const parseDraftDone = (b: unknown): { readonly draft: DraftWire; readonly ask: readonly RuleAsk[] } => ({
  draft: parseDraftReply(b),
  ask: arr(obj(b, 'body')['ask'], 'ask').map(ask),
});
export interface WritingWire {
  readonly rules: readonly { readonly key: string; readonly say: string; readonly factId: string }[];
  readonly ask: readonly RuleAsk[];
}
export const parseWriting = (b: unknown): WritingWire => {
  const o = obj(b, 'body');
  return {
    rules: arr(o['rules'], 'rules').map((x) => {
      const r = obj(x, 'rules');
      return { key: str(r['key'], 'key'), say: str(r['say'], 'say'), factId: str(r['factId'], 'factId') };
    }),
    ask: arr(o['ask'], 'ask').map(ask),
  };
};
export const parseDraftWays = (b: unknown): { readonly ways: WaysWire; readonly same: readonly string[] } => ({
  ways: parseWays(obj(b, 'body')['ways']),
  same: strArr(obj(b, 'body')['same'], 'same'),
});

export interface TaskIn {
  readonly name: string;
  readonly prompt: string;
  readonly cron?: string;
  readonly when?: string;
}
export interface TaskWire {
  readonly name: string;
  readonly schedule?: ScheduleWire;
  readonly when?: string;
  readonly whenWhy?: string;
  readonly is: 'page' | 'figure' | 'work' | 'nothing';
  readonly line?: string;
  /** Sent back as it is, to keep it. */
  readonly on?: WatchOnWire;
  readonly ask?: string;
  readonly without?: string;
}
export const parseTasks = (b: unknown): TaskWire[] =>
  arr(obj(b, 'body')['tasks'], 'tasks').map((x) => {
    const o = obj(x, 'tasks');
    const is = str(o['is'], 'is');
    const text = (k: 'when' | 'whenWhy' | 'line' | 'ask' | 'without') => (o[k] !== undefined ? { [k]: str(o[k], k) } : {});
    return {
      name: str(o['name'], 'name'),
      is: is === 'page' || is === 'figure' || is === 'work' ? is : 'nothing',
      ...(o['schedule'] !== undefined ? { schedule: parseSchedule(o['schedule']) } : {}),
      ...text('when'),
      ...text('whenWhy'),
      ...text('line'),
      ...text('ask'),
      ...text('without'),
      ...(o['on'] !== undefined ? { on: obj(o['on'], 'on') as unknown as WatchOnWire } : {}),
    };
  });
