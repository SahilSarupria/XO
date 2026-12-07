/**
 * Why two amounts for the same record differ, in words a person can check. Only arithmetic: the reported amount is compared with
 * the reference amount, and the difference is explained when it is exactly
 *
 *   - a rounding (at most one whole unit),
 *   - a simple share of it (half, three quarters, double...): usually a different share, rate or basis,
 *   - a factor the pack names (a tax added or deducted), or two of them together,
 *   - the same ratio as another amount both sides carry (a base amount): the amount follows that one, so the two documents start
 *     from a different figure.
 *
 * Anything else is said to be unexplained, with the ratio. Nothing is guessed: each explanation is exact to the paisa/cent, or
 * within half of one percent for a ratio of two other amounts, and says which.
 */
import { fromMinor, type ReconResult } from './reconcile.js';

export interface ExplainFactor {
  readonly name: string;
  readonly factor: number;
}

export interface Companion {
  readonly label: string;
  /** In minor units. */
  readonly expected?: number;
  readonly reported?: number;
}

export type ExplanationKind = 'rounding' | 'share' | 'factor' | 'companion' | 'unexplained' | 'not_reported' | 'not_in_reference';

export interface Explanation {
  readonly kind: ExplanationKind;
  /** reported ÷ expected, to four places, when both exist. */
  readonly ratio?: number;
  /** For `share` and `factor`: what was applied, in words ("three quarters", "a 10% tax taken out"). */
  readonly applied?: string;
  /** Why, without the two figures (for a line that already shows them, as a letter does). */
  readonly reason: string;
  /** Both figures, then why. */
  readonly sentence: string;
}

const SHARES: readonly [number, string][] = [
  [0.25, 'a quarter'],
  [1 / 3, 'a third'],
  [0.4, '40%'],
  [0.5, 'half'],
  [0.6, '60%'],
  [2 / 3, 'two thirds'],
  [0.75, 'three quarters (75%)'],
  [0.8, '80%'],
  [0.9, '90%'],
  [1.1, '110%'],
  [1.25, '125%'],
  [4 / 3, 'four thirds'],
  [1.5, 'one and a half times'],
  [2, 'double'],
  [3, 'three times'],
  [4, 'four times'],
];

const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
/** `got` is `base × f`, to the minor unit (one minor unit either way, for the rounding of each side). */
const exactly = (base: number, f: number, got: number) => Math.abs(Math.round(base * f) - got) <= 1;

/** "the register's figure", "our records' figure". */
const figureOf = (name: string) => `${name}${name.endsWith('s') ? "'" : "'s"} figure`;
const cap = (t: string) => `${t[0]!.toUpperCase()}${t.slice(1)}`;

export function explainDifference(
  r: ReconResult,
  o: {
    readonly referenceName: string;
    readonly reportedName: string;
    readonly factors?: readonly ExplainFactor[];
    readonly companions?: readonly Companion[];
  },
): Explanation | undefined {
  if (r.category === 'missing_from_reported') {
    const reason = `In ${o.referenceName}${r.expected !== undefined ? ` at ${fromMinor(r.expected)}` : ''} but not in ${o.reportedName}.`;
    return { kind: 'not_reported', reason, sentence: reason };
  }
  if (r.category === 'unexpected_in_reported') {
    const reason = `In ${o.reportedName}${r.reported !== undefined ? ` at ${fromMinor(r.reported)}` : ''} but not in ${o.referenceName}.`;
    return { kind: 'not_in_reference', reason, sentence: reason };
  }
  if ((r.category !== 'underpaid' && r.category !== 'overpaid') || r.expected === undefined || r.reported === undefined) return undefined;
  const e = r.expected;
  const p = r.reported;
  const ratio = e === 0 ? undefined : r4(p / e);
  const head = `${cap(o.reportedName)} shows ${fromMinor(p)} against ${fromMinor(e)} in ${o.referenceName} (${fromMinor(Math.abs(p - e))} ${p < e ? 'less' : 'more'})`;
  const say = (kind: ExplanationKind, reason: string, applied?: string): Explanation => ({
    kind,
    ...(ratio !== undefined ? { ratio } : {}),
    ...(applied !== undefined ? { applied } : {}),
    reason,
    sentence: `${head}. ${reason}`,
  });
  if (Math.abs(p - e) <= 100) return say('rounding', 'A rounding difference of at most one unit.');
  if (e === 0) return say('unexplained', `${cap(o.referenceName)} shows nothing for it.`);
  // another amount both carry, in the same ratio: the amount follows it
  for (const c of o.companions ?? []) {
    if (c.expected === undefined || c.reported === undefined || c.expected === 0) continue;
    const cr = c.reported / c.expected;
    if (Math.abs(cr - 1) > 0.005 && Math.abs(cr - p / e) <= 0.005 * Math.max(1, cr))
      return say(
        'companion',
        `The ${c.label} differs in the same ratio (${fromMinor(c.reported)} against ${fromMinor(c.expected)}): the amount follows the ${c.label}, so the two start from a different ${c.label}.`,
        `${c.label} ×${r4(cr)}`,
      );
  }
  for (const [f, words] of SHARES)
    if (exactly(e, f, p))
      return say(
        'share',
        `Exactly ${words} of ${figureOf(o.referenceName)}, which usually means a different share, rate or basis was applied.`,
        words,
      );
  // a named factor, either way, alone or two together
  const named: [number, string][] = [];
  for (const x of o.factors ?? []) {
    named.push([x.factor, `${x.name} applied`]);
    named.push([1 / x.factor, `${x.name} taken out`]);
  }
  for (const [f, words] of named) if (exactly(e, f, p)) return say('factor', `Exactly ${figureOf(o.referenceName)} with ${words}.`, words);
  for (let i = 0; i < named.length; i++)
    for (let j = i + 1; j < named.length; j++) {
      if (Math.abs(named[i]![0] * named[j]![0] - 1) < 1e-9) continue;
      const words = `${named[i]![1]} and ${named[j]![1]}`;
      if (exactly(e, named[i]![0] * named[j]![0], p)) return say('factor', `Exactly ${figureOf(o.referenceName)} with ${words}.`, words);
    }
  const companion = (o.companions ?? []).find(
    (c) =>
      c.expected !== undefined &&
      c.reported !== undefined &&
      c.expected !== 0 &&
      c.reported !== 0 &&
      Math.abs(c.reported / c.expected - 1) > 0.005,
  );
  // as a share of that other amount, each side's rate: a different rate on a different base is two questions, not one
  const pct = (n: number) => `${Math.round(n * 10_000) / 100}%`;
  const also =
    companion === undefined
      ? ''
      : ` The ${companion.label} differs too (${fromMinor(companion.reported!)} against ${fromMinor(companion.expected!)}, ×${r4(companion.reported! / companion.expected!)}); as a share of the ${companion.label}, ${o.reportedName} works out at ${pct(p / companion.reported!)} and ${o.referenceName} at ${pct(e / companion.expected!)}.`;
  return say(
    'unexplained',
    `${Math.round((p / e) * 1000) / 10}% of ${figureOf(o.referenceName)}; no common share or factor accounts for it.${also}`,
  );
}

/**
 * What the differences of one party have in common, when most of them share it ("7 of 12 are exactly three quarters"). A pattern
 * points at a difference of definition between the two documents, which one question settles better than a line per record.
 */
export function patternOf(
  explanations: readonly Explanation[],
  o: { readonly reportedName: string; readonly referenceName: string },
): string | undefined {
  const differing = explanations.filter((x) => ['share', 'factor', 'companion', 'unexplained'].includes(x.kind));
  if (differing.length < 2) return undefined;
  const label = (x: Explanation): string | undefined =>
    x.kind === 'share'
      ? `exactly ${x.applied} of ${figureOf(o.referenceName)}`
      : x.kind === 'factor'
        ? `${figureOf(o.referenceName)} with ${x.applied}`
        : x.kind === 'companion'
          ? `in step with the ${x.applied!.split(' ×')[0]}, which differs by ×${x.applied!.split('×')[1]}`
          : undefined;
  const groups = new Map<string, number>();
  for (const x of differing) {
    const l = label(x);
    if (l !== undefined) groups.set(l, (groups.get(l) ?? 0) + 1);
  }
  const parts = [...groups.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => `${n} of the ${differing.length} differing records are ${l}`);
  if (parts.length === 0) return undefined;
  return `${parts.join('; ')}. A pattern like this usually means ${o.reportedName} and ${o.referenceName} work the amount out differently: one question about how it is worked out settles them together.`;
}
