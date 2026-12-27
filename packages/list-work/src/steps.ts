/**
 * ADR 0139 — what is done to a list, as steps from a closed set. A step says a rule ("days as 3 Jan 2026"), never a cell, so the same steps
 * do the same for the next file. No step makes a value up: each cell afterwards is one that was there, written another way, worked out from
 * others of its row, or found in another list.
 */
import type { Cond } from '@xo/ways';
import type { DayForm, Order } from './values.js';

export type Differ = 'ask' | 'newest' | 'first' | 'last' | 'keep';
export interface Pair {
  readonly from: string;
  readonly to: string;
}
export interface LikeColumn {
  readonly to: string;
  readonly from?: string;
  readonly part?: 'first' | 'last' | 'both';
  /** The other half, where two columns become one. */
  readonly and?: string;
  readonly form?: DayForm;
}
export type Op = 'times' | 'plus' | 'minus' | 'over' | 'share' | 'more' | 'less' | 'days' | 'late';
export type Step =
  /** Rows with nothing in them, the headings once more in the middle, and rows that add the others up. */
  | { readonly do: 'empty' }
  | { readonly do: 'heads' }
  | { readonly do: 'totals' }
  | { readonly do: 'spaces' }
  | { readonly do: 'names'; readonly column: string }
  | { readonly do: 'case'; readonly column: string; readonly as: 'lower' | 'upper' | 'title' | 'sentence' }
  | { readonly do: 'days'; readonly column: string; readonly as: DayForm; readonly order?: Order }
  | {
      readonly do: 'amounts';
      readonly column: string;
      readonly sign?: string;
      readonly cents?: true;
      readonly indian?: true;
      readonly comma?: true;
      readonly plain?: true;
    }
  | {
      readonly do: 'phones';
      readonly column: string;
      readonly as: 'home' | 'abroad';
      readonly code?: string;
      readonly nought?: true;
      /** How many figures stand together: 07700 900123 is five and six. */
      readonly groups?: readonly number[];
    }
  /** One way to write each thing: what is said to be another way of it, and what only differs in case, spaces and points. */
  | {
      readonly do: 'one_way';
      readonly column: string;
      readonly known: readonly string[];
      readonly map: readonly Pair[];
      readonly not?: readonly Pair[];
    }
  | { readonly do: 'doubles'; readonly by: readonly string[]; readonly differ: Differ; readonly day?: string }
  | { readonly do: 'keep' | 'leave'; readonly where: readonly Cond[] }
  | { readonly do: 'only' | 'without'; readonly columns: readonly string[] }
  | { readonly do: 'rename'; readonly column: string; readonly to: string }
  | { readonly do: 'place'; readonly column: string; readonly at: 'first' | 'last' | 'before' | 'after'; readonly of?: string }
  | { readonly do: 'split'; readonly column: string; readonly into: readonly string[]; readonly by: string }
  | { readonly do: 'join'; readonly columns: readonly string[]; readonly to: string; readonly with: string }
  | { readonly do: 'work_out'; readonly to: string; readonly a: string; readonly op: Op; readonly b: string | number }
  | { readonly do: 'fill'; readonly column: string; readonly say?: string }
  /** A column with nothing in it yet, to write in. */
  | { readonly do: 'blank'; readonly to: string }
  | { readonly do: 'replace'; readonly column?: string; readonly of: string; readonly say: string }
  /** Columns of another list, for the row that has the same key. */
  | {
      readonly do: 'bring';
      readonly list: string;
      readonly here: string;
      readonly there: string;
      readonly columns: readonly Pair[];
      /** Rows only the other list has are put below. */ readonly all?: true;
    }
  /** The rows of another list below these. */
  | { readonly do: 'under'; readonly list: string; readonly columns: readonly Pair[]; readonly mark?: string }
  | { readonly do: 'like'; readonly list: string; readonly columns: readonly LikeColumn[] }
  | {
      readonly do: 'order';
      readonly by: readonly {
        readonly column: string;
        readonly down?: true;
        readonly part?: 'last';
        /** This value before all others. */ readonly first?: readonly string[];
      }[];
    }
  | { readonly do: 'top'; readonly n: number }
  | { readonly do: 'sheets'; readonly by: string }
  | {
      readonly do: 'sum_up';
      readonly by: readonly string[];
      readonly of: readonly {
        readonly as: 'count' | 'sum' | 'average' | 'most' | 'least';
        readonly column?: string;
        readonly to: string;
      }[];
    };
export type Do = Step['do'];
export const STEPS = 40;

/** Steps that put cells right and leave what they say; every other changes what the list holds. */
export const TIDY: ReadonlySet<Do> = new Set([
  'empty',
  'heads',
  'totals',
  'spaces',
  'names',
  'case',
  'days',
  'amounts',
  'phones',
  'one_way',
]);

/** The columns a step needs to be there. */
export function needs(s: Step): readonly string[] {
  switch (s.do) {
    case 'names':
    case 'case':
    case 'days':
    case 'amounts':
    case 'phones':
    case 'one_way':
    case 'rename':
    case 'split':
    case 'fill':
      return [s.column];
    case 'place':
      return [s.column, ...(s.of !== undefined ? [s.of] : [])];
    case 'doubles':
      return s.by;
    case 'keep':
    case 'leave':
      return s.where.flatMap((c) => [c.column, ...(c.than !== undefined ? [c.than] : [])]);
    case 'only':
    case 'without':
    case 'join':
      return s.columns;
    case 'work_out':
      return [s.a, ...(typeof s.b === 'string' ? [s.b] : [])];
    case 'replace':
      return s.column !== undefined ? [s.column] : [];
    case 'bring':
      return [s.here];
    case 'under':
      return s.columns.map((c) => c.to);
    case 'like':
      return s.columns.flatMap((c) => [...(c.from !== undefined ? [c.from] : []), ...(c.and !== undefined ? [c.and] : [])]);
    case 'order':
      return s.by.map((b) => b.column);
    case 'sheets':
      return [s.by];
    case 'sum_up':
      return [...s.by, ...s.of.flatMap((o) => (o.column !== undefined ? [o.column] : []))];
    default:
      return [];
  }
}
