/**
 * One email a person approved, through the workspace's own connection, with the adapter workflows use: the workspace's recipient
 * policy (confirmed contacts, its rules, and the addresses the caller's own record allows), do-not-contact, caps and pacing, and a
 * Message-ID fixed by the dispatch key, so a repeat of the same send is recognised.
 */
import type { AdapterCredential, AdapterInvokeResult } from '@xo/adapters';
import { ConnectorError, CredentialError } from '@xo/connectors';
import type { AuditService } from '../audit/audit-service.js';
import { loadCredentialsConfig, workspaceBroker } from '../credentials/credentials.js';
import { suppressedContacts } from '../protection/data-requests.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import { workspaceAttachmentStore } from './attachments.js';
import { confirmedContactEmails } from './confirmed-contacts.js';
import { createMailAdapter } from './mail-adapter.js';
import { readRecipientRules } from './recipient-rules.js';
import { sendLedgerDir } from './send-ledger.js';

export interface GovernedSendContext {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly audit?: AuditService;
  /** Tests point the mail adapter at fake servers. */
  readonly endpoints?: Parameters<typeof createMailAdapter>[0]['endpoints'];
}

export async function sendGoverned(
  ctx: GovernedSendContext,
  m: {
    readonly credentialId: string;
    readonly capabilityId: string;
    readonly purpose: string;
    readonly dispatchKey: string;
    readonly to: readonly string[];
    readonly subject: string;
    readonly body: string;
    /** The Message-ID of the email this one answers. */
    readonly inReplyTo?: string;
    /** Addresses the record this email is about allows, besides the workspace's own. */
    readonly alsoAllowed: readonly string[];
  },
): Promise<AdapterInvokeResult> {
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
        confirmed: new Set([...confirmed, ...m.alsoAllowed.map((x) => x.toLowerCase())]),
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
          m.credentialId,
          { ...(need?.scopes !== undefined ? { scopes: need.scopes } : {}), purpose: m.purpose },
          fn,
        );
      } catch (e) {
        if (e instanceof CredentialError) throw new ConnectorError('DENIED', `the connection cannot be used: ${e.message}`, 'none');
        throw e;
      }
    },
  };
  return adapter.invoke({
    capabilityId: m.capabilityId,
    dispatchKey: m.dispatchKey,
    input: { to: [...m.to], subject: m.subject, body: m.body, ...(m.inReplyTo !== undefined ? { inReplyTo: m.inReplyTo } : {}) },
    credential,
  });
}
