/**
 * ADR 0093 — the vertical demonstration, end to end on one engine:
 *
 * 1. an organisation has its policy list (rows: policy number, holder, email, claims last year, days to renewal);
 * 2. a professional XO is installed from the Library: a renewal decision and a safety rule ("a lapsed policy is never renewed
 *    automatically");
 * 3. an application, PolicyDesk, describes itself at /.well-known/xo-application.json; a manager attaches it, and its operations
 *    arrive NOT checked; a manager checks them;
 * 4. a goal in plain words is designed from the XO's decision and the application's operation, approved, and run: XO decides each
 *    row, the safety rule withholds one decision, a person approves, and quotes are created only for the eligible rows;
 * 5. the application asks XO for a decision with its own key, and sends a declared event that starts the subscribed workflow;
 * 6. the application ships v2 with a changed operation: XO proposes the upgrade, a manager applies it, the changed operation is no
 *    longer checked and the workflow does not use it until it is checked again;
 * 7. the organisation is exported as a signed, versioned private package and imported into another workspace, where its
 *    knowledge is proposed for review, never approved by importing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';

const POLICIES =
  'Policy No,Holder,Email,Claims Last Year,Days To Renewal\n' +
  'P-1001,Asha Rao,asha@mail.example,0,12\n' +
  'P-1002,Ben Ortiz,ben@mail.example,4,20\n' +
  'P-1003,Chen Wei,chen@mail.example,1,90\n' +
  'P-1004,Dina Shah,dina@mail.example,0,-3\n' +
  'P-1005,Eli Park,eli@mail.example,1,25\n';
const GOAL = 'Check which policies are eligible for renewal, then create a renewal quote in PolicyDesk for those who are eligible';
const DECISION = 'decisions.renewal_desk__renewal_eligibility.decide';

/** A professional XO: one decision tree and one safety rule. */
async function renewalDesk(version = '1.2.0', variant: 'as_is' | 'stricter' | 'asks_region' = 'as_is'): Promise<Buffer> {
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

const KEY = 'policydesk-key-7f3a';

function manifest(version: '1.0.0' | '2.0.0') {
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

function policyDesk() {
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

type App = {
  applicationId: string;
  integrationId: string;
  version: string;
  operations: { id: string; operationId: string }[];
  pending?: { digest: string; version: string; diff: { changed: string[]; added: string[]; removed: string[] } };
};
type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[] };

test('an application and a professional XO plug into one organisation: decide, act, upgrade safely, and travel as a package', async () => {
  const desk = policyDesk();
  await new Promise<void>((r) => desk.server.listen(0, '127.0.0.1', () => r()));
  const port = (desk.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-application-xo-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/cb',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(POLICIES))).status, 201);

        // 2. the professional XO, from the Library
        const pkg = await server.request('POST', `${base}/registry/packages`, await renewalDesk());
        assert.equal(pkg.status, 201, pkg.bodyText);
        const installed = await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id });
        assert.equal(installed.status, 201, installed.bodyText);
        const caps = (await server.request('GET', `${base}/capabilities`)).json<{ capabilities: { id: string; state: string }[] }>();
        assert.equal(caps.capabilities.find((c) => c.id === DECISION)?.state, 'authorized');

        // 3. the application describes itself; discovered is not permitted
        const attached = await server.request('POST', `${base}/applications`, {
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-PolicyDesk-Key' },
          key: KEY,
        });
        assert.equal(attached.status, 201, attached.bodyText);
        const { application, appKey } = attached.json<{ application: App; appKey: string }>();
        assert.match(appKey, /^xoapp\./);
        assert.ok(!attached.bodyText.includes(KEY), 'the application’s key is never shown back');
        const I = `${base}/integrations/${application.integrationId}`;
        const integration = (await server.request('GET', `${base}/integrations`))
          .json<{
            integrations: { integrationId: string; name: string; operations: { operationId: string; verified?: unknown }[] }[];
          }>()
          .integrations.find((i) => i.integrationId === application.integrationId)!;
        assert.equal(integration.name, 'PolicyDesk');
        assert.ok(
          integration.operations.every((o) => o.verified === undefined),
          'every operation starts not checked',
        );
        // its integration goes with the application, never on its own
        assert.equal((await server.request('DELETE', I)).status, 412);

        const op = (id: string) => application.operations.find((o) => o.id === id)!.operationId;
        const check = async (id: string, sample: Record<string, string>) => {
          const first = await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample });
          const r = first.json<{ verified: boolean; digest?: string }>();
          if (r.verified) return;
          const ok = await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample, confirm: r.digest });
          assert.equal(ok.json<{ verified: boolean }>().verified, true, ok.bodyText);
        };
        await check('find_quote', { reference: 'P-0000' });
        await check('create_quote', { reference: 'P-TEST', name: 'Test', email: 'test@mail.example' });
        desk.state.quotes.clear();
        desk.state.posts.length = 0;

        // 4. one goal, from the XO's decision and the application's operation, on the one engine
        const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{
          designs: {
            designId: string;
            digest: string;
            trace: {
              capabilities?: {
                uses: {
                  capability: string;
                  when?: { column: string; is: string };
                  inputs: Record<string, unknown>;
                  means: { name: string; package?: { version: string } };
                }[];
              };
            };
          }[];
        }>().designs[0]!;
        const uses = d.trace.capabilities?.uses ?? [];
        assert.deepEqual(
          uses.map((u) => [u.capability, u.means.name, u.when?.column ?? null]),
          [
            [DECISION, 'renewal_desk', null],
            ['records.record.create', 'PolicyDesk', 'Eligible'],
          ],
          JSON.stringify(d.trace),
        );
        assert.deepEqual(uses[0]!.inputs, {
          days_to_renewal: { column: 'Days To Renewal' },
          claims_last_year: { column: 'Claims Last Year' },
        });
        assert.equal(uses[0]!.means.package?.version, '1.2.0');
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run.state, 'waiting', JSON.stringify(run));
        const a = run.waitingFor[0]!;
        assert.match(a.summary, /Asha Rao/);
        assert.match(a.summary, /Eli Park/);
        assert.doesNotMatch(a.summary, /Ben Ortiz \(|Chen Wei \(/);
        const done = (
          await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
        ).json<{
          run: Run;
        }>().run;
        assert.equal(done.state, 'completed', JSON.stringify(done));
        // the safety rule withheld the lapsed policy's decision, so no quote was made for it
        assert.deepEqual([...desk.state.quotes.keys()].sort(), ['P-1001', 'P-1005']);

        // V6: a rule tried on this month's runs before it is stated: no quote for a policy with any claim last year would have
        // stopped Eli Park's quote (one claim); a rule naming a fact the rows lack could not be checked, so it would stop both
        const sim = await server.request('POST', `${base}/organisation/policies/simulate`, {
          name: 'No quote after a claim',
          applies: { kind: 'capability', id: 'records.record.create' },
          when: 'claims_last_year > 0',
          because: 'an underwriter looks at these',
        });
        assert.equal(sim.status, 200, sim.bodyText);
        const sv = sim.json<{
          rule: string;
          workflows: { checked: number; wouldStop: number; couldNotCheck: number; examples: { row: string; outcome: string }[] }[];
          totals: { wouldStop: number };
        }>();
        assert.equal(
          sv.rule,
          'XO does not use “records.record.create” when claims last year is more than 0, because an underwriter looks at these.',
        );
        assert.deepEqual([sv.workflows[0]!.checked, sv.workflows[0]!.wouldStop, sv.workflows[0]!.couldNotCheck], [2, 1, 0]);
        assert.match(sv.workflows[0]!.examples[0]!.row, /Eli Park/);
        const unknownFact = (
          await server.request('POST', `${base}/organisation/policies/simulate`, {
            name: 'Region check',
            applies: { kind: 'any' },
            when: "region == 'north'",
            because: 'testing',
          })
        ).json<{ totals: { checked: number; wouldStop: number; couldNotCheck: number } }>().totals;
        // every row the decision read (5) and the two quotes prepared: none has a region
        assert.deepEqual(unknownFact, { runs: 1, checked: 7, wouldStop: 0, wouldReview: 0, couldNotCheck: 7 });
        assert.equal((await server.request('GET', `${base}/organisation/policies`)).status, 200);

        // A1: a run's progress as server-sent events; a finished run sends its state once and ends
        const evs = await server.request('GET', `${W}/runs/${a.runId}/events`);
        assert.equal(evs.status, 200);
        assert.match(evs.bodyText, /^event: run\ndata: \{/);

        // V3: every decision and withheld row in plain words, with what it went by
        type Ex = {
          rows: {
            label: string;
            decisions: {
              decided: boolean;
              withheld?: string;
              because: string[];
              facts: Record<string, string>;
              xo: string;
              rules: string[];
            }[];
          }[];
          total: number;
        };
        const ex = await server.request('GET', `${W}/runs/${a.runId}/explain`);
        assert.equal(ex.status, 200, ex.bodyText);
        const exv = ex.json<Ex>();
        assert.equal(exv.rows.length, exv.total);
        const asha = exv.rows.find((r) => /Asha Rao/.test(r.label))!.decisions[0]!;
        assert.equal(asha.decided, true);
        assert.equal(asha.xo, 'renewal_desk@1.2.0');
        assert.ok(asha.because.includes('claims last year is at most 2: yes (R2 claims limit)'), JSON.stringify(asha.because));
        assert.ok(Object.keys(asha.facts).length > 0);
        const dina = exv.rows.find((r) => /Dina/.test(r.label))!.decisions[0]!;
        assert.equal(dina.decided, false);
        assert.match(dina.withheld ?? '', /never renewed automatically/);
        assert.equal((await server.request('GET', `${W}/runs/${a.runId}/explain?row=0`)).json<Ex>().rows.length, 1);

        // X11: the XO's five row decisions are counted; the withheld one is an abstention, the approval agrees with the rest
        const q1 = (await server.request('GET', `${base}/xo-quality`)).json<{
          xos: { xo: string; last: { decisions: number; abstained: number; agreed: number; overridden: number } }[];
        }>().xos;
        const desk1 = q1.find((x) => x.xo === 'xo:renewal_desk');
        assert.ok(desk1, JSON.stringify(q1));
        assert.deepEqual([desk1.last.decisions, desk1.last.abstained, desk1.last.agreed, desk1.last.overridden], [5, 1, 4, 0]);
        // a reviewer overrides the decision on one row (Asha Rao's): agreement goes down, overrides up
        const ov = await server.request('POST', `${W}/runs/${a.runId}/rows/0/override`, {});
        assert.equal(ov.status, 200, ov.bodyText);
        assert.equal((await server.request('POST', `${W}/runs/${a.runId}/rows/99/override`, {})).status, 404);
        const desk2 = (await server.request('GET', `${base}/xo-quality`))
          .json<{ xos: { xo: string; last: { agreed: number; overridden: number; agreementRate: number } }[] }>()
          .xos.find((x) => x.xo === 'xo:renewal_desk')!;
        assert.deepEqual([desk2.last.agreed, desk2.last.overridden, desk2.last.agreementRate], [3, 1, 0.75]);

        // 5. the application uses XO with its own key
        const asApp = (method: string, path: string, body?: unknown, key = appKey) =>
          server.request(method, path, body, { authorization: `Bearer ${key}` });
        const me = (await asApp('GET', '/apps/v1/me')).json<{ application: { name: string }; decisions: { decision: string }[] }>();
        assert.equal(me.application.name, 'PolicyDesk');
        assert.deepEqual(
          me.decisions.map((x) => x.decision),
          [DECISION],
        );
        const decided = (
          await asApp('POST', '/apps/v1/decide', { decision: DECISION, facts: { days_to_renewal: 10, claims_last_year: 3 } })
        ).json<{
          decided: boolean;
          answer: Record<string, string>;
          decisionId: string;
        }>();
        assert.equal(decided.decided, true);
        assert.match(decided.decisionId, /^xa\./);
        assert.equal(decided.answer['Eligible'], 'no');
        assert.match(decided.answer['Decided by'] ?? '', /R2 claims limit/);
        const lapsed = (
          await asApp('POST', '/apps/v1/decide', { decision: DECISION, facts: { days_to_renewal: -1, claims_last_year: 0 } })
        ).json<{
          decided: boolean;
          withheld?: string;
        }>();
        assert.equal(lapsed.decided, false);
        assert.match(lapsed.withheld ?? '', /never renewed automatically/);
        // V4: the application reports how its decision turned out; it counts in the XO's quality; an unknown id is refused
        const rep = await asApp('POST', '/apps/v1/outcomes', {
          outcomes: [
            { decisionId: decided.decisionId, outcome: 'corrected' },
            { decisionId: 'xa.someone_else.0000.0', outcome: 'confirmed' },
          ],
        });
        assert.equal(rep.status, 200, rep.bodyText);
        assert.deepEqual(rep.json(), { recorded: 1, unknown: ['xa.someone_else.0000.0'] });
        assert.equal((await asApp('POST', '/apps/v1/outcomes', { decisionId: 'xa.x.y.0', outcome: 'confirmed' })).status, 404);
        assert.equal((await asApp('POST', '/apps/v1/outcomes', { decisionId: decided.decisionId, outcome: 'maybe' })).status, 400);
        const desk3 = (await server.request('GET', `${base}/xo-quality`))
          .json<{ xos: { xo: string; last: { decisions: number; abstained: number; overridden: number } }[] }>()
          .xos.find((x) => x.xo === 'xo:renewal_desk')!;
        assert.deepEqual([desk3.last.decisions, desk3.last.abstained, desk3.last.overridden], [7, 2, 2]);
        assert.equal((await asApp('GET', '/apps/v1/me', undefined, `${appKey.slice(0, -4)}AAAA`)).status, 401);
        assert.equal((await server.request('GET', '/apps/v1/me')).status, 401, 'a person’s key is not an application’s');

        // an event it declared starts the workflow subscribed to it; the same event twice starts nothing more
        assert.equal((await asApp('POST', '/apps/v1/events', { event: 'policy.deleted' })).status, 400);
        assert.equal(
          (
            await server.request('PUT', `${base}/applications/${application.applicationId}/subscriptions`, {
              event: 'policy.updated',
              workflowId: wf,
            })
          ).status,
          200,
        );
        // a new policy arrives in the list; the application says a policy changed
        const more = 'Policy No,Holder,Email,Claims Last Year,Days To Renewal\nP-1006,Fay Lim,fay@mail.example,0,7\n';
        assert.equal((await server.request('POST', `${base}/sources?filename=policies-new.csv`, Buffer.from(more))).status, 201);
        const ev = (await asApp('POST', '/apps/v1/events', { event: 'policy.updated', id: 'evt-1' })).json<{
          started: { runId: string; state: string }[];
        }>();
        assert.equal(ev.started.length, 1, JSON.stringify(ev));
        assert.equal(ev.started[0]!.state, 'waiting', 'a run an application starts still waits for a person');
        const again = (await asApp('POST', '/apps/v1/events', { event: 'policy.updated', id: 'evt-1' })).json<{ duplicate?: boolean }>();
        assert.equal(again.duplicate, true);
        const evRun = (await server.request('GET', `${W}/runs/${ev.started[0]!.runId}`)).json<{ run: Run }>().run;
        const ea = evRun.waitingFor[0]!;
        assert.match(ea.summary, /Fay Lim/);
        // what was done is never done again; a decision the safety rule withheld says so
        assert.match(ea.summary, /Asha Rao \(done before/);
        assert.match(ea.summary, /Dina Shah \(withheld by renewal_desk’s safety rules: a lapsed policy is never renewed automatically\)/);
        await server.request('POST', `${W}/runs/${ea.runId}/approvals/${ea.approvalId}`, { action: 'approve', digest: ea.digest });
        assert.deepEqual(desk.state.posts, ['P-1001', 'P-1005', 'P-1006']);

        // 6. the application ships v2: XO proposes the upgrade; applying it un-checks what changed
        desk.state.version = '2.0.0';
        const changed = (await asApp('POST', '/apps/v1/changed')).json<{ changed: boolean }>();
        assert.equal(changed.changed, true);
        const seen = (await server.request('GET', `${base}/applications/${application.applicationId}`)).json<{ application: App }>()
          .application;
        assert.equal(seen.version, '1.0.0', 'nothing changes until a manager applies it');
        assert.deepEqual(seen.pending?.diff.changed, ['create_quote']);
        assert.equal(seen.pending?.version, '2.0.0');
        const up = await server.request('POST', `${base}/applications/${application.applicationId}/upgrade`, {
          digest: seen.pending!.digest,
        });
        assert.equal(up.status, 200, up.bodyText);
        const after = (await server.request('GET', `${base}/integrations`))
          .json<{
            integrations: { integrationId: string; operations: { operationId: string; label: string; verified?: unknown }[] }[];
          }>()
          .integrations.find((i) => i.integrationId === application.integrationId)!;
        assert.equal(after.operations.find((o) => o.label === 'Create renewal quote')?.verified, undefined);
        assert.notEqual(
          after.operations.find((o) => o.label === 'Find renewal quote')?.verified,
          undefined,
          'what did not change stays checked',
        );
        // the approved workflow does not create anything through an operation no one has checked
        desk.state.quotes.clear();
        const held = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        const hw = held.waitingFor[0];
        if (hw !== undefined)
          await server.request('POST', `${W}/runs/${hw.runId}/approvals/${hw.approvalId}`, { action: 'approve', digest: hw.digest });
        assert.equal(desk.state.posts.length, 3, `nothing was sent through the changed operation (${held.state})`);

        // 7. the organisation as a signed, versioned private package
        const org = (await server.request('GET', `${base}/organisation`)).json<{ organisation: { entityTypes: { id: string }[] } }>();
        const named = await server.request('POST', `${base}/organisation/answers`, {
          about: 'entity-type',
          entityTypeId: org.organisation.entityTypes[0]!.id,
          name: 'Policies',
          aliases: ['cover'],
        });
        assert.equal(named.status, 201, named.bodyText);
        const snap = await server.request('POST', `${base}/organisation/snapshots`, {});
        assert.equal(snap.status, 201, snap.bodyText);
        const s = snap.json<{ snapshot: { version: string; publicKeyPem: string; contents: Record<string, number> } }>().snapshot;
        assert.equal(s.version, '1.0.0');
        assert.deepEqual(s.contents, {
          statements: 1,
          policies: 0,
          sources: 2,
          workflows: 1,
          integrations: 1,
          applications: 1,
          packages: 1,
        });
        assert.equal(
          (await server.request('POST', `${base}/organisation/snapshots`, {})).json<{ snapshot: { version: string } }>().snapshot.version,
          '1.0.1',
        );
        const dl = (await server.request('GET', `${base}/organisation/snapshots/1.0.0`)).json<{ archive: string }>();
        const bytes = Buffer.from(dl.archive, 'base64');
        for (const secret of [KEY, `127.0.0.1:${port}`, 'asha@mail.example', 'P-1001'])
          assert.ok(!bytes.toString('latin1').includes(secret), `the snapshot holds “${secret}”`);

        const other = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const O = `/workspaces/${other}`;
        const wrongKey = await server.request('POST', `${O}/organisation/snapshots/import`, {
          archive: dl.archive,
          publicKeyPem: (await server.request('POST', `${O}/organisation/snapshots`, {})).json<{ snapshot: { publicKeyPem: string } }>()
            .snapshot.publicKeyPem,
        });
        assert.equal(wrongKey.status, 412, wrongKey.bodyText);
        const imported = await server.request('POST', `${O}/organisation/snapshots/import`, {
          archive: dl.archive,
          publicKeyPem: s.publicKeyPem,
        });
        assert.equal(imported.status, 200, imported.bodyText);
        const im = imported.json<{
          import: {
            signature: string;
            proposed: number;
            changeSetId?: string;
            applications: { name: string }[];
            packages: { name: string }[];
          };
        }>().import;
        assert.equal(im.signature, 'verified');
        assert.equal(im.proposed, 1);
        assert.ok(im.changeSetId !== undefined);
        assert.deepEqual(
          im.applications.map((x) => x.name),
          ['PolicyDesk'],
        );
        assert.deepEqual(
          im.packages.map((x) => x.name),
          ['renewal_desk'],
        );
        // proposed, not approved: the other workspace holds no statement until a person approves the change set
        const otherOrg = (await server.request('GET', `${O}/organisation`)).json<{ statements: unknown[] }>();
        assert.equal(otherOrg.statements.length, 0);
        assert.equal((await server.request('POST', `${O}/organisation/snapshots/import`, { archive: 'bm90IGEgcGFja2FnZQ==' })).status, 400);

        // X10: a stricter version of the XO: before installing it, the workflow is listed with a dry run of its recent rows on
        // both versions; installing it changes nothing for the workflow until a person upgrades it, naming what they looked at
        const v13 = (await server.request('POST', `${base}/registry/packages`, await renewalDesk('1.3.0', 'stricter'))).json<{
          id: string;
        }>().id;
        type Up = {
          workflowId: string;
          from: string;
          to: string;
          canUpgrade: boolean;
          digest: string;
          uses: {
            blockers: string[];
            dryRun?: {
              rows: number;
              changed: number;
              examples: { row: string; before: Record<string, string>; after: Record<string, string> }[];
            };
          }[];
        };
        const pre = await server.request('POST', `${base}/library/installs/preview`, { packageId: v13 });
        assert.equal(pre.status, 200, pre.bodyText);
        const pv = pre.json<{ installed: string[]; workflows: Up[] }>();
        assert.deepEqual(pv.installed, ['1.2.0']);
        assert.equal(pv.workflows.length, 1);
        const upg = pv.workflows[0]!;
        assert.deepEqual([upg.workflowId, upg.from, upg.to, upg.canUpgrade], [wf, '1.2.0', '1.3.0', true]);
        const dry = upg.uses[0]!.dryRun!;
        assert.ok(dry.rows >= 5, JSON.stringify(dry));
        // Eli Park has one claim: eligible under 1.2.0, referred under 1.3.0
        const eli = dry.examples.find((x) => /Eli Park/.test(x.row));
        assert.ok(eli, JSON.stringify(dry.examples));
        assert.equal(eli.before['Eligible'], 'yes');
        assert.equal(eli.after['Eligible'], 'no');
        assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: v13 })).status, 201);
        const waiting = (await server.request('GET', `${W}/upgrade`)).json<{ upgrades: Up[] }>().upgrades;
        assert.equal(waiting.length, 1);
        assert.equal(waiting[0]!.digest, upg.digest, 'the same report before and after installing');
        assert.equal((await server.request('POST', `${W}/upgrade`, { package: 'renewal_desk', digest: 'f'.repeat(64) })).status, 412);
        const moved = await server.request('POST', `${W}/upgrade`, { package: 'renewal_desk', digest: upg.digest });
        assert.equal(moved.status, 200, moved.bodyText);
        assert.deepEqual((await server.request('GET', `${W}/upgrade`)).json<{ upgrades: Up[] }>().upgrades, []);
        const listed = (await server.request('GET', `${base}/constructed-workflows`))
          .json<{
            workflows: {
              workflowId: string;
              upgrades?: { from: string; to: string }[];
              trace: { capabilities?: { uses: { means: { package?: { version: string } } }[] } };
            }[];
          }>()
          .workflows.find((x) => x.workflowId === wf)!;
        assert.deepEqual(
          listed.upgrades?.map((u) => [u.from, u.to]),
          [['1.2.0', '1.3.0']],
        );
        assert.equal(listed.trace.capabilities?.uses[0]!.means.package?.version, '1.3.0');
        // a version that asks for a fact the workflow does not give cannot stand in
        const v14 = (await server.request('POST', `${base}/registry/packages`, await renewalDesk('1.4.0', 'asks_region'))).json<{
          id: string;
        }>().id;
        const blocked = (await server.request('POST', `${base}/library/installs/preview`, { packageId: v14 })).json<{ workflows: Up[] }>()
          .workflows[0]!;
        assert.equal(blocked.canUpgrade, false);
        assert.match(blocked.uses[0]!.blockers.join(' '), /asks for “region”/);
      } finally {
        await server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});
