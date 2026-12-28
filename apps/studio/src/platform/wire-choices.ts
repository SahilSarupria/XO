/** ADR 0156 to 0159 — options to choose between, as Studio reads them: every number was worked out by XO, and nothing is worked out here. */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';
import { parseMessage, type MessageWire } from './wire-gather';
import type { SpotWire } from './wire-papers';

export type LevelWire = 0 | 1 | 2 | 3;
export type ChangeWire = Readonly<Record<string, unknown>>;
export type ChoiceOpenWire = 'turns' | 'gaps' | 'cost' | 'duel' | 'people' | 'letter' | 'decide' | 'why';
export interface CellWire {
  readonly words: string;
  readonly said: string;
  readonly v?: number | string | boolean;
  readonly like?: 0 | 1 | 2;
  readonly by?: string;
  readonly at?: SpotWire;
}
export interface PricePartWire {
  readonly id: string;
  readonly label: string;
  readonly words: string;
  readonly per: string;
  readonly sum?: string;
  readonly tax: 'in' | 'out' | 'open';
  readonly rate?: number;
  readonly off: boolean;
  readonly said?: string;
  readonly at?: SpotWire;
}
export interface OptionWire {
  readonly id: string;
  readonly name: string;
  readonly has: number;
  readonly low: number;
  readonly high: number;
  readonly blocks: readonly { readonly aspect: string; readonly has: number; readonly most: number; readonly open: boolean }[];
  readonly cost?: { readonly words: string; readonly low: number; readonly high: number };
  readonly parts: readonly PricePartWire[];
  readonly cells: Readonly<Record<string, CellWire>>;
  readonly from?: { readonly sourceId: string; readonly name: string };
  readonly mail?: string;
  readonly out?: string;
  readonly aside: boolean;
  readonly beaten?: string;
}
export interface AspectWire {
  readonly id: string;
  readonly name: string;
  readonly kind: 'number' | 'money' | 'date' | 'yes' | 'words';
  readonly unit?: string;
  readonly better: 'less' | 'more' | 'open';
  readonly counts: LevelWire;
  readonly must?: { readonly words: string };
  readonly same: boolean;
}
export interface ChoiceAskWire {
  readonly kind: 'options' | 'values' | 'rate' | 'like' | 'need' | 'fx' | 'better';
  readonly need?: string;
  readonly thing?: string;
  readonly every?: string;
  readonly currency?: string;
  readonly aspect?: string;
}
export interface SideWire {
  readonly aspect: string;
  readonly words: string;
}
export interface ViewWire {
  readonly who: string;
  readonly at: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly pick?: string;
  readonly why?: string;
  readonly first?: string;
}
export interface ChoiceWire {
  readonly choiceId: string;
  readonly name: string;
  readonly how: string;
  readonly today: string;
  readonly currency?: string;
  readonly people: boolean;
  readonly need: Readonly<Record<string, unknown>>;
  readonly thing?: string;
  readonly guess: readonly string[];
  readonly for: string;
  readonly taxed: boolean;
  readonly withTax: boolean;
  readonly rate?: number;
  readonly aspects: readonly AspectWire[];
  readonly options: readonly OptionWire[];
  readonly first?: string;
  readonly says: string;
  readonly level: readonly string[];
  readonly room?: string;
  readonly turns: readonly { readonly words: string; readonly kind: string; readonly option?: string; readonly change?: ChangeWire }[];
  readonly gaps: readonly { readonly option: string; readonly aspect: string; readonly words: string; readonly matters: boolean }[];
  readonly duel?: {
    readonly first: string;
    readonly other: string;
    readonly gains: readonly SideWire[];
    readonly gives: readonly SideWire[];
    readonly no: number;
  };
  readonly asks: readonly ChoiceAskWire[];
  readonly answered: number;
  readonly other: boolean;
  readonly decided?: {
    readonly at: string;
    readonly option: string;
    readonly name: string;
    readonly why?: string;
    readonly first?: string;
    readonly cost?: string;
  };
  readonly look?: string;
  readonly due: boolean;
  readonly went?: { readonly how: string; readonly note?: string };
  readonly handed?: string;
  readonly undo: boolean;
  readonly views: readonly ViewWire[];
  readonly waits: readonly string[];
  readonly links: readonly { readonly name: string; readonly url: string }[];
  readonly sent?: {
    readonly jobId?: string;
    readonly people: number;
    readonly waits: readonly { readonly workflowId: string; readonly runId: string; readonly count: number }[];
    readonly held?: string;
  };
}
export interface ChoiceLineWire {
  readonly choiceId: string;
  readonly name: string;
  readonly today: string;
  readonly options: number;
  readonly says: string;
  readonly decided?: { readonly name: string; readonly at: string };
  readonly look?: string;
  readonly due: boolean;
  readonly handed?: string;
  readonly views: number;
  readonly asked: number;
}
export interface ChoiceChangedWire {
  readonly choice: ChoiceWire;
  readonly said: string;
  readonly option?: string;
  readonly aspect?: string;
  readonly open?: ChoiceOpenWire;
  readonly quiet: boolean;
}
export interface ChoiceLetterWire {
  readonly message: MessageWire;
  readonly like?: { readonly name: string; readonly headers: readonly string[]; readonly row: readonly string[] };
  readonly here: readonly { readonly name: string; readonly mail: boolean }[];
  readonly noAddress: boolean;
  readonly page: { readonly who: string; readonly html: string };
}

type Raw = Record<string, unknown>;
const text = <K extends string>(o: Raw, k: K): { readonly [P in K]?: string } => {
  const v = optStr(o[k], k);
  return (v === undefined ? {} : { [k]: v }) as { readonly [P in K]?: string };
};
const one = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const spot = (v: unknown): SpotWire => {
  const o = obj(v, 'at');
  return {
    page: num(o['page'], 'at.page'),
    x0: num(o['x0'], 'x0'),
    y0: num(o['y0'], 'y0'),
    x1: num(o['x1'], 'x1'),
    y1: num(o['y1'], 'y1'),
  };
};
const at = (o: Raw): { readonly at?: SpotWire } => (o['at'] === undefined ? {} : { at: spot(o['at']) });
const OPEN = ['turns', 'gaps', 'cost', 'duel', 'people', 'letter', 'decide', 'why'] as const;
export const choiceOpenOf = (v: unknown): ChoiceOpenWire | undefined => OPEN.find((x) => x === v);
const level = (v: unknown): LevelWire => (v === 1 || v === 2 || v === 3 ? v : 0);

function cell(v: unknown): CellWire {
  const o = obj(v, 'cell');
  const x = o['v'];
  const like = o['like'];
  return {
    words: str(o['words'], 'cell.words'),
    said: str(o['said'], 'cell.said'),
    ...(typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean' ? { v: x } : {}),
    ...(like === 0 || like === 1 || like === 2 ? { like } : {}),
    ...text(o, 'by'),
    ...at(o),
  };
}
function option(v: unknown): OptionWire {
  const o = obj(v, 'option');
  const cost = o['cost'] === undefined ? undefined : obj(o['cost'], 'option.cost');
  const from = o['from'] === undefined ? undefined : obj(o['from'], 'option.from');
  return {
    id: str(o['id'], 'option.id'),
    name: str(o['name'], 'option.name'),
    has: num(o['has'], 'option.has'),
    low: num(o['low'], 'option.low'),
    high: num(o['high'], 'option.high'),
    blocks: arr(o['blocks'], 'option.blocks').map((x) => {
      const b = obj(x, 'block');
      return {
        aspect: str(b['aspect'], 'block.aspect'),
        has: num(b['has'], 'block.has'),
        most: num(b['most'], 'block.most'),
        open: b['open'] === true,
      };
    }),
    ...(cost !== undefined
      ? { cost: { words: str(cost['words'], 'cost.words'), low: num(cost['low'], 'cost.low'), high: num(cost['high'], 'cost.high') } }
      : {}),
    parts: arr(o['parts'], 'option.parts').map((x) => {
      const p = obj(x, 'part');
      return {
        id: str(p['id'], 'part.id'),
        label: str(p['label'], 'part.label'),
        words: str(p['words'], 'part.words'),
        per: str(p['per'], 'part.per'),
        ...text(p, 'sum'),
        tax: one(p['tax'], ['in', 'out', 'open'] as const, 'open'),
        ...(p['rate'] !== undefined ? { rate: num(p['rate'], 'part.rate') } : {}),
        off: p['off'] === true,
        ...text(p, 'said'),
        ...at(p),
      };
    }),
    cells: Object.fromEntries(Object.entries(obj(o['cells'], 'option.cells')).map(([k, x]) => [k, cell(x)])),
    ...(from !== undefined ? { from: { sourceId: str(from['sourceId'], 'from.sourceId'), name: str(from['name'], 'from.name') } } : {}),
    ...text(o, 'mail'),
    ...text(o, 'out'),
    aside: o['aside'] === true,
    ...text(o, 'beaten'),
  };
}
const sides = (v: unknown): readonly SideWire[] =>
  arr(v, 'sides').map((x) => {
    const s = obj(x, 'side');
    return { aspect: str(s['aspect'], 'side.aspect'), words: str(s['words'], 'side.words') };
  });
export function parseChoice(v: unknown): ChoiceWire {
  const o = obj(v, 'choice');
  const need = obj(o['need'], 'choice.need');
  const duel = o['duel'] === undefined ? undefined : obj(o['duel'], 'choice.duel');
  const decided = o['decided'] === undefined ? undefined : obj(o['decided'], 'choice.decided');
  const went = o['went'] === undefined ? undefined : obj(o['went'], 'choice.went');
  const sent = o['sent'] === undefined ? undefined : obj(o['sent'], 'choice.sent');
  return {
    choiceId: str(o['choiceId'], 'choice.choiceId'),
    name: str(o['name'], 'choice.name'),
    how: str(o['how'], 'choice.how'),
    today: str(o['today'], 'choice.today'),
    ...text(o, 'currency'),
    people: o['people'] === true,
    need,
    ...text(o, 'thing'),
    guess: need['guess'] === undefined ? [] : strArr(need['guess'], 'need.guess'),
    for: str(o['for'], 'choice.for'),
    taxed: bool(o['taxed'], 'choice.taxed'),
    withTax: need['tax'] !== 'without',
    ...(o['rate'] !== undefined ? { rate: num(o['rate'], 'choice.rate') } : {}),
    aspects: arr(o['aspects'], 'choice.aspects').map((x) => {
      const a = obj(x, 'aspect');
      const must = a['must'] === undefined ? undefined : obj(a['must'], 'aspect.must');
      return {
        id: str(a['id'], 'aspect.id'),
        name: str(a['name'], 'aspect.name'),
        kind: one(a['kind'], ['number', 'money', 'date', 'yes', 'words'] as const, 'words'),
        ...text(a, 'unit'),
        better: one(a['better'], ['less', 'more', 'open'] as const, 'open'),
        counts: level(a['counts']),
        ...(must !== undefined ? { must: { words: str(must['words'], 'must.words') } } : {}),
        same: a['same'] === true,
      };
    }),
    options: arr(o['options'], 'choice.options').map(option),
    ...text(o, 'first'),
    says: str(o['says'], 'choice.says'),
    level: strArr(o['level'], 'choice.level'),
    ...text(o, 'room'),
    turns: arr(o['turns'], 'choice.turns').map((x) => {
      const t = obj(x, 'turn');
      return {
        words: str(t['words'], 'turn.words'),
        kind: str(t['kind'], 'turn.kind'),
        ...text(t, 'option'),
        ...(t['change'] !== undefined ? { change: obj(t['change'], 'turn.change') as ChangeWire } : {}),
      };
    }),
    gaps: arr(o['gaps'], 'choice.gaps').map((x) => {
      const g = obj(x, 'gap');
      return {
        option: str(g['option'], 'gap.option'),
        aspect: str(g['aspect'], 'gap.aspect'),
        words: str(g['words'], 'gap.words'),
        matters: g['matters'] === true,
      };
    }),
    ...(duel !== undefined
      ? {
          duel: {
            first: str(duel['first'], 'duel.first'),
            other: str(duel['other'], 'duel.other'),
            gains: sides(duel['gains']),
            gives: sides(duel['gives']),
            no: num(duel['no'], 'duel.no'),
          },
        }
      : {}),
    asks: arr(o['asks'], 'choice.asks').map((x) => {
      const a = obj(x, 'ask');
      return {
        kind: one(a['kind'], ['options', 'values', 'rate', 'like', 'need', 'fx', 'better'] as const, 'like'),
        ...text(a, 'need'),
        ...text(a, 'thing'),
        ...text(a, 'every'),
        ...text(a, 'currency'),
        ...text(a, 'aspect'),
      };
    }),
    answered: num(o['answered'], 'choice.answered'),
    other: o['other'] === true,
    ...(decided !== undefined
      ? {
          decided: {
            at: str(decided['at'], 'decided.at'),
            option: str(decided['option'], 'decided.option'),
            name: str(decided['name'], 'decided.name'),
            ...text(decided, 'why'),
            ...text(decided, 'first'),
            ...text(decided, 'cost'),
          },
        }
      : {}),
    ...text(o, 'look'),
    due: o['due'] === true,
    ...(went !== undefined ? { went: { how: str(went['how'], 'went.how'), ...text(went, 'note') } } : {}),
    ...text(o, 'handed'),
    undo: o['undo'] === true,
    views: arr(o['views'], 'choice.views').map((x) => {
      const w = obj(x, 'view');
      return {
        who: str(w['who'], 'view.who'),
        at: str(w['at'], 'view.at'),
        counts: Object.fromEntries(Object.entries(obj(w['counts'], 'view.counts')).map(([k, n]) => [k, num(n, 'counts')])),
        ...text(w, 'pick'),
        ...text(w, 'why'),
        ...text(w, 'first'),
      };
    }),
    waits: strArr(o['waits'], 'choice.waits'),
    links:
      o['links'] === undefined
        ? []
        : arr(o['links'], 'choice.links').map((x) => {
            const l = obj(x, 'link');
            return { name: str(l['name'], 'link.name'), url: str(l['url'], 'link.url') };
          }),
    ...(sent !== undefined
      ? {
          sent: {
            ...text(sent, 'jobId'),
            people: num(sent['people'], 'sent.people'),
            waits: arr(sent['waits'], 'sent.waits').map((x) => {
              const w = obj(x, 'wait');
              return {
                workflowId: str(w['workflowId'], 'wait.workflowId'),
                runId: str(w['runId'], 'wait.runId'),
                count: num(w['count'], 'wait.count'),
              };
            }),
            ...text(sent, 'held'),
          },
        }
      : {}),
  };
}
export const parseChoices = (v: unknown): readonly ChoiceLineWire[] =>
  arr(obj(v, 'body')['choices'], 'choices').map((x) => {
    const o = obj(x, 'line');
    const d = o['decided'] === undefined ? undefined : obj(o['decided'], 'line.decided');
    return {
      choiceId: str(o['choiceId'], 'line.choiceId'),
      name: str(o['name'], 'line.name'),
      today: str(o['today'], 'line.today'),
      options: num(o['options'], 'line.options'),
      says: str(o['says'], 'line.says'),
      ...(d !== undefined ? { decided: { name: str(d['name'], 'decided.name'), at: str(d['at'], 'decided.at') } } : {}),
      ...text(o, 'look'),
      due: o['due'] === true,
      ...text(o, 'handed'),
      views: num(o['views'], 'line.views'),
      asked: num(o['asked'], 'line.asked'),
    };
  });
export function parseChoiceChanged(v: unknown): ChoiceChangedWire {
  const o = obj(v, 'body');
  const open = choiceOpenOf(o['open']);
  return {
    choice: parseChoice(o['choice']),
    said: str(o['said'], 'said'),
    ...text(o, 'option'),
    ...text(o, 'aspect'),
    ...(open !== undefined ? { open } : {}),
    quiet: o['quiet'] === true,
  };
}
export function parseChoiceLetter(v: unknown): ChoiceLetterWire {
  const b = obj(v, 'body');
  const o = obj(b['letter'], 'letter');
  const like = o['like'] === undefined ? undefined : obj(o['like'], 'letter.like');
  const page = obj(b['page'], 'page');
  return {
    message: parseMessage(o['message'], 'letter.message'),
    ...(like !== undefined
      ? {
          like: {
            name: str(like['name'], 'like.name'),
            headers: strArr(like['headers'], 'like.headers'),
            row: strArr(like['row'], 'like.row'),
          },
        }
      : {}),
    here: arr(b['here'], 'here').map((x) => {
      const h = obj(x, 'here');
      return { name: str(h['name'], 'here.name'), mail: h['mail'] === true };
    }),
    noAddress: o['noAddress'] === true,
    page: { who: str(page['who'], 'page.who'), html: str(page['html'], 'page.html') },
  };
}
