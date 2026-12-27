/** ADR 0139 — a step in a few words, the picture of a list from above, and what a piece of work is called. */
import { condWords } from '@xo/ways';
import type { Job } from './ask.js';
import type { List } from './list.js';
import { TIDY, type Op, type Step } from './steps.js';
import { work, type Done } from './work.js';
import type { Order } from './values.js';

const some = (xs: readonly string[], n = 3): string =>
  xs.length <= n
    ? xs.length < 2
      ? (xs[0] ?? '')
      : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]!}`
    : `${xs.slice(0, n).join(', ')} and ${xs.length - n} more`;
const DAY = {
  'dd/mm/yyyy': '31/01/2026',
  'mm/dd/yyyy': '01/31/2026',
  'yyyy-mm-dd': '2026-01-31',
  'dd-mm-yyyy': '31-01-2026',
  'dd.mm.yyyy': '31.01.2026',
  'd mmm yyyy': '31 Jan 2026',
  'd mmmm yyyy': '31 January 2026',
  'mmm d, yyyy': 'Jan 31, 2026',
} as Readonly<Record<string, string>>;
const OP: Readonly<Record<Op, string>> = {
  times: '×',
  plus: '+',
  minus: '−',
  over: '÷',
  share: 'as a share of',
  more: 'plus',
  less: 'less',
  days: 'to',
  late: 'late',
};
const NAMES = (names: ReadonlyMap<string, string>, key: string): string => names.get(key) ?? 'the other list';

/** What a step does, as a switch says it: short, and true whether it is on or off. */
export function stepWords(s: Step, names: ReadonlyMap<string, string> = new Map(), days: ReadonlySet<string> = new Set()): string {
  switch (s.do) {
    case 'empty':
      return 'Empty rows out';
    case 'heads':
      return 'Repeated headings out';
    case 'totals':
      return 'Total lines out';
    case 'spaces':
      return 'Stray spaces out';
    case 'names':
      return `${s.column} with capitals`;
    case 'case':
      return `${s.column} in ${{ lower: 'small letters', upper: 'capitals', title: 'Title Case', sentence: 'sentence case' }[s.as]}`;
    case 'days':
      return `${s.column} like ${DAY[s.as] ?? s.as}`;
    case 'amounts':
      return s.plain === true ? `${s.column} as plain numbers` : `${s.column} written one way`;
    case 'phones':
      return `${s.column} written one way`;
    case 'one_way':
      return `One spelling in ${s.column}`;
    case 'doubles':
      return s.by.length > 0 ? `Same ${some(s.by)} once` : 'Rows that come twice, once';
    case 'keep':
      return `Only where ${s.where.map(condWords).join(' and ')}`;
    case 'leave':
      return `Without those where ${s.where.map(condWords).join(' and ')}`;
    case 'only':
      return `Only ${some(s.columns)}`;
    case 'without':
      return `Without ${some(s.columns)}`;
    case 'rename':
      return `${s.column} becomes ${s.to}`;
    case 'place':
      return s.at === 'first' || s.at === 'last' ? `${s.column} ${s.at}` : `${s.column} ${s.at} ${s.of ?? ''}`.trim();
    case 'split':
      return `${s.column} in ${s.into.length}: ${some(s.into)}`;
    case 'join':
      return `${some(s.columns)} in one: ${s.to}`;
    case 'work_out':
      return s.op === 'days'
        ? `${s.to}: days from ${s.a} to ${typeof s.b === 'string' ? s.b : 'today'}`
        : s.op === 'late'
          ? `${s.to}: days since ${s.a}`
          : `${s.to}: ${s.a} ${OP[s.op]} ${s.b}${s.op === 'more' || s.op === 'less' ? '%' : ''}`;
    case 'blank':
      return `New column ${s.to}`;
    case 'fill':
      return s.say === undefined ? `Gaps in ${s.column} filled from above` : `Gaps in ${s.column}: ${s.say === '' ? 'empty' : s.say}`;
    case 'replace':
      return `${s.of} becomes ${s.say === '' ? 'empty' : s.say}${s.column !== undefined ? ` in ${s.column}` : ''}`;
    case 'bring':
      return `${some(s.columns.map((c) => c.to))} from ${NAMES(names, s.list)}`;
    case 'under':
      return `${NAMES(names, s.list)} added below`;
    case 'like':
      return `Laid out like ${NAMES(names, s.list)}`;
    case 'order':
      return `In order of ${some(s.by.map((b) => `${b.column}${b.first !== undefined ? `, ${b.first[0]!} first` : days.has(b.column) ? (b.down === true ? ', newest first' : ', oldest first') : b.down === true ? ', highest first' : ''}`))}`;
    case 'top':
      return `The first ${s.n}`;
    case 'sheets':
      return `One sheet for each ${s.by}`;
    case 'sum_up':
      return `${some(s.of.map((o) => o.to))} for each ${some(s.by)}`;
  }
}
/** A name for each step that stays the same when an answer changes what the step holds. */
export function stepKeys(steps: readonly Step[]): string[] {
  const n = new Map<string, number>();
  return steps.map((s) => {
    const of =
      'column' in s && s.column !== undefined
        ? s.column
        : 'to' in s && typeof s.to === 'string'
          ? s.to
          : s.do === 'keep' || s.do === 'leave'
            ? s.where.map((c) => c.column).join('+')
            : s.do === 'only' || s.do === 'without'
              ? s.columns.join('+')
              : 'list' in s
                ? s.list
                : '';
    const k = `${s.do}:${of}`.slice(0, 160);
    const i = (n.get(k) ?? 0) + 1;
    n.set(k, i);
    return i === 1 ? k : `${k}#${i}`;
  });
}
export const isTidy = (s: Step): boolean => TIDY.has(s.do) || s.do === 'doubles';

export function titleOfJob(l: List, job: Job, other?: List): string {
  const name = l.name.replace(/\s+/g, ' ').slice(0, 80);
  if (job.is === 'compare') return other === undefined ? name : `${name} and ${other.name.slice(0, 80)}`;
  if (job.is === 'look') return name;
  const words = job.steps.map((s) => stepWords(s, new Map(other !== undefined ? [[other.key, other.name]] : [])));
  return words.length === 0 ? `${name}, put right` : `${name}: ${words[0]!.charAt(0).toLowerCase()}${words[0]!.slice(1)}`.slice(0, 160);
}

/** Steps that leave each row a row and each column where it was: what the list can still be drawn after. */
const DRAWN: ReadonlySet<Step['do']> = new Set([
  ...TIDY,
  'doubles',
  'keep',
  'leave',
  'top',
  'fill',
  'replace',
  'work_out',
  'blank',
  'bring',
  'order',
]);
export interface Above {
  readonly columns: readonly { readonly name: string; readonly added?: true }[];
  /** Rows of the file one line stands for. */
  readonly each: number;
  readonly lines: readonly {
    readonly from: number;
    readonly to: number;
    /** For each column, the step that changed the most of its cells here, by its place; -1 where none did. */
    readonly by: readonly number[];
    /** How many of the rows here went, and with which step the most. */
    readonly out: number;
    readonly outBy?: number;
    readonly rows: number;
  }[];
}
/** The file from above, in the order it came in: which cells were changed by what, and which rows went. */
export function fromAbove(
  l: List,
  steps: readonly Step[],
  others: ReadonlyMap<string, List>,
  o: { readonly today?: number; readonly orders?: ReadonlyMap<string, Order>; readonly lines?: number } = {},
): Above {
  const own: number[] = [];
  const kept = steps.filter((s, i) => {
    const ok = DRAWN.has(s.do);
    if (ok) own.push(i);
    return ok;
  });
  // the first so many are the first in an order: both or neither
  const d: Done = work(l, kept, others, o);
  const rows = [
    ...l.rows.map((r) => r.at),
    // rows with nothing in them came in the file too
    ...l.empty,
  ].sort((a, b) => a - b);
  const at = new Map(d.rows.flatMap((r) => r.from.filter((f) => f.list === 0).map((f) => [f.at, r] as const)));
  const gone = new Map(d.gone.filter((g) => g.list === 0).map((g) => [g.at, g.step]));
  const empties = new Set(l.empty);
  const emptyStep = kept.findIndex((s) => s.do === 'empty');
  const each = Math.max(1, Math.ceil(rows.length / (o.lines ?? 72)));
  const width = d.head.length;
  const lines: Above['lines'][number][] = [];
  for (let i = 0; i < rows.length; i += each) {
    const part = rows.slice(i, i + each);
    const by = Array.from({ length: width }, () => new Map<number, number>());
    const outs = new Map<number, number>();
    let out = 0;
    for (const n of part) {
      const step = gone.get(n) ?? (empties.has(n) && emptyStep >= 0 ? emptyStep : undefined);
      if (step !== undefined) {
        out++;
        outs.set(step, (outs.get(step) ?? 0) + 1);
        // the one that stayed is drawn where it stood
        continue;
      }
      const r = at.get(n);
      if (r === undefined || r.from[0]!.at !== n) continue;
      r.cells.forEach((c, k) => {
        if (c.by !== undefined) by[k]!.set(c.by, (by[k]!.get(c.by) ?? 0) + 1);
      });
    }
    const most = (m: ReadonlyMap<number, number>) => [...m].sort((a, b) => b[1] - a[1])[0]?.[0];
    const outBy = most(outs);
    lines.push({
      from: part[0]!,
      to: part[part.length - 1]!,
      by: by.map((m) => {
        const x = most(m);
        return x === undefined ? -1 : own[x]!;
      }),
      out,
      ...(outBy !== undefined ? { outBy: own[outBy]! } : {}),
      rows: part.length,
    });
  }
  const was = new Set(l.head);
  return { columns: d.head.map((name) => ({ name, ...(was.has(name) ? {} : { added: true as const }) })), each, lines };
}
