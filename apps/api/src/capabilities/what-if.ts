/**
 * RT8 — what-if replay: the decisions XO made in past runs, decided again, and every one that would come out differently.
 *
 * For each workflow built from a goal that decides with an installed XO, over the runs of the last `days`: every row's decision is
 * made again, as it was made then (the same row, the same facts, the run's own "as of" date), but with what is known now — the
 * organisation's rules as they stand today, and the XO at the version given (`candidate`, a package not yet installed or another
 * installed version) or else at the version the workflow uses. What the run recorded is the "before"; nothing is re-run, sent or
 * changed. Each change says why: the new version, or the rules since.
 *
 * A model-run judgment is not replayed (that would call a model): it is listed for a person to check, with how many rows it had.
 */
import type { CapabilityUse } from '@xo/capability-registry';
import { decide, installedVersion, type LoadedPackage } from './packages.js';
import { inputsOf, readCapabilityRun, readExplanations } from './operations.js';
import { listRunBatches, type PlanContext } from '../goals/operations.js';
import type { Policy } from '../organisation/policies.js';

export interface ReplayedChange {
  readonly workflowId: string;
  readonly workflow: string;
  readonly runId: string;
  readonly at: string;
  readonly row: string;
  readonly step: string;
  readonly before: Readonly<Record<string, string>>;
  readonly after: Readonly<Record<string, string>>;
  /** `version`: the XO at the new version decides it differently; `rules`: the organisation's rules since change it. */
  readonly because: 'version' | 'rules' | 'both';
}

export interface WhatIfReport {
  readonly since: string;
  readonly version?: { readonly name: string; readonly version: string };
  readonly totals: {
    readonly runs: number;
    readonly decisions: number;
    readonly same: number;
    readonly changed: number;
    readonly newlyWithheld: number;
    readonly noLongerWithheld: number;
  };
  readonly workflows: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly runs: number;
    readonly decisions: number;
    readonly changed: number;
  }[];
  /** Every change, newest run first, up to `limit`; `more` says how many past it. */
  readonly changes: readonly ReplayedChange[];
  readonly more: number;
  /** Steps judged by a model, which are not replayed, with how many rows they had. */
  readonly notReplayed: readonly { readonly workflow: string; readonly step: string; readonly rows: number; readonly why: string }[];
}

type Wf = {
  readonly workflowId: string;
  readonly name: string;
  readonly trace: { readonly capabilities?: { readonly uses: readonly CapabilityUse[] } };
};

const shown = (o: Readonly<Record<string, string>>) =>
  Object.fromEntries(Object.entries(o).filter(([k, v]) => k !== 'Decided by' && v !== ''));
const key = (o: Readonly<Record<string, string>>) => JSON.stringify(Object.entries(o).sort());

export async function whatIf(
  c: PlanContext,
  workflows: readonly Wf[],
  policies: readonly Policy[],
  opts: { readonly candidate?: LoadedPackage; readonly days?: number; readonly now?: Date; readonly limit?: number } = {},
): Promise<WhatIfReport> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.days ?? 30) * 86_400_000).toISOString();
  const limit = Math.min(Math.max(opts.limit ?? 2000, 1), 10_000);
  const changes: ReplayedChange[] = [];
  let more = 0;
  let runsN = 0;
  let decisionsN = 0;
  let sameN = 0;
  let newlyWithheld = 0;
  let noLongerWithheld = 0;
  const perWorkflow: { workflowId: string; name: string; runs: number; decisions: number; changed: number }[] = [];
  const notReplayed: { workflow: string; step: string; rows: number; why: string }[] = [];
  const loaded = new Map<string, LoadedPackage | undefined>();
  const versionOf = async (name: string, version: string) => {
    const k = `${name}@${version}`;
    if (!loaded.has(k)) loaded.set(k, await installedVersion(c, name, version));
    return loaded.get(k);
  };

  for (const wf of workflows) {
    const uses = (wf.trace.capabilities?.uses ?? []).filter((u) => u.means.package !== undefined);
    if (uses.length === 0) continue;
    // a candidate is about one package: workflows deciding with others are left out of a version replay
    if (opts.candidate !== undefined && !uses.some((u) => u.means.package!.name === opts.candidate!.name)) continue;
    const batches = await listRunBatches(c, wf.workflowId, since, 500);
    const mine = { workflowId: wf.workflowId, name: wf.name, runs: batches.length, decisions: 0, changed: 0 };
    runsN += batches.length;
    for (const b of batches) {
      const run = await readCapabilityRun(c, wf.workflowId, b.runId);
      const explained = new Map(
        (await readExplanations(c, wf.workflowId, b.runId, { from: 0, limit: 100_000 }).catch(() => [])).map((e) => [
          `${e.row}:${e.use}`,
          e,
        ]),
      );
      for (const u of uses) {
        const ref = u.means.package!;
        const pinned = await versionOf(ref.name, ref.version);
        const isTree = (p: LoadedPackage | undefined) => p?.trees.some((t) => t.id === ref.tree) === true;
        const target = opts.candidate !== undefined && opts.candidate.name === ref.name ? opts.candidate : pinned;
        if (!isTree(target) || !isTree(pinned)) {
          const judged =
            target?.judgments.some((j) => j.id === ref.tree) === true || pinned?.judgments.some((j) => j.id === ref.tree) === true;
          const why = judged
            ? 'judged by a model: not replayed, since that would call a model'
            : pinned === undefined
              ? `${ref.name}@${ref.version} is no longer installed`
              : `the decision “${ref.tree}” is not in ${target?.version ?? 'that version'}`;
          const had = notReplayed.find((n) => n.workflow === wf.name && n.step === u.title);
          if (had !== undefined) had.rows += b.batch.items.length;
          else notReplayed.push({ workflow: wf.name, step: u.title, rows: b.batch.items.length, why });
          continue;
        }
        const own = new Set(Object.values(u.outputs));
        for (let k = 0; k < b.batch.items.length; k++) {
          const item = b.batch.items[k]!;
          const recorded = explained.get(`${k}:${u.id}`);
          const cols = run.added[String(k)] ?? {};
          // what the run recorded: its explanation where kept, else the columns it wrote
          const beforeGiven =
            recorded !== undefined
              ? recorded.withheld === undefined && recorded.decided
              : !/^(?:withheld by |for a person: |not decided: )/.test(cols[u.outputs['Decided by'] ?? ''] ?? '');
          const before =
            recorded !== undefined
              ? beforeGiven
                ? shown(recorded.answer)
                : { withheld: recorded.withheld ?? 'not decided' }
              : beforeGiven
                ? shown(Object.fromEntries(Object.entries(u.outputs).map(([out, col]) => [out, cols[col] ?? ''])))
                : { withheld: cols[u.outputs['Decided by'] ?? ''] ?? 'not decided' };
          // the same row, the same facts, the run's own date; this step's answers left out, so it never reads its own
          const values = Object.fromEntries(Object.entries({ ...item.values, ...cols }).filter(([h]) => !own.has(h)));
          const inputs = inputsOf(u, values, b.asOf);
          const o = { policies, row: values, today: b.asOf };
          const r = decide(target!, ref.tree, inputs, o);
          const afterGiven = r.withheld === undefined && r.decided;
          const after = afterGiven ? shown(r.outputs) : { withheld: r.withheld ?? 'not decided' };
          decisionsN++;
          mine.decisions++;
          if (key(before) === key(after)) {
            sameN++;
            continue;
          }
          if (beforeGiven && !afterGiven) newlyWithheld++;
          if (!beforeGiven && afterGiven) noLongerWithheld++;
          mine.changed++;
          // why: with the version it used, under today's rules, would it still be what it was?
          let because: ReplayedChange['because'] = 'rules';
          if (target !== pinned) {
            const p = decide(pinned!, ref.tree, inputs, o);
            const pinnedNow = p.withheld === undefined && p.decided ? shown(p.outputs) : { withheld: p.withheld ?? 'not decided' };
            because = key(pinnedNow) === key(before) ? 'version' : key(pinnedNow) === key(after) ? 'rules' : 'both';
          }
          if (changes.length < limit)
            changes.push({
              workflowId: wf.workflowId,
              workflow: wf.name,
              runId: b.runId,
              at: b.at,
              row: item.label,
              step: u.title,
              before,
              after,
              because,
            });
          else more++;
        }
      }
    }
    perWorkflow.push(mine);
  }
  changes.sort((a, b) => b.at.localeCompare(a.at) || a.row.localeCompare(b.row));
  return {
    since,
    ...(opts.candidate !== undefined ? { version: { name: opts.candidate.name, version: opts.candidate.version } } : {}),
    totals: {
      runs: runsN,
      decisions: decisionsN,
      same: sameN,
      changed: decisionsN - sameN,
      newlyWithheld,
      noLongerWithheld,
    },
    workflows: perWorkflow.sort((a, b) => b.changed - a.changed || a.name.localeCompare(b.name)),
    changes,
    more,
    notReplayed,
  };
}
