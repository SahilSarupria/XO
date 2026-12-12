/**
 * ADR 0095 §WS2A — is this goal a job for an Experience Object, or is a workflow enough?
 *
 * Read from the design XO already made (the goal pipeline's own result: the plan's steps, the capabilities it chose and the gaps
 * it found), never from the goal's words: the same structure answers it in any domain. The question is whether any part of the
 * work rests on professional judgment.
 *
 *   workflow   every part is deterministic (read, filter, count, compute, send, schedule): a workflow does the whole job
 *   xo         an installed XO decides or judges a part: its identity and version are named, and it is used
 *   no_xo      a part needs judgment (deciding which rows a condition means, classifying, assessing) that no installed XO provides:
 *              the gap is named; a generic model reading, where the design has one, is not expertise and is said to be so
 *
 * The factors are said in plain words so Studio can show why: judgment, domain knowledge, deterministic steps, coverage, reuse and
 * human review. Nothing here installs, proposes or runs anything.
 */
import type { CapabilityUse } from '@xo/capability-registry';

export type GoalSituation = 'workflow' | 'xo' | 'no_xo';

export interface GoalFactor {
  readonly factor: 'judgment' | 'domain_knowledge' | 'deterministic' | 'coverage' | 'reuse' | 'human_review';
  readonly says: string;
}

export interface GoalClassification {
  readonly situation: GoalSituation;
  /** One sentence: what XO concluded. */
  readonly headline: string;
  readonly factors: readonly GoalFactor[];
  /** The installed XOs the design uses, at the version it pins, and what each does in it. */
  readonly xos: readonly { readonly name: string; readonly version: string; readonly does: readonly string[] }[];
  /** For `no_xo`: the part that needs judgment no installed XO gives, and its signature (to recognise the same gap again). */
  readonly gap?: { readonly clause: string; readonly needs: string; readonly signature: string; readonly topic: string };
}

export interface ClassifyInput {
  readonly uses: readonly CapabilityUse[];
  readonly gaps: readonly { readonly clause: string; readonly capability?: string; readonly why: string }[];
  /** The plan's own steps (`records`, `filter`, `judge`, …): a `judge` step is a generic model reading each row. */
  readonly stages: readonly {
    readonly op: string;
    readonly instruction?: string;
    readonly task?: string;
    readonly from?: readonly string[];
  }[];
  /** Whether the plan runs on its own (a schedule, or when new documents arrive): work that recurs. */
  readonly recurs: boolean;
  /** Whether anything leaves XO or changes another system: a person approves it every run. */
  readonly changes: boolean;
  /** Clauses of the goal nothing in the design does (the capability reading's own list). */
  readonly uncovered?: readonly string[];
  /** The rows' columns, and whether each holds prose (sentences that differ row to row) rather than values. */
  readonly columns?: readonly { readonly header: string; readonly prose: boolean }[];
}

/** Whether a column's values are prose: mostly distinct sentences, not values a filter can compare. */
export function isProse(values: readonly string[]): boolean {
  const v = values.map((x) => x.trim()).filter((x) => x !== '');
  if (v.length < 2) return false;
  const avg = v.reduce((n, x) => n + x.length, 0) / v.length;
  const spaced = v.filter((x) => /\s\S+\s/.test(x)).length / v.length;
  return avg >= 24 && spaced >= 0.8 && new Set(v).size / v.length >= 0.8;
}

/** A clause that asks about what the prose of a column says (its header's words are in the clause). */
function aboutProse(clause: string, columns: readonly { readonly header: string; readonly prose: boolean }[]): string | undefined {
  const words = new Set(gapSignature(clause).split(' '));
  for (const c of columns) {
    if (!c.prose) continue;
    const hw = gapSignature(c.header)
      .split(' ')
      .filter((w) => w !== '');
    const hit = hw.filter((w) => words.has(w));
    if (hit.length > 0 && hit.length * 2 >= hw.length && hit.some((w) => w.length >= 5)) return c.header;
  }
  return undefined;
}

/** XO's own catalogue entries that are judgment by a generic model (classify, summarise, draft): judgment, not expertise. */
const GENERIC_JUDGMENT = new Set(['decisions.rows.classify', 'decisions.rows.summarise', 'decisions.rows.draft']);
/** A condition whose rows nothing in the workspace can tell: the synthesiser's own words for that gap. */
const UNTOLD_CONDITION = /cannot tell which rows/i;

const STOP = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'of',
  'for',
  'to',
  'in',
  'on',
  'each',
  'every',
  'all',
  'any',
  'with',
  'their',
  'its',
  'that',
  'which',
  'who',
  'is',
  'are',
  'be',
  'it',
  'them',
  'those',
  'this',
  'these',
  'me',
  'my',
  'our',
]);

/** The words that name a gap, order-free: two goals that need the same judgment have the same signature. */
export function gapSignature(text: string): string {
  return [
    ...new Set(
      text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !STOP.has(w))
        .map((w) => w.replace(/(?:ies)$/, 'y').replace(/(?<=[^s])s$/, '')),
    ),
  ]
    .sort()
    .join(' ');
}

export function classifyGoal(i: ClassifyInput): GoalClassification {
  const factors: GoalFactor[] = [];
  const byXo = i.uses.filter((u) => u.means.package !== undefined);
  const generic = i.uses.filter((u) => GENERIC_JUDGMENT.has(u.capability) && u.means.package === undefined);
  const judgeSteps = i.stages.filter((s) => s.op === 'judge');
  const untold = i.gaps.filter((g) => UNTOLD_CONDITION.test(g.why));
  const judgmentGaps = i.gaps.filter((g) => g.capability !== undefined && GENERIC_JUDGMENT.has(g.capability));

  const xos = new Map<string, { name: string; version: string; does: string[] }>();
  for (const u of byXo) {
    const p = u.means.package!;
    const x = xos.get(p.name) ?? { name: p.name, version: p.version, does: [] };
    if (!x.does.includes(u.title)) x.does.push(u.title);
    xos.set(p.name, x);
  }

  const reads = i.uses.filter((u) => u.kind === 'read').length + i.stages.length;
  if (i.recurs)
    factors.push({
      factor: 'reuse',
      says: 'the work recurs on its own (a schedule or new documents), so it is done the same way every time',
    });
  if (i.changes) factors.push({ factor: 'human_review', says: 'a person approves exactly what it changes or sends, every run' });

  if (byXo.length > 0) {
    factors.push({
      factor: 'judgment',
      says: `a part rests on professional judgment: ${[...xos.values()]
        .flatMap((x) => x.does)
        .map(lower)
        .join('; ')}`,
    });
    factors.push({
      factor: 'domain_knowledge',
      says: `${[...xos.values()].map((x) => `${x.name} ${x.version}`).join(' and ')} brings its own knowledge, rules and safety rules to it; XO pins this version`,
    });
    const rest = i.uses.length - byXo.length;
    factors.push({
      factor: 'coverage',
      says: `${plural(byXo.length, 'part')} by an installed XO; ${rest === 0 && i.stages.length > 0 ? 'the rest' : `${plural(rest + i.stages.length, 'other step')}`} by XO's own steps`,
    });
    if (i.gaps.length > 0)
      factors.push({
        factor: 'coverage',
        says: `${plural(i.gaps.length, 'part')} not covered: ${i.gaps.map((g) => `“${g.clause}”`).join(', ')}`,
      });
    return {
      situation: 'xo',
      headline: `An installed XO is useful here: ${[...xos.values()].map((x) => `${x.name} ${x.version}`).join(' and ')} will ${[
        ...xos.values(),
      ]
        .flatMap((x) => x.does)
        .map(lower)
        .join(' and ')}.`,
      factors,
      xos: [...xos.values()],
    };
  }

  const prose = (i.uncovered ?? [])
    .map((clause) => ({ clause, column: aboutProse(clause, i.columns ?? []) }))
    .filter((x): x is { clause: string; column: string } => x.column !== undefined);
  const judgment = [
    // the same column's text is the same expertise, whichever goal asks about it
    ...prose.map((x) => ({ clause: x.clause, needs: `reading what the text in “${x.column}” says (${x.clause})`, topic: x.column })),
    ...untold.map((g) => ({ clause: g.clause, needs: `deciding which rows “${g.clause}” means`, topic: g.clause })),
    ...judgmentGaps.map((g) => ({ clause: g.clause, needs: lower(g.why), topic: g.clause })),
    ...generic.map((u) => ({ clause: u.clause, needs: lower(u.title), topic: u.clause })),
    ...judgeSteps.map((s) => ({
      clause: s.instruction ?? s.task ?? 'reading each row',
      needs: `a reading of each row (${s.task ?? 'judge'})`,
      topic: (s.from ?? []).join(' ') || (s.instruction ?? 'judge'),
    })),
  ];
  if (judgment.length > 0) {
    const first = judgment[0]!;
    factors.push({ factor: 'judgment', says: `a part needs judgment: ${judgment.map((j) => j.needs).join('; ')}` });
    factors.push({
      factor: 'domain_knowledge',
      says:
        generic.length > 0 || judgeSteps.length > 0
          ? 'no installed XO has the expertise for it: the workspace’s model can read each row, but with no approved knowledge, rules or worked examples behind it'
          : 'no installed XO has the expertise for it',
    });
    factors.push({
      factor: 'coverage',
      says: `${plural(Math.max(0, i.uses.length - generic.length) + i.stages.length - judgeSteps.length, 'step')} XO can do itself; the judgment is the gap`,
    });
    return {
      situation: 'no_xo',
      headline: `No installed XO covers this: ${first.needs} needs professional judgment that nothing installed here provides.`,
      factors,
      xos: [],
      gap: { clause: first.clause, needs: first.needs, signature: gapSignature(first.topic), topic: first.topic },
    };
  }

  factors.push({
    factor: 'deterministic',
    says: `every step is deterministic (${plural(reads, 'step')} reading, filtering, counting, computing or sending): nothing rests on judgment`,
  });
  const notCovered = [...i.gaps.map((g) => g.clause), ...(i.uncovered ?? [])];
  factors.push({
    factor: 'coverage',
    says:
      notCovered.length === 0
        ? 'XO’s own steps and the workspace’s connections cover all of it'
        : `${plural(notCovered.length, 'part')} XO cannot do yet, none of them a judgment: ${notCovered.map((c) => `“${c}”`).join(', ')}`,
  });
  return {
    situation: 'workflow',
    headline: 'A workflow is enough: every part is a deterministic step, so no XO is needed.',
    factors,
    xos: [],
  };
}

const lower = (s: string) => (s.length > 0 ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
