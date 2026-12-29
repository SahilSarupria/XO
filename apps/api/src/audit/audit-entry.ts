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
  // ADR 0139: a list XO put right was kept in the workspace (which piece of work, never a cell)
  'source.tidied',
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
  // K2: mail and calendar read for recurring work, parties, deadlines and commitments (counts only); a proposal accepted or dismissed.
  // X1: an XO written in Studio: created, saved, deleted, signed by its author or a reviewer (publishing is xo.published)
  'xo_draft.created',
  'xo_draft.saved',
  'xo_draft.deleted',
  'xo_draft.signed',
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
  /** ADR 0100: a person settled one answer, or decided a learned rule; a model exam started, or its rule was set (ids and counts only). */
  'judgment.settled',
  'judgment.rule_decided',
  'model_exam.started',
  'model_exam.policy_set',
  /** ADR 0107: past answers that disagree with what was settled since were put right, or left (counts only). */
  'judgment.past_settled',
  /** ADR 0101: another company was asked to confirm lines, answered, and its answers were taken into the records (ids and counts only). */
  'both_sides.asked',
  'both_sides.sent',
  'both_sides.withdrawn',
  'both_sides.answered',
  'both_sides.taken',
  'both_sides.received',
  'both_sides.replied',
  'both_sides.link_changed',
  /** ADR 0102: a goal was set, changed, measured by hand or closed (ids and counts only). */
  'kept_goal.set',
  'kept_goal.changed',
  'kept_goal.measured',
  'kept_goal.closed',
  /** The daily reading found the goal's course changed (its state before and now, no figure). */
  'kept_goal.course_changed',
  /** ADR 0103: a person recorded a day somebody promised to pay by (counts only). */
  'ledger.promise_recorded',
  /** ADR 0104: a fair test started, ended or was stopped, and the way that won was put to use (ids, counts and the verdict). */
  'fair_test.started',
  'fair_test.finished',
  'fair_test.stopped',
  'fair_test.adopted',
  /** ADR 0105: XO was given a permission it earned, used it, or lost it (ids and counts; never an address or an amount). */
  'earned_trust.given',
  'earned_trust.used',
  'earned_trust.ended',
  /** ADR 0106: a proof of what is owed was made, or its link was changed or ended (ids and counts; never who it was made for). */
  'proof.made',
  'proof.link_changed',
  /** ADR 0108: a person took everything the workspace settled out, as a file (counts only). */
  'takeout.made',
  /** ADR 0109: a rate agreed was recorded or withdrawn, or a company was asked about it (ids and counts; never a rate or a name). */
  'agreement.recorded',
  'agreement.withdrawn',
  'agreement.asked',
  /** ADR 0110: a note was left for the next person, or part of what rests on somebody was handed over (ids and counts). */
  'know_how.noted',
  'know_how.handover_started',
  'know_how.handed_over',
  'know_how.handover_closed',
  /** ADR 0111: a person accepted or struck out what XO says it brought in, or closed a month of it (counts; never an amount). */
  'results.said',
  /** The month that ended has results waiting to be accepted (once a month; the number of lines). */
  'results.ready',
  'results.closed',
  /** ADR 0112: a due date was added, changed, kept (done, moved, not needed) or ended (ids; never its title). */
  'duty.added',
  'duty.changed',
  'duty.kept',
  'duty.ended',
  /** ADR 0113, 0114: a firm's method and clients, and a client letting a firm in, answering it or sending it a lesson (ids and counts). */
  'practice.started',
  'practice.client_invited',
  'practice.client_ended',
  'practice.method_changed',
  'practice.lesson_decided',
  'adviser.let_in',
  'adviser.ended',
  'adviser.offer_answered',
  'adviser.lesson_sent',
  /** ADR 0115: a person said go ahead or no to a row a rule left for them, or took it back (ids; never the reason or the row). */
  'rule.decided',
  'rule.decision_undone',
  /** ADR 0116: a paper named another account for a company; a person settled one; this business stated or dropped its own (no numbers). */
  'paid_at.changed',
  'paid_at.settled',
  'paid_at.stated',
  'paid_at.dropped',
  /** ADR 0118: another company may ask, by link; what it left for a person was answered or put aside (ids and counts; never what was asked). */
  'desk.link_made',
  'desk.link_changed',
  'desk.link_ended',
  'desk.question_left',
  'desk.answered',
  'desk.closed',
  /** ADR 0119: what this business said it would do, and what became of it (ids; never the words). */
  'own_word.said',
  'own_word.done',
  'own_word.changed',
  /** ADR 0121: what the team remembers was added to, changed or taken out, or an assistant suggested a line (ids and counts; never the words). */
  'team_memory.added',
  'team_memory.changed',
  'team_memory.removed',
  'team_memory.suggested',
  /** ADR 0125: somebody took a copy for an assistant that cannot sign in (counts; never the words). */
  'team_memory.copied',
  /** ADR 0123: using XO from an assistant was switched, a person let theirs in, or one was ended (ids and the address it returns to). */
  'inside.switched',
  'inside.let_in',
  'inside.ended',
  /** ADR 0124: XO's result was held against the one people get today, and who was right, and that it took over (ids and counts; never a value). */
  'side_by_side.started',
  'side_by_side.compared',
  'side_by_side.judged',
  'side_by_side.took_over',
  'side_by_side.stopped',
  /** ADR 0127: a finished document was kept, put right, changed or taken out (ids and counts; never its name or a figure). */
  'finished_document.kept',
  'finished_document.put_right',
  'finished_document.changed',
  'finished_document.removed',
  /** ADR 0128: work was put on the moving list, changed or taken off, or a subscription was (ids and counts; never the words or a price). */
  'moving.list_changed',
  'moving.plan_changed',
  /** ADR 0129: XO's address for email was set up, switched or taken away, and a message was answered (its kind and size; never what it said). */
  'by_mail.switched',
  'by_mail.answered',
  /** ADR 0131: a word of the business was explained or taken back, and a picture kept on the board, changed or taken off (ids only). */
  'our_word.kept',
  'our_word.removed',
  'board.changed',
  'watch.kept',
  'watch.ended',
  'watch.told',
  /** ADR 0136, 0137: a page was sent, copied, taken or kept (its kind and counts; never a word of it), and a rule for writing was answered. */
  'draft.done',
  'writing.answered',
  // ADR 0139, 0140: a piece of work on a list was taken or kept; what is done to every file of a shape (ids and counts only)
  'list_job.used',
  'list_recipe.kept',
  'list_recipe.ran',
  'list_recipe.ended',
  // ADR 0144, 0145: a table made of papers was taken, kept, settled in one value or thrown away; papers came by themselves (ids and counts only)
  'papers.used',
  'papers.kept',
  'papers.settled',
  'papers.forgotten',
  'papers.came',
  // ADR 0142, 0143: a whole job was started, went on, was changed, taken as a file or ended (ids and counts only)
  'whole_job.started',
  'whole_job.went_on',
  'whole_job.changed',
  'whole_job.taken',
  'whole_job.ended',
  // ADR 0146, 0147: people were asked for something, one of them answered on their page, answers went into the list (ids and counts only)
  'gathering.started',
  'gathering.changed',
  'gathering.answered',
  'gathering.filled',
  'gathering.taken',
  'gathering.ended',
  // ADR 0148 to 0151: a plan of who goes where was made, changed, used, sent to its people, taken as a file or taken away (ids and counts only)
  'placing.made',
  'placing.changed',
  'placing.sent',
  'placing.taken',
  'placing.removed',
  // ADR 0152 to 0155: a plan that leads to a day was brought or made, changed, taken up, its people written to, one of them said how far a step is,
  // it was taken as a file, closed or taken away (ids and counts only, never a title or a name)
  'road.made',
  'road.changed',
  'road.sent',
  'road.heard',
  'road.taken',
  'road.ended',
  'road.removed',
  // ADR 0156 to 0159: options were brought to choose between, changed, decided or opened again, a colleague was asked or said what counts for them,
  // how it went was said, it was taken as a file or taken away (ids and counts only, never a name, a price or a reason)
  'choice.made',
  'choice.changed',
  'choice.decided',
  'choice.opened',
  'choice.sent',
  'choice.heard',
  'choice.went',
  'choice.taken',
  'choice.removed',
  // ADR 0160 to 0163: a sum was worked out, changed, kept as a calculator or used, its page for customers opened or closed, somebody asked there or was
  // answered, it was taken as a file or taken away (ids and counts only, never a figure, a name or an address)
  'sum.made',
  'sum.changed',
  'sum.kept',
  'sum.used',
  'sum.page_opened',
  'sum.page_closed',
  'sum.asked',
  'sum.answered',
  'sum.taken',
  'sum.removed',
  // ADR 0164 to 0167: the notes of a meeting were read, changed, kept or put behind the ones before; people were written to, said how far they are; closed or
  // taken away (ids and counts only, never a name or a line of the notes)
  'meeting.made',
  'meeting.changed',
  'meeting.joined',
  'meeting.kept',
  'meeting.sent',
  'meeting.heard',
  'meeting.ended',
  'meeting.removed',
  // ADR 0168 to 0171: a routine was read, changed, used; gone through; something was raised, answered; its link was changed, it is over or was taken away (ids and
  // counts only, never a name, an answer or a word anybody wrote)
  'routine.made',
  'routine.changed',
  'routine.kept',
  'routine.begun',
  'routine.finished',
  'routine.raised',
  'routine.answered',
  'routine.link_changed',
  'routine.ended',
  'routine.removed',
  // ADR 0172 to 0175: a tracker was made, changed, used; a line came, changed or was answered; its links were changed, its page opened or closed; it is over or was
  // taken away (ids and counts only, never a name, a value or a word anybody wrote)
  'print.read',
  'print.kept',
  'print.changed',
  'print.asked',
  'print.done',
  'print.letter',
  'print.ended',
  'print.removed',
  // ADR 0180, 0181: a pile of words was read, added to, sorted by a person, asked, answered (ids and counts only, never a word anybody wrote)
  'voices.read',
  'voices.added',
  'voices.kept',
  'voices.sorted',
  'voices.asked',
  'voices.answered',
  'voices.ended',
  'voices.removed',
  'track.made',
  'track.changed',
  'track.kept',
  'track.added',
  'track.moved',
  'track.told',
  'track.door',
  'track.link_changed',
  'track.ended',
  'track.removed',
  /** ADR 0130: apps plugged in by their connector's address: how, and how many look-ups; never the address, a key or an answer. */
  'app.connected',
  'app.signed_in',
  'app.changed',
  'app.removed',
  /** ADR 0120: a person said why a company went quiet (the kind of reason; never the words). */
  'quiet.explained',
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
