import { evaluateTree, type DecisionTree } from '@xo/capability-layer';
import { extendWithModel, extractProgram, segmentPolicyText, synthesizePolicyArtifacts, type ClauseModel } from '@xo/compiler';
import { bindFacts } from '../../eval/bind-facts.js';
import { generateReconDataset } from './generate.js';
import { classifyPayment, RECON_FACT_INPUTS, RECON_MANUAL_MD } from './rules.js';

export interface ReconCompileReport {
  readonly mode: 'pattern' | 'model-assisted';
  readonly decisionSentences: number;
  readonly recognized: number;
  readonly acceptedFromModel: number;
  readonly confirmedNoRule: number;
  readonly openForReview: number;
  readonly treeBuilt: boolean;
  readonly inputs: number;
  /** compiled tree vs the desk oracle on synthetic payments, with PERFECT structured facts */
  readonly agreement: { readonly pass: number; readonly total: number };
}

/**
 * Can the compiler turn the payments desk manual into the desk's decision logic? Same test as the freight robustness check, on a
 * second domain written by the same hand as the oracle but NOT shaped to the compiler's patterns. Rules that need arithmetic
 * (a percentage difference) are a harder case than lookups.
 */
export async function compileReconciliationManual(
  opts: { mode?: 'pattern' | 'model-assisted'; model?: ClauseModel; confirmNoRule?: boolean } = {},
): Promise<ReconCompileReport> {
  const mode = opts.mode ?? 'pattern';
  const text = RECON_MANUAL_MD;
  const title = 'Payments Desk Manual';
  const entries = segmentPolicyText(text).map((e, index) => ({ ...e, index }));
  let extraction = extractProgram(entries, title);
  let accepted = 0;
  let confirmed = 0;
  if (mode === 'model-assisted' && opts.model !== undefined) {
    const ext = await extendWithModel(extraction, opts.model, entries);
    extraction = ext.extraction;
    accepted = ext.accepted;
    if (opts.confirmNoRule === true) {
      // the review step: a person confirms each sentence the model said states no rule, which closes it
      const noRule = new Set(
        ext.review.filter((r) => r.reasons.some((x) => /not to state a decision rule/.test(x))).map((r) => r.sentence),
      );
      confirmed = noRule.size;
      extraction = { ...extraction, unrecognized: extraction.unrecognized.filter((u) => !noRule.has(u.sentence)) };
    }
  }
  const policy = synthesizePolicyArtifacts([{ text, title, sourcePath: 'payments-manual.md' }], { extraction });
  const tree = ((policy.trees ?? []) as unknown as DecisionTree[])[0];
  const d = generateReconDataset(21, 200);
  let pass = 0;
  let total = 0;
  for (const l of d.labels) {
    total++;
    if (tree === undefined) continue;
    const f = d.facts[l.creditId]!;
    const b = bindFacts(tree.inputs, RECON_FACT_INPUTS as unknown as DecisionTree['inputs'], f as unknown as Record<string, unknown>);
    const r = evaluateTree(tree, b.facts);
    const want = classifyPayment(f);
    if (
      r.ok &&
      r.output['decision'] === want.decision &&
      ((r.output['escalation_target'] as string | null | undefined) ?? null) === want.escalation_target
    )
      pass++;
  }
  return {
    mode,
    decisionSentences: policy.review.decisionSentences,
    recognized: policy.review.recognizedSentences,
    acceptedFromModel: accepted,
    confirmedNoRule: confirmed,
    openForReview: extraction.unrecognized.length,
    treeBuilt: tree !== undefined,
    inputs: tree?.inputs.length ?? 0,
    agreement: { pass, total },
  };
}
