import type { XoManifest } from '@xo/types';
import { err, ok, type Result } from '@xo/types';
import type { DependencyError } from '@xo/errors';
import type { ManifestLookup } from './dependency-graph.js';
import type { ResolvedDependency, SkippedOptionalDependency } from './solver.js';
import { searchResolution, type SearchOptions } from './search.js';

export interface DependencyResolution {
  readonly root: XoManifest;
  readonly resolved: readonly ResolvedDependency[];
  readonly skippedOptional: readonly SkippedOptionalDependency[];
  /** X23: every resolved package's name, each after the packages it needs: the order to install them in. */
  readonly installOrder: readonly string[];
}

/**
 * The public entry point for `@xo/package-sdk`'s dependency resolver: given a root manifest and a `lookup` for every version of a
 * package name, one version of every package `root` needs, such that every range holds at once (required, satisfiable optional,
 * and peer-checked), or a specific, actionable error — which package, which conflicting ranges, or where a cycle closed.
 *
 * X23: it searches with backtracking (`search.ts`): when the highest version of one package rules out every version of another, an
 * earlier choice is revisited, so a graph that has a solution is solved. `buildDependencyGraph` and `solveDependencyGraph` remain
 * for callers that inspect the requirements in two phases; they choose greedily.
 */
export async function resolveDependencies(
  root: XoManifest,
  lookup: ManifestLookup,
  options: SearchOptions = {},
): Promise<Result<DependencyResolution, DependencyError>> {
  const found = await searchResolution(root, lookup, options);
  if (!found.ok) return err(found.error);
  return ok({ root, resolved: found.value.resolved, skippedOptional: found.value.skippedOptional, installOrder: found.value.installOrder });
}
