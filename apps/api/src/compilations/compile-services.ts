/**
 * X21 — the compile cache and the signing key a workspace's compilations use, built from the instance's configuration
 * (`WorkspaceDataConfig.compile`), and the attestation check the API and Studio show.
 */
import { join } from 'node:path';
import { verifyCompilationArtifact } from '@xo/pre-execution';
import { fromJson, type XoirGraphJson } from '@xo/xoir';
import { workspaceCompileCacheStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { CompileCache, cacheScope } from './compile-cache.js';
import type { CompileServices } from './compile-source.js';
import type { CompilationStore } from './compilation.js';
import { verifyAttestation, type AttestationVerification, type DsseEnvelope } from './attestation.js';

/** The workspace's compile cache, or undefined when the instance keeps none (`XO_COMPILE_CACHE_MB=0`). */
export function workspaceCompileCache(workspace: WorkspaceRecord, dataConfig: WorkspaceDataConfig): CompileCache | undefined {
  const bytes = dataConfig.compile?.cacheBytes ?? 0;
  if (bytes <= 0) return undefined;
  return new CompileCache(
    workspaceCompileCacheStore(workspace, dataConfig),
    cacheScope(join(dataConfig.dataRootDir, workspace.workspaceId, 'compile-cache')),
    bytes,
  );
}

/** What one compilation of these sources uses: the cache (a session over it) and the instance's signing key. */
export async function compileServicesFor(
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  sourceIds: readonly string[],
): Promise<CompileServices> {
  const cache = workspaceCompileCache(workspace, dataConfig)?.session(sourceIds);
  let signing: CompileServices['signing'];
  const keys = dataConfig.compile?.signingKeys;
  if (keys !== undefined) {
    try {
      signing = { key: (await keys()).active };
    } catch (cause) {
      signing = { unavailable: `the instance's signing key is not available (${cause instanceof Error ? cause.message : String(cause)})` };
    }
  }
  return { workspaceId: workspace.workspaceId, ...(cache !== undefined ? { cache } : {}), ...(signing !== undefined ? { signing } : {}) };
}

export interface AttestationView {
  readonly envelope: DsseEnvelope;
  readonly verification: AttestationVerification;
  /** The public key it verifies under (SPKI PEM), so anyone can check it without XO. */
  readonly publicKeyPem?: string;
}

/** A compilation's attestation, checked against the instance's keyring and against what is stored for it now. */
export async function attestationOf(
  store: CompilationStore,
  workspace: WorkspaceRecord,
  dataConfig: WorkspaceDataConfig,
  compilationId: string,
): Promise<AttestationView | { readonly none: string }> {
  const record = await store.get(compilationId);
  if (!record.ok) throw record.error;
  if (record.value.attestation === undefined) return { none: 'this compilation was made before compilations were attested' };
  if (record.value.attestation.status === 'not_signed') return { none: record.value.attestation.why };
  const envelope = await store.getAttestation(compilationId);
  if (!envelope.ok) throw envelope.error;
  const keys =
    dataConfig.compile?.signingKeys === undefined ? new Map<string, string>() : (await dataConfig.compile.signingKeys()).publicKeys;
  // the artifact as stored now, checked against its own digest: a changed artifact is not the one attested
  let artifactDigest: string | undefined;
  let graphHash: string | undefined;
  const artifact = await store.getArtifact(compilationId);
  if (artifact.ok && verifyCompilationArtifact(artifact.value).ok) artifactDigest = artifact.value.digest;
  // the graph as stored now (the one executions rebuild from), each node and edge checked against its own hash
  const stored = await store.getCompiledGraph(compilationId);
  if (stored.ok) {
    const graph = fromJson(stored.value as XoirGraphJson, { verify: true });
    if (graph.ok) graphHash = graph.value.contentHash();
  }
  const verification = verifyAttestation(envelope.value, keys, {
    compilationId,
    workspaceId: workspace.workspaceId,
    artifactDigest,
    graphHash,
  });
  const pem = verification.keyId !== undefined ? keys.get(verification.keyId) : undefined;
  return { envelope: envelope.value, verification, ...(pem !== undefined ? { publicKeyPem: pem } : {}) };
}
