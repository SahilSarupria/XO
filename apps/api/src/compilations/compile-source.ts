import { compilerFingerprint, discoverAndResolveCapabilities, type ConfirmedRule } from '@xo/compiler';
import { compileSourceSet, defaultCompileConfiguration, type CompileConfiguration, type SourceSetEntry } from '@xo/pre-execution';
import { nodesOfKind, toJson, type XoirNode, type CapabilityNodeProps } from '@xo/xoir';
import { XoError, ErrorCode } from '@xo/errors';
import type {
  CompilationStore,
  CapabilityProjection,
  CompilationIncremental,
  CompilationSourceReport,
  CompilationSuccessInput,
} from './compilation.js';
import type { CompilationArtifact } from '@xo/pre-execution';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import { compilationStatement, signStatement } from './attestation.js';
import type { CompileCacheSession, CompileCacheUse } from './compile-cache.js';
import type { SourceRecord } from '../sources/source.js';
import { buildCompilerSourceInput } from './source-input-adapter.js';
import type { CompileExtraction } from './extraction-tiers.js';

/**
 * Runs `@xo/compiler`'s own, unmodified pipeline against one already
 * ownership-checked, already-loaded source's bytes and persists the
 * outcome as a `CompilationRecord` via the given `CompilationStore`.
 * This is the only file in this milestone that imports `@xo/compiler` —
 * every route handler (`source-compilation-routes.ts`) calls this
 * function rather than touching the compiler directly, matching the
 * milestone brief's "avoid duplicating compiler logic in the API"
 * requirement in the most literal way available: there is exactly one
 * call site.
 *
 * Two existing compiler calls, in the exact sequence `apps/cli`'s own
 * `xo capabilities <source>` already uses (`apps/cli/src/commands/compiler/capabilities.ts`,
 * `capabilitiesFromSource`) — reused here for identical reasons, not
 * reimplemented:
 *
 *   1. `compileSources([input])` — produces the compiled XOIR graph.
 *      Its raw `capability`-kind nodes are the DISCOVERED capability
 *      list (semantic surfacing from source text, independent of
 *      whether any of them resolve to an executable binding).
 *   2. `packageXoirGraph(graph, { identity, metadata })` — a
 *      preview-only in-memory packaging call (nothing signed, validated,
 *      or written to disk; placeholder identity/metadata have no
 *      bearing on resolution, exactly as in the CLI's own doc comment)
 *      run purely to obtain its `capabilities: LowerCapabilitiesResult`
 *      — the RESOLVED view (execution mode, contract id, confidence)
 *      that only exists after binding resolution runs.
 *
 * No workflow composition (`@xo/workflow-composer`) and no runtime
 * (`@xo/runtime`) are invoked anywhere in this file — those stay exactly
 * where P0 through P0.3 left them (CLI-only), per this milestone's
 * explicit scope limits.
 */
export async function compileSourceRecord(
  store: CompilationStore,
  compilationId: string,
  source: SourceRecord,
  bytes: Uint8Array,
  extraction?: CompileExtraction,
  /** PX-3: rules a reviewer confirmed for this source set (`confirm-rule` rulings). */
  confirmedRules: readonly ConfirmedRule[] = [],
  /** G-3c: a reviewed rule reading of this source, compiled into its policy tree. */
  ruleReading?: CompileConfiguration['ruleReading'],
  services?: CompileServices,
): Promise<void> {
  return compileSourcesRecord(store, compilationId, [{ source, bytes }], extraction, confirmedRules, ruleReading, services);
}

/**
 * X21 — what a compilation uses besides its sources: the workspace's compile cache (so a changed document is read again only where
 * it changed) and the instance's signing key (every compilation is attested). Both optional: without them it compiles from scratch
 * and is recorded as not attested, with the reason.
 */
export interface CompileServices {
  readonly workspaceId: string;
  readonly cache?: CompileCacheSession;
  readonly signing?: { readonly key: ApprovalSigningKey } | { readonly unavailable: string };
}

/**
 * G2i — compiles several sources TOGETHER into one compilation: one graph over all of them (the compiler's cross-document analysis
 * included), so a workflow can be composed from the procedures of several documents. Every consumer reads it as any compilation.
 */
export async function compileSourcesRecord(
  store: CompilationStore,
  compilationId: string,
  items: readonly { readonly source: SourceRecord; readonly bytes: Uint8Array }[],
  extraction?: CompileExtraction,
  confirmedRules: readonly ConfirmedRule[] = [],
  ruleReading?: CompileConfiguration['ruleReading'],
  services?: CompileServices,
): Promise<void> {
  let cacheUse: CompileCacheUse | undefined;
  try {
    const inputs = items.map(({ source, bytes }) => ({
      entry: sourceSetEntryOf(source),
      input: buildCompilerSourceInput(source.extension, bytes, source.originalFilename),
    }));
    // PX-1: one compile entry point and one configuration for every surface (`@xo/pre-execution`). The source set names the
    // exact bytes; the configuration states what changes the result (OCR intent here); the artifact keeps the whole result.
    // UW-3: scanned pages and photos are read by the instance's recovery tiers (local OCR by default; see extraction-tiers.ts).
    const configuration = defaultCompileConfiguration({
      ocr: extraction?.ocr ?? (extraction !== undefined && extraction.pageTiers.length > 0 ? { mode: 'local' } : { mode: 'off' }),
      ...(confirmedRules.length > 0 ? { confirmedRules } : {}),
      ...(ruleReading !== undefined ? { ruleReading } : {}),
    });
    const set = await compileSourceSet(inputs, configuration, {
      ...(extraction !== undefined && extraction.pageTiers.length > 0 ? { pageTiers: extraction.pageTiers } : {}),
      ...(extraction?.extractionBudget !== undefined ? { extractionBudget: extraction.extractionBudget } : {}),
      ...(extraction?.readHeic === false ? { readHeic: false } : {}),
      // X21: unit readings and recovered pages are kept between compilations (never part of what the artifact digests)
      ...(services?.cache !== undefined
        ? { incremental: { cache: services.cache.unitReadings }, recoveryCache: services.cache.pageRecoveries }
        : {}),
    });
    cacheUse = await services?.cache?.finish();
    if (!set.ok) {
      await store.markFailed(compilationId, { errorCode: set.error.code, errorMessage: set.error.message });
      return;
    }
    const compiled = { ok: true as const, value: set.value.result };

    const capabilityNodes = nodesOfKind(compiled.value.graph, 'capability');

    const resolved = discoverAndResolveCapabilities(compiled.value.graph, { previewLabel: 'API compilation preview' });
    if (!resolved.ok) {
      await store.markFailed(compilationId, { errorCode: resolved.error.code, errorMessage: resolved.error.message });
      return;
    }

    const nodesById = new Map<string, XoirNode>(capabilityNodes.map((n) => [n.id as unknown as string, n]));

    const capabilities: CapabilityProjection[] = resolved.value.outcomes.map((outcome) => {
      const declaration = outcome.declaration;
      // `contractId` is typically, but not guaranteed to be, the discovered node's own id (see CapabilityExecutionDeclaration's doc comment) — matched directly against the node map; if it misses, this outcome simply carries no provenance/raw-node fields rather than a guessed match.
      const node = nodesById.get(outcome.contractId);
      const nodeProps = node?.properties as CapabilityNodeProps | undefined;
      return {
        capabilityId: node?.id !== undefined ? (node.id as unknown as string) : outcome.contractId,
        contractId: outcome.contractId,
        name: declaration?.name ?? nodeProps?.name ?? outcome.name,
        description: declaration?.description ?? nodeProps?.description ?? '',
        status: outcome.status,
        ...(declaration?.execution?.mode !== undefined ? { executionClass: declaration.execution.mode } : {}),
        ...(declaration?.execution?.inputSchema !== undefined ? { inputContract: declaration.execution.inputSchema } : {}),
        ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
        confidence: node?.metadata.confidence ?? 0,
        ...(declaration?.confidence !== undefined
          ? { declaredConfidence: { score: declaration.confidence.score, basis: declaration.confidence.basis } }
          : {}),
        provenance: (node?.metadata.sourceRefs ?? []).map((ref) => ({
          documentPath: ref.documentPath,
          ...(ref.locator !== undefined ? { locator: ref.locator } : {}),
          ...(ref.pages !== undefined ? { pages: ref.pages } : {}),
        })),
        ...understandingOf(nodeProps),
      };
    });

    // a compilation of several sources reports on each source in its artifact; its record carries the worst quality of them
    const report = compiled.value.sources.length === 1 ? compiled.value.sources[0] : undefined;
    const worst = worstQuality(compiled.value.sources.map((r) => r.qualityState));
    const sourceReport: CompilationSourceReport | undefined =
      report === undefined
        ? worst !== undefined
          ? { qualityState: worst, kindProposals: [] }
          : undefined
        : report === undefined
          ? undefined
          : {
              ...(report.qualityState !== undefined ? { qualityState: report.qualityState } : {}),
              ...(report.coverage !== undefined
                ? {
                    coverage: {
                      totalPages: report.coverage.totalPages,
                      extractedPages: report.coverage.extractedPages,
                      ocrPages: report.coverage.ocrPages,
                      excludedPages: report.coverage.excludedPages,
                      unaccountedPages: report.coverage.unaccountedPages,
                      complete: report.coverage.complete,
                    },
                  }
                : {}),
              ...(report.recovery !== undefined && report.recovery.pagesNeedingRecovery > 0
                ? {
                    textRecovery: {
                      pagesNeedingRecovery: report.recovery.pagesNeedingRecovery,
                      pagesRecovered: report.recovery.pagesRecovered,
                      tiers: report.recovery.byTier.map((t) => ({
                        tier: t.tier,
                        attempts: t.attempts,
                        recovered: t.recovered,
                        costUsd: t.costUsd,
                      })),
                      totalCostUsd: report.recovery.totalCostUsd,
                    },
                  }
                : {}),
              kindProposals: (report.kindProposals ?? []).map((p) => ({
                kind: p.kind,
                label: p.label,
                score: p.score,
                status: p.status,
                evidence: p.evidence.map((e) => ({ cue: e.cue, matched: e.matched, where: e.where })),
              })),
            };
    const incremental: CompilationIncremental | undefined =
      set.value.result.incremental === undefined
        ? undefined
        : {
            stages: set.value.result.incremental.stages,
            cacheEntriesReused: cacheUse?.reused ?? 0,
            cacheEntriesKept: cacheUse?.kept ?? 0,
            ...(set.value.result.incremental.why !== undefined ? { notKept: set.value.result.incremental.why } : {}),
          };
    // the graph as stored (after capability resolution): the one executions rebuild and run against
    const attestation = await attest(
      store,
      compilationId,
      services,
      set.value.artifact,
      compiled.value.graph.contentHash(),
      incremental,
      cacheUse,
    );
    await store.markSucceeded(compilationId, {
      artifact: set.value.artifact,
      ...(sourceReport !== undefined ? { sourceReport } : {}),
      capabilities,
      discoveredCount: resolved.value.discoveredCount,
      resolvedCount: resolved.value.resolvedCount,
      graph: toJson(compiled.value.graph),
      ...(incremental !== undefined ? { incremental } : {}),
      ...(attestation !== undefined ? { attestation } : {}),
    });
  } catch (cause) {
    if (cacheUse === undefined) await services?.cache?.finish(); // what it kept is entered in the index, never left untracked
    // Defensive: a compiler-internal throw (as opposed to a `Result`
    // failure) is still an honest compilation failure, never an
    // unexplained partial record or an uncaught 500 — per the
    // milestone's "malformed compiler result" requirement.
    const message = cause instanceof Error ? cause.message : String(cause);
    await store.markFailed(compilationId, {
      errorCode: ErrorCode.UNKNOWN,
      errorMessage: `compiler pipeline threw unexpectedly: ${message}`,
    });
  }
}

/**
 * X21 — the compilation's signed statement of what it compiled and what it produced (`attestation.ts`). A compilation without the
 * instance's key is recorded as not attested, with the reason; signing never fails a compilation that succeeded.
 */
async function attest(
  store: CompilationStore,
  compilationId: string,
  services: CompileServices | undefined,
  artifact: CompilationArtifact,
  graphHash: string,
  incremental: CompilationIncremental | undefined,
  cacheUse: CompileCacheUse | undefined,
): Promise<CompilationSuccessInput['attestation']> {
  if (services === undefined) return undefined;
  if (services.signing === undefined) return { notSigned: 'this instance has no signing key for compilations' };
  if ('unavailable' in services.signing) return { notSigned: services.signing.unavailable };
  try {
    const record = await store.get(compilationId);
    const statement = compilationStatement({
      artifactDigest: artifact.digest,
      graphHash,
      predicate: {
        compilationId,
        workspaceId: services.workspaceId,
        compiler: { producer: artifact.producer, build: await compilerFingerprint() },
        materials: artifact.sourceSet.entries.map((e) => ({
          name: e.name,
          digest: { sha256: e.digestSha256.replace(/^sha256:/, '') },
          role: e.role,
        })),
        sourceSetId: artifact.sourceSet.sourceSetId,
        configurationDigest: artifact.configurationDigest,
        valid: artifact.valid,
        graph: { nodeCount: artifact.graph.nodeCount, edgeCount: artifact.graph.edgeCount },
        ...(incremental !== undefined ? { incremental: { stages: incremental.stages, cacheEntriesReused: cacheUse?.reused ?? 0 } } : {}),
        startedOn: record.ok ? record.value.startedAt : new Date().toISOString(),
        finishedOn: new Date().toISOString(),
      },
    });
    return { envelope: signStatement(statement, services.signing.key), keyId: services.signing.key.keyId };
  } catch (cause) {
    return { notSigned: `the attestation could not be signed (${cause instanceof Error ? cause.message : String(cause)})` };
  }
}

const QUALITY_ORDER = ['trusted', 'degraded', 'partial', 'blocked'];
/** The worst of several sources' quality states (an unknown state counts as the worst). */
function worstQuality(states: readonly (string | undefined)[]): CompilationSourceReport['qualityState'] {
  const known = states.filter((x): x is string => x !== undefined);
  if (known.length === 0) return undefined;
  return known.reduce((a, b) => {
    const ia = QUALITY_ORDER.indexOf(a);
    const ib = QUALITY_ORDER.indexOf(b);
    return (ib === -1 ? Infinity : ib) > (ia === -1 ? Infinity : ia) ? b : a;
  }) as CompilationSourceReport['qualityState'];
}

/** A stored source as a source-set entry: an email attachment names the email it came from. */
export function sourceSetEntryOf(source: SourceRecord): SourceSetEntry {
  const origin = source.origin;
  return {
    sourceId: source.sourceId,
    digestSha256: source.digestSha256,
    name: source.originalFilename,
    byteSize: source.byteSize,
    role: origin?.kind === 'email-attachment' ? 'attachment' : 'primary',
    ...(origin?.kind === 'email-attachment' ? { parentDigestSha256: origin.emailDigestSha256 } : {}),
  };
}

/** Re-exported so route code can construct a well-typed failure without importing `@xo/errors` directly for this one case. */
export const COMPILER_ERROR_UNKNOWN = ErrorCode.UNKNOWN;
export { XoError };

/**
 * UW-3b: the compiler's own reading of a discovered capability, from its node metadata (`understanding`, `quality.review`).
 * A suspected extraction error wins over "manual step"; neither changes `status`, approval or execution. PX-5: a manual
 * step stays a manual step when it binds as a human task.
 */
function understandingOf(props: CapabilityNodeProps | undefined): { readonly understanding?: 'manual_step' | 'possible_extraction_error' } {
  const meta = (props as { readonly metadata?: Readonly<Record<string, unknown>> } | undefined)?.metadata ?? {};
  if (meta['quality.review'] === 'possible-extraction-error') return { understanding: 'possible_extraction_error' };
  if (meta['understanding'] === 'manual-step') return { understanding: 'manual_step' };
  return {};
}
