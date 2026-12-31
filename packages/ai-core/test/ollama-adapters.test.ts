/**
 * X13: an XO's LoRA adapter applied to a model an Ollama server runs — made once from the base model, reused after; refused, with
 * why, when the base model is not there or is of another architecture; and the guarded provider carries the loader only for a model
 * server on this server's own network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { adaptedModelName, guardProvider, OllamaAdapterLoader, OllamaProvider, WeightAdapterError } from '../src/index.js';
import { STRICT_LOCAL } from '../src/egress/residency.js';

function fakeOllama(models: Record<string, string>) {
  const blobs = new Map<string, Uint8Array>();
  const calls: string[] = [];
  const created: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url.pathname}`);
    if (url.pathname === '/api/show') {
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      const arch = models[model];
      return arch === undefined
        ? new Response(JSON.stringify({ error: `model '${model}' not found` }), { status: 404 })
        : new Response(JSON.stringify({ details: { family: arch }, model_info: { 'general.architecture': arch } }), { status: 200 });
    }
    const blob = /^\/api\/blobs\/(sha256:[0-9a-f]{64})$/.exec(url.pathname);
    if (blob !== null) {
      if (method === 'HEAD') return new Response(null, { status: blobs.has(blob[1]!) ? 200 : 404 });
      const bytes = new Uint8Array(init?.body as Uint8Array);
      const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      if (digest !== blob[1]) return new Response(JSON.stringify({ error: 'digest mismatch' }), { status: 400 });
      blobs.set(digest, bytes);
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/api/create') {
      const body = JSON.parse(String(init?.body)) as { model: string; from: string; adapters: Record<string, string> };
      for (const d of Object.values(body.adapters))
        if (!blobs.has(d)) return new Response(JSON.stringify({ error: `blob ${d} missing` }), { status: 400 });
      created.push(body);
      models[body.model] = models[body.from]!;
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls, created, blobs };
}

const bytes = new TextEncoder().encode('pretend these are adapter weights');
const sha = createHash('sha256').update(bytes).digest('hex');
const adapter = {
  baseModel: 'llama3.2:3b',
  architecture: 'llama',
  format: 'safetensors' as const,
  sha256: sha,
  bytes,
  rank: 8,
  alpha: 16,
  nameHint: 'Loan Eligibility',
};

test('X13: the adapted model is made once from the base model, with the adapter and its config, then reused', async () => {
  const o = fakeOllama({ 'llama3.2:3b': 'llama' });
  const loader = new OllamaAdapterLoader({ baseUrl: 'http://127.0.0.1:11434', fetchImpl: o.fetchImpl });
  const [first, again] = await Promise.all([loader.apply(adapter), loader.apply(adapter)]);
  assert.deepEqual(first, { model: `xo-loan-eligibility-${sha.slice(0, 12)}`, created: true });
  assert.deepEqual(again, first, 'two requests wait for one making');
  assert.equal(o.created.length, 1);
  const made = o.created[0] as { from: string; adapters: Record<string, string> };
  assert.equal(made.from, 'llama3.2:3b');
  assert.deepEqual(Object.keys(made.adapters).sort(), ['adapter_config.json', 'adapter_model.safetensors']);
  const config = JSON.parse(new TextDecoder().decode(o.blobs.get(made.adapters['adapter_config.json']!))) as Record<string, unknown>;
  assert.deepEqual([config['r'], config['lora_alpha']], [8, 16]);
  // a new loader (another process) finds the model already there and makes nothing
  const later = new OllamaAdapterLoader({ baseUrl: 'http://127.0.0.1:11434', fetchImpl: o.fetchImpl });
  assert.deepEqual(await later.apply(adapter), { model: first.model, created: false });
  assert.equal(o.created.length, 1);
  assert.equal(adaptedModelName('Ünïcode & spaces!!', 'abcdef0123456789'), 'xo-n-code-spaces-abcdef012345');
});

test('X13: an adapter is not applied to a base model that is missing or of another architecture, and says why', async () => {
  const missing = new OllamaAdapterLoader({ fetchImpl: fakeOllama({}).fetchImpl });
  await assert.rejects(missing.apply(adapter), (e: unknown) => {
    assert.ok(e instanceof WeightAdapterError);
    assert.equal(e.kind, 'refused');
    assert.match(e.message, /the base model llama3.2:3b is not on this Ollama server; pull it there/);
    return true;
  });
  const other = new OllamaAdapterLoader({ fetchImpl: fakeOllama({ 'llama3.2:3b': 'qwen2' }).fetchImpl });
  await assert.rejects(other.apply(adapter), /is a qwen2 model; the adapter was trained for llama/);
  const tampered = new OllamaAdapterLoader({ fetchImpl: fakeOllama({ 'llama3.2:3b': 'llama' }).fetchImpl });
  await assert.rejects(tampered.apply({ ...adapter, sha256: '0'.repeat(64) }), /do not match its SHA-256/);
  const down = new OllamaAdapterLoader({
    fetchImpl: (async () => {
      throw new TypeError('connect ECONNREFUSED');
    }) as typeof fetch,
  });
  await assert.rejects(down.apply(adapter), (e: unknown) => e instanceof WeightAdapterError && e.kind === 'unreachable');
});

test('X13: a GGUF adapter is pushed as itself; a guarded provider carries the loader only for a local model server', async () => {
  const o = fakeOllama({ 'qwen2.5:latest': 'qwen2' });
  const loader = new OllamaAdapterLoader({ fetchImpl: o.fetchImpl });
  const made = await loader.apply({ ...adapter, baseModel: 'qwen2.5:latest', architecture: 'qwen2', format: 'gguf' });
  assert.equal(made.created, true);
  assert.deepEqual(Object.keys((o.created[0] as { adapters: Record<string, string> }).adapters), ['adapter.gguf']);

  const policy = STRICT_LOCAL;
  const local = guardProvider(new OllamaProvider({ baseUrl: 'http://127.0.0.1:11434' }), policy, { endpoint: 'http://127.0.0.1:11434' });
  assert.ok(local.weightAdapters !== undefined);
  const remote = guardProvider(new OllamaProvider({ baseUrl: 'https://ollama.example.com' }), policy, {
    endpoint: 'https://ollama.example.com',
  });
  assert.equal(remote.weightAdapters, undefined, 'weights go only to a model server on this network');
});
