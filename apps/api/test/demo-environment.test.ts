/**
 * ADR 0095 §WS3 — the demo, end to end, with the demo's own pieces: PolicyDesk (scripts/demo/policydesk.mjs), the Insurance
 * Renewal Specialist built with the package SDK (scripts/demo/renewal-specialist.ts) and the seed that sets the workspace up
 * through XO's HTTP API (scripts/demo/seed.ts). The seven checks of docs/DEMO.md, but check 7 (privacy payloads), which
 * privacy-modes.test.ts proves on the provider-bound payload.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TestServer, withTempDir } from './test-helpers.js';
// @ts-expect-error a plain JavaScript demo script, without types
import { server as deskServer, DESK_KEY } from '../../../scripts/demo/policydesk.mjs';
import { seed, upgrade } from '../../../scripts/demo/seed.js';

const desk = deskServer as Server;

type Classification = { situation: string; headline: string; xos: { name: string; version: string }[]; proposalId?: string };
type Run = {
  runId: string;
  state: string;
  outputs?: Record<string, unknown>;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
};

test('the demo: one workspace, the seven checks', async () => {
  await new Promise<void>((r) => desk.listen(0, '127.0.0.1', () => r()));
  const port = (desk.address() as AddressInfo).port;
  const D = `http://127.0.0.1:${port}`;
  const deskGet = async (path: string) =>
    (await fetch(`${D}/api${path}`, { headers: { 'x-policydesk-key': DESK_KEY as string } })).json() as Promise<Record<string, unknown>>;
  try {
    await withTempDir('xo-demo-', async (dir) => {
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
        const seeded = await seed({ api: server.baseUrl, key: server.apiKey, desk: D });
        assert.equal(seeded.fresh, true);
        const base = `/workspaces/${seeded.workspaceId}`;
        const design = async (goal: string) => {
          const r = await server.request('POST', `${base}/workflow-designs`, { goal });
          assert.equal(r.status, 201, r.bodyText);
          return r.json<{ designs: { designId: string; digest: string; trace: { classification: Classification } }[] }>().designs[0]!;
        };
        const wfs = (await server.request('GET', `${base}/constructed-workflows`)).json<{ workflows: { workflowId: string }[] }>()
          .workflows;
        const wf = wfs[0]!.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;

        // 1. a deterministic goal does not use the XO
        const weekly = await design('Every Friday, email me the number of policies due for renewal');
        assert.equal(weekly.trace.classification.situation, 'workflow', weekly.trace.classification.headline);

        // 2. eligibility uses it: identity, version, the answer, its basis and the safety outcome
        const eligible = await design('Find policies due for renewal and identify which ones are eligible');
        assert.deepEqual(
          eligible.trace.classification.xos.map((x) => `${x.name} ${x.version}`),
          ['renewal_specialist 1.0.0'],
        );
        const tried = await server.request('POST', `${base}/xos/decide`, {
          decision: 'decisions.renewal_specialist__renewal_eligibility.decide',
          facts: { days_to_renewal: '25', claims_last_year: '1', documents_complete: 'yes', annual_premium: '24800' },
        });
        assert.equal(tried.status, 200, tried.bodyText);
        const said = JSON.stringify(tried.json());
        assert.match(said, /needs a person/);
        assert.match(said, /renewal_specialist/);
        assert.match(said, /large premium/);

        // 3. the seeded run: retrieve, evaluate, the organisation's rule, exclusions, a person, approve, create, read back, audit
        const waiting = (await server.request('GET', `${base}/constructed-runs/waiting`)).json<{ waiting: Run['waitingFor'] }>().waiting;
        const seededRun = waiting.find((w) => /Anika Rao/.test(w.summary))!;
        const s = seededRun.summary;
        for (const name of ['Anika Rao', 'Ben Okafor', 'Farid Haddad', 'Jonas Berg']) assert.match(s, new RegExp(`${name} \\(`));
        assert.match(s, /Left out:.*Elena Petrova \(not decided: claims last year missing\)/);
        assert.match(s, /Isha Kapoor \(the organisation’s rule “Landlord renewals go to a person”/);
        assert.match(s, /For a person: Hugo Weber \(needs a person, says renewal_specialist 1\.0\.0: the policy has lapsed\)/);
        assert.doesNotMatch(s.split('Left out:')[0]!, /Chloe Martin|Dev Malhotra|Grace Lin|Kemi Adeyemi/, 'not eligible: not acted on');
        const done = (
          await server.request('POST', `${W}/runs/${seededRun.runId}/approvals/${seededRun.approvalId}`, {
            action: 'approve',
            digest: seededRun.digest,
          })
        ).json<{ run: Run }>().run;
        assert.equal(done.state, 'completed', JSON.stringify(done).slice(0, 400));
        for (const no of ['HB-1001', 'HB-1002', 'HB-1006', 'HB-1010'])
          assert.equal((await deskGet(`/quotes?policy=${no}`))['found'], true, no);
        for (const no of ['HB-1003', 'HB-1005', 'HB-1008', 'HB-1009'])
          assert.equal((await deskGet(`/quotes?policy=${no}`))['found'], false, no);
        const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
        assert.match(audit, /xo_proposal|workflow|approv/i);

        // 5. PolicyDesk updates a policy and tells XO: a run for that record alone (its quote exists, so it is not made again)
        const before = (await server.request('GET', `${W}/runs`)).json<{ runs: unknown[] }>().runs.length;
        await fetch(`${D}/api/policies/HB-1006`, {
          method: 'POST',
          headers: { 'x-policydesk-key': DESK_KEY as string, 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'reviewed' }),
        });
        let evRun: Run | undefined;
        for (let i = 0; i < 40 && evRun === undefined; i++) {
          const runs = (await server.request('GET', `${W}/runs`)).json<{ runs: { runId: string }[] }>().runs;
          if (runs.length > before) evRun = (await server.request('GET', `${W}/runs/${runs[0]!.runId}`)).json<{ run: Run }>().run;
          else await new Promise((r) => setTimeout(r, 100));
        }
        assert.ok(evRun !== undefined, (await (await fetch(`${D}/`)).text()).split('What PolicyDesk told XO')[1]?.slice(0, 600));
        // it read the one policy the event named, found its quote already made, and so had nothing to ask a person
        assert.deepEqual(evRun.outputs, { records: 1 });
        assert.equal(evRun.state, 'completed');
        assert.deepEqual(evRun.waitingFor, []);

        // 4. a goal no XO covers: the gap is said and noted as a proposal, never more
        const contract = await design('Review each supplier contract and flag those whose indemnity clause is unlimited');
        assert.equal(contract.trace.classification.situation, 'no_xo');
        const proposals = (await server.request('GET', `${base}/xo-proposals`)).json<{
          proposals: { stage: string; seenIn: unknown[] }[];
        }>().proposals;
        assert.equal(proposals.length, 1);
        assert.equal(proposals[0]!.stage, 'detected');
        assert.equal(proposals[0]!.seenIn.length, 2, 'the seed asked the same once already');
        const xos = (await server.request('GET', `${base}/xos`)).json<{ xos: { name: string }[] }>().xos;
        assert.deepEqual(
          xos.map((x) => x.name),
          ['renewal_specialist'],
          'nothing was made by itself',
        );

        // 6. an upgrade: the approved workflow stays on the version it was approved with; a new design uses the new one
        await upgrade({ api: server.baseUrl, key: server.apiKey, desk: D }, seeded.workspaceId);
        const stale = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.notEqual(stale.state, 'waiting', 'a version no one approved is not run');
        const fresh = await design('Find policies due for renewal and identify which ones are eligible');
        assert.deepEqual(
          fresh.trace.classification.xos.map((x) => x.version),
          ['1.1.0'],
        );
      } finally {
        await server.stop();
      }
    });
  } finally {
    desk.close();
  }
});
