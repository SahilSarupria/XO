/**
 * G2j — kinds of goal, and the release gate that switches each on only after it has passed its own blind set of goals.
 *
 * A kind of goal is what a plan does, read from the plan XO bound (its steps), never from the goal's words: the same structure is the
 * same kind in any business. A plan can be of several kinds (it judges rows and sends each one a message); it is released only when
 * every kind it is of is released.
 *
 * A kind is released by a release record (format `xo-goal-releases/1`), written by the evaluation harness from a blind set of goals
 * labelled by someone who had not seen XO's plans: at least 30 goals of that kind, real (not synthetic), passing the agreed threshold.
 * Nothing else releases a kind: a synthetic set, a set written alongside the planner, or too few goals of a kind are measured and
 * reported, never released.
 */
import type { BoundPlan } from './goal-pipeline.js';

export const GOAL_KINDS = [
  'list',
  'message',
  'documents',
  'missing-documents',
  'judgment',
  'alert',
  'filing',
  'system-change',
  'follow-up',
  'composed',
] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];

/** Each kind in a sentence, for people. */
export const GOAL_KIND_WORDS: Readonly<Record<GoalKind, string>> = {
  list: 'finding, counting or listing records, with nothing leaving XO',
  message: 'writing to each record',
  documents: 'sending each record its own files',
  'missing-documents': 'finding who is missing which documents',
  judgment: 'a model reading each record or file and deciding',
  alert: 'telling your own people what was found',
  filing: 'filing documents as they arrive',
  'system-change': 'changing another system',
  'follow-up': 'waiting, and following up those who did not reply',
  composed: 'a workflow composed from your procedures or connected systems',
};

/** The kinds of goal a bound plan is. `effects`: the design also changes another system through a connected capability. */
export function goalKindsOf(plan: BoundPlan, opts: { readonly effects?: boolean } = {}): GoalKind[] {
  const k = new Set<GoalKind>();
  const ops = new Set(plan.stages.map((s) => s.op));
  if (plan.message !== undefined) k.add(plan.message.attach || ops.has('match_files') ? 'documents' : 'message');
  if (ops.has('check_files')) k.add('missing-documents');
  if (ops.has('judge')) k.add('judgment');
  if (plan.alert !== undefined) k.add('alert');
  if (plan.filing !== undefined) k.add('filing');
  if (plan.destination !== undefined || opts.effects === true) k.add('system-change');
  if (plan.followUp !== undefined || plan.wait !== undefined) k.add('follow-up');
  // a plan that only finds, counts or lists (its report the only thing it makes) is a list; a report beside another kind is that kind's
  if (k.size === 0) k.add('list');
  return GOAL_KINDS.filter((x) => k.has(x));
}

/** One kind's release: the blind set it passed (or why it is not released). */
export interface GoalKindRelease {
  readonly released: boolean;
  /** Why, in words: what it passed, or what it lacks. */
  readonly why: string;
  readonly set?: {
    readonly id: string;
    readonly version: string;
    readonly contentHash: string;
    readonly provenance: 'synthetic' | 'real';
    readonly labelledWith: 'blind' | 'construction';
  };
  readonly goals?: number;
  readonly passed?: number;
  readonly threshold?: number;
  readonly at?: string;
  readonly commit?: string;
}

export interface GoalReleases {
  readonly format: 'xo-goal-releases/1';
  readonly kinds: Readonly<Partial<Record<GoalKind, GoalKindRelease>>>;
}

/** The fewest goals of a kind its blind set must hold. */
export const GOAL_RELEASE_MIN_GOALS = 30;
/** The pass rate a kind must reach when the owner has not agreed another (evaluation/thresholds.json `goal-kinds/<kind>`). */
export const GOAL_RELEASE_DEFAULT_THRESHOLD = 0.9;

/** A release record as read from a file; problems (an unknown kind, a malformed entry) are named, and such entries are not released. */
export function readGoalReleases(json: unknown): { readonly releases: GoalReleases; readonly problems: readonly string[] } {
  const problems: string[] = [];
  const kinds: Partial<Record<GoalKind, GoalKindRelease>> = {};
  const o = json as { format?: unknown; kinds?: unknown } | null;
  if (o === null || typeof o !== 'object' || o.format !== 'xo-goal-releases/1')
    return { releases: { format: 'xo-goal-releases/1', kinds }, problems: ['not a goal release record (format "xo-goal-releases/1")'] };
  for (const [name, v] of Object.entries((o.kinds ?? {}) as Record<string, unknown>)) {
    if (!(GOAL_KINDS as readonly string[]).includes(name)) {
      problems.push(`“${name}” is not a kind of goal`);
      continue;
    }
    const e = v as Partial<GoalKindRelease> | null;
    if (e === null || typeof e !== 'object' || typeof e.released !== 'boolean' || typeof e.why !== 'string') {
      problems.push(`the release of “${name}” is malformed`);
      continue;
    }
    // a release must show what it rests on; one that does not is not a release
    const valid =
      !e.released ||
      (e.set?.provenance === 'real' &&
        e.set.labelledWith === 'blind' &&
        typeof e.goals === 'number' &&
        e.goals >= GOAL_RELEASE_MIN_GOALS &&
        typeof e.passed === 'number' &&
        typeof e.threshold === 'number' &&
        e.passed / e.goals >= e.threshold);
    if (!valid) problems.push(`the release of “${name}” does not rest on a passing blind set of ${GOAL_RELEASE_MIN_GOALS} real goals`);
    kinds[name as GoalKind] = valid
      ? (e as GoalKindRelease)
      : { ...(e as GoalKindRelease), released: false, why: 'its release record does not hold' };
  }
  return { releases: { format: 'xo-goal-releases/1', kinds }, problems };
}

/**
 * What one kind's results on a set make of its release: released only from a real, blind set with at least 30 goals of the kind,
 * passing the threshold; otherwise not, saying why.
 */
export function decideGoalRelease(r: {
  readonly kind: GoalKind;
  readonly goals: number;
  readonly passed: number;
  readonly threshold: number;
  readonly set: NonNullable<GoalKindRelease['set']>;
  readonly at: string;
  readonly commit?: string;
}): GoalKindRelease {
  const rate = r.goals === 0 ? 0 : r.passed / r.goals;
  const base = {
    set: r.set,
    goals: r.goals,
    passed: r.passed,
    threshold: r.threshold,
    at: r.at,
    ...(r.commit !== undefined ? { commit: r.commit } : {}),
  };
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const why =
    r.set.provenance !== 'real'
      ? 'its goals are synthetic: only real goals release a kind'
      : r.set.labelledWith !== 'blind'
        ? 'its goals were written alongside the planner: only a blind set releases a kind'
        : r.goals < GOAL_RELEASE_MIN_GOALS
          ? `only ${r.goals} of its goals are in the set; ${GOAL_RELEASE_MIN_GOALS} are needed`
          : rate < r.threshold
            ? `${r.passed} of ${r.goals} goals passed (${pct(rate)}); ${pct(r.threshold)} is needed`
            : undefined;
  return why === undefined
    ? { ...base, released: true, why: `${r.passed} of ${r.goals} blind goals passed (${pct(rate)}, ${pct(r.threshold)} needed)` }
    : { ...base, released: false, why };
}

export type GoalReleaseGate = 'off' | 'warn' | 'enforce';

/** Whether a design of these kinds may be used, under the instance's gate. */
export interface DesignRelease {
  readonly gate: GoalReleaseGate;
  readonly kinds: readonly { readonly kind: GoalKind; readonly released: boolean; readonly why: string }[];
  /** Every kind is released. */
  readonly released: boolean;
  /** It may be approved to run: released, or the gate does not refuse. */
  readonly approvable: boolean;
}

export function designRelease(kinds: readonly GoalKind[], releases: GoalReleases, gate: GoalReleaseGate): DesignRelease {
  const each = kinds.map((kind) => {
    const r = releases.kinds[kind];
    return {
      kind,
      released: r?.released === true,
      why: r?.why ?? 'no blind set of goals of this kind has been run',
    };
  });
  const released = each.every((k) => k.released);
  return { gate, kinds: each, released, approvable: released || gate !== 'enforce' };
}
