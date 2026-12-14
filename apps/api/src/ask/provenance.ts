/**
 * A3 — under every answer, what it was made from: the models that answered (and how each was reached), how many protected values
 * were masked before anything left, the knowledge it cites (grouped: documents, XO knowledge packs, the organisation's rules), and
 * the installed XO versions and organisation rules in force when it was asked.
 *
 * The calls that make an answer note themselves into the request's record (an AsyncLocalStorage), wherever in the request they
 * happen; nothing is threaded through the answer's own code. Names, versions, ids and counts only: never a value, a prompt or a
 * reply.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export interface ModelUse {
  readonly provider: string;
  readonly model: string;
  /** plain: a model on this server; typed: a hosted model, sent a tokenised request. */
  readonly reach: 'plain' | 'typed';
}

interface Record_ {
  readonly models: ModelUse[];
  masked: number;
}

const store = new AsyncLocalStorage<Record_>();

export async function withProvenance<T>(fn: () => Promise<T>): Promise<{ result: T; models: readonly ModelUse[]; masked: number }> {
  const r: Record_ = { models: [], masked: 0 };
  const result = await store.run(r, fn);
  return { result, models: r.models, masked: r.masked };
}

/** What the current request has noted so far (nothing outside a request). */
export function currentNoted(): { readonly models: readonly ModelUse[]; readonly masked: number } {
  const r = store.getStore();
  return { models: r?.models ?? [], masked: r?.masked ?? 0 };
}

/** A model answered part of the current request; `masked` protected values were replaced before the request left. */
export function noteModelUse(use: ModelUse, masked = 0): void {
  const r = store.getStore();
  if (r === undefined) return;
  if (!r.models.some((m) => m.provider === use.provider && m.model === use.model && m.reach === use.reach)) r.models.push(use);
  r.masked += masked;
}

export interface Provenance {
  readonly models: readonly ModelUse[];
  readonly masked: number;
  readonly knowledge: {
    readonly documents: readonly { readonly index: number; readonly name: string; readonly asOf?: string }[];
    readonly packs: readonly { readonly index: number; readonly name: string }[];
    readonly rules: readonly { readonly index: number; readonly name: string }[];
  };
  readonly xos: readonly string[];
  readonly organisationRules: number;
}

const PACK = /pack|xo/i;
const RULE = /rule|policy|polic/i;

export function provenanceOf(
  answer: {
    readonly kind: string;
    readonly citations?: readonly { index: number; sourceName: string; sourceType?: string; asOf?: string }[];
  },
  noted: { readonly models: readonly ModelUse[]; readonly masked: number },
  context: { readonly xos: readonly string[]; readonly organisationRules: number },
): Provenance {
  const cites = answer.citations ?? [];
  const kindOf = (t: string | undefined) =>
    t !== undefined && RULE.test(t) ? 'rule' : t !== undefined && PACK.test(t) ? 'pack' : 'document';
  return {
    models: noted.models,
    masked: noted.masked,
    knowledge: {
      documents: cites
        .filter((c) => kindOf(c.sourceType) === 'document')
        .map((c) => ({ index: c.index, name: c.sourceName, ...(c.asOf !== undefined ? { asOf: c.asOf } : {}) })),
      packs: cites.filter((c) => kindOf(c.sourceType) === 'pack').map((c) => ({ index: c.index, name: c.sourceName })),
      rules: cites.filter((c) => kindOf(c.sourceType) === 'rule').map((c) => ({ index: c.index, name: c.sourceName })),
    },
    xos: context.xos,
    organisationRules: context.organisationRules,
  };
}
