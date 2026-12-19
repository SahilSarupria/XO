/**
 * V6 — try an organisation rule on past work before switching it on, and read every rule in plain words.
 *
 * A rule is checked, exactly as it would be at run time (`policyStops`), against the rows of every run of the last month (by
 * default) of every workflow built from a goal: for each capability step the rule applies to, the rows the step worked on (a
 * change: the rows it prepared a change for; a decision or a read: every row it read). The result names, per workflow, what the
 * rule would have stopped and what it could not have checked (a fact missing: it fails closed, so those rows would stop too).
 * Nothing is changed and nothing is stated: the rule is not in force until a manager states it.
 */
import { describeExpression } from '@xo/capability-layer';
import type { CapabilityUse } from '@xo/capability-registry';
import { readCapabilityRun } from '../capabilities/operations.js';
import { listRunBatches, type PlanContext } from '../goals/operations.js';
import { describeApplies, factsOfRow, policyStops, type Policy, type PolicyInput } from './policies.js';

/** A rule as a person reads it: "XO does not use “Create quote” when claims last year is more than 3, because …". */
export function policyInWords(p: PolicyInput): string {
  let when: string;
  try {
    when = describeExpression(p.when);
  } catch {
    when = p.when;
  }
  const span =
    p.from !== undefined && p.until !== undefined
      ? ` from ${p.from} to ${p.until}`
      : p.from !== undefined
        ? ` from ${p.from}`
        : p.until !== undefined
          ? ` until ${p.until}`
          : '';
  const first = p.order !== undefined ? ` (applied ${p.order === 1 ? 'first' : `in place ${p.order}`})` : '';
  if (p.effect === 'review')
    return `A person checks it before XO does ${describeApplies(p.applies).replace(/^decide or do /, '')} when ${when}${span}, because ${p.because}${first}.`;
  return `XO does not ${describeApplies(p.applies)} when ${when}${span}, because ${p.because}${first}.`;
}

export interface SimulatedWorkflow {
  readonly workflowId: string;
  readonly name: string;
  readonly runs: number;
  /** Rows the rule was checked against (a row counted once per step it applies to). */
  readonly checked: number;
  readonly wouldStop: number;
  /** V10: rows a review rule would have sent to a person. */
  readonly wouldReview: number;
  /** A fact the rule names was missing: the rule fails closed, so these would stop too (or go to a person, for a review rule). */
  readonly couldNotCheck: number;
  /** Up to 20 examples: the run, the row as its record names it, the step, and what would have happened. */
  readonly examples: readonly {
    readonly runId: string;
    readonly at: string;
    readonly row: string;
    readonly step: string;
    readonly outcome: 'would stop' | 'would go to a person' | 'could not check';
    readonly why?: string;
  }[];
}

export interface Simulation {
  readonly rule: string;
  readonly since: string;
  readonly workflows: readonly SimulatedWorkflow[];
  readonly totals: {
    readonly runs: number;
    readonly checked: number;
    readonly wouldStop: number;
    readonly wouldReview: number;
    readonly couldNotCheck: number;
  };
}

export async function simulatePolicy(
  c: PlanContext,
  input: PolicyInput,
  workflows: readonly {
    readonly workflowId: string;
    readonly name: string;
    readonly trace: { readonly capabilities?: { readonly uses: readonly CapabilityUse[] } };
  }[],
  familyOf: (capability: string) => string,
  opts: { readonly now?: Date; readonly days?: number } = {},
): Promise<Simulation> {
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - (opts.days ?? 30) * 86_400_000).toISOString();
  // checked as if in force on the day each run worked on (its "as of"), whatever dates the rule will carry
  const rule: Policy = {
    name: input.name,
    effect: input.effect,
    applies: input.applies,
    when: input.when,
    because: input.because,
    policyId: 'simulated',
    statedAt: now.toISOString(),
    basis: 'simulation',
  };
  const out: SimulatedWorkflow[] = [];
  for (const wf of workflows) {
    const uses = (wf.trace.capabilities?.uses ?? []).filter((u) => {
      const t = { capability: u.capability, family: familyOf(u.capability) };
      return (
        input.applies.kind === 'any' ||
        (input.applies.kind === 'family' ? input.applies.id === t.family : input.applies.id === t.capability)
      );
    });
    if (uses.length === 0) continue;
    const batches = await listRunBatches(c, wf.workflowId, since);
    let checked = 0;
    let wouldStop = 0;
    let wouldReview = 0;
    let couldNotCheck = 0;
    const examples: SimulatedWorkflow['examples'][number][] = [];
    for (const b of batches) {
      const run = await readCapabilityRun(c, wf.workflowId, b.runId);
      for (const u of uses) {
        const rows =
          u.kind === 'effect'
            ? [...new Set((run.prepared ?? []).filter((p) => p.use === u.id && p.row !== undefined).map((p) => p.row!))]
            : b.batch.items.map((_, k) => k).slice(0, 5000);
        for (const k of rows) {
          const item = b.batch.items[k];
          if (item === undefined) continue;
          checked++;
          const values = { ...item.values, ...(run.added[String(k)] ?? {}) };
          const stop = policyStops([rule], { capability: u.capability, family: familyOf(u.capability) }, factsOfRow(values), b.asOf);
          if (stop === undefined) continue;
          const unchecked = stop.outcome === 'undetermined' || /could not be checked/.test(stop.why);
          if (unchecked) couldNotCheck++;
          else if (stop.outcome === 'prohibited') wouldStop++;
          else wouldReview++;
          if (examples.length < 20)
            examples.push({
              runId: b.runId,
              at: b.at,
              row: item.label,
              step: u.title,
              outcome: unchecked ? 'could not check' : stop.outcome === 'prohibited' ? 'would stop' : 'would go to a person',
              ...(unchecked ? { why: stop.why.replace(/^the organisation’s rule “[^”]*”/, 'the rule') } : {}),
            });
        }
      }
    }
    out.push({ workflowId: wf.workflowId, name: wf.name, runs: batches.length, checked, wouldStop, wouldReview, couldNotCheck, examples });
  }
  const hit = (w: SimulatedWorkflow) => w.wouldStop + w.wouldReview + w.couldNotCheck;
  out.sort((a, b) => hit(b) - hit(a) || a.name.localeCompare(b.name));
  return {
    rule: policyInWords(input),
    since,
    workflows: out,
    totals: {
      runs: out.reduce((n, w) => n + w.runs, 0),
      checked: out.reduce((n, w) => n + w.checked, 0),
      wouldStop: out.reduce((n, w) => n + w.wouldStop, 0),
      wouldReview: out.reduce((n, w) => n + w.wouldReview, 0),
      couldNotCheck: out.reduce((n, w) => n + w.couldNotCheck, 0),
    },
  };
}
