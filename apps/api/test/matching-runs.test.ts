/**
 * G-8 (D-C10) — reconciliation as an XO workflow, in shadow mode. The desk manual is read into rules (a rule reading: patterns, a
 * scripted model answering like a careful reader, and a person closing the "no rule here" sentences); a synthetic month with truth
 * (ledger, bank statement, labels written from the desk rules, never from an engine) is matched by reference and decided by that
 * tree. The gate: 0 false matches, and every decision names its evidence. Nothing reaches a network or a real model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { ModelProvider } from '@xo/ai-core';
import { answerKeyModel, generateReconDataset, PAYMENTS_KEY, RECON_MANUAL_MD, RECON_SYNTH_PAYER_ALIASES, toCsv } from '@xo/ab-eval';
import { TestServer, withTempDir } from './test-helpers.js';

/** A local model answering each clause prompt from the careful-reader key. */
function reader(): ModelProvider {
  const key = answerKeyModel(PAYMENTS_KEY);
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
      text: await key(r.messages.map((m) => m.content).join('\n')),
      usage: { inputTokens: 1, outputTokens: 1 },
      modelUsed: 'm',
      finishReason: 'stop',
    }),
  };
}

interface Run {
  summary: { rows: number; settled: number; exceptions: number; byDecision: Record<string, number> };
  score?: { falseMatches: number; missedMatches: number; settledRight: number; labelled: number };
  decisions: {
    receivedId: string;
    expectedId: string | null;
    decision: string;
    target: string | null;
    settled: boolean;
    evidence: string;
  }[];
}

async function setup(dir: string) {
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    extraction: { pageTiers: [], ocr: { mode: 'off' } },
    chatProviderFactory: (id: string) => (id === 'ollama' ? reader() : undefined),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const upload = async (name: string, text: string) =>
    (await server.request('POST', `/workspaces/${ws}/sources?filename=${name}`, Buffer.from(text))).json<{ sourceId: string }>().sourceId;
  await server.request('PUT', `/workspaces/${ws}/settings`, {
    model: { primary: { provider: 'ollama', model: 'llama3' } },
    modelSteps: { mode: 'local' },
  });
  const manual = await upload('payments-desk-manual.md', RECON_MANUAL_MD);
  const reading = (await server.request('POST', `/workspaces/${ws}/rule-readings`, { sourceId: manual })).json<{
    reading: { readingId: string; open: { sentence: string }[] };
  }>().reading;
  return { server, ws, upload, reading };
}

const INPUTS = {
  reference_found: 'reference_found',
  payer_matches_policy: 'counterpart_named',
  repeats_reconciled_payment: 'repeats_settled',
  days_after_due: 'days_after_due',
  amount_difference_pct: 'amount_difference_pct',
};

test('G-8: a reading with open sentences may not settle anything', async () => {
  await withTempDir('xo-mr-held-', async (dir) => {
    const e = await setup(dir);
    try {
      assert.ok(e.reading.open.length > 0);
      const d = generateReconDataset(3, 10);
      const ledger = await e.upload('ledger.csv', toCsv(d.ledger));
      const bank = await e.upload('bank.csv', toCsv(d.bank));
      const r = await e.server.request('POST', `/workspaces/${e.ws}/matching-runs`, {
        readingId: e.reading.readingId,
        expected: {
          sourceId: ledger,
          columns: { id: 'id', reference: 'reference', party: 'payer', amount: 'expectedAmount', dueDate: 'dueDate' },
        },
        received: { sourceId: bank, columns: { id: 'id', date: 'date', amount: 'amount', text: 'narration' } },
        inputs: INPUTS,
      });
      assert.equal(r.status, 412, r.bodyText);
    } finally {
      await e.server.stop();
    }
  });
});

test('G-8 gate: a synthetic month in shadow mode, decided by the tree read from the desk manual: 0 false matches, every decision with evidence', async () => {
  await withTempDir('xo-mr-gate-', async (dir) => {
    const e = await setup(dir);
    try {
      // the person confirms the sentences the reading left open state no rule of their own
      const decided = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings/${e.reading.readingId}/decisions`, {
        decisions: e.reading.open.map((o) => ({ sentence: o.sentence, action: 'reject', note: 'states no rule' })),
      });
      assert.equal(decided.json<{ reading: { heldApprovals: boolean } }>().reading.heldApprovals, false);

      const d = generateReconDataset(21, 200);
      const ledger = await e.upload('ledger.csv', toCsv(d.ledger));
      const bank = await e.upload('bank.csv', toCsv(d.bank));
      const labels = await e.upload('labels.csv', toCsv(d.labels));
      const body = {
        readingId: e.reading.readingId,
        expected: {
          sourceId: ledger,
          columns: { id: 'id', reference: 'reference', party: 'payer', amount: 'expectedAmount', dueDate: 'dueDate' },
        },
        received: { sourceId: bank, columns: { id: 'id', date: 'date', amount: 'amount', text: 'narration' } },
        labels: { sourceId: labels, columns: { receivedId: 'creditId', expectedId: 'ledgerId', outcome: 'action' } },
        inputs: INPUTS,
        aliases: RECON_SYNTH_PAYER_ALIASES,
      };
      const res = await e.server.request('POST', `/workspaces/${e.ws}/matching-runs`, body);
      assert.equal(res.status, 201, res.bodyText);
      const run = res.json<{ run: Run }>().run;
      assert.equal(run.summary.rows, d.bank.length);
      if (process.env['XO_PRINT_GATE'] === '1') console.log('GATE', JSON.stringify({ summary: run.summary, score: run.score }));
      assert.equal(run.score?.falseMatches, 0, 'a credit was settled against the wrong receivable, or one that should not settle');
      assert.ok(
        run.decisions.every((x) => x.evidence.length > 0),
        'every decision names its evidence',
      );
      assert.ok(run.summary.settled > 0, 'the tree settles the clean matches');
      assert.equal(run.summary.settled + run.summary.exceptions, run.summary.rows);
      // every exception goes to a person, with the desk the manual names
      assert.ok(run.decisions.filter((x) => !x.settled && x.decision === 'escalate').every((x) => x.target !== null));
      // nothing about the data reaches the audit trail
      const audit = (await e.server.request('GET', `/workspaces/${e.ws}/audit/events?event=matching-run.completed`)).bodyText;
      for (const leak of [d.ledger[0]!.reference, d.ledger[0]!.payer, d.bank[0]!.narration]) assert.equal(audit.includes(leak), false);

      // an unmapped tree input refuses the run: no guessing which fact a rule reads
      const { payer_matches_policy: _dropped, ...partial } = INPUTS;
      const refused = await e.server.request('POST', `/workspaces/${e.ws}/matching-runs`, { ...body, inputs: partial });
      assert.equal(refused.status, 400);
      assert.match(refused.bodyText, /payer_matches_policy/);
    } finally {
      await e.server.stop();
    }
  });
});

test('G-8b: each exception goes to a person, who settles it, returns it (with a draft to send themselves) or leaves it; the Inbox counts what is open', async () => {
  await withTempDir('xo-mr-resolve-', async (dir) => {
    const e = await setup(dir);
    try {
      await e.server.request('POST', `/workspaces/${e.ws}/rule-readings/${e.reading.readingId}/decisions`, {
        decisions: e.reading.open.map((o) => ({ sentence: o.sentence, action: 'reject' })),
      });
      const d = generateReconDataset(5, 40);
      const ledger = await e.upload('ledger.csv', toCsv(d.ledger));
      const bank = await e.upload('bank.csv', toCsv(d.bank));
      const run = (
        await e.server.request('POST', `/workspaces/${e.ws}/matching-runs`, {
          readingId: e.reading.readingId,
          expected: {
            sourceId: ledger,
            columns: { id: 'id', reference: 'reference', party: 'payer', amount: 'expectedAmount', dueDate: 'dueDate' },
          },
          received: { sourceId: bank, columns: { id: 'id', date: 'date', amount: 'amount', text: 'narration' } },
          inputs: INPUTS,
          aliases: RECON_SYNTH_PAYER_ALIASES,
        })
      ).json<{ run: Run & { runId: string; openExceptions: number } }>().run;
      assert.ok(run.openExceptions > 1);
      const inbox = async () =>
        (await e.server.request('GET', `/workspaces/${e.ws}/inbox`)).json<{ elsewhere: { matchingExceptions: number } }>().elsewhere;
      assert.equal((await inbox()).matchingExceptions, run.openExceptions);

      const ex = run.decisions.filter((x) => !x.settled);
      const base = `/workspaces/${e.ws}/matching-runs/${run.runId}/exceptions`;
      const settled = run.decisions.find((x) => x.settled)!;
      assert.equal(
        (await e.server.request('POST', `${base}/${settled.receivedId}/resolution`, { action: 'return' })).status,
        412,
        'a settled row is not an exception',
      );
      assert.equal(
        (await e.server.request('POST', `${base}/${ex[0]!.receivedId}/resolution`, { action: 'settle', expectedId: 'not-a-row' })).status,
        400,
      );

      const draft = (await e.server.request('POST', `${base}/${ex[0]!.receivedId}/return-draft`)).json<{
        draft: { body: string; sent: boolean };
      }>().draft;
      assert.equal(draft.sent, false);
      assert.match(draft.body, /returning it/);
      assert.equal(
        (await e.server.request('POST', `${base}/${ex[0]!.receivedId}/resolution`, { action: 'return', note: 'sent the draft by hand' }))
          .status,
        200,
      );
      const left = await e.server.request('POST', `${base}/${ex[1]!.receivedId}/resolution`, { action: 'leave', note: 'asking the payer' });
      assert.equal(left.json<{ openExceptions: number }>().openExceptions, run.openExceptions - 1, 'leave keeps it open');
      assert.equal((await inbox()).matchingExceptions, run.openExceptions - 1);
      const stored = (await e.server.request('GET', `/workspaces/${e.ws}/matching-runs/${run.runId}`)).json<{
        run: { resolutions: Record<string, { action: string; by: string }> };
      }>().run;
      assert.equal(stored.resolutions[ex[0]!.receivedId]?.action, 'return');
      assert.ok(stored.resolutions[ex[0]!.receivedId]?.by);
      // the workspace's runs are listed newest first, each with what is still open
      const runs = (await e.server.request('GET', `/workspaces/${e.ws}/matching-runs`)).json<{
        runs: { runId: string; openExceptions: number; summary: { rows: number } }[];
      }>().runs;
      assert.deepEqual(
        runs.map((r) => [r.runId, r.openExceptions, r.summary.rows]),
        [[run.runId, run.openExceptions - 1, run.decisions.length]],
      );
      // the reading says what its decision reads, for mapping each to a matcher fact
      const inputs = (await e.server.request('GET', `/workspaces/${e.ws}/rule-readings/${e.reading.readingId}`)).json<{
        reading: { inputs: { name: string }[] };
      }>().reading.inputs;
      assert.deepEqual(inputs.map((i) => i.name).sort(), Object.keys(INPUTS).sort());
    } finally {
      await e.server.stop();
    }
  });
});
