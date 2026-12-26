/**
 * UW-12a — how Studio words a workspace source connection. Pure: everything here comes from what the platform said.
 */
import type { OutcomeTone } from './review';
import type {
  CalendarProtocol,
  DriveProvider,
  Freshness,
  MailProtocol,
  SourceConnectionKind,
  SourceConnectionSummary,
  SyncReport,
} from '../platform/wire-sources';
import { formatDateTime } from './locale';

export const KIND_LABEL: Readonly<Record<SourceConnectionKind, string>> = {
  local_folder: 'Folder on the XO server',
  agent_folder: 'Folder on a computer',
  microsoft_drive: 'OneDrive or SharePoint',
  google_drive: 'Google Drive',
  mailbox: 'Mailbox',
  calendar: 'Calendar',
  app: 'App',
};

export const CALENDAR_PROTOCOL_LABEL: Readonly<Record<CalendarProtocol, string>> = {
  microsoft_graph: 'Outlook or Microsoft 365',
  google_calendar: 'Google Calendar',
};

/** Which calendar an address most likely has: Microsoft addresses sign in to Outlook; everything else is offered Google first. */
export function suggestedCalendarProtocol(address: string): CalendarProtocol {
  const domain = address.split('@')[1]?.toLowerCase() ?? '';
  return ['hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'hotmail.co.uk', 'outlook.in'].includes(domain)
    ? 'microsoft_graph'
    : 'google_calendar';
}

export const MAIL_PROTOCOL_LABEL: Readonly<Record<MailProtocol, string>> = {
  imap: 'IMAP',
  pop3: 'POP3',
  microsoft_graph: 'Outlook, Hotmail or Microsoft 365',
  gmail_api: 'Gmail',
};

/** Where the person finds the mail server's name, for the common providers; undefined when XO cannot tell. */
export function mailServerHint(address: string, protocol: 'imap' | 'pop3'): { readonly host: string; readonly port: number } | undefined {
  const domain = address.split('@')[1]?.toLowerCase() ?? '';
  const known: Record<string, { imap?: string; pop3?: string }> = {
    'rediffmail.com': { pop3: 'pop.rediffmail.com' },
    'rediffmailpro.com': { imap: 'imap.rediffmailpro.com', pop3: 'pop.rediffmailpro.com' },
    'yahoo.com': { imap: 'imap.mail.yahoo.com', pop3: 'pop.mail.yahoo.com' },
    'yahoo.co.in': { imap: 'imap.mail.yahoo.com', pop3: 'pop.mail.yahoo.com' },
    'zoho.com': { imap: 'imap.zoho.com', pop3: 'pop.zoho.com' },
    'zohomail.in': { imap: 'imap.zoho.in', pop3: 'pop.zoho.in' },
    'aol.com': { imap: 'imap.aol.com', pop3: 'pop.aol.com' },
  };
  const host = known[domain]?.[protocol];
  return host === undefined ? undefined : { host, port: protocol === 'imap' ? 993 : 995 };
}

/** Which way to read a mailbox, guessed from its address: Microsoft and Google addresses sign in; others use a password. */
export function suggestedMailProtocol(address: string): MailProtocol {
  const domain = address.split('@')[1]?.toLowerCase() ?? '';
  if (['hotmail.com', 'outlook.com', 'live.com', 'msn.com', 'hotmail.co.uk', 'outlook.in'].includes(domain)) return 'microsoft_graph';
  if (domain === 'gmail.com' || domain === 'googlemail.com') return 'gmail_api';
  if (domain === 'rediffmail.com') return 'pop3';
  return 'imap';
}

export const PROVIDER_LABEL: Readonly<Record<DriveProvider, string>> = { microsoft: 'Microsoft', google: 'Google' };

const when = (iso: string): string => formatDateTime(iso);

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function freshnessView(f: Freshness): { readonly label: string; readonly tone: OutcomeTone; readonly detail?: string } {
  switch (f.state) {
    case 'never_synced':
      return { label: 'Not synced yet', tone: 'neutral' };
    case 'current':
      return { label: 'Up to date', tone: 'success', detail: `as of ${when(f.asOf)}` };
    case 'stale':
      return {
        label: 'Out of date',
        tone: 'warning',
        detail: `last synced ${when(f.asOf)}; a sync has been due since ${when(f.dueSince)}`,
      };
    case 'needs_attention':
      return { label: 'Needs attention', tone: 'danger', detail: f.problem };
    case 'paused':
      return { label: 'Paused', tone: 'neutral', ...(f.asOf !== undefined ? { detail: `last synced ${when(f.asOf)}` } : {}) };
    case 'retired':
      return { label: 'Retired', tone: 'neutral', detail: `since ${when(f.at)}` };
  }
}

/** One line about the sync schedule, saying who does the syncing for a folder on another computer. */
export function scheduleLine(c: SourceConnectionSummary): string {
  if (c.kind === 'agent_folder')
    return 'The XO agent on that computer sends changes a few seconds after they happen, and checks every 15 minutes.';
  return c.sync.mode === 'manual' ? 'Synced when someone asks.' : `Synced every ${minutesLabel(c.sync.everyMinutes)}.`;
}

export function minutesLabel(m: number): string {
  if (m % (24 * 60) === 0) return plural(m / (24 * 60), 'day');
  if (m % 60 === 0) return plural(m / 60, 'hour');
  return plural(m, 'minute');
}

const SKIPPED: Readonly<Record<string, string>> = {
  unsupported_format: 'files in formats XO does not read',
  hidden: 'hidden files',
  sensitive_name: 'files whose names look like passwords or keys',
  excluded_directory: 'system folders',
  symlink_not_followed: 'links (never followed)',
  not_regular_file: 'special files',
  hard_linked_file: 'hard-linked files',
  too_large: 'files over 50 MiB',
  too_deep: 'items nested too deep',
  unreadable: 'unreadable items',
  shortcut_not_followed: 'shortcuts to places outside the folder (not followed)',
  native_not_exportable: 'Google files XO cannot export (such as Slides)',
};

/** What the last sync did, in a sentence, then what it left out and what failed. */
export function syncReportLines(r: SyncReport): string[] {
  const did = [
    r.added > 0 ? `${plural(r.added, 'new file')}` : '',
    r.changed > 0 ? `${plural(r.changed, 'changed file')}` : '',
    r.removed > 0 ? `${plural(r.removed, 'file')} no longer there` : '',
  ].filter((x) => x !== '');
  const lines = [
    r.outcome === 'failed'
      ? `The last sync failed${r.problem !== undefined ? `: ${r.problem}` : '.'}`
      : `${r.outcome === 'partial' ? 'The last sync was partial' : 'Last sync'} (${when(r.at)}): ${did.length > 0 ? did.join(', ') : 'nothing changed'}.`,
  ];
  if (r.truncated !== undefined) lines.push('The folder is larger than XO lists at once, so nothing was retired for being absent.');
  const skipped = Object.entries(r.skipped).filter(([, n]) => n > 0);
  if (skipped.length > 0)
    lines.push(`Left out, never read: ${skipped.map(([k, n]) => `${n} ${SKIPPED[k] ?? k.replace(/_/g, ' ')}`).join('; ')}.`);
  const failed = Object.values(r.failed).reduce((a, b) => a + b, 0);
  if (failed > 0) lines.push(`${plural(failed, 'file')} could not be read or stored.`);
  for (const p of r.problems ?? []) lines.push(`Why: ${p}.`);
  return lines;
}

/** The command a person runs on the computer whose folder is being connected. */
export function agentCommands(serverAddress: string | undefined, code: string): { readonly pair: string; readonly start: string } {
  return {
    pair: `xo agent pair --server ${serverAddress ?? '<this XO address>'} --code ${code} --folder "<the folder>"`,
    start: 'xo agent install',
  };
}

export function agentLine(c: SourceConnectionSummary): string {
  const a = c.agent;
  if (a === undefined || !a.paired) return 'Waiting for the computer to pair.';
  const who = a.label !== undefined ? `“${a.label}”` : 'the computer';
  const seen = a.lastSeenAt !== undefined ? `; last heard from ${when(a.lastSeenAt)}` : '';
  const asked = a.syncRequestedAt !== undefined ? ' A sync has been asked for; the agent picks it up within a minute.' : '';
  return `Paired with ${who}${seen}.${asked}`;
}

export function driveUnavailableLine(reason: string | undefined, name: string): string {
  if (reason === 'connections_not_configured') return `${name} needs connections set up on this XO instance (XO_CREDENTIALS_KEY).`;
  if (reason === 'provider_not_configured') return `${name} is not set up on this XO instance yet; ask its administrator.`;
  return `${name} is not available here.`;
}
