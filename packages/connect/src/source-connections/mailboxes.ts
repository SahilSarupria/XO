/**
 * Phase 1.1 (ADR 0068) — a mailbox as a source connection. Each message becomes one `.eml` item (the message exactly as received,
 * attachments included), so everything downstream — the door, UW-3's reading of emails and their nested attachments, evidence —
 * treats mail like any other document. XO reads; it never sends, flags, moves or deletes anything in the mailbox.
 *
 * A mailbox is append-only from XO's point of view: each listing shows a window (messages received since a date, newest first), so a
 * message that falls out of the window is not "removed". The listing says so (`window: true`) and the sync keeps what it holds.
 *
 * Four ways in, one shape:
 * - IMAP and POP3 (any host: Rediffmail, company domains, Zoho, …) through a `MailboxPort` the API builds from `@xo/connectors`.
 * - Microsoft Graph (Microsoft 365 and personal Outlook.com / Hotmail) and the Gmail API, over the same authorised-HTTP port the
 *   cloud drives use.
 */
import {
  DEFAULT_FOLDER_LIMITS,
  FolderError,
  fileSkipReason,
  type FolderItem,
  type FolderLimits,
  type FolderListing,
  type FolderSkipReason,
  type SourceReader,
} from './folder-reader.js';
import type { DriveHttp } from './cloud-drives.js';

export type MailboxProtocol = 'imap' | 'pop3' | 'microsoft_graph' | 'gmail_api';
export const MAILBOX_PROTOCOLS: readonly MailboxProtocol[] = ['imap', 'pop3', 'microsoft_graph', 'gmail_api'];

/** Where a mailbox connection reads from. The address is shown to the workspace's members only, never in audit. */
export interface MailboxLocation {
  readonly protocol: MailboxProtocol;
  readonly credentialId: string;
  /** The mailbox's address, as its owner knows it. */
  readonly address: string;
  /** IMAP / POP3 only: the server. */
  readonly host?: string;
  readonly port?: number;
  /** Folders (IMAP names, Graph folder ids or well-known names, Gmail label ids). Empty means the inbox. POP3 has none. */
  readonly folders: readonly string[];
  /** Nothing received before this date is read (ISO date). */
  readonly since: string;
}

/** One message as a mailbox lists it. */
export interface MailboxMessage {
  readonly id: string;
  readonly sizeBytes: number;
  readonly receivedAt: string;
  readonly subject: string;
}

/**
 * What a mailbox must offer to be a source: list the OLDEST `max` messages received on or after `since` (oldest first, `truncated`
 * when there were more), and read one message's raw bytes. Oldest first lets the sync walk a large mailbox forward without a cursor:
 * the next window starts from the newest message already held.
 */
export interface MailboxPort {
  list(since: string, max: number): Promise<{ messages: readonly MailboxMessage[]; truncated: boolean }>;
  read(m: MailboxMessage): Promise<Uint8Array>;
}

export const MAILBOX_LIMITS = Object.freeze({ maxMessagesPerSync: 500, maxMessageBytes: 30 * 1024 * 1024 });
/** How far before the last successful sync the next one looks again: mail can arrive late, and servers date it differently. */
export const MAILBOX_OVERLAP_DAYS = 3;

export function validMailboxLocation(m: unknown): m is MailboxLocation {
  if (typeof m !== 'object' || m === null) return false;
  const x = m as Record<string, unknown>;
  const folders = x['folders'];
  return (
    MAILBOX_PROTOCOLS.includes(x['protocol'] as MailboxProtocol) &&
    typeof x['credentialId'] === 'string' &&
    typeof x['address'] === 'string' &&
    /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(x['address']) &&
    typeof x['since'] === 'string' &&
    !Number.isNaN(Date.parse(x['since'])) &&
    Array.isArray(folders) &&
    folders.length <= 20 &&
    folders.every((f) => typeof f === 'string' && f.length > 0 && f.length <= 200 && !f.includes('\0') && !/[\r\n]/.test(f)) &&
    (x['host'] === undefined || (typeof x['host'] === 'string' && /^[A-Za-z0-9.-]{1,253}$/.test(x['host']))) &&
    (x['port'] === undefined || (Number.isInteger(x['port']) && (x['port'] as number) > 0 && (x['port'] as number) < 65536))
  );
}

/**
 * Where the next sync starts: the configured date, or a few days before the newest message already held, whichever is later. Derived
 * from what the connection holds, so a sync that stopped at the per-sync limit simply carries on from there next time.
 */
export function mailboxWindowStart(m: MailboxLocation, newestHeld: string | undefined): string {
  const since = new Date(m.since).toISOString();
  if (newestHeld === undefined) return since;
  const back = new Date(Date.parse(newestHeld) - MAILBOX_OVERLAP_DAYS * 86_400_000).toISOString();
  return back > since ? back : since;
}

/** A subject made safe and short as a file name. */
const nameFor = (m: MailboxMessage): string => {
  const subject =
    m.subject
      .replace(/[\u0000-\u001f/\\:*?"<>|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'No subject';
  return `${m.receivedAt.slice(0, 10)} ${subject}.eml`.replace(/^\.+/, '');
};

const EML = new Set(['.eml']);

/** A mailbox port as a source reader: each message one `.eml` item, keyed by the mailbox's own id (stable across syncs). */
export function mailboxSourceReader(port: MailboxPort, since: string, limits: FolderLimits = DEFAULT_FOLDER_LIMITS): SourceReader {
  const byKey = new Map<string, MailboxMessage>();
  return {
    async list(): Promise<FolderListing> {
      let listed;
      try {
        listed = await port.list(since, MAILBOX_LIMITS.maxMessagesPerSync);
      } catch (e) {
        if (e instanceof FolderError) throw e;
        throw asFolderError(e, 'the mailbox could not be listed');
      }
      const items: FolderItem[] = [];
      const skipped: Partial<Record<FolderSkipReason, number>> = {};
      for (const m of listed.messages) {
        const name = nameFor(m);
        const why = fileSkipReason(name, m.sizeBytes, EML, {
          ...limits,
          maxFileBytes: Math.min(limits.maxFileBytes, MAILBOX_LIMITS.maxMessageBytes),
        });
        if (why !== undefined) {
          skipped[why] = (skipped[why] ?? 0) + 1;
          continue;
        }
        const key = `mail/${m.id.replace(/[\\\u0000]/g, '_')}`;
        byKey.set(key, m);
        items.push({ key, name, extension: '.eml', sizeBytes: m.sizeBytes, modifiedAt: m.receivedAt, ref: m.id });
      }
      return { items, skipped, window: true, ...(listed.truncated ? { truncated: 'max_files' as const } : {}) };
    },
    async read(item) {
      const m = byKey.get(item.key);
      if (m === undefined) throw new FolderError('item_missing', 'list the mailbox before reading it');
      try {
        return await port.read(m);
      } catch (e) {
        if (e instanceof FolderError) throw e;
        throw asFolderError(e, 'a message could not be read');
      }
    },
  };
}

/** A connector failure as the folder error the sync understands: a refused sign-in is a credential problem, anything else remote. */
function asFolderError(e: unknown, what: string): FolderError {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  const msg = e instanceof Error ? e.message : String(e);
  if (code === 'DENIED' && /sign-in|credential|token|refused/i.test(msg)) return new FolderError('credential_unusable', `${what}: ${msg}`);
  return new FolderError('remote_unavailable', `${what}: ${msg}`);
}

// ------------------------------------------------------------------------------------------------------------ Microsoft Graph

const GRAPH = 'https://graph.microsoft.com/v1.0';
const GRAPH_MSG_ID = /^[A-Za-z0-9=_+/-]{1,512}$/;
const GRAPH_FOLDER = /^[A-Za-z0-9=_+/-]{1,512}$/;
const obj = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * Microsoft 365 and Outlook.com / Hotmail through Graph (`Mail.Read`). Folders are well-known names (`inbox`) or folder ids.
 * Graph does not report a message's size in v1.0; the read is bounded instead.
 */
export function graphMailboxPort(folders: readonly string[], http: DriveHttp): MailboxPort {
  const wanted = folders.length > 0 ? folders : ['inbox'];
  for (const f of wanted) if (!GRAPH_FOLDER.test(f)) throw new FolderError('root_invalid', 'that is not a mail folder');
  return {
    async list(since, max) {
      const out: MailboxMessage[] = [];
      let truncated = false;
      for (const folder of wanted) {
        let url: string | undefined =
          `${GRAPH}/me/mailFolders/${encodeURIComponent(folder)}/messages?$select=id,subject,receivedDateTime` +
          `&$filter=${encodeURIComponent(`receivedDateTime ge ${new Date(since).toISOString()}`)}&$orderby=${encodeURIComponent('receivedDateTime asc')}&$top=100`;
        while (url !== undefined) {
          const page = obj(await http.getJson(url));
          for (const raw of Array.isArray(page['value']) ? page['value'] : []) {
            const m = obj(raw);
            const id = str(m['id']);
            const at = str(m['receivedDateTime']);
            if (id === undefined || at === undefined || !GRAPH_MSG_ID.test(id)) continue;
            out.push({ id, sizeBytes: 0, receivedAt: new Date(at).toISOString(), subject: str(m['subject']) ?? '' });
          }
          const next = str(page['@odata.nextLink']);
          if (out.length >= max && next !== undefined) {
            truncated = true;
            break;
          }
          url = next !== undefined && next.startsWith(`${GRAPH}/`) ? next : undefined;
        }
      }
      out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
      return { messages: out.slice(0, max), truncated: truncated || out.length > max };
    },
    async read(m) {
      if (!GRAPH_MSG_ID.test(m.id)) throw new FolderError('item_missing', 'not a message of this mailbox');
      return http.getBytes(`${GRAPH}/me/messages/${encodeURIComponent(m.id)}/$value`, MAILBOX_LIMITS.maxMessageBytes);
    },
  };
}

// ------------------------------------------------------------------------------------------------------------------- Gmail API

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const GMAIL_ID = /^[A-Za-z0-9]{1,64}$/;
const GMAIL_LABEL = /^[A-Za-z0-9_-]{1,100}$/;

/** Gmail through its API (`gmail.readonly`). Folders are label ids (`INBOX`, or a user label's id). */
export function gmailMailboxPort(labels: readonly string[], http: DriveHttp): MailboxPort {
  const wanted = labels.length > 0 ? labels : ['INBOX'];
  for (const l of wanted) if (!GMAIL_LABEL.test(l)) throw new FolderError('root_invalid', 'that is not a Gmail label');
  return {
    async list(since, max) {
      const after = Math.floor(Date.parse(since) / 1000);
      // Gmail lists newest first and cannot be asked otherwise: collect the ids (cheap, bounded), then keep the oldest `max`.
      const ids = new Set<string>();
      let truncated = false;
      const cap = max * 10;
      for (const label of wanted) {
        let pageToken: string | undefined;
        do {
          const url =
            `${GMAIL}/messages?labelIds=${encodeURIComponent(label)}&q=${encodeURIComponent(`after:${after}`)}&maxResults=100` +
            (pageToken !== undefined ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
          const page = obj(await http.getJson(url));
          for (const raw of Array.isArray(page['messages']) ? page['messages'] : []) {
            const id = str(obj(raw)['id']);
            if (id !== undefined && GMAIL_ID.test(id)) ids.add(id);
          }
          pageToken = str(page['nextPageToken']);
          if (ids.size >= cap && pageToken !== undefined) {
            truncated = true;
            pageToken = undefined;
          }
        } while (pageToken !== undefined);
      }
      const out: MailboxMessage[] = [];
      const all = [...ids];
      const oldest = all.slice(Math.max(0, all.length - max));
      for (const id of oldest) {
        const m = obj(await http.getJson(`${GMAIL}/messages/${id}?format=metadata&metadataHeaders=Subject`));
        const headers = Array.isArray(obj(m['payload'])['headers']) ? (obj(m['payload'])['headers'] as unknown[]) : [];
        const subject = str(obj(headers.find((h) => str(obj(h)['name'])?.toLowerCase() === 'subject'))['value']) ?? '';
        const internal = Number(str(m['internalDate']) ?? NaN);
        const size = Number(m['sizeEstimate'] ?? 0);
        out.push({
          id,
          sizeBytes: Number.isFinite(size) ? size : 0,
          receivedAt: Number.isFinite(internal) ? new Date(internal).toISOString() : new Date(since).toISOString(),
          subject,
        });
      }
      out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
      return { messages: out, truncated: truncated || all.length > max };
    },
    async read(m) {
      if (!GMAIL_ID.test(m.id)) throw new FolderError('item_missing', 'not a message of this mailbox');
      const r = obj(await http.getJson(`${GMAIL}/messages/${m.id}?format=raw`));
      const raw = str(r['raw']);
      if (raw === undefined) throw new FolderError('remote_unavailable', 'Gmail did not return the message');
      const bytes = Buffer.from(raw, 'base64url');
      if (bytes.length > MAILBOX_LIMITS.maxMessageBytes) throw new FolderError('remote_unavailable', 'the message is larger than XO reads');
      return new Uint8Array(bytes);
    },
  };
}

/** Hosts each API lives on: the egress allowlist for a mailbox connection is exactly this. */
export const MAILBOX_API_HOSTS: Readonly<Record<'microsoft_graph' | 'gmail_api', readonly string[]>> = {
  microsoft_graph: ['graph.microsoft.com'],
  gmail_api: ['gmail.googleapis.com'],
};
