/**
 * ADR 0100 — a judgment step asks the business first and a model last. For each row: the answer a person stands behind for exactly
 * this question; else a rule a person approved; else the model, whose answer is a proposal until the run is approved. Only the rows
 * left over reach the model, and with no model at all the others are still decided.
 */
import { caseId, decideByRules, questionId, stepId, type JudgedCase, type JudgmentStep } from '@xo/judgments';
import type { ModelUse } from '@xo/decision-ledger';
import type { Judge } from '@xo/understanding';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { pricesFrom, modelUseOf } from '../learning/decisions.js';
import type { ModelJudgeAnswer } from '../goals/judge.js';
import { judgmentRecord, keepJudged, readMemory, readRules } from './store.js';

/** A row's document is kept with its judgment only when it is short enough to be asked again whole in an exam. */
export const KEPT_TEXT_CHARS = 12_000;

export function ownJudge(
  c: {
    readonly workspace: WorkspaceRecord;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env: Readonly<Record<string, string | undefined>>;
    /** The run to keep the answers with; absent for a preview, which keeps nothing. */
    readonly run?: { readonly runId: string; readonly workflowId: string };
  },
  /** The model, telling who answered each batch. */
  model: (onAnswer: (a: ModelJudgeAnswer) => void) => Judge,
): Judge {
  return async (r) => {
    const shape: JudgmentStep = {
      task: r.task,
      instruction: r.instruction,
      into: r.into,
      ...(r.labels !== undefined ? { labels: r.labels } : {}),
    };
    const step = stepId(shape);
    const memory = await readMemory(c, step);
    const rules = (await readRules(c)).filter((x) => x.state === 'approved' && x.step === step);
    const out = new Map<number, Record<string, string>>();
    const by = new Map<number, JudgedCase['by']>();
    const ask = [];
    for (const it of r.items) {
      const had = memory[questionId(step, it)];
      // an answer a person's erasure request took words out of is asked again
      if (had !== undefined && !Object.values(had.answer).some((v) => v.includes('[erased]'))) {
        out.set(it.key, { ...had.answer });
        by.set(it.key, { tier: 'memory' });
        continue;
      }
      const ruled = r.task === 'classify' ? decideByRules(rules, r.into, it) : undefined;
      if (ruled !== undefined) {
        out.set(it.key, ruled.answer);
        by.set(it.key, { tier: 'rule', rule: ruled.rule });
        continue;
      }
      ask.push(it);
    }
    const used = new Map<number, ModelUse>();
    if (ask.length > 0) {
      const prices = pricesFrom(c.env);
      const answers = await model((a) => {
        const use = modelUseOf([a.usage], prices);
        a.keys.forEach((k, n) => {
          by.set(k, { tier: 'model', provider: a.usage.provider, model: a.usage.model });
          // one call answers several rows: its cost is on the first of them, so it is counted once
          if (use !== undefined)
            used.set(k, n === 0 ? use : { ...use, calls: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, latencyMs: 0, bytesSent: 0 });
        });
      })({ ...r, items: ask });
      for (const [k, v] of answers) {
        // a classification is one of the labels, or no answer
        const kept = Object.fromEntries(
          Object.entries(v)
            .map(([col, x]) => [col, r.task === 'classify' ? (r.labels?.find((l) => l.toLowerCase() === x.trim().toLowerCase()) ?? '') : x])
            .filter(([, x]) => x !== ''),
        ) as Record<string, string>;
        if (Object.keys(kept).length > 0) out.set(k, kept);
      }
    }
    if (c.run !== undefined) {
      const at = new Date().toISOString();
      const run = c.run;
      const cases = r.items.map((it): JudgedCase => {
        const answer = out.get(it.key) ?? {};
        const who = Object.keys(answer).length > 0 ? by.get(it.key) : undefined;
        const long = (it.text?.length ?? 0) > KEPT_TEXT_CHARS;
        return {
          id: caseId(run.runId, step, it.key),
          step,
          question: questionId(step, it),
          row: it.key,
          fields: it.fields,
          ...(it.text !== undefined && !long ? { text: it.text } : {}),
          ...(long ? { textLeftOut: true as const } : {}),
          answer,
          ...(who !== undefined ? { by: who } : {}),
          state: 'open',
        };
      });
      await keepJudged(
        c,
        { ...run, step, shape, cases },
        cases.map((x) => judgmentRecord(x, at, used.get(x.row))),
      );
    }
    return out;
  };
}
