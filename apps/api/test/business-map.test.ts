/**
 * G-5 — journey J9, "understand my business and help me automate it safely", on the three synthetic organisations (D-C7 as amended:
 * certificate distribution, a payments desk, a freight claims desk). From connected files and an uploaded procedure or manual, XO
 * proposes a process map with evidence, ranks candidates by person actions and risk, and composes the top one through the one compose
 * path; readiness and a preview a person approves still stand before any effect. Nothing in the code it runs names an industry.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelProvider } from '@xo/ai-core';
import {
  answerKeyModel,
  generateEvalTasks,
  generateReconDataset,
  manualMarkdown,
  MANUAL_VARIANTS,
  MEMO_KEY,
  PAYMENTS_KEY,
  RECON_MANUAL_MD,
  RECON_SYNTH_PAYER_ALIASES,
  toCsv,
  variantManualMarkdown,
} from '@xo/ab-eval';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGmail, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { CLIENTS, certificateWorkspace, type Preview } from './v1-fixtures.js';
import type { BusinessMap } from '../src/business-map/business-map.js';
import { cadenceOf, itemNounOf, suggestColumn, wordsOf } from '../src/business-map/business-map.js';

const map = async (server: TestServer, ws: string): Promise<BusinessMap> => {
  const r = await server.request('GET', `/workspaces/${ws}/business-map`);
  assert.equal(r.status, 200, r.bodyText);
  return r.json<BusinessMap>();
};

test('J9 (certificate distribution): from connected files to a previewed workflow composed from the top candidate', async () => {
  await withTempDir('xo-j9-a-', async (dataDir) =>
    withTempDir('xo-j9-a-files-', async (folderRoot) => {
      const box = newMailbox();
      const gm = await fakeGmail(box);
      let seen: BusinessMap | undefined;
      const w = await certificateWorkspace(dataDir, folderRoot, gm.baseUrl, {
        compose: async (server, ws) => {
          const m = (seen = await map(server, ws));
          assert.equal(m.processes.length, 1, 'the connected files are data, not processes');
          const p = m.processes[0]!;
          assert.equal(p.title, 'Certificate distribution');
          assert.deepEqual(p.people, ['Office manager'], 'who does it: the role the procedure states');
          assert.deepEqual(
            p.steps.map((s) => [s.name, s.understood, s.effect]),
            [['Email the client their certificate', true, 'write']],
          );
          const pairing = p.touches.find((t) => t.role === 'per_person_documents')!;
          assert.deepEqual([pairing.status, pairing.itemNoun, pairing.items], ['confirmed', 'client', 3]);
          assert.ok(pairing.sharedWords.includes('client') && pairing.sharedWords.includes('certificate'), JSON.stringify(pairing));
          assert.match(p.howOften.statement, /one batch is 3/);
          const top = m.candidates[0]!;
          assert.deepEqual([top.rank, top.composable, top.risk.level], [1, true, 'medium']);
          assert.equal(top.goal.forEach, 'client');
          assert.equal(top.actions.perBatch, 3);
          assert.ok(
            m.notScanned.some((n) => /mail/.test(n)),
            'what was not looked at is said',
          );
          const c = await server.request('POST', `/workspaces/${ws}/business-map/candidates/${top.candidateId}/compose`);
          assert.equal(c.status, 201, c.bodyText);
          const def = c.json<{ definition: { definitionId: string; lowered: { complete: boolean } } }>().definition;
          assert.equal(def.lowered.complete, true);
          return def.definitionId;
        },
      }).catch(async (e: unknown) => {
        await gm.close();
        throw e;
      });
      try {
        assert.ok(seen !== undefined);
        // checked: the existing readiness gate certified it (inside the fixture); previewed: every send shown, nothing sent
        const items = { connectionId: w.connectionId, proposalId: w.pairing.proposalId };
        const pr = await w.server.request('POST', `${w.base}/previews`, { items, certificateId: w.cert.certificateId });
        assert.equal(pr.status, 201, pr.bodyText);
        const p = pr.json<Preview>();
        assert.deepEqual(p.counts, { sends: 3, no_effect: 0, stops: 0, not_exact: 0 });
        assert.deepEqual(
          p.items.map((i) => i.actions[0]!.args['to']),
          CLIENTS.map((x) => x.email),
        );
        assert.equal(box.messages.length, 0, 'a map, a composition and a preview send nothing');
        const events = w.audit.events().filter((e) => e.type === 'business-map.composed');
        assert.equal(events.length, 1);
        assert.ok(!JSON.stringify(events).includes('@'), 'ids and counts only');
      } finally {
        await w.server.stop();
        await gm.close();
      }
    }),
  );
});

/** A local model answering each clause prompt from a careful-reader key (stands in for a model; G-3). */
function reader(key: unknown): ModelProvider {
  const answer = answerKeyModel(key as Parameters<typeof answerKeyModel>[0]);
  return {
    id: 'ollama',
    describeCapabilities: () => ({
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r) => ({
      text: await answer(r.messages.map((m) => m.content).join('\n')),
      usage: { inputTokens: 1, outputTokens: 1 },
      modelUsed: 'm',
      finishReason: 'stop',
    }),
  };
}

async function org(dir: string, files: Record<string, string>, folder: string, manuals: Record<string, string>, readWith?: unknown) {
  await mkdir(join(dir, 'files', folder), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, 'files', folder, name, '..'), { recursive: true });
    await writeFile(join(dir, 'files', folder, name), text);
  }
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    extraction: { pageTiers: [], ocr: { mode: 'off' } },
    env: { XO_SOURCE_FOLDER_ROOTS: join(dir, 'files') },
    ...(readWith !== undefined ? { chatProviderFactory: (id: string) => (id === 'ollama' ? reader(readWith) : undefined) } : {}),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  if (readWith !== undefined)
    await server.request('PUT', `/workspaces/${ws}/settings`, {
      model: { primary: { provider: 'ollama', model: 'llama3' } },
      modelSteps: { mode: 'local' },
    });
  const conn = await server.request('POST', `/workspaces/${ws}/source-connections`, {
    kind: 'local_folder',
    root: join(dir, 'files', folder),
  });
  assert.equal(conn.status, 201, conn.bodyText);
  for (const [name, md] of Object.entries(manuals)) {
    const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=${name}`, Buffer.from(md))).json<{ sourceId: string }>();
    assert.equal((await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).status, 201);
    if (readWith !== undefined) {
      // the rules are read (model-assisted, here a scripted reader) and a person finishes the review of the open sentences
      const r = await server.request('POST', `/workspaces/${ws}/rule-readings`, { sourceId: src.sourceId });
      assert.equal(r.status, 201, r.bodyText);
      const reading = r.json<{ reading: { readingId: string; open: { sentence: string }[] } }>().reading;
      const d = await server.request('POST', `/workspaces/${ws}/rule-readings/${reading.readingId}/decisions`, {
        decisions: reading.open.map((o) => ({ sentence: o.sentence, action: 'reject', note: 'states no rule' })),
      });
      assert.equal(d.status, 200, d.bodyText);
    }
  }
  return { server, ws, connectionId: conn.json<{ connection: { connectionId: string } }>().connection.connectionId };
}

test('J9b (payments desk): the reviewed rules make a decision candidate; their facts come from comparing two tables, so the preview is a shadow matching run', async () => {
  await withTempDir('xo-j9-d-', async (dir) => {
    const ds = generateReconDataset(21, 60);
    const { server, ws, connectionId } = await org(
      dir,
      { 'ledger.csv': toCsv(ds.ledger), 'bank.csv': toCsv(ds.bank) },
      'Payments',
      { 'payments.md': RECON_MANUAL_MD },
      PAYMENTS_KEY,
    );
    try {
      const m = await map(server, ws);
      const p = m.processes[0]!;
      assert.ok(p.rules !== undefined, 'the reviewed reading is on the process');
      const dc = m.candidates.find((c) => c.kind === 'decisions')!;
      assert.equal(dc.composable, false);
      assert.match(dc.blockers[0]!, /comparing two tables \(a matching run with reading rr_/);
      assert.equal((await server.request('POST', `/workspaces/${ws}/business-map/candidates/${dc.candidateId}/compose`)).status, 412);
      // the person starts that matching run, naming the columns; it decides every credit on paper
      const items = (await server.request('GET', `/workspaces/${ws}/source-connections/${connectionId}`)).json<{
        connection: { items: { key: string; sourceId: string }[] };
      }>().connection.items;
      const src = (k: string) => items.find((i) => i.key.endsWith(k))!.sourceId;
      const run = await server.request('POST', `/workspaces/${ws}/matching-runs`, {
        readingId: dc.decisions!.readingId,
        expected: {
          sourceId: src('ledger.csv'),
          columns: { id: 'id', reference: 'reference', party: 'payer', amount: 'expectedAmount', dueDate: 'dueDate' },
        },
        received: { sourceId: src('bank.csv'), columns: { id: 'id', date: 'date', amount: 'amount', text: 'narration' } },
        inputs: {
          reference_found: 'reference_found',
          payer_matches_policy: 'counterpart_named',
          repeats_reconciled_payment: 'repeats_settled',
          days_after_due: 'days_after_due',
          amount_difference_pct: 'amount_difference_pct',
        },
        aliases: RECON_SYNTH_PAYER_ALIASES,
      });
      assert.equal(run.status, 201, run.bodyText);
      const r = run.json<{ run: { summary: { rows: number; settled: number; exceptions: number } } }>().run;
      assert.equal(r.summary.rows, ds.bank.length);
      assert.ok(r.summary.settled > 0 && r.summary.settled + r.summary.exceptions === r.summary.rows);
    } finally {
      await server.stop();
    }
  });
});

test('J9b (freight claims desk): the reviewed rules decide each claim in the register, in shadow, with the columns XO suggested', async () => {
  await withTempDir('xo-j9-e-', async (dir) => {
    const tasks = generateEvalTasks(3).slice(0, 12) as { id: string; statedFacts: Record<string, unknown> }[];
    const headers = [...new Set(tasks.flatMap((t) => Object.keys(t.statedFacts)))].sort();
    const csv =
      ['claim', ...headers].join(',') +
      '\n' +
      tasks
        .map((t) => [t.id, ...headers.map((h) => (t.statedFacts[h] === undefined ? '' : String(t.statedFacts[h])))].join(','))
        .join('\n') +
      '\n';
    const memo = MANUAL_VARIANTS.find((v) => v.id === 'policy-memo')!;
    const { server, ws } = await org(dir, { 'register.csv': csv }, 'Desk', { 'claims-memo.md': variantManualMarkdown(memo) }, MEMO_KEY);
    try {
      const m = await map(server, ws);
      const dc = m.candidates.find((c) => c.kind === 'decisions')!;
      assert.equal(dc.composable, true, JSON.stringify(dc));
      assert.equal(dc.risk.level, 'low');
      const suggested = new Map(dc.decisions!.columns.map((c) => [c.input, c.column]));
      assert.equal(suggested.get('claim_type'), 'claim_type');
      assert.equal(suggested.get('delay_caused_by_weather_event'), 'weather_event', 'a column whose words are all in the fact');
      const c = await server.request('POST', `/workspaces/${ws}/business-map/candidates/${dc.candidateId}/compose`, {});
      assert.equal(c.status, 201, c.bodyText);
      const run = c.json<{
        decisionRun: {
          decisionRunId: string;
          rows: number;
          byDecision: Record<string, number>;
          decisions: { decision: string; rules: string[]; reason: string | null }[];
        };
      }>().decisionRun;
      assert.equal(run.rows, 12);
      const decided = run.decisions.filter((d) => d.decision !== 'escalate');
      assert.ok(decided.length > 0, JSON.stringify(run.byDecision));
      assert.ok(
        decided.every((d) => d.rules.length > 0),
        'every decision names its rules',
      );
      assert.ok(
        run.decisions.every((d) => d.decision !== 'escalate' || d.reason !== null),
        'every escalation says why',
      );
      const again = await server.request('GET', `/workspaces/${ws}/decision-runs/${run.decisionRunId}`);
      assert.equal(again.status, 200);
    } finally {
      await server.stop();
    }
  });
});

test('J9 (payments desk): the manual becomes a process touching both exports, with a cadence from their dates; composed and checked', async () => {
  await withTempDir('xo-j9-b-', async (dir) => {
    const ds = generateReconDataset(7) as unknown as { ledger: never[]; bank: never[] };
    const { server, ws } = await org(dir, { 'ledger.csv': toCsv(ds.ledger), 'bank.csv': toCsv(ds.bank) }, 'Payments', {
      'payments.md': RECON_MANUAL_MD,
    });
    try {
      const m = await map(server, ws);
      assert.equal(m.processes.length, 1);
      const p = m.processes[0]!;
      assert.match(p.title, /Payments Desk Manual/);
      assert.equal(p.touches.length, 2, `both exports: ${JSON.stringify(p.touches)}`);
      for (const t of p.touches) assert.ok(t.sharedWords.length >= 2, JSON.stringify(t));
      assert.ok(!p.touches.some((t) => t.sharedWords.includes('record')), "XO's own label words are not evidence");
      assert.ok(p.howOften.perDay !== null && p.howOften.perDay > 0, p.howOften.statement);
      assert.match(p.howOften.statement, /rows over \d+ days \(column "/);
      assert.deepEqual(p.people, [], 'the manual states no role for its steps: nobody is invented');
      assert.deepEqual(m.unplaced, []);
      const top = m.candidates[0]!;
      assert.equal(top.composable, true);
      assert.ok(
        top.risk.reasons.some((r) => /not understood yet/.test(r)),
        'unread steps raise the risk, said so',
      );
      const c = await server.request('POST', `/workspaces/${ws}/business-map/candidates/${top.candidateId}/compose`);
      assert.equal(c.status, 201, c.bodyText);
      const def = c.json<{ definition: { definitionId: string } }>().definition;
      // checked: the existing readiness gate decides, with its reasons
      const ready = await server.request('POST', `/workspaces/${ws}/generated-workflows/${def.definitionId}/readiness`, {});
      assert.ok([200, 201].includes(ready.status), ready.bodyText);
      const cert = ready.json<{ status: string }>();
      // its steps are not all understood and its data sources are unconfirmed: the gate holds it for review, it does not certify it
      assert.equal(cert.status, 'NEEDS_REVIEW', ready.bodyText);
    } finally {
      await server.stop();
    }
  });
});

test('J9 (freight claims desk): steps not understood yet make the candidate not composable, with the reason', async () => {
  await withTempDir('xo-j9-c-', async (dir) => {
    const tasks = generateEvalTasks(3).slice(0, 12) as { id: string; narrative: string; statedFacts: Record<string, unknown> }[];
    const files: Record<string, string> = {};
    for (const t of tasks) files[`Claims/${t.id}.md`] = `# ${t.id}\n\n${t.narrative}\n`;
    files['register.csv'] =
      'claim,claim type,filed\n' +
      tasks.map((t, i) => `${t.id},${String(t.statedFacts['claim_type'] ?? '')},2026-03-${String(1 + i).padStart(2, '0')}`).join('\n') +
      '\n';
    const { server, ws } = await org(dir, files, 'Desk', { 'claims-manual.md': manualMarkdown() });
    try {
      const m = await map(server, ws);
      assert.equal(m.processes.length, 1);
      const p = m.processes[0]!;
      assert.ok(p.steps.length > 0);
      assert.ok(
        p.touches.some((t) => t.sharedWords.includes('claim')),
        JSON.stringify(p.touches),
      );
      const top = m.candidates[0]!;
      // the claims register is dated: a cadence; the claim narratives are a folder of documents it also touches
      assert.ok(p.howOften.perDay !== null, p.howOften.statement);
      // a rule manual's sentences are decisions, not steps XO can carry out: none is understood as a step, and it says so
      assert.equal(top.composable, false);
      assert.match(top.blockers[0]!, /none of its \d+ steps is understood yet/);
      const c = await server.request('POST', `/workspaces/${ws}/business-map/candidates/${top.candidateId}/compose`);
      assert.equal(c.status, 412);
      assert.match(c.bodyText, /not composable yet/);
    } finally {
      await server.stop();
    }
  });
});

test("G-5: the map's reading of words, dates and item nouns is generic", () => {
  assert.deepEqual(wordsOf('expectedAmount due_date The Payers'), ['expected', 'amount', 'due', 'date', 'payer']);
  assert.deepEqual(cadenceOf({ recordSetId: '#1', rows: 10, columns: [{ header: 'when', values: ['2026-01-01', '2026-01-10'] }] }), {
    perDay: 1,
    basis: '10 rows over 10 days (column "when")',
  });
  assert.equal(cadenceOf({ recordSetId: '#1', rows: 3, columns: [{ header: 'when', values: ['01/02/2026', '03/02/2026'] }] }), null);
  const p = { proposalId: 'p', role: 'x', status: 'proposed', basis: [], target: { kind: 'table' } };
  assert.equal(itemNounOf({ ...p, label: "each tenant's lease" }), 'tenant');
  assert.equal(itemNounOf({ ...p, label: 'a patient list' }), 'patient');
  assert.equal(itemNounOf({ ...p, label: 'a table of 4 records' }), null);
  assert.equal(suggestColumn('delay_caused_by_weather_event', ['weather_event', 'claim']), 'weather_event');
  assert.equal(suggestColumn('amount_difference_pct', ['amount', 'id']), null, 'one shared word names a different fact');
  assert.equal(suggestColumn('amount', ['Amount', 'id']), 'Amount');
  assert.equal(suggestColumn('weight_lb', ['weight_lb', 'lb_weight']), null, 'a tie suggests nothing');
});

test("G-5: the business-map code names no industry (a grep of its source for the three organisations' words)", async () => {
  const words = /\b(certificate|client|freight|claim|hazmat|payment|payer|ledger|bank|invoice|shipment|policy|premium|carrier)s?\b/i;
  for (const f of ['../src/business-map/business-map.ts', '../src/routes/business-map-routes.ts']) {
    const text = await readFile(new URL(f, import.meta.url), 'utf8');
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.equal(words.exec(code)?.[0], undefined, f);
  }
});
