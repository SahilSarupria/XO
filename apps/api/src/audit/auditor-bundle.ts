/**
 * V5 — the bundle a customer hands an auditor: everything an audit of this workspace asks about, signed, and checkable with no XO
 * software (`scripts/verify-auditor-bundle.mjs`, which needs only Node, or any Ed25519 and SHA-256 tool by the steps it prints).
 *
 * Sections (each digested; the signature covers the digests):
 *   history       the workspace's audit log, entry by entry, with its hash chain (each entry's hash is SHA-256 of its canonical
 *                 JSON without the hash, linked by `prevHash`) and the server's own check of it;
 *   rules         what the workspace runs by: workflows built from goals (goal, approver, the digest of what was approved), workflow
 *                 definitions (digests), standing approvals (what they allow, who approved, whether revoked);
 *   approvals     every approval-related entry of the history (by sequence number, so each is covered by the chain);
 *   modelCalls    model use per month, purpose and run: calls, tokens, cost (O6);
 *   maskedFields  what is masked before any hosted model call: the columns protected (by header and kind, with counts), the kinds of
 *                 value the workspace protects (counts only, never a value).
 *
 * Signed with the instance's approval key (Ed25519); the bundle carries the public key and its id (the first 32 hex of the SHA-256
 * of its SPKI DER), which the auditor compares with the id the operator gives them out of band.
 */
import { createHash, createPrivateKey, sign as edSign } from 'node:crypto';
import { canonicalJson } from './audit-entry.js';
import { buildAuditExport } from './export.js';
import type { FsAuditLog } from './fs-audit-log.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { workspaceDefinitionsStore } from '../routes/pre-execution-routes.js';
import { StandingStore } from '../approvals/standing-store.js';
import { workspaceModelUsage } from '../plans/model-usage.js';
import { readSettings, type DataProtection } from '../protection/data-protection.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export const AUDITOR_BUNDLE_FORMAT = 'xo.auditor-bundle.v1';
const APPROVAL_EVENT = /approv|reject|decid|delegat|changes_|request[_-]changes|standing|withdraw/i;

export interface AuditorBundle {
  readonly format: typeof AUDITOR_BUNDLE_FORMAT;
  readonly workspaceId: string;
  readonly generatedAt: string;
  readonly sections: {
    readonly history: Awaited<ReturnType<typeof buildAuditExport>>;
    readonly rules: unknown;
    readonly approvals: unknown;
    readonly modelCalls: unknown;
    readonly maskedFields: unknown;
  };
  /** `sha256:` + hex of the canonical JSON of each section. */
  readonly digests: Readonly<Record<keyof AuditorBundle['sections'], string>>;
  readonly signature: {
    readonly algorithm: 'Ed25519';
    readonly keyId: string;
    readonly publicKeyPem: string;
    /** Base64 Ed25519 signature over the canonical JSON of `{ format, workspaceId, generatedAt, digests }`. */
    readonly value: string;
  };
  readonly howToVerify: readonly string[];
}

const digest = (v: unknown) => `sha256:${createHash('sha256').update(canonicalJson(v)).digest('hex')}`;

const lastMonths = (now: Date, n: number): string[] =>
  Array.from({ length: n }, (_, k) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1));
    return d.toISOString().slice(0, 7);
  });

export async function buildAuditorBundle(i: {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly log: FsAuditLog;
  readonly protection?: DataProtection;
  readonly now?: Date;
  /** How many months of model use (default 12). */
  readonly months?: number;
}): Promise<AuditorBundle> {
  const now = i.now ?? new Date();
  const w = i.workspace;
  const history = await buildAuditExport(w, i.log, now);

  const workflows = await constructedWorkflowsStore(w, i.dataConfig)
    .list()
    .catch(() => []);
  const definitions = await workspaceDefinitionsStore(w, i.dataConfig)
    .list()
    .catch(() => []);
  const standing = await new StandingStore(i.dataConfig.dataRootDir, w.workspaceId).list().catch(() => []);
  const rules = {
    workflowsFromGoals: workflows.map((x) => ({
      workflowId: x.workflowId,
      name: x.name,
      goal: x.goal,
      digest: x.digest,
      approvedBy: x.approvedBy,
      approvedAt: x.approvedAt,
      warningsAcknowledged: x.warningsAcknowledged,
      steps: x.trace.steps,
    })),
    definitions: definitions.map((d) => ({
      definitionId: d.definitionId,
      name: d.workflowName,
      goalDigest: d.goalDigest,
      createdAt: (d as { createdAt?: string }).createdAt,
    })),
    standingApprovals: standing.map((s) => ({
      standingApprovalId: s.proposal.policy.standingApprovalId,
      definitionId: s.proposal.policy.definitionId,
      policyDigest: s.proposal.policyDigest,
      proposedBy: s.proposal.proposedBy.id,
      proposedAt: s.proposal.proposedAt,
      ...(s.approval !== undefined ? { approved: s.approval } : {}),
      ...(s.revocation !== undefined ? { revoked: s.revocation } : {}),
    })),
  };
  const approvals = history.entries
    .filter((e) => APPROVAL_EVENT.test(e.event))
    .map((e) => ({
      seq: e.seq,
      at: e.at,
      event: e.event,
      actor: e.actor.identityId,
      result: e.result,
      ...(e.target !== undefined ? { target: e.target } : {}),
    }));

  const months = lastMonths(now, Math.min(36, Math.max(1, i.months ?? 12)));
  const modelCalls = [];
  for (const m of months) {
    const u = await workspaceModelUsage(i.dataConfig, w.workspaceId, m).catch(() => undefined);
    if (u !== undefined && u.total.calls > 0) modelCalls.push(u);
  }

  const settings = await readSettings(w, i.dataConfig).catch(() => undefined);
  const dictionary = i.protection !== undefined ? await i.protection.dictionary(w).catch(() => undefined) : undefined;
  const maskedFields = {
    protectedColumns: (dictionary?.columns ?? []).map((c) => ({
      header: c.header,
      kind: c.kind,
      values: c.values,
      recordSet: c.recordSet,
    })),
    columnsAlwaysProtected: settings?.protectColumns ?? [],
    columnsNeverProtected: settings?.ignoreColumns ?? [],
    valuesNamedByThePeople: Object.entries(
      (settings?.values ?? []).reduce<Record<string, number>>((m, v) => ({ ...m, [v.kind]: (m[v.kind] ?? 0) + 1 }), {}),
    ).map(([kind, count]) => ({ kind, count })),
    knownValues: dictionary?.knownValues ?? 0,
    note: 'Counts and column names only: no masked value is in this bundle.',
  };

  const sections = { history, rules, approvals, modelCalls, maskedFields };
  const digests = {
    history: digest(history),
    rules: digest(rules),
    approvals: digest(approvals),
    modelCalls: digest(modelCalls),
    maskedFields: digest(maskedFields),
  };
  const keys = await approvalKeyring(i.dataConfig.dataRootDir, i.env);
  const generatedAt = now.toISOString();
  const signed = canonicalJson({ format: AUDITOR_BUNDLE_FORMAT, workspaceId: w.workspaceId, generatedAt, digests });
  const value = edSign(null, Buffer.from(signed, 'utf8'), createPrivateKey(keys.active.privateKeyPem)).toString('base64');
  return {
    format: AUDITOR_BUNDLE_FORMAT,
    workspaceId: w.workspaceId,
    generatedAt,
    sections,
    digests,
    signature: { algorithm: 'Ed25519', keyId: keys.active.keyId, publicKeyPem: keys.active.publicKeyPem, value },
    howToVerify: [
      'Run: node verify-auditor-bundle.mjs <bundle.json> (from XO’s scripts folder; it needs only Node 18 or later and no network).',
      'By hand: for each section, SHA-256 of its canonical JSON (keys sorted, no spaces) must equal its digest.',
      'The signature (Ed25519, base64) must verify over canonical JSON of { digests, format, generatedAt, workspaceId } with the public key given.',
      'The key id must equal the first 32 hex of SHA-256 of the public key’s SPKI DER, and match the id your operator gave you separately.',
      'In history.entries, each entry’s hash must be SHA-256 of its canonical JSON without the hash, prefixed "sha256:", and each prevHash the hash before it.',
    ],
  };
}
