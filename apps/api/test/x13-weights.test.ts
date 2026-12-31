/**
 * X13 — weight and LoRA components, with a loader for local models (SPECIFICATION §1, §2.1 step 6, §2.3, §8).
 *
 * An expert adds a LoRA adapter trained on `llama3.2:3b` to an XO they write in Studio. A pickled PyTorch file is refused (it can
 * run code when loaded), and so is a file that is not an adapter. The published package carries the adapter (its package id is new,
 * its signatures gone), and installs.
 *
 * On a workspace whose model is `llama3.2:3b` on a local Ollama server, the XO's test suite runs with the adapter loaded: the
 * server makes the adapted model once from the base model and the adapter (blob pushed by digest, then `/api/create`), the "with
 * the XO" answers come from it and the "alone" answers from the bare model, and the run records the adapter (L4). Elsewhere the
 * adapter is skipped and reported: a local model of another base, a hosted model (it does not load weights), a server without the
 * base model pulled, and a server whose operator turned adapters off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OllamaAdapterLoader, type ModelProvider, type ProviderRequest, type ProviderResponse } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

function safetensors(): Buffer {
  const header = {
    'base_model.model.layers.0.self_attn.q_proj.lora_A.weight': { dtype: 'F32', shape: [2, 4], data_offsets: [0, 32] },
    'base_model.model.layers.0.self_attn.q_proj.lora_B.weight': { dtype: 'F32', shape: [4, 2], data_offsets: [32, 64] },
  };
  const h = Buffer.from(JSON.stringify(header));
  const out = Buffer.alloc(8 + h.length + 64);
  out.writeBigUInt64LE(BigInt(h.length), 0);
  h.copy(out, 8);
  return out;
}

/** An Ollama server's model-management API, in memory: which base models are pulled, blobs, models made from adapters. */
function fakeOllama(pulled: Record<string, string>) {
  const blobs = new Map<string, Buffer>();
  const made: { model: string; from: string; adapters: Record<string, string> }[] = [];
  const models: Record<string, string> = { ...pulled };
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === '/api/show') {
      const { model } = JSON.parse(String(init?.body)) as { model: string };
      return models[model] === undefined
        ? new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
        : new Response(JSON.stringify({ model_info: { 'general.architecture': models[model] } }), { status: 200 });
    }
    const blob = /^\/api\/blobs\/(sha256:[0-9a-f]{64})$/.exec(url.pathname);
    if (blob !== null) {
      if ((init?.method ?? 'GET') === 'HEAD') return new Response(null, { status: blobs.has(blob[1]!) ? 200 : 404 });
      blobs.set(blob[1]!, Buffer.from(init?.body as Uint8Array));
      return new Response(null, { status: 201 });
    }
    if (url.pathname === '/api/create') {
      const b = JSON.parse(String(init?.body)) as { model: string; from: string; adapters: Record<string, string> };
      made.push(b);
      models[b.model] = models[b.from]!;
      return new Response(JSON.stringify({ status: 'success' }), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, made, blobs, models };
}

/** A local model: the adapted model answers as the XO's adapter taught it; the bare one does not. */
class LocalModel implements ModelProvider {
  readonly id = 'ollama' as const;
  readonly asked: { model: string; withXo: boolean }[] = [];
  weightAdapters?: OllamaAdapterLoader;
  constructor(loader: OllamaAdapterLoader | undefined) {
    if (loader !== undefined) this.weightAdapters = loader;
  }
  describeCapabilities() {
    return {
      providerId: 'ollama',
      models: [],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const system = String(request.messages.find((m) => m.role === 'system')?.content ?? '');
    const user = String(request.messages.find((m) => m.role === 'user')?.content ?? '');
    if (system.includes('You answer one task from a test suite'))
      this.asked.push({ model: request.model, withXo: user.includes('Record "expertise"') });
    return {
      text: '{"answer":"not sure"}',
      usage: { inputTokens: 3, outputTokens: 2 },
      modelUsed: request.model,
      finishReason: 'stop',
    } as ProviderResponse;
  }
}

class HostedModel extends LocalModel {
  override readonly id = 'anthropic' as never;
  constructor() {
    super(undefined);
  }
}

type Detail = {
  draft: {
    revision: number;
    adapters?: { id: string; baseModel: string; format: string; sha256: string; bytes: number; tensors: number; rank?: number }[];
    signatures: unknown[];
  };
  check: { ready: boolean; packageId?: string };
};
type Run = {
  runId: string;
  status: string;
  model: {
    provider: string;
    model: string;
    level?: string;
    given?: string[];
    adapter?: { id: string; baseModel: string; sha256: string; as?: string; notApplied?: string };
  };
};

test('X13: a LoRA adapter loads on the local model it was trained on, and is skipped and reported everywhere else', async () => {
  await withTempDir('xo-x13-', async (dir) => {
    const ollama = fakeOllama({ 'llama3.2:3b': 'llama', 'llama3.1:8b': 'llama' });
    const local = new LocalModel(new OllamaAdapterLoader({ fetchImpl: ollama.fetchImpl }));
    const hosted = new HostedModel();
    const server = await TestServer.start({
      workspaceDataDir: dir,
      chatProviderFactory: (id) => (id === 'ollama' ? local : id === 'anthropic' ? hosted : undefined),
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const made = await server.request('POST', `${base}/xo-drafts`, { from: { starter: 'insurance-broking/motor_renewal_desk' } });
      assert.equal(made.status, 201, made.bodyText);
      let d = made.json<Detail & { draft: { draftId: string } }>();
      const id = d.draft.draftId;
      const before = d.check.packageId;
      const adapterUrl = (q: Record<string, string | number>) =>
        `${base}/xo-drafts/${id}/adapters/llama-3b?${new URLSearchParams(Object.entries(q).map(([k, v]): [string, string] => [k, String(v)]))}`;

      // what is not an adapter is refused, saying why
      const pickled = await server.request(
        'PUT',
        adapterUrl({ expectedRevision: d.draft.revision, baseModel: 'llama3.2:3b', architecture: 'llama' }),
        Buffer.from([0x80, 0x04, 0x95, 0, 0, 0, 0, 0, 0, 0, 0]),
      );
      assert.equal(pickled.status, 400, pickled.bodyText);
      assert.match(pickled.bodyText, /pickled PyTorch file, which can run code when it is loaded/);
      const notLora = Buffer.from(
        safetensors()
          .toString('latin1')
          .replace(/lora_A/g, 'wq_AAA')
          .replace(/lora_B/g, 'wk_BBB'),
        'latin1',
      );
      const refused = await server.request(
        'PUT',
        adapterUrl({ expectedRevision: d.draft.revision, baseModel: 'llama3.2:3b', architecture: 'llama' }),
        notLora,
      );
      assert.equal(refused.status, 400, refused.bodyText);
      assert.match(refused.bodyText, /not a LoRA tensor/);
      assert.equal(
        (
          await server.request(
            'PUT',
            adapterUrl({ expectedRevision: d.draft.revision - 1, baseModel: 'llama3.2:3b', architecture: 'llama' }),
            safetensors(),
          )
        ).status,
        412,
        'guarded by the revision',
      );

      // a real one is kept: the package id changes
      const added = await server.request(
        'PUT',
        adapterUrl({
          expectedRevision: d.draft.revision,
          baseModel: 'llama3.2:3b',
          architecture: 'llama',
          rank: 2,
          alpha: 4,
          description: 'motor renewals',
        }),
        safetensors(),
      );
      assert.equal(added.status, 200, added.bodyText);
      d = added.json<Detail & { draft: { draftId: string } }>();
      assert.deepEqual(
        d.draft.adapters?.map((a) => [a.id, a.baseModel, a.format, a.bytes, a.tensors, a.rank]),
        [['llama-3b', 'llama3.2:3b', 'safetensors', safetensors().length, 2, 2]],
      );
      assert.equal(d.draft.adapters?.[0]?.sha256, createHash('sha256').update(safetensors()).digest('hex'));
      assert.equal(d.check.ready, true);
      assert.notEqual(d.check.packageId, before, 'the adapter is part of its content');

      // published and installed: the package carries it as its lora component
      const pub = await server.request('POST', `${base}/xo-drafts/${id}/publish`, {});
      assert.equal(pub.status, 201, pub.bodyText);
      const packageId = pub.json<{ package: { id: string; manifest: { components: Record<string, unknown> } } }>().package.id;
      assert.equal(packageId, d.check.packageId);
      const shown = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(packageId)}`)).bodyText;
      assert.match(shown, /weights\/lora/);
      assert.equal((await server.request('POST', `${base}/library/installs`, { packageId })).status, 201);

      // the suite on the local model it was trained on: the adapter is loaded, the "with the XO" answers come from it
      const runs = `${base}/library/packages/${encodeURIComponent(packageId)}/suite-runs`;
      const useModel = async (provider: string, model: string) => {
        const s = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>();
        const r = await server.request('PUT', `${base}/settings`, {
          expectedRevision: s.revision,
          model: { primary: { provider, model }, fallback: null },
        });
        assert.equal(r.status, 200, r.bodyText);
      };
      const runOn = async () => {
        const started = await server.request('POST', runs, {});
        assert.equal(started.status, 202, started.bodyText);
        const runId = started.json<{ run: { runId: string } }>().run.runId;
        for (let i = 0; i < 400; i++) {
          const r = (await server.request('GET', `${runs}/${runId}`)).json<{ run: Run }>().run;
          if (r.status !== 'running') return r;
          await new Promise((res) => setTimeout(res, 25));
        }
        throw new Error('the run did not finish');
      };
      await useModel('ollama', 'llama3.2:3b');
      const tuned = await runOn();
      const as = `xo-motor-renewal-desk-own-${d.draft.adapters![0]!.sha256.slice(0, 12)}`;
      assert.deepEqual(tuned.model.adapter, { id: 'llama-3b', baseModel: 'llama3.2:3b', sha256: d.draft.adapters![0]!.sha256, as });
      assert.equal(tuned.model.level, 'L4');
      assert.ok(tuned.model.given?.includes('lora'));
      assert.equal(ollama.made.length, 1, 'the adapted model is made once');
      assert.equal(ollama.made[0]!.from, 'llama3.2:3b');
      assert.deepEqual(Object.keys(ollama.made[0]!.adapters).sort(), ['adapter_config.json', 'adapter_model.safetensors']);
      const asked = local.asked.splice(0);
      assert.ok(
        asked.filter((a) => a.withXo).every((a) => a.model === as),
        JSON.stringify(asked),
      );
      assert.ok(
        asked.filter((a) => !a.withXo).every((a) => a.model === 'llama3.2:3b'),
        JSON.stringify(asked),
      );
      assert.ok(asked.some((a) => a.withXo) && asked.some((a) => !a.withXo));
      // a second run reuses the adapted model
      await runOn();
      assert.equal(ollama.made.length, 1);
      local.asked.splice(0);

      // a local model of another base: skipped, and the reason is in what the XO gives that model
      await useModel('ollama', 'llama3.1:8b');
      const other = await runOn();
      assert.equal(other.model.adapter, undefined);
      assert.ok(!(other.model.given ?? []).includes('lora'));
      assert.ok(local.asked.every((a) => a.model === 'llama3.1:8b'));
      const portability = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(packageId)}/portability`)).bodyText;
      assert.match(portability, /its weight adapters are for llama3.2:3b; this host runs llama3.1:8b/);

      // a hosted model does not load weights
      await useModel('anthropic', 'claude-x');
      const onHosted = (await server.request('GET', `${base}/library/packages/${encodeURIComponent(packageId)}/portability`)).bodyText;
      assert.match(
        onHosted,
        /host lacks fine_tuning, which this component needs \(weight adapters are applied only by a host that loads them/,
      );

      // a server without the base model: the optional adapter is not applied, the run says why, and measures the XO without it
      delete ollama.models['llama3.2:3b'];
      for (const k of Object.keys(ollama.models)) if (k.startsWith('xo-')) delete ollama.models[k];
      const fresh = new LocalModel(new OllamaAdapterLoader({ fetchImpl: ollama.fetchImpl }));
      local.weightAdapters = fresh.weightAdapters!;
      await useModel('ollama', 'llama3.2:3b');
      const missing = await runOn();
      assert.equal(missing.model.adapter?.as, undefined);
      assert.match(missing.model.adapter?.notApplied ?? '', /the base model llama3.2:3b is not on this Ollama server; pull it there/);
      assert.ok(!(missing.model.given ?? []).includes('lora'));
      assert.notEqual(missing.model.level, 'L4');

      // removing it from the draft: the content (and package id) is what it was without it
      const cur = (await server.request('GET', `${base}/xo-drafts/${id}`)).json<Detail>();
      const removed = await server.request('DELETE', `${base}/xo-drafts/${id}/adapters/llama-3b?expectedRevision=${cur.draft.revision}`);
      assert.equal(removed.status, 200, removed.bodyText);
      assert.equal(removed.json<Detail>().check.packageId, before);
      assert.equal(
        (await server.request('DELETE', `${base}/xo-drafts/${id}/adapters/llama-3b?expectedRevision=${cur.draft.revision + 1}`)).status,
        404,
      );
      const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
      for (const e of ['xo_draft.adapter_added', 'xo_draft.adapter_removed']) assert.ok(audit.includes(e), e);
    } finally {
      await server.stop();
    }
  });
});

test('X13: a local model server’s models are told apart by name, and load weights unless the operator turns adapters off', async () => {
  {
    const { hostOf } = await import('../src/capabilities/portability.js');
    assert.deepEqual(hostOf({ provider: 'ollama', model: 'llama3.2:3b' }, {}).capabilities, ['chat', 'long_context', 'fine_tuning']);
    assert.deepEqual(hostOf({ provider: 'ollama', model: 'llama3.2:3b' }, { XO_LOCAL_WEIGHT_ADAPTERS: 'off' }).capabilities, [
      'chat',
      'long_context',
    ]);
    assert.deepEqual(
      ['llama3.2:3b', 'codellama', 'mistral:7b', 'mixtral', 'qwen2.5', 'deepseek-r1', 'gemma2', 'library/llama3'].map(
        (m) => hostOf({ provider: 'ollama', model: m }).family,
      ),
      ['llama', 'llama', 'mistral', 'mistral', 'qwen', 'deepseek', 'generic', 'llama'],
    );
    assert.equal(hostOf({ provider: 'anthropic', model: 'llama-lookalike' }).family, 'claude');
  }
});
