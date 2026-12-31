/**
 * X13 (SPECIFICATION §2.1 step 6, §2.3): a package's LoRA adapter is given to a host that loads weights into the base model it was
 * trained on, reaching L4, and is skipped — with the reason in the signed load receipt — everywhere else: a host that does not load
 * weights, one that runs another base model, one that does not say which, and a package whose adapters do not check out.
 */
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { describe, it } from 'node:test';
import { encodeLoraContainer, ManifestBuilder, type PackageBundle } from '@xo/package-sdk';
import { createCapabilityLayer } from '../src/index.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

function safetensors(): Uint8Array {
  const header = {
    'model.layers.0.self_attn.q_proj.lora_A.weight': { dtype: 'F32', shape: [2, 4], data_offsets: [0, 32] },
    'model.layers.0.self_attn.q_proj.lora_B.weight': { dtype: 'F32', shape: [4, 2], data_offsets: [32, 64] },
  };
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + h.byteLength + 64);
  new DataView(out.buffer).setBigUint64(0, BigInt(h.byteLength), true);
  out.set(h, 8);
  return out;
}

function bundle(lora: Uint8Array, finetune = false): PackageBundle {
  const consumes = ['knowledge_graph', 'safety_rules', 'lora'] as const;
  const built0 = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'tuned', version: '1.0.0', creatorDid: 'did:xo:test' })
    .setCompatibility({
      modelFamilies: [
        { family: 'llama', minCapability: ['chat'], consumes: [...consumes] },
        { family: 'generic', minCapability: ['chat'], consumes: [...consumes] },
      ],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'd', description: 'd', scope: [], limitations: [] })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      required: false,
      data: enc({ nodes: [{ id: 'k', text: 'x' }] }),
    })
    .addComponent({ kind: 'lora', path: 'weights/lora/', required: false, data: lora });
  const withFinetune = finetune
    ? built0.addComponent({ kind: 'finetune', path: 'weights/finetune/', required: false, data: new Uint8Array(4) })
    : built0;
  const built = withFinetune
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', required: true, data: enc({ rules: [] }) })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', required: true, data: enc({ items: [] }) })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}

const adapters = encodeLoraContainer([
  { id: 'llama-3b', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'safetensors', bytes: safetensors(), rank: 2, alpha: 4 },
]);

describe('X13: weight adapters', () => {
  it('a host that loads weights into the base model the adapter was trained on is given it, at L4, bound into the receipt', () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const layer = createCapabilityLayer(bundle(adapters), {
      host: { family: 'llama', capabilities: ['chat', 'long_context', 'fine_tuning'], model: 'llama3.2:3b' },
      signing: { privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() },
    });
    const w = layer.weightsPatch();
    assert.ok(w !== null);
    assert.deepEqual(
      [w.kind, w.adapterId, w.baseModel, w.architecture, w.format, w.rank, w.alpha],
      ['lora', 'llama-3b', 'llama3.2:3b', 'llama', 'safetensors', 2, 4],
    );
    const receipt = layer.emitLoadReceipt();
    assert.equal(receipt.level, 'L4');
    assert.ok(receipt.consumed.includes('lora'));
    assert.deepEqual(receipt.weights, { adapterId: 'llama-3b', baseModel: 'llama3.2:3b', sha256: w.sha256 });
    assert.ok(receipt.signature !== null);
    // `latest` is the default tag: a host naming the model without it is the same model
    const untagged = createCapabilityLayer(
      bundle(encodeLoraContainer([{ id: 'q', baseModel: 'qwen2.5', architecture: 'qwen2', format: 'safetensors', bytes: safetensors() }])),
      {
        host: { family: 'qwen', capabilities: ['chat', 'fine_tuning'], model: 'qwen2.5:latest' },
      },
    );
    assert.equal(untagged.weightsPatch()?.adapterId, 'q');
  });

  it('is skipped, and the receipt says why, on every other host', () => {
    const why = (host: Parameters<typeof createCapabilityLayer>[1]['host'], b = bundle(adapters)) => {
      const layer = createCapabilityLayer(b, { host });
      assert.equal(layer.weightsPatch(), null);
      const r = layer.emitLoadReceipt();
      assert.equal(r.weights, null);
      assert.ok(!r.consumed.includes('lora'));
      assert.notEqual(r.level, 'L4');
      return r.skipped.find((s) => s.kind === 'lora')?.reason ?? '';
    };
    // a hosted model: it does not load weights
    assert.match(
      why({ family: 'claude', capabilities: ['chat', 'long_context'], model: 'claude-x' }),
      /host lacks fine_tuning, which this component needs \(weight adapters are applied only by a host that loads them/,
    );
    // a local model of another base
    assert.match(
      why({ family: 'llama', capabilities: ['chat', 'fine_tuning'], model: 'llama3.1:8b' }),
      /its weight adapters are for llama3.2:3b; this host runs llama3.1:8b/,
    );
    // a host that does not say which base model it runs
    assert.match(why({ family: 'llama', capabilities: ['chat', 'fine_tuning'] }), /does not say which base model it runs/);
    // an adapter container that does not check out (a pickled file in place of the adapter's bytes)
    const pickled = new Uint8Array([
      ...adapters.subarray(0, adapters.length - safetensors().length),
      0x80,
      0x04,
      ...new Uint8Array(safetensors().length - 2),
    ]);
    assert.match(
      why({ family: 'llama', capabilities: ['chat', 'fine_tuning'], model: 'llama3.2:3b' }, bundle(pickled)),
      /do not check out/,
    );
  });

  it('fine-tuned weight deltas are carried but never applied', () => {
    const layer = createCapabilityLayer(bundle(adapters, true), {
      host: { family: 'llama', capabilities: ['chat', 'fine_tuning'], model: 'llama3.2:3b' },
    });
    assert.match(layer.emitLoadReceipt().skipped.find((s) => s.kind === 'finetune')?.reason ?? '', /only LoRA adapters are/);
  });
});
