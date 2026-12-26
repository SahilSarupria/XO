/**
 * A lesson is worth more the longer the past it is held against. When a person corrects an answer or approves a rule, the same
 * question may have been answered the other way before, in rows nobody looked at one by one. This finds them. It changes nothing.
 */
import { sameAnswer } from './exam.js';
import type { Memory } from './memory.js';
import { decideByRules, type LearnedRule } from './rules.js';
import { truthOf, type Answer, type JudgedCase, type JudgmentStep } from './types.js';

export interface PastRun {
  readonly runId: string;
  readonly at: string;
  readonly steps: Readonly<Record<string, JudgmentStep>>;
  readonly cases: readonly JudgedCase[];
}
export interface PastAnswer {
  readonly runId: string;
  readonly at: string;
  readonly caseId: string;
  readonly step: string;
  readonly question: string;
  readonly row: number;
  readonly fields: Readonly<Record<string, string>>;
  readonly then: Answer;
  readonly now: Answer;
  /** What it disagrees with: an answer a person settled for the very same question, or a rule a person approved. */
  readonly because: { readonly kind: 'settled'; readonly at: string } | { readonly kind: 'rule'; readonly rule: string };
  /** Nobody had looked at it, or it went through with a whole run a person approved. */
  readonly was: 'not_looked_at' | 'approved_with_run';
}

const same = (a: Answer, b: Answer, into: readonly string[]): boolean => into.every((k) => sameAnswer(a[k] ?? '', b[k] ?? ''));

/**
 * Past answers that disagree with what the business stands behind now, newest first. An answer somebody looked at on its own is never
 * listed: it may have been right for that row. Neither is one in `left`, which a person said to leave.
 */
export function lookBack(
  runs: readonly PastRun[],
  memory: ReadonlyMap<string, Memory>,
  rules: readonly LearnedRule[],
  left: ReadonlySet<string> = new Set(),
): PastAnswer[] {
  const out: PastAnswer[] = [];
  for (const run of runs)
    for (const c of run.cases) {
      const shape = run.steps[c.step];
      if (shape === undefined || left.has(c.id) || (c.state !== 'open' && c.state !== 'approved')) continue;
      const then = truthOf(c) ?? c.answer;
      if (Object.keys(then).length === 0) continue;
      const base = {
        runId: run.runId,
        at: run.at,
        caseId: c.id,
        step: c.step,
        question: c.question,
        row: c.row,
        fields: c.fields,
        then,
        was: c.state === 'open' ? ('not_looked_at' as const) : ('approved_with_run' as const),
      };
      const had = memory.get(c.step)?.[c.question];
      if (had !== undefined) {
        // two whole-run approvals that differ say nothing about which row was wrong; an answer looked at on its own does
        if ((had.how !== 'approved' || c.state === 'open') && !same(then, had.answer, shape.into))
          out.push({ ...base, now: had.answer, because: { kind: 'settled', at: had.at } });
        continue;
      }
      if (shape.task !== 'classify') continue;
      const ruled = decideByRules(
        rules.filter((r) => r.step === c.step),
        shape.into,
        c,
      );
      if (ruled !== undefined && !same(then, ruled.answer, shape.into))
        out.push({ ...base, now: ruled.answer, because: { kind: 'rule', rule: ruled.rule } });
    }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.row - b.row);
}
