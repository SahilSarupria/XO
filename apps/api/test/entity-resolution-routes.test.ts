/** UW-5 (ADR 0040) — entity resolution over HTTP: author-gated, strict body, claims proposed (not applied), no names in audit. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NonProductionAuditSink } from '@xo/audit';
import { TestServer, withTempDir } from './test-helpers.js';

const schema = { relationship: 'recipient-document', cardinality: 'one_to_one', strongSchemes: { email: 'email' } };
const subjects = [
  { ref: 'r1', name: 'Zubin Marchetti', identifiers: [{ scheme: 'email', value: 'zm@example.org' }] },
  { ref: 'r2', name: 'Qadir Holloway' },
];
const candidates = [
  { ref: 'd1', name: 'Zubin Marchetti.pdf' },
  { ref: 'd2', name: 'Qadir Holloway.pdf' },
];
const ev = { sourceDigestSha256: 'b'.repeat(64), sourceName: 'sheet', locator: { row: 2 } };

test('resolve, propose as claims, approve; unknown fields and viewers are refused; audit holds no names', async () => {
  await withTempDir('xo-api-er-', async (dataDir) => {
    const sink = new NonProductionAuditSink();
    const server = await TestServer.start({ workspaceDataDir: dataDir, auditSink: sink });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}/entity-resolutions`;
      const r = await server.request('POST', base, { schema, subjects, candidates });
      assert.equal(r.status, 200, r.bodyText);
      const rep = r.json<{ report: { results: { subject: string; outcome: string }[]; unmatchedCandidates: string[]; clean: boolean } }>()
        .report;
      assert.deepEqual(
        rep.results.map((x) => x.outcome),
        ['resolved', 'resolved'],
      );
      assert.equal(rep.clean, true);

      assert.equal((await server.request('POST', base, { schema, subjects, candidates, extra: 1 })).status, 400);
      assert.equal((await server.request('POST', base, { schema: { ...schema, cardinality: 'many' }, subjects, candidates })).status, 400);

      const prop = await server.request('POST', `${base}/proposals`, {
        schema,
        subjects,
        candidates,
        evidence: { r1: ev, d1: ev, r2: ev },
      });
      assert.equal(prop.status, 201, prop.bodyText);
      const p = prop.json<{ changeSet: { changeSetId: string; status: string }; proposed: number }>();
      assert.equal(p.changeSet.status, 'proposed');
      assert.equal(p.proposed, 1, 'only the pair with evidence on both sides becomes a claim');
      const state0 = (await server.request('GET', `/workspaces/${ws}/knowledge/state`)).json<{ entries: unknown[] }>();
      assert.equal(state0.entries.length, 0, 'nothing applied until a reviewer approves');
      const ok = await server.request('POST', `/workspaces/${ws}/knowledge/change-sets/${p.changeSet.changeSetId}/approve`, {
        reason: 'checked',
      });
      assert.equal(ok.status, 200, ok.bodyText);

      const viewer = await server.issueAdditionalIdentity('viewer-er');
      await server.request('POST', `/workspaces/${ws}/members`, { identityId: 'viewer-er', role: 'viewer' });
      const denied = await server.request('POST', base, { schema, subjects, candidates }, TestServer.authHeader(viewer.apiKey));
      assert.equal(denied.status, 403);

      const logs = JSON.stringify(sink.events()) + (await server.request('GET', `/workspaces/${ws}/audit/events`)).bodyText;
      assert.ok(
        sink.events().some((e) => e.type === 'resolution.computed'),
        'the run is audited',
      );
      assert.ok(!/Zubin|Marchetti|Qadir|Holloway|zm@example/.test(logs), 'no names or identifier values in audit');
    } finally {
      await server.stop();
    }
  });
});

// ---- G-9: XO's own pack for entity resolution ------------------------------------------------------------------------------

const relationship = { relationship: 'payer-account', cardinality: 'one_to_one', strongSchemes: { email: 'email' } };
const payer = [{ ref: 'payer:17', name: 'Qadir Holloway' }];
const accounts = [{ ref: 'acct:Q-HOLLOWAY', name: 'Q Holloway' }];

async function reviewedFlow(withPack: boolean) {
  const sink = new NonProductionAuditSink();
  return withTempDir('xo-api-er9-', async (dataDir) => {
    const server = await TestServer.start({ workspaceDataDir: dataDir, auditSink: sink });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      if (withPack)
        assert.equal((await server.request('POST', `/workspaces/${ws}/knowledge/packs`, { builtin: 'xo.entity-resolution' })).status, 201);
      const base = `/workspaces/${ws}/entity-resolutions`;
      // the evidence is where each side was read: a real source in the workspace, which the gate checks still stands
      const upload = async (name: string, text: string) => {
        const r = await server.request('POST', `/workspaces/${ws}/sources?filename=${name}`, Buffer.from(text));
        assert.equal(r.status, 201, r.bodyText);
        return { sourceDigestSha256: r.json<{ digestSha256: string }>().digestSha256, sourceName: name, locator: { row: 2 } };
      };
      const evidence = {
        'payer:17': await upload('payers.csv', 'payer,name\n17,Qadir Holloway\n'),
        'acct:Q-HOLLOWAY': await upload('accounts.csv', 'account,name\nQ-HOLLOWAY,Q Holloway\n'),
      };
      type Rep = { report: { results: { outcome: string; reason?: string; reviewedBy?: string; candidates: { basis: string }[] }[] } };
      const first = (await server.request('POST', base, { schema: relationship, subjects: payer, candidates: accounts })).json<Rep>();
      assert.equal(first.report.results[0]!.outcome, 'ambiguous', 'a similar name alone never resolves');
      // a person picks between what the evidence offered; nothing else can be confirmed
      const wrong = await server.request('POST', `${base}/proposals`, {
        schema: relationship,
        subjects: payer,
        candidates: accounts,
        evidence,
        confirmations: [{ subject: 'payer:17', candidate: 'acct:OTHER' }],
      });
      assert.equal(wrong.status, 400);
      assert.match(wrong.bodyText, /confirmation_not_offered/);
      const prop = await server.request('POST', `${base}/proposals`, {
        schema: relationship,
        subjects: payer,
        candidates: accounts,
        evidence,
        confirmations: [{ subject: 'payer:17', candidate: 'acct:Q-HOLLOWAY' }],
      });
      assert.equal(prop.status, 201, prop.bodyText);
      const cs = prop.json<{ changeSet: { changeSetId: string } }>().changeSet.changeSetId;
      // proposed only: the next resolution is still ambiguous
      assert.equal(
        (await server.request('POST', base, { schema: relationship, subjects: payer, candidates: accounts })).json<Rep>().report.results[0]!
          .outcome,
        'ambiguous',
      );
      assert.equal(
        (await server.request('POST', `/workspaces/${ws}/knowledge/change-sets/${cs}/approve`, { reason: 'checked' })).status,
        200,
      );
      const next = (await server.request('POST', base, { schema: relationship, subjects: payer, candidates: accounts })).json<Rep>();
      // the evidence now names another candidate as well: never silently one or the other
      const rival = [...accounts, { ref: 'acct:QH-2', name: 'Qadir Holloway' }];
      const disagree = (await server.request('POST', base, { schema: relationship, subjects: payer, candidates: rival })).json<Rep>();
      return { next: next.report.results[0]!, disagree: disagree.report.results[0]!, sink };
    } finally {
      await server.stop();
    }
  });
}

test("G-9: a reviewed identity, executable through XO's entity-resolution pack, settles the next resolution; a rival is ambiguous", async () => {
  const { next, disagree, sink } = await reviewedFlow(true);
  assert.equal(next.outcome, 'resolved');
  assert.equal(next.candidates[0]!.basis, 'reviewed');
  assert.match(next.reviewedBy ?? '', /^clm_/);
  assert.deepEqual([disagree.outcome, disagree.reason], ['ambiguous', 'review_disagrees']);
  assert.ok(!/Qadir|Holloway/.test(JSON.stringify(sink.events())), 'no names in audit');
});

test('G-9: without the pack, an approved identity stays knowledge and decides nothing', async () => {
  const { next } = await reviewedFlow(false);
  assert.equal(next.outcome, 'ambiguous');
});
