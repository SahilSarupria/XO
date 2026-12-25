/**
 * The renewal world shared by the application-XO tests (ADR 0093) and the three-part XO test (L10): an organisation's policy list,
 * a professional XO (a renewal decision and a safety rule, in versions), and an application, PolicyDesk, that describes itself and
 * keeps quotes. Fictional throughout.
 */
import { createServer, type IncomingMessage } from 'node:http';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';

export const POLICIES =
  'Policy No,Holder,Email,Claims Last Year,Days To Renewal\n' +
  'P-1001,Asha Rao,asha@mail.example,0,12\n' +
  'P-1002,Ben Ortiz,ben@mail.example,4,20\n' +
  'P-1003,Chen Wei,chen@mail.example,1,90\n' +
  'P-1004,Dina Shah,dina@mail.example,0,-3\n' +
  'P-1005,Eli Park,eli@mail.example,1,25\n';
export const GOAL = 'Check which policies are eligible for renewal, then create a renewal quote in PolicyDesk for those who are eligible';
export const DECISION = 'decisions.renewal_desk__renewal_eligibility.decide';

/** A professional XO: one decision tree and one safety rule. */
export async function renewalDesk(version = '1.2.0', variant: 'as_is' | 'stricter' | 'asks_region' = 'as_is'): Promise<Buffer> {
  const trees = {
    trees: [
      {
        id: 'renewal_eligibility',
        description: 'Decide whether a policy is eligible for renewal',
        inputs: [
          { name: 'days_to_renewal', type: 'number', description: 'days until the policy lapses' },
          { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
          ...(variant === 'asks_region' ? [{ name: 'region', type: 'string', description: 'where the policy is held' }] : []),
        ],
        start: 'window',
        nodes: {
          window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1 renewal window' },
          claims: {
            type: 'branch',
            test: variant === 'stricter' ? 'claims_last_year <= 0' : 'claims_last_year <= 2',
            then: 'ok',
            else: 'refer',
            rule: 'R2 claims limit',
          },
          ok: { type: 'leaf', output: { eligible: true, reason: 'due, claims within the limit' } },
          refer: { type: 'leaf', output: { eligible: false, reason: 'too many claims: refer to a person' } },
          not_due: { type: 'leaf', output: { eligible: false, reason: 'not due yet' } },
        },
      },
    ],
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
    ],
  };
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'renewal_desk', version, creatorDid: 'did:xo:test-creator' })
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

export const KEY = 'policydesk-key-7f3a';

export function manifest(version: '1.0.0' | '2.0.0') {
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
        // relative to the address the application was attached with
        path: version === '1.0.0' ? '/quotes' : '/v2/quotes',
        body: { policy: '{reference}', holder: '{name}', email: '{email}' },
        outputs: { 'Record id': '/id' },
      },
    ],
    events: [{ name: 'policy.updated', entity: 'policy', description: 'a policy changed' }],
  };
}

export function policyDesk() {
  const state = { version: '1.0.0' as '1.0.0' | '2.0.0', quotes: new Map<string, string>(), posts: [] as string[] };
  const server = createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-policydesk-key'] !== KEY) return send(401, { error: 'no key' });
      if (req.method === 'GET' && url.pathname === '/api/.well-known/xo-application.json') return send(200, manifest(state.version));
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
      send(404, { error: 'not here' });
    });
  });
  return { server, state };
}

export type App = {
  applicationId: string;
  integrationId: string;
  version: string;
  operations: { id: string; operationId: string }[];
  pending?: { digest: string; version: string; diff: { changed: string[]; added: string[]; removed: string[] } };
};
export type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[] };
