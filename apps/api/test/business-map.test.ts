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
import { generateEvalTasks, generateReconDataset, manualMarkdown, RECON_MANUAL_MD, toCsv } from '@xo/ab-eval';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGmail, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { CLIENTS, certificateWorkspace, type Preview } from './v1-fixtures.js';
import type { BusinessMap } from '../src/business-map/business-map.js';
import { cadenceOf, itemNounOf, wordsOf } from '../src/business-map/business-map.js';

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

async function org(dir: string, files: Record<string, string>, folder: string, manuals: Record<string, string>) {
  await mkdir(join(dir, 'files', folder), { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(dir, 'files', folder, name, '..'), { recursive: true });
    await writeFile(join(dir, 'files', folder, name), text);
  }
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    extraction: { pageTiers: [], ocr: { mode: 'off' } },
    env: { XO_SOURCE_FOLDER_ROOTS: join(dir, 'files') },
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const conn = await server.request('POST', `/workspaces/${ws}/source-connections`, {
    kind: 'local_folder',
    root: join(dir, 'files', folder),
  });
  assert.equal(conn.status, 201, conn.bodyText);
  for (const [name, md] of Object.entries(manuals)) {
    const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=${name}`, Buffer.from(md))).json<{ sourceId: string }>();
    assert.equal((await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).status, 201);
  }
  return { server, ws };
}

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
});

test("G-5: the business-map code names no industry (a grep of its source for the three organisations' words)", async () => {
  const words = /\b(certificate|client|freight|claim|hazmat|payment|payer|ledger|bank|invoice|shipment|policy|premium|carrier)s?\b/i;
  for (const f of ['../src/business-map/business-map.ts', '../src/routes/business-map-routes.ts']) {
    const text = await readFile(new URL(f, import.meta.url), 'utf8');
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.equal(words.exec(code)?.[0], undefined, f);
  }
});
