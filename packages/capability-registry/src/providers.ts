/**
 * ADR 0092 — who implements which capability, how XO reaches them, and how far each implementation has been proved.
 *
 * `implemented` means this build can do it; `planned` means the contract is known and nothing here does it yet (a person is told
 * what it would take). A declared integration (any HTTPS JSON API a manager describes) implements every external contract, so a
 * business is not waiting on XO to write an adapter for its own system; named vendors are listed as planned until an adapter for
 * them exists and has been proved.
 */
import { CATALOGUE } from './catalogue.js';
import type { Provider, ProviderBinding, Requirement } from './types.js';

const b = (
  capability: string,
  requires: Requirement,
  evidence: ProviderBinding['evidence'] = 'fake_server',
  scopes?: readonly string[],
): ProviderBinding => ({ capability, status: 'implemented', requires, evidence, ...(scopes !== undefined ? { scopes } : {}) });
const planned = (capability: string, scopes?: readonly string[]): ProviderBinding => ({
  capability,
  status: 'planned',
  requires: { kind: 'always' },
  evidence: 'none',
  ...(scopes !== undefined ? { scopes } : {}),
});
const ALWAYS: Requirement = { kind: 'always' };

/** Contracts only another system can fulfil: a declared integration implements each of them. */
export const EXTERNAL_CAPABILITIES: readonly string[] = CATALOGUE.filter(
  (c) =>
    ['records', 'finance'].includes(c.family) ||
    [
      'documents.file.find',
      'documents.file.create',
      'documents.signature.request',
      'communication.text.send',
      // C4: a chat app (Slack, Teams) posts through its own API, not only through a channel's incoming webhook
      'communication.chat.post',
      // G2g: and finds a message it posted, to read it back
      'communication.chat.find',
    ].includes(c.id),
).map((c) => c.id);

export const PROVIDERS: readonly Provider[] = [
  {
    id: 'xo',
    name: 'XO',
    via: 'xo',
    system: 'native',
    connect: 'Nothing to connect: XO does these itself, over the workspace’s own lists and files.',
    bindings: [
      ...[
        'data.list.read',
        'data.rows.lookup',
        'data.rows.filter',
        'data.rows.compute',
        'data.rows.group',
        'data.rows.dedupe',
        'documents.file.match',
        'documents.file.archive',
        'monitoring.report.write',
        'monitoring.threshold.watch',
        'orchestration.schedule.run',
        'orchestration.event.new_documents',
        'people.approval.request',
        'people.escalation.raise',
      ].map((c) => b(c, ALWAYS, 'production')),
      ...['documents.file.extract', 'decisions.rows.classify', 'decisions.rows.summarise', 'decisions.rows.draft'].map((c) =>
        b(c, { kind: 'model' }),
      ),
      b('communication.alert.send', { kind: 'members' }),
      // the engine can wait; plans cannot say so yet
      planned('orchestration.wait.timer'),
    ],
  },
  {
    id: 'google_workspace',
    name: 'Gmail and Google Drive',
    via: 'mail',
    system: 'email',
    connect: 'Sign in with Google where a workflow sends email, or under Sources to read a mailbox or a Drive folder.',
    bindings: [
      b('communication.email.send', { kind: 'mail_sending', provider: 'google' }, 'fake_server', ['gmail.send']),
      b('communication.email.read', { kind: 'mailbox', provider: 'google' }, 'fake_server', ['gmail.readonly']),
      planned('documents.file.find', ['drive.readonly']),
    ],
  },
  {
    id: 'microsoft_365',
    name: 'Outlook and OneDrive (Microsoft 365)',
    via: 'mail',
    system: 'email',
    connect: 'Sign in with Microsoft where a workflow sends email, or under Sources to read a mailbox or a OneDrive folder.',
    bindings: [
      b('communication.email.send', { kind: 'mail_sending', provider: 'microsoft' }, 'fake_server', ['Mail.Send']),
      b('communication.email.read', { kind: 'mailbox', provider: 'microsoft' }, 'fake_server', ['Mail.Read']),
      planned('documents.file.find', ['Files.Read']),
    ],
  },
  {
    id: 'smtp',
    name: 'Any mail server (SMTP and IMAP)',
    via: 'mail',
    system: 'email',
    connect: 'Add the server’s address and a password where a workflow sends email, or an IMAP mailbox under Sources.',
    bindings: [
      b('communication.email.send', { kind: 'mail_sending', provider: 'smtp' }),
      b('communication.email.read', { kind: 'mailbox', provider: 'imap' }),
    ],
  },
  {
    id: 'webhook',
    name: 'A webhook another system listens on',
    via: 'destination',
    system: 'webhook',
    connect: 'A manager adds a destination (its https address) under Settings → Destinations.',
    bindings: [b('communication.webhook.post', { kind: 'destination', destination: 'webhook' })],
  },
  {
    id: 'chat',
    name: 'A chat channel (incoming webhook)',
    via: 'destination',
    system: 'chat',
    connect: 'A manager adds the channel’s incoming-webhook address under Settings → Destinations.',
    bindings: [b('communication.chat.post', { kind: 'destination', destination: 'chat' })],
  },
  {
    id: 'integration',
    name: 'Your own system (a declared integration)',
    via: 'integration',
    system: 'any',
    connect: 'A manager declares it once under Settings → Your systems, and XO checks each thing it does before using it.',
    bindings: EXTERNAL_CAPABILITIES.map((c) => b(c, { kind: 'integration' })),
  },
  // ---- C4: named systems XO knows the API of (connector recipes): connecting one makes a declared integration
  recipe('google_sheets', 'Google Sheets', 'documents', ['records.record.create', 'records.record.find']),
  recipe('zoho_crm', 'Zoho CRM', 'crm', ['records.record.find', 'records.record.create', 'records.record.update']),
  recipe('zoho_books', 'Zoho Books', 'accounting', [
    'finance.bill.find',
    'finance.bill.create',
    'finance.bill.void',
    'finance.payment.verify',
  ]),
  recipe('tally', 'Tally', 'accounting', ['finance.bill.find', 'finance.payment.verify']),
  recipe('whatsapp_business', 'WhatsApp Business', 'messaging', ['communication.text.send']),
  recipe('razorpay', 'Razorpay', 'payments', ['finance.payment.verify', 'finance.refund.initiate', 'finance.payment.initiate']),
  recipe('hubspot', 'HubSpot', 'crm', ['records.record.find', 'records.record.create', 'records.record.update']),
  recipe('salesforce', 'Salesforce', 'crm', [
    'records.record.find',
    'records.record.create',
    'records.record.update',
    'records.record.delete',
  ]),
  recipe('quickbooks', 'QuickBooks Online', 'accounting', ['finance.bill.find', 'finance.bill.create', 'finance.payment.verify']),
  recipe('slack', 'Slack', 'chat', ['communication.chat.post', 'communication.chat.find']),
  recipe('microsoft_teams', 'Microsoft Teams', 'chat', ['communication.chat.post', 'communication.chat.find']),
  // ---- named systems: contracts known, no recipe yet (a declared integration reaches them today if they have an HTTPS API)
  vendor('xero', 'Xero', 'accounting', ['finance.bill.find', 'finance.bill.create', 'finance.bill.void', 'finance.payment.verify']),
  vendor('stripe', 'Stripe', 'payments', ['finance.payment.verify', 'finance.refund.initiate', 'finance.payment.initiate']),
  vendor('docusign', 'DocuSign', 'signing', ['documents.signature.request']),
  vendor('twilio', 'Twilio (SMS and WhatsApp)', 'messaging', ['communication.text.send']),
];

/** C4: a named system with a connector recipe: available until connected; once connected, its integration does the work. */
function recipe(id: string, name: string, system: Provider['system'], capabilities: readonly string[]): Provider {
  return {
    id,
    name,
    via: 'recipe',
    system,
    connect: `Connect ${name} under Settings → Your systems: XO sets up what it can do there, and a manager checks each before it is used.`,
    bindings: capabilities.map((c) => b(c, { kind: 'recipe', recipe: id })),
  };
}

function vendor(id: string, name: string, system: Provider['system'], capabilities: readonly string[]): Provider {
  return {
    id,
    name,
    via: 'vendor',
    system,
    connect: `No ${name} adapter is built yet. If ${name} offers an HTTPS API, a manager can declare it as an integration today.`,
    bindings: capabilities.map((c) => planned(c)),
  };
}

export const providerById = (id: string): Provider | undefined => PROVIDERS.find((p) => p.id === id);
