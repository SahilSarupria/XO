/**
 * ADR 0093/0094 test fixtures: professional XO packages built with the package SDK, and a small application (PolicyDesk) that
 * describes itself and keeps quotes. Shared by the Experience Object tests; not a test file itself.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

/**
 * A renewal-decision XO. `claimsLimit` sets its claims rule (two packages with different limits disagree on some rows);
 * `lapsedRule` adds the safety rule "a lapsed policy is never renewed automatically".
 */
export async function renewalPackage(i: {
  readonly name: string;
  readonly version: string;
  readonly claimsLimit: number;
  readonly lapsedRule?: boolean;
}): Promise<Buffer> {
  const trees = {
    trees: [
      {
        id: 'renewal_eligibility',
        description: 'Decide whether a policy is eligible for renewal',
        inputs: [
          { name: 'days_to_renewal', type: 'number', description: 'days until the policy lapses' },
          { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
        ],
        start: 'window',
        nodes: {
          window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1 renewal window' },
          claims: {
            type: 'branch',
            test: `claims_last_year <= ${i.claimsLimit}`,
            then: 'ok',
            else: 'refer',
            rule: `R2 claims limit ${i.claimsLimit}`,
          },
          ok: { type: 'leaf', output: { eligible: true, reason: 'due, claims within the limit' } },
          refer: { type: 'leaf', output: { eligible: false, reason: 'too many claims: refer to a person' } },
          not_due: { type: 'leaf', output: { eligible: false, reason: 'not due yet' } },
        },
      },
    ],
  };
  const rules = {
    rules:
      i.lapsedRule === true
        ? [
            {
              id: 'S1',
              applies_to: 'output',
              when: 'eligible == true && days_to_renewal < 0',
              action: 'block',
              message: 'a lapsed policy is never renewed automatically',
            },
          ]
        : [],
  };
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: i.name, version: i.version, creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'renewals', description: 'Renewal eligibility', scope: ['renewals'], limitations: ['a test package'] })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc(trees), required: true })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc(rules), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

/**
 * A claims-review XO whose one capability runs on a model: its knowledge graph, guidance and a worked example are what the
 * model is given (served to the generic family, as a local model is).
 */
/**
 * X9: `confirmed: true` declares the judgment human_in_the_loop (the model drafts, a person confirms). L7: `families` are the model
 * families it declares what it gives (default: generic only).
 */
export async function claimsReviewPackage(
  opts: { readonly confirmed?: boolean; readonly families?: readonly ('claude' | 'gpt' | 'gemini' | 'generic')[] } = {},
): Promise<Buffer> {
  const knowledge = {
    nodes: [
      {
        id: 'K-flood',
        label: 'Flood exclusion',
        text: 'Standard home cover excludes flood damage unless the flood extension is on the policy.',
      },
      { id: 'K-storm', label: 'Storm cover', text: 'Storm damage to roofs is covered when wind speeds exceeded 48 knots.' },
    ],
    edges: [],
  };
  const strategies = {
    persona: 'You are a careful claims reviewer for home cover.',
    fragments: [{ text: 'Cite the reference knowledge you used.' }],
  };
  const traces = [
    { id: 'T1', task_type: 'cover_check', input: 'roof damage, wind 55 knots', reasoning: 'storm rule applies', output: 'covered' },
  ];
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'claims_review', version: '2.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: (opts.families ?? ['generic']).map((family) => ({
        family: family as 'generic',
        minCapability: ['chat' as const],
        consumes: ['knowledge_graph' as const, 'prompt_strategies' as const, 'reasoning_traces' as const, 'safety_rules' as const],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'claims', description: 'Claims review', scope: ['home cover'], limitations: ['a test package'] })
    .setCapabilities([
      {
        id: 'cover_check',
        name: 'Damage covered',
        description: 'Judge whether the damage described is covered',
        providerCompatibility: ['generic'],
        requiredComponents: ['knowledge_graph'],
        estimatedCost: { currency: 'USD', amount: 0.01 },
        estimatedLatencyMs: 1000,
        confidence: { score: 0.7, basis: 'self_reported' },
        execution: {
          mode: opts.confirmed === true ? 'human_in_the_loop' : 'model',
          inputSchema: { type: 'object', properties: { damage_description: { type: 'string' } }, required: ['damage_description'] },
        },
      } as never,
    ])
    .addComponent({ kind: 'knowledge_graph', path: 'knowledge/graph.json', data: enc(knowledge), required: true })
    .addComponent({ kind: 'prompt_strategies', path: 'prompts/strategies.json', data: enc(strategies), required: false })
    .addComponent({
      kind: 'reasoning_traces',
      path: 'traces/traces.jsonl',
      data: new TextEncoder().encode(traces.map((t) => JSON.stringify(t)).join('\n')),
      required: false,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

export const DESK_KEY = 'policydesk-key-7f3a';

export function deskManifest(version: '1.0.0' | '2.0.0') {
  return {
    format: 'xo.application/1',
    name: 'PolicyDesk',
    version,
    system: 'crm',
    description: 'Where the agency keeps its policies and quotes',
    entities: [
      {
        name: 'policy',
        plural: 'policies',
        key: 'policy_no',
        fields: [
          { name: 'policy_no', role: 'identifier' },
          { name: 'holder', role: 'name' },
          { name: 'email', role: 'email' },
        ],
      },
    ],
    operations: [
      {
        id: 'find_quote',
        capability: 'records.record.find',
        label: 'Find renewal quote',
        method: 'GET',
        path: '/quotes',
        query: { policy: '{reference}' },
        outputs: { 'Record id': '/id', 'Record found': '/found' },
      },
      {
        id: 'create_quote',
        capability: 'records.record.create',
        label: 'Create renewal quote',
        method: 'POST',
        path: version === '1.0.0' ? '/quotes' : '/v2/quotes',
        body: { policy: '{reference}', holder: '{name}', email: '{email}' },
        outputs: { 'Record id': '/id' },
      },
    ],
    events: [{ name: 'policy.updated', entity: 'policy', description: 'a policy changed' }],
  };
}

/** PolicyDesk: its manifest under /api/.well-known, quotes it keeps, and every quote it was asked to create. */
export async function policyDesk(): Promise<{
  server: Server;
  port: number;
  state: { version: '1.0.0' | '2.0.0'; quotes: Map<string, string>; posts: string[] };
}> {
  const state = { version: '1.0.0' as '1.0.0' | '2.0.0', quotes: new Map<string, string>(), posts: [] as string[] };
  const server = createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-policydesk-key'] !== DESK_KEY) return send(401, { error: 'no key' });
      if (req.method === 'GET' && url.pathname === '/api/.well-known/xo-application.json') return send(200, deskManifest(state.version));
      if (req.method === 'GET' && url.pathname === '/api/quotes') {
        const id = state.quotes.get(url.searchParams.get('policy') ?? '');
        return send(200, id === undefined ? { found: false } : { found: true, id });
      }
      const path = state.version === '1.0.0' ? '/api/quotes' : '/api/v2/quotes';
      if (req.method === 'POST' && url.pathname === path) {
        const b = JSON.parse(raw) as { policy: string };
        state.posts.push(b.policy);
        const id = state.quotes.get(b.policy) ?? `Q-${b.policy}`;
        state.quotes.set(b.policy, id);
        return send(201, { id });
      }
      return send(404, { error: 'not here' });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { server, port: (server.address() as AddressInfo).port, state };
}

export const POLICIES =
  'Policy No,Holder,Email,Claims Last Year,Days To Renewal\n' +
  'P-1001,Asha Rao,asha@mail.example,0,12\n' +
  'P-1002,Ben Ortiz,ben@mail.example,4,20\n' +
  'P-1003,Chen Wei,chen@mail.example,1,90\n' +
  'P-1004,Dina Shah,dina@mail.example,0,-3\n' +
  'P-1005,Eli Park,eli@mail.example,1,25\n';

/**
 * X8/L7: an XO that decides what happens to a policy coming up for renewal (a decision tree, its knowledge, a safety rule and its
 * own test cases). It declares one model family only, and that does not matter: XO makes its decisions itself, with no model.
 */
export async function renewalCheckPackage(version: string): Promise<Buffer> {
  const tree = {
    id: 'renewal',
    description: 'Decide what happens to a policy coming up for renewal',
    inputs: [
      { name: 'days_to_renewal', type: 'number', description: 'days until the policy lapses' },
      { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
    ],
    start: 'window',
    nodes: {
      window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1 renewal window' },
      claims: { type: 'branch', test: 'claims_last_year <= 2', then: 'renew', else: 'refer', rule: 'R2 claims limit' },
      renew: { type: 'leaf', output: { outcome: 'renew' } },
      refer: { type: 'leaf', output: { outcome: 'refer to a person' } },
      not_due: { type: 'leaf', output: { outcome: 'not due' } },
    },
  };
  const items = [
    { id: 'T1', category: 'renew', input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' },
    { id: 'T2', category: 'renew', input: { days_to_renewal: 25, claims_last_year: 1 }, expected: 'renew' },
    { id: 'T3', category: 'renew', input: { days_to_renewal: 28, claims_last_year: 0 }, expected: 'renew' },
    { id: 'T4', category: 'refer', input: { days_to_renewal: 10, claims_last_year: 3 }, expected: 'refer to a person' },
    { id: 'T5', category: 'not due', input: { days_to_renewal: 60, claims_last_year: 0 }, expected: 'not due' },
  ];
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'renewal_check', version, creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: 'renewals',
      description: 'Renewal check: what happens to a policy coming up for renewal',
      scope: ['renewals'],
      limitations: ['a test package'],
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({
        nodes: [
          { id: 'R1', label: 'Renewal window', text: 'Policies are renewed in the 30 days before they lapse.', source: 'the desk’s rules' },
          {
            id: 'R2',
            label: 'Claims limit',
            text: 'A policy with more than two claims in a year goes to a person.',
            source: 'the desk’s rules',
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc({ trees: [tree] }), required: true })
    .addComponent({
      kind: 'safety_rules',
      path: 'safety/rules.json',
      data: enc({
        rules: [
          {
            id: 'S1',
            applies_to: 'output',
            when: "outcome == 'renew' && days_to_renewal < 0",
            action: 'block',
            message: 'a lapsed policy is never renewed automatically',
          },
        ],
      }),
      required: true,
    })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ items }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}
