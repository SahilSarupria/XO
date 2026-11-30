/**
 * G-2b — the meaning tier of need matching. When the name and word tiers leave a need a gap ("chase late payers" when the catalogue
 * says "Send a reminder to an overdue account"), a model may PROPOSE which catalogue capability is meant. It only proposes: the
 * deterministic checks below decide whether the proposal is shown at all, and a shown proposal is a question for a person, who
 * chooses it (`goal.needChoices`) before anything is composed. Nothing here can name a capability outside the catalogue.
 *
 * Checks, in order: the reply is the JSON asked for; the capability is in the catalogue offered (membership); it is usable (not
 * rejected, a duplicate or unsupported); `why` is a short sentence that shares a word with the capability's name or description
 * (a reason about something else is refused); `sure` is one of high, medium, low. A proposal whose capability cannot run yet says so.
 */
import type { CapabilityGap, CapabilityReport } from './capability-inventory.js';
import { contentStems, matchNeeds } from './capability-inventory.js';

/** What the meaning tier reads of an inventory. */
export interface MeaningCatalogue {
  readonly capabilities: readonly Pick<CapabilityReport, 'capabilityId' | 'name' | 'description' | 'status' | 'readiness'>[];
  readonly gaps: readonly CapabilityGap[];
}

export const SURENESS = ['high', 'medium', 'low'] as const;
export type Sureness = (typeof SURENESS)[number];

/** What the model is asked: one need, and the usable catalogue (ids, names, descriptions). */
export interface NeedAsk {
  readonly need: string;
  readonly catalogue: readonly { readonly capabilityId: string; readonly name: string; readonly description: string }[];
}

/** A model call: the JSON reply as text. A failure or refusal is any reply the checks refuse, for example "{}". */
export type NeedModel = (ask: NeedAsk) => Promise<string>;

export interface NeedProposal {
  readonly need: string;
  readonly capabilityId: string;
  readonly name: string;
  readonly why: string;
  readonly sure: Sureness;
  readonly runnable: boolean;
  /** Why the capability cannot run yet, when it cannot. */
  readonly blockers: readonly string[];
}

export type NeedRefusalReason = 'none_offered' | 'unreadable' | 'not_in_catalogue' | 'unusable' | 'why_ungrounded';

export interface NeedRefusal {
  readonly need: string;
  readonly reason: NeedRefusalReason;
}

const isUsable = (c: Pick<CapabilityReport, 'status'>): boolean =>
  c.status !== 'rejected' && c.status !== 'duplicate' && c.status !== 'unsupported';

/** The model's reply, checked. */
export function checkNeedReply(need: string, reply: string, inventory: MeaningCatalogue): NeedProposal | NeedRefusal {
  let v: unknown;
  try {
    v = JSON.parse(reply);
  } catch {
    return { need, reason: 'unreadable' };
  }
  if (typeof v !== 'object' || v === null) return { need, reason: 'unreadable' };
  const o = v as Record<string, unknown>;
  if (o['capabilityId'] === null) return { need, reason: 'none_offered' };
  if (typeof o['capabilityId'] !== 'string' || typeof o['why'] !== 'string' || !SURENESS.includes(o['sure'] as Sureness))
    return { need, reason: 'unreadable' };
  const c = inventory.capabilities.find((x) => x.capabilityId === o['capabilityId']);
  if (c === undefined) return { need, reason: 'not_in_catalogue' };
  if (!isUsable(c)) return { need, reason: 'unusable' };
  const why = (o['why'] as string).trim();
  const about = new Set([...contentStems(c.name), ...contentStems(c.description)]);
  if (why === '' || why.length > 300 || !contentStems(why).some((w) => about.has(w))) return { need, reason: 'why_ungrounded' };
  return {
    need,
    capabilityId: c.capabilityId,
    name: c.name,
    why,
    sure: o['sure'] as Sureness,
    runnable: c.readiness.runnable,
    blockers: c.readiness.blockers,
  };
}

/**
 * Proposals for the needs the inventory left a gap without a tie (a tie already asks which one). One model call per need; each
 * reply is checked. Returns what may be shown to a person, and what was refused, with why.
 */
export async function proposeByMeaning(
  inventory: MeaningCatalogue,
  model: NeedModel,
): Promise<{ readonly proposals: readonly NeedProposal[]; readonly refused: readonly NeedRefusal[] }> {
  const catalogue = inventory.capabilities
    .filter(isUsable)
    .map((c) => ({ capabilityId: c.capabilityId, name: c.name, description: c.description.slice(0, 300) }));
  const proposals: NeedProposal[] = [];
  const refused: NeedRefusal[] = [];
  for (const gap of inventory.gaps) {
    if ((gap.tiedCandidates ?? []).length > 0 || catalogue.length === 0) continue;
    let reply: string;
    try {
      reply = await model({ need: gap.need, catalogue });
    } catch {
      reply = '{}';
    }
    const r = checkNeedReply(gap.need, reply, inventory);
    if ('reason' in r) refused.push(r);
    else proposals.push(r);
  }
  return { proposals, refused };
}

// ---- the labelled set (G-2b) ------------------------------------------------------------------------------------------------

export interface NeedMatchingSet {
  readonly schema: 'xo.need-matching-set.v1';
  readonly provenance: string;
  readonly domains: readonly {
    readonly name: string;
    readonly catalogue: readonly { readonly id: string; readonly name: string; readonly description: string }[];
    readonly needs: readonly { readonly need: string; readonly label: string | null }[];
  }[];
}

export interface TierScore {
  /** Needs labelled with a capability. */
  readonly labelled: number;
  /** Needs labelled "nothing in the catalogue does it". */
  readonly unanswerable: number;
  readonly correct: number;
  readonly wrong: number;
  /** Matches (or proposals) for a need nothing in the catalogue does. */
  readonly spurious: number;
  readonly precision: number;
  readonly recall: number;
}

export interface NeedMatchingScore {
  readonly domain: string;
  /** The free tiers, as the inventory runs them: name, then words. Matches; ties count as no match. */
  readonly freeTiers: TierScore;
  /** With a model: the free tiers plus the meaning tier's shown proposals for what they left. Absent without one. */
  readonly withMeaning?: TierScore & { readonly refused: Readonly<Record<NeedRefusalReason, number>>; readonly outsideCatalogue: 0 };
}

const ratio = (a: number, b: number): number => (b === 0 ? 1 : Math.round((a / b) * 1000) / 1000);

function score(needs: NeedMatchingSet['domains'][number]['needs'], answer: Map<string, string>): TierScore {
  let correct = 0;
  let wrong = 0;
  let spurious = 0;
  for (const n of needs) {
    const a = answer.get(n.need);
    if (a === undefined) continue;
    if (n.label === null) spurious++;
    else if (a === n.label) correct++;
    else wrong++;
  }
  const labelled = needs.filter((n) => n.label !== null).length;
  return {
    labelled,
    unanswerable: needs.length - labelled,
    correct,
    wrong,
    spurious,
    precision: ratio(correct, correct + wrong + spurious),
    recall: ratio(correct, labelled),
  };
}

/** Scores the free tiers and, with a model, the meaning tier, per domain of a labelled set. */
export async function scoreNeedMatching(set: NeedMatchingSet, model?: NeedModel): Promise<readonly NeedMatchingScore[]> {
  const out: NeedMatchingScore[] = [];
  for (const d of set.domains) {
    const capabilities = d.catalogue.map((c) => ({
      capabilityId: c.id,
      name: c.name,
      description: c.description,
      status: 'accepted' as const,
      readiness: { runnable: true, blockers: [] as string[] } as unknown as CapabilityReport['readiness'],
    }));
    const needs = d.needs.map((n) => n.need);
    const free = matchNeeds(capabilities, needs);
    const answer = new Map(free.needMatches.map((m) => [m.need, m.capabilityId]));
    const row: NeedMatchingScore = { domain: d.name, freeTiers: score(d.needs, answer) };
    if (model === undefined) {
      out.push(row);
      continue;
    }
    const ids = new Set(d.catalogue.map((c) => c.id));
    const meaning = await proposeByMeaning({ capabilities, gaps: free.gaps }, model);
    const withMeaning = new Map(answer);
    for (const p of meaning.proposals) {
      if (!ids.has(p.capabilityId)) throw new Error('a proposal outside the catalogue was shown'); // the property, checked
      withMeaning.set(p.need, p.capabilityId);
    }
    const refused = { none_offered: 0, unreadable: 0, not_in_catalogue: 0, unusable: 0, why_ungrounded: 0 };
    for (const r of meaning.refused) refused[r.reason]++;
    out.push({ ...row, withMeaning: { ...score(d.needs, withMeaning), refused, outsideCatalogue: 0 } });
  }
  return out;
}

/**
 * The prompt for an operator-run measurement (`xo need-matching --mode meaning`): the same instructions as the workspace's governed
 * template (apps/api needs/governed-need-model.ts), in one user message. Keep the two in step.
 */
export function needMatchingPrompt(ask: NeedAsk): string {
  return (
    "You match ONE need, in a person's words, to the capability of a catalogue that does it. Reply with JSON only: " +
    '{"capabilityId":"<an id from the catalogue>","why":"<one short sentence naming what in that capability does the need>","sure":"high|medium|low"}, ' +
    'or {"capabilityId":null} when no capability in the catalogue does it. Never invent an id.\n\n' +
    `Need: ${ask.need}\nCatalogue:\n${ask.catalogue.map((c) => `${c.capabilityId} | ${c.name} | ${c.description}`).join('\n')}`
  );
}

export function needMatchingMarkdown(rows: readonly NeedMatchingScore[]): string {
  const f = (t: TierScore) => `${t.precision} / ${t.recall} (${t.correct}/${t.labelled}, wrong ${t.wrong}, spurious ${t.spurious})`;
  return [
    '| Domain | Free tiers: precision / recall | With meaning: precision / recall |',
    '| --- | --- | --- |',
    ...rows.map((r) => `| ${r.domain} | ${f(r.freeTiers)} | ${r.withMeaning === undefined ? 'not run' : f(r.withMeaning)} |`),
  ].join('\n');
}
