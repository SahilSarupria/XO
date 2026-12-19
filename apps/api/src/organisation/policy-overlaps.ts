/**
 * V10 — where the organisation's rules overlap: two rules in force on some of the same days, over some of the same work, whose
 * conditions can both hold for one row. Each overlap says which rule then decides, by the order rules are applied in
 * (`orderOf`): a prohibition is final, so it decides over any review; between two of the same effect, the one earlier in the
 * order gives the reason.
 *
 * Conditions are compared exactly where they can be: a condition made of comparisons joined by `&&`, each of a fact with a
 * number (`claims > 3`), text (`state == 'MH'`) or yes/no (`renewed`, `!renewed`), is read as a range per fact, and two such
 * conditions are apart when some fact's ranges do not meet. Anything else (an `||`, a calculation, a function) may overlap, and
 * is said to.
 */
import { describeApplies, orderOf, type Policy } from './policies.js';

type Range = { lo: number; loIn: boolean; hi: number; hiIn: boolean };
type FactLimit = { kind: 'range'; r: Range } | { kind: 'is'; v: string | boolean } | { kind: 'isNot'; v: Set<string | boolean> };
type Shape = Map<string, FactLimit[]> | undefined;

const IDENT = '[A-Za-z_][A-Za-z0-9_]*';
const NUM = '-?\\d+(?:\\.\\d+)?';
const STR = '\'(?:[^\'\\\\]|\\\\.)*\'|"(?:[^"\\\\]|\\\\.)*"';

function part(s: string): [string, FactLimit] | undefined {
  const t = s
    .trim()
    .replace(/^\((.*)\)$/, '$1')
    .trim();
  let m = new RegExp(`^(${IDENT})\\s*(<=|>=|==|!=|<|>)\\s*(${NUM})$`).exec(t);
  let flipped = false;
  if (m === null) {
    const r = new RegExp(`^(${NUM})\\s*(<=|>=|==|!=|<|>)\\s*(${IDENT})$`).exec(t);
    if (r !== null) {
      m = [r[0], r[3]!, r[2]!, r[1]!] as unknown as RegExpExecArray;
      flipped = true;
    }
  }
  if (m !== null) {
    const fact = m[1]!;
    let op = m[2]!;
    const n = Number(m[3]);
    if (flipped) op = op === '<' ? '>' : op === '>' ? '<' : op === '<=' ? '>=' : op === '>=' ? '<=' : op;
    const all: Range = { lo: -Infinity, loIn: false, hi: Infinity, hiIn: false };
    if (op === '>') return [fact, { kind: 'range', r: { ...all, lo: n, loIn: false } }];
    if (op === '>=') return [fact, { kind: 'range', r: { ...all, lo: n, loIn: true } }];
    if (op === '<') return [fact, { kind: 'range', r: { ...all, hi: n, hiIn: false } }];
    if (op === '<=') return [fact, { kind: 'range', r: { ...all, hi: n, hiIn: true } }];
    if (op === '==') return [fact, { kind: 'range', r: { lo: n, loIn: true, hi: n, hiIn: true } }];
    return undefined; // != a number leaves almost every value in
  }
  const e = new RegExp(`^(${IDENT})\\s*(==|!=)\\s*(${STR}|true|false)$`).exec(t);
  if (e !== null) {
    const raw = e[3]!;
    const v: string | boolean = raw === 'true' ? true : raw === 'false' ? false : raw.slice(1, -1);
    return [e[1]!, e[2] === '==' ? { kind: 'is', v } : { kind: 'isNot', v: new Set([v]) }];
  }
  const b = new RegExp(`^(!?)\\s*(${IDENT})$`).exec(t);
  if (b !== null && !['true', 'false', 'null'].includes(b[2]!)) return [b[2]!, { kind: 'is', v: b[1] !== '!' }];
  return undefined;
}

/** A condition as ranges per fact, or undefined when it is not one XO can compare exactly. */
export function shapeOf(when: string): Shape {
  if (/\|\||\?/.test(when)) return undefined;
  const parts = when.split('&&');
  const out = new Map<string, FactLimit[]>();
  for (const p of parts) {
    const r = part(p);
    if (r === undefined) return undefined;
    out.set(r[0], [...(out.get(r[0]) ?? []), r[1]]);
  }
  return out;
}

const meet = (a: Range, b: Range): boolean => {
  const lo = Math.max(a.lo, b.lo);
  const hi = Math.min(a.hi, b.hi);
  if (lo < hi) return true;
  if (lo > hi) return false;
  const loIn = a.lo === lo ? (b.lo === lo ? a.loIn && b.loIn : a.loIn) : b.loIn;
  const hiIn = a.hi === hi ? (b.hi === hi ? a.hiIn && b.hiIn : a.hiIn) : b.hiIn;
  return loIn && hiIn;
};

/** Whether the limits on one fact can all hold at once. */
function satisfiable(limits: readonly FactLimit[]): boolean {
  let r: Range = { lo: -Infinity, loIn: false, hi: Infinity, hiIn: false };
  let is: string | boolean | undefined;
  const not = new Set<string | boolean>();
  for (const l of limits) {
    if (l.kind === 'range') {
      if (!meet(r, l.r)) return false;
      const lo = Math.max(r.lo, l.r.lo);
      const hi = Math.min(r.hi, l.r.hi);
      r = {
        lo,
        loIn: r.lo === lo && l.r.lo === lo ? r.loIn && l.r.loIn : r.lo === lo ? r.loIn : l.r.loIn,
        hi,
        hiIn: r.hi === hi && l.r.hi === hi ? r.hiIn && l.r.hiIn : r.hi === hi ? r.hiIn : l.r.hiIn,
      };
    } else if (l.kind === 'is') {
      if (is !== undefined && is !== l.v) return false;
      is = l.v;
    } else l.v.forEach((v) => not.add(v));
  }
  if (is !== undefined && not.has(is)) return false;
  // a fact that must be text or yes/no cannot also be a number in a range
  const ranged = limits.some((l) => l.kind === 'range');
  if (ranged && is !== undefined) return false;
  return true;
}

/** `same`: the same condition; `apart`: no row can meet both; `may`: some row can, or XO cannot tell. */
export function conditionsMeet(a: string, b: string): 'same' | 'apart' | 'may' {
  if (a.replace(/\s+/g, '') === b.replace(/\s+/g, '')) return 'same';
  const sa = shapeOf(a);
  const sb = shapeOf(b);
  if (sa === undefined || sb === undefined) return 'may';
  for (const [fact, la] of sa) {
    const lb = sb.get(fact);
    if (lb !== undefined && !satisfiable([...la, ...lb])) return 'apart';
  }
  return 'may';
}

/** The days both rules are in force, or undefined when they never are on the same day. */
function sharedDays(a: Policy, b: Policy): { from?: string; until?: string } | undefined {
  const from = [a.from, b.from]
    .filter((x): x is string => x !== undefined)
    .sort()
    .at(-1);
  const until = [a.until, b.until].filter((x): x is string => x !== undefined).sort()[0];
  if (from !== undefined && until !== undefined && from > until) return undefined;
  return { ...(from !== undefined ? { from } : {}), ...(until !== undefined ? { until } : {}) };
}

/** What both rules apply to, or undefined when they apply to nothing in common. */
function sharedScope(a: Policy, b: Policy, familyOf: (capability: string) => string | undefined): string | undefined {
  const x = a.applies;
  const y = b.applies;
  if (x.kind === 'any') return describeApplies(y);
  if (y.kind === 'any') return describeApplies(x);
  if (x.kind === y.kind) return x.id === y.id ? describeApplies(x) : undefined;
  const cap = x.kind === 'capability' ? x : y;
  const fam = x.kind === 'family' ? x : y;
  return familyOf(cap.id!) === fam.id ? describeApplies(cap) : undefined;
}

export interface PolicyOverlap {
  readonly policyIds: readonly [string, string];
  readonly names: readonly [string, string];
  /** What they both apply to, in words. */
  readonly scope: string;
  readonly from?: string;
  readonly until?: string;
  readonly conditions: 'same' | 'may';
  /** The rule that decides where both hold. */
  readonly decidedBy: string;
  readonly inWords: string;
}

const dayWords = (d: { from?: string; until?: string }) =>
  d.from !== undefined && d.until !== undefined
    ? `from ${d.from} to ${d.until}`
    : d.from !== undefined
      ? `from ${d.from}`
      : d.until !== undefined
        ? `until ${d.until}`
        : 'on every day';

/** Every pair of rules that overlap, in the order the rules are applied in. */
export function policyOverlaps(policies: readonly Policy[], familyOf: (capability: string) => string | undefined): PolicyOverlap[] {
  const ordered = [...policies].sort(orderOf);
  const out: PolicyOverlap[] = [];
  for (let i = 0; i < ordered.length; i++)
    for (let j = i + 1; j < ordered.length; j++) {
      const a = ordered[i]!;
      const b = ordered[j]!;
      const days = sharedDays(a, b);
      if (days === undefined) continue;
      const scope = sharedScope(a, b, familyOf);
      if (scope === undefined) continue;
      const cond = conditionsMeet(a.when, b.when);
      if (cond === 'apart') continue;
      // a prohibition is final; otherwise the earlier rule in the order gives the reason
      const decides = a.effect === 'prohibit' || b.effect !== 'prohibit' ? a : b;
      const other = decides === a ? b : a;
      const how =
        decides.effect === 'prohibit' && other.effect === 'review'
          ? `“${decides.name}” forbids it, so it is not sent for review under “${other.name}”`
          : decides.effect === 'prohibit'
            ? `“${decides.name}” comes first, so its reason is the one given`
            : `“${decides.name}” comes first, so a person is asked to check it with its reason`;
      out.push({
        policyIds: [a.policyId, b.policyId],
        names: [a.name, b.name],
        scope,
        ...days,
        conditions: cond,
        decidedBy: decides.policyId,
        inWords: `“${a.name}” and “${b.name}” both apply when XO would ${scope}, ${dayWords(days)}, ${
          cond === 'same' ? 'with the same condition' : 'and one row can meet both conditions'
        }. Where both hold, ${how}.`,
      });
    }
  return out;
}
