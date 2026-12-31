/**
 * X21 (EXPERIENCE_COMPILER §9.4, §13.3) — every compilation carries a signed attestation: "this compilation's artifact (digest A)
 * and graph (hash G) were produced by compiler build B from exactly these sources (each by its SHA-256) under configuration C, on
 * this instance, at this time; it read N units anew and took M from earlier compilations".
 *
 * It is an in-toto Statement (v1) in a DSSE envelope, signed with the instance's governed Ed25519 key (`XO_APPROVAL_SIGNING_KEY`,
 * the key its approval decisions and deletion certificates are signed with; DSSE's pre-authentication encoding names the payload
 * type, so a signature over an attestation can never be taken for one over anything else). Both are open formats: anyone holding
 * the envelope and the instance's public key can check it with standard tools, without trusting XO, and every public key the
 * instance has ever signed with stays in its keyring, so an attestation made before a key rotation still verifies.
 *
 * Verifying here checks the signature, that the statement names this compilation, and that its subjects are what is stored now:
 * the artifact's digest (recomputed from the artifact) and the hash of the graph executions run against (the compiled graph after
 * capability resolution, every node and edge checked against its own hash).
 */
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';

export const DSSE_PAYLOAD_TYPE = 'application/vnd.in-toto+json';
export const IN_TOTO_STATEMENT = 'https://in-toto.io/Statement/v1';
export const COMPILATION_PREDICATE = 'https://xo.dev/attestations/compilation/v1';

export interface DsseEnvelope {
  readonly payloadType: string;
  /** The statement's JSON, base64. */
  readonly payload: string;
  readonly signatures: readonly { readonly keyid: string; readonly sig: string }[];
}

export interface CompilationStatement {
  readonly _type: typeof IN_TOTO_STATEMENT;
  readonly subject: readonly { readonly name: string; readonly digest: Readonly<Record<string, string>> }[];
  readonly predicateType: typeof COMPILATION_PREDICATE;
  readonly predicate: CompilationPredicate;
}

export interface CompilationPredicate {
  readonly compilationId: string;
  readonly workspaceId: string;
  /** The compiler that ran: its producer name and the fingerprint of its code. */
  readonly compiler: { readonly producer: string; readonly build?: string };
  /** What it compiled: the source set and each source, by its SHA-256. */
  readonly materials: readonly { readonly name: string; readonly digest: { readonly sha256: string }; readonly role: string }[];
  readonly sourceSetId: string;
  readonly configurationDigest: string;
  /** Whether the compiled graph passed the compiler's validation. */
  readonly valid: boolean;
  readonly graph: { readonly nodeCount: number; readonly edgeCount: number };
  /** How much of it was read anew, and how much was kept from earlier compilations of the same units and pages. */
  readonly incremental?: {
    readonly stages: readonly { readonly stage: string; readonly units: number; readonly reused: number; readonly extracted: number }[];
    readonly cacheEntriesReused: number;
  };
  readonly startedOn: string;
  readonly finishedOn: string;
}

/** DSSE's pre-authentication encoding: what is actually signed. */
export function pae(payloadType: string, body: Buffer): Buffer {
  const type = Buffer.from(payloadType, 'utf8');
  return Buffer.concat([Buffer.from(`DSSEv1 ${type.length} `), type, Buffer.from(` ${body.length} `), body]);
}

/** A `sha256:<hex>` (or bare hex) digest as an in-toto digest set; undefined when it is not a SHA-256. */
export function digestSet(digest: string): { readonly sha256: string } | undefined {
  const hex = digest.startsWith('sha256:') ? digest.slice('sha256:'.length) : digest;
  return /^[0-9a-f]{64}$/.test(hex) ? { sha256: hex } : undefined;
}

export function compilationStatement(input: {
  readonly artifactDigest: string;
  readonly graphHash: string;
  readonly predicate: CompilationPredicate;
}): CompilationStatement {
  const artifact = digestSet(input.artifactDigest);
  if (artifact === undefined) throw new Error('the artifact digest is not a SHA-256');
  const graph = digestSet(input.graphHash);
  return {
    _type: IN_TOTO_STATEMENT,
    subject: [
      { name: `compilation/${input.predicate.compilationId}/artifact.json`, digest: artifact },
      { name: `compilation/${input.predicate.compilationId}/graph`, digest: graph ?? { 'xo-content-hash': input.graphHash } },
    ],
    predicateType: COMPILATION_PREDICATE,
    predicate: input.predicate,
  };
}

export function signStatement(statement: CompilationStatement, key: ApprovalSigningKey): DsseEnvelope {
  const body = Buffer.from(JSON.stringify(statement), 'utf8');
  const sig = edSign(null, pae(DSSE_PAYLOAD_TYPE, body), createPrivateKey(key.privateKeyPem));
  return {
    payloadType: DSSE_PAYLOAD_TYPE,
    payload: body.toString('base64'),
    signatures: [{ keyid: key.keyId, sig: sig.toString('base64') }],
  };
}

export interface AttestationCheck {
  readonly check: 'signature' | 'statement' | 'compilation' | 'artifact' | 'graph';
  readonly ok: boolean;
  readonly detail: string;
}

export interface AttestationVerification {
  readonly ok: boolean;
  /** The key that signed it, when one in the instance's keyring did. */
  readonly keyId?: string;
  readonly checks: readonly AttestationCheck[];
  readonly statement?: CompilationStatement;
}

/** Checks an envelope against the instance's keyring and against what is stored for the compilation now. */
export function verifyAttestation(
  envelope: DsseEnvelope,
  keys: ReadonlyMap<string, string>,
  stored: {
    readonly compilationId: string;
    readonly workspaceId: string;
    /** The artifact's digest as recomputed from the stored artifact (undefined when it no longer verifies). */
    readonly artifactDigest: string | undefined;
    readonly graphHash: string | undefined;
  },
): AttestationVerification {
  const checks: AttestationCheck[] = [];
  let body: Buffer;
  try {
    body = Buffer.from(envelope.payload, 'base64');
  } catch {
    return { ok: false, checks: [{ check: 'statement', ok: false, detail: 'the payload is not base64' }] };
  }
  let keyId: string | undefined;
  if (envelope.payloadType === DSSE_PAYLOAD_TYPE) {
    const message = pae(envelope.payloadType, body);
    for (const s of envelope.signatures) {
      const pem = keys.get(s.keyid);
      if (pem === undefined) continue;
      try {
        if (edVerify(null, message, createPublicKey(pem), Buffer.from(s.sig, 'base64'))) {
          keyId = s.keyid;
          break;
        }
      } catch {
        // a malformed signature verifies under no key
      }
    }
  }
  checks.push(
    keyId !== undefined
      ? { check: 'signature', ok: true, detail: `signed by this instance's key ${keyId}` }
      : { check: 'signature', ok: false, detail: "no signature verifies under any key in this instance's keyring" },
  );
  let statement: CompilationStatement | undefined;
  try {
    const parsed = JSON.parse(body.toString('utf8')) as CompilationStatement;
    if (parsed._type === IN_TOTO_STATEMENT && parsed.predicateType === COMPILATION_PREDICATE && Array.isArray(parsed.subject))
      statement = parsed;
  } catch {
    statement = undefined;
  }
  if (statement === undefined) {
    checks.push({ check: 'statement', ok: false, detail: 'the payload is not a compilation statement' });
    return { ok: false, ...(keyId !== undefined ? { keyId } : {}), checks };
  }
  checks.push({ check: 'statement', ok: true, detail: 'an in-toto statement of a compilation' });
  const names = statement.predicate.compilationId === stored.compilationId && statement.predicate.workspaceId === stored.workspaceId;
  checks.push({
    check: 'compilation',
    ok: names,
    detail: names ? 'it names this compilation' : 'it names another compilation',
  });
  const artifact = statement.subject.find((s) => s.name.endsWith('/artifact.json'));
  const artifactOk = stored.artifactDigest !== undefined && artifact?.digest['sha256'] === digestSet(stored.artifactDigest)?.sha256;
  checks.push({
    check: 'artifact',
    ok: artifactOk,
    detail: artifactOk
      ? 'the stored artifact has the digest it attests'
      : stored.artifactDigest === undefined
        ? 'the stored artifact no longer matches its own digest'
        : 'the stored artifact is not the one it attests',
  });
  const graph = statement.subject.find((s) => s.name.endsWith('/graph'));
  const want = stored.graphHash === undefined ? undefined : (digestSet(stored.graphHash) ?? { 'xo-content-hash': stored.graphHash });
  const graphOk =
    want !== undefined &&
    graph !== undefined &&
    Object.keys(want).length === Object.keys(graph.digest).length &&
    Object.entries(want).every(([k, v]) => graph.digest[k] === v);
  checks.push({
    check: 'graph',
    ok: graphOk,
    detail: graphOk
      ? 'the stored graph has the hash it attests'
      : stored.graphHash === undefined
        ? 'the stored graph no longer matches its own hashes'
        : 'the stored graph is not the one it attests',
  });
  return { ok: checks.every((c) => c.ok), ...(keyId !== undefined ? { keyId } : {}), checks, statement };
}

/** The SHA-256 of an envelope's statement, as a short name for it. */
export const statementDigest = (envelope: DsseEnvelope): string =>
  `sha256:${createHash('sha256').update(Buffer.from(envelope.payload, 'base64')).digest('hex')}`;
