/** ADR 0139, 0140 — work on a file as Studio reads it: its steps as switches, the file from above, what is asked, and the rows. */
import { arr, num, obj, str, strArr } from './wire';

export interface CellWire {
  readonly now: string;
  readonly was?: string;
  /** Which step did it, by its place among all. */
  readonly by?: number;
}
export interface RowWire {
  readonly at?: number;
  readonly cells: readonly CellWire[];
}
export interface TableWire {
  readonly head: readonly string[];
  readonly rows: readonly RowWire[];
  readonly total: number;
}
export interface StepWire {
  readonly key: string;
  readonly say: string;
  readonly tidy: boolean;
  readonly on: boolean;
  readonly cells: number;
  readonly out: number;
  readonly in: number;
  readonly open: number;
  readonly why?: string;
  readonly missing?: readonly string[];
  readonly samples: readonly { readonly at: number; readonly column: string; readonly was: string; readonly now: string }[];
  /** Its place among all steps, as cells name it. */
  readonly n: number;
}
export type ListAsk =
  | {
      readonly id: string;
      readonly ask: 'order';
      readonly column: string;
      readonly n: number;
      readonly says: string;
      readonly say: readonly { readonly id: string; readonly day: string }[];
    }
  | {
      readonly id: string;
      readonly ask: 'alike';
      readonly column: string;
      readonly from: string;
      readonly to: string;
      readonly n: number;
      readonly of: number;
    }
  | {
      readonly id: string;
      readonly ask: 'differ';
      readonly n: number;
      readonly say: readonly string[];
      readonly in: readonly string[];
      readonly rows: readonly (readonly { readonly at: number; readonly says: string }[])[];
    }
  | { readonly id: string; readonly ask: 'same'; readonly n: number; readonly says: string };
export interface AboveWire {
  readonly columns: readonly { readonly name: string; readonly added: boolean }[];
  readonly each: number;
  readonly lines: readonly {
    readonly from: number;
    readonly to: number;
    readonly by: readonly number[];
    readonly out: number;
    readonly outBy?: number;
    readonly rows: number;
  }[];
}
export interface ListJobWire {
  readonly jobId: string;
  readonly title: string;
  readonly asked: string;
  readonly at: string;
  readonly is: 'work' | 'compare' | 'look';
  readonly files: readonly { readonly name: string; readonly rows: number; readonly columns: number }[];
  readonly unread: readonly string[];
  readonly byModel: boolean;
  readonly steps: readonly StepWire[];
  readonly questions: readonly ListAsk[];
  readonly notes: readonly {
    readonly is: string;
    readonly column: string;
    readonly n: number;
    readonly says: readonly string[];
    readonly at: readonly number[];
  }[];
  readonly count: { readonly came: number; readonly added: number; readonly gone: number; readonly joined: number; readonly are: number };
  readonly cells: number;
  readonly above?: AboveWire;
  readonly table: TableWire;
  readonly sheets?: { readonly column: string; readonly names: readonly string[]; readonly of: readonly number[] };
  readonly compared?: {
    readonly want: string;
    readonly a: string;
    readonly b: string;
    readonly gone: number;
    readonly new: number;
    readonly same: number;
    readonly changed: number;
    readonly by: readonly { readonly column: string; readonly n: number }[];
  };
  readonly used?: { readonly at: string; readonly how: string };
  readonly every?: { readonly recipeId: string; readonly name: string };
  readonly replaces: boolean;
  /** What can be done next, as a person would say it. */
  readonly next: readonly string[];
}
export interface ListRecipeWire {
  readonly recipeId: string;
  readonly name: string;
  readonly at: string;
  readonly here: boolean;
  readonly runs: readonly {
    readonly at: string;
    readonly file: string;
    readonly jobId: string;
    readonly rows: number;
    readonly cells: number;
    readonly asks: number;
  }[];
}

export function parseTable(v: unknown, p = 'table'): TableWire {
  const o = obj(v, p);
  return {
    head: strArr(o['head'], `${p}.head`),
    total: num(o['total'], `${p}.total`),
    rows: arr(o['rows'], `${p}.rows`).map((r) => {
      const x = obj(r, `${p}.row`);
      return {
        ...(x['at'] !== undefined ? { at: num(x['at'], 'at') } : {}),
        cells: arr(x['cells'], 'cells').map((c) => {
          const y = obj(c, 'cell');
          return {
            now: str(y['now'], 'now'),
            ...(y['was'] !== undefined ? { was: str(y['was'], 'was') } : {}),
            ...(y['by'] !== undefined ? { by: num(y['by'], 'by') } : {}),
          };
        }),
      };
    }),
  };
}
function parseAsk(v: unknown): ListAsk | undefined {
  const o = obj(v, 'question');
  const id = str(o['id'], 'id');
  const n = num(o['n'], 'n');
  switch (str(o['ask'], 'ask')) {
    case 'order':
      return {
        id,
        ask: 'order',
        n,
        column: str(o['column'], 'column'),
        says: str(o['says'], 'says'),
        say: arr(o['say'], 'say').map((x) => {
          const y = obj(x, 'say');
          return { id: str(y['id'], 'id'), day: str(y['day'], 'day') };
        }),
      };
    case 'alike':
      return {
        id,
        ask: 'alike',
        n,
        column: str(o['column'], 'column'),
        from: str(o['from'], 'from'),
        to: str(o['to'], 'to'),
        of: num(o['of'], 'of'),
      };
    case 'differ':
      return {
        id,
        ask: 'differ',
        n,
        say: strArr(o['say'], 'say'),
        in: strArr(o['in'], 'in'),
        rows: arr(o['rows'], 'rows').map((g) =>
          arr(g, 'group').map((r) => {
            const y = obj(r, 'row');
            return { at: num(y['at'], 'at'), says: str(y['says'], 'says') };
          }),
        ),
      };
    case 'same':
      return { id, ask: 'same', n, says: str(o['says'], 'says') };
    default:
      return undefined;
  }
}
export function parseListJob(v: unknown, p = 'job'): ListJobWire {
  const o = obj(v, p);
  const is = str(o['is'], `${p}.is`);
  const count = obj(o['count'], `${p}.count`);
  const above = o['above'] === undefined ? undefined : obj(o['above'], `${p}.above`);
  const sheets = o['sheets'] === undefined ? undefined : obj(o['sheets'], `${p}.sheets`);
  const two = o['compared'] === undefined ? undefined : obj(o['compared'], `${p}.compared`);
  const used = o['used'] === undefined ? undefined : obj(o['used'], `${p}.used`);
  const every = o['every'] === undefined ? undefined : obj(o['every'], `${p}.every`);
  const nums = (x: unknown, q: string) => arr(x, q).map((y) => num(y, q));
  return {
    jobId: str(o['jobId'], `${p}.jobId`),
    title: str(o['title'], `${p}.title`),
    asked: str(o['asked'], `${p}.asked`),
    at: str(o['at'], `${p}.at`),
    is: is === 'compare' || is === 'look' ? is : 'work',
    files: arr(o['files'], `${p}.files`).map((x) => {
      const f = obj(x, 'file');
      return { name: str(f['name'], 'name'), rows: num(f['rows'], 'rows'), columns: num(f['columns'], 'columns') };
    }),
    unread: strArr(o['unread'], `${p}.unread`),
    byModel: o['byModel'] === true,
    steps: arr(o['steps'], `${p}.steps`).map((x) => {
      const s = obj(x, 'step');
      return {
        key: str(s['key'], 'key'),
        say: str(s['say'], 'say'),
        tidy: s['tidy'] === true,
        on: s['on'] !== false,
        cells: num(s['cells'], 'cells'),
        out: num(s['out'], 'out'),
        in: num(s['in'], 'in'),
        open: num(s['open'], 'open'),
        n: num(s['n'], 'n'),
        ...(s['why'] !== undefined ? { why: str(s['why'], 'why') } : {}),
        ...(s['missing'] !== undefined ? { missing: strArr(s['missing'], 'missing') } : {}),
        samples: arr(s['samples'], 'samples').map((y) => {
          const z = obj(y, 'sample');
          return { at: num(z['at'], 'at'), column: str(z['column'], 'column'), was: str(z['was'], 'was'), now: str(z['now'], 'now') };
        }),
      };
    }),
    questions: arr(o['questions'], `${p}.questions`).flatMap((x) => {
      const q = parseAsk(x);
      return q === undefined ? [] : [q];
    }),
    notes: arr(o['notes'], `${p}.notes`).map((x) => {
      const n = obj(x, 'note');
      return {
        is: str(n['is'], 'is'),
        column: str(n['column'], 'column'),
        n: num(n['n'], 'n'),
        says: strArr(n['says'], 'says'),
        at: nums(n['at'], 'at'),
      };
    }),
    count: {
      came: num(count['came'], 'came'),
      added: num(count['added'], 'added'),
      gone: num(count['gone'], 'gone'),
      joined: num(count['joined'], 'joined'),
      are: num(count['are'], 'are'),
    },
    cells: num(o['cells'], `${p}.cells`),
    ...(above !== undefined
      ? {
          above: {
            each: num(above['each'], 'each'),
            columns: arr(above['columns'], 'columns').map((x) => {
              const c = obj(x, 'column');
              return { name: str(c['name'], 'name'), added: c['added'] === true };
            }),
            lines: arr(above['lines'], 'lines').map((x) => {
              const l = obj(x, 'line');
              return {
                from: num(l['from'], 'from'),
                to: num(l['to'], 'to'),
                by: nums(l['by'], 'by'),
                out: num(l['out'], 'out'),
                rows: num(l['rows'], 'rows'),
                ...(l['outBy'] !== undefined ? { outBy: num(l['outBy'], 'outBy') } : {}),
              };
            }),
          },
        }
      : {}),
    table: parseTable(o['table'], `${p}.table`),
    ...(sheets !== undefined
      ? { sheets: { column: str(sheets['column'], 'column'), names: strArr(sheets['names'], 'names'), of: nums(sheets['of'], 'of') } }
      : {}),
    ...(two !== undefined
      ? {
          compared: {
            want: str(two['want'], 'want'),
            a: str(two['a'], 'a'),
            b: str(two['b'], 'b'),
            gone: num(two['gone'], 'gone'),
            new: num(two['new'], 'new'),
            same: num(two['same'], 'same'),
            changed: num(two['changed'], 'changed'),
            by: arr(two['by'], 'by').map((x) => {
              const b = obj(x, 'by');
              return { column: str(b['column'], 'column'), n: num(b['n'], 'n') };
            }),
          },
        }
      : {}),
    ...(used !== undefined ? { used: { at: str(used['at'], 'at'), how: str(used['how'], 'how') } } : {}),
    ...(every !== undefined ? { every: { recipeId: str(every['recipeId'], 'recipeId'), name: str(every['name'], 'name') } } : {}),
    replaces: o['replaces'] === true,
    next: strArr(o['next'], `${p}.next`),
  };
}
export const parseListJobReply = (b: unknown): ListJobWire => parseListJob(obj(b, 'body')['job']);
export const parseListRecipes = (b: unknown): ListRecipeWire[] =>
  arr(obj(b, 'body')['recipes'], 'recipes').map((x) => {
    const r = obj(x, 'recipe');
    return {
      recipeId: str(r['recipeId'], 'recipeId'),
      name: str(r['name'], 'name'),
      at: str(r['at'], 'at'),
      here: r['here'] === true,
      runs: arr(r['runs'], 'runs').map((y) => {
        const z = obj(y, 'run');
        return {
          at: str(z['at'], 'at'),
          file: str(z['file'], 'file'),
          jobId: str(z['jobId'], 'jobId'),
          rows: num(z['rows'], 'rows'),
          cells: num(z['cells'], 'cells'),
          asks: num(z['asks'], 'asks'),
        };
      }),
    };
  });
