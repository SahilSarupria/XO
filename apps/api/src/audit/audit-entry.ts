import { createHash } from 'node:crypto';

/**
 * One workspace audit entry. The log is append-only and hash-chained: every entry carries the hash of the entry
 * before it, so removing, reordering or editing any stored entry is detectable by `FsAuditLog.verify()`.
 *
 * "Tamper-evident", not "tamper-proof": someone with write access to the storage directory can rewrite the *whole*
 * chain consistently. What the chain guarantees is that a partial edit cannot go unnoticed, and (via `headHash`,
 * which an exporter can publish elsewhere) that a full rewrite is detectable against an externally held head.
 */

export const AUDIT_EVENTS = [
  'workspace.created',
  'workspace.updated',
  'member.added',
  'member.role_changed',
  'member.removed',
  /** S1-9: an invitation link was made, taken back, or used. The record names the invitation and the role, never the link or any address. */
  'invitation.created',
  'invitation.revoked',
  'invitation.accepted',
  'settings.updated',
  // S12: the retention sweep removed what was past its limit (category counts only).
  'retention.swept',
  // S3: a data principal's request (access, correction, erasure) and each step on it (request ids and counts only).
  'data-request.received',
  'data-request.searched',
  'data-request.exported',
  'data-request.corrected',
  'data-request.erased',
  'data-request.closed',
  'source.uploaded',
  'source.imported',
  // UW-3: an attachment opened from an uploaded email and stored as its own source.
  'source.extracted',
  'source.deleted',
  // UW-12a: a file read from a source connection was stored as a source; a source version stopped being current.
  'source.synced',
  'source.retired',
  'email.bounces_recorded',
  'inbound_hook.added',
  'inbound_hook.removed',
  'inbound_hook.refused',
  'inbound_hook.delivered',
  // D4: subscriptions to XO's own events (ids and counts only; never the address or the secret)
  // G4: counts only
  'workflow_design.dry_run',
  'event_subscription.added',
  'event_subscription.changed',
  'event_subscription.removed',
  'event_subscription.secret_rotated',
  'source_connection.created',
  'source_connection.synced',
  'source_connection.changed',
  'source_connection.probed',
  'source_connection.retired',
  'source_connection.role_decided',
  'source_connection.agent_paired',
  // Phase 1.2 (ADR 0069): a document schema was added; a source was read against one (ids and counts only).
  'document_schema.added',
  'document_fields.read',
  // Phase 1.3 (ADR 0070): a ledger was created or changed, a document recorded in it, matches applied, a person decided (ids and counts only).
  'ledger.created',
  'ledger.changed',
  'ledger.recorded',
  'ledger.matched',
  'ledger.decided',
  // Phase 1.4 (ADR 0071): follow-up cases opened, a chaser drafted or recorded as sent, replies linked, a person's decision on a case.
  'ledger.cases_opened',
  'ledger.chaser_drafted',
  'ledger.chaser_sent',
  'ledger.replies_linked',
  'ledger.case_decided',
  // Phase 2.3 (ADR 0073): a person adopted, dismissed or reopened an improvement suggestion (ids only).
  'ledger.suggestion_decided',
  // Phase 2.2 (ADR 0074): a new version of a ledger's dashboard (how it was made and its number only).
  'ledger.dashboard_changed',
  // E4: a pilot's baseline set (a new version), a measure people recorded, a survey answer, a recorded pilot report (ids and counts only).
  'ledger.pilot_baseline_set',
  'ledger.pilot_recorded',
  'ledger.pilot_answered',
  'ledger.pilot_report_recorded',
  'ledger.case_study_consent_recorded',
  'ledger.case_study_consent_withdrawn',
  // K2: mail and calendar read for recurring work, parties, deadlines and commitments (counts only); a proposal accepted or dismissed.
  // X1: an XO written in Studio: created, saved, deleted, signed by its author or a reviewer (publishing is xo.published)
  'xo_draft.created',
  'xo_draft.saved',
  'xo_draft.deleted',
  'xo_draft.signed',
  // X13: weight adapters for local models
  'xo_draft.adapter_added',
  'xo_draft.adapter_removed',
  // K11: an expert interview started (counts only), and its decision put into the draft
  'xo_interview.started',
  'xo_interview.applied',
  'work_signals.scanned',
  'work_signals.decided',
  // Phase 2.1 (ADR 0075): candidates composed for a goal, one approved and installed, an extension run (ids and counts only).
  'composition.proposed',
  'composition.approved',
  // ADR 0082: workflows XO constructs on the canonical engine (approvals, procedures): proposed, approved, run and decided
  'workflow_design.proposed',
  'workflow_design.approved',
  // G2j: an approval refused because the design's kind of goal is not yet released and the instance enforces its release gate
  'workflow_design.release_refused',
  'constructed_workflow.run_started',
  'constructed_workflow.start_refused',
  'constructed_workflow.decided',
  'constructed_workflow.draft_changed',
  // ADR 0089: plans built from a goal
  'workflow_design.revised',
  // G6: a design changed in words or in the editor, and a changed version approved in place of the workflow in use
  'workflow_design.edited',
  'constructed_workflow.replaced',
  'constructed_workflow.sending_changed',
  // ADR 0090
  'constructed_workflow.triggers_changed',
  'constructed_workflow.triggered',
  // ADR 0097: a person's control over constructed runs: a cancel, a retry of what failed, a decision refused because what it
  // covered changed after it was shown, and a run XO found stopped mid-step and picked up again (ids, states and counts only)
  'constructed_workflow.run_cancelled',
  'constructed_workflow.run_retried',
  'constructed_workflow.decision_refused',
  'constructed_workflow.run_interrupted',
  // G2g: a run's approved documents filed into a person's own drive, each read back (ids and counts only)
  'constructed_workflow.documents_filed',
  'destination.added',
  'destination.removed',
  // ADR 0091: what the organisation said about itself, forgot, or taught XO by approving a workflow (ids and counts only)
  'organisation.answered',
  'organisation.forgotten',
  'organisation.learned',
  // ADR 0092: declared integrations and their operations (ids and counts only, never an address or a key)
  'integration.added',
  'integration.removed',
  'integration.operation_set',
  'integration.operation_removed',
  'integration.operation_verified',
  // ADR 0093: attached applications, their upgrades and keys, and what they asked of XO (ids, versions and counts only)
  'application.attached',
  'application.detached',
  'application.synced',
  'application.upgraded',
  'application.key_rotated',
  'application.subscribed',
  'application.unsubscribed',
  'application.decided',
  'application.event_received',
  // C9: a manager's review of a contract an application defined itself, and how often XO checks an application
  'application.contract_reviewed',
  'application.sync_interval_set',
  // ADR 0093: the organisation as a private, versioned package (ids, versions and counts only)
  'organisation.exported',
  'organisation.imported',
  // ADR 0094: the organisation's own rules over what XO decides and does
  'organisation.policy_set',
  'organisation.policy_retired',
  // ADR 0094: a person tried an installed XO's decisions (ids and counts only)
  'xo.decided',
  // ADR 0095: a step on a proposal for an XO (ids, stage and the installed package id only)
  'xo_proposal.advanced',
  'extension.ran',
  // ADR 0088: the lifecycle of a workflow extension (ids, versions and counts only)
  'extension.draft.edited',
  'extension.draft.discarded',
  'extension.draft.validated',
  'extension.draft.shadowed',
  'extension.draft.approved',
  'extension.version.published',
  'extension.version.restored',
  'extension.paused',
  'extension.resumed',
  'extension.archived',
  'extension.restored',
  'extension.people.changed',
  'extension.run.cancel_requested',
  'extension.duplicated',
  'extension.created_from_template',
  'extension.template.saved',
  'extension.template.deleted',
  'ledger.chaser_not_sent',
  'ledger.chasers_sent',
  'ledger.sending_changed',
  'extension.document_decided',
  // commission reconciliation vertical (ADR 0079)
  'extension.question_decided',
  // ADR 0084: a person said XO placed a document wrongly
  'extension.document_reopened',
  'extension.relationship_decided',
  'extension.record_disputed',
  'extension.dispute_cleared',
  'extension.tolerance_decided',
  'understanding.layout_remembered',
  'understanding.layout_forgotten',
  'compilation.started',
  'capability.approved',
  'execution.created',
  'execution.test_run',
  'human_task.resolved',
  'human_task.info_requested',
  'workflow.started',
  'workflow.resumed',
  'workflow.definition_saved',
  'workflow.definition_deleted',
  'workflow.mode_changed',
  'workflow.limits_changed',
  'workflow.triggers_changed',
  'workflow.signed_off',
  'workflow.triggered',
  'workflows.paused',
  'workflows.resumed',
  'xo.published',
  'xo.installed',
  'xo.uninstalled',
  /** X3: an XO's test suite started on the workspace's model (the run id, the number of tasks and the provider; never a task or an answer). */
  'xo.suite_run_started',
  'chat.message',
  'intelligence.turn',
  'intelligence.feedback',
  /** S1-3b: one question to the Ask box. The record carries the kind of answer and counts, never the text typed or the reply. */
  'ask.answered',
  'access.denied',
  'audit.exported',
  /** UW-1: entries older than the declared retention were removed by an operator. The record states exactly what was removed. */
  'audit.purged',
  // P-1 (ADR 0061): an organization's own audit log
  'organization.created',
  'organization.domain_released',
  'organization.domain_checked',
  'organization.domain_claimed',
  // X4: the organisation's hosted registry catalogue, and the workspace's connections to hosted registries
  'registry.visibility_set',
  'registry.token_created',
  'registry.token_revoked',
  'registry.package_published',
  'hosted_registry.added',
  'hosted_registry.removed',
  'xo.fetched',
  'xo.published_to_registry',
  // X5: licenses, payments and payouts of the catalogue, and the workspace's own license orders
  'registry.license_terms_set',
  'registry.license_ordered',
  'registry.license_issued',
  'registry.license_ended',
  'registry.payment_refused',
  'registry.payout_recorded',
  'hosted_registry.license_ordered',
  'hosted_registry.license_received',
  // X6: published scores, challenges and independent re-runs (the catalogue's), and the workspace's part in them
  'registry.score_published',
  'registry.challenge_opened',
  'registry.challenge_claimed',
  'registry.challenge_decided',
  'registry.challenge_invalidated',
  'registry.verification_set',
  'xo.score_published_to_registry',
  'xo.score_challenged',
  'xo.challenge_rerun_started',
  'xo.challenge_rerun_finished',
  // X20: a catalogue's mirrors and federation peers, and a workspace's conformance check of a registry
  'registry.mirror_added',
  'registry.mirror_removed',
  'registry.mirror_synced',
  'registry.peers_set',
  // M10: partner agreements of a catalogue, and a workspace accepting one
  'registry.partner_offered',
  'registry.partner_accepted',
  'registry.partner_ended',
  // L6: the signers a catalogue vouches for, on the trust list it publishes
  'registry.signer_vouched',
  'registry.signer_revoked',
  'registry.trust_list_settings_changed',
  'hosted_registry.partner_agreement_accepted',
  'xo.partner_license_set',
  'organization.member_added',
  'organization.member_role_changed',
  'organization.member_removed',
  'organization.workspace_created',
  // P-2: invites, export, deletion requested and cancelled
  'organization.invite_created',
  'organization.exported',
  'organization.export_started',
  'organization.imported',
  'organization.deletion_requested',
  'organization.deletion_cancelled',
  // P-3: the plan changed (by an owner for a free plan, or by the billing provider's signed event)
  'organization.plan_changed',
  // O5: invoices (ids and totals only) and who they are made out to (no names or numbers)
  'organization.invoice_issued',
  'approval.delegated',
  'organization.invoice_not_issued',
  'organization.billing_details_changed',
  // S9: a workspace of the organization was erased, with its certificate of deletion (ids and counts only)
  'organization.workspace_deleted',
  'organization.workspace_adopted',
  'audit.auditor_bundle_exported',
  'database.created',
  'constructed_workflow.vote_recorded',
  'constructed_workflow.approval_policy_set',
  'approval.escalated',
  'xo.decision_overridden',
  'application.outcomes_reported',
  'organisation.policy_simulated',
  'constructed_workflow.upgraded',
  'signing_key.registered',
  'signing_key.revoked',
  // L6: catalogues' trust lists this workspace relies on
  'trust_anchor.added',
  'trust_anchor.refreshed',
  'trust_anchor.refresh_failed',
  'trust_anchor.removed',
  'approval.reminded',
  // RT8: past decisions made again with what is known now (counts only; nothing re-run or changed)
  'xo.replayed',
  // A9: a person's daily brief was sent, or their choice of it changed (identity ids and the day only)
  'daily_brief.sent',
  'daily_brief.preference_set',
  'xo.quality_dropped',
  // S4: the organization's own key was installed (or supplied again), revoked, or every data key was rotated (ids only)
  'organization.key_installed',
  'organization.key_revoked',
  'organization.keys_rotated',
  // O9: the owner let XO support in (time-boxed, for a ticket), or ended it
  'organization.support_access_granted',
  'organization.support_access_ended',
  // S8: SCIM provisioning: tokens (ids only) and the directory's changes to a provisioned user (ids and the active flag only)
  'organization.scim_token_created',
  'organization.scim_token_revoked',
  'organization.scim_user_provisioned',
  'organization.scim_user_changed',
  'organization.scim_user_deleted',
  // K9: a workspace connected or disconnected its people directory (the provider and counts only)
  'directory.connected',
  'directory.disconnected',
] as const;

export type AuditEventType = (typeof AUDIT_EVENTS)[number];

export function isAuditEventType(value: unknown): value is AuditEventType {
  return typeof value === 'string' && (AUDIT_EVENTS as readonly string[]).includes(value);
}

/** Events written to the ACCOUNT-level auth log (`auth/password/auth-log.ts`), never to a workspace log. */
export const AUTH_EVENTS = [
  'auth.account.created',
  'auth.account.disabled',
  'auth.account.enabled',
  'auth.password.login_succeeded',
  'auth.password.login_failed',
  'auth.password.throttled',
  'auth.password.setup_token_issued',
  'auth.password.reset_token_issued',
  'auth.password.set',
  'auth.password.changed',
  'auth.password.token_rejected',
] as const;
export type AuthEventType = (typeof AUTH_EVENTS)[number];

export const AUDIT_RESULTS = ['succeeded', 'failed', 'denied', 'escalated', 'approved', 'rejected'] as const;
export type AuditResult = (typeof AUDIT_RESULTS)[number];

export function isAuditResult(value: unknown): value is AuditResult {
  return typeof value === 'string' && (AUDIT_RESULTS as readonly string[]).includes(value);
}

export interface AuditActor {
  readonly identityId: string;
  /** `system` = the server itself acting (e.g. a workflow step) with no human or service credential behind it. */
  readonly kind: 'user' | 'service' | 'system';
  /** Role held in the workspace at the time of the event. */
  readonly role?: string;
  readonly displayName?: string;
}

export interface AuditTarget {
  readonly kind: string;
  readonly id: string;
  readonly label?: string;
}

/** What a caller supplies. Everything else (`seq`, time, hashes) is assigned by the log. */
export interface AuditEventInput {
  readonly event: AuditEventType | AuthEventType;
  readonly actor: AuditActor;
  readonly target?: AuditTarget;
  readonly result: AuditResult;
  /** Small, JSON-serializable context. Never secrets, never document bodies. */
  readonly detail?: Readonly<Record<string, unknown>>;
}

export interface AuditEntry extends AuditEventInput {
  readonly seq: number;
  readonly eventId: string;
  readonly workspaceId: string;
  readonly at: string;
  /** `hash` of the entry before this one; `GENESIS_HASH` for seq 1. */
  readonly prevHash: string;
  readonly hash: string;
}

export const GENESIS_HASH = 'sha256:' + '0'.repeat(64);

/** Deterministic JSON: object keys sorted recursively, `undefined` dropped. The hash input must not depend on key order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function computeEntryHash(entry: Omit<AuditEntry, 'hash'>): string {
  return `sha256:${createHash('sha256').update(canonicalJson(entry)).digest('hex')}`;
}

export interface AuditVerification {
  readonly ok: boolean;
  readonly entries: number;
  readonly headHash: string;
  /** First problem found, if any. */
  readonly brokenAt?: {
    readonly seq: number;
    readonly reason:
      | 'missing_entry'
      | 'bad_hash'
      | 'bad_link'
      | 'bad_sequence'
      | 'unreadable'
      /** UW-1: the chain is shorter than an external anchor (its tail was removed). */
      | 'anchor_truncated'
      /** UW-1: the entry at an anchored seq differs from the anchored hash (the chain was rewritten). */
      | 'anchor_mismatch'
      /** UW-1: the external anchors could not be read, so a rewrite cannot be ruled out. */
      | 'anchor_unreadable'
      /** UW-1: an anchor shows a purge removed an entry that was not older than the purge's cutoff. */
      | 'anchor_purge_too_recent'
      /** UW-1: anchors exist, but none covers the purge record, so the purge cannot be told apart from a forged one. */
      | 'anchor_unattested_purge'
      /** UW-1: the purge pointer and the purge record disagree, or the record breaks the retention it states. */
      | 'bad_purge';
  };
  /** UW-1: entries up to and including this seq were removed by a recorded purge (`audit.purged`). */
  readonly purgedThroughSeq?: number;
  /** UW-1: comparison against external anchors. Absent when anchoring is not configured (`XO_AUDIT_ANCHOR_DIR`). */
  readonly anchoring?: { readonly checked: number; readonly highestAnchoredSeq: number };
}
