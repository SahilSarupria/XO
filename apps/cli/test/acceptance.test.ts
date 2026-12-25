/**
 * E11 — `xo acceptance measure`: rows 4 to 9 and 15 of docs/ACCEPTANCE_CRITERIA.md measured on the host that runs it. The bench
 * workflows are valid; a structured case never calls a model; repeats are served from the memo; the sustained-load child reports
 * its own memory and CPU; a model row is measured only with a model, and a cost row only from a real (not self-test) ab-eval report.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import { validateWorkflowComponent } from '@xo/workflow-ir';
import { CommandRegistry } from '../src/command-registry.js';
import { providerFor, registerCommands } from '../src/commands/acceptance/index.js';
import { BENCH_COMPONENT, measureAcceptance, quantile, renderMarkdown, row6, sustain } from '../src/commands/acceptance/measure.js';

test('the bench workflows are valid, and quantiles are taken the usual way', () => {
  assert.deepEqual(
    validateWorkflowComponent(JSON.parse(JSON.stringify(BENCH_COMPONENT))).issues.filter((i) => i.severity === 'error'),
    [],
  );
  assert.equal(quantile([5, 1, 4, 2, 3], 0.5), 3);
  assert.equal(
    quantile(
      Array.from({ length: 100 }, (_, i) => i + 1),
      0.95,
    ),
    95,
  );
});

test('row 6: from a real ab-eval report only; the cheapest XO arm against the plain arm, per correct answer', () => {
  assert.equal(row6(undefined).met, null);
  assert.match(row6(undefined).how, /xo ab-eval/);
  assert.match(row6({ meta: { selfTest: true }, arms: [] }).how, /self-test/);
  const report = {
    meta: { selfTest: false, provider: 'anthropic', model: 'm' },
    arms: [
      { arm: 'plain', passRate: 0.5, meanModelCalls: 1, estimatedCostUsd: 0.01 },
      { arm: 'xo_tools', passRate: 0.9, meanModelCalls: 1, estimatedCostUsd: 0.0018 },
    ],
  };
  const r = row6(report);
  assert.equal(r.values?.['share'], 0.1);
  assert.equal(r.met, true);
  const dear = row6({ ...report, arms: [report.arms[0], { ...report.arms[1], estimatedCostUsd: 0.009 }] });
  assert.equal(dear.met, false);
  assert.equal(row6({ ...report, arms: [{ ...report.arms[0], estimatedCostUsd: null }, report.arms[1]] }).met, null, 'unpriced');
});

test('row 9: a separate process sustains the rate and reports its own memory and CPU', async () => {
  const r = await sustain(1, 20, true);
  assert.equal(r.runs, 20);
  assert.ok(r.maxRssMb > 10 && r.maxRssMb < 1024, String(r.maxRssMb));
  assert.ok(r.cores >= 0 && r.cores < 2, String(r.cores));
  assert.ok(r.achievedRate > 10, String(r.achievedRate));
});

test('measure: every row with how it was measured; a model row with a model; the command writes and gates', async () => {
  let asked = 0;
  const provider: ModelProvider = {
    id: 'scripted',
    describeCapabilities: () => ({
      providerId: 'scripted',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 1000,
    }),
    complete: async (req) => {
      asked++;
      const text = JSON.stringify(req);
      const amount = /a claim of (\d+\.\d+)/.exec(text)?.[1] ?? '0';
      const party = /from (Party [A-Z])/.exec(text)?.[1] ?? '';
      return {
        text: JSON.stringify({
          facts: {
            amount: { stated: true, value: Number(amount), quote: `a claim of ${amount}` },
            party: { stated: true, value: party, quote: `from ${party}` },
          },
        }),
        usage: { inputTokens: 1, outputTokens: 1 },
        modelUsed: 'm',
        finishReason: 'stop',
      };
    },
  };
  const r = await measureAcceptance({
    runs: 40,
    sustainSeconds: 1,
    rate: 20,
    modelCases: 3,
    model: { provider, model: 'm', local: false },
  });
  assert.deepEqual(
    r.rows.map((x) => x.row),
    [4, 5, 6, 7, 8, 9, 15],
  );
  const row = (n: number) => r.rows.find((x) => x.row === n)!;
  assert.equal(row(4).values?.['completed'], 40);
  assert.equal(row(7).values?.['modelCalls'], 0, 'structured input: no model call');
  assert.equal(row(7).met, true);
  assert.equal(row(8).values?.['share'], 1, 'every repeat from the memo');
  assert.equal(row(5).values?.['read'], 3, JSON.stringify(row(5)));
  assert.equal(asked, 3);
  assert.equal(row(6).met, null);
  assert.equal(row(15).met, null);
  assert.ok(r.determinism.some((d) => d.workflow === 'bench_decide' && d.ratio === 1));
  for (const x of r.rows) assert.ok(x.how.length > 20, `row ${x.row} says how`);
  const md = renderMarkdown(r);
  assert.match(md, /Host: .* cores/);
  assert.match(md, /## Ratification/);

  assert.match(String(providerFor('anthropic', {})), /ANTHROPIC_API_KEY/);
  assert.match(String(providerFor('nope', {})), /--provider is/);
  const registry = new CommandRegistry();
  registerCommands(registry);
  const real = process.stdout.write.bind(process.stdout);
  const realErr = process.stderr.write.bind(process.stderr);
  const chunks: string[] = [];
  process.stdout.write = ((c: string | Uint8Array) => (chunks.push(String(c)), true)) as typeof process.stdout.write;
  process.stderr.write = (() => true) as typeof process.stderr.write;
  try {
    assert.equal(await registry.get('acceptance')!.run({ positionals: ['measure'], flags: { runs: '3' } } as never), 1, 'a bad --runs');
    assert.equal(
      await registry.get('acceptance')!.run({ positionals: ['measure'], flags: { provider: 'anthropic' } } as never),
      1,
      '--model missing',
    );
    const code = await registry
      .get('acceptance')!
      .run({ positionals: ['measure'], flags: { runs: '20', seconds: '1', rate: '10' } } as never);
    assert.equal(code, 0, chunks.join(''));
  } finally {
    process.stdout.write = real;
    process.stderr.write = realErr;
  }
  assert.match(chunks.join(''), /\| 4 \| Latency, deterministic path/);
});
