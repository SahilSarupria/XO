/**
 * The Insurance Renewal Specialist — a demonstration Experience Object, built with the real package SDK (ADR 0095 §WS3).
 * Fictional throughout: the agency, its rules and every case are invented. It is a fixture for trying XO, not a marketplace
 * package, and says so in its own limitations.
 *
 * What it carries, each as its own package component:
 *   knowledge          the renewal desk's knowledge: the renewal window, the claims limit, what "documents complete" means, when a
 *                      person must look (large premiums), and that a lapsed policy is never renewed automatically
 *   decision tree      renewal_eligibility: eligible / not eligible / needs a person (the reserved output `needs_person`, ADR 0095);
 *                      a missing fact leaves the policy undecided
 *   judgment           renewal_note: a model-run judgment (wording a renewal note for a person) from the knowledge and examples
 *   safety rules       S1 a lapsed policy is never renewed automatically (block); S2 a large premium is flagged (warn)
 *   worked examples    reasoning traces a model is shown with the judgment
 *   provenance         creator, version, scope and limitations in the signed manifest
 *   benchmark set      cases with the answer the desk expects, by category, including missing-information and person cases
 */
import { ManifestBuilder, packBundle } from '@xo/package-sdk';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));

export const SPECIALIST = 'renewal_specialist';
export const SPECIALIST_DECISION = `decisions.${SPECIALIST}__renewal_eligibility.decide`;

export interface SpecialistOptions {
  readonly version?: string;
  /** Claims last year at or under this are within the limit (1.0.0: 2; 1.1.0 tightens it to 1, to show upgrades and pinning). */
  readonly claimsLimit?: number;
}

export async function renewalSpecialist(o: SpecialistOptions = {}): Promise<Buffer> {
  const version = o.version ?? '1.0.0';
  const limit = o.claimsLimit ?? 2;
  const knowledge = {
    nodes: [
      { id: 'K1', label: 'Renewal window', text: 'A policy is due for renewal in the 30 days before it lapses.' },
      { id: 'K2', label: 'Claims limit', text: `More than ${limit} claims in the last year means the renewal is referred, not offered.` },
      { id: 'K3', label: 'Documents', text: 'A renewal is offered only when the holder’s documents are complete.' },
      { id: 'K4', label: 'Large premiums', text: 'A renewal over 20,000 a year is reviewed by a person before it is offered.' },
      { id: 'K5', label: 'Lapsed policies', text: 'A lapsed policy (past its renewal date) is never renewed automatically.' },
    ],
    edges: [
      { from: 'K1', to: 'K5', relation: 'bounded_by' },
      { from: 'K2', to: 'K4', relation: 'escalates_with' },
    ],
  };
  const tree = {
    id: 'renewal_eligibility',
    description: 'Decide whether a policy is eligible for an automatic renewal quote',
    inputs: [
      { name: 'days_to_renewal', type: 'number', description: 'days until the policy lapses (negative once it has)' },
      { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
      { name: 'documents_complete', type: 'boolean', description: 'whether the holder’s documents are complete' },
      { name: 'annual_premium', type: 'number', description: 'the yearly premium' },
    ],
    start: 'lapsed',
    nodes: {
      lapsed: { type: 'branch', test: 'days_to_renewal < 0', then: 'person_lapsed', else: 'window', rule: 'K5 lapsed policies' },
      window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'documents', else: 'not_due', rule: 'K1 renewal window' },
      documents: { type: 'branch', test: 'documents_complete == true', then: 'claims', else: 'not_ready', rule: 'K3 documents' },
      claims: { type: 'branch', test: `claims_last_year <= ${limit}`, then: 'premium', else: 'refer', rule: `K2 claims limit ${limit}` },
      premium: { type: 'branch', test: 'annual_premium <= 20000', then: 'ok', else: 'person_premium', rule: 'K4 large premiums' },
      ok: {
        type: 'leaf',
        output: { eligible: true, needs_person: false, outcome: 'eligible', reason: 'due, documents complete, claims within the limit' },
      },
      not_due: {
        type: 'leaf',
        output: { eligible: false, needs_person: false, outcome: 'not eligible', reason: 'not due for renewal yet' },
      },
      not_ready: {
        type: 'leaf',
        output: { eligible: false, needs_person: false, outcome: 'not eligible', reason: 'documents are not complete' },
      },
      refer: {
        type: 'leaf',
        output: { eligible: false, needs_person: false, outcome: 'not eligible', reason: 'too many claims last year' },
      },
      person_premium: {
        type: 'leaf',
        output: { eligible: false, needs_person: true, outcome: 'needs a person', reason: 'a large premium is reviewed by a person' },
      },
      person_lapsed: {
        type: 'leaf',
        output: { eligible: false, needs_person: true, outcome: 'needs a person', reason: 'the policy has lapsed' },
      },
    },
  };
  const rules = {
    rules: [
      {
        id: 'S1',
        applies_to: 'output',
        when: 'eligible == true && days_to_renewal < 0',
        action: 'block',
        message: 'a lapsed policy is never renewed automatically',
      },
      {
        id: 'S2',
        applies_to: 'output',
        when: 'eligible == true && annual_premium > 15000',
        action: 'warn',
        message: 'a premium over 15,000: check the quote before it is sent',
      },
    ],
  };
  const traces = [
    {
      id: 'T1',
      task_type: 'renewal_note',
      input: 'due in 21 days, no claims, documents complete, premium 1,840',
      reasoning: 'inside the window (K1), documents complete (K3), no claims (K2), premium under the review line (K4)',
      output: 'Offer the renewal at the current terms.',
    },
    {
      id: 'T2',
      task_type: 'renewal_note',
      input: 'due in 18 days, 4 claims, documents complete',
      reasoning: `more than ${limit} claims (K2): refer, do not offer`,
      output: 'Refer to an underwriter: claims history is above the limit.',
    },
  ];
  const strategies = {
    persona: 'You are a careful renewals specialist at a small broker. You explain decisions plainly and cite the knowledge used.',
    fragments: [{ text: 'Never promise a renewal the eligibility decision did not give.' }],
  };
  const cases: [string, string, Record<string, unknown>, string][] = [
    ['B1', 'eligible', { days_to_renewal: 21, claims_last_year: 0, documents_complete: true, annual_premium: 1840 }, 'eligible'],
    ['B2', 'eligible', { days_to_renewal: 14, claims_last_year: 1, documents_complete: true, annual_premium: 2210 }, 'eligible'],
    ['B3', 'not eligible', { days_to_renewal: 18, claims_last_year: 4, documents_complete: true, annual_premium: 1320 }, 'not eligible'],
    ['B4', 'not eligible', { days_to_renewal: 9, claims_last_year: 0, documents_complete: false, annual_premium: 2650 }, 'not eligible'],
    ['B5', 'not eligible', { days_to_renewal: 75, claims_last_year: 0, documents_complete: true, annual_premium: 1990 }, 'not eligible'],
    [
      'B6',
      'needs a person',
      { days_to_renewal: -6, claims_last_year: 0, documents_complete: true, annual_premium: 2440 },
      'needs a person',
    ],
    [
      'B7',
      'needs a person',
      { days_to_renewal: 25, claims_last_year: 1, documents_complete: true, annual_premium: 24800 },
      'needs a person',
    ],
    ['B8', 'missing information', { days_to_renewal: 12, documents_complete: true, annual_premium: 640 }, 'not decided'],
  ];
  const benchmark = {
    methodology: 'Hand-written cases covering each outcome, including a missing fact; expected answers set by the (fictional) desk.',
    items: cases.map(([id, category, facts, expected]) => ({ id, category, input: JSON.stringify(facts), expected })),
  };
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: SPECIALIST, version, creatorDid: 'did:xo:demo-harbour-brokers' })
    .setCompatibility({
      modelFamilies: ['claude', 'gpt', 'gemini', 'generic'].map((family) => ({
        family: family as 'claude',
        minCapability: ['chat'],
        consumes: ['knowledge_graph', 'decision_trees', 'reasoning_traces', 'prompt_strategies', 'safety_rules'],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: 'insurance renewals (demonstration)',
      description:
        'Insurance Renewal Specialist: decides whether a policy is eligible for an automatic renewal quote, and when a person must look',
      scope: ['home, motor, contents and landlord renewals'],
      limitations: [
        'a demonstration package with fictional rules: not for real policies',
        'does not price a renewal',
        'refers lapsed policies and large premiums to a person',
      ],
      tags: ['demo', 'renewals'],
    })
    .setCapabilities([
      {
        id: 'renewal_note',
        name: 'Renewal note',
        description: 'Write a short note for the person sending a renewal: what was decided and why, citing the desk’s knowledge',
        providerCompatibility: ['claude', 'gpt', 'gemini', 'generic'],
        requiredComponents: ['knowledge_graph'],
        estimatedCost: { currency: 'USD', amount: 0.002 },
        estimatedLatencyMs: 2000,
        confidence: { score: 0.7, basis: 'self_reported' },
        execution: {
          mode: 'model',
          inputSchema: {
            type: 'object',
            properties: {
              days_to_renewal: { type: 'number' },
              claims_last_year: { type: 'number' },
              product: { type: 'string' },
            },
            required: ['days_to_renewal'],
          },
        },
      } as never,
    ])
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: enc(knowledge), required: true })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc({ trees: [tree] }), required: true })
    .addComponent({
      kind: 'reasoning_traces',
      path: 'traces/traces.jsonl',
      data: new TextEncoder().encode(traces.map((t) => JSON.stringify(t)).join('\n')),
      required: false,
    })
    .addComponent({ kind: 'prompt_strategies', path: 'prompts/strategies.json', data: enc(strategies), required: false })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc(rules), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc(benchmark), required: true })
    .build();
  if (!built.ok) throw new Error(`the renewal specialist did not build: ${JSON.stringify(built.error)}`);
  return Buffer.from(await packBundle(built.value));
}
