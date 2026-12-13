/**
 * Sending chasers for real (the pilot's assisted and live phases). A person approves a batch of drafts; XO sends each one through
 * the workspace's email connection with the same governed adapter workflows use (recipient policy, limits, a Message-ID fixed by the
 * draft, so a retry can be recognised), and records what happened in the case.
 *
 * What keeps a wrong email from going out:
 * - **Off until switched on.** A ledger sends nothing until a manager switches sending on and names the connection; anyone who may
 *   work on the ledger can switch it off, and a batch stops at the next draft.
 * - **Still true at send time.** Each draft is checked against the ledger just before it goes: the same items, the same amounts,
 *   still owed and overdue. A payment that arrived after drafting stops the chaser.
 * - **Only the case's contacts.** Recipients come from the follow-up policy's contacts for that party, and the workspace's recipient
 *   policy (confirmed contacts and rules) must allow them too.
 * - **Never twice.** A `chaser.send_started` is written before the send. A draft with a send in doubt is never sent again by XO: a
 *   person looks in the Sent folder and records what happened.
 */
import { sendLedgerDir } from '../email/send-ledger.js';
import { suppressedContacts } from '../protection/data-requests.js';
import type { AdapterCredential } from '@xo/adapters';
import { ConnectorError, CredentialError } from '@xo/connectors';
import { caseViews, draftStillTrue, ledgerState, letterStillTrue, type CaseEvent, type FollowUpPolicy } from '@xo/ledger';
import type { AuditService } from '../audit/audit-service.js';
import { workspaceBroker, loadCredentialsConfig } from '../credentials/credentials.js';
import { confirmedContactEmails } from '../email/confirmed-contacts.js';
import { workspaceAttachmentStore } from '../email/attachments.js';
import { createMailAdapter } from '../email/mail-adapter.js';
import { readRecipientRules } from '../email/recipient-rules.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { FsLedgerStore, LedgerDefinition } from './store.js';

export interface SendingSetting {
  readonly state: 'on' | 'off';
  /** The email connection chasers go out through. */
  readonly credentialId?: string;
  readonly changedBy: string;
  readonly changedAt: string;
}

export type SendOutcome =
  | { readonly draftId: string; readonly outcome: 'sent'; readonly messageId: string }
  | { readonly draftId: string; readonly outcome: 'skipped' | 'failed' | 'uncertain' | 'stopped'; readonly why: string };

export interface SendContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
  readonly by: string;
  /** Tests point the mail adapter at fake servers. */
  readonly endpoints?: Parameters<typeof createMailAdapter>[0]['endpoints'];
}

/** Sends the approved drafts, one at a time, re-reading the ledger and the sending switch before each. */
export async function sendChasers(
  ctx: SendContext,
  store: FsLedgerStore,
  ledgerId: string,
  approved: readonly { readonly caseId: string; readonly draftId: string }[],
): Promise<SendOutcome[]> {
  const out: SendOutcome[] = [];
  for (const a of approved) {
    const d = await store.get(ledgerId);
    const followUp = d?.followUp;
    const sending = d?.sending;
    if (d === undefined || followUp === undefined) throw new Error('the ledger has no follow-up policy');
    if (sending?.state !== 'on' || sending.credentialId === undefined) {
      out.push({ draftId: a.draftId, outcome: 'stopped', why: 'sending is switched off for this ledger' });
      continue;
    }
    out.push(await sendOne(ctx, store, d, followUp, sending.credentialId, a));
  }
  return out;
}

async function sendOne(
  ctx: SendContext,
  store: FsLedgerStore,
  d: LedgerDefinition,
  followUp: FollowUpPolicy,
  credentialId: string,
  a: { readonly caseId: string; readonly draftId: string },
): Promise<SendOutcome> {
  const at = new Date().toISOString();
  // 1. Under the ledger's lock: is this draft still the right thing to send? If so, say a send has started.
  type Checked = { readonly why: string } | { readonly draft: Extract<CaseEvent, { type: 'chaser.drafted' }> };
  const checked = await store.appendCases<Checked>(d.ledgerId, (ledger, cases) => {
    const draft = cases.find(
      (e): e is Extract<CaseEvent, { type: 'chaser.drafted' }> =>
        e.type === 'chaser.drafted' && e.caseId === a.caseId && e.draftId === a.draftId,
    );
    if (draft === undefined) return { events: [], result: { why: 'no such draft' } };
    const st = ledgerState(ledger, d.policy, at.slice(0, 10));
    const c = caseViews(cases, st, followUp, at.slice(0, 10)).find((x) => x.caseId === a.caseId);
    if (c === undefined) return { events: [], result: { why: 'no such case' } };
    if (cases.some((e) => e.type === 'chaser.sent' && e.draftId === a.draftId))
      return { events: [], result: { why: 'this draft was already sent' } };
    if (c.inDoubt.includes(a.draftId))
      return { events: [], result: { why: 'a send of this draft is in doubt: a person checks the Sent folder first' } };
    if (c.status === 'resolved' || c.status === 'disputed' || c.status === 'escalated')
      return { events: [], result: { why: `the case is ${c.status}` } };
    // a query letter is checked against the case's latest reconciliation; a chaser against the ledger
    const still = draft.lines !== undefined ? letterStillTrue(draft, c) : draftStillTrue(draft, st);
    if (!still.ok) return { events: [], result: { why: `the draft is out of date (${still.why}); draft it again` } };
    const contacts = Object.entries(followUp.contacts).find(([p]) => p.toUpperCase() === c.party.toUpperCase())?.[1] ?? [];
    if (draft.to.length === 0 || !draft.to.every((t) => contacts.some((x) => x.toLowerCase() === t.toLowerCase())))
      return { events: [], result: { why: 'a recipient is not one of the case’s contacts' } };
    const started: CaseEvent = { type: 'chaser.send_started', at, caseId: a.caseId, draftId: a.draftId, by: ctx.by };
    return { events: [started], result: { draft } };
  });
  if ('why' in checked) return { draftId: a.draftId, outcome: 'skipped', why: checked.why };
  const draft = checked.draft;

  // 2. The send, through the governed email adapter: recipient policy (confirmed contacts, rules and this ledger's contacts),
  //    limits, and the Message-ID fixed by the draft id.
  const adapter = createMailAdapter({
    env: ctx.env,
    attachments: workspaceAttachmentStore(ctx.workspace, ctx.dataConfig),
    ledgerDir: sendLedgerDir(ctx.dataConfig.dataRootDir, ctx.workspace.workspaceId),
    suppressed: () => suppressedContacts(ctx.workspace, ctx.dataConfig),
    recipientPolicy: async () => {
      const rules = await readRecipientRules(ctx.workspace, ctx.dataConfig);
      const confirmed = await confirmedContactEmails(
        ctx.workspace,
        ctx.dataConfig,
        new FsSourceConnectionStore(ctx.workspace, ctx.dataConfig),
      );
      return {
        confirmed: new Set([
          ...confirmed,
          ...Object.values(followUp.contacts)
            .flat()
            .map((x) => x.toLowerCase()),
        ]),
        rules: { addresses: rules.addresses, domains: rules.domains },
      };
    },
    ...(ctx.endpoints !== undefined ? { endpoints: ctx.endpoints } : {}),
  });
  const credential: AdapterCredential = {
    use: async (fn, need) => {
      const config = await (ctx.dataConfig.credentials ?? (() => loadCredentialsConfig(ctx.dataConfig.dataRootDir, ctx.env)))();
      if (config === undefined)
        throw new ConnectorError('DENIED', 'connections are not configured on this instance (XO_CREDENTIALS_KEY)', 'none');
      try {
        return await workspaceBroker(ctx.workspace, ctx.dataConfig.dataRootDir, config, ctx.audit).use(
          credentialId,
          { ...(need?.scopes !== undefined ? { scopes: need.scopes } : {}), purpose: 'ledger:chaser.send' },
          fn,
        );
      } catch (e) {
        if (e instanceof CredentialError) throw new ConnectorError('DENIED', `the connection cannot be used: ${e.message}`, 'none');
        throw e;
      }
    },
  };
  const result = await adapter.invoke({
    capabilityId: 'ledger.chaser.send',
    dispatchKey: draft.draftId,
    input: { to: [...draft.to], subject: draft.subject, body: draft.body },
    credential,
  });

  // 3. What happened, in the case.
  const now = new Date().toISOString();
  if (result.kind === 'confirmed_success') {
    const messageId = String((result.output as { messageId?: unknown } | undefined)?.messageId ?? '');
    await store.appendCases(d.ledgerId, () => ({
      events: [{ type: 'chaser.sent', at: now, caseId: a.caseId, draftId: a.draftId, messageId, by: ctx.by }],
      result: undefined,
    }));
    return { draftId: a.draftId, outcome: 'sent', messageId };
  }
  if (result.kind === 'confirmed_failure_no_effect') {
    await store.appendCases(d.ledgerId, () => ({
      events: [{ type: 'chaser.send_failed', at: now, caseId: a.caseId, draftId: a.draftId, why: result.message.slice(0, 300) }],
      result: undefined,
    }));
    return { draftId: a.draftId, outcome: 'failed', why: result.message };
  }
  await store.appendCases(d.ledgerId, () => ({
    events: [{ type: 'chaser.send_uncertain', at: now, caseId: a.caseId, draftId: a.draftId, why: result.reason.slice(0, 300) }],
    result: undefined,
  }));
  return { draftId: a.draftId, outcome: 'uncertain', why: result.reason };
}
