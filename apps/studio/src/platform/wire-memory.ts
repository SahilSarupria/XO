/** ADR 0121 to 0123 — what the team knows, and XO from the assistant a person already uses. */
import { arr, bool, num, obj, str } from './wire';
import { parseCalled, type CalledView } from './wire-lasting';

const list = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T[] => arr(v, p).map((x, i) => f(x, `${p}[${i}]`));
const orNull = <T>(v: unknown, p: string, f: (x: unknown, p: string) => T): T | null => (v === null || v === undefined ? null : f(v, p));
const oneOf = <T extends string>(v: unknown, p: string, all: readonly T[], other: T): T => {
  const s = str(v, p);
  return (all as readonly string[]).includes(s) ? (s as T) : other;
};

export type MemoryFrom = 'claude' | 'chatgpt' | 'file' | 'assistant' | 'person';
const FROM: readonly MemoryFrom[] = ['claude', 'chatgpt', 'file', 'assistant', 'person'];
export interface MemoryLineView {
  readonly factId: string;
  readonly text: string;
  readonly topic: string | null;
  readonly from: MemoryFrom;
  readonly label: string | null;
  readonly by: CalledView;
  readonly at: string;
  readonly holds: string | null;
}
export interface SuggestedLineView extends MemoryLineView {
  /** The line here that says otherwise. */
  readonly differs: { readonly factId: string; readonly text: string } | null;
}
export interface HowToView {
  readonly howToId: string;
  readonly title: string;
  readonly when: string;
  readonly from: MemoryFrom;
  readonly by: CalledView;
  readonly at: string;
  readonly before: number;
}
export interface TeamMemoryView {
  readonly lines: readonly MemoryLineView[];
  readonly waiting: readonly SuggestedLineView[];
  readonly howTos: readonly HowToView[];
}
const parseLine = (v: unknown, p: string): MemoryLineView => {
  const o = obj(v, p);
  return {
    factId: str(o['factId'], `${p}.factId`),
    text: str(o['text'], `${p}.text`),
    topic: orNull(o['topic'], `${p}.topic`, str),
    from: oneOf(o['from'], `${p}.from`, FROM, 'person'),
    label: orNull(o['label'], `${p}.label`, str),
    by: parseCalled(o['by'], `${p}.by`),
    at: str(o['at'], `${p}.at`),
    holds: orNull(o['holds'], `${p}.holds`, str),
  };
};
const parseHowTo = (v: unknown, p: string): HowToView => {
  const o = obj(v, p);
  return {
    howToId: str(o['howToId'], `${p}.howToId`),
    title: str(o['title'], `${p}.title`),
    when: str(o['when'], `${p}.when`),
    from: oneOf(o['from'], `${p}.from`, FROM, 'person'),
    by: parseCalled(o['by'], `${p}.by`),
    at: str(o['at'], `${p}.at`),
    before: num(o['before'], `${p}.before`),
  };
};
export function parseTeamMemory(v: unknown): TeamMemoryView {
  const o = obj(v, 'body');
  return {
    lines: list(o['lines'], 'lines', parseLine),
    waiting: list(o['waiting'], 'waiting', (x, p) => ({
      ...parseLine(x, p),
      differs: orNull(obj(x, p)['differs'], `${p}.differs`, (y, q) => ({
        factId: str(obj(y, q)['factId'], `${q}.factId`),
        text: str(obj(y, q)['text'], `${q}.text`),
      })),
    })),
    howTos: list(o['howTos'], 'howTos', parseHowTo),
  };
}
export type BecameState = 'added' | 'here' | 'differs' | 'secret';
export interface BroughtView {
  readonly memory: TeamMemoryView;
  readonly became: readonly {
    readonly text: string;
    readonly state: BecameState;
    readonly from: { readonly factId: string; readonly text: string } | null;
  }[];
  readonly kept: readonly { readonly title: string; readonly state: 'added' | 'changed' | 'here' | 'secret' }[];
}
export function parseBrought(v: unknown): BroughtView {
  const o = obj(v, 'body');
  return {
    memory: parseTeamMemory(v),
    became: list(o['became'], 'became', (x, p) => {
      const b = obj(x, p);
      return {
        text: str(b['text'], `${p}.text`),
        state: oneOf(b['state'], `${p}.state`, ['added', 'here', 'differs', 'secret'], 'added'),
        from: orNull(b['from'], `${p}.from`, (y, q) => ({
          factId: str(obj(y, q)['factId'], `${q}.factId`),
          text: str(obj(y, q)['text'], `${q}.text`),
        })),
      };
    }),
    kept: list(o['kept'], 'kept', (x, p) => ({
      title: str(obj(x, p)['title'], `${p}.title`),
      state: oneOf(obj(x, p)['state'], `${p}.state`, ['added', 'changed', 'here', 'secret'], 'added'),
    })),
  };
}
export interface HowToWholeView extends HowToView {
  readonly body: string;
  readonly versions: readonly { readonly body: string; readonly at: string; readonly by: CalledView }[];
}
export const parseHowToWhole = (v: unknown): HowToWholeView => {
  const o = obj(v, 'body');
  return {
    ...parseHowTo(v, 'body'),
    body: str(o['body'], 'body'),
    versions: list(o['versions'], 'versions', (x, p) => ({
      body: str(obj(x, p)['body'], `${p}.body`),
      at: str(obj(x, p)['at'], `${p}.at`),
      by: parseCalled(obj(x, p)['by'], `${p}.by`),
    })),
  };
};
export const parseMemoryFile = (v: unknown): { readonly filename: string; readonly text: string } => {
  const o = obj(v, 'body');
  return { filename: str(o['filename'], 'filename'), text: str(o['text'], 'text') };
};

export interface AssistantCanView {
  readonly name: string;
  readonly title: string;
}
export interface InsideView {
  readonly on: boolean;
  readonly start: boolean;
  readonly hosts: readonly string[];
  readonly cannotBe: 'stays_here' | 'no_address' | null;
  readonly address: string | null;
  readonly manages: boolean;
  readonly can: readonly AssistantCanView[];
  readonly links: readonly {
    readonly linkId: string;
    readonly person: CalledView;
    readonly app: string;
    readonly host: string;
    readonly madeAt: string;
    readonly lastUsedAt: string | null;
    readonly thisMonth: number;
  }[];
  readonly assistants: readonly { readonly name: string; readonly people: number }[];
  readonly stays: { readonly lines: number; readonly howTos: number; readonly workflows: number };
  readonly idleDays: number;
}
const parseCan = (v: unknown, p: string): AssistantCanView => ({
  name: str(obj(v, p)['name'], `${p}.name`),
  title: str(obj(v, p)['title'], `${p}.title`),
});
export function parseInside(v: unknown): InsideView {
  const o = obj(v, 'body');
  const stays = obj(o['stays'], 'stays');
  return {
    on: bool(o['on'], 'on'),
    start: bool(o['start'], 'start'),
    hosts: list(o['hosts'], 'hosts', str),
    cannotBe: orNull(o['cannotBe'], 'cannotBe', (x, p) => oneOf(x, p, ['stays_here', 'no_address'] as const, 'no_address')),
    address: orNull(o['address'], 'address', str),
    manages: bool(o['manages'], 'manages'),
    can: list(o['can'], 'can', parseCan),
    links: list(o['links'], 'links', (x, p) => {
      const l = obj(x, p);
      return {
        linkId: str(l['linkId'], `${p}.linkId`),
        person: parseCalled(l['person'], `${p}.person`),
        app: str(l['app'], `${p}.app`),
        host: str(l['host'], `${p}.host`),
        madeAt: str(l['madeAt'], `${p}.madeAt`),
        lastUsedAt: orNull(l['lastUsedAt'], `${p}.lastUsedAt`, str),
        thisMonth: num(l['thisMonth'], `${p}.thisMonth`),
      };
    }),
    assistants: list(o['assistants'], 'assistants', (x, p) => ({
      name: str(obj(x, p)['name'], `${p}.name`),
      people: num(obj(x, p)['people'], `${p}.people`),
    })),
    stays: {
      lines: num(stays['lines'], 'stays.lines'),
      howTos: num(stays['howTos'], 'stays.howTos'),
      workflows: num(stays['workflows'], 'stays.workflows'),
    },
    idleDays: num(o['idleDays'], 'idleDays'),
  };
}
/** What an assistant asked for when it sent the person here. */
export interface AskedToLetInView {
  /** What it calls itself, which proves nothing. */
  readonly app: string;
  readonly host: string;
  /** The assistant's name, when it returns to an address XO knows as its maker's. */
  readonly known: string | null;
  readonly own: boolean;
  /** Where the browser goes when the person says no. */
  readonly no: string;
  readonly workspaces: readonly {
    readonly workspaceId: string;
    readonly name: string;
    readonly on: boolean;
    readonly letsIn: boolean;
    readonly manages: boolean;
    readonly can: readonly AssistantCanView[];
  }[];
}
export function parseAskedToLetIn(v: unknown): AskedToLetInView {
  const o = obj(v, 'body');
  return {
    app: str(o['app'], 'app'),
    host: str(o['host'], 'host'),
    known: orNull(o['known'], 'known', str),
    own: bool(o['own'], 'own'),
    no: str(o['no'], 'no'),
    workspaces: list(o['workspaces'], 'workspaces', (x, p) => {
      const w = obj(x, p);
      return {
        workspaceId: str(w['workspaceId'], `${p}.workspaceId`),
        name: str(w['name'], `${p}.name`),
        on: bool(w['on'], `${p}.on`),
        letsIn: bool(w['letsIn'], `${p}.letsIn`),
        manages: bool(w['manages'], `${p}.manages`),
        can: list(w['can'], `${p}.can`, parseCan),
      };
    }),
  };
}
export const parseGoTo = (v: unknown): { readonly to: string } => ({ to: str(obj(v, 'body')['to'], 'to') });
