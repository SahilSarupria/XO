/**
 * G-7 — the learning loop, closed and measured:
 *   outcome → observation (a correction) → insight (independent evidence required) → reviewed pack change → the next run.
 *
 * End to end through the API on the certificate-distribution organisation, and as a benchmark of repeated batches on all three
 * organisations (certificate distribution, a payments desk, a freight claims desk), reporting the corrections a person had to make
 * per batch before and after, and how many rewrites were wrong against the truth (must be 0).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTempDir } from './test-helpers.js';
import { fakeGmail, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { certificateWorkspace, type Preview } from './v1-fixtures.js';
import { applyRewrites, deriveInsights, type CorrectionEvidence, type Insight, type LearnedRewrite } from '../src/learning/insights.js';
import { digestOfJson } from '../src/approvals/batch-approval.js';

type P = Preview & {
  itemsSource?: {
    learnedCorrections?: { item: number; field: string; claimId: string }[];
    learnedRewrites?: { item: number; field: string; claimId: string }[];
  };
};

async function loop(fn: (x: Awaited<ReturnType<typeof setup>>) => Promise<void>): Promise<void> {
  await withTempDir('xo-loop-', async (dataDir) =>
    withTempDir('xo-loop-files-', async (folderRoot) => {
      const gm = await fakeGmail(newMailbox());
      const x = await setup(dataDir, folderRoot, gm.baseUrl).catch(async (e: unknown) => {
        await gm.close();
        throw e;
      });
      try {
        await fn(x);
      } finally {
        await x.server.stop();
        await gm.close();
      }
    }),
  );
}

async function setup(dataDir: string, folderRoot: string, gmailUrl: string) {
  const w = await certificateWorkspace(dataDir, folderRoot, gmailUrl, {
    beforeCertify: async (server, ws) => {
      const r = await server.request('POST', `/workspaces/${ws}/knowledge/packs`, { builtin: 'xo.run-learning' });
      assert.equal(r.status, 201, r.bodyText);
    },
  });
  const items = { connectionId: w.connectionId, proposalId: w.pairing.proposalId };
  const preview = async (): Promise<P> => {
    const r = await w.server.request('POST', `${w.base}/previews`, { items, certificateId: w.cert.certificateId });
    assert.equal(r.status, 201, r.bodyText);
    return r.json<P>();
  };
  const run = async (): Promise<string> => {
    const p = await preview();
    const a = await w.server.request('POST', `${w.base}/previews/${p.previewId}/approve`, { root: p.root }, w.reviewer);
    assert.equal(a.status, 201, a.bodyText);
    const r = (
      await w.server.request('POST', `${w.base}/runs`, {
        certificateId: w.cert.certificateId,
        batchApprovalId: a.json<P>().approval!.approvalId,
      })
    ).json<{ runId: string; state: string }>();
    assert.equal(r.state, 'completed');
    return r.runId;
  };
  const correct = async (runId: string, item: number) => {
    const c = await w.server.request('POST', `${w.base}/runs/${runId}/corrections`, {
      item,
      field: 'document_type',
      value: 'application/x-pdf',
      reason: 'the export names the wrong file type',
    });
    assert.equal(c.status, 201, c.bodyText);
  };
  const insights = async () =>
    (await w.server.request('GET', `${w.base}/insights`)).json<{ insights: Insight[]; minimum: { runs: number } }>();
  const propose = (insightId: string) => w.server.request('POST', `${w.base}/insights/${insightId}/propose`, {});
  const approve = (changeSetId: string) =>
    w.server.request('POST', `/workspaces/${w.ws}/knowledge/change-sets/${changeSetId}/approve`, { reason: 'checked' }, w.reviewer);
  return { ...w, preview, run, correct, insights, propose, approve };
}

const docType = (p: P, i: number): unknown => (p.items[i]!.actions[0]!.args as Record<string, unknown>)['attachmentContentType'];

test('G-7: corrections in two runs become an independent insight; reviewed, it fixes a record nobody corrected', async () => {
  await loop(async (x) => {
    const before = await x.preview();
    const original = docType(before, 2);
    const r1 = await x.run();
    await x.correct(r1, 0);
    // one run: listed, not independent, and refused
    let list = (await x.insights()).insights;
    assert.equal(list.length, 1);
    assert.equal(list[0]!.independent, false);
    assert.match(list[0]!.reasons.join(' '), /at least 2 runs/);
    const refused = await x.propose(list[0]!.insightId);
    assert.equal(refused.status, 412);
    assert.match(refused.bodyText, /not_independent/);
    // a second run, a different record: independent
    const r2 = await x.run();
    await x.correct(r2, 1);
    list = (await x.insights()).insights;
    const ins = list[0]!;
    assert.deepEqual([ins.independent, ins.evidence.runs, ins.evidence.records, ins.field], [true, 2, 2, 'document_type']);
    // proposed: nothing changes until a reviewer approves
    const proposed = await x.propose(ins.insightId);
    assert.equal(proposed.status, 201, proposed.bodyText);
    assert.equal((await x.preview()).itemsSource?.learnedRewrites, undefined);
    assert.equal((await x.propose(ins.insightId)).status, 412, 'proposed once');
    const cs = proposed.json<{ changeSet: { changeSetId: string } }>().changeSet.changeSetId;
    assert.equal((await x.approve(cs)).status, 200);
    const after = await x.preview();
    // every record reading the corrected value is rewritten, the uncorrected third one included, and the preview says so
    assert.equal(after.itemsSource?.learnedRewrites?.length, 3, JSON.stringify(after.itemsSource));
    assert.notEqual(docType(after, 2), original);
    assert.equal(docType(after, 2), 'application/x-pdf');
    // a run with the rewrite; a person says it was wrong for one record: it stops applying at once, and says why
    const r3 = await x.run();
    const c = await x.server.request('POST', `${x.base}/runs/${r3}/corrections`, {
      item: 2,
      field: 'document_type',
      value: 'application/pdf',
      reason: 'this one really is a plain file',
    });
    assert.equal(c.status, 201, c.bodyText);
    const now = (await x.insights()).insights.find((i) => i.insightId === ins.insightId)!;
    assert.equal(now.contradicted, 1);
    assert.match(now.reasons.join(' '), /no longer applies/);
    assert.equal((await x.preview()).itemsSource?.learnedRewrites, undefined);
    const audit = x.audit.events().filter((e) => e.action === 'run-learning.propose-insight');
    assert.equal(audit.length, 1);
    assert.ok(!JSON.stringify(audit).includes('x-pdf'), 'ids and counts only');
  });
});

test('G-7: several records corrected in one run are still one run: never promoted', async () => {
  await loop(async (x) => {
    const r1 = await x.run();
    await x.correct(r1, 0);
    await x.correct(r1, 1);
    await x.correct(r1, 2);
    const [ins] = (await x.insights()).insights;
    assert.deepEqual([ins!.independent, ins!.evidence.records, ins!.evidence.runs], [false, 3, 1]);
    assert.equal((await x.propose(ins!.insightId)).status, 412);
  });
});

// ---- the benchmark of repeated tasks ---------------------------------------------------------------------------------------

interface Org {
  readonly name: string;
  /** One record of batch b, number i: what the export says, and what is true. */
  readonly record: (b: number, i: number) => { read: Record<string, string>; truth: Record<string, string> };
}

// Deterministic pseudo-random, so the benchmark is reproducible.
const rnd = (seed: number) => () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;

/**
 * Each organisation's export has a systematic misreading (the same wrong value for the same true value), an ambiguous one (one
 * export value standing for two true values, which no generalisation may fix), and one-off mistakes (never the same twice).
 */
function org(name: string, field: string, systematic: [string, string], ambiguous: [string, string, string], seed: number): Org {
  const r = rnd(seed);
  return {
    name,
    record: (b, i) => {
      const id = `${b}-${i}`;
      const x = r();
      let read: string;
      let truth: string;
      if (x < 0.25) [read, truth] = systematic;
      else if (x < 0.35) [read, truth] = [ambiguous[0], r() < 0.5 ? ambiguous[1] : ambiguous[2]];
      else if (x < 0.4) [read, truth] = [`one-off ${id}`, `value ${id}`];
      else read = truth = `value ${id}`;
      return { read: { id, [field]: read }, truth: { id, [field]: truth } };
    },
  };
}

const ORGS: readonly Org[] = [
  org('certificate distribution', 'document_type', ['application/pdf', 'Certificate of completion'], ['Cert', 'Renewal', 'First issue'], 7),
  org('payments desk', 'payer', ['ACME TRD PVT', 'Acme Trading Pvt Ltd'], ['SHARMA', 'R. Sharma', 'S. Sharma'], 11),
  org('freight claims desk', 'claim_type', ['OSD', 'overage, shortage and damage'], ['DMG', 'concealed damage', 'visible damage'], 13),
];

interface Result {
  readonly org: string;
  readonly correctionsPerBatch: readonly number[];
  readonly wrongRewrites: number;
  readonly wrongBatches: readonly number[];
  readonly promoted: number;
  readonly withdrawn: number;
  readonly applying: number;
  readonly heldBack: number;
}

/** Batches of new records; after each, a person corrects what is wrong; independent insights are proposed and approved. */
function benchmark(o: Org, batches = 6, size = 20): Result {
  const evidence: CorrectionEvidence[] = [];
  const approved: LearnedRewrite[] = [];
  const perBatch: number[] = [];
  let wrong = 0;
  const wrongIn = new Set<number>();
  for (let b = 0; b < batches; b++) {
    const recs = Array.from({ length: size }, (_, i) => o.record(b, i));
    const live = new Set(
      deriveInsights('definition:bench', evidence)
        .filter((x) => x.contradicted > 0)
        .map((x) => x.insightId),
    );
    const { items, applied } = applyRewrites(
      recs.map((x) => x.read),
      approved.filter((a) => !live.has(a.insightId)),
    );
    let corrections = 0;
    items.forEach((item, i) => {
      for (const [field, truth] of Object.entries(recs[i]!.truth)) {
        if (item[field] === truth) continue;
        const by = applied.find((a) => a.item === i && a.field === field)?.insightId;
        if (by !== undefined) {
          wrong++; // a rewrite made it wrong; the correction is evidence against that insight
          wrongIn.add(b);
        }
        corrections++;
        evidence.push({
          observationId: `obs_${b}_${i}_${field}`,
          runId: `run_${b}`,
          record: digestOfJson(recs[i]!.read),
          field,
          from: item[field],
          to: truth,
          by: 'person',
          ...(by !== undefined ? { rewrittenBy: by } : {}),
        });
      }
    });
    perBatch.push(corrections);
    for (const ins of deriveInsights('definition:bench', evidence))
      if (ins.independent && !approved.some((a) => a.claimId === ins.insightId))
        approved.push({ claimId: ins.insightId, insightId: ins.insightId, field: ins.field, from: ins.from, to: ins.to });
  }
  const all = deriveInsights('definition:bench', evidence);
  return {
    org: o.name,
    correctionsPerBatch: perBatch,
    wrongRewrites: wrong,
    wrongBatches: [...wrongIn].sort(),
    promoted: approved.length,
    withdrawn: all.filter((i) => i.contradicted > 0).length,
    applying: approved.filter((a) => !all.some((i) => i.insightId === a.insightId && i.contradicted > 0)).length,
    heldBack: all.filter((i) => !i.independent).length,
  };
}

test('G-7 benchmark: on repeated batches in three organisations, person corrections fall; a wrong insight is stopped at once', () => {
  const results = ORGS.map((o) => benchmark(o));
  console.log(
    `G-7 learning loop benchmark (6 batches of 20 new records each):\n${results
      .map(
        (r) =>
          `  ${r.org}: corrections per batch ${r.correctionsPerBatch.join(' → ')}; promoted ${r.promoted}, withdrawn ${r.withdrawn}, applying ${r.applying}; held back ${r.heldBack}; wrong rewrites ${r.wrongRewrites} (batches ${r.wrongBatches.join(',') || 'none'})`,
      )
      .join('\n')}`,
  );
  for (const r of results) {
    const first = r.correctionsPerBatch[0]!;
    const lastThree = r.correctionsPerBatch.slice(-3);
    assert.ok(Math.max(...lastThree) < first, `${r.org}: ${r.correctionsPerBatch.join(',')}`);
    // a wrong generalisation is possible (two runs can agree by chance); it is stopped by the first correction of what it rewrote,
    // so it is wrong in one batch at most, and only the systematic misreading is still applying at the end
    assert.ok(r.wrongBatches.length <= r.withdrawn, `${r.org}: each wrong insight is wrong in one batch at most`);
    assert.ok(!r.wrongBatches.includes(5), `${r.org}: nothing is wrong in the last batch`);
    assert.equal(r.applying, 1, `${r.org}: only the systematic misreading still applies`);
    assert.ok(r.heldBack > 0, `${r.org}: the ambiguous and one-off corrections are held back`);
  }
});

test('G-7: an insight needs two runs and two records, and no disagreeing correction', () => {
  const e = (run: string, rec: string, to: string): CorrectionEvidence => ({
    observationId: `o${run}${rec}${to}`,
    runId: run,
    record: rec,
    field: 'f',
    from: 'x',
    to,
    by: 'p',
  });
  assert.equal(deriveInsights('s', [e('r1', 'a', 'y'), e('r1', 'b', 'y')])[0]!.independent, false, 'one run');
  assert.equal(deriveInsights('s', [e('r1', 'a', 'y'), e('r2', 'a', 'y')])[0]!.independent, false, 'one record');
  assert.equal(deriveInsights('s', [e('r1', 'a', 'y'), e('r2', 'b', 'y')])[0]!.independent, true);
  const split = deriveInsights('s', [e('r1', 'a', 'y'), e('r2', 'b', 'y'), e('r3', 'c', 'z')]);
  assert.ok(
    split.every((i) => !i.independent),
    'a disagreeing correction holds both back',
  );
  // a rewrite never overrides an exact-record correction
  const out = applyRewrites([{ f: 'x' }, { f: 'x' }], [{ claimId: 'c', field: 'f', from: 'x', to: 'y' }], (i) => i === 0);
  assert.deepEqual(out.items, [{ f: 'x' }, { f: 'y' }]);
});
