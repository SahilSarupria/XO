/** ADR 0127 to 0129 — finished documents, moving over, and XO by email. */
import { arr, bool, num, obj, str } from './wire';
import { parseCalled, type CalledView } from './wire-lasting';

const list = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T[] => arr(v, p).map((x, i) => f(x, `${p}[${i}]`));
const orNull = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T | null => (v === null || v === undefined ? null : f(v, p));
const oneOf = <T extends string>(v: unknown, p: string, all: readonly T[], other: T): T => {
  const s = str(v, p);
  return (all as readonly string[]).includes(s) ? (s as T) : other;
};

// ---- finished documents
export type MadeWith = 'claude' | 'chatgpt' | 'other' | 'person';
export interface FinishedView {
  readonly docId: string;
  readonly title: string;
  readonly extension: string;
  readonly madeWith: MadeWith;
  readonly app: string | null;
  readonly madeOn: string | null;
  readonly link: string | null;
  readonly by: CalledView;
  readonly at: string;
  readonly waiting: boolean;
  readonly version: number;
  readonly changedAt: string;
  readonly figures: number;
  readonly known: number;
  readonly wrong: number;
  readonly gone: number;
  readonly ofItsDay: { readonly at: string; readonly by: CalledView } | null;
  readonly sources: readonly { readonly name: string; readonly asOf: string }[];
}
export interface FinishedListView {
  readonly documents: readonly FinishedView[];
  readonly room: number;
  readonly kinds: readonly string[];
}
export type PlaceOf = 'cell' | 'sum' | 'average' | 'highest' | 'lowest' | 'count' | 'kinds' | 'share' | 'share_of_rows';
export type PlaceView =
  | { readonly kind: 'text'; readonly says: string }
  | {
      readonly kind: 'table';
      readonly of: PlaceOf;
      readonly column: string;
      readonly sheet: string | null;
      readonly where: readonly { readonly column: string; readonly is: string; readonly by: 'words' | 'month' | 'year' }[];
    };
export interface FigureView {
  readonly piece: number;
  readonly from: number;
  readonly to: number;
  readonly raw: string;
  readonly state: 'right' | 'wrong' | 'left' | 'gone';
  readonly n: number | null;
  readonly now: string | null;
  readonly or: readonly string[];
  readonly place: PlaceView;
  readonly source: { readonly name: string; readonly asOf: string };
  readonly was: { readonly name: string; readonly asOf: string };
}
export interface PieceView {
  readonly id: number;
  readonly text: string;
  readonly where: string | null;
  readonly cells: readonly (readonly [number, number])[] | null;
}
export interface FinishedWholeView extends FinishedView {
  readonly canChange: boolean;
  readonly versions: readonly {
    readonly n: number;
    readonly at: string;
    readonly by: CalledView;
    readonly how: 'kept' | 'put_right' | 'replaced';
    readonly changed: number | null;
  }[];
  readonly pieces: readonly PieceView[];
  readonly more: number;
  readonly places: readonly FigureView[];
}
const source = (v: unknown, p: string) => {
  const o = obj(v, p);
  return { name: str(o['name'], `${p}.name`), asOf: str(o['asOf'], `${p}.asOf`) };
};
const MADE = ['claude', 'chatgpt', 'other', 'person'] as const;
export const parseFinished = (v: unknown, p = 'document'): FinishedView => {
  const o = obj(v, p);
  return {
    docId: str(o['docId'], `${p}.docId`),
    title: str(o['title'], `${p}.title`),
    extension: str(o['extension'], `${p}.extension`),
    madeWith: oneOf(o['madeWith'], `${p}.madeWith`, MADE, 'other'),
    app: orNull(o['app'], `${p}.app`, str),
    madeOn: orNull(o['madeOn'], `${p}.madeOn`, str),
    link: orNull(o['link'], `${p}.link`, str),
    by: parseCalled(o['by'], `${p}.by`),
    at: str(o['at'], `${p}.at`),
    waiting: bool(o['waiting'], `${p}.waiting`),
    version: num(o['version'], `${p}.version`),
    changedAt: str(o['changedAt'], `${p}.changedAt`),
    figures: num(o['figures'], `${p}.figures`),
    known: num(o['known'], `${p}.known`),
    wrong: num(o['wrong'], `${p}.wrong`),
    gone: num(o['gone'], `${p}.gone`),
    ofItsDay: orNull(o['ofItsDay'], `${p}.ofItsDay`, (x, q) => {
      const d = obj(x, q);
      return { at: str(d['at'], `${q}.at`), by: parseCalled(d['by'], `${q}.by`) };
    }),
    sources: list(o['sources'], `${p}.sources`, source),
  };
};
export const parseFinishedList = (v: unknown): FinishedListView => {
  const o = obj(v, 'finished');
  return {
    documents: list(o['documents'], 'documents', parseFinished),
    room: num(o['room'], 'room'),
    kinds: list(o['kinds'], 'kinds', str),
  };
};
const parsePlace = (v: unknown, p: string): PlaceView => {
  const o = obj(v, p);
  if (o['kind'] === 'text') return { kind: 'text', says: str(o['says'], `${p}.says`) };
  return {
    kind: 'table',
    of: oneOf(o['of'], `${p}.of`, ['cell', 'sum', 'average', 'highest', 'lowest', 'count', 'kinds', 'share', 'share_of_rows'], 'cell'),
    column: str(o['column'], `${p}.column`),
    sheet: orNull(o['sheet'], `${p}.sheet`, str),
    where: list(o['where'], `${p}.where`, (x, q) => {
      const w = obj(x, q);
      return {
        column: str(w['column'], `${q}.column`),
        is: str(w['is'], `${q}.is`),
        by: oneOf(w['by'], `${q}.by`, ['words', 'month', 'year'], 'words'),
      };
    }),
  };
};
export const parseFinishedWhole = (v: unknown): FinishedWholeView => {
  const o = obj(v, 'document');
  return {
    ...parseFinished(v),
    canChange: bool(o['canChange'], 'canChange'),
    versions: list(o['versions'], 'versions', (x, q) => {
      const w = obj(x, q);
      return {
        n: num(w['n'], `${q}.n`),
        at: str(w['at'], `${q}.at`),
        by: parseCalled(w['by'], `${q}.by`),
        how: oneOf(w['how'], `${q}.how`, ['kept', 'put_right', 'replaced'], 'kept'),
        changed: orNull(w['changed'], `${q}.changed`, num),
      };
    }),
    pieces: list(o['pieces'], 'pieces', (x, q) => {
      const w = obj(x, q);
      return {
        id: num(w['id'], `${q}.id`),
        text: str(w['text'], `${q}.text`),
        where: orNull(w['where'], `${q}.where`, str),
        cells: orNull(w['cells'], `${q}.cells`, (y, r) =>
          list(y, r, (z, s) => {
            const [a, b] = list(z, s, num);
            return [a ?? 0, b ?? 0] as const;
          }),
        ),
      };
    }),
    more: num(o['more'], 'more'),
    places: list(o['places'], 'places', (x, q) => {
      const w = obj(x, q);
      return {
        piece: num(w['piece'], `${q}.piece`),
        from: num(w['from'], `${q}.from`),
        to: num(w['to'], `${q}.to`),
        raw: str(w['raw'], `${q}.raw`),
        state: oneOf(w['state'], `${q}.state`, ['right', 'wrong', 'left', 'gone'], 'right'),
        n: orNull(w['n'], `${q}.n`, num),
        now: orNull(w['now'], `${q}.now`, str),
        or: list(w['or'], `${q}.or`, str),
        place: parsePlace(w['place'], `${q}.place`),
        source: source(w['source'], `${q}.source`),
        was: source(w['was'], `${q}.was`),
      };
    }),
  };
};
export const parseFinishedFile = (v: unknown): { readonly name: string; readonly base64: string } => {
  const o = obj(v, 'file');
  return { name: str(o['name'], 'name'), base64: str(o['base64'], 'base64') };
};

// ---- moving over
export type DoneIn = 'claude' | 'chatgpt' | 'other' | 'hand';
export type HowOften = 'day' | 'week' | 'two_weeks' | 'month' | 'quarter' | 'year' | 'now_and_then';
export const HOW_OFTEN: readonly HowOften[] = ['day', 'week', 'two_weeks', 'month', 'quarter', 'year', 'now_and_then'];
export interface MovingPieceView {
  readonly pieceId: string;
  readonly words: string;
  readonly where: DoneIn;
  readonly app: string | null;
  readonly person: CalledView;
  readonly mine: boolean;
  readonly every: HowOften | null;
  readonly minutes: number | null;
  readonly minutesAMonth: number | null;
  readonly state: 'there' | 'set_up' | 'compared' | 'here' | 'let_go' | 'stays';
  readonly workflow: {
    readonly workflowId: string;
    readonly name: string;
    readonly since: string | null;
    readonly guessed: boolean;
  } | null;
  readonly right: { readonly inARow: number; readonly need: number } | null;
  readonly stays: { readonly why: string | null } | null;
  readonly asked: { readonly last: string; readonly seen: string } | null;
}
export interface MovingPlanView {
  readonly planId: string;
  readonly where: Exclude<DoneIn, 'hand'>;
  readonly name: string;
  readonly seats: number | null;
  readonly price: { readonly amount: number; readonly currency: string } | null;
  readonly every: 'month' | 'year';
  readonly notice: number;
  readonly renews: string;
  readonly decideBy: string;
  readonly days: number;
  readonly still: number;
  readonly stays: number;
  readonly moved: number;
  readonly left: { readonly links: number; readonly documents: number; readonly lines: number; readonly howTos: number };
  readonly counted: number;
  readonly soon: boolean;
}
export interface MovingView {
  readonly pieces: readonly MovingPieceView[];
  readonly next: string | null;
  readonly plans: readonly MovingPlanView[];
  readonly mayPlan: boolean;
}
const IN = ['claude', 'chatgpt', 'other', 'hand'] as const;
export const parseMoving = (v: unknown): MovingView => {
  const o = obj(v, 'moving');
  return {
    pieces: list(o['pieces'], 'pieces', (x, p) => {
      const w = obj(x, p);
      return {
        pieceId: str(w['pieceId'], `${p}.pieceId`),
        words: str(w['words'], `${p}.words`),
        where: oneOf(w['where'], `${p}.where`, IN, 'other'),
        app: orNull(w['app'], `${p}.app`, str),
        person: parseCalled(w['person'], `${p}.person`),
        mine: bool(w['mine'], `${p}.mine`),
        every: orNull(w['every'], `${p}.every`, (y, q) => oneOf(y, q, HOW_OFTEN, 'now_and_then')),
        minutes: orNull(w['minutes'], `${p}.minutes`, num),
        minutesAMonth: orNull(w['minutesAMonth'], `${p}.minutesAMonth`, num),
        state: oneOf(w['state'], `${p}.state`, ['there', 'set_up', 'compared', 'here', 'let_go', 'stays'], 'there'),
        workflow: orNull(w['workflow'], `${p}.workflow`, (y, q) => {
          const f = obj(y, q);
          return {
            workflowId: str(f['workflowId'], `${q}.workflowId`),
            name: str(f['name'], `${q}.name`),
            since: orNull(f['since'], `${q}.since`, str),
            guessed: bool(f['guessed'], `${q}.guessed`),
          };
        }),
        right: orNull(w['right'], `${p}.right`, (y, q) => {
          const f = obj(y, q);
          return { inARow: num(f['inARow'], `${q}.inARow`), need: num(f['need'], `${q}.need`) };
        }),
        stays: orNull(w['stays'], `${p}.stays`, (y, q) => ({ why: orNull(obj(y, q)['why'], `${q}.why`, str) })),
        asked: orNull(w['asked'], `${p}.asked`, (y, q) => {
          const f = obj(y, q);
          return { last: str(f['last'], `${q}.last`), seen: str(f['seen'], `${q}.seen`) };
        }),
      };
    }),
    next: orNull(o['next'], 'next', str),
    plans: list(o['plans'], 'plans', (x, p) => {
      const w = obj(x, p);
      const left = obj(w['left'], `${p}.left`);
      return {
        planId: str(w['planId'], `${p}.planId`),
        where: oneOf(w['where'], `${p}.where`, ['claude', 'chatgpt', 'other'], 'other'),
        name: str(w['name'], `${p}.name`),
        seats: orNull(w['seats'], `${p}.seats`, num),
        price: orNull(w['price'], `${p}.price`, (y, q) => {
          const f = obj(y, q);
          return { amount: num(f['amount'], `${q}.amount`), currency: str(f['currency'], `${q}.currency`) };
        }),
        every: oneOf(w['every'], `${p}.every`, ['month', 'year'], 'month'),
        notice: num(w['notice'], `${p}.notice`),
        renews: str(w['renews'], `${p}.renews`),
        decideBy: str(w['decideBy'], `${p}.decideBy`),
        days: num(w['days'], `${p}.days`),
        still: num(w['still'], `${p}.still`),
        stays: num(w['stays'], `${p}.stays`),
        moved: num(w['moved'], `${p}.moved`),
        left: {
          links: num(left['links'], `${p}.left.links`),
          documents: num(left['documents'], `${p}.left.documents`),
          lines: num(left['lines'], `${p}.left.lines`),
          howTos: num(left['howTos'], `${p}.left.howTos`),
        },
        counted: num(w['counted'], `${p}.counted`),
        soon: bool(w['soon'], `${p}.soon`),
      };
    }),
    mayPlan: bool(o['mayPlan'], 'mayPlan'),
  };
};

// ---- XO by email
export interface ByMailView {
  readonly cannotBe: string | null;
  readonly state: 'none' | 'first_message' | 'on' | 'off';
  readonly address: string | null;
  readonly start: boolean;
  readonly code: string | null;
  readonly refused: { readonly why: string; readonly at: string } | null;
  readonly connectionId: string | null;
  readonly gone: boolean;
  readonly every: number;
  readonly myAddress: string | null;
  readonly mine: readonly {
    readonly key: string;
    readonly at: string;
    readonly kind: string | null;
    readonly state: 'taken' | 'answered' | 'held' | 'not_sent';
    readonly why: string | null;
  }[];
  readonly thisMonth: number;
  readonly people: number;
  readonly mailboxes: readonly { readonly connectionId: string; readonly address: string; readonly protocol: string }[];
  readonly accounts: readonly { readonly credentialId: string; readonly label: string; readonly provider: string }[];
  readonly manages: boolean;
}
export const parseByMail = (v: unknown): ByMailView => {
  const o = obj(v, 'byMail');
  return {
    cannotBe: orNull(o['cannotBe'], 'cannotBe', str),
    state: oneOf(o['state'], 'state', ['none', 'first_message', 'on', 'off'], 'none'),
    address: orNull(o['address'], 'address', str),
    start: bool(o['start'], 'start'),
    code: orNull(o['code'], 'code', str),
    refused: orNull(o['refused'], 'refused', (x, p) => {
      const r = obj(x, p);
      return { why: str(r['why'], `${p}.why`), at: str(r['at'], `${p}.at`) };
    }),
    connectionId: orNull(o['connectionId'], 'connectionId', str),
    gone: bool(o['gone'], 'gone'),
    every: num(o['every'], 'every'),
    myAddress: orNull(o['myAddress'], 'myAddress', str),
    mine: list(o['mine'], 'mine', (x, p) => {
      const m = obj(x, p);
      return {
        key: str(m['key'], `${p}.key`),
        at: str(m['at'], `${p}.at`),
        kind: orNull(m['kind'], `${p}.kind`, str),
        state: oneOf(m['state'], `${p}.state`, ['taken', 'answered', 'held', 'not_sent'], 'taken'),
        why: orNull(m['why'], `${p}.why`, str),
      };
    }),
    thisMonth: num(o['thisMonth'], 'thisMonth'),
    people: num(o['people'], 'people'),
    mailboxes: list(o['mailboxes'], 'mailboxes', (x, p) => {
      const m = obj(x, p);
      return {
        connectionId: str(m['connectionId'], `${p}.connectionId`),
        address: str(m['address'], `${p}.address`),
        protocol: str(m['protocol'], `${p}.protocol`),
      };
    }),
    accounts: list(o['accounts'], 'accounts', (x, p) => {
      const m = obj(x, p);
      return {
        credentialId: str(m['credentialId'], `${p}.credentialId`),
        label: str(m['label'], `${p}.label`),
        provider: str(m['provider'], `${p}.provider`),
      };
    }),
    manages: bool(o['manages'], 'manages'),
  };
};
