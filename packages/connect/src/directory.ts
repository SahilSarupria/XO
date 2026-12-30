/**
 * Phase 1.1 (ADR 0068) — the XO Connect directory: every outside system XO talks to, in one place, in the words a person uses.
 *
 * XO Connect is where a person sees what XO can reach, what is connected, and what XO will and will not do there. Every connector
 * the product uses is listed here — documents XO reads, mailboxes XO reads, the ways XO sends mail, and the systems a workflow step
 * can act on — and a test fails when a new kind of connection, mailbox protocol, sign-in capability or workflow connector is added
 * without an entry. The entries are static facts; whether each is available is decided per instance (`directoryAvailability`).
 */

export type ConnectorCategory = 'documents' | 'mail_in' | 'mail_out' | 'actions' | 'people';
export type ConnectWith = 'server_folder' | 'computer_agent' | 'sign_in' | 'password' | 'workflow_setting' | 'upload';

/** What the instance must have for an entry to be usable. */
export type ConnectorRequirement =
  'source_folder_roots' | 'credentials_key' | 'oauth_client_microsoft' | 'oauth_client_google' | 'operator_enabled';

/** How the entry is set up in XO. */
export type ConnectorSetup =
  | { readonly via: 'source_connection'; readonly kind: string; readonly protocol?: string }
  | { readonly via: 'email_sending'; readonly provider: string }
  | { readonly via: 'workflow_binding'; readonly kind: string }
  | { readonly via: 'people_directory'; readonly provider: 'google' | 'microsoft' }
  /** G2g: a sign-in a workflow's approved documents are filed through, into the person's own drive. */
  | { readonly via: 'drive_filing'; readonly provider: 'google' | 'microsoft' }
  | { readonly via: 'upload' };

export interface DirectoryEntry {
  /** Stable id: `<category>.<name>`. */
  readonly id: string;
  readonly name: string;
  readonly category: ConnectorCategory;
  /** XO reads from it, or acts on it. */
  readonly direction: 'reads' | 'acts';
  readonly connectWith: ConnectWith;
  /** What XO does there, in one sentence. */
  readonly does: string;
  /** What XO never does there, in one sentence. */
  readonly never: string;
  /** The capability a sign-in or password must carry. */
  readonly capability?: string;
  /** A sign-in provider (Microsoft or Google), or the password provider. */
  readonly provider?: string;
  readonly setup: ConnectorSetup;
  readonly requires: readonly ConnectorRequirement[];
  /** Examples a person would recognise. */
  readonly examples?: readonly string[];
}

const e = (x: DirectoryEntry): DirectoryEntry => Object.freeze({ ...x, requires: Object.freeze([...x.requires]) });

export const CONNECTOR_DIRECTORY: readonly DirectoryEntry[] = Object.freeze([
  // ---- documents XO reads ----
  e({
    id: 'documents.upload',
    name: 'Files you upload',
    category: 'documents',
    direction: 'reads',
    connectWith: 'upload',
    does: 'Reads the files you add, through the same checks as every other source.',
    never: 'Keeps a file the checks refuse.',
    setup: { via: 'upload' },
    requires: [],
  }),
  e({
    id: 'documents.server_folder',
    name: 'Folder on the XO server',
    category: 'documents',
    direction: 'reads',
    connectWith: 'server_folder',
    does: 'Reads the supported files in a folder the operator approved, and notices new and changed ones.',
    never: 'Writes, moves or deletes anything in the folder, or follows a link out of it.',
    setup: { via: 'source_connection', kind: 'local_folder' },
    requires: ['source_folder_roots'],
  }),
  e({
    id: 'documents.computer_folder',
    name: 'Folder on your computer',
    category: 'documents',
    direction: 'reads',
    connectWith: 'computer_agent',
    does: 'The XO agent on your computer sends the files of the folder you choose, including ones you download there by hand.',
    never: 'Reads anything outside the folder you chose.',
    setup: { via: 'source_connection', kind: 'agent_folder' },
    requires: [],
    examples: ['a Downloads\\Statements folder', 'a shared office drive mapped on the computer'],
  }),
  e({
    id: 'documents.microsoft_drive',
    name: 'OneDrive or SharePoint',
    category: 'documents',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'files.read',
    does: 'Reads the files of the folder you choose, through your Microsoft sign-in.',
    never: 'Changes, shares or deletes a file.',
    setup: { via: 'source_connection', kind: 'microsoft_drive' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
  }),
  e({
    id: 'documents.google_drive',
    name: 'Google Drive',
    category: 'documents',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'files.read',
    does: 'Reads the files of the folder you choose, through your Google sign-in.',
    never: 'Changes, shares or deletes a file.',
    setup: { via: 'source_connection', kind: 'google_drive' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  e({
    id: 'documents.google_forms',
    name: 'Google Forms',
    category: 'documents',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'forms.read',
    does: 'Reads the answers people gave to the Google Forms in the Drive folder you choose, one row per response (K14).',
    never: 'Changes a form, its questions or its answers.',
    setup: { via: 'source_connection', kind: 'google_drive' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  // ---- G2g: drives a workflow files its approved documents into ----
  e({
    id: 'documents.google_drive_filing',
    name: 'Filing into Google Drive',
    category: 'documents',
    direction: 'acts',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'files.write',
    does: 'Files the documents a workflow works on into folders XO makes in your Google Drive, after a person approves which go where, and reads each one back.',
    never: 'Sees, changes, shares or deletes anything in the drive it did not make.',
    setup: { via: 'drive_filing', provider: 'google' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  e({
    id: 'documents.onedrive_filing',
    name: 'Filing into OneDrive',
    category: 'documents',
    direction: 'acts',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'files.write',
    does: 'Files the documents a workflow works on into folders in your own OneDrive, after a person approves which go where, and reads each one back.',
    never: 'Changes, shares or deletes a file it did not file, or reaches a SharePoint library or anyone else’s drive.',
    setup: { via: 'drive_filing', provider: 'microsoft' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
  }),
  // ---- mailboxes XO reads ----
  e({
    id: 'mail_in.imap',
    name: 'Any mailbox (IMAP)',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'password',
    provider: 'imap',
    capability: 'message.read',
    does: 'Reads the messages and attachments of the folders you choose, from the date you choose, as they arrive.',
    never: 'Sends, marks as read, moves or deletes a message.',
    setup: { via: 'source_connection', kind: 'mailbox', protocol: 'imap' },
    requires: ['credentials_key'],
    examples: ['Rediffmail Pro', 'a company domain', 'Zoho Mail', 'Yahoo Mail'],
  }),
  e({
    id: 'mail_in.pop3',
    name: 'Mailbox that offers only POP3',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'password',
    provider: 'pop3',
    capability: 'message.read',
    does: 'Reads the messages and attachments of the inbox, from the date you choose, leaving every message on the server.',
    never: 'Deletes a message (POP3 can; XO never asks it to).',
    setup: { via: 'source_connection', kind: 'mailbox', protocol: 'pop3' },
    requires: ['credentials_key'],
    examples: ['free Rediffmail'],
  }),
  e({
    id: 'mail_in.microsoft',
    name: 'Outlook, Hotmail or Microsoft 365 mailbox',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'mail.read',
    does: 'Reads the messages and attachments of the folders you choose, through your Microsoft sign-in.',
    never: 'Sends, flags, moves or deletes a message.',
    setup: { via: 'source_connection', kind: 'mailbox', protocol: 'microsoft_graph' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
    examples: ['hotmail.com', 'outlook.com', 'a Microsoft 365 work address'],
  }),
  e({
    id: 'mail_in.gmail',
    name: 'Gmail or Google Workspace mailbox',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'mail.read',
    does: 'Reads the messages and attachments with the labels you choose, through your Google sign-in.',
    never: 'Sends, labels, archives or deletes a message.',
    setup: { via: 'source_connection', kind: 'mailbox', protocol: 'gmail_api' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  // ---- calendars XO reads (K2): recurring work, who it involves, and the dates in it ----
  e({
    id: 'mail_in.calendar_microsoft',
    name: 'Outlook or Microsoft 365 calendar',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'calendar.read',
    does: 'Reads the events of the calendars you choose (what they are called, when they repeat, who is invited), through your Microsoft sign-in.',
    never: 'Accepts, declines, creates, moves or deletes an event.',
    setup: { via: 'source_connection', kind: 'calendar', protocol: 'microsoft_graph' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
  }),
  e({
    id: 'mail_in.calendar_google',
    name: 'Google calendar',
    category: 'mail_in',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'calendar.read',
    does: 'Reads the events of the calendars you choose (what they are called, when they repeat, who is invited), through your Google sign-in.',
    never: 'Accepts, declines, creates, moves or deletes an event.',
    setup: { via: 'source_connection', kind: 'calendar', protocol: 'google_calendar' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  // ---- people (K9): who leads which team, so an approval reaches the person its rule means ----
  e({
    id: 'people.google_workspace',
    name: 'Google Workspace directory',
    category: 'people',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'directory.read',
    does: 'Reads who works here, their title, team and manager, through a Workspace administrator’s Google sign-in.',
    never: 'Changes a user, reads a mailbox or a calendar, or keeps an account that is suspended.',
    setup: { via: 'people_directory', provider: 'google' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  e({
    id: 'people.microsoft_entra',
    name: 'Microsoft Entra ID directory',
    category: 'people',
    direction: 'reads',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'directory.read',
    does: 'Reads who works here, their title, team and manager, and whether the people others report to are out of office.',
    never: 'Changes a user, or reads a message or a calendar event: only free and busy.',
    setup: { via: 'people_directory', provider: 'microsoft' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
  }),
  // ---- sending mail ----
  e({
    id: 'mail_out.smtp',
    name: 'Send through your mail server (SMTP)',
    category: 'mail_out',
    direction: 'acts',
    connectWith: 'password',
    provider: 'smtp',
    capability: 'message.send',
    does: 'Sends the messages a workflow drafts, after the approval the workflow asks for, from your own address.',
    never: 'Sends a message nobody approved where approval is required, or to a recipient the policy refuses.',
    setup: { via: 'email_sending', provider: 'smtp' },
    requires: ['credentials_key'],
  }),
  e({
    id: 'mail_out.microsoft',
    name: 'Send from Outlook or Microsoft 365',
    category: 'mail_out',
    direction: 'acts',
    connectWith: 'sign_in',
    provider: 'microsoft',
    capability: 'message.send',
    does: 'Sends the messages a workflow drafts, from your own address, and finds an earlier send before retrying one.',
    never: 'Reads your other mail to send (finding an earlier send uses its own, narrower permission).',
    setup: { via: 'email_sending', provider: 'microsoft' },
    requires: ['credentials_key', 'oauth_client_microsoft'],
  }),
  e({
    id: 'mail_out.gmail',
    name: 'Send from Gmail',
    category: 'mail_out',
    direction: 'acts',
    connectWith: 'sign_in',
    provider: 'google',
    capability: 'message.send',
    does: 'Sends the messages a workflow drafts, from your own address, and finds an earlier send before retrying one.',
    never: 'Reads your other mail to send (finding an earlier send uses its own, narrower permission).',
    setup: { via: 'email_sending', provider: 'google' },
    requires: ['credentials_key', 'oauth_client_google'],
  }),
  // ---- systems a workflow step acts on (set up by the operator, per workflow) ----
  e({
    id: 'actions.http',
    name: 'A web service (HTTPS)',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Calls the address a workflow step names, on the hosts its allowlist names, with the limits it sets.',
    never: 'Reaches a host off the allowlist or the instance’s own network.',
    setup: { via: 'workflow_binding', kind: 'http' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.webhook',
    name: 'A webhook',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Posts a signed notice to the address a workflow step names.',
    never: 'Posts to an address off the allowlist.',
    setup: { via: 'workflow_binding', kind: 'webhook_out' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.slack_webhook',
    name: 'A Slack channel (incoming webhook)',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Posts a message to the channel the webhook belongs to.',
    never: 'Reads the channel.',
    setup: { via: 'workflow_binding', kind: 'slack_webhook' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.email_step',
    name: 'An email step (SMTP)',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Sends the message a workflow step composes, through the server the operator set up.',
    never: 'Sends to a recipient the policy refuses.',
    setup: { via: 'workflow_binding', kind: 'smtp' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.database',
    name: 'A database (read only)',
    category: 'actions',
    direction: 'reads',
    connectWith: 'workflow_setting',
    does: 'Runs the read-only queries a workflow step names.',
    never: 'Writes to the database.',
    setup: { via: 'workflow_binding', kind: 'database' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.file',
    name: 'Files the workflow writes',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Writes a workflow’s output files inside the directory the operator confined it to.',
    never: 'Writes outside that directory.',
    setup: { via: 'workflow_binding', kind: 'file' },
    requires: ['operator_enabled'],
  }),
  e({
    id: 'actions.mcp',
    name: 'A tool server (MCP)',
    category: 'actions',
    direction: 'acts',
    connectWith: 'workflow_setting',
    does: 'Calls the tools a workflow step names on a tool server the operator added.',
    never: 'Calls a tool the step does not name.',
    setup: { via: 'workflow_binding', kind: 'mcp' },
    requires: ['operator_enabled'],
  }),
] as DirectoryEntry[]);

/** What the instance has, for deciding availability. Booleans only: no setting value is ever passed in. */
export interface InstanceConnectFacts {
  readonly sourceFolderRoots: boolean;
  readonly credentialsKey: boolean;
  readonly oauthClients: { readonly microsoft: boolean; readonly google: boolean };
}

export type DirectoryAvailability =
  { readonly available: true } | { readonly available: false; readonly missing: readonly ConnectorRequirement[] };

export function directoryAvailability(entry: DirectoryEntry, facts: InstanceConnectFacts): DirectoryAvailability {
  const has: Record<ConnectorRequirement, boolean> = {
    source_folder_roots: facts.sourceFolderRoots,
    credentials_key: facts.credentialsKey,
    oauth_client_microsoft: facts.oauthClients.microsoft,
    oauth_client_google: facts.oauthClients.google,
    // Workflow connectors are set up by the operator per workflow; the directory lists them so a person knows they exist.
    operator_enabled: true,
  };
  const missing = entry.requires.filter((r) => !has[r]);
  return missing.length === 0 ? { available: true } : { available: false, missing };
}

/** Plain words for a missing requirement, for the person who cannot use an entry yet. */
export const REQUIREMENT_TEXT: Readonly<Record<ConnectorRequirement, string>> = {
  source_folder_roots: 'The operator has not approved any folder on the server.',
  credentials_key: 'Connections are not set up on this XO yet.',
  oauth_client_microsoft: 'Microsoft sign-in is not set up on this XO yet.',
  oauth_client_google: 'Google sign-in is not set up on this XO yet.',
  operator_enabled: 'The operator sets this up for a workflow.',
};
