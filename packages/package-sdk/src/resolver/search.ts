/**
 * X23 — the dependency resolver: one version of every package an XO needs, chosen so that every range every chosen package states
 * holds at once, found by search with backtracking (when the highest version of one package rules out every version of another, an
 * earlier choice is revisited), highest versions first, the same answer for the same inputs every time.
 *
 * - `required`: must be chosen, at a version inside every range stated for it.
 * - `optional`: chosen when some version fits; left out, and reported, when none does (and only then). When it is chosen anyway
 *   (another package requires it), its range must hold too.
 * - `peer`: never chosen for its own sake: something else must bring the package, at a version inside the peer range.
 * - A cycle (a package that, through the packages it needs, needs itself) is refused, naming it; when another choice of versions
 *   avoids it, that choice is taken.
 * - `constraints` are ranges from outside the XO being installed (the packages already installed that need some of the same
 *   packages), so installing one XO never breaks another.
 * - `only` restricts the versions to exactly those given (installing from a lock file); `prefer` tries those versions first (a
 *   lock file being renewed changes as little as it must).
 *
 * The search is bounded (`maxSteps`, default 20,000 choices): a graph that needs more is refused as too entangled, never left
 * running. Every lookup of a name happens once.
 */
import type { DependencyKind, XoManifest } from '@xo/types';
import { err, ok, type Result } from '@xo/types';
import { ErrorCode, DependencyError } from '@xo/errors';
import { compareSemVer, parseSemVer, satisfiesRange } from '../manifest/semver.js';
import type { ManifestLookup } from './dependency-graph.js';
import type { ResolvedDependency, SkippedOptionalDependency } from './solver.js';

export interface ExternalConstraint {
  /** Who states it (for the message): an installed package, `name@version`. */
  readonly requester: string;
  readonly name: string;
  readonly versionRange: string;
}

export interface SearchOptions {
  readonly constraints?: readonly ExternalConstraint[];
  readonly only?: ReadonlyMap<string, string>;
  readonly prefer?: ReadonlyMap<string, string>;
  readonly maxSteps?: number;
}

export interface SearchResult {
  readonly resolved: readonly ResolvedDependency[];
  readonly skippedOptional: readonly SkippedOptionalDependency[];
  /** Every resolved package's name, each after everything it needs: the order to install them in. */
  readonly installOrder: readonly string[];
}

interface Requirement {
  readonly requester: string;
  readonly name: string;
  readonly range: string;
  readonly kind: DependencyKind;
}

const DEFAULT_MAX_STEPS = 20_000;

class Exhausted extends Error {}

const fits = (version: string, range: string): boolean => {
  const r = satisfiesRange(version, range);
  return r.ok && r.value;
};

function requirementsOf(m: XoManifest): Requirement[] {
  return (m.dependencies ?? []).map((d) => ({ requester: `${m.name}@${m.version}`, name: d.name, range: d.versionRange, kind: d.kind }));
}

const describe = (name: string, reqs: readonly { requester: string; range: string }[]) =>
  reqs.map((r) => `"${r.requester.replace(/@[^@]*$/, '')}" requires "${name}@${r.range}"`).join(' and ');

/** The first cycle among the chosen packages (through required and optional needs), as a path, or undefined. */
function findCycle(selected: ReadonlyMap<string, XoManifest>): string[] | undefined {
  const state = new Map<string, 'open' | 'done'>();
  const path: string[] = [];
  const visit = (name: string): string[] | undefined => {
    state.set(name, 'open');
    path.push(name);
    const m = selected.get(name)!;
    for (const d of [...(m.dependencies ?? [])].sort((a, b) => a.name.localeCompare(b.name))) {
      if (d.kind === 'peer' || !selected.has(d.name)) continue;
      const s = state.get(d.name);
      if (s === 'open') return [...path.slice(path.indexOf(d.name)), d.name];
      if (s === undefined) {
        const found = visit(d.name);
        if (found !== undefined) return found;
      }
    }
    path.pop();
    state.set(name, 'done');
    return undefined;
  };
  for (const name of [...selected.keys()].sort()) {
    if (state.get(name) !== undefined) continue;
    const found = visit(name);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** Dependencies before the packages that need them; among equals, by name. */
function installOrderOf(selected: ReadonlyMap<string, XoManifest>, rootName: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const m = selected.get(name)!;
    for (const d of [...(m.dependencies ?? [])].sort((a, b) => a.name.localeCompare(b.name)))
      if (d.kind !== 'peer' && selected.has(d.name)) visit(d.name);
    out.push(name);
  };
  for (const name of [...selected.keys()].sort()) visit(name);
  return out.filter((n) => n !== rootName);
}

export async function searchResolution(
  root: XoManifest,
  lookup: ManifestLookup,
  options: SearchOptions = {},
): Promise<Result<SearchResult, DependencyError>> {
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const external = options.constraints ?? [];
  const pools = new Map<string, readonly XoManifest[]>();
  const failures: DependencyError[] = [];
  let steps = 0;

  async function pool(name: string): Promise<readonly XoManifest[]> {
    const cached = pools.get(name);
    if (cached !== undefined) return cached;
    const all = (await lookup(name)).filter((m) => m.name === name && parseSemVer(m.version).ok);
    // one manifest per version, highest first
    const byVersion = new Map<string, XoManifest>();
    for (const m of all) if (!byVersion.has(m.version)) byVersion.set(m.version, m);
    const sorted = [...byVersion.values()].sort((a, b) => {
      const pa = parseSemVer(a.version);
      const pb = parseSemVer(b.version);
      return pa.ok && pb.ok ? compareSemVer(pb.value, pa.value) : 0;
    });
    pools.set(name, sorted);
    return sorted;
  }

  const fail = (e: DependencyError): undefined => {
    failures.push(e);
    return undefined;
  };

  /** Ranges stated for `name` by the chosen packages and from outside. */
  const rangesFor = (name: string, queue: readonly Requirement[]) => [
    ...queue.filter((r) => r.name === name).map((r) => ({ requester: r.requester, range: r.range })),
    ...external.filter((c) => c.name === name).map((c) => ({ requester: c.requester, range: c.versionRange })),
  ];

  function finalCheck(selected: ReadonlyMap<string, XoManifest>, queue: readonly Requirement[]): Map<string, XoManifest> | undefined {
    for (const r of queue) {
      if (r.kind !== 'peer') continue;
      const chosen = selected.get(r.name);
      if (chosen === undefined)
        return fail(
          new DependencyError(
            ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
            `Peer dependency "${r.name}" (required by "${r.requester.replace(/@[^@]*$/, '')}" at range "${r.range}") is not resolved by any required or optional dependency`,
          ),
        );
      if (!fits(chosen.version, r.range))
        return fail(
          new DependencyError(
            ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
            `Peer dependency "${r.name}"@${chosen.version} (resolved via another dependency) does not satisfy "${r.requester.replace(/@[^@]*$/, '')}"'s peer requirement "${r.range}"`,
          ),
        );
    }
    return new Map(selected);
  }

  async function step(
    selected: ReadonlyMap<string, XoManifest>,
    queue: readonly Requirement[],
    from: number,
  ): Promise<Map<string, XoManifest> | undefined> {
    if (++steps > maxSteps) throw new Exhausted();
    let index = from;
    for (; index < queue.length; index++) {
      const r = queue[index]!;
      if (r.kind === 'peer') continue;
      const chosen = selected.get(r.name);
      if (chosen === undefined) break;
      if (!fits(chosen.version, r.range))
        return fail(
          new DependencyError(
            ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
            `No available version of "${r.name}" satisfies every requirement: ${describe(r.name, rangesFor(r.name, queue))} (chosen: ${chosen.version})`,
          ),
        );
    }
    if (index >= queue.length) return finalCheck(selected, queue);

    const r = queue[index]!;
    const all = await pool(r.name);
    const only = options.only?.get(r.name);
    const candidates = options.only !== undefined ? all.filter((m) => m.version === only) : all;
    const ranges = rangesFor(r.name, queue);
    const viable = candidates.filter((m) => ranges.every((x) => fits(m.version, x.range)));
    const preferred = options.prefer?.get(r.name);
    if (preferred !== undefined) viable.sort((a, b) => (a.version === preferred ? -1 : b.version === preferred ? 1 : 0));

    if (viable.length === 0) {
      if (r.kind === 'optional') return step(selected, queue, index + 1);
      if (all.length === 0)
        return fail(
          new DependencyError(
            ErrorCode.PACKAGE_DEPENDENCY_UNRESOLVED,
            `No package named "${r.name}" could be found (requested by: ${describe(r.name, ranges)})`,
          ),
        );
      if (options.only !== undefined && candidates.length === 0)
        return fail(
          new DependencyError(
            ErrorCode.PACKAGE_LOCKFILE_STALE,
            only === undefined
              ? `"${r.name}" is needed but the lock file does not name it`
              : `"${r.name}@${only}", named by the lock file, is not available`,
          ),
        );
      return fail(
        new DependencyError(
          ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
          `No available version of "${r.name}" satisfies every requirement: ${describe(r.name, ranges)}`,
        ),
      );
    }

    for (const m of viable) {
      // what this version needs must hold for what is already chosen
      const clash = (m.dependencies ?? []).find((d) => {
        const chosen = selected.get(d.name);
        return chosen !== undefined && !fits(chosen.version, d.versionRange);
      });
      if (clash !== undefined) {
        const chosen = selected.get(clash.name)!;
        fail(
          new DependencyError(
            ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
            `No available version of "${clash.name}" satisfies every requirement: "${m.name}"@${m.version} requires "${clash.name}@${clash.versionRange}" but "${clash.name}"@${chosen.version} is needed by another`,
          ),
        );
        continue;
      }
      const next = new Map(selected);
      next.set(m.name, m);
      const cycle = findCycle(next);
      if (cycle !== undefined) {
        fail(new DependencyError(ErrorCode.PACKAGE_DEPENDENCY_CYCLE, `Dependency cycle detected: ${cycle.join(' -> ')}`));
        continue;
      }
      const solved = await step(next, [...queue, ...requirementsOf(m)], index + 1);
      if (solved !== undefined) return solved;
    }
    // an optional package whose every version led nowhere is left out
    if (r.kind === 'optional') return step(selected, queue, index + 1);
    return undefined;
  }

  // the root's own version must hold for what is installed already
  const rootRanges = external.filter((c) => c.name === root.name);
  const breaks = rootRanges.find((c) => !fits(root.version, c.versionRange));
  if (breaks !== undefined)
    return err(
      new DependencyError(
        ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
        `"${root.name}"@${root.version} does not satisfy "${breaks.requester.replace(/@[^@]*$/, '')}"'s requirement "${root.name}@${breaks.versionRange}"`,
      ),
    );
  const start = new Map([[root.name, root]]);
  const selfCycle = findCycle(start);
  if (selfCycle !== undefined)
    return err(new DependencyError(ErrorCode.PACKAGE_DEPENDENCY_CYCLE, `Dependency cycle detected: ${selfCycle.join(' -> ')}`));

  let solved: Map<string, XoManifest> | undefined;
  try {
    solved = await step(start, requirementsOf(root), 0);
  } catch (e) {
    if (!(e instanceof Exhausted)) throw e;
    return err(
      new DependencyError(
        ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
        `The dependencies of "${root.name}"@${root.version} are too entangled to resolve within ${maxSteps} choices`,
      ),
    );
  }
  if (solved === undefined) {
    return err(
      failures[0] ??
        new DependencyError(
          ErrorCode.PACKAGE_DEPENDENCY_CONFLICT,
          `The dependencies of "${root.name}"@${root.version} cannot be satisfied`,
        ),
    );
  }

  const resolved = [...solved.values()]
    .filter((m) => m.name !== root.name)
    .map((m) => ({ name: m.name, version: m.version, manifest: m }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const skipped: SkippedOptionalDependency[] = [];
  for (const m of solved.values())
    for (const d of m.dependencies ?? []) {
      if (d.kind !== 'optional' || solved.has(d.name)) continue;
      const known = pools.get(d.name) ?? [];
      skipped.push({
        name: d.name,
        versionRange: d.versionRange,
        requestedBy: m.name,
        reason:
          known.length === 0
            ? `no package named "${d.name}" is available`
            : `no available version of "${d.name}" satisfies every requested range`,
      });
    }
  return ok({
    resolved,
    skippedOptional: skipped.sort((a, b) => a.name.localeCompare(b.name) || a.requestedBy.localeCompare(b.requestedBy)),
    installOrder: installOrderOf(solved, root.name),
  });
}
