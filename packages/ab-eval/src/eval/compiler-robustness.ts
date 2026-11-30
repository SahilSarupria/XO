import type { ModelProvider } from '@xo/ai-core';
import { evaluateTree, type DecisionTree } from '@xo/capability-layer';
import { extendWithModel, extractProgram, segmentPolicyText, synthesizePolicyArtifacts, type ClauseModel } from '@xo/compiler';
import { generateEvalTasks } from '../scenario/freight/generate.js';
import { MANUAL_VARIANTS, variantManualMarkdown } from '../scenario/freight/manual-variants.js';
import { FREIGHT_TREE } from '../scenario/freight/gold-xo.js';
import { manualMarkdown } from '../scenario/freight/rules.js';
import { scoreTask } from './scoring.js';
import { bindFacts } from './bind-facts.js';

export type ExtractionMode = 'pattern' | 'model-assisted';

export interface RobustnessRow {
  readonly manual: string;
  readonly mode: ExtractionMode;
  /** sentences the compiler judged to state a decision rule */
  readonly decisionSentences: number;
  /** of those, understood (by the pattern extractor, plus clauses a model proposed that passed the deterministic checks) */
  readonly recognized: number;
  readonly acceptedFromModel: number;
  /** sentences the model said state no rule, closed by a person confirming it (`confirmNoRule`), as the review step does */
  readonly confirmedNoRule: number;
  readonly openForReview: number;
  readonly treeBuilt: boolean;
  readonly inputs: number;
  readonly goldInputs: number;
  /** approvals held because a rule is still unrecognised */
  readonly approvalsHeld: boolean;
  /** with PERFECT structured facts (no model reading text), claims the compiled tree decides exactly as the oracle does */
  readonly agreement: { readonly pass: number; readonly total: number };
}

/** Adapts a model provider to the compiler's clause-model port (prompt in, text out). */
export function providerClauseModel(provider: ModelProvider, model: string): ClauseModel {
  return async (prompt) => {
    const r = await provider.complete({ model, messages: [{ role: 'user', content: prompt }], maxOutputTokens: 1200, temperature: 0 });
    return r.text;
  };
}

async function compileOne(text: string, title: string, mode: ExtractionMode, model: ClauseModel | undefined, confirmNoRule: boolean) {
  const entries = segmentPolicyText(text).map((e, index) => ({ ...e, index }));
  const patterns = extractProgram(entries, title);
  let extraction = patterns;
  let accepted = 0;
  let confirmed = 0;
  if (mode === 'model-assisted' && model !== undefined) {
    const ext = await extendWithModel(patterns, model, entries);
    extraction = ext.extraction;
    accepted = ext.accepted;
    if (confirmNoRule) {
      // the review step: a person confirms each sentence the model said states no rule (a ledger rejection), which closes it
      const noRule = new Set(
        ext.review.filter((r) => r.reasons.some((x) => /not to state a decision rule/.test(x))).map((r) => r.sentence),
      );
      confirmed = noRule.size;
      extraction = { ...extraction, unrecognized: extraction.unrecognized.filter((u) => !noRule.has(u.sentence)) };
    }
  }
  const policy = synthesizePolicyArtifacts([{ text, title, sourcePath: 'manual.md' }], { extraction });
  return { policy, extraction, accepted, patterns, confirmed };
}

/**
 * Does the compiler still work when the same rules are written differently? Compiles the original manual and each rewritten variant
 * (same rules, different wording and structure) and, for each, scores the compiled decision tree against the unchanged oracle with
 * perfect structured facts. Pattern mode needs no model. Model-assisted mode lets a model propose clauses the patterns did not
 * recognise; every proposal is still checked deterministically before it is used (see the compiler's model-extract.ts).
 */
export async function compilerRobustness(
  opts: { readonly mode?: ExtractionMode; readonly model?: ClauseModel; readonly confirmNoRule?: boolean } = {},
): Promise<RobustnessRow[]> {
  const mode = opts.mode ?? 'pattern';
  const tasks = [...generateEvalTasks(undefined, 'standard'), ...generateEvalTasks(4242, 'variant'), ...generateEvalTasks(9001, 'variant')];
  const manuals = [
    { id: 'original', title: 'Claims Desk Manual (original)', text: manualMarkdown() },
    ...MANUAL_VARIANTS.map((v) => ({ id: v.id, title: v.title, text: variantManualMarkdown(v) })),
  ];
  const rows: RobustnessRow[] = [];
  for (const m of manuals) {
    const { policy, extraction, accepted, confirmed } = await compileOne(m.text, m.title, mode, opts.model, opts.confirmNoRule === true);
    const tree = ((policy.trees ?? []) as unknown as DecisionTree[])[0];
    let pass = 0;
    if (tree !== undefined)
      for (const t of tasks) {
        const b = bindFacts(tree.inputs, FREIGHT_TREE.inputs, t.statedFacts);
        const r = evaluateTree(tree, b.facts);
        // the compiled tree names its amount output from the document's own words (or amount_usd when the document gave none)
        const amount = r.ok ? r.output[policy.program.amountField ?? 'payout_usd'] : undefined;
        if (
          r.ok &&
          scoreTask(t, {
            decision: String(r.output['decision']),
            payout_usd: Number(amount ?? 0),
            escalation_target: (r.output['escalation_target'] as string | null | undefined) ?? null,
          }).pass
        )
          pass++;
      }
    rows.push({
      manual: m.id,
      mode,
      decisionSentences: policy.review.decisionSentences,
      recognized: policy.review.recognizedSentences,
      acceptedFromModel: accepted,
      confirmedNoRule: confirmed,
      openForReview: extraction.unrecognized.length,
      treeBuilt: tree !== undefined,
      inputs: tree?.inputs.length ?? 0,
      goldInputs: FREIGHT_TREE.inputs.length,
      approvalsHeld: extraction.unrecognized.length > 0,
      agreement: { pass, total: tasks.length },
    });
  }
  return rows;
}

export function robustnessMarkdown(rows: readonly RobustnessRow[]): string {
  const L = [
    '| manual | extraction | decision sentences | understood | model-proposed (accepted) | open for review | tree | inputs (gold) | oracle agreement, perfect facts |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const r of rows)
    L.push(
      `| ${r.manual} | ${r.mode} | ${r.decisionSentences} | ${r.recognized} | ${r.acceptedFromModel} | ${r.openForReview} | ${r.treeBuilt ? 'built' : 'none'} | ${r.inputs} (${r.goldInputs}) | ${r.agreement.pass}/${r.agreement.total} |`,
    );
  return L.join('\n');
}
