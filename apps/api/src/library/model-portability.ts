/**
 * L7 — whether an XO works the same on each of the workspace's models.
 *
 * For one XO in the Library, and each of the workspace's selected models (and any other model its tests were run on here):
 *
 *   - what the XO gives that model (portability.ts): the family declaration it is served from, the level it reaches, what it is
 *     given and what is left out, and whether the XO can be used with it at all;
 *   - its own tests run on that model with the XO (X3 suite runs): each pair of models is compared on the tasks both answered, and
 *     the gap between them is held to the acceptance limit (ACCEPTANCE_CRITERIA row 12: 3 percentage points);
 *   - its decisions, checked against its own test cases by XO itself: no model is asked, so they are the same on every model.
 *
 * Nothing here asks a model: it reads the XO and the runs already made. Comparing two models needs a finished run on each.
 */
import { parseSafetyRules, parseTrees, type DecisionTree } from '@xo/capability-layer';
import type { PackageBundle } from '@xo/package-sdk';
import { outcomeOf, testCases } from '../authoring/next-version.js';
import { fitOf, type ModelFit } from '../capabilities/portability.js';
import { readSuite } from './suite.js';
import type { SuiteRun } from './suite-runs.js';

/** The largest gap in task accuracy, in percentage points, allowed between two models (ACCEPTANCE_CRITERIA row 12). */
export const PORTABILITY_LIMIT = 3;

export interface ModelOnRecord {
  readonly provider: string;
  readonly model: string;
  /** Where the workspace selected it, when it did. */
  readonly selected?: 'primary' | 'fallback';
  /** Whether XO can reach it now (a model from an earlier run may no longer be). */
  readonly reachable: boolean;
}

export interface ModelPortability extends ModelFit, ModelOnRecord {
  /** The latest finished run of the XO's current tests on this model, when there is one. */
  readonly tests?: {
    readonly runId: string;
    readonly finishedAt: string;
    readonly scored: number;
    readonly withXo: number | null;
    readonly alone: number | null;
  };
}

export interface ModelPair {
  readonly a: string;
  readonly b: string;
  /** Tasks both answered with the XO (not left out of either run). */
  readonly common: number;
  readonly aRight: number;
  readonly bRight: number;
  /** Percentage points between the two, over those tasks; null when they have none in common. */
  readonly gap: number | null;
  readonly within: boolean | null;
  /** Tasks one got right with the XO and the other did not. */
  readonly differing: readonly string[];
}

export interface PortabilityReport {
  readonly package: { readonly name: string; readonly version: string };
  readonly models: readonly ModelPortability[];
  readonly tests: {
    readonly limit: number;
    /** Models with a finished run of the XO's current tests. */
    readonly compared: number;
    readonly pairs: readonly ModelPair[];
    readonly largestGap: number | null;
    /** Every pair within the limit; null until two models can be compared. */
    readonly within: boolean | null;
    readonly note?: string;
  };
  /** The XO's decisions on its own test cases, checked by XO with no model: the same on every model. */
  readonly decisions: {
    readonly count: number;
    readonly cases: number;
    readonly agreed: number;
    readonly differing: readonly { readonly decision: string; readonly expected: string; readonly got: string }[];
  };
}

const label = (m: { provider: string; model: string }) => `${m.provider}/${m.model}`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The tasks a run answered with the XO, and whether each was right: as the run scores them, a task in what the XO gave the model
 * is left out, a failed call says nothing, and an unreadable or withheld answer is wrong.
 */
const answered = (run: SuiteRun): Map<string, boolean> =>
  new Map(run.results.filter((r) => r.seen !== true && r.withXo.error === undefined).map((r) => [r.id, r.withXo.correct === true]));

const points = (n: number, of: number) => Math.round((n / of) * 1000) / 10;

export function portabilityReport(
  bundle: PackageBundle,
  models: readonly ModelOnRecord[],
  runs: readonly SuiteRun[],
  env: Readonly<Record<string, string | undefined>> = {},
): PortabilityReport {
  const suiteDigest = readSuite(bundle.components.find((c) => c.kind === 'benchmark_suite')?.data).digest;
  // the latest finished run of the XO's current tests, per model (runs are newest first)
  const latest = new Map<string, SuiteRun>();
  for (const r of runs)
    if (r.status === 'finished' && r.scores !== undefined && r.suite.digest === suiteDigest && !latest.has(label(r.model)))
      latest.set(label(r.model), r);
  const all = [...models];
  for (const r of latest.values())
    if (!all.some((m) => label(m) === label(r.model))) all.push({ provider: r.model.provider, model: r.model.model, reachable: false });

  const out: ModelPortability[] = all.map((m) => {
    const run = latest.get(label(m));
    return {
      ...fitOf(bundle, m, env).fit,
      ...m,
      ...(run !== undefined
        ? {
            tests: {
              runId: run.runId,
              finishedAt: run.finishedAt ?? run.heartbeatAt,
              scored: run.scores!.scored,
              withXo: run.scores!.withXo.percent,
              alone: run.scores!.alone.percent,
            },
          }
        : {}),
    };
  });

  const measured = out.filter((m) => latest.has(label(m)));
  const pairs: ModelPair[] = [];
  for (let i = 0; i < measured.length; i++)
    for (let k = i + 1; k < measured.length; k++) {
      const a = answered(latest.get(label(measured[i]!))!);
      const b = answered(latest.get(label(measured[k]!))!);
      const common = [...a.keys()].filter((id) => b.has(id));
      const aRight = common.filter((id) => a.get(id)).length;
      const bRight = common.filter((id) => b.get(id)).length;
      const gap =
        common.length === 0 ? null : Math.round(Math.abs(points(aRight, common.length) - points(bRight, common.length)) * 10) / 10;
      pairs.push({
        a: label(measured[i]!),
        b: label(measured[k]!),
        common: common.length,
        aRight,
        bRight,
        gap,
        within: gap === null ? null : gap <= PORTABILITY_LIMIT,
        differing: common.filter((id) => a.get(id) !== b.get(id)),
      });
    }
  const gaps = pairs.map((p) => p.gap).filter((g): g is number => g !== null);
  const largestGap = gaps.length === 0 ? null : Math.max(...gaps);

  // decisions: each of the XO's decisions on the test cases written for it, by XO, with no model
  const trees = (parseTrees(json(bundle, 'decision_trees')) ?? []) as DecisionTree[];
  const rules = parseSafetyRules(json(bundle, 'safety_rules')).filter((r) => r.applies_to === 'output');
  const benchmark = json(bundle, 'benchmark_suite');
  const items = isObject(benchmark) && Array.isArray(benchmark['items']) ? benchmark['items'].filter(isObject) : [];
  const differing: { decision: string; expected: string; got: string }[] = [];
  let cases = 0;
  let agreed = 0;
  for (const t of trees) {
    const names = new Set(t.inputs.map((i) => i.name));
    // a case is for this decision when it names it, or when every fact it gives is one the decision takes
    const mine = items.filter(
      (x) =>
        (typeof x['tree'] === 'string' ? x['tree'] === t.id : true) &&
        isObject(x['input']) &&
        Object.keys(x['input']).every((k) => names.has(k)),
    );
    for (const c of testCases({ items: mine }, t)) {
      cases++;
      const got = outcomeOf(t, rules, c.facts);
      if (got === c.outcome) agreed++;
      else if (differing.length < 50) differing.push({ decision: t.id, expected: c.outcome, got });
    }
  }

  return {
    package: { name: bundle.manifest.name, version: bundle.manifest.version },
    models: out,
    tests: {
      limit: PORTABILITY_LIMIT,
      compared: measured.length,
      pairs,
      largestGap,
      within: pairs.length === 0 || gaps.length === 0 ? null : gaps.every((g) => g <= PORTABILITY_LIMIT),
      ...(measured.length < 2
        ? { note: 'run its tests on two of the workspace’s models to compare them' }
        : gaps.length === 0
          ? { note: 'the runs have no task both models answered with the XO' }
          : {}),
    },
    decisions: { count: trees.length, cases, agreed, differing },
  };
}

function json(bundle: PackageBundle, kind: PackageBundle['components'][number]['kind']): unknown {
  const c = bundle.components.find((x) => x.kind === kind);
  if (c === undefined) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(c.data)) as unknown;
  } catch {
    return undefined;
  }
}
