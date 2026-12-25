/**
 * The other side's XO prepares its answer from its own lists. It finds the list and the column that know the lines by the same
 * references, and the column that holds the amount; it says "agree" only for the same reference at the same amount, gives its own
 * figure where it differs, and leaves to a person whatever it cannot settle. A person reads the answer before it goes.
 */
import { amountOf } from './answer.js';
import type { AskedLine, LineAnswer } from './types.js';

export interface OwnList {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly Readonly<Record<string, string>>[];
}

export interface PreparedLine {
  readonly line: string;
  /** Absent: a person must answer it. */
  readonly answer?: LineAnswer;
  readonly why: string;
}
export interface Prepared {
  readonly list?: { readonly id: string; readonly name: string; readonly referenceColumn: string; readonly amountColumn?: string };
  readonly lines: readonly PreparedLine[];
}

const keyOf = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const MONEY_WORDS = /\b(?:total|net|amount|balance|outstanding|due|payable|value)\b/i;
const NOT_MONEY = /\b(?:rate|percent|pct|qty|quantity|days?|no|number|id|code|date|year|phone|pin)\b|%/i;

export function prepareAnswers(lines: readonly AskedLine[], lists: readonly OwnList[], tolerance = 1): Prepared {
  const wanted = new Map(lines.map((l) => [keyOf(l.reference), l] as const).filter(([k]) => k.length >= 3));
  type Fit = { list: OwnList; column: string; rows: Map<string, Readonly<Record<string, string>>[]> };
  let best: Fit | undefined;
  for (const list of lists) {
    const columns = [...new Set(list.rows.flatMap((r) => Object.keys(r)))];
    for (const column of columns) {
      const rows = new Map<string, Readonly<Record<string, string>>[]>();
      for (const r of list.rows) {
        const k = keyOf(r[column] ?? '');
        if (wanted.has(k)) rows.set(k, [...(rows.get(k) ?? []), r]);
      }
      if (rows.size > (best?.rows.size ?? 0)) best = { list, column, rows };
    }
  }
  if (best === undefined) return { lines: lines.map((l) => ({ line: l.id, why: 'none of your lists has this reference' })) };
  const { list, column, rows } = best;
  // the amount column: one whose values are money, that agrees with what was asked most often; then one named like an amount
  const single = [...rows.entries()].filter(([, r]) => r.length === 1).map(([k, r]) => ({ asked: wanted.get(k)!, row: r[0]! }));
  const candidates = [...new Set(single.flatMap((x) => Object.keys(x.row)))]
    .filter((c) => c !== column && !NOT_MONEY.test(c))
    .map((c) => {
      const values = single.map((x) => ({ asked: x.asked.amount, own: amountOf(x.row[c] ?? '') }));
      const filled = values.filter((v) => v.own !== undefined).length;
      const same = values.filter((v) => v.own !== undefined && v.asked !== undefined && Math.abs(v.own - v.asked) <= tolerance).length;
      return { c, filled, same, named: MONEY_WORDS.test(c) };
    })
    .filter((x) => x.filled > 0 && x.filled >= single.length * 0.8);
  candidates.sort((a, b) => b.same - a.same || Number(b.named) - Number(a.named));
  const [first, second] = candidates;
  // two columns that always say the same are one answer; otherwise the better one must be clearly better
  const sameColumn =
    first !== undefined && second !== undefined && single.every((x) => amountOf(x.row[first.c] ?? '') === amountOf(x.row[second.c] ?? ''));
  const sure =
    first !== undefined &&
    (first.same > (second?.same ?? 0) || (first.named && second?.named !== true) || (sameColumn && (first.same > 0 || first.named)));
  const amountColumn = sure ? first.c : undefined;
  // a list that knows only a few of the lines is not the one to say the others do not exist
  const knowsMost = rows.size * 2 >= wanted.size;
  return {
    list: { id: list.id, name: list.name, referenceColumn: column, ...(amountColumn !== undefined ? { amountColumn } : {}) },
    lines: lines.map((l): PreparedLine => {
      const hit = rows.get(keyOf(l.reference));
      if (hit === undefined)
        return knowsMost
          ? { line: l.id, answer: { line: l.id, says: 'no_record' }, why: `not in “${list.name}”, the list that has the others` }
          : { line: l.id, why: `not in “${list.name}”, which has only ${rows.size} of these lines` };
      if (hit.length > 1) return { line: l.id, why: `in “${list.name}” ${hit.length} times: look at them yourself` };
      if (l.amount === undefined) return { line: l.id, answer: { line: l.id, says: 'agree' }, why: `in “${list.name}”` };
      if (amountColumn === undefined) return { line: l.id, why: `in “${list.name}”, but which column is the amount is not clear` };
      const own = amountOf(hit[0]![amountColumn] ?? '');
      if (own === undefined) return { line: l.id, why: `in “${list.name}” with no amount under ${amountColumn}` };
      if (Math.abs(own - l.amount) <= tolerance)
        return { line: l.id, answer: { line: l.id, says: 'agree' }, why: `the same in “${list.name}” (${amountColumn})` };
      return {
        line: l.id,
        answer: { line: l.id, says: 'different', amount: own },
        why: `“${list.name}” has another amount (${amountColumn})`,
      };
    }),
  };
}
