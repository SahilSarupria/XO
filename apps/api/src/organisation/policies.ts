/**
 * ADR 0094 — the organisation's own rules over what XO decides and does, and the order of authority between every source of a
 * rule.
 *
 * A manager states a rule: its name, what it applies to (one capability, a family of them, or anything XO decides or does), the
 * rows it applies to (a closed expression over the row's columns and the answers of its decisions, as `claims_last_year > 3`),
 * why, and when it is in force. It is approved knowledge (`xo-policy:rule`), kept with its author and basis, retired like any
 * other, and carried in the organisation's snapshots.
 *
 * V10: a rule either forbids (`prohibit`) or asks for a person to check first (`review`: the row is not acted on by XO and is
 * named for a person, with the rule's reason). Rules are applied in their stated order (`order`, 1 first; unordered rules after,
 * by name), but a prohibition is final: where a prohibition and a review both hold, the row is forbidden. Where rules overlap
 * (policy-overlaps.ts) the organisation is told which one decides.
 *
 * Authority, highest first, and never resolved by the order things were installed in:
 *   1. the organisation's rules (here): a prohibition is final;
 *   2. an installed XO's safety rules (its own gate, ADR 0093);
 *   3. an installed XO's decisions, and where several XOs answer the same question, only where they agree (ADR 0094).
 * A rule that cannot be evaluated for a row (a fact it names is missing) fails closed: the row is left out, and said.
 */
import { assertExpressionParses, evaluateExpression, MissingFactError } from '@xo/capability-layer';
import { idOf, type ChangeOperation, type ClaimRecord } from '@xo/knowledge-base';
import { ErrorCode, XoError } from '@xo/errors';
import { executableClaims } from '../learning/learned-corrections.js';
import { knownRecordIds } from './organisation.js';
import { XO_POLICY_PACK, XO_RULES_PACK } from '../learning/xo-packs.js';
import { workspaceKnowledgeBase } from '../routes/knowledge-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

/** V10: rules are stated under `xo-rule:rule`; those stated before, under `xo-policy:rule`, are still read (as prohibitions). */
export const POLICY_PREDICATE = 'xo-rule:rule';
export const EARLIER_POLICY_PREDICATE = 'xo-policy:rule';
const RULE_PREDICATES: ReadonlySet<string> = new Set([POLICY_PREDICATE, EARLIER_POLICY_PREDICATE]);
type Actor = { readonly id: string; readonly kind: string };

export type PolicyEffect = 'prohibit' | 'review';
export interface PolicyInput {
  readonly name: string;
  readonly effect: PolicyEffect;
  /** Where it comes among the organisation's rules: 1 first. Unordered rules come after the ordered ones, by name. */
  readonly order?: number;
  readonly applies: { readonly kind: 'capability' | 'family' | 'any'; readonly id?: string };
  readonly when: string;
  readonly because: string;
  readonly from?: string;
  readonly until?: string;
}
export interface Policy extends PolicyInput {
  readonly policyId: string;
  readonly statedAt: string;
  readonly basis: string;
}

const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A rule as written, checked: every part of it, and its condition parses in the closed expression grammar. */
export function checkPolicy(raw: unknown): PolicyInput {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) bad('a rule is an object');
  const r = raw as Record<string, unknown>;
  const text = (k: string, max: number): string =>
    typeof r[k] === 'string' && r[k].trim() !== '' && r[k].length <= max ? r[k].trim() : bad(`"${k}" is text of up to ${max} characters`);
  const name = text('name', 80);
  const when = text('when', 500);
  const because = text('because', 300);
  try {
    assertExpressionParses(when);
  } catch (e) {
    bad(`"when" is not a condition XO can read: ${(e as Error).message}`);
  }
  const effect = r['effect'] ?? 'prohibit';
  if (effect !== 'prohibit' && effect !== 'review')
    bad('"effect" is "prohibit" (XO does not do it) or "review" (a person checks it first)');
  const order = r['order'];
  if (order !== undefined && (typeof order !== 'number' || !Number.isInteger(order) || order < 1 || order > 999))
    bad('"order" is a whole number from 1 (applied first) to 999');
  const a = (r['applies'] ?? { kind: 'any' }) as { kind?: unknown; id?: unknown };
  if (a.kind !== 'capability' && a.kind !== 'family' && a.kind !== 'any') bad('"applies.kind" is capability, family or any');
  if (a.kind !== 'any' && (typeof a.id !== 'string' || a.id.trim() === '' || a.id.length > 160))
    bad('"applies.id" names what it applies to');
  for (const k of ['from', 'until'] as const)
    if (r[k] !== undefined && (typeof r[k] !== 'string' || !DATE.test(r[k]))) bad(`"${k}" is a date like 2027-01-31`);
  if (typeof r['from'] === 'string' && typeof r['until'] === 'string' && r['from'] > r['until']) bad('"from" is after "until"');
  return {
    name,
    effect: effect as PolicyEffect,
    ...(typeof order === 'number' ? { order } : {}),
    applies: a.kind === 'any' ? { kind: 'any' } : { kind: a.kind as 'capability' | 'family', id: (a.id as string).trim() },
    when,
    because,
    ...(typeof r['from'] === 'string' ? { from: r['from'] } : {}),
    ...(typeof r['until'] === 'string' ? { until: r['until'] } : {}),
  };
}

const asPolicy = (c: ClaimRecord): Policy | undefined => {
  const v = 'value' in c.object ? (c.object.value as Record<string, unknown>) : undefined;
  if (v === undefined) return undefined;
  try {
    return { ...checkPolicy(v), policyId: c.id, statedAt: c.recordedAt, basis: c.authority.basis };
  } catch {
    return undefined;
  }
};

/** The organisation's rules in force or not, as approved. */
export async function listPolicies(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig): Promise<Policy[]> {
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  const packs = await kb.packs();
  if (packs.get(XO_RULES_PACK.manifest.namespace) === undefined && packs.get(XO_POLICY_PACK.manifest.namespace) === undefined) return [];
  return (await executableClaims(w, dataConfig, (c) => RULE_PREDICATES.has(c.predicate)))
    .map(asPolicy)
    .filter((p): p is Policy => p !== undefined)
    .sort(orderOf);
}

/** The order rules are applied in: by `order` (1 first), then the unordered ones, each by name. */
export const orderOf = (a: Pick<Policy, 'order' | 'name'>, b: Pick<Policy, 'order' | 'name'>): number =>
  (a.order ?? 1000) - (b.order ?? 1000) || a.name.localeCompare(b.name);

const subjectOf = (name: string) => `policy ${name.toLowerCase().replace(/\s+/g, ' ')}`;

async function ensurePack(w: WorkspaceRecord, dataConfig: WorkspaceDataConfig, actor: Actor) {
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  if ((await kb.packs()).get(XO_RULES_PACK.manifest.namespace) === undefined) await kb.installPack(XO_RULES_PACK, actor);
  return kb;
}

const claimOf = (w: WorkspaceRecord, p: PolicyInput, basis: string, restoredFrom?: string): ClaimRecord => {
  const value = { ...p } as Record<string, unknown>;
  const subject = subjectOf(p.name);
  return {
    kind: 'claim',
    id: idOf('clm', {
      tenantId: w.workspaceId,
      predicate: POLICY_PREDICATE,
      subject,
      value,
      ...(restoredFrom !== undefined ? { restoredFrom } : {}),
    }),
    tenantId: w.workspaceId,
    type: POLICY_PREDICATE,
    evidence: [],
    derivation: 'human',
    confidence: 1,
    recordedAt: new Date().toISOString(),
    subject: { literal: subject },
    predicate: POLICY_PREDICATE,
    object: { value: value as never },
    polarity: 'positive',
    modality: 'fact',
    scope: 'workspace',
    authority: { level: 'reviewed', basis },
    text:
      p.effect === 'review'
        ? `${p.name}: a person checks it before XO does ${describeApplies(p.applies).replace(/^decide or do /, '')} when ${p.when}, because ${p.because}.`
        : `${p.name}: XO does not ${describeApplies(p.applies)} when ${p.when}, because ${p.because}.`,
    origin: 'stated',
  };
};

export const describeApplies = (a: PolicyInput['applies']): string =>
  a.kind === 'any' ? 'decide or do anything' : a.kind === 'family' ? `do anything of the kind “${a.id}”` : `use “${a.id}”`;

/** States a rule, approved by the manager who states it, replacing the rule of the same name. */
export async function statePolicy(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  actor: Actor,
  input: PolicyInput,
): Promise<{ readonly policyId: string; readonly changeSetId?: string }> {
  const kb = await ensurePack(w, dataConfig, actor);
  let record = claimOf(w, input, `stated by ${actor.id}`);
  // the same rule retired before and stated again: a new record (a record keeps its id, and its retirement)
  if ((await knownRecordIds(w, dataConfig)).has(record.id) && !(await listPolicies(w, dataConfig)).some((p) => p.policyId === record.id))
    record = claimOf(w, input, `stated by ${actor.id}`, `restated ${new Date().toISOString()}`);
  const earlier = (await listPolicies(w, dataConfig)).find((p) => p.name.toLowerCase() === input.name.toLowerCase());
  if (earlier?.policyId === record.id) return { policyId: record.id };
  const operations: ChangeOperation[] =
    earlier !== undefined ? [{ op: 'supersede', recordId: earlier.policyId, by: record }] : [{ op: 'add', record }];
  const cs = await kb.propose({ operations, origin: { kind: 'manual', ref: `policy:${input.name}` }, proposedBy: actor });
  if (cs === undefined) return { policyId: record.id };
  await kb.approve(cs.changeSetId, actor, `stated by ${actor.id}`);
  return { policyId: record.id, changeSetId: cs.changeSetId };
}

/** Retires a rule; it no longer applies from the next decision on. */
export async function retirePolicy(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  actor: Actor,
  policyId: string,
  reason: string,
): Promise<boolean> {
  if (!(await listPolicies(w, dataConfig)).some((p) => p.policyId === policyId)) return false;
  const kb = await workspaceKnowledgeBase(w, dataConfig);
  const cs = await kb.propose({
    operations: [{ op: 'retire', recordId: policyId, lifecycle: 'rejected', reason }],
    origin: { kind: 'manual', ref: `policy-retired:${policyId}` },
    proposedBy: actor,
  });
  if (cs !== undefined) await kb.approve(cs.changeSetId, actor, reason);
  return true;
}

/** Rules from a snapshot, PROPOSED for review (never approved by importing), leaving out what is already held. */
export async function proposeImportedPolicies(
  w: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  actor: Actor,
  items: readonly unknown[],
  ref: string,
  basis: string,
): Promise<{ readonly changeSetId?: string; readonly proposed: number; readonly alreadyHeld: number; readonly refused: number }> {
  const kb = await ensurePack(w, dataConfig, actor);
  const held = new Set((await listPolicies(w, dataConfig)).map((p) => p.policyId));
  const known = await knownRecordIds(w, dataConfig);
  const operations: ChangeOperation[] = [];
  let alreadyHeld = 0;
  let refused = 0;
  for (const raw of items.slice(0, 500)) {
    let p: PolicyInput;
    try {
      p = checkPolicy(raw);
    } catch {
      refused++;
      continue;
    }
    let record = claimOf(w, p, basis);
    if (held.has(record.id) || operations.some((o) => o.op === 'add' && o.record.id === record.id)) {
      alreadyHeld++;
      continue;
    }
    if (known.has(record.id)) record = claimOf(w, p, basis, ref);
    operations.push({ op: 'add', record });
  }
  if (operations.length === 0) return { proposed: 0, alreadyHeld, refused };
  const cs = await kb.propose({ operations, origin: { kind: 'import', ref }, proposedBy: actor });
  return { ...(cs !== undefined ? { changeSetId: cs.changeSetId } : {}), proposed: operations.length, alreadyHeld, refused };
}

// ---------------------------------------------------------------------------------------------------------------------------
// Applying rules

/** A column's name as a rule names it: `Claims Last Year` → `claims_last_year`. */
export const factName = (header: string): string =>
  header
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, '_$1');

const NUMBER = /^[-+]?\d[\d,]*(?:\.\d+)?$/;
/** A row (and its decisions' answers) as the facts a rule reads: numbers as numbers, yes/no as true/false, blanks left out. */
export function factsOfRow(values: Readonly<Record<string, string>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [h, raw] of Object.entries(values)) {
    const v = (raw ?? '').trim();
    if (v === '') continue;
    const l = v.toLowerCase();
    out[factName(h)] =
      l === 'yes' || l === 'true' ? true : l === 'no' || l === 'false' ? false : NUMBER.test(v) ? Number(v.replace(/,/g, '')) : v;
  }
  return out;
}

export interface PolicyOutcome {
  readonly policy: Policy;
  /**
   * `prohibited`: a rule that forbids holds for the row. `undetermined`: a fact a forbidding rule names is missing, so XO does not
   * act (fails closed). `review`: a rule that asks for a person holds (or could not be checked): XO does not act, and the row is
   * named for a person.
   */
  readonly outcome: 'prohibited' | 'undetermined' | 'review';
  readonly why: string;
}

const inForce = (p: Policy, today: string) => (p.from === undefined || p.from <= today) && (p.until === undefined || today <= p.until);
const appliesTo = (p: Policy, target: { readonly capability: string; readonly family: string }) =>
  p.applies.kind === 'any' || (p.applies.kind === 'family' ? p.applies.id === target.family : p.applies.id === target.capability);

/**
 * What the organisation's rules say for this capability and these facts, or nothing: the first rule in the order that forbids it
 * (or that forbids and cannot be checked); else the first that asks for a person (a review rule that cannot be checked asks for a
 * person too). A prohibition later in the order still outranks a review earlier in it: forbidding is final.
 */
export function policyStops(
  policies: readonly Policy[],
  target: { readonly capability: string; readonly family: string },
  facts: Readonly<Record<string, unknown>>,
  today: string = new Date().toISOString().slice(0, 10),
  /** ADR 0115: a person said go ahead for this very row. Only a rule that asks for a person can be set aside; forbidding is final. */
  setAside?: (p: Policy, facts: Readonly<Record<string, unknown>>) => boolean,
): PolicyOutcome | undefined {
  let review: PolicyOutcome | undefined;
  for (const p of [...policies].sort(orderOf)) {
    if (!inForce(p, today) || !appliesTo(p, target)) continue;
    let holds: boolean;
    try {
      holds = Boolean(evaluateExpression(p.when, facts as never));
    } catch (e) {
      const missing = e instanceof MissingFactError ? e.message : (e as Error).message;
      if ((p.effect ?? 'prohibit') === 'prohibit')
        return {
          policy: p,
          outcome: 'undetermined',
          why: `the organisation’s rule “${p.name}” could not be checked (${missing}), so XO did not act`,
        };
      if (setAside?.(p, facts) === true) continue;
      review ??= {
        policy: p,
        outcome: 'review',
        why: `the organisation’s rule “${p.name}” asks a person to check it, and it could not be checked (${missing}): ${p.because}`,
      };
      continue;
    }
    if (!holds) continue;
    if ((p.effect ?? 'prohibit') === 'prohibit')
      return { policy: p, outcome: 'prohibited', why: `the organisation’s rule “${p.name}” does not allow it: ${p.because}` };
    if (setAside?.(p, facts) === true) continue;
    review ??= { policy: p, outcome: 'review', why: `the organisation’s rule “${p.name}” asks a person to check it first: ${p.because}` };
  }
  return review;
}

/** The prefix a decision withheld for a person's check carries, so a run names the row for a person rather than leaving it. */
export const FOR_A_PERSON = 'for a person: ';
