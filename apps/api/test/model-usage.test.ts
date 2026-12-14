// O6: model use metered in tokens and money, per workspace, purpose and run, from the operator's price table.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { money, recordModelUsage, sumUsage, workspaceModelUsage } from '../src/plans/model-usage.js';
import { withTempDir } from './test-helpers.js';

test('O6: tokens and money per model, purpose and run; a model with no price is counted, never guessed', async () => {
  await withTempDir('xo-o6-', async (dir) => {
    const prices = join(dir, 'prices.json');
    await writeFile(
      prices,
      JSON.stringify({ currency: 'USD', prices: { 'anthropic/claude-x': { inputPerMillion: 3, outputPerMillion: 15 } } }),
    );
    const env = { XO_MODEL_PRICES_FILE: prices };
    const dataConfig = { dataRootDir: dir } as never;
    const ws = { workspaceId: 'ws_o6test' } as never;
    const at = new Date('2026-12-10T00:00:00Z');
    const call = (purpose: string, model: string, i: number, o: number, runId?: string) =>
      recordModelUsage(
        dataConfig,
        ws,
        { purpose, provider: 'anthropic', model, usage: { inputTokens: i, outputTokens: o }, ...(runId !== undefined ? { runId } : {}) },
        env,
        at,
      );
    await Promise.all([
      call('chat', 'claude-x', 1_000_000, 100_000),
      call('model-step', 'claude-x', 2_000, 1_000, 'run_a'),
      call('model-step', 'claude-x', 2_000, 1_000, 'run_a'),
      call('rule-reading', 'other-model', 500, 50),
    ]);
    const u = await workspaceModelUsage(dataConfig, 'ws_o6test', '2026-12');
    assert.equal(u.total.calls, 4, 'concurrent records are all kept');
    assert.equal(u.total.inputTokens, 1_004_500);
    // 1M in at $3 + 100k out at $15 = $4.50; each model step: 2k in ($0.006) + 1k out ($0.015) = $0.021
    assert.equal(money(u.byPurpose['chat']!.costMicros), 4.5);
    assert.equal(money(u.byRun['run_a']!.costMicros), 0.04, '$0.042, shown to the cent');
    assert.equal(u.byRun['run_a']!.calls, 2);
    assert.equal(u.byModel['anthropic/other-model']!.costMicros, undefined);
    assert.equal(u.byModel['anthropic/other-model']!.unpriced, 1);
    assert.equal(u.total.unpriced, 1);
    const org = sumUsage([u, u], '2026-12', 'USD');
    assert.equal(org.total.calls, 8);
  });
});
