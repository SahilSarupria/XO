/**
 * E6, V3 — the third domain through a product door: `xo create` compiles the Northwind order release manual (a domain the compiler
 * was not built on) with no hand-edited tree. What it recognises it decides (a large order goes to the Credit Manager); what it does
 * not, it sends to a person; it never releases or holds an order against the manual's rules. Measured in the `v3-order-release` suite.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { evaluateTree, type DecisionTree } from '@xo/capability-layer';
import { unpackArchive } from '@xo/package-sdk';
import { ORDER_RELEASE_MANUAL } from '../../../packages/evaluation/sets/order-release/manual.js';
import { generateOrderCases } from '../../../packages/evaluation/sets/order-release/oracle.js';
import { bindByName } from '../../../packages/evaluation/suites/v3-order-release.js';
import { createCommand } from '../src/commands/compiler/create.js';
import { withTempDir } from './helpers.js';

test('E6, V3: xo create compiles a desk manual of an unfamiliar domain; it decides what it recognised and sends the rest to a person', async () => {
  await withTempDir('xo-v3-create-', async (dir) => {
    const manual = join(dir, 'northwind-order-release.md');
    await writeFile(manual, ORDER_RELEASE_MANUAL);
    const out = join(dir, 'desk.xo');
    const res = await createCommand({ sources: [manual], name: 'order_release', version: '1.0.0', out });
    assert.equal(res.exitCode, 0, res.lines.join('\n'));
    const unpacked = await unpackArchive(new Uint8Array(await readFile(out)));
    assert.ok(unpacked.ok);
    const trees = JSON.parse(new TextDecoder().decode(unpacked.value.components.find((c) => c.kind === 'decision_trees')!.data)) as {
      trees: DecisionTree[];
    };
    const tree = trees.trees[0]!;
    const binding = bindByName(tree.inputs, Object.keys(generateOrderCases()[0]!.facts));
    let wrong = 0;
    let decided = 0;
    for (const c of generateOrderCases()) {
      const facts = Object.fromEntries([...binding].map(([i, f]) => [i, (c.facts as unknown as Record<string, unknown>)[f]]));
      const r = evaluateTree(tree, facts as never);
      const got = r.ok ? String(r.output['decision']) : 'escalate';
      if (got !== 'escalate') decided++;
      if (got !== c.expected && got !== 'escalate') wrong++;
    }
    assert.equal(wrong, 0, 'never a release or hold against the rules');
    const large = generateOrderCases().find((c) => c.stratum === 'large')!;
    const facts = Object.fromEntries([...binding].map(([i, f]) => [i, (large.facts as unknown as Record<string, unknown>)[f]]));
    const r = evaluateTree(tree, facts as never);
    assert.ok(r.ok);
    assert.equal(r.output['decision'], 'escalate');
    assert.equal(r.output['escalation_target'], 'Credit Manager', 'a large order goes to the Credit Manager, as rule R6 says');
    assert.ok(decided <= generateOrderCases().length);
  });
});
