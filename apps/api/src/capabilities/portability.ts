/**
 * L7 — the same expertise on every model.
 *
 * An XO says, for each model family, what a model of that family is given (SPECIFICATION §2; XO_PROTOCOL §10.2). This module is
 * the one place XO works that out for a model of the workspace, and judgments, suite runs and the portability report all ask it:
 *
 *   - the family a provider's models are, and what XO tells the capability layer such a host can do;
 *   - for one package and one model: the family declaration it is served from, the level it reaches, what the model is given and
 *     what is left out (with why), and whether the XO can be used with that model at all. A component the XO marks `required` that
 *     a model would be given, but that this model is not, refuses the model (XO_PROTOCOL §10.3: fail closed): an XO's knowledge
 *     never silently falls away, leaving the bare model to answer under the XO's name.
 *
 * Decisions (decision trees) and workflows are run by XO itself, with no model: they are the same whichever model is chosen, and a
 * model that cannot be given an XO's knowledge never stops them. The benchmark suite is never given to a model.
 */
import { createCapabilityLayer, type CapabilityLayer, type LoadReceipt } from '@xo/capability-layer';
import { selectFamilyDeclaration, type PackageBundle } from '@xo/package-sdk';
import type { ComponentKind, HostCapability, ModelFamily } from '@xo/types';

const FAMILY: Readonly<Record<string, ModelFamily>> = {
  anthropic: 'claude',
  openai: 'gpt',
  'azure-openai': 'gpt',
  gemini: 'gemini',
};

/** The model family a provider's models are, as packages declare what each family consumes. */
export function familyOfProvider(provider: string): ModelFamily {
  return FAMILY[provider] ?? 'generic';
}

/** What XO's model calls use of a host: they converse, with long context; XO itself runs decision trees, so models need no tools. */
export const HOST_CAPABILITIES: readonly HostCapability[] = ['chat', 'long_context'];

/** Components a model is given (the rest XO runs itself, applies itself, or keeps from the model). */
const MODEL_FACING: ReadonlySet<ComponentKind> = new Set<ComponentKind>([
  'knowledge_graph',
  'long_term_memory_graph',
  'reasoning_traces',
  'case_library',
  'prompt_strategies',
  'lora',
  'finetune',
]);

const KIND_WORDS: Readonly<Partial<Record<ComponentKind, string>>> = {
  knowledge_graph: 'knowledge',
  long_term_memory_graph: 'memory',
  reasoning_traces: 'worked examples',
  case_library: 'cases',
  prompt_strategies: 'guidance',
  safety_rules: 'safety rules',
  decision_trees: 'decisions',
  workflows: 'workflows',
  benchmark_suite: 'tests',
  lora: 'weight adapter',
  finetune: 'fine-tuned weights',
};

/** A component kind in words. */
export const kindWords = (k: ComponentKind): string => KIND_WORDS[k] ?? k.replace(/_/g, ' ');

export interface ModelFit {
  readonly provider: string;
  readonly model: string;
  readonly family: ModelFamily;
  /** The family declaration the model is served from (its own, or `generic`); null when the XO declares none that fits. */
  readonly servedAs: string | null;
  /** The compatibility level the model reaches (SPECIFICATION §2.2). */
  readonly level: LoadReceipt['level'];
  /** What the model is given, of what the XO holds (its safety rules are always applied, by XO). */
  readonly given: readonly ComponentKind[];
  /** What the XO holds that this model is not given, and why. */
  readonly skipped: readonly { readonly kind: ComponentKind; readonly reason: string }[];
  /** Why the model is not served exactly as its own family declares, when it is not. */
  readonly degradedBecause?: string;
  /** Present when the XO cannot be used with this model: what it requires that the model would not be given. */
  readonly refused?: string;
}

/**
 * How one package serves one model: opened by the capability layer as the model's family (integrity enforced), with what the layer
 * gives that model, and whether the XO can be used with it. The layer is returned only when it can.
 */
export function fitOf(
  bundle: PackageBundle,
  choice: { readonly provider: string; readonly model: string },
): { readonly fit: ModelFit; readonly layer?: CapabilityLayer } {
  const family = familyOfProvider(choice.provider);
  const host = { family, capabilities: HOST_CAPABILITIES };
  const manifest = bundle.manifest;
  const selection = selectFamilyDeclaration(manifest, host);
  const base = {
    provider: choice.provider,
    model: choice.model,
    family,
    servedAs: selection.usedFamily ?? null,
    ...(selection.degradedBecause !== undefined ? { degradedBecause: selection.degradedBecause } : {}),
  };
  let layer: CapabilityLayer;
  try {
    layer = createCapabilityLayer(bundle, { host });
  } catch (e) {
    return {
      fit: {
        ...base,
        level: 'L0',
        given: [],
        skipped: [],
        refused: `${manifest.name} ${manifest.version} could not be opened for a ${family} model: ${(e as Error).message.slice(0, 300)}`,
      },
    };
  }
  const receipt = layer.emitLoadReceipt();
  const given = receipt.consumed.filter((k) => MODEL_FACING.has(k) || k === 'safety_rules');
  const required = (Object.entries(manifest.components) as [ComponentKind, { readonly required?: boolean } | undefined][])
    .filter(([k, c]) => c?.required === true && MODEL_FACING.has(k) && !receipt.consumed.includes(k))
    .map(([k]) => k);
  const why = (k: ComponentKind) => receipt.skipped.find((s) => s.kind === k)?.reason;
  const refused =
    required.length > 0
      ? `${manifest.name} ${manifest.version} cannot be used with ${choice.provider}/${choice.model}: it requires its ${required
          .map(kindWords)
          .join(' and ')}, which it does not give ${family} models (${required
          .map((k) => why(k) ?? 'not declared for this family')
          .join('; ')})`
      : undefined;
  return {
    fit: {
      ...base,
      level: receipt.level,
      given,
      skipped: receipt.skipped.filter((s) => s.kind !== 'benchmark_suite'),
      ...(refused !== undefined ? { refused } : {}),
    },
    ...(refused === undefined ? { layer } : {}),
  };
}

/**
 * Two models given the same components are given the same expertise for the same case: the family decides only what is given
 * (what is picked from it depends on the case), so they are asked with one request.
 */
export const givenKey = (fit: Pick<ModelFit, 'given'>): string => [...fit.given].sort().join(',');
