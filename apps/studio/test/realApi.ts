/**
 * The real @xo/api, booted in-process for tests that drive Studio against it (no fake in between). Loopback only; no model and no
 * outside network are used.
 */
import type http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFsBlobStore } from '@xo/storage';
import type { ModelProvider } from '@xo/ai-core';
import { PackageTrustPolicy } from '@xo/package-sdk';
import { createHttpServer } from '../../api/src/server';
import { FsApiKeyStore } from '../../api/src/auth/fs-api-key-store';
import { generateApiKey, hashApiKey } from '../../api/src/auth/api-key';

export interface RealApi {
  readonly base: string;
  /** A key for a new identity (add it to a workspace before it can see it). */
  issue(identityId: string): Promise<string>;
  stop(): Promise<void>;
}

/** A model for the run's own model calls (X9: judgments), when a test needs one; no outside model is ever reached. */
export async function startRealApi(opts: { readonly model?: ModelProvider } = {}): Promise<RealApi> {
  const dir = await mkdtemp(join(tmpdir(), 'xo-studio-real-api-'));
  const keys = new FsApiKeyStore(new LocalFsBlobStore(join(dir, 'k')));
  const server: http.Server = createHttpServer({
    residency: { mode: 'open', contractedProviders: [] },
    packageTrustPolicy: PackageTrustPolicy.development(),
    apiKeyStore: keys,
    workspacesDir: join(dir, 'w'),
    workspaceDataDir: join(dir, 'd'),
    ...(opts.model !== undefined ? { chatProviderFactory: (id: string) => (id === opts.model!.id ? opts.model : undefined) } : {}),
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    base,
    async issue(identityId) {
      const key = generateApiKey();
      await keys.create({ keyHash: hashApiKey(key), identityId, principalKind: 'service', createdAt: new Date().toISOString() });
      return key;
    },
    async stop() {
      await new Promise<void>((r) => server.close(() => r()));
      await rm(dir, { recursive: true, force: true });
    },
  };
}
