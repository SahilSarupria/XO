/**
 * How to connect a mailbox, from its address (and, for a company's own domain, where its mail is delivered). People know their
 * address, not their server: XO suggests the protocol, the server and the way to sign in, and says what the person may have to
 * switch on first. Every suggestion can be overridden.
 *
 * Settings change: these were checked in November 2026. Outlook.com and Hotmail stopped accepting passwords from other mail
 * apps in September 2024, so they are read through Microsoft Graph with a sign-in. Free Rediffmail offers POP3 only; IMAP is part of
 * Rediffmail Pro.
 */
import type { MailboxProtocol } from './source-connections/mailboxes.js';

export interface MailProviderSuggestion {
  /** Who runs the mailbox, in words. */
  readonly provider: string;
  readonly protocol: MailboxProtocol;
  /** How the person signs in: their mailbox password (IMAP, POP3), or a sign-in with the provider (an API). */
  readonly signIn: 'password' | 'google' | 'microsoft';
  readonly host?: string;
  readonly port?: number;
  /** Things the person may need to do first, or know. */
  readonly notes: readonly string[];
  /** `known` when the address's domain is a known service; `mail_records` when worked out from the domain's mail records. */
  readonly basis: 'known' | 'mail_records' | 'unknown';
}

const MICROSOFT_CONSUMER = ['hotmail.com', 'hotmail.co.uk', 'hotmail.in', 'outlook.com', 'outlook.in', 'live.com', 'live.in', 'msn.com'];
const GOOGLE_CONSUMER = ['gmail.com', 'googlemail.com'];
const REDIFF_FREE = ['rediffmail.com', 'rediff.com'];
const REDIFF_PRO = ['rediffmailpro.com'];

const microsoft = (basis: MailProviderSuggestion['basis'], work: boolean): MailProviderSuggestion => ({
  provider: work ? 'Microsoft 365' : 'Outlook.com',
  protocol: 'microsoft_graph',
  signIn: 'microsoft',
  notes: [
    work
      ? 'Sign in with the work account. If the organisation restricts apps, its administrator approves XO once.'
      : 'Outlook.com and Hotmail no longer accept a password from other mail apps: sign in with Microsoft instead.',
    'XO asks only to read mail; it never changes, moves or deletes a message.',
  ],
  basis,
});

const google = (basis: MailProviderSuggestion['basis'], work: boolean): MailProviderSuggestion => ({
  provider: work ? 'Google Workspace' : 'Gmail',
  protocol: 'gmail_api',
  signIn: 'google',
  notes: [
    work
      ? 'Sign in with the company Google account. If the Workspace restricts apps, its administrator allows XO once (Admin console, API controls).'
      : 'Sign in with Google.',
    'XO asks only to read mail; it never changes, moves or deletes a message.',
  ],
  basis,
});

/**
 * The suggestion for an address. `mailHosts` are the domain's mail-exchanger host names, when known; they decide a company's own
 * domain (mail delivered to Google means Google Workspace).
 */
export function mailProviderFor(address: string, mailHosts: readonly string[] = []): MailProviderSuggestion {
  const domain = (address.split('@')[1] ?? '').trim().toLowerCase();
  if (MICROSOFT_CONSUMER.includes(domain)) return microsoft('known', false);
  if (GOOGLE_CONSUMER.includes(domain)) return google('known', false);
  if (REDIFF_FREE.includes(domain))
    return {
      provider: 'Rediffmail',
      protocol: 'pop3',
      signIn: 'password',
      host: 'pop.rediffmail.com',
      port: 995,
      notes: [
        'Free Rediffmail allows POP3 only. If the account is Rediffmail Pro, choose IMAP with imap.rediffmailpro.com instead.',
        'POP3 access may have to be switched on in Rediffmail’s settings first.',
        'XO never deletes a message from the server; the mail stays where it is.',
      ],
      basis: 'known',
    };
  if (REDIFF_PRO.includes(domain)) return rediffPro('known');

  const hosts = mailHosts.map((h) => h.toLowerCase().replace(/\.$/, ''));
  const any = (...suffixes: string[]) => hosts.some((h) => suffixes.some((x) => h === x || h.endsWith(`.${x}`)));
  if (any('google.com', 'googlemail.com')) return google('mail_records', true);
  if (any('outlook.com', 'protection.outlook.com')) return microsoft('mail_records', true);
  if (any('rediffmailpro.com', 'rediffmail.com')) return rediffPro('mail_records');
  if (any('zoho.in'))
    return {
      provider: 'Zoho Mail (India)',
      protocol: 'imap',
      signIn: 'password',
      host: 'imappro.zoho.in',
      port: 993,
      notes: ['IMAP has to be switched on in Zoho Mail’s settings. With two-step sign-in, use an application-specific password.'],
      basis: 'mail_records',
    };
  if (any('zoho.com', 'zoho.eu'))
    return {
      provider: 'Zoho Mail',
      protocol: 'imap',
      signIn: 'password',
      host: hosts.some((h) => h.endsWith('zoho.eu')) ? 'imappro.zoho.eu' : 'imappro.zoho.com',
      port: 993,
      notes: ['IMAP has to be switched on in Zoho Mail’s settings. With two-step sign-in, use an application-specific password.'],
      basis: 'mail_records',
    };
  return {
    provider: 'Your mail provider',
    protocol: 'imap',
    signIn: 'password',
    ...(domain !== '' ? { host: `imap.${domain}` } : {}),
    port: 993,
    notes: [
      'XO could not tell who runs this mailbox. Ask whoever set up the company’s email for the IMAP server (preferred) or the POP3 server.',
    ],
    basis: 'unknown',
  };
}

function rediffPro(basis: MailProviderSuggestion['basis']): MailProviderSuggestion {
  return {
    provider: 'Rediffmail Pro',
    protocol: 'imap',
    signIn: 'password',
    host: 'imap.rediffmailpro.com',
    port: 993,
    notes: ['If IMAP is refused, the plan may offer POP3 only: choose POP3 with pop.rediffmailpro.com.'],
    basis,
  };
}
