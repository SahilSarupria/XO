/**
 * G-3b (D-C9) — reading a manual's rules with the workspace's governed model, as a proposal for a person. Every provider here is
 * scripted (it answers like a careful reader, by the sentence it is sent); nothing reaches a network or a real model.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { resolveResidency, type ModelProvider, type ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const MANUAL = `# Payments Desk Manual

Internal use only.

## Rules

If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk at unmatched@acme.in.

A payment received more than 30 days after the due date is escalated to the Collections Review Desk, whatever its amount.

A payment whose difference is within 0.5 percent either way is approved as a match.
`;

/** What a careful reader proposes, keyed by the sentence as the model receives it (placeholders in place of protected values). */
function answer(sentence: string): unknown {
  if (sentence.startsWith('If no policy reference'))
    return {
      quote: sentence.replace(/\.$/, ''),
      facts: [{ name: 'reference_found', type: 'boolean', description: 'a policy reference was found in the narration' }],
      step: {
        kind: 'gate',
        when: 'reference_found == false',
        decision: 'escalate',
        target: 'Unmatched Payments Desk',
        reason: 'NO_REFERENCE',
      },
    };
  if (sentence.startsWith('A payment received more than 30 days'))
    return {
      quote: 'A payment received more than 30 days after the due date is escalated to the Collections Review Desk',
      facts: [{ name: 'days_after_due', type: 'number', description: 'days after the due date' }],
      step: { kind: 'gate', when: 'days_after_due > 30', decision: 'escalate', target: 'Collections Review Desk', reason: 'LATE' },
    };
  if (sentence.startsWith('A payment whose difference'))
    return {
      quote: 'A payment whose difference is within 0.5 percent either way is approved as a match',
      facts: [{ name: 'difference_pct', type: 'number', description: 'difference between expected and paid, in percent' }],
      step: { kind: 'finish', when: 'difference_pct >= -0.5 && difference_pct <= 0.5', decision: 'approve', reason: 'MATCH' },
    };
  return { skip: true };
}

/** A provider that reads the sentence from a raw prompt (local) or from the tokenised record (hosted). */
function reader(id: string): ModelProvider & { seen: ProviderRequest[] } {
  const seen: ProviderRequest[] = [];
  return {
    id,
    seen,
    describeCapabilities: () => ({
      providerId: id,
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r) => {
      seen.push(r);
      const all = r.messages.map((m) => m.content).join('\n');
      const sentence = /^Sentence: (.*)$/m.exec(all)?.[1] ?? /"sentence":"((?:[^"\\]|\\.)*)"/.exec(all)?.[1] ?? '';
      return { text: JSON.stringify(answer(sentence)), usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
    },
  };
}

async function setup(dir: string, opts: { hosted?: boolean } = {}) {
  const ollama = reader('ollama');
  const anthropic = reader('anthropic');
  const server = await TestServer.start({
    workspaceDataDir: join(dir, 'd'),
    workspacesDir: join(dir, 'w'),
    extraction: { pageTiers: [], ocr: { mode: 'off' } },
    chatProviderFactory: (id: string) => (id === 'ollama' ? ollama : id === 'anthropic' ? anthropic : undefined),
    ...(opts.hosted === true
      ? {
          residency: resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' }),
          credentials: {
            masterKey: randomBytes(32),
            clients: { google: undefined, microsoft: undefined },
            redirectUri: 'http://localhost/cb',
          },
        }
      : {}),
  });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const sourceId = (await server.request('POST', `/workspaces/${ws}/sources?filename=manual.md`, Buffer.from(MANUAL))).json<{
    sourceId: string;
  }>().sourceId;
  return { server, ws, sourceId, ollama, anthropic };
}

interface Reading {
  readingId: string;
  acceptedFromModel: number;
  open: { sentence: string; reasons: string[] }[];
  rules: { origin: string; sentence?: string }[];
  treeBuilt: boolean;
  heldApprovals: boolean;
}

test('G-3b: off by default — reading rules with a model is refused until the workspace turns model steps on', async () => {
  await withTempDir('xo-rr-off-', async (dir) => {
    const e = await setup(dir);
    try {
      const r = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings`, { sourceId: e.sourceId });
      assert.equal(r.status, 412, r.bodyText);
      assert.equal(e.ollama.seen.length, 0);
    } finally {
      await e.server.stop();
    }
  });
});

test('G-3b: a local model proposes, the checks accept, approvals stay held until a person closes the open sentences', async () => {
  await withTempDir('xo-rr-local-', async (dir) => {
    const e = await setup(dir);
    try {
      await e.server.request('PUT', `/workspaces/${e.ws}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama3' } },
        modelSteps: { mode: 'local' },
      });
      const res = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings`, { sourceId: e.sourceId });
      assert.equal(res.status, 201, res.bodyText);
      const r = res.json<{ reading: Reading }>().reading;
      assert.equal(r.acceptedFromModel, 3);
      assert.ok(r.rules.every((x) => x.origin === 'model'));
      assert.equal(r.treeBuilt, true);
      assert.equal(r.heldApprovals, true, 'an open sentence holds approvals');
      assert.ok(r.open.length >= 1 && r.open.every((o) => o.reasons.length > 0));

      // an edit is checked like a model's proposal: a number the sentence does not state is refused
      const bad = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings/${r.readingId}/decisions`, {
        decisions: [
          {
            sentence: r.open[0]!.sentence,
            action: 'edit',
            proposal: { quote: 'Internal use only', facts: [], step: { kind: 'gate', when: 'x > 99', decision: 'deny', reason: 'X' } },
          },
        ],
      });
      assert.equal(bad.status, 200);
      assert.ok(bad.json<{ refused: unknown[] }>().refused.length >= 1);

      // the person confirms each open sentence states no rule; the model is not asked again
      const calls = e.ollama.seen.length;
      const d = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings/${r.readingId}/decisions`, {
        decisions: r.open.map((o) => ({ sentence: o.sentence, action: 'reject', note: 'states no rule' })),
      });
      assert.equal(d.status, 200, d.bodyText);
      const after = d.json<{ reading: Reading }>().reading;
      assert.equal(after.open.length, 0, d.bodyText.slice(0, 1500));
      assert.equal(after.heldApprovals, false, d.bodyText.slice(0, 2500));
      assert.equal(e.ollama.seen.length, calls);
      // the workspace's readings are listed, newest first, with what is still open
      const list = (await e.server.request('GET', `/workspaces/${e.ws}/rule-readings?sourceId=${e.sourceId}`)).json<{
        readings: { readingId: string; open: number | null; ledger: { rejected: number } }[];
      }>().readings;
      assert.deepEqual(
        list.map((x) => [x.readingId, x.open, x.ledger.rejected]),
        [[r.readingId, 0, r.open.length]],
      );
      assert.equal(
        (await e.server.request('GET', `/workspaces/${e.ws}/rule-readings?sourceId=src_other`)).json<{ readings: [] }>().readings.length,
        0,
      );
      // a stored reading is served again, with the decisions replayed
      const again = (await e.server.request('GET', `/workspaces/${e.ws}/rule-readings/${r.readingId}`)).json<{ reading: Reading }>()
        .reading;
      assert.equal(again.heldApprovals, false);
      assert.equal(again.acceptedFromModel, 3);

      const events = (await e.server.request('GET', `/workspaces/${e.ws}/audit/events?event=rule-reading.completed`)).bodyText;
      assert.equal(events.includes('Unmatched'), false, 'the audit trail carries document text');
    } finally {
      await e.server.stop();
    }
  });
});

test('G-3b: a hosted model reads the manual only as tokenised text, and its placeholders are put back before the checks', async () => {
  await withTempDir('xo-rr-hosted-', async (dir) => {
    const e = await setup(dir, { hosted: true });
    try {
      await e.server.request('PUT', `/workspaces/${e.ws}/settings`, {
        model: { primary: { provider: 'anthropic', model: 'claude' } },
        modelSteps: { mode: 'hosted_tokenised' },
      });
      const res = await e.server.request('POST', `/workspaces/${e.ws}/rule-readings`, { sourceId: e.sourceId });
      assert.equal(res.status, 201, res.bodyText);
      const r = res.json<{ reading: Reading }>().reading;
      const sent = JSON.stringify(e.anthropic.seen.map((x) => x.messages));
      assert.equal(sent.includes('unmatched@acme.in'), false, 'a protected value reached the hosted model');
      assert.match(sent, /EMAIL_\d{4}/);
      // the quote came back with a placeholder; restored, it is verbatim in the real sentence, so the rule was accepted
      assert.equal(r.acceptedFromModel, 3);
      assert.ok(r.rules.some((x) => x.sentence?.includes('unmatched@acme.in')));
    } finally {
      await e.server.stop();
    }
  });
});

test('G-3c: once a person has finished reviewing a reading, compiling the source uses it: the model-read rules, no held approvals', async () => {
  await withTempDir('xo-rr-compile-', async (dir) => {
    const e = await setup(dir);
    try {
      const compile = async () => {
        const cid = (await e.server.request('POST', `/workspaces/${e.ws}/sources/${e.sourceId}/compile`)).json<{ compilationId: string }>()
          .compilationId;
        return (await e.server.request('GET', `/workspaces/${e.ws}/compilations/${cid}/artifact`)).json<{
          configuration?: { ruleReading?: { readingId: string } };
          policyReview?: { heldApprovals?: unknown[]; unrecognized?: unknown[] };
          policy?: unknown;
        }>();
      };
      const before = await compile();
      assert.equal(before.configuration?.ruleReading, undefined);
      assert.equal(before.policy, undefined, 'the patterns read none of this manual, so no tree');

      await e.server.request('PUT', `/workspaces/${e.ws}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama3' } },
        modelSteps: { mode: 'local' },
      });
      const r = (await e.server.request('POST', `/workspaces/${e.ws}/rule-readings`, { sourceId: e.sourceId })).json<{ reading: Reading }>()
        .reading;
      // an unreviewed reading (open sentences) is not used
      assert.equal((await compile()).configuration?.ruleReading, undefined);
      await e.server.request('POST', `/workspaces/${e.ws}/rule-readings/${r.readingId}/decisions`, {
        decisions: r.open.map((o) => ({ sentence: o.sentence, action: 'reject' })),
      });
      const after = await compile();
      assert.equal(after.configuration?.ruleReading?.readingId, r.readingId, 'the compilation names the reading it used');
      assert.notEqual(after.policy, undefined, 'a decision tree was built from the reviewed reading');
      assert.deepEqual(after.policyReview?.heldApprovals ?? [], []);
      assert.deepEqual(after.policyReview?.unrecognized ?? [], []);
    } finally {
      await e.server.stop();
    }
  });
});
