/**
 * L7 — what an XO gives each model, and when it refuses one (portability.ts), and the portability report's decisions, which no model
 * makes (model-portability.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ManifestBuilder, unpackArchive, type PackageBundle } from '@xo/package-sdk';
import { familyOfProvider, fitOf, givenKey } from '../src/capabilities/portability.js';
import { portabilityReport, PORTABILITY_LIMIT } from '../src/library/model-portability.js';
import { renewalCheckPackage } from './xo-fixtures.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

function xo(opts: {
  readonly families: readonly ('claude' | 'gpt' | 'generic')[];
  readonly knowledgeRequired?: boolean;
  readonly lora?: boolean;
}): PackageBundle {
  let b = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'desk', version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: opts.families.map((family) => ({
        family: family as 'generic',
        minCapability: ['chat' as const],
        consumes: ['knowledge_graph' as const, 'prompt_strategies' as const, 'safety_rules' as const],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'desk', description: 'Desk', scope: ['desk'], limitations: ['a test'] })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({ nodes: [{ id: 'K1', label: 'Rule', text: 'The rule.' }], edges: [] }),
      required: opts.knowledgeRequired ?? true,
    })
    .addComponent({ kind: 'prompt_strategies', path: 'prompts/strategies.json', data: enc({ persona: 'A desk.' }), required: false })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ items: [] }), required: true });
  if (opts.lora === true)
    b = b.addComponent({ kind: 'lora', path: 'weights/adapter.bin', data: new Uint8Array([1, 2, 3]), required: true });
  const built = b.build();
  if (!built.ok) throw built.error;
  return built.value;
}

test('a provider’s models are of one family; any provider XO does not know is generic', () => {
  assert.deepEqual(['anthropic', 'openai', 'azure-openai', 'gemini', 'ollama', 'something-new'].map(familyOfProvider), [
    'claude',
    'gpt',
    'gpt',
    'gemini',
    'generic',
    'generic',
  ]);
});

test('a model the XO declares is given its knowledge; the same parts given to two families are the same expertise', () => {
  const b = xo({ families: ['claude', 'generic'] });
  const onClaude = fitOf(b, { provider: 'anthropic', model: 'c' });
  const onLocal = fitOf(b, { provider: 'ollama', model: 'l' });
  assert.ok(onClaude.layer !== undefined && onLocal.layer !== undefined);
  assert.deepEqual([onClaude.fit.servedAs, onLocal.fit.servedAs], ['claude', 'generic']);
  assert.deepEqual([...onClaude.fit.given].sort(), ['knowledge_graph', 'prompt_strategies', 'safety_rules']);
  assert.equal(givenKey(onClaude.fit), givenKey(onLocal.fit));
  assert.equal(onClaude.fit.level, 'L1');
  assert.ok(
    !onClaude.fit.skipped.some((s) => s.kind === 'benchmark_suite'),
    'its tests are never given to a model, and not listed as left out',
  );
  // a family it does not declare is served from its generic declaration, and says so
  const onGpt = fitOf(b, { provider: 'openai', model: 'g' });
  assert.equal(onGpt.fit.servedAs, 'generic');
  assert.match(onGpt.fit.degradedBecause ?? '', /declares no family "gpt"/);
  assert.equal(onGpt.fit.refused, undefined);
});

test('a model the XO is not made for is refused when its knowledge is required (fail closed), and the layer is not opened for it', () => {
  const b = xo({ families: ['claude'] });
  const onLocal = fitOf(b, { provider: 'ollama', model: 'l' });
  assert.equal(onLocal.layer, undefined);
  assert.equal(onLocal.fit.servedAs, null);
  assert.match(
    onLocal.fit.refused ?? '',
    /^desk 1\.0\.0 cannot be used with ollama\/l: it requires its knowledge, which it does not give generic models \(/,
  );
  assert.deepEqual(onLocal.fit.given, ['safety_rules'], 'only its safety rules, which XO applies itself');
  // the author may say the knowledge is not required: then the model is used, given only what it may be given
  const optional = fitOf(xo({ families: ['claude'], knowledgeRequired: false }), { provider: 'ollama', model: 'l' });
  assert.equal(optional.fit.refused, undefined);
  assert.ok(optional.layer !== undefined);
});

test('a required component no model can be given (weights) refuses every model', () => {
  const b = xo({ families: ['claude', 'generic'], lora: true });
  for (const provider of ['anthropic', 'ollama']) {
    const f = fitOf(b, { provider, model: 'm' });
    assert.match(f.fit.refused ?? '', /requires its weight adapter/);
    assert.equal(f.layer, undefined);
  }
});

test('the report checks an XO’s decisions on its own cases with no model, and compares nothing until two models are measured', async () => {
  const unpacked = await unpackArchive(new Uint8Array(await renewalCheckPackage('1.0.0')));
  if (!unpacked.ok) throw unpacked.error;
  const r = portabilityReport(unpacked.value, [{ provider: 'ollama', model: 'm', selected: 'primary', reachable: true }], []);
  assert.deepEqual(r.decisions, { count: 1, cases: 5, agreed: 5, differing: [] });
  assert.deepEqual([r.tests.compared, r.tests.within, r.tests.largestGap, r.tests.limit], [0, null, null, PORTABILITY_LIMIT]);
  assert.equal(r.models.length, 1);
  assert.equal(r.models[0]!.selected, 'primary');
});
