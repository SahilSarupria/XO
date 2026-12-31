/**
 * X13 — an XO's weight adapter applied to the local model it was trained on, before that model is asked anything with the XO.
 *
 * The capability layer chose the adapter (`weightsPatch()`): the package carries one trained on exactly the model this host runs,
 * and the host loads weights. Here the host's model server makes the adapted model (once; `@xo/ai-core` `OllamaAdapterLoader`), and
 * the call goes to that model instead of the bare one. When it cannot be made — the server lacks the base model, it is another
 * architecture, it does not answer, the operator turned adapters off — the answer says so: an XO whose adapter is marked required
 * is not used with that model at all (its expertise would be missing), and one whose adapter is optional is used without it.
 */
import { WeightAdapterError } from '@xo/ai-core';
import type { CapabilityLayer } from '@xo/capability-layer';
import type { GovernedDeps } from '../chat/governed.js';
import { weightAdaptersOn } from './portability.js';

export interface AppliedWeights {
  /** `provider/model` → the adapted model to send that model's requests to. */
  readonly modelAs: ReadonlyMap<string, string>;
  /** What happened, in words, for the record of the call: applied as what, or not applied and why. */
  readonly notes: readonly string[];
  /** The adapter, when one was applied to at least one model. */
  readonly applied?: { readonly adapterId: string; readonly baseModel: string; readonly sha256: string; readonly as: string };
  /** Present when the adapter is required and could not be applied: the models must not be asked with this XO. */
  readonly refused?: string;
}

const NONE: AppliedWeights = { modelAs: new Map(), notes: [] };

/**
 * The adapted model for each of `models` the layer has an adapter for. When the package marks its adapter required, a model it
 * cannot be applied to is refused rather than asked without it.
 */
export async function applyWeights(
  deps: Pick<GovernedDeps, 'providerFor' | 'env'>,
  layer: CapabilityLayer,
  models: readonly { readonly provider: string; readonly model: string }[],
  xo: { readonly name: string },
): Promise<AppliedWeights> {
  const w = layer.weightsPatch();
  if (w === null) return NONE;
  const modelAs = new Map<string, string>();
  const notes: string[] = [];
  let applied: AppliedWeights['applied'];
  let refused: string | undefined;
  for (const m of models) {
    const key = `${m.provider}/${m.model}`;
    const fail = (why: string) => {
      notes.push(`weight adapter ${w.adapterId} not applied to ${key}: ${why}`);
      if (w.required) refused ??= `${xo.name} requires its weight adapter, which could not be applied to ${key}: ${why}`;
    };
    if (!weightAdaptersOn(deps.env)) {
      fail('this server’s operator turned weight adapters off (XO_LOCAL_WEIGHT_ADAPTERS=off)');
      continue;
    }
    const host = deps.providerFor(m.provider)?.weightAdapters;
    if (host === undefined) {
      fail('its model server does not load weight adapters here');
      continue;
    }
    try {
      const made = await host.apply({
        baseModel: w.baseModel,
        architecture: w.architecture,
        format: w.format,
        sha256: w.sha256,
        bytes: w.bytes,
        ...(w.rank !== undefined ? { rank: w.rank } : {}),
        ...(w.alpha !== undefined ? { alpha: w.alpha } : {}),
        nameHint: xo.name,
      });
      modelAs.set(key, made.model);
      applied ??= { adapterId: w.adapterId, baseModel: w.baseModel, sha256: w.sha256, as: made.model };
      notes.push(`weight adapter ${w.adapterId} applied to ${key} (as ${made.model})`);
    } catch (e) {
      fail(e instanceof WeightAdapterError ? e.message : 'its model server could not apply it');
    }
  }
  return { modelAs, notes, ...(applied !== undefined ? { applied } : {}), ...(refused !== undefined ? { refused } : {}) };
}
