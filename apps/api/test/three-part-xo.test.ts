/**
 * L10 — the three-part XO model end to end, on one goal and one engine:
 *
 *   professional XO   renewal_desk: a renewal decision and a safety rule, installed from the Library at a version
 *   organisational XO the organisation's own rule ("an underwriter looks at a policy with a claim"), which outranks every installed
 *                     XO, stated with its authority and carried in the organisation's signed snapshot
 *   application XO    PolicyDesk: describes itself, its operations checked by a manager before use
 *
 * through compose (a design from the goal), validate (a dry run that sends nothing), authorise (a manager approves the design's
 * digest), execute (a run, a person's approval, quotes only where every layer allows), verify (every decision row names the XO
 * version and rules it went by, or what withheld it and on whose authority; the audit chain verifies) and learn (a reviewer's
 * override and the application's reported outcome count against the XO's quality, and change nothing in its expertise). Mid-way the
 * XO version the workflow was approved with is revoked: the next run stops at its decision with a reason and sends nothing, while
 * the earlier run keeps its provenance. The package's bytes are the same at the end as when it was published.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { loadArchive } from '../src/library/package-meta.js';
import { workspaceArchivesStore, type WorkspaceDataConfig } from '../src/workspace/workspace-context.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { DECISION, GOAL, KEY, POLICIES, policyDesk, renewalDesk, type App, type Run } from './fixtures/renewal-world.js';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const ORG_RULE = 'Underwriter looks at claims';

interface ExplainedDecision {
  decided: boolean;
  withheld?: string;
  because: string[];
  facts: Record<string, string>;
  xo: string;
  rules: string[];
}
interface Explained {
  rows: { label: string; decisions: ExplainedDecision[] }[];
  total: number;
}

test('L10: a professional, an organisational and an application XO on one goal: compose, validate, authorise, execute, verify, learn; a version revoked mid-way', async () => {
  const desk = policyDesk();
  await new Promise<void>((r) => desk.server.listen(0, '127.0.0.1', () => r()));
  const port = (desk.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-three-part-', async (dir) => {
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

        // ---- the professional XO, published and installed at 1.2.0; its bytes are kept to compare at the end
        const published = await renewalDesk('1.2.0');
        const pkg = await server.request('POST', `${base}/registry/packages`, published);
        assert.equal(pkg.status, 201, pkg.bodyText);
        const packageId = pkg.json<{ id: string }>().id;
        assert.equal((await server.request('POST', `${base}/library/installs`, { packageId })).status, 201);
        const installedBefore = (await server.request('GET', `${base}/library/installs`)).bodyText;

        // ---- the application XO: attached, its operations checked by a manager before anything may use them
        const attached = await server.request('POST', `${base}/applications`, {
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-PolicyDesk-Key' },
          key: KEY,
        });
        assert.equal(attached.status, 201, attached.bodyText);
        const { application, appKey } = attached.json<{ application: App; appKey: string }>();
        const I = `${base}/integrations/${application.integrationId}`;
        const op = (id: string) => application.operations.find((o) => o.id === id)!.operationId;
        for (const [id, sample] of [
          ['find_quote', { reference: 'P-0000' }],
          ['create_quote', { reference: 'P-TEST', name: 'Test', email: 'test@mail.example' }],
        ] as const) {
          const first = (await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample })).json<{
            verified: boolean;
            digest?: string;
          }>();
          if (!first.verified)
            assert.equal(
              (await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample, confirm: first.digest })).json<{
                verified: boolean;
              }>().verified,
              true,
            );
        }
        desk.state.quotes.clear();
        desk.state.posts.length = 0;

        // ---- the organisational XO: its own rule outranks the installed XO, stated with its authority
        const rule = await server.request('POST', `${base}/organisation/policies`, {
          name: ORG_RULE,
          applies: { kind: 'capability', id: DECISION },
          when: 'claims_last_year >= 1',
          because: 'an underwriter looks at every policy with a claim',
        });
        assert.equal(rule.status, 201, rule.bodyText);
        const policyId = rule.json<{ policyId: string }>().policyId;
        const rules = (await server.request('GET', `${base}/organisation/policies`)).json<{
          policies: { policyId: string; name: string; basis?: string }[];
        }>();
        assert.ok(
          rules.policies.some((p) => p.policyId === policyId && p.name === ORG_RULE),
          JSON.stringify(rules),
        );

        // ---- compose: one design from the goal, from the professional XO's decision and the application's operation
        const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
        assert.equal(made.status, 201, made.bodyText);
        const design = made.json<{
          designs: {
            designId: string;
            digest: string;
            trace: { capabilities?: { uses: { capability: string; means: { name: string; package?: { version: string } } }[] } };
          }[];
        }>().designs[0]!;
        const uses = design.trace.capabilities?.uses ?? [];
        assert.deepEqual(
          uses.map((u) => [u.capability, u.means.name]),
          [
            [DECISION, 'renewal_desk'],
            ['records.record.create', 'PolicyDesk'],
          ],
        );
        assert.equal(uses[0]!.means.package?.version, '1.2.0');

        // ---- validate: a dry run shows what would happen, and sends nothing
        const dry = await server.request('POST', `${base}/workflow-designs/${design.designId}/dry-run`, {});
        assert.equal(dry.status, 200, dry.bodyText);
        const dr = dry.json<{ dryRun: { rows: { total: number }; wouldCall: unknown[] } }>().dryRun;
        assert.ok(dr.rows.total >= 5, JSON.stringify(dr));
        assert.deepEqual(desk.state.posts, [], 'a dry run sends nothing');

        // ---- authorise: a manager approves exactly the design they looked at
        const wrong = await server.request('POST', `${base}/workflow-designs/${design.designId}/approve`, {
          digest: 'f'.repeat(64),
          acknowledgeWarnings: true,
        });
        assert.equal(wrong.status, 400, 'a different digest is refused');
        assert.match(wrong.bodyText, /digest/);
        const approved = await server.request('POST', `${base}/workflow-designs/${design.designId}/approve`, {
          digest: design.digest,
          acknowledgeWarnings: true,
        });
        assert.equal(approved.status, 201, approved.bodyText);
        const wf = approved.json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;

        // ---- execute: a run, a person's approval, and quotes only where every layer allows
        const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run.state, 'waiting', JSON.stringify(run));
        const wait = run.waitingFor[0]!;
        const done = (
          await server.request('POST', `${W}/runs/${wait.runId}/approvals/${wait.approvalId}`, { action: 'approve', digest: wait.digest })
        ).json<{ run: Run }>().run;
        assert.equal(done.state, 'completed', JSON.stringify(done));
        // Asha: eligible on every layer. Eli: eligible by the XO, withheld by the organisation's rule (one claim). Dina: withheld
        // by the XO's safety rule (lapsed). Ben: referred by the XO (four claims). Chen: not due.
        assert.deepEqual([...desk.state.quotes.keys()], ['P-1001']);

        // ---- verify: provenance on every decision row
        const ex = (await server.request('GET', `${W}/runs/${wait.runId}/explain`)).json<Explained>();
        assert.equal(ex.rows.length, ex.total);
        assert.equal(ex.total, 5);
        for (const row of ex.rows)
          for (const d of row.decisions) {
            assert.equal(d.xo, 'renewal_desk@1.2.0', `${row.label}: which XO version decided`);
            if (d.decided) assert.ok(d.rules.length > 0 && d.because.length > 0, `${row.label}: the rules and the facts it went by`);
            else assert.ok((d.withheld ?? '') !== '', `${row.label}: what withheld it`);
            assert.ok(Object.keys(d.facts).length > 0, `${row.label}: the facts it read`);
          }
        const by = (name: RegExp) => ex.rows.find((r) => name.test(r.label))!.decisions[0]!;
        assert.equal(by(/Asha Rao/).decided, true);
        assert.ok(by(/Asha Rao/).rules.some((r) => /R2 claims limit/.test(r)));
        assert.match(by(/Eli Park/).withheld ?? '', new RegExp(ORG_RULE), 'the organisation’s rule, named, outranks the XO');
        assert.match(by(/Dina Shah/).withheld ?? '', /never renewed automatically/, 'the XO’s own safety rule');
        const audit = (await server.request('GET', `${base}/audit/verify`)).json<{ valid?: boolean; ok?: boolean }>();
        assert.ok(audit.valid === true || audit.ok === true, JSON.stringify(audit));

        // the organisational XO travels as a signed snapshot that carries its rule, and the XO and the application by name
        const snap = await server.request('POST', `${base}/organisation/snapshots`, {});
        assert.equal(snap.status, 201, snap.bodyText);
        const contents = snap.json<{ snapshot: { contents: Record<string, number> } }>().snapshot.contents;
        assert.deepEqual([contents['policies'], contents['packages'], contents['applications']], [1, 1, 1]);

        // ---- learn: a reviewer's override and the application's reported outcome count against the XO's quality
        const quality = async () =>
          (await server.request('GET', `${base}/xo-quality`))
            .json<{ xos: { xo: string; last: { decisions: number; overridden: number; abstained: number } }[] }>()
            .xos.find((x) => x.xo === 'xo:renewal_desk')!.last;
        const q0 = await quality();
        const asha = ex.rows.findIndex((r) => /Asha Rao/.test(r.label));
        assert.equal((await server.request('POST', `${W}/runs/${wait.runId}/rows/${asha}/override`, {})).status, 200);
        const asApp = (method: string, path: string, body?: unknown) =>
          server.request(method, path, body, { authorization: `Bearer ${appKey}` });
        const asked = (
          await asApp('POST', '/apps/v1/decide', { decision: DECISION, facts: { days_to_renewal: 10, claims_last_year: 0 } })
        ).json<{
          decided: boolean;
          decisionId: string;
          answer: Record<string, string>;
        }>();
        assert.equal(asked.decided, true);
        assert.match(asked.answer['Decided by'] ?? '', /renewal_desk 1\.2\.0/);
        assert.equal(
          (await asApp('POST', '/apps/v1/outcomes', { outcomes: [{ decisionId: asked.decisionId, outcome: 'corrected' }] })).status,
          200,
        );
        const q1 = await quality();
        assert.equal(q1.overridden, q0.overridden + 2, 'the override and the corrected outcome both count');
        // learning measured the XO; it did not change it: the same facts get the same answer from the same version
        const again = (
          await asApp('POST', '/apps/v1/decide', { decision: DECISION, facts: { days_to_renewal: 10, claims_last_year: 0 } })
        ).json<{
          answer: Record<string, string>;
        }>();
        assert.deepEqual(again.answer, asked.answer);

        // ---- revoked mid-way: the version the workflow was approved with is uninstalled
        const revoked = await server.request('DELETE', `${base}/library/installs/renewal_desk/1.2.0`);
        assert.equal(revoked.status, 200, revoked.bodyText);
        desk.state.posts.length = 0;
        const after = await server.request('POST', `${W}/runs`, {});
        const ar = after.json<{ run?: Run; error?: { message: string } }>();
        const stopped = ar.run !== undefined ? JSON.stringify(ar.run) : after.bodyText;
        assert.notEqual(ar.run?.state, 'completed', stopped);
        assert.match(stopped, /renewal_desk/, 'the reason names the XO');
        assert.match(stopped, /no longer installed/, 'and says it is no longer installed');
        assert.deepEqual(desk.state.posts, [], 'nothing is sent by a run whose XO was revoked');
        // the run before keeps its provenance
        const before = (await server.request('GET', `${W}/runs/${wait.runId}/explain`)).json<Explained>();
        assert.ok(before.rows.every((r) => r.decisions.every((d) => d.xo === 'renewal_desk@1.2.0')));
        // the application cannot decide with the revoked version either
        assert.notEqual(
          (await asApp('POST', '/apps/v1/decide', { decision: DECISION, facts: { days_to_renewal: 10, claims_last_year: 0 } })).json<{
            decided?: boolean;
          }>().decided,
          true,
        );

        // ---- no change to the package's bytes, from publishing to the end
        const kept = await loadArchive(
          workspaceArchivesStore({ workspaceId: ws } as WorkspaceRecord, { dataRootDir: dir } as WorkspaceDataConfig),
          packageId,
        );
        assert.ok(kept !== undefined, 'the archive is kept');
        assert.equal(sha(kept), sha(published), 'the package bytes are unchanged');
        const record = (await server.request('GET', `${base}/registry/packages/${packageId}`)).json<{
          id: string;
          manifest: { version: string };
        }>();
        assert.equal(record.id, packageId);
        assert.equal(record.manifest.version, '1.2.0');
        assert.ok(installedBefore.includes('renewal_desk'));
      } finally {
        await server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});
