import type { CapabilityInputSchema, Result } from '@xo/types';
import type { NotFoundError, XoError } from '@xo/errors';
import type { CompilationArtifact } from '@xo/pre-execution';
import type { DsseEnvelope } from './attestation.js';

/**
 * `running` exists in this union for forward-compatibility only — see
 * this milestone's completion report: every compilation this API
 * actually produces today runs synchronously inside the request that
 * created it, so a persisted record's status is always `'succeeded'` or
 * `'failed'` by the time `POST .../compile` returns; nothing ever
 * observes a `'running'` record via `GET`. A future asynchronous job
 * implementation would be the first caller to actually persist that
 * status — this type is not claiming that capability exists yet.
 */
export type CompilationStatus = 'running' | 'succeeded' | 'failed';

export interface CompilationRecord {
  readonly compilationId: string;
  readonly workspaceId: string;
  readonly identityId: string;
  readonly sourceId: string;
  /** The `SourceRecord.digestSha256` of the exact bytes this compilation ran against — the provenance link a caller uses to tell "was this source re-uploaded since this compilation ran" apart from "is this the same content". */
  readonly sourceDigestSha256: string;
  readonly status: CompilationStatus;
  readonly createdAt: string;
  readonly startedAt: string;
  readonly completedAt?: string;
  /** Present only when `status === 'succeeded'`. */
  readonly resultStorageKey?: string;
  /** Present only when `status === 'failed'` — always an existing `@xo/errors` `ErrorCode`, never an invented one (see the completion report's "error/status behavior"). */
  readonly errorCode?: string;
  readonly errorMessage?: string;
  /** UW-3 — what the compiler reported about the source itself (succeeded compilations compiled from UW-3 on). */
  readonly sourceReport?: CompilationSourceReport;
  /** PX-1 — the source set this compilation ran on (ADR 0029 decision 1), and the digest of its complete artifact. */
  readonly sourceSetId?: string;
  readonly artifactDigest?: string;
  /**
   * G2i: a compilation of several sources together (in this order; `sourceId` is the first). `sourceDigestSha256` is then the digest
   * of the set (the sources' digests in order), so an approval binds to exactly these sources as they are.
   */
  readonly sourceIds?: readonly string[];
  /** X21 — how much of it was read anew, and how much was taken from earlier compilations of the same units and pages. */
  readonly incremental?: CompilationIncremental;
  /** X21 — its signed attestation (the envelope itself: `GET …/compilations/:id/attestation`), or why it has none. */
  readonly attestation?:
    | { readonly status: 'signed'; readonly keyId: string; readonly statementDigest: string }
    | { readonly status: 'not_signed'; readonly why: string };
}

/** X21 — what an incremental compilation took from earlier compilations. */
export interface CompilationIncremental {
  /** Per stage: units read, of them taken from earlier compilations, of them read anew. */
  readonly stages: readonly { readonly stage: string; readonly units: number; readonly reused: number; readonly extracted: number }[];
  /** Entries (unit readings and recovered pages) taken from the cache, and newly kept in it. */
  readonly cacheEntriesReused: number;
  readonly cacheEntriesKept: number;
  /** Set when nothing could be kept, and why. */
  readonly notKept?: string;
}

/**
 * UW-3 — the compiler's account of the source: its quality state, page accounting (pages read, recovered, left unread), and the
 * document kinds it PROPOSES with their evidence. Kinds are proposals: a person confirms one; nothing treats them as fact.
 */
export interface CompilationSourceReport {
  readonly qualityState?: string;
  readonly coverage?: {
    readonly totalPages: number;
    readonly extractedPages: number;
    readonly ocrPages: number;
    readonly excludedPages: number;
    readonly unaccountedPages: number;
    readonly complete: boolean;
  };
  /**
   * UW-3 — pages or photos with no text layer that were read by OCR/vision: how many needed it, how many were read, by which tiers and
   * at what cost. Absent when nothing needed reading.
   */
  readonly textRecovery?: {
    readonly pagesNeedingRecovery: number;
    readonly pagesRecovered: number;
    readonly tiers: readonly { readonly tier: string; readonly attempts: number; readonly recovered: number; readonly costUsd: number }[];
    readonly totalCostUsd: number;
  };
  readonly kindProposals: readonly {
    readonly kind: string;
    readonly label: string;
    readonly score: number;
    readonly status: 'proposed';
    readonly evidence: readonly { readonly cue: string; readonly matched: string; readonly where: string }[];
  }[];
}

/**
 * The API-safe capability projection this milestone returns from `GET
 * .../capabilities` — assembled from two existing, unmodified compiler
 * outputs (see `compile-source.ts`'s doc comment for exactly where each
 * field comes from): the raw discovered `capability` XOIR nodes, and
 * `packageXoirGraph`'s `LowerCapabilitiesResult` (the same preview-only
 * lowering `xo capabilities` already performs). Not a redesign of the
 * compiler's own taxonomy — every field here is copied from an existing
 * type, never invented.
 */
export interface CapabilityProjection {
  /** The discovered XOIR `capability` node's id. */
  readonly capabilityId: string;
  /** `LoweredCapabilityOutcome.contractId` — typically, but not necessarily, equal to `capabilityId` (see `@xo/types`' `CapabilityExecutionDeclaration.contractId` doc comment). */
  readonly contractId: string;
  readonly name: string;
  readonly description: string;
  /** `LoweredCapabilityOutcome.status` — `'resolved' | 'unresolved' | 'ambiguous' | 'denied'`, unchanged from `@xo/capability-contract`'s own `BindingOutcome`. */
  readonly status: 'resolved' | 'unresolved' | 'ambiguous' | 'denied';
  /** `declaration.execution.mode` — present only for a `'resolved'` outcome whose binding was actually lowerable into a manifest declaration (see `LoweredCapabilityOutcome.declaration`'s own doc comment for when that's not the same thing as `status === 'resolved'`). */
  readonly executionClass?: string;
  /** Present only when `status !== 'resolved'` (or resolved-but-not-lowered) — `LoweredCapabilityOutcome.reason`, unchanged. */
  readonly reason?: string;
  /**
   * `declaration.execution.inputSchema` — the authoritative input contract this capability's execution is validated against
   * (the same `CapabilityInputSchema` execution enforces via `validateCapabilityInput`; no separate schema format). Present only
   * when the lowered declaration carries one. ABSENT MEANS "NO PUBLISHED CONTRACT", NOT "NO INPUTS NEEDED": without a schema no
   * structural validation happens at the API/runtime boundary. Compilations stored before this field existed also omit it.
   */
  readonly inputContract?: CapabilityInputSchema;
  /** The discovered node's own `metadata.confidence` — always present for every discovered capability, independent of resolution status. */
  readonly confidence: number;
  /** `declaration.confidence` — present only when a manifest-level declaration exists (a strictly narrower condition than `status === 'resolved'`). */
  readonly declaredConfidence?: { readonly score: number; readonly basis: string };
  readonly provenance: readonly { readonly documentPath: string; readonly locator?: string; readonly pages?: readonly number[] }[];
  /**
   * UW-3b: what the compiler understood beyond "an action found in prose". `manual_step` — a step of a procedure the
   * document lays out, done by a person; it stays exactly as unresolved/unapprovable/unrunnable as `status` says, this
   * only lets a reviewer see that XO understood it. `possible_extraction_error` — the name may mix text from different
   * places on the page (columns, cells); check it against the source. Absent for everything else.
   */
  readonly understanding?: 'manual_step' | 'possible_extraction_error';
}

export interface CreateCompilationInput {
  readonly sourceId: string;
  readonly sourceDigestSha256: string;
  /** G2i: every source of a compilation of several, in order. */
  readonly sourceIds?: readonly string[];
}

export interface CompilationSuccessInput {
  /** PX-1 — everything the compiler returned, bound to the source set and configuration (`@xo/pre-execution`). */
  readonly artifact?: CompilationArtifact;
  readonly capabilities: readonly CapabilityProjection[];
  readonly sourceReport?: CompilationSourceReport;
  readonly discoveredCount: number;
  readonly resolvedCount: number;
  /**
   * The compiled `XoirGraph`, serialized via `@xo/xoir`'s own
   * `toJson`/`fromJson` (P0.5 addition — additive to P0.4's stored
   * result shape, never removed/renamed anything P0.4 wrote). Needed so
   * `executions/execute-capability.ts` can rebuild the exact same graph
   * this compilation ran against — re-deriving `SemanticCapabilityContract`/
   * `CapabilityBinding` at execution time from the reviewed/approved
   * compilation's own graph, never from a fresh recompile that could
   * have silently drifted from what was actually approved. Not exposed
   * on `CapabilityProjection` or any wire response — internal to
   * `result.json` only.
   */
  readonly graph: unknown;
  /** X21 — see `CompilationRecord.incremental`. */
  readonly incremental?: CompilationIncremental;
  /** X21 — the signed attestation, or why there is none. */
  readonly attestation?: { readonly envelope: DsseEnvelope; readonly keyId: string } | { readonly notSigned: string };
}

export interface CompilationFailureInput {
  readonly errorCode: string;
  readonly errorMessage: string;
}

/**
 * Same "scoped to exactly one already-ownership-checked workspace by
 * construction" design as P0.3's `SourceStore` — a `CompilationStore`
 * instance is always built from `workspaceCompilationsStore` (see
 * `workspace/workspace-context.ts`), so there is no cross-workspace
 * query this interface could answer even by mistake.
 */
export interface CompilationStore {
  /** Creates a record and immediately marks it running (`startedAt` set) — the caller (`compile-source.ts`) is responsible for calling `markSucceeded`/`markFailed` before the HTTP response is ever sent, since this milestone is synchronous-only. */
  create(workspaceId: string, identityId: string, input: CreateCompilationInput): Promise<Result<CompilationRecord, XoError>>;
  markSucceeded(compilationId: string, input: CompilationSuccessInput): Promise<Result<CompilationRecord, XoError>>;
  markFailed(compilationId: string, input: CompilationFailureInput): Promise<Result<CompilationRecord, XoError>>;
  get(compilationId: string): Promise<Result<CompilationRecord, NotFoundError>>;
  list(): Promise<Result<readonly CompilationRecord[], XoError>>;
  getCapabilities(compilationId: string): Promise<Result<readonly CapabilityProjection[], NotFoundError>>;
  /** The serialized graph a succeeded compilation ran against — see `CompilationSuccessInput.graph`'s doc comment. `unknown` here too; the caller (`executions/execute-capability.ts`) is responsible for validating it as a real `XoirGraphJson` via `@xo/xoir`'s own `fromJson`. */
  getCompiledGraph(compilationId: string): Promise<Result<unknown, NotFoundError>>;
  /** PX-1 — the complete compilation artifact; absent for compilations made before PX-1. */
  getArtifact(compilationId: string): Promise<Result<CompilationArtifact, NotFoundError>>;
  /** X21 — the compilation's signed attestation (a DSSE envelope); absent for compilations made before X21 or not signed. */
  getAttestation(compilationId: string): Promise<Result<DsseEnvelope, NotFoundError>>;
}

const COMPILATION_ID_PATTERN = /^cmp_[0-9a-f]{32}$/;

export function isValidCompilationId(value: string): boolean {
  return COMPILATION_ID_PATTERN.test(value);
}
