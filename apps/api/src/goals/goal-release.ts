/**
 * G2j — the release gate for kinds of goal, in this instance. The release record (`XO_GOAL_RELEASES`, by default the one shipped with
 * this build, `apps/api/goal-releases.json`) says which kinds of goal have passed their own blind set of real goals; `XO_GOAL_RELEASE_GATE`
 * says what happens to a design of a kind that has not: `warn` (the default) lets it be approved and says so on the design, `enforce`
 * refuses its approval, `off` does not check. A record that cannot be read releases nothing, and says why.
 */
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  designRelease,
  goalKindsOf,
  readGoalReleases,
  type AnyBoundPlan,
  type DesignRelease,
  type GoalKind,
  type GoalReleaseGate,
  type GoalReleases,
} from '@xo/understanding';

const SHIPPED = fileURLToPath(new URL('../../goal-releases.json', import.meta.url));

export function goalReleaseGate(env: Readonly<Record<string, string | undefined>>): GoalReleaseGate {
  const v = (env['XO_GOAL_RELEASE_GATE'] ?? '').trim();
  return v === 'off' || v === 'enforce' ? v : 'warn';
}

export interface LoadedReleases {
  readonly path: string;
  readonly releases: GoalReleases;
  readonly problems: readonly string[];
}

let cached: { key: string; loaded: LoadedReleases } | undefined;

/** The instance's release record, read again when the file changes. */
export function loadGoalReleases(env: Readonly<Record<string, string | undefined>>): LoadedReleases {
  const path = (env['XO_GOAL_RELEASES'] ?? '').trim() || SHIPPED;
  let key = path;
  try {
    const st = statSync(path);
    key = `${path}\0${st.mtimeMs}\0${st.size}`;
  } catch {
    key = `${path}\0missing`;
  }
  if (cached?.key === key) return cached.loaded;
  let loaded: LoadedReleases;
  try {
    const r = readGoalReleases(JSON.parse(readFileSync(path, 'utf8')));
    loaded = { path, ...r };
  } catch (e) {
    loaded = {
      path,
      releases: { format: 'xo-goal-releases/1', kinds: {} },
      problems: [
        `the release record could not be read (${e instanceof Error ? e.message.slice(0, 160) : 'unreadable'}): no kind is released`,
      ],
    };
  }
  cached = { key, loaded };
  return loaded;
}

/** Whether a design of these kinds is released, and whether it may be approved, in this instance. */
export function releaseFor(kinds: readonly GoalKind[], env: Readonly<Record<string, string | undefined>>): DesignRelease {
  return designRelease(kinds, loadGoalReleases(env).releases, goalReleaseGate(env));
}

/**
 * The kinds of goal a design is: read from the plan it binds (its steps, and whether it changes another system through a connected
 * capability); a design XO composed from a procedure or a request flow, not planned from a goal's steps, is `composed`.
 */
export function kindsOfDesign(trace: {
  readonly kind: string;
  readonly plan?: AnyBoundPlan;
  readonly capabilities?: { readonly uses: readonly { readonly kind: string }[] };
}): GoalKind[] {
  if (trace.kind !== 'plan' || trace.plan === undefined || trace.plan.version !== 'xo.goal-plan.v2') return ['composed'];
  return goalKindsOf(trace.plan, { effects: (trace.capabilities?.uses ?? []).some((u) => u.kind === 'effect') });
}
