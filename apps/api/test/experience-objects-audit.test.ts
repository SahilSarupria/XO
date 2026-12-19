/**
 * ADR 0094 — the audit of the first Experience Object slice (ADR 0093) and what closes its gaps, each with its evidence:
 *
 *   A. the decisions are the installed package's own, pinned to the approved version: an upgraded package stops the old workflow
 *      at that step, and a new design uses the new version;
 *   B. the organisation's rules outrank every XO's: a prohibited change is left out, with the rule's name and reason;
 *   C. a question two installed XOs answer is put to both: a change happens only where they agree, a disagreement is left for a
 *      person; an application can ask both at once and see where they agree;
 *   D. an application's upgrade names the workflows it touches, and only those; the trust boundary refuses plain-HTTP and
 *      private addresses on a server that does not allow them;
 *   E. an event naming its record runs the workflow on that record's rows only (the application's entity mapped onto the list);
 *   F. snapshots are reproducible (the same state, the same fingerprint), carry the organisation's rules and references to its
 *      data (never a file name or a value), are refused when tampered with, and restore what was forgotten as a proposal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { packBundle, unpackArchive } from '@xo/package-sdk';
import { XoAppClient } from '@xo/app-sdk';
import { TestServer, withTempDir } from './test-helpers.js';
import { DESK_KEY, POLICIES, policyDesk, renewalPackage } from './xo-fixtures.js';

const GOAL = 'Check which policies are eligible for renewal, then create a renewal quote in PolicyDesk for those who are eligible';
const DESK = 'decisions.renewal_desk__renewal_eligibility.decide';
const RISK = 'decisions.risk_desk__renewal_eligibility.decide';
type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[] };
type Design = {
  designId: string;
  digest: string;
  trace: {
    evidence: string[];
    capabilities?: {
      uses: {
        capability: string;
        kind: string;
        when?: { column: string };
        agree?: { column: string; by: string }[];
        means: { name: string; package?: { version: string } };
      }[];
    };
  };
};

async function setUp(dir: string, port: number) {
  const server = await TestServer.start({
    workspaceDataDir: dir,
    credentials: { masterKey: randomBytes(32), clients: { google: undefined, microsoft: undefined }, redirectUri: 'https://xo.example/cb' },
    emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(POLICIES))).status, 201);
  const install = async (archive: Buffer) => {
    const pkg = await server.request('POST', `${base}/registry/packages`, archive);
    assert.equal(pkg.status, 201, pkg.bodyText);
    const r = await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id });
    assert.equal(r.status, 201, r.bodyText);
  };
  const attached = await server.request('POST', `${base}/applications`, {
    url: `http://127.0.0.1:${port}/api`,
    auth: { kind: 'header', header: 'X-PolicyDesk-Key' },
    key: DESK_KEY,
  });
  assert.equal(attached.status, 201, attached.bodyText);
  const { application, appKey } = attached.json<{
    application: { applicationId: string; integrationId: string; operations: { id: string; operationId: string }[] };
    appKey: string;
  }>();
  const I = `${base}/integrations/${application.integrationId}`;
  const check = async (id: string, sample: Record<string, string>) => {
    const op = application.operations.find((o) => o.id === id)!.operationId;
    const r = (await server.request('POST', `${I}/operations/${op}/verify`, { sample })).json<{ verified: boolean; digest?: string }>();
    if (!r.verified)
      assert.equal(
        (await server.request('POST', `${I}/operations/${op}/verify`, { sample, confirm: r.digest })).json<{ verified: boolean }>()
          .verified,
        true,
      );
  };
  await check('find_quote', { reference: 'P-0000' });
  await check('create_quote', { reference: 'P-TEST', name: 'Test', email: 't@mail.example' });
  const design = async (goal: string) => {
    const made = await server.request('POST', `${base}/workflow-designs`, { goal });
    assert.equal(made.status, 201, made.bodyText);
    return made.json<{ designs: Design[] }>().designs[0]!;
  };
  const approve = async (d: Design) =>
    (await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })).json<{
      workflow: { workflowId: string };
    }>().workflow.workflowId;
  const run = async (wf: string, approveIt = true) => {
    const W = `${base}/constructed-workflows/${wf}`;
    const r = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    const a = r.waitingFor[0];
    if (a === undefined || !approveIt) return { first: r, summary: a?.summary ?? '' };
    const done = (
      await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
    ).json<{
      run: Run;
    }>().run;
    return { first: r, done, summary: a.summary };
  };
  return { server, base, install, application, appKey, design, approve, run };
}

test('A, B, D: pinned decisions, the organisation’s rules first, upgrades that touch only what they change, the trust boundary', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-a-', async (dir) => {
      const t = await setUp(dir, desk.port);
      try {
        await t.install(await renewalPackage({ name: 'renewal_desk', version: '1.2.0', claimsLimit: 2, lapsedRule: true }));
        desk.state.quotes.clear();
        desk.state.posts.length = 0;

        // B: the organisation forbids a quote for a policy with any claim last year; it outranks the XO saying "eligible"
        const bad = await t.server.request('POST', `${t.base}/organisation/policies`, {
          name: 'Claims mean a person',
          applies: { kind: 'capability', id: 'records.record.create' },
          when: 'claims_last_year >',
          because: 'x',
        });
        assert.equal(bad.status, 400, 'a rule XO cannot read is refused when it is stated');
        const ghost = await t.server.request('POST', `${t.base}/organisation/policies`, {
          name: 'Nothing',
          applies: { kind: 'capability', id: 'records.teleport' },
          when: 'true',
          because: 'x',
        });
        assert.equal(ghost.status, 400, 'a rule about nothing XO has here is refused');
        const rule = await t.server.request('POST', `${t.base}/organisation/policies`, {
          name: 'Claims mean a person',
          applies: { kind: 'capability', id: 'records.record.create' },
          when: 'claims_last_year > 0',
          because: 'a policy with a claim last year is renewed by a person',
        });
        assert.equal(rule.status, 201, rule.bodyText);

        const d1 = await t.design(GOAL);
        const quote = d1.trace.capabilities!.uses.find((u) => u.capability === 'records.record.create')!;
        assert.equal(quote.means.name, 'PolicyDesk');
        const wf1 = await t.approve(d1);
        const r1 = await t.run(wf1);
        assert.match(
          r1.summary,
          /Eli Park \(the organisation’s rule “Claims mean a person” does not allow it: a policy with a claim last year is renewed by a person\)/,
        );
        assert.deepEqual(desk.state.posts, ['P-1001'], 'only the eligible policy with no claim');

        // A: the installed XOs and which workflows use which version
        type Xos = {
          xos: {
            name: string;
            version: string;
            decisions: { decision: string }[];
            workflows: { workflowId: string; approvedWith: string; current: boolean }[];
          }[];
        };
        let xos = (await t.server.request('GET', `${t.base}/xos`)).json<Xos>();
        assert.deepEqual(xos.xos[0]!.workflows, [
          { workflowId: wf1, name: xos.xos[0]!.workflows[0]!['name' as never], approvedWith: '1.2.0', current: true },
        ]);
        await t.install(await renewalPackage({ name: 'renewal_desk', version: '1.3.0', claimsLimit: 5 }));
        xos = (await t.server.request('GET', `${t.base}/xos`)).json<Xos>();
        assert.equal(xos.xos[0]!.version, '1.3.0');
        assert.equal(xos.xos[0]!.workflows[0]!.current, false, 'the workflow was approved with 1.2.0');
        // X10: the workflow keeps deciding with the 1.2.0 it was approved with (still installed beside 1.3.0) until a person
        // upgrades it after seeing what changes; nothing new to do, so nothing more is created
        const pinned = (await t.server.request('POST', `${t.base}/constructed-workflows/${wf1}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(pinned.state, 'completed', JSON.stringify(pinned));
        assert.deepEqual(desk.state.posts, ['P-1001'], 'nothing more was created');
        const waitingUpgrade = (await t.server.request('GET', `${t.base}/constructed-workflows/${wf1}/upgrade`)).json<{
          upgrades: { from: string; to: string }[];
        }>().upgrades;
        assert.deepEqual(
          waitingUpgrade.map((u) => [u.from, u.to]),
          [['1.2.0', '1.3.0']],
        );
        const d2 = await t.design(GOAL);
        assert.equal(d2.trace.capabilities!.uses[0]!.means.package?.version, '1.3.0', 'a new design uses the new version');

        // D: the upgrade names exactly the workflows it touches; a workflow not using the app is not among them
        const onlyDecide = await t.approve(await t.design('Check which policies are eligible for renewal'));
        desk.state.version = '2.0.0';
        const synced = (await t.server.request('POST', `${t.base}/applications/${t.application.applicationId}/sync`, {})).json<{
          application: { pending: { digest: string; affects: { workflowId: string }[] } };
        }>().application;
        const affected = synced.pending.affects.map((x) => x.workflowId);
        assert.ok(affected.includes(wf1));
        assert.ok(!affected.includes(onlyDecide));
        await t.server.request('POST', `${t.base}/applications/${t.application.applicationId}/upgrade`, { digest: synced.pending.digest });
        const after = (await t.server.request('GET', `${t.base}/applications/${t.application.applicationId}`)).json<{
          application: { operations: { id: string; checked: boolean }[]; waitingForCheck: { workflowId: string }[] };
        }>().application;
        assert.deepEqual(
          after.operations.map((o) => [o.id, o.checked]),
          [
            ['find_quote', true],
            ['create_quote', false],
          ],
        );
        assert.ok(after.waitingForCheck.some((x) => x.workflowId === wf1));
        assert.ok(!after.waitingForCheck.some((x) => x.workflowId === onlyDecide));
      } finally {
        await t.server.stop();
      }
    });
  } finally {
    desk.server.close();
  }

  // D: a server that does not allow private addresses refuses them, and plain HTTP to any host
  await withTempDir('xo-audit-trust-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      for (const url of [
        'http://desk.example.com/api',
        'https://10.0.0.7/api',
        'https://localhost/api',
        'https://user:pw@desk.example.com/api',
      ]) {
        const r = await server.request('POST', `/workspaces/${ws}/applications`, { url, key: 'k' });
        assert.equal(r.status, 400, `${url}: ${r.bodyText}`);
      }
      assert.equal(
        (await server.request('GET', `/workspaces/${ws}/integrations`)).json<{ integrations: unknown[] }>().integrations.length,
        0,
        'nothing is left behind',
      );
    } finally {
      await server.stop();
    }
  });
});

test('V10: a rule can ask a person to check first; rules apply in their order, a prohibition is final, and overlaps are shown', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-v10-', async (dir) => {
      const t = await setUp(dir, desk.port);
      try {
        await t.install(await renewalPackage({ name: 'renewal_desk', version: '1.2.0', claimsLimit: 2, lapsedRule: true }));
        desk.state.quotes.clear();
        desk.state.posts.length = 0;
        const state = (body: Record<string, unknown>) => t.server.request('POST', `${t.base}/organisation/policies`, body);
        assert.equal((await state({ name: 'x', effect: 'allow', when: 'true', because: 'x' })).status, 400, 'prohibit or review only');
        assert.equal((await state({ name: 'x', order: 0, when: 'true', because: 'x' })).status, 400, 'order from 1');
        const review = await state({
          name: 'Claims are checked',
          effect: 'review',
          order: 2,
          applies: { kind: 'capability', id: 'records.record.create' },
          when: 'claims_last_year > 0',
          because: 'an underwriter looks at a policy with a claim',
        });
        assert.equal(review.status, 201, review.bodyText);
        assert.match(
          review.json<{ inWords: string }>().inWords,
          /^A person checks it before XO does use “records\.record\.create” when claims last year is more than 0, because an underwriter looks at a policy with a claim \(applied in place 2\)\.$/,
        );

        const wf = await t.approve(await t.design(GOAL));
        const r = await t.run(wf);
        assert.match(
          r.summary,
          /For a person: Eli Park \(the organisation’s rule “Claims are checked” asks a person to check it first: an underwriter looks at a policy with a claim\)/,
        );
        assert.deepEqual(desk.state.posts, ['P-1001'], 'XO did not act on the row a person checks');

        // a prohibition over the same rows, later in the order: forbidding is final, and the two are shown to overlap
        const forbid = await state({
          name: 'No quote after two claims',
          order: 5,
          applies: { kind: 'any' },
          when: 'claims_last_year >= 1 && claims_last_year < 10',
          because: 'the board decides these',
        });
        assert.equal(forbid.status, 201, forbid.bodyText);
        type O = { names: string[]; conditions: string; decidedBy: string; inWords: string };
        const meets = forbid.json<{ overlapsWithIt: O[]; policies: { name: string }[] }>();
        assert.deepEqual(
          meets.policies.map((p) => p.name),
          ['Claims are checked', 'No quote after two claims'],
          'in the order they apply',
        );
        assert.equal(meets.overlapsWithIt.length, 1);
        assert.equal(meets.overlapsWithIt[0]!.conditions, 'may');
        assert.equal(meets.overlapsWithIt[0]!.decidedBy, forbid.json<{ policyId: string }>().policyId);
        assert.match(
          meets.overlapsWithIt[0]!.inWords,
          /“No quote after two claims” forbids it, so it is not sent for review under “Claims are checked”/,
        );
        desk.state.posts.length = 0;
        desk.state.quotes.clear();
        const r2 = await t.run(await t.approve(await t.design(GOAL)));
        // the rule applies to anything XO does, so the decision itself is withheld, before any review is thought of
        assert.match(
          r2.summary,
          /Left out: [^.]*Eli Park \(withheld by the organisation’s rule “No quote after two claims” does not allow it/,
        );
        assert.doesNotMatch(r2.summary, /For a person: Eli Park/);

        // a rule over rows the other can never meet is not an overlap
        const apart = await state({
          name: 'Very high claims',
          order: 1,
          applies: { kind: 'any' },
          when: 'claims_last_year > 20',
          because: 'x',
          until: '2030-12-31',
        });
        const all = apart.json<{ overlaps: O[] }>().overlaps;
        assert.ok(
          !all.some((o) => o.names.includes('Very high claims') && o.names.includes('No quote after two claims')),
          'claims above 20 and below 10 never meet',
        );
        assert.ok(all.some((o) => o.names.includes('Very high claims') && o.names.includes('Claims are checked')));
        const listed = (await t.server.request('GET', `${t.base}/organisation/policies`)).json<{
          policies: { name: string }[];
          overlaps: O[];
        }>();
        assert.deepEqual(
          listed.policies.map((p) => p.name),
          ['Very high claims', 'Claims are checked', 'No quote after two claims'],
        );
        assert.equal(listed.overlaps.length, all.length);
      } finally {
        await t.server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});

test('RT8: past decisions made again with a new version or with today’s rules list every one that would change, and change nothing', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-rt8-', async (dir) => {
      const t = await setUp(dir, desk.port);
      try {
        await t.install(await renewalPackage({ name: 'renewal_desk', version: '1.2.0', claimsLimit: 2, lapsedRule: true }));
        const wf = await t.approve(await t.design(GOAL));
        await t.run(wf);
        const posted = [...desk.state.posts];
        // 1.3.0 is in the Library, not installed: what would it have decided last month?
        const pkg = await t.server.request(
          'POST',
          `${t.base}/registry/packages`,
          await renewalPackage({ name: 'renewal_desk', version: '1.3.0', claimsLimit: 5 }),
        );
        assert.equal(pkg.status, 201, pkg.bodyText);
        type R = {
          version?: { name: string; version: string };
          totals: { runs: number; decisions: number; same: number; changed: number; newlyWithheld: number; noLongerWithheld: number };
          changes: { row: string; step: string; before: Record<string, string>; after: Record<string, string>; because: string }[];
          more: number;
        };
        const r = await t.server.request('POST', `${t.base}/what-if`, { packageId: pkg.json<{ id: string }>().id, days: 30 });
        assert.equal(r.status, 200, r.bodyText);
        const v = r.json<R>();
        assert.deepEqual(v.version, { name: 'renewal_desk', version: '1.3.0' });
        assert.equal(v.totals.runs, 1);
        assert.equal(v.totals.decisions, 5, 'every row of the run, decided again');
        assert.ok(v.totals.changed >= 1, JSON.stringify(v));
        const ben = v.changes.find((x) => /Ben Ortiz/.test(x.row));
        assert.ok(ben !== undefined, JSON.stringify(v.changes));
        assert.equal(ben.because, 'version');
        assert.notDeepEqual(ben.before, ben.after);
        assert.equal(v.totals.same + v.totals.changed, v.totals.decisions);
        assert.equal(v.more, 0);

        // today's rules, with the version the workflow uses: a rule stated since withholds what was decided then
        assert.equal(
          (
            await t.server.request('POST', `${t.base}/organisation/policies`, {
              name: 'Claims go to the board',
              applies: { kind: 'any' },
              when: 'claims_last_year > 0',
              because: 'the board decides these',
            })
          ).status,
          201,
        );
        const now = (await t.server.request('POST', `${t.base}/what-if`, {})).json<R>();
        assert.equal(now.version, undefined);
        assert.ok(now.totals.newlyWithheld >= 1, JSON.stringify(now.totals));
        assert.ok(now.changes.every((x) => x.because === 'rules'));
        assert.ok(now.changes.some((x) => /Eli Park/.test(x.row) && /the board decides these/.test(x.after['withheld'] ?? '')));
        assert.deepEqual(desk.state.posts, posted, 'nothing was sent or created by replaying');
        assert.equal((await t.server.request('POST', `${t.base}/what-if`, { days: 0 })).status, 400);
      } finally {
        await t.server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});

test('C, E: two XOs on one question act only where they agree; an event runs on its record only', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-c-', async (dir) => {
      const t = await setUp(dir, desk.port);
      try {
        // renewal_desk allows up to 2 claims, risk_desk none: they disagree on P-1005 (1 claim)
        await t.install(await renewalPackage({ name: 'renewal_desk', version: '1.0.0', claimsLimit: 2 }));
        await t.install(await renewalPackage({ name: 'risk_desk', version: '1.0.0', claimsLimit: 0 }));
        desk.state.quotes.clear();
        desk.state.posts.length = 0;
        const d = await t.design(GOAL);
        const uses = d.trace.capabilities!.uses;
        assert.deepEqual(
          uses
            .filter((u) => u.kind === 'read')
            .map((u) => u.means.name)
            .sort(),
          ['renewal_desk', 'risk_desk'],
        );
        const quote = uses.find((u) => u.capability === 'records.record.create')!;
        assert.equal(quote.agree?.length, 1);
        assert.ok(d.trace.evidence.some((e) => /XO acts only where they agree/.test(e)));
        const wf = await t.approve(d);
        const r = await t.run(wf);
        assert.match(r.summary, /Eli Park \(needs a person: the answers disagree/);
        // P-1004 (lapsed, 0 claims) is eligible to both (no safety rule in these packages): both agree on it and on P-1001
        assert.deepEqual([...desk.state.posts].sort(), ['P-1001', 'P-1004']);

        // the application asks both at once, and sees where they agree (via the SDK)
        const client = new XoAppClient(`http://127.0.0.1:${t.server.port}`, t.appKey);
        const both = await client.decideAll([DESK, RISK], { days_to_renewal: 10, claims_last_year: 1 });
        assert.deepEqual(
          both.results.map((x) => x.answer['Eligible']),
          ['yes', 'no'],
        );
        assert.deepEqual(both.agreement, [{ answer: 'Eligible', values: { renewal_desk: 'yes', risk_desk: 'no' }, agree: false }]);
        // a person can try the same in Studio's terms
        const tried = await t.server.request('POST', `${t.base}/xos/decide`, {
          decisions: [DESK, RISK],
          facts: { days_to_renewal: 10, claims_last_year: 0 },
        });
        assert.equal(tried.json<{ agreement: { agree: boolean }[] }>().agreement[0]!.agree, true);

        // E: an event about P-1003 runs the workflow on P-1003's rows only (not due: nothing to approve)
        assert.equal(
          (
            await t.server.request('PUT', `${t.base}/applications/${t.application.applicationId}/subscriptions`, {
              event: 'policy.updated',
              workflowId: wf,
            })
          ).status,
          200,
        );
        const app = (await t.server.request('GET', `${t.base}/applications/${t.application.applicationId}`)).json<{
          application: { entityMap: { entity: string; list: string; key?: { field: string; column: string } }[] };
        }>().application;
        assert.deepEqual(app.entityMap[0]!.key, { field: 'policy_no', column: 'Policy No' });
        // a new policy arrives, and the application says it changed; the run sees that policy alone
        const more =
          'Policy No,Holder,Email,Claims Last Year,Days To Renewal\nP-1006,Fay Lim,fay@mail.example,0,7\nP-1007,Gus Hale,gus@mail.example,0,8\n';
        assert.equal((await t.server.request('POST', `${t.base}/sources?filename=policies-new.csv`, Buffer.from(more))).status, 201);
        const ev = await client.event('policy.updated', { id: 'evt-9', data: { policy_no: 'P-1006' } });
        assert.match(ev.focus ?? '', /“Policy No” is P-1006/);
        const started = ev.started[0]!;
        const evRun = (await t.server.request('GET', `${t.base}/constructed-workflows/${wf}/runs/${started.runId}`)).json<{ run: Run }>()
          .run;
        const a = evRun.waitingFor[0]!;
        assert.match(a.summary, /Fay Lim/);
        assert.doesNotMatch(a.summary, /Gus Hale|Asha Rao/, 'only the record the event named');
      } finally {
        await t.server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});

test('F: snapshots are reproducible, carry rules and data references (never names or values), refuse tampering, restore as a proposal', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-f-', async (dir) => {
      const t = await setUp(dir, desk.port);
      try {
        const org = (await t.server.request('GET', `${t.base}/organisation`)).json<{ organisation: { entityTypes: { id: string }[] } }>();
        const said = await t.server.request('POST', `${t.base}/organisation/answers`, {
          about: 'entity-type',
          entityTypeId: org.organisation.entityTypes[0]!.id,
          name: 'Policies',
        });
        assert.equal(said.status, 201);
        await t.server.request('POST', `${t.base}/organisation/policies`, {
          name: 'Weekends off',
          applies: { kind: 'any' },
          when: 'claims_last_year > 9',
          because: 'very high claims go to the board',
          from: '2026-01-01',
        });
        type Snap = { version: string; fingerprint: string; publicKeyPem: string; sameAs?: string; contents: Record<string, number> };
        const s1 = (await t.server.request('POST', `${t.base}/organisation/snapshots`, {})).json<{ snapshot: Snap }>().snapshot;
        const s2 = (await t.server.request('POST', `${t.base}/organisation/snapshots`, {})).json<{ snapshot: Snap }>().snapshot;
        assert.equal(s2.fingerprint, s1.fingerprint, 'the same state, the same content');
        assert.equal(s2.sameAs, s1.version);
        assert.equal(s1.contents['policies'], 1);
        assert.equal(s1.contents['sources'], 1);
        const archive = (await t.server.request('GET', `${t.base}/organisation/snapshots/${s1.version}`)).json<{ archive: string }>()
          .archive;
        const bytes = Buffer.from(archive, 'base64');
        const unpacked = await unpackArchive(new Uint8Array(bytes));
        assert.ok(unpacked.ok);
        const kg = JSON.parse(new TextDecoder().decode(unpacked.value.components.find((c) => c.kind === 'knowledge_graph')!.data)) as {
          sources: { sourceId: string; sha256: string }[];
          lists: { name: string; columns: { header: string }[] }[];
          policies: { name: string }[];
        };
        assert.match(kg.sources[0]!.sha256, /^[0-9a-f]{64}$/);
        assert.equal(kg.lists[0]!.name, 'Policies');
        assert.equal(kg.policies[0]!.name, 'Weekends off');
        const text = Buffer.from(unpacked.value.components.map((c) => Buffer.from(c.data).toString('utf8')).join('\n'));
        for (const never of ['policies.csv', 'P-1001', 'asha@mail.example', DESK_KEY]) assert.ok(!text.includes(never), `holds “${never}”`);

        // tampered: one component changed, the manifest kept: refused before anything is proposed
        const forged = {
          ...unpacked.value,
          components: unpacked.value.components.map((c) =>
            c.kind === 'knowledge_graph' ? { ...c, data: new TextEncoder().encode(JSON.stringify({ ...kg, policies: [] })) } : c,
          ),
        };
        const tampered = Buffer.from(await packBundle(forged)).toString('base64');
        const refused = await t.server.request('POST', `${t.base}/organisation/snapshots/import`, { archive: tampered });
        assert.equal(refused.status, 412, refused.bodyText);

        // restore: forget the statement, import the snapshot into the same workspace: it comes back as a proposal only
        const before = (await t.server.request('GET', `${t.base}/organisation`)).json<{ statements: { claimId: string }[] }>().statements;
        assert.equal((await t.server.request('DELETE', `${t.base}/organisation/statements/${before[0]!.claimId}`)).status, 200);
        const restoring = await t.server.request('POST', `${t.base}/organisation/snapshots/import`, { archive });
        assert.equal(restoring.status, 200, restoring.bodyText);
        const restored = restoring.json<{
          import: { signature: string; proposed: number; changeSetId?: string; policies: { proposed: number; alreadyHeld: number } };
        }>().import;
        assert.equal(restored.signature, 'verified', 'its own workspace’s key');
        assert.equal(restored.proposed, 1);
        assert.deepEqual([restored.policies.proposed, restored.policies.alreadyHeld], [0, 1]);
        assert.equal(
          (await t.server.request('GET', `${t.base}/organisation`)).json<{ statements: unknown[] }>().statements.length,
          0,
          'proposed, not approved',
        );
      } finally {
        await t.server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});

test('G: once a day XO fetches each attached application’s manifest on its own; a change is proposed, never applied', async () => {
  const desk = await policyDesk();
  try {
    await withTempDir('xo-audit-g-', async (dir) => {
      const { FsWorkspaceStore } = await import('../src/workspace/fs-workspace-store.js');
      const { LocalFsBlobStore } = await import('@xo/storage');
      const { PackageTrustPolicy } = await import('@xo/package-sdk');
      const { syncDueApplications } = await import('../src/workflow-controls/scheduler.js');
      const workspaceStore = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'workspaces')));
      const credentials = {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      };
      const server = await TestServer.start({
        workspaceDataDir: join(dir, 'data'),
        workspaceStore,
        credentials,
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [desk.port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const attached = await server.request('POST', `/workspaces/${ws}/applications`, {
          url: `http://127.0.0.1:${desk.port}/api`,
          auth: { kind: 'header', header: 'X-PolicyDesk-Key' },
          key: DESK_KEY,
        });
        const id = attached.json<{ application: { applicationId: string } }>().application.applicationId;
        desk.state.version = '2.0.0';
        const deps = {
          workspaceStore,
          dataConfig: {
            dataRootDir: join(dir, 'data'),
            packageTrustPolicy: PackageTrustPolicy.development(),
            credentials: async () => credentials,
          },
          egress: { allowPrivateNetwork: true, allowedPorts: [desk.port] },
        } as unknown as Parameters<typeof syncDueApplications>[0];
        assert.equal(await syncDueApplications(deps, new Date()), 0, 'synced within the day: not fetched again');
        assert.equal(await syncDueApplications(deps, new Date(Date.now() + 25 * 3600 * 1000)), 1);
        const a = (await server.request('GET', `/workspaces/${ws}/applications/${id}`)).json<{
          application: { version: string; pending?: { version: string } };
        }>().application;
        assert.equal(a.version, '1.0.0', 'nothing applied');
        assert.equal(a.pending?.version, '2.0.0', 'the change is proposed');
      } finally {
        await server.stop();
      }
    });
  } finally {
    desk.server.close();
  }
});
