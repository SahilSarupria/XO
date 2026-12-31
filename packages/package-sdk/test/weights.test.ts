/**
 * X13: the `lora` component's container and the checks on every adapter file — safetensors and GGUF accepted, a pickled or zipped
 * PyTorch file refused (it can run code when loaded), and a file whose structure, tensors or values are wrong refused with why.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adapterFor,
  decodeLoraContainer,
  encodeLoraContainer,
  inspectAdapter,
  inspectGguf,
  inspectSafetensors,
  normalizeModelName,
  sniffAdapterFormat,
} from '../src/index.js';

/** A safetensors file of the given tensors (F32), with their values. */
export function safetensors(
  tensors: Record<string, { shape: number[]; values?: number[] }>,
  extra?: (h: Record<string, unknown>) => void,
): Uint8Array {
  const header: Record<string, unknown> = { __metadata__: { format: 'pt' } };
  let offset = 0;
  const parts: Float32Array[] = [];
  for (const [name, t] of Object.entries(tensors)) {
    const count = t.shape.reduce((p, d) => p * d, 1);
    const values = new Float32Array(count);
    for (let i = 0; i < count; i++) values[i] = t.values?.[i] ?? (i % 7) / 100;
    header[name] = { dtype: 'F32', shape: t.shape, data_offsets: [offset, offset + count * 4] };
    offset += count * 4;
    parts.push(values);
  }
  extra?.(header);
  const h = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(8 + h.byteLength + offset);
  new DataView(out.buffer).setBigUint64(0, BigInt(h.byteLength), true);
  out.set(h, 8);
  let at = 8 + h.byteLength;
  for (const p of parts) {
    out.set(new Uint8Array(p.buffer), at);
    at += p.byteLength;
  }
  return out;
}

export const loraPair = (rank = 4, width = 8) => ({
  'base_model.model.layers.0.self_attn.q_proj.lora_A.weight': { shape: [rank, width] },
  'base_model.model.layers.0.self_attn.q_proj.lora_B.weight': { shape: [width, rank] },
});

/** A GGUF adapter header (version 3) with these string entries and LoRA tensors. */
export function gguf(
  strings: Record<string, string>,
  tensorNames = ['blk.0.attn_q.weight.lora_a', 'blk.0.attn_q.weight.lora_b'],
): Uint8Array {
  const chunks: number[] = [];
  const u32 = (x: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, x, true);
    chunks.push(...b);
  };
  const u64 = (x: number) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(x), true);
    chunks.push(...b);
  };
  const str = (s: string) => {
    const e = new TextEncoder().encode(s);
    u64(e.byteLength);
    chunks.push(...e);
  };
  chunks.push(0x47, 0x47, 0x55, 0x46);
  u32(3);
  u64(tensorNames.length);
  u64(Object.keys(strings).length + 1);
  for (const [k, v] of Object.entries(strings)) {
    str(k);
    u32(8);
    str(v);
  }
  str('adapter.lora.alpha');
  u32(6);
  chunks.push(0, 0, 0x80, 0x41); // 16.0f
  for (const n of tensorNames) {
    str(n);
    u32(2);
    u64(8);
    u64(4);
    u32(0);
    u64(0);
  }
  return new Uint8Array([...chunks, ...new Uint8Array(64)]);
}

test('X13: a safetensors LoRA adapter is accepted; its tensors are counted', () => {
  const file = safetensors(loraPair());
  assert.deepEqual(sniffAdapterFormat(file), { format: 'safetensors' });
  assert.deepEqual(inspectSafetensors(file), { ok: true, tensors: 2, parameters: 64 });
});

test('X13: a pickled or zipped PyTorch file is refused because it can run code when loaded', () => {
  const pickle = new Uint8Array([0x80, 0x04, 0x95, 0x10, 0, 0, 0, 0, 0, 0, 0]);
  assert.match(JSON.stringify(inspectAdapter(pickle, 'safetensors')), /pickled PyTorch file, which can run code/);
  const zip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0, 0, 0]);
  assert.match(JSON.stringify(inspectAdapter(zip, 'safetensors')), /zipped PyTorch file/);
  assert.match(
    JSON.stringify(inspectAdapter(new TextEncoder().encode('hello world, not weights'), 'gguf')),
    /neither a safetensors nor a GGUF/,
  );
});

test('X13: a safetensors file whose structure, tensors or values are wrong is refused, saying which', () => {
  const ranges = (f: (h: Record<string, unknown>) => void) => JSON.stringify(inspectSafetensors(safetensors(loraPair(), f)));
  assert.match(
    ranges((h) => {
      (h['base_model.model.layers.0.self_attn.q_proj.lora_B.weight'] as { data_offsets: number[] }).data_offsets = [0, 128];
    }),
    /overlap/,
  );
  assert.match(
    ranges((h) => {
      (h['base_model.model.layers.0.self_attn.q_proj.lora_A.weight'] as { dtype: string }).dtype = 'F99';
    }),
    /unknown type F99/,
  );
  assert.match(
    ranges((h) => {
      (h['base_model.model.layers.0.self_attn.q_proj.lora_A.weight'] as { shape: number[] }).shape = [5, 8];
    }),
    /does not fit its type and shape/,
  );
  assert.match(JSON.stringify(inspectSafetensors(safetensors({ 'model.embed_tokens.weight': { shape: [2, 2] } }))), /not a LoRA tensor/);
  assert.match(
    JSON.stringify(inspectSafetensors(safetensors({ 'q_proj.lora_A.weight': { shape: [2, 2] } }))),
    /both halves of a LoRA pair/,
  );
  assert.match(
    JSON.stringify(
      inspectSafetensors(
        safetensors({ 'q.lora_A.weight': { shape: [2, 2], values: [0.1, Number.NaN, 0, 0] }, 'q.lora_B.weight': { shape: [2, 2] } }),
      ),
    ),
    /tensor q.lora_A.weight: value 1 is not a finite number/,
  );
  const short = safetensors(loraPair()).subarray(0, 200);
  assert.equal(inspectSafetensors(short).ok, false);
});

test('X13: a GGUF file must say it is a LoRA adapter, for the stated architecture', () => {
  const ok = gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'llama' });
  assert.deepEqual(inspectGguf(ok, 'llama'), { ok: true, tensors: 2, parameters: 64, architecture: 'llama' });
  assert.match(JSON.stringify(inspectGguf(ok, 'qwen2')), /for the llama architecture, not qwen2/);
  const model = gguf({ 'general.type': 'model', 'general.architecture': 'llama' });
  assert.match(JSON.stringify(inspectGguf(model)), /does not say it is an adapter/);
  assert.match(JSON.stringify(inspectGguf(ok.subarray(0, 40))), /ends inside its header/);
});

test('X13: the container holds adapters per base model, each checked, and finds the one a host runs', () => {
  const a = safetensors(loraPair());
  const b = gguf({ 'general.type': 'adapter', 'adapter.type': 'lora', 'general.architecture': 'qwen2' });
  const box = encodeLoraContainer([
    { id: 'llama-3b', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'safetensors', bytes: a, rank: 4, alpha: 8 },
    { id: 'qwen-7b', baseModel: 'qwen2.5', architecture: 'qwen2', format: 'gguf', bytes: b },
  ]);
  const read = decodeLoraContainer(box);
  assert.ok(read.ok, JSON.stringify(read));
  assert.deepEqual(
    read.adapters.map((x) => [x.id, x.baseModel, x.format, x.tensors, x.rank ?? null]),
    [
      ['llama-3b', 'llama3.2:3b', 'safetensors', 2, 4],
      ['qwen-7b', 'qwen2.5', 'gguf', 2, null],
    ],
  );
  assert.equal(normalizeModelName('Qwen2.5'), 'qwen2.5:latest');
  assert.equal(normalizeModelName('library/llama3.2:3b'), 'library/llama3.2:3b');
  const hit = adapterFor(read.adapters, 'qwen2.5:latest');
  assert.ok('adapter' in hit && hit.adapter.id === 'qwen-7b');
  const miss = adapterFor(read.adapters, 'mistral:7b');
  assert.ok('why' in miss);
  assert.match(miss.why, /are for llama3.2:3b, qwen2.5; this host runs mistral:7b/);

  // a byte changed in an adapter, a wrong format, an extra byte: each refused
  const flipped = box.slice();
  flipped[flipped.length - 70] ^= 0xff;
  assert.match(JSON.stringify(decodeLoraContainer(flipped)), /do not match its SHA-256/);
  const extra = new Uint8Array([...box, 0]);
  assert.match(JSON.stringify(decodeLoraContainer(extra)), /bytes no adapter accounts for/);
  assert.throws(
    () => encodeLoraContainer([{ id: 'x', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'gguf', bytes: a }]),
    /said to be gguf but is safetensors/,
  );
  assert.throws(
    () => encodeLoraContainer([{ id: 'Bad Id', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'safetensors', bytes: a }]),
    /an id of lower case/,
  );
  assert.match(JSON.stringify(decodeLoraContainer(new Uint8Array(20))), /not an XO adapter container/);
});

test('X13: a package whose weight adapter does not check out is refused before it is packed, published or installed', async () => {
  const { devValidator, sampleCompatibility, sampleMetadata } = await import('./fixtures.js');
  const { ManifestBuilder } = await import('../src/index.js');
  const enc = (s: string) => new TextEncoder().encode(s);
  const build = (lora: Uint8Array) => {
    const r = ManifestBuilder.create()
      .setIdentity({ formatVersion: '1.0', name: 'tuned', version: '1.0.0', creatorDid: 'did:xo:a' })
      .setCompatibility(sampleCompatibility)
      .setMetadata(sampleMetadata)
      .addComponent({ kind: 'lora', path: 'weights/lora/', data: lora, required: false })
      .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc('{"rules":[]}'), required: true })
      .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc('{"categories":[]}'), required: true })
      .build();
    if (!r.ok) throw r.error;
    return r.value;
  };
  const good = encodeLoraContainer([
    { id: 'a', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'safetensors', bytes: safetensors(loraPair()) },
  ]);
  assert.deepEqual(devValidator().validateWeights(build(good)), []);
  // the adapter's bytes swapped for a pickle (and its digest updated to match, as a forger would)
  const pickle = new Uint8Array([0x80, 0x04, 0x95, 1, 2, 3, 4, 5, 6, 7]);
  const forged = encodeLoraContainer([
    { id: 'a', baseModel: 'llama3.2:3b', architecture: 'llama', format: 'safetensors', bytes: safetensors(loraPair()) },
  ]);
  const head = forged.subarray(0, forged.length - safetensors(loraPair()).length);
  const headerLen = new DataView(head.buffer, head.byteOffset).getUint32(8, true);
  const header = JSON.parse(new TextDecoder().decode(head.subarray(12, 12 + headerLen))) as { adapters: Record<string, unknown>[] };
  header.adapters[0]!['length'] = pickle.length;
  header.adapters[0]!['sha256'] = (await import('node:crypto')).createHash('sha256').update(pickle).digest('hex');
  const h = new TextEncoder().encode(JSON.stringify(header));
  const box = new Uint8Array(12 + h.length + pickle.length);
  box.set(head.subarray(0, 8), 0);
  new DataView(box.buffer).setUint32(8, h.length, true);
  box.set(h, 12);
  box.set(pickle, 12 + h.length);
  const report = devValidator().validateAll(build(box));
  assert.equal(report.valid, false);
  assert.match(
    JSON.stringify(report.issues.filter((i) => i.code === 'WEIGHTS_INVALID')),
    /Weight adapter: a: it is a pickled PyTorch file, which can run code when it is loaded/,
  );
});
