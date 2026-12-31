/**
 * X6 (SPECIFICATION §3.3, XO_PROTOCOL §12.5–12.6) — a score report: what one finished suite run measured, signed by the instance that
 * ran it, so it can be published to a catalogue, re-run by someone else and disputed.
 *
 * It names the XO (name, version, package id), the suite by the digest of its tasks and the ids of the tasks asked (a re-run asks
 * exactly those), the host model, the scorer, the scores with the XO and without it, and the run. It is a DSSE envelope (payload
 * type `application/vnd.xo.score-report+json`), signed with the instance's governed Ed25519 key, and carries that key's public half:
 * anyone can check it was signed by the holder of that key (the key id is the key's own digest). Whether that key belongs to an
 * independent runner is the catalogue's judgement (`registry-hosting/verification.ts`), never the report's.
 */
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';
import { ErrorCode, XoError } from '@xo/errors';
import { pae, type DsseEnvelope } from '../compilations/attestation.js';
import type { ApprovalSigningKey } from '../pre-execution/approval-keys.js';
import type { SuiteRun } from './suite-runs.js';

export const SCORE_REPORT_PAYLOAD_TYPE = 'application/vnd.xo.score-report+json';
export const SCORE_REPORT_TYPE = 'https://xo.dev/score-reports/v1';
export const SCORER = 'xo-suite-scorer/1';

export interface ScoreStatement {
  readonly _type: typeof SCORE_REPORT_TYPE;
  readonly reportId: string;
  readonly xo: { readonly name: string; readonly version: string; readonly packageId: string };
  readonly suite: {
    readonly name: string | null;
    /** The digest of the suite's runnable tasks (ids, categories, inputs, expected answers). */
    readonly digest: string;
    /** The tasks asked, by id: a re-run asks exactly these. */
    readonly taskIds: readonly string[];
    /** `xo`: the XO's own suite. `challenger`: a task set a challenger submitted. */
    readonly origin: 'xo' | 'challenger';
    readonly challengeId?: string;
  };
  readonly hostModel: { readonly provider: string; readonly model: string; readonly family: string };
  readonly answeredBy: readonly string[];
  readonly scorer: typeof SCORER;
  readonly results: {
    readonly scored: number;
    readonly withXo: number;
    readonly alone: number | null;
    readonly byCategory: Readonly<Record<string, { readonly scored: number; readonly alone: number; readonly withXo: number }>>;
  };
  readonly run: { readonly runId: string; readonly startedAt: string; readonly finishedAt: string };
  readonly runner: { readonly keyId: string; readonly instance: string | null };
  readonly issuedAt: string;
}

export interface SignedScoreReport {
  readonly envelope: DsseEnvelope;
  readonly publicKeyPem: string;
}

/** The key id of a public key: its SPKI digest, as the instance's keyring names keys. */
export function keyIdOfPem(publicKeyPem: string): string | undefined {
  try {
    return createHash('sha256')
      .update(createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' }))
      .digest('hex')
      .slice(0, 32);
  } catch {
    return undefined;
  }
}

/** The statement of a finished, complete run; throws a 412 that says why a run cannot be reported. */
export function statementOf(
  run: SuiteRun,
  opts: { readonly origin: 'xo' | 'challenger'; readonly challengeId?: string; readonly keyId: string; readonly instance: string | null },
): ScoreStatement {
  if (run.status !== 'finished' || run.stoppedBecause !== undefined || run.finishedAt === undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'only a run that asked every task can be reported: this one did not finish');
  const s = run.scores;
  if (s === undefined || s.scored === 0 || s.withXo.percent === null)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this run scored no task, so it has no score to report');
  return {
    _type: SCORE_REPORT_TYPE,
    reportId: `scr_${randomBytes(8).toString('hex')}`,
    xo: { name: run.package.name, version: run.package.version, packageId: run.packageId },
    suite: {
      name: run.suite.name,
      digest: run.suite.digest,
      taskIds: run.suite.taskIds,
      origin: opts.origin,
      ...(opts.challengeId !== undefined ? { challengeId: opts.challengeId } : {}),
    },
    hostModel: { provider: run.model.provider, model: run.model.model, family: run.model.family },
    answeredBy: run.answeredBy ?? [],
    scorer: SCORER,
    results: { scored: s.scored, withXo: s.withXo.percent, alone: s.alone.percent, byCategory: s.byCategory },
    run: { runId: run.runId, startedAt: run.startedAt, finishedAt: run.finishedAt },
    runner: { keyId: opts.keyId, instance: opts.instance },
    issuedAt: new Date().toISOString(),
  };
}

export function signScoreReport(statement: ScoreStatement, key: ApprovalSigningKey): SignedScoreReport {
  const body = Buffer.from(JSON.stringify(statement), 'utf8');
  const sig = edSign(null, pae(SCORE_REPORT_PAYLOAD_TYPE, body), createPrivateKey(key.privateKeyPem));
  return {
    envelope: {
      payloadType: SCORE_REPORT_PAYLOAD_TYPE,
      payload: body.toString('base64'),
      signatures: [{ keyid: key.keyId, sig: sig.toString('base64') }],
    },
    publicKeyPem: key.publicKeyPem,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const pct = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

/** The statement, when the envelope is signed by the key it carries and is a well-formed score report; otherwise why not. */
export function verifyScoreReport(raw: unknown):
  | {
      readonly ok: true;
      readonly statement: ScoreStatement;
      readonly keyId: string;
      readonly publicKeyPem: string;
      /** The envelope as checked (only its own fields). */
      readonly envelope: DsseEnvelope;
    }
  | { readonly ok: false; readonly why: string } {
  if (!isObj(raw) || !isObj(raw['envelope']) || typeof raw['publicKeyPem'] !== 'string')
    return { ok: false, why: 'a score report is { envelope, publicKeyPem }' };
  const e = raw['envelope'] as Partial<DsseEnvelope>;
  const pem = raw['publicKeyPem'];
  if (e.payloadType !== SCORE_REPORT_PAYLOAD_TYPE || typeof e.payload !== 'string' || !Array.isArray(e.signatures))
    return { ok: false, why: 'not a score report envelope' };
  const keyId = keyIdOfPem(pem);
  if (keyId === undefined) return { ok: false, why: 'its public key is not a key' };
  const body = Buffer.from(e.payload, 'base64');
  const signed = e.signatures.some((s) => {
    if (s?.keyid !== keyId || typeof s.sig !== 'string') return false;
    try {
      return edVerify(null, pae(SCORE_REPORT_PAYLOAD_TYPE, body), createPublicKey(pem), Buffer.from(s.sig, 'base64'));
    } catch {
      return false;
    }
  });
  if (!signed) return { ok: false, why: 'it is not signed by the key it carries' };
  let st: ScoreStatement;
  try {
    st = JSON.parse(body.toString('utf8')) as ScoreStatement;
  } catch {
    return { ok: false, why: 'its payload is not JSON' };
  }
  const ok =
    isObj(st) &&
    st._type === SCORE_REPORT_TYPE &&
    typeof st.reportId === 'string' &&
    /^scr_[0-9a-f]{16}$/.test(st.reportId) &&
    isObj(st.xo) &&
    typeof st.xo.packageId === 'string' &&
    isObj(st.suite) &&
    typeof st.suite.digest === 'string' &&
    Array.isArray(st.suite.taskIds) &&
    st.suite.taskIds.length > 0 &&
    st.suite.taskIds.every((t) => typeof t === 'string') &&
    (st.suite.origin === 'xo' || st.suite.origin === 'challenger') &&
    isObj(st.hostModel) &&
    typeof st.hostModel.provider === 'string' &&
    typeof st.hostModel.model === 'string' &&
    isObj(st.results) &&
    Number.isInteger(st.results.scored) &&
    st.results.scored > 0 &&
    pct(st.results.withXo) &&
    (st.results.alone === null || pct(st.results.alone)) &&
    isObj(st.runner) &&
    st.runner.keyId === keyId;
  if (!ok) return { ok: false, why: 'it is not a complete score report' };
  return {
    ok: true,
    statement: st,
    keyId,
    publicKeyPem: pem,
    envelope: {
      payloadType: SCORE_REPORT_PAYLOAD_TYPE,
      payload: e.payload,
      signatures: e.signatures.map((x) => ({ keyid: String(x.keyid), sig: String(x.sig) })),
    },
  };
}
