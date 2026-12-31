/**
 * X13 — applying an XO's LoRA adapter to a model an Ollama server runs.
 *
 * Ollama serves an adapter as a model of its own, made `FROM` the base model with the adapter's weights (its `/api/create` API).
 * This loader makes that model once and reuses it:
 *
 *   1. the adapted model's name is derived from the adapter's SHA-256 (`xo-<xo name>-<first 12 hex>`), so the same adapter is made
 *      once per server, and a changed adapter is a different model;
 *   2. when that model is already there, it is used;
 *   3. otherwise the base model must be on the server (it is never pulled from the internet here) and be of the architecture the
 *      adapter was trained for (`general.architecture`), else nothing is made and why is said;
 *   4. the adapter file (and, for safetensors, its `adapter_config.json`, which Ollama reads its rank and alpha from) is pushed as a
 *      blob, by its digest, unless the server has it already;
 *   5. the model is made from the base model with the adapter.
 *
 * Two requests for the same adapter wait for one making. Every call is bounded in time; pushing a large adapter may take minutes.
 */
import { createHash } from 'node:crypto';
import { WeightAdapterError, type WeightAdapterHost, type WeightAdapterInput } from '../provider-types.js';

export interface OllamaAdapterLoaderOptions {
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  /** For `/api/show` (default 30 s). */
  readonly timeoutMs?: number;
  /** For pushing a blob and making the model (default 10 minutes). */
  readonly longTimeoutMs?: number;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'xo';

/** The name an adapted model is given: the same adapter is the same model, on every server. */
export function adaptedModelName(nameHint: string, sha256: string): string {
  return `xo-${slug(nameHint)}-${sha256.slice(0, 12)}`;
}

/** The `adapter_config.json` a safetensors adapter is made with: its rank and alpha, in the forms Ollama's converter reads. */
export function adapterConfig(a: Pick<WeightAdapterInput, 'rank' | 'alpha' | 'baseModel'>): Uint8Array {
  const rank = a.rank ?? 8;
  const alpha = a.alpha ?? rank;
  return new TextEncoder().encode(
    JSON.stringify({
      peft_type: 'LORA',
      base_model_name_or_path: a.baseModel,
      r: rank,
      lora_alpha: alpha,
      lora_parameters: { rank, alpha, scale: alpha / rank },
    }),
  );
}

export class OllamaAdapterLoader implements WeightAdapterHost {
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly longTimeoutMs: number;
  private readonly making = new Map<string, Promise<{ readonly model: string; readonly created: boolean }>>();

  constructor(options: OllamaAdapterLoaderOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.baseUrl = (options.baseUrl ?? 'http://localhost:11434').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.longTimeoutMs = options.longTimeoutMs ?? 600_000;
  }

  apply(adapter: WeightAdapterInput): Promise<{ readonly model: string; readonly created: boolean }> {
    const name = adaptedModelName(adapter.nameHint, adapter.sha256);
    const going = this.making.get(name);
    if (going !== undefined) return going;
    const run = this.make(name, adapter);
    this.making.set(name, run);
    // a failure is not remembered: the next request tries again (the base model may have been pulled since)
    const forget = () => {
      if (this.making.get(name) === run) this.making.delete(name);
    };
    run.then(undefined, forget);
    return run;
  }

  private async make(name: string, a: WeightAdapterInput): Promise<{ readonly model: string; readonly created: boolean }> {
    if (createHash('sha256').update(a.bytes).digest('hex') !== a.sha256)
      throw new WeightAdapterError('refused', 'the adapter’s bytes do not match its SHA-256, so it was not applied');
    const existing = await this.show(name);
    if (existing !== undefined) return { model: name, created: false };
    const base = await this.show(a.baseModel);
    if (base === undefined)
      throw new WeightAdapterError(
        'refused',
        `the base model ${a.baseModel} is not on this Ollama server; pull it there (ollama pull ${a.baseModel}) for its adapter to be applied`,
      );
    const arch = architectureOf(base);
    if (arch !== undefined && arch !== a.architecture)
      throw new WeightAdapterError(
        'refused',
        `${a.baseModel} on this Ollama server is a ${arch} model; the adapter was trained for ${a.architecture}, so it was not applied`,
      );
    const files: Record<string, string> = {};
    const push = async (filename: string, bytes: Uint8Array) => {
      const digest = `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
      await this.pushBlob(digest, bytes);
      files[filename] = digest;
    };
    if (a.format === 'safetensors') {
      await push('adapter_model.safetensors', a.bytes);
      await push('adapter_config.json', adapterConfig(a));
    } else await push('adapter.gguf', a.bytes);
    const r = await this.call('/api/create', {
      method: 'POST',
      body: JSON.stringify({ model: name, from: a.baseModel, adapters: files, stream: false }),
      long: true,
    });
    const body = await r.text();
    if (!r.ok) throw new WeightAdapterError('refused', `Ollama did not make the adapted model (HTTP ${r.status}): ${errorOf(body)}`);
    const status = statusOf(body);
    if (status !== undefined && status !== 'success')
      throw new WeightAdapterError('refused', `Ollama did not make the adapted model: ${status}`);
    return { model: name, created: true };
  }

  /** The model's details, or undefined when this server does not have it. */
  private async show(model: string): Promise<Record<string, unknown> | undefined> {
    const r = await this.call('/api/show', { method: 'POST', body: JSON.stringify({ model }) });
    if (r.status === 404) return undefined;
    const text = await r.text();
    if (!r.ok) throw new WeightAdapterError('unreachable', `Ollama answered HTTP ${r.status} about ${model}: ${errorOf(text)}`);
    try {
      const v = JSON.parse(text) as unknown;
      return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
    } catch {
      throw new WeightAdapterError('unreachable', `Ollama’s answer about ${model} was not JSON`);
    }
  }

  private async pushBlob(digest: string, bytes: Uint8Array): Promise<void> {
    const head = await this.call(`/api/blobs/${digest}`, { method: 'HEAD' });
    if (head.ok) return;
    const r = await this.call(`/api/blobs/${digest}`, { method: 'POST', body: bytes, long: true });
    if (!r.ok && r.status !== 201)
      throw new WeightAdapterError('refused', `Ollama did not take the adapter’s file (HTTP ${r.status}): ${errorOf(await r.text())}`);
  }

  private async call(path: string, init: { method: string; body?: string | Uint8Array; long?: boolean }): Promise<Response> {
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: init.method,
        ...(init.body !== undefined
          ? {
              body: init.body,
              headers: { 'content-type': typeof init.body === 'string' ? 'application/json' : 'application/octet-stream' },
            }
          : {}),
        signal: AbortSignal.timeout(init.long === true ? this.longTimeoutMs : this.timeoutMs),
      });
    } catch (e) {
      throw new WeightAdapterError(
        'unreachable',
        `the Ollama server at ${this.baseUrl} did not answer${(e as Error)?.name === 'TimeoutError' ? ' in time' : ''}`,
      );
    }
  }
}

function architectureOf(show: Record<string, unknown>): string | undefined {
  const info = show['model_info'];
  if (typeof info === 'object' && info !== null) {
    const a = (info as Record<string, unknown>)['general.architecture'];
    if (typeof a === 'string') return a;
  }
  return undefined;
}

function errorOf(body: string): string {
  try {
    const e = (JSON.parse(body) as { error?: unknown }).error;
    if (typeof e === 'string') return e.slice(0, 200);
  } catch {
    /* not JSON */
  }
  return body.slice(0, 200) || 'no reason given';
}

/** The last status line of a (possibly streamed) create answer. */
function statusOf(body: string): string | undefined {
  const lines = body.split('\n').filter((l) => l.trim() !== '');
  for (const line of lines.reverse()) {
    try {
      const v = JSON.parse(line) as { status?: unknown; error?: unknown };
      if (typeof v.error === 'string') return v.error.slice(0, 200);
      if (typeof v.status === 'string') return v.status;
    } catch {
      /* skip */
    }
  }
  return undefined;
}
