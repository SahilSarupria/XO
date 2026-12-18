/**
 * G2j — `GET /instance/goal-releases`: which kinds of goal this instance has released (each passed its own blind set of real goals),
 * what each rests on, and what the instance does with a design of a kind not yet released. Any signed-in person may read it: it holds
 * no customer data, only the set's id, version and hash, its counts and when it was run.
 */
import { GOAL_KINDS, GOAL_KIND_WORDS, GOAL_RELEASE_MIN_GOALS } from '@xo/understanding';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json } from '../http/types.js';
import { goalReleaseGate, loadGoalReleases } from '../goals/goal-release.js';

export function registerGoalReleaseRoutes(router: Router, env: Readonly<Record<string, string | undefined>>): void {
  router.get('/instance/goal-releases', async () => {
    try {
      const loaded = loadGoalReleases(env);
      return json(
        200,
        {
          gate: goalReleaseGate(env),
          source: (env['XO_GOAL_RELEASES'] ?? '').trim() !== '' ? 'operator' : 'shipped',
          minGoals: GOAL_RELEASE_MIN_GOALS,
          kinds: GOAL_KINDS.map((kind) => {
            const r = loaded.releases.kinds[kind];
            return {
              kind,
              words: GOAL_KIND_WORDS[kind],
              released: r?.released === true,
              why: r?.why ?? 'no blind set of goals of this kind has been run',
              ...(r?.goals !== undefined ? { goals: r.goals } : {}),
              ...(r?.passed !== undefined ? { passed: r.passed } : {}),
              ...(r?.threshold !== undefined ? { threshold: r.threshold } : {}),
              ...(r?.set !== undefined ? { set: r.set } : {}),
              ...(r?.at !== undefined ? { at: r.at } : {}),
            };
          }),
          problems: loaded.problems,
        },
        { 'cache-control': 'no-store' },
      );
    } catch (e) {
      return errorToResponse(e);
    }
  });
}
