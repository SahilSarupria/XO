/**
 * UW-12a — workspace source connections (`/workspaces/{ws}/source-connections`, docs/SOURCE_CONNECTIONS.md) as Studio reads them.
 * Everything is checked: a field that breaks the contract makes the whole answer a problem, never half-shown data.
 */
import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';

export type SourceConnectionKind = 'local_folder' | 'agent_folder' | 'microsoft_drive' | 'google_drive' | 'mailbox' | 'calendar';
export const SOURCE_CONNECTION_KINDS: readonly SourceConnectionKind[] = [
  'local_folder',
  'agent_folder',
  'microsoft_drive',
  'google_drive',
  'mailbox',
  'calendar',
];
export type DriveProvider = 'microsoft' | 'google';
/** Phase 1.1 (ADR 0068): how XO reads a mailbox. */
export type MailProtocol = 'imap' | 'pop3' | 'microsoft_graph' | 'gmail_api';
export const MAIL_PROTOCOLS: readonly MailProtocol[] = ['imap', 'pop3', 'microsoft_graph', 'gmail_api'];

/** K2: how XO reads a calendar (read-only, through a sign-in with calendar.read). */
export type CalendarProtocol = 'microsoft_graph' | 'google_calendar';
export const CALENDAR_PROTOCOLS: readonly CalendarProtocol[] = ['microsoft_graph', 'google_calendar'];

export interface CalendarView {
  readonly protocol: CalendarProtocol;
  readonly credentialId: string;
  readonly address: string;
  /** Empty: the person's main calendar. */
  readonly calendars: readonly string[];
  readonly since: string;
}

export interface MailboxView {
  readonly protocol: MailProtocol;
  readonly credentialId: string;
  readonly address: string;
  readonly folders: readonly string[];
  readonly since: string;
}

export type Freshness =
  | { readonly state: 'never_synced' }
  | { readonly state: 'current'; readonly asOf: string }
  | { readonly state: 'stale'; readonly asOf: string; readonly dueSince: string }
  | { readonly state: 'needs_attention'; readonly asOf?: string; readonly problem: string }
  | { readonly state: 'paused'; readonly asOf?: string }
  | { readonly state: 'retired'; readonly at: string };

export interface SyncReport {
  readonly at: string;
  readonly outcome: 'complete' | 'partial' | 'failed';
  readonly added: number;
  readonly changed: number;
  readonly unchanged: number;
  readonly removed: number;
  readonly failed: Readonly<Record<string, number>>;
  readonly skipped: Readonly<Record<string, number>>;
  readonly truncated?: string;
  readonly problem?: string;
  /** Distinct reasons files could not be read (no file names, no paths). */
  readonly problems?: readonly string[];
}

export interface AgentView {
  readonly paired: boolean;
  readonly label?: string;
  readonly platform?: string;
  readonly pairedAt?: string;
  readonly pairingExpiresAt?: string;
  readonly syncRequestedAt?: string;
  readonly lastSeenAt?: string;
}

export interface SourceConnectionSummary {
  readonly connectionId: string;
  readonly kind: SourceConnectionKind;
  readonly displayName: string;
  readonly sync: { readonly mode: 'manual' } | { readonly mode: 'interval'; readonly everyMinutes: number };
  readonly paused: boolean;
  readonly remote?: { readonly provider: DriveProvider; readonly credentialId: string };
  readonly mailbox?: MailboxView;
  readonly calendar?: CalendarView;
  readonly agent?: AgentView;
  readonly retiredAt?: string;
  readonly freshness: Freshness;
  readonly revision: number;
  readonly files: number;
  readonly lastSync?: SyncReport;
}

export interface SourceConnectionItem {
  readonly key: string;
  /** The workspace source this file is now, when it was read in. */
  readonly sourceId?: string;
  readonly name: string;
  readonly sizeBytes: number;
  readonly modifiedAt: string;
}

export interface ConnectionProposal {
  readonly proposalId: string;
  readonly role: string;
  readonly label: string;
  readonly basis: readonly string[];
  readonly strength: 'strong' | 'weak';
  readonly status: 'proposed' | 'confirmed' | 'rejected';
  readonly changedSinceDecision: boolean;
}

/** C14: whether the provider tells XO of changes as they happen. */
export interface ConnectionNotificationsView {
  readonly state: 'live' | 'off' | 'failing';
  readonly why?: string;
  readonly until?: string;
  readonly lastNotifiedAt?: string;
}

export interface SourceConnectionDetail extends SourceConnectionSummary {
  readonly items: readonly SourceConnectionItem[];
  readonly proposals: readonly ConnectionProposal[];
  readonly notifications?: ConnectionNotificationsView;
}

export interface Pairing {
  readonly code: string;
  readonly expiresAt: string;
}

export interface SourceConnectionOptions {
  readonly localFolder: { readonly available: boolean; readonly reason?: string };
  readonly drives: readonly {
    readonly provider: DriveProvider;
    readonly kind: 'microsoft_drive' | 'google_drive';
    readonly displayName: string;
    readonly available: boolean;
    readonly reason?: string;
  }[];
  readonly agent: { readonly available: boolean; readonly serverAddress?: string };
  readonly mailboxes: readonly {
    readonly protocol: MailProtocol;
    readonly displayName: string;
    readonly available: boolean;
    readonly reason?: string;
  }[];
  /** K2: an older server offers none. */
  readonly calendars: readonly {
    readonly protocol: CalendarProtocol;
    readonly displayName: string;
    readonly available: boolean;
    readonly reason?: string;
  }[];
}

/** K2: a sign-in that can read a calendar. */
export interface CalendarAccount {
  readonly credentialId: string;
  readonly protocol: CalendarProtocol;
  readonly accountLabel?: string;
  readonly state: string;
}

/** An account that can read a mailbox: a sign-in with mail.read, or an IMAP / POP3 password with message.read. */
export interface MailAccount {
  readonly credentialId: string;
  readonly protocol: MailProtocol;
  readonly accountLabel?: string;
  readonly username?: string;
  readonly host?: string;
  readonly state: string;
}

/** One entry of the XO Connect directory: an outside system XO talks to. */
export interface DirectoryEntry {
  readonly id: string;
  readonly name: string;
  readonly category: 'documents' | 'mail_in' | 'mail_out' | 'actions' | 'people';
  readonly direction: 'reads' | 'acts';
  readonly does: string;
  readonly never: string;
  readonly examples: readonly string[];
  readonly available: boolean;
  readonly missingText: readonly string[];
  readonly connected?: number;
}

export interface DriveFolder {
  readonly ref: string;
  readonly name: string;
  readonly kind: 'drive' | 'folder';
}

export interface DriveAccount {
  readonly credentialId: string;
  readonly provider: DriveProvider;
  readonly accountLabel?: string;
  readonly state: string;
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], path: string): T => {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new WireParseError(path, allowed.join(' | '));
  return v as T;
};

const counts = (v: unknown, path: string): Record<string, number> => {
  if (v === undefined) return {};
  const o = obj(v, path);
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(o)) if (n !== undefined) out[k] = num(n, `${path}.${k}`);
  return out;
};

function parseFreshness(v: unknown, path: string): Freshness {
  const o = obj(v, path);
  const state = oneOf(o['state'], ['never_synced', 'current', 'stale', 'needs_attention', 'paused', 'retired'] as const, `${path}.state`);
  const asOf = optStr(o['asOf'], `${path}.asOf`);
  switch (state) {
    case 'never_synced':
      return { state };
    case 'current':
      return { state, asOf: str(o['asOf'], `${path}.asOf`) };
    case 'stale':
      return { state, asOf: str(o['asOf'], `${path}.asOf`), dueSince: str(o['dueSince'], `${path}.dueSince`) };
    case 'needs_attention':
      return { state, problem: str(o['problem'], `${path}.problem`), ...(asOf !== undefined ? { asOf } : {}) };
    case 'paused':
      return { state, ...(asOf !== undefined ? { asOf } : {}) };
    case 'retired':
      return { state, at: str(o['at'], `${path}.at`) };
  }
}

function parseSync(v: unknown, path: string): SourceConnectionSummary['sync'] {
  const o = obj(v, path);
  const mode = oneOf(o['mode'], ['manual', 'interval'] as const, `${path}.mode`);
  return mode === 'manual' ? { mode } : { mode, everyMinutes: num(o['everyMinutes'], `${path}.everyMinutes`) };
}

function parseReport(v: unknown, path: string): SyncReport {
  const o = obj(v, path);
  const truncated = optStr(o['truncated'], `${path}.truncated`);
  const problem = optStr(o['problem'], `${path}.problem`);
  return {
    at: str(o['at'], `${path}.at`),
    outcome: oneOf(o['outcome'], ['complete', 'partial', 'failed'] as const, `${path}.outcome`),
    added: num(o['added'], `${path}.added`),
    changed: num(o['changed'], `${path}.changed`),
    unchanged: num(o['unchanged'], `${path}.unchanged`),
    removed: num(o['removed'], `${path}.removed`),
    failed: counts(o['failed'], `${path}.failed`),
    skipped: counts(o['skipped'], `${path}.skipped`),
    ...(truncated !== undefined ? { truncated } : {}),
    ...(problem !== undefined ? { problem } : {}),
  };
}

function parseAgent(v: unknown, path: string): AgentView {
  const o = obj(v, path);
  const opt = (k: string) => optStr(o[k], `${path}.${k}`);
  const fields = ['label', 'platform', 'pairedAt', 'pairingExpiresAt', 'syncRequestedAt', 'lastSeenAt'] as const;
  const out: Record<string, unknown> = { paired: bool(o['paired'], `${path}.paired`) };
  for (const k of fields) {
    const x = opt(k);
    if (x !== undefined) out[k] = x;
  }
  return out as unknown as AgentView;
}

function parseMailbox(v: unknown, path: string): MailboxView {
  const o = obj(v, path);
  return {
    protocol: oneOf(o['protocol'], MAIL_PROTOCOLS, `${path}.protocol`),
    credentialId: str(o['credentialId'], `${path}.credentialId`),
    address: str(o['address'], `${path}.address`),
    folders: strArr(o['folders'], `${path}.folders`),
    since: str(o['since'], `${path}.since`),
  };
}

function parseCalendar(v: unknown, path: string): CalendarView {
  const o = obj(v, path);
  return {
    protocol: oneOf(o['protocol'], CALENDAR_PROTOCOLS, `${path}.protocol`),
    credentialId: str(o['credentialId'], `${path}.credentialId`),
    address: str(o['address'], `${path}.address`),
    calendars: strArr(o['calendars'], `${path}.calendars`),
    since: str(o['since'], `${path}.since`),
  };
}

export function parseConnectionSummary(v: unknown, path = 'connection'): SourceConnectionSummary {
  const o = obj(v, path);
  const remote = o['remote'] === undefined ? undefined : obj(o['remote'], `${path}.remote`);
  const retiredAt = optStr(o['retiredAt'], `${path}.retiredAt`);
  return {
    connectionId: str(o['connectionId'], `${path}.connectionId`),
    kind: oneOf(o['kind'], SOURCE_CONNECTION_KINDS, `${path}.kind`),
    displayName: str(o['displayName'], `${path}.displayName`),
    sync: parseSync(o['sync'], `${path}.sync`),
    paused: bool(o['paused'], `${path}.paused`),
    ...(remote !== undefined
      ? {
          remote: {
            provider: oneOf(remote['provider'], ['microsoft', 'google'] as const, `${path}.remote.provider`),
            credentialId: str(remote['credentialId'], `${path}.remote.credentialId`),
          },
        }
      : {}),
    ...(o['mailbox'] !== undefined ? { mailbox: parseMailbox(o['mailbox'], `${path}.mailbox`) } : {}),
    ...(o['calendar'] !== undefined ? { calendar: parseCalendar(o['calendar'], `${path}.calendar`) } : {}),
    ...(o['agent'] !== undefined ? { agent: parseAgent(o['agent'], `${path}.agent`) } : {}),
    ...(retiredAt !== undefined ? { retiredAt } : {}),
    freshness: parseFreshness(o['freshness'], `${path}.freshness`),
    revision: num(o['revision'], `${path}.revision`),
    files: typeof o['files'] === 'number' ? o['files'] : arr(o['items'], `${path}.items`).length,
    ...(o['lastSync'] !== undefined ? { lastSync: parseReport(o['lastSync'], `${path}.lastSync`) } : {}),
  };
}

export function parseConnectionDetail(v: unknown, path = 'connection'): SourceConnectionDetail {
  const o = obj(v, path);
  const summary = parseConnectionSummary({ ...o, files: arr(o['items'], `${path}.items`).length }, path);
  const n = o['notifications'] === undefined ? undefined : obj(o['notifications'], `${path}.notifications`);
  return {
    ...summary,
    ...(n !== undefined
      ? {
          notifications: {
            state: oneOf(n['state'], ['live', 'off', 'failing'] as const, `${path}.notifications.state`),
            ...(typeof n['why'] === 'string' ? { why: n['why'] } : {}),
            ...(typeof n['until'] === 'string' ? { until: n['until'] } : {}),
            ...(typeof n['lastNotifiedAt'] === 'string' ? { lastNotifiedAt: n['lastNotifiedAt'] } : {}),
          },
        }
      : {}),
    items: arr(o['items'], `${path}.items`).map((x, i) => {
      const it = obj(x, `${path}.items[${i}]`);
      return {
        key: str(it['key'], `${path}.items[${i}].key`),
        name: str(it['name'], `${path}.items[${i}].name`),
        sizeBytes: num(it['sizeBytes'], `${path}.items[${i}].sizeBytes`),
        modifiedAt: str(it['modifiedAt'], `${path}.items[${i}].modifiedAt`),
        ...(typeof it['sourceId'] === 'string' ? { sourceId: it['sourceId'] } : {}),
      };
    }),
    proposals: arr(o['proposals'], `${path}.proposals`).map((x, i) => {
      const p = obj(x, `${path}.proposals[${i}]`);
      const at = `${path}.proposals[${i}]`;
      return {
        proposalId: str(p['proposalId'], `${at}.proposalId`),
        role: str(p['role'], `${at}.role`),
        label: str(p['label'], `${at}.label`),
        basis: strArr(p['basis'], `${at}.basis`),
        strength: p['strength'] === 'strong' ? 'strong' : 'weak',
        status: oneOf(p['status'], ['proposed', 'confirmed', 'rejected'] as const, `${at}.status`),
        changedSinceDecision: p['changedSinceDecision'] === true,
      };
    }),
  };
}

export function parseConnectionList(v: unknown): SourceConnectionSummary[] {
  return arr(obj(v, 'body')['connections'], 'connections').map((x, i) => parseConnectionSummary(x, `connections[${i}]`));
}

export function parseConnectionAnswer(v: unknown): { readonly connection: SourceConnectionDetail; readonly pairing?: Pairing } {
  const o = obj(v, 'body');
  const pairing = o['pairing'] === undefined ? undefined : obj(o['pairing'], 'pairing');
  return {
    connection: parseConnectionDetail(o['connection']),
    ...(pairing !== undefined
      ? { pairing: { code: str(pairing['code'], 'pairing.code'), expiresAt: str(pairing['expiresAt'], 'pairing.expiresAt') } }
      : {}),
  };
}

export function parseConnectionOptions(v: unknown): SourceConnectionOptions {
  const o = obj(v, 'body');
  const agent = obj(o['agent'], 'agent');
  const server = optStr(agent['serverAddress'], 'agent.serverAddress');
  return {
    localFolder: (() => {
      const l = obj(o['localFolder'], 'localFolder');
      return {
        available: bool(l['available'], 'localFolder.available'),
        ...(typeof l['reason'] === 'string' ? { reason: l['reason'] } : {}),
      };
    })(),
    drives: arr(o['drives'], 'drives').map((x, i) => {
      const d = obj(x, `drives[${i}]`);
      const reason = optStr(d['reason'], `drives[${i}].reason`);
      return {
        provider: oneOf(d['provider'], ['microsoft', 'google'] as const, `drives[${i}].provider`),
        kind: oneOf(d['kind'], ['microsoft_drive', 'google_drive'] as const, `drives[${i}].kind`),
        displayName: str(d['displayName'], `drives[${i}].displayName`),
        available: bool(d['available'], `drives[${i}].available`),
        ...(reason !== undefined ? { reason } : {}),
      };
    }),
    agent: { available: bool(agent['available'], 'agent.available'), ...(server !== undefined ? { serverAddress: server } : {}) },
    // An older server offers no mailboxes.
    mailboxes: (o['mailboxes'] === undefined ? [] : arr(o['mailboxes'], 'mailboxes')).map((x, i) => {
      const m = obj(x, `mailboxes[${i}]`);
      const reason = optStr(m['reason'], `mailboxes[${i}].reason`);
      return {
        protocol: oneOf(m['protocol'], MAIL_PROTOCOLS, `mailboxes[${i}].protocol`),
        displayName: str(m['displayName'], `mailboxes[${i}].displayName`),
        available: bool(m['available'], `mailboxes[${i}].available`),
        ...(reason !== undefined ? { reason } : {}),
      };
    }),
    calendars: (o['calendars'] === undefined ? [] : arr(o['calendars'], 'calendars')).map((x, i) => {
      const m = obj(x, `calendars[${i}]`);
      const reason = optStr(m['reason'], `calendars[${i}].reason`);
      return {
        protocol: oneOf(m['protocol'], CALENDAR_PROTOCOLS, `calendars[${i}].protocol`),
        displayName: str(m['displayName'], `calendars[${i}].displayName`),
        available: bool(m['available'], `calendars[${i}].available`),
        ...(reason !== undefined ? { reason } : {}),
      };
    }),
  };
}

/** K2: the workspace's sign-ins that can read a calendar. Anything else in the list is left out. */
export function parseCalendarAccounts(v: unknown): CalendarAccount[] {
  return arr(obj(v, 'body')['credentials'], 'credentials').flatMap((x, i) => {
    const c = obj(x, `credentials[${i}]`);
    const at = `credentials[${i}]`;
    const caps = strArr(c['capabilities'], `${at}.capabilities`);
    if (!caps.includes('calendar.read')) return [];
    const protocol: CalendarProtocol | undefined =
      c['provider'] === 'microsoft' ? 'microsoft_graph' : c['provider'] === 'google' ? 'google_calendar' : undefined;
    if (protocol === undefined) return [];
    const label = optStr(c['accountLabel'], `${at}.accountLabel`);
    return [
      {
        credentialId: str(c['credentialId'], `${at}.credentialId`),
        protocol,
        state: str(c['state'], `${at}.state`),
        ...(label !== undefined ? { accountLabel: label } : {}),
      },
    ];
  });
}

/** The workspace's accounts that can read a mailbox. Anything else in the list is left out. */
export function parseMailAccounts(v: unknown): MailAccount[] {
  return arr(obj(v, 'body')['credentials'], 'credentials').flatMap((x, i) => {
    const c = obj(x, `credentials[${i}]`);
    const at = `credentials[${i}]`;
    const caps = strArr(c['capabilities'], `${at}.capabilities`);
    const provider = c['provider'];
    const protocol: MailProtocol | undefined =
      provider === 'microsoft' && caps.includes('mail.read')
        ? 'microsoft_graph'
        : provider === 'google' && caps.includes('mail.read')
          ? 'gmail_api'
          : (provider === 'imap' || provider === 'pop3') && caps.includes('message.read')
            ? provider
            : undefined;
    if (protocol === undefined) return [];
    const opt = (k: string) => optStr(c[k], `${at}.${k}`);
    const label = opt('accountLabel');
    const username = opt('username');
    const host = opt('host');
    return [
      {
        credentialId: str(c['credentialId'], `${at}.credentialId`),
        protocol,
        state: str(c['state'], `${at}.state`),
        ...(label !== undefined ? { accountLabel: label } : {}),
        ...(username !== undefined ? { username } : {}),
        ...(host !== undefined ? { host } : {}),
      },
    ];
  });
}

export function parseMailFolders(v: unknown): string[] {
  return strArr(obj(v, 'body')['folders'], 'folders');
}

export function parseDirectory(v: unknown): DirectoryEntry[] {
  return arr(obj(v, 'body')['entries'], 'entries').map((x, i) => {
    const d = obj(x, `entries[${i}]`);
    const at = `entries[${i}]`;
    return {
      id: str(d['id'], `${at}.id`),
      name: str(d['name'], `${at}.name`),
      category: oneOf(d['category'], ['documents', 'mail_in', 'mail_out', 'actions', 'people'] as const, `${at}.category`),
      direction: oneOf(d['direction'], ['reads', 'acts'] as const, `${at}.direction`),
      does: str(d['does'], `${at}.does`),
      never: str(d['never'], `${at}.never`),
      examples: d['examples'] === undefined ? [] : strArr(d['examples'], `${at}.examples`),
      available: bool(d['available'], `${at}.available`),
      missingText: d['missingText'] === undefined ? [] : strArr(d['missingText'], `${at}.missingText`),
      ...(typeof d['connected'] === 'number' ? { connected: d['connected'] } : {}),
    };
  });
}

export function parseDriveFolders(v: unknown): DriveFolder[] {
  return arr(obj(v, 'body')['folders'], 'folders').map((x, i) => {
    const f = obj(x, `folders[${i}]`);
    return {
      ref: str(f['ref'], `folders[${i}].ref`),
      name: str(f['name'], `folders[${i}].name`),
      kind: oneOf(f['kind'], ['drive', 'folder'] as const, `folders[${i}].kind`),
    };
  });
}

/** The workspace's accounts that can read files (capability files.read). Anything else in the list is left out. */
export function parseDriveAccounts(v: unknown): DriveAccount[] {
  return arr(obj(v, 'body')['credentials'], 'credentials').flatMap((x, i) => {
    const c = obj(x, `credentials[${i}]`);
    const provider = c['provider'];
    if (provider !== 'microsoft' && provider !== 'google') return [];
    if (!strArr(c['capabilities'], `credentials[${i}].capabilities`).includes('files.read')) return [];
    const label = optStr(c['accountLabel'], `credentials[${i}].accountLabel`);
    return [
      {
        credentialId: str(c['credentialId'], `credentials[${i}].credentialId`),
        provider,
        state: str(c['state'], `credentials[${i}].state`),
        ...(label !== undefined ? { accountLabel: label } : {}),
      },
    ];
  });
}

export function parseConsent(v: unknown): { readonly authorizationUrl: string; readonly expiresAt: string } {
  const o = obj(v, 'body');
  const url = str(o['authorizationUrl'], 'authorizationUrl');
  // Only a provider's own sign-in page, over https: a link Studio shows must not point anywhere else.
  let host: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error('not https');
    host = u.hostname;
  } catch {
    throw new WireParseError('authorizationUrl', 'an https address');
  }
  if (host !== 'accounts.google.com' && host !== 'login.microsoftonline.com')
    throw new WireParseError('authorizationUrl', "the provider's sign-in page");
  return { authorizationUrl: url, expiresAt: str(o['expiresAt'], 'expiresAt') };
}

/** How to connect an address, as the instance suggests it. */
export interface MailProviderSuggestion {
  readonly provider: string;
  readonly protocol: string;
  readonly signIn: string;
  readonly host?: string;
  readonly port?: number;
  readonly notes: readonly string[];
  readonly basis: string;
}

export function parseMailProvider(v: unknown): MailProviderSuggestion {
  const s = obj(obj(v, 'body')['suggestion'], 'suggestion');
  const host = optStr(s['host'], 'suggestion.host');
  return {
    provider: str(s['provider'], 'suggestion.provider'),
    protocol: str(s['protocol'], 'suggestion.protocol'),
    signIn: str(s['signIn'], 'suggestion.signIn'),
    ...(host !== undefined ? { host } : {}),
    ...(s['port'] !== undefined ? { port: num(s['port'], 'suggestion.port') } : {}),
    notes: strArr(s['notes'], 'suggestion.notes'),
    basis: str(s['basis'], 'suggestion.basis'),
  };
}

/** What testing a mailbox connection found. */
export type MailboxProbe =
  | { readonly ok: true; readonly messages: number; readonly more: boolean; readonly newest?: string; readonly elapsedMs: number }
  | { readonly ok: false; readonly kind: string; readonly problem: string; readonly elapsedMs: number };

export function parseMailboxProbe(v: unknown): MailboxProbe {
  const p = obj(obj(v, 'body')['probe'], 'probe');
  const elapsedMs = num(p['elapsedMs'], 'probe.elapsedMs');
  if (bool(p['ok'], 'probe.ok')) {
    const newest = optStr(p['newest'], 'probe.newest');
    return {
      ok: true,
      messages: num(p['messages'], 'probe.messages'),
      more: bool(p['more'], 'probe.more'),
      ...(newest !== undefined ? { newest } : {}),
      elapsedMs,
    };
  }
  return { ok: false, kind: str(p['kind'], 'probe.kind'), problem: str(p['problem'], 'probe.problem'), elapsedMs };
}

/** An organization the person belongs to. */
export interface OrganizationSummary {
  readonly orgId: string;
  readonly name: string;
  readonly role: string;
  readonly personal: boolean;
  readonly memberCount: number;
}
export function parseOrganizations(v: unknown): OrganizationSummary[] {
  return arr(obj(v, 'body')['organizations'], 'organizations').map((x, i) => {
    const o = obj(x, `organizations[${i}]`);
    return {
      orgId: str(o['orgId'], 'orgId'),
      name: str(o['name'], 'name'),
      role: str(o['role'], 'role'),
      personal: o['personal'] === true,
      memberCount: num(o['memberCount'], 'memberCount'),
    };
  });
}

/** A company domain an organization claimed, and the DNS record that proves it. */
export interface CompanyDomain {
  readonly domain: string;
  readonly state: 'waiting_for_dns' | 'verified' | 'lapsed';
  readonly record: { readonly name: string; readonly value: string };
  readonly problem?: string;
}
function parseDomain(v: unknown, where: string): CompanyDomain {
  const d = obj(v, where);
  const r = obj(d['record'], `${where}.record`);
  const state = str(d['state'], `${where}.state`);
  return {
    domain: str(d['domain'], `${where}.domain`),
    state: state === 'verified' || state === 'lapsed' ? state : 'waiting_for_dns',
    record: { name: str(r['name'], 'record.name'), value: str(r['value'], 'record.value') },
  };
}
export function parseDomains(v: unknown): CompanyDomain[] {
  return arr(obj(v, 'body')['domains'], 'domains').map((x, i) => parseDomain(x, `domains[${i}]`));
}
export function parseDomainResult(v: unknown): CompanyDomain {
  const b = obj(v, 'body');
  const d = parseDomain(b['domain'], 'domain');
  return typeof b['problem'] === 'string' ? { ...d, problem: b['problem'] } : d;
}

/** Choosing a folder on the computer XO runs on: subfolders of an allowed folder, the files XO could read there, and its parent. */
export interface LocalFolderListing {
  readonly path?: string;
  readonly parent?: string;
  readonly folders: readonly { readonly name: string; readonly path: string }[];
  readonly readableFiles: number;
}
export function parseLocalFolders(v: unknown): LocalFolderListing {
  const o = obj(v, 'body');
  return {
    ...(typeof o['path'] === 'string' ? { path: o['path'] } : {}),
    ...(typeof o['parent'] === 'string' ? { parent: o['parent'] } : {}),
    folders: arr(o['folders'] ?? [], 'folders').map((x, i) => {
      const f = obj(x, `folders[${i}]`);
      return { name: str(f['name'], `folders[${i}].name`), path: str(f['path'], `folders[${i}].path`) };
    }),
    readableFiles: typeof o['readableFiles'] === 'number' ? o['readableFiles'] : 0,
  };
}
