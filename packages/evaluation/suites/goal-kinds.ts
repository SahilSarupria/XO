import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCsv, readXlsxWorkbook } from '@xo/compiler';
import {
  bindPlan,
  decideGoalRelease,
  deriveOrganisation,
  GOAL_KINDS,
  GOAL_RELEASE_DEFAULT_THRESHOLD,
  goalKindsOf,
  groupDatasets,
  readGoal,
  type BoundPlan,
  type ConstructionDoc,
  type GoalKind,
  type GoalKindRelease,
  type GoalReleases,
  type PlanDestination,
  type PlanFile,
  type PlanMember,
  type PlanWorkspace,
} from '@xo/understanding';
import type { Measure, Suite, SuiteResult, Threshold } from '../src/index.js';
import { rowsOf } from './organisation-reading.js';

/**
 * G2j — XO's goal planner on a labelled set of goals, scored kind by kind: each goal is planned as XO plans it without a model (its
 * own reading of the goal, bound to the workspace), and passes when the plan is of the kinds the label says, reads the list it names,
 * picks the rows it names, writes to whom it names and repeats when it says so — or, for a goal XO cannot do, when XO says so.
 *
 * The same results decide each kind's release (`--release-goals`): only a real set labelled blind, with at least 30 goals of a kind
 * passing its agreed threshold, releases it. The in-repo set is synthetic and written with the gate, so it releases nothing; the
 * acceptance set is passed with `--set goal-kinds=<folder>`, read where it lies outside the repository, reported by hash and counts.
 */

interface GoalLabel {
  readonly id: string;
  readonly goal: string;
  readonly kinds?: readonly GoalKind[];
  readonly possible?: false;
  /** The file name of the list it is about. */
  readonly list?: string;
  /** Rows it picks: the column, and the value when the goal names one. */
  readonly filters?: readonly { readonly column: string; readonly value?: string | number }[];
  /** The column it writes to. */
  readonly to?: string;
  readonly schedule?: boolean;
}

interface GoalSetLabels {
  readonly format: 'xo-goal-set/1';
  readonly id: string;
  readonly version: string;
  readonly provenance: 'synthetic' | 'real';
  readonly labelledBy: string;
  readonly labelledWith: 'blind' | 'construction';
  readonly asOf: string;
  readonly description: string;
  readonly workspace: {
    readonly lists: readonly string[];
    readonly documents?: string;
    readonly members?: readonly PlanMember[];
    readonly destinations?: readonly PlanDestination[];
  };
  readonly goals: readonly GoalLabel[];
}

export interface GoalOutcome {
  readonly id: string;
  readonly kinds: readonly GoalKind[];
  readonly possible: boolean;
  readonly passed: boolean;
  readonly why?: string;
}

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const IN_REPO = fileURLToPath(new URL('../sets/goal-kinds/', import.meta.url));
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);

export interface LoadedGoalSet {
  readonly labels: GoalSetLabels;
  readonly ws: Omit<PlanWorkspace, 'organisation'>;
  readonly listOf: ReadonlyMap<string, string>;
  readonly hash: string;
}

export function loadGoalSet(dir: string): LoadedGoalSet {
  const root = realpathSync(dir);
  const labelsBytes = readFileSync(join(root, 'labels.json'));
  const labels = JSON.parse(labelsBytes.toString('utf8')) as GoalSetLabels;
  if (labels.format !== 'xo-goal-set/1') throw new Error('the labels file is not format "xo-goal-set/1"');
  if (labels.provenance === 'real' && inside(root, realpathSync(ROOT)))
    throw new Error('a real labelled set must be kept outside the repository');
  const safe = (rel: string) => {
    if (rel.includes('..') || rel.startsWith('/')) throw new Error('paths in the labels file stay inside the set');
    const full = join(root, rel);
    if (lstatSync(full).isSymbolicLink()) throw new Error('a symbolic link in a labelled set is refused');
    return full;
  };
  const ids = new Set<string>();
  for (const g of labels.goals) {
    if (ids.has(g.id)) throw new Error(`goal id "${g.id}" is used twice`);
    ids.add(g.id);
    if (typeof g.goal !== 'string' || g.goal.trim() === '') throw new Error(`goal "${g.id}" has no words`);
    if (g.possible !== false && (g.kinds === undefined || g.kinds.length === 0)) throw new Error(`goal "${g.id}" names no kind`);
    for (const k of g.kinds ?? [])
      if (!(GOAL_KINDS as readonly string[]).includes(k)) throw new Error(`goal "${g.id}": "${k}" is not a kind of goal`);
  }
  const lines = [`labels.json\0${sha(labelsBytes)}`];
  const docs: ConstructionDoc[] = [];
  for (const [i, path] of labels.workspace.lists.entries()) {
    const bytes = readFileSync(safe(path));
    lines.push(`${path}\0${sha(bytes)}`);
    const filename = path.split('/').pop()!;
    if (/\.csv$/i.test(path)) {
      const g = readCsv(bytes.toString('utf8'));
      if (!g.ok) throw new Error(`${path}: ${g.error.message}`);
      docs.push({ sourceId: `list_${i}`, filename, rows: rowsOf(g.value.grid) });
    } else {
      const book = readXlsxWorkbook(new Uint8Array(bytes));
      if (!book.ok) throw new Error(`${path}: ${book.error.message}`);
      for (const [j, s] of book.value.sheets.entries())
        docs.push({ sourceId: `list_${i}_${j}`, filename, ...(s.name !== undefined ? { sheet: s.name } : {}), rows: rowsOf(s) });
    }
  }
  const files: PlanFile[] = [];
  if (labels.workspace.documents !== undefined) {
    const folder = safe(labels.workspace.documents);
    for (const name of readdirSync(folder).sort()) {
      const full = join(folder, name);
      if (lstatSync(full).isSymbolicLink()) throw new Error('a symbolic link in a labelled set is refused');
      if (!lstatSync(full).isFile()) continue;
      const bytes = readFileSync(full);
      lines.push(`${relative(root, full).split(sep).join('/')}\0${sha(bytes)}`);
      files.push({
        sourceId: `doc_${files.length}`,
        name,
        extension: name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : '',
        sha256: sha(bytes),
        size: bytes.length,
        mediaType: 'application/octet-stream',
      });
    }
  }
  const datasets = groupDatasets(docs);
  const listOf = new Map<string, string>();
  for (const d of datasets) for (const doc of d.documents) listOf.set(d.label, doc.filename);
  return {
    labels,
    ws: {
      datasets,
      files,
      ...(labels.workspace.members !== undefined ? { members: labels.workspace.members } : {}),
      ...(labels.workspace.destinations !== undefined ? { destinations: labels.workspace.destinations } : {}),
    },
    listOf,
    hash: sha(lines.sort().join('\n')),
  };
}

const norm = (v: unknown) =>
  String(v ?? '')
    .trim()
    .toLowerCase();

/** One goal planned as XO plans it without a model, and scored against its label. */
async function scoreGoal(set: LoadedGoalSet, ws: PlanWorkspace, g: GoalLabel): Promise<GoalOutcome> {
  const proposal = readGoal(g.goal, ws, { timezone: 'UTC' });
  const bound = await bindPlan(proposal, ws, g.goal, set.labels.asOf, { timezone: 'UTC' });
  // a goal XO cannot do passes when XO says so: no plan, or a plan that names what it cannot do
  if (g.possible === false)
    return bound.outcome === 'composed' && proposal.notPossible.length === 0
      ? {
          id: g.id,
          kinds: goalKindsOf(bound.plan),
          possible: false,
          passed: false,
          why: 'XO planned a goal it cannot do, without saying so',
        }
      : { id: g.id, kinds: [], possible: false, passed: true };
  const want = [...(g.kinds ?? [])].sort();
  if (bound.outcome !== 'composed') return { id: g.id, kinds: want, possible: true, passed: false, why: `not planned: ${bound.why}` };
  const plan: BoundPlan = bound.plan;
  const got = [...goalKindsOf(plan)].sort();
  const fail = (why: string): GoalOutcome => ({ id: g.id, kinds: want, possible: true, passed: false, why });
  if (got.join(',') !== want.join(',')) return fail(`planned as ${got.join(' + ')}, is ${want.join(' + ')}`);
  if (g.list !== undefined) {
    const records = plan.stages.find((s) => s.op === 'records');
    const read = records !== undefined && records.op === 'records' ? set.listOf.get(records.label) : undefined;
    if (read !== g.list) return fail(`reads ${read ?? 'no list'}, is about ${g.list}`);
  }
  for (const f of g.filters ?? []) {
    const hit = plan.stages.some(
      (s) => s.op === 'filter' && s.column === f.column && (f.value === undefined || norm(s.value) === norm(f.value)),
    );
    if (!hit) return fail(`does not pick the rows by “${f.column}”${f.value !== undefined ? ` = ${f.value}` : ''}`);
  }
  if (g.to !== undefined && plan.message?.to !== g.to) return fail(`writes to ${plan.message?.to ?? 'nobody'}, should write to “${g.to}”`);
  if (g.schedule !== undefined && (plan.triggers?.schedule !== undefined) !== g.schedule)
    return fail(g.schedule ? 'does not repeat on its schedule' : 'repeats though the goal does not ask it to');
  return { id: g.id, kinds: want, possible: true, passed: true };
}

export async function runGoalSet(set: LoadedGoalSet): Promise<GoalOutcome[]> {
  const organisation = await deriveOrganisation({
    datasets: set.ws.datasets,
    files: set.ws.files,
    ...(set.ws.members !== undefined ? { members: set.ws.members } : {}),
    asOf: set.labels.asOf,
  });
  const ws: PlanWorkspace = { ...set.ws, organisation };
  const out: GoalOutcome[] = [];
  for (const g of set.labels.goals) out.push(await scoreGoal(set, ws, g));
  return out;
}

/** Each kind's goals and passes on a set: a goal counts for every kind its label names. */
export function perKind(outcomes: readonly GoalOutcome[]): Map<GoalKind, { goals: number; passed: number }> {
  const by = new Map<GoalKind, { goals: number; passed: number }>();
  for (const o of outcomes)
    for (const k of o.possible ? o.kinds : []) {
      const was = by.get(k) ?? { goals: 0, passed: 0 };
      by.set(k, { goals: was.goals + 1, passed: was.passed + (o.passed ? 1 : 0) });
    }
  return by;
}

/** The release record a set's results make, under the owner's thresholds (`goal-kinds/<kind>`, else 90%). */
export function releasesFrom(
  set: LoadedGoalSet,
  outcomes: readonly GoalOutcome[],
  thresholds: readonly Threshold[],
  opts: { readonly at: string; readonly commit?: string },
): GoalReleases {
  const counts = perKind(outcomes);
  const kinds: Partial<Record<GoalKind, GoalKindRelease>> = {};
  for (const kind of GOAL_KINDS) {
    const c = counts.get(kind) ?? { goals: 0, passed: 0 };
    const t = thresholds.find((x) => x.measure === `goal-kinds/${kind}`);
    kinds[kind] = decideGoalRelease({
      kind,
      goals: c.goals,
      passed: c.passed,
      threshold: t?.min ?? GOAL_RELEASE_DEFAULT_THRESHOLD,
      set: {
        id: set.labels.id,
        version: set.labels.version,
        contentHash: set.hash,
        provenance: set.labels.provenance,
        labelledWith: set.labels.labelledWith,
      },
      at: opts.at,
      ...(opts.commit !== undefined ? { commit: opts.commit } : {}),
    });
  }
  return { format: 'xo-goal-releases/1', kinds };
}

function result(set: LoadedGoalSet, outcomes: readonly GoalOutcome[], external: boolean): SuiteResult {
  const counts = perKind(outcomes);
  const measures: Measure[] = [];
  for (const kind of GOAL_KINDS) {
    const c = counts.get(kind);
    // a kind with no goal in the set is measured as nothing (null), never as passing: its threshold cannot be met by this set
    measures.push({
      id: `goal-kinds/${kind}`,
      title:
        c === undefined ? `Goals of kind “${kind}” planned right (none of this kind in the set)` : `Goals of kind “${kind}” planned right`,
      unit: 'ratio',
      better: 'higher',
      value: c === undefined ? null : c.passed / c.goals,
      numerator: c?.passed ?? 0,
      denominator: c?.goals ?? 0,
    });
  }
  const impossible = outcomes.filter((o) => !o.possible);
  if (impossible.length > 0)
    measures.push({
      id: 'goal-kinds/not-possible',
      title: 'Goals XO cannot do, said so rather than planned',
      unit: 'ratio',
      better: 'higher',
      value: impossible.filter((o) => o.passed).length / impossible.length,
      numerator: impossible.filter((o) => o.passed).length,
      denominator: impossible.length,
    });
  measures.push({
    id: 'goal-kinds/all',
    title: 'All goals planned right',
    unit: 'ratio',
    better: 'higher',
    value: outcomes.length === 0 ? null : outcomes.filter((o) => o.passed).length / outcomes.length,
    numerator: outcomes.filter((o) => o.passed).length,
    denominator: outcomes.length,
  });
  const misses = outcomes.filter((o) => !o.passed);
  return {
    suite: external ? 'goal-kinds-external' : 'goal-kinds',
    title: external ? 'Goals, kind by kind (external labelled set)' : 'Goals, kind by kind',
    uac: ['G2j'],
    mode: 'deterministic',
    sets: [
      {
        id: set.labels.id,
        version: set.labels.version,
        provenance: set.labels.provenance,
        cases: outcomes.length,
        contentHash: set.hash,
        description: `${set.labels.description} (${outcomes.length} goals; labelled ${set.labels.labelledWith} by ${set.labels.labelledBy})`,
      },
    ],
    measures,
    notes: external
      ? [`${misses.length} goals missed (not listed: the set stays where it lies).`]
      : misses.map((o) => `Miss ${o.id}: ${o.why ?? ''}`),
    limits: [
      'Planned without a model (XO’s own reading of each goal): the workspace’s model, where one is allowed, can plan more.',
      ...(external
        ? []
        : [
            'Synthetic and written with the gate by its author: it measures the method and releases no kind. A kind is released only by a real blind set with at least 30 goals of it passing the agreed threshold.',
          ]),
    ],
  };
}

export const goalKindsSuite: Suite = {
  id: 'goal-kinds',
  title: 'Goals, kind by kind',
  async run(): Promise<SuiteResult> {
    const set = loadGoalSet(IN_REPO);
    return result(set, await runGoalSet(set), false);
  },
  async runExternal({ externalSets }) {
    const dir = externalSets['goal-kinds'];
    if (dir === undefined) return undefined;
    const set = loadGoalSet(dir);
    if (set.labels.provenance !== 'real') throw new Error('an external goal set is a real one (provenance "real")');
    return result(set, await runGoalSet(set), true);
  },
};

/** For `--release-goals`: the set that decides releases (an external one when given, else the in-repo one) and its record. */
export async function goalReleases(
  externalSets: Readonly<Record<string, string>>,
  thresholds: readonly Threshold[],
  opts: { readonly at: string; readonly commit?: string },
): Promise<GoalReleases> {
  const set = loadGoalSet(externalSets['goal-kinds'] ?? IN_REPO);
  return releasesFrom(set, await runGoalSet(set), thresholds, opts);
}
