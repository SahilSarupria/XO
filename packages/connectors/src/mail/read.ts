/**
 * Phase 1.1 (ADR 0068) — reading a mailbox, never changing it. Two protocols any host speaks, so any provider works (Rediffmail,
 * company domains, Outlook.com, Gmail, Zoho, …):
 *
 * - IMAP: LOGIN or XOAUTH2, LIST, EXAMINE (read-only), UID SEARCH SINCE, UID FETCH with BODY.PEEK (no \Seen flag is set).
 * - POP3: USER/PASS, UIDL, LIST, TOP (headers), RETR. Never DELE: a message stays on the server.
 *
 * The connection is pinned to the address the host name resolved to, and a private, loopback or link-local address is refused
 * (a mailbox setting cannot be used to reach the instance's own network), except loopback when a test explicitly allows it.
 * Credentials travel only after TLS. Every message read is bounded in size.
 */
import { lookup } from 'node:dns/promises';
import { connect as netConnect, isIP, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { isPrivateAddress } from '../net.js';
import { ConnectorError } from '../types.js';

export interface MailboxServer {
  readonly host: string;
  readonly port: number;
  /** `tls` (implicit TLS, 993/995) always; `none` only for loopback test servers. */
  readonly security: 'tls' | 'none';
  readonly user: string;
  readonly password?: string;
  /** OAuth (XOAUTH2) for providers that refuse passwords (Outlook.com, Gmail). IMAP only. */
  readonly accessToken?: string;
}

export interface MailReadOptions {
  /** Tests only: allow loopback hosts. */
  readonly allowLoopback?: boolean;
  readonly timeoutMs?: number;
  /** Largest message read, in bytes (default 30 MiB). */
  readonly maxMessageBytes?: number;
}

/** One message as listed: enough to decide whether to read it, without reading it. */
export interface ListedMessage {
  /** Stable within the mailbox: IMAP `<folder>/<uidvalidity>-<uid>`, POP3 `<uidl>`. */
  readonly id: string;
  readonly folder: string;
  readonly sizeBytes: number;
  /** When the server received it (IMAP INTERNALDATE), or the Date header (POP3), ISO. */
  readonly receivedAt: string;
  readonly subject: string;
}

const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

async function openSocket(server: MailboxServer, o: MailReadOptions): Promise<Socket> {
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(server.host)) throw new ConnectorError('DENIED', 'the mail host is not a valid host name');
  if (!Number.isInteger(server.port) || server.port < 1 || server.port > 65535) throw new ConnectorError('DENIED', 'invalid mail port');
  const loopback = LOOPBACK.has(server.host);
  if (loopback && o.allowLoopback !== true) throw new ConnectorError('DENIED', 'the mail host is this machine');
  if (server.security === 'none' && !loopback) throw new ConnectorError('DENIED', 'refusing to send credentials without TLS');
  let address = server.host;
  if (!loopback) {
    const found = isIP(server.host) !== 0 ? { address: server.host } : await lookup(server.host).catch(() => undefined);
    if (found === undefined) throw new ConnectorError('FAILED', `the mail host ${server.host} could not be found`);
    if (isPrivateAddress(found.address)) throw new ConnectorError('DENIED', 'the mail host resolves to a private address');
    address = found.address;
  }
  const timeout = o.timeoutMs ?? 30_000;
  return new Promise<Socket>((resolve, reject) => {
    const onError = (e: Error) => reject(new ConnectorError('FAILED', `could not connect to the mail server: ${e.message}`));
    const s =
      server.security === 'tls'
        ? tlsConnect({ host: address, port: server.port, servername: server.host, minVersion: 'TLSv1.2' }, () => resolve(s))
        : netConnect({ host: address === 'localhost' ? '127.0.0.1' : address, port: server.port }, () => resolve(s));
    s.setTimeout(timeout, () => s.destroy(new Error('timed out')));
    s.once('error', onError);
  });
}

/** A byte-exact reader over the socket: lines, and IMAP literals `{n}` without decoding them. */
class Wire {
  private buf = Buffer.alloc(0);
  private waiter: (() => void) | undefined;
  private failure: Error | undefined;
  constructor(private readonly sock: Socket) {
    sock.on('data', (d: Buffer) => {
      this.buf = Buffer.concat([this.buf, d]);
      this.wake();
    });
    sock.on('close', () => {
      this.failure ??= new ConnectorError('FAILED', 'the mail server closed the connection');
      this.wake();
    });
    sock.on('error', (e) => {
      this.failure = new ConnectorError('FAILED', `mail connection failed: ${e.message}`);
      this.wake();
    });
  }
  private wake(): void {
    const w = this.waiter;
    this.waiter = undefined;
    w?.();
  }
  private async more(): Promise<void> {
    if (this.failure !== undefined) throw this.failure;
    await new Promise<void>((r) => (this.waiter = r));
    if (this.failure !== undefined && this.buf.length === 0) throw this.failure;
  }
  async line(max = 64 * 1024): Promise<string> {
    for (;;) {
      const i = this.buf.indexOf('\r\n');
      if (i >= 0) {
        const l = this.buf.subarray(0, i).toString('latin1');
        this.buf = this.buf.subarray(i + 2);
        return l;
      }
      if (this.buf.length > max) throw new ConnectorError('FAILED', 'the mail server sent a line that is too long');
      await this.more();
    }
  }
  async bytes(n: number): Promise<Buffer> {
    while (this.buf.length < n) await this.more();
    const b = this.buf.subarray(0, n);
    this.buf = this.buf.subarray(n);
    return Buffer.from(b);
  }
  write(s: string): void {
    this.sock.write(s);
  }
  destroy(): void {
    this.sock.destroy();
  }
}

// ---- IMAP ----

const q = (s: string): string => `"${s.replace(/[\\"]/g, '\\$&')}"`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const imapDate = (iso: string): string => {
  const d = new Date(iso);
  return `${d.getUTCDate()}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
};

/** An untagged response with its literals, in order. */
interface Untagged {
  readonly text: string;
  readonly literals: readonly Buffer[];
}

class ImapSession {
  private n = 0;
  constructor(
    private readonly wire: Wire,
    private readonly maxLiteral: number,
  ) {}
  async greeting(): Promise<void> {
    const l = await this.wire.line();
    if (!/^\* (OK|PREAUTH)/i.test(l)) throw new ConnectorError('FAILED', 'the server is not an IMAP server');
  }
  async cmd(command: string): Promise<{ ok: boolean; untagged: Untagged[]; status: string }> {
    const tag = `x${++this.n}`;
    this.wire.write(`${tag} ${command}\r\n`);
    const untagged: Untagged[] = [];
    for (;;) {
      let l = await this.wire.line();
      if (l.startsWith('+')) {
        // a continuation request we did not ask for (for example a failed XOAUTH2 challenge): answer empty to get the final status
        this.wire.write('\r\n');
        continue;
      }
      if (l.startsWith(`${tag} `)) return { ok: /^\S+ OK/i.test(l), untagged, status: l.slice(tag.length + 1) };
      const literals: Buffer[] = [];
      let text = '';
      for (;;) {
        const m = /\{(\d+)\}$/.exec(l);
        if (m === null) {
          text += l;
          break;
        }
        const size = Number(m[1]);
        if (size > this.maxLiteral) throw new ConnectorError('FAILED', 'a message is larger than XO reads');
        text += `${l.slice(0, m.index)}\u0000${literals.length}\u0000`;
        literals.push(await this.wire.bytes(size));
        l = await this.wire.line();
      }
      untagged.push({ text, literals });
    }
  }
}

async function imapOpen(server: MailboxServer, o: MailReadOptions): Promise<{ session: ImapSession; wire: Wire }> {
  const sock = await openSocket(server, o);
  const wire = new Wire(sock);
  const session = new ImapSession(wire, o.maxMessageBytes ?? 30 * 1024 * 1024);
  try {
    await session.greeting();
    let auth;
    if (server.accessToken !== undefined) {
      const x = Buffer.from(`user=${server.user}\u0001auth=Bearer ${server.accessToken}\u0001\u0001`).toString('base64');
      auth = await session.cmd(`AUTHENTICATE XOAUTH2 ${x}`);
    } else if (server.password !== undefined) auth = await session.cmd(`LOGIN ${q(server.user)} ${q(server.password)}`);
    else throw new ConnectorError('DENIED', 'no credential for the mailbox');
    if (!auth.ok) throw new ConnectorError('DENIED', 'the mail server refused the sign-in');
    return { session, wire };
  } catch (e) {
    wire.destroy();
    throw e;
  }
}

const folderOf = (t: string): string | undefined => {
  const m = /\)\s+(?:"[^"]*"|NIL)\s+(?:"((?:[^"\\]|\\.)*)"|(\S+))\s*$/.exec(t);
  return m === null ? undefined : (m[1] ?? m[2])?.replace(/\\(.)/g, '$1');
};

/** The folders of an IMAP mailbox, for choosing which ones XO reads. */
export async function imapFolders(server: MailboxServer, o: MailReadOptions = {}): Promise<string[]> {
  const { session, wire } = await imapOpen(server, o);
  try {
    const r = await session.cmd('LIST "" "*"');
    if (!r.ok) throw new ConnectorError('FAILED', 'the mail server would not list folders');
    return r.untagged
      .filter((u) => /^\* LIST /i.test(u.text) && !/\\Noselect/i.test(u.text))
      .map((u) => folderOf(u.text))
      .filter((f): f is string => f !== undefined)
      .sort();
  } finally {
    await session.cmd('LOGOUT').catch(() => undefined);
    wire.destroy();
  }
}

export interface MailboxReader {
  /**
   * The OLDEST `max` messages received on or after `since`, oldest first; `truncated` when there were more. Oldest first lets a
   * caller walk a large mailbox forward, sync by sync, without keeping a cursor.
   */
  list(since: string, max: number): Promise<{ messages: ListedMessage[]; truncated: boolean }>;
  /** The whole message as received (RFC 822 bytes). Throws when it is gone or too large. */
  read(m: ListedMessage): Promise<Uint8Array>;
}

const decodeHeader = (raw: string): string =>
  raw.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_all, charset: string, enc: string, text: string) => {
    try {
      const bytes =
        enc.toUpperCase() === 'B'
          ? Buffer.from(text, 'base64')
          : Buffer.from(
              text.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16))),
              'latin1',
            );
      return new TextDecoder(/utf-?8/i.test(charset) ? 'utf-8' : 'latin1').decode(bytes);
    } catch {
      return text;
    }
  });
const headerValue = (headers: string, name: string): string => {
  const m = new RegExp(`^${name}:[ \\t]*(.*(?:\\r?\\n[ \\t].*)*)`, 'im').exec(headers);
  return m === null ? '' : decodeHeader(m[1]!.replace(/\r?\n[ \t]+/g, ' ').trim());
};
const isoOr = (s: string, fallback: string): string => {
  const t = Date.parse(s);
  return Number.isNaN(t) ? fallback : new Date(t).toISOString();
};

/** An IMAP mailbox, read through the folders named (default INBOX). */
export function imapMailboxReader(server: MailboxServer, folders: readonly string[], o: MailReadOptions = {}): MailboxReader {
  const wanted = folders.length > 0 ? folders : ['INBOX'];
  return {
    async list(since, max) {
      const { session, wire } = await imapOpen(server, o);
      const out: ListedMessage[] = [];
      let truncated = false;
      try {
        for (const folder of wanted) {
          const ex = await session.cmd(`EXAMINE ${q(folder)}`);
          if (!ex.ok) throw new ConnectorError('FAILED', `the folder ${folder} could not be opened`);
          const validity = ex.untagged.map((u) => /UIDVALIDITY (\d+)/i.exec(u.text)?.[1]).find((x) => x !== undefined) ?? '0';
          const found = await session.cmd(`UID SEARCH SINCE ${imapDate(since)}`);
          if (!found.ok) throw new ConnectorError('FAILED', 'the mail server could not search the folder');
          const uids = found.untagged
            .filter((u) => /^\* SEARCH/i.test(u.text))
            .flatMap((u) => u.text.slice(8).trim().split(/\s+/))
            .filter((x) => /^\d+$/.test(x))
            .map(Number)
            .sort((a, b) => a - b);
          if (uids.length > max) truncated = true;
          const take = uids.slice(0, max);
          for (let i = 0; i < take.length; i += 100) {
            const set = take.slice(i, i + 100).join(',');
            const f = await session.cmd(`UID FETCH ${set} (UID RFC822.SIZE INTERNALDATE BODY.PEEK[HEADER.FIELDS (SUBJECT DATE)])`);
            if (!f.ok) throw new ConnectorError('FAILED', 'the mail server could not list the messages');
            for (const u of f.untagged) {
              const uid = /UID (\d+)/i.exec(u.text)?.[1];
              if (uid === undefined) continue;
              const size = Number(/RFC822\.SIZE (\d+)/i.exec(u.text)?.[1] ?? 0);
              const internal = /INTERNALDATE "([^"]+)"/i.exec(u.text)?.[1] ?? '';
              const headers = u.literals[0]?.toString('latin1') ?? '';
              out.push({
                id: `${folder}/${validity}-${uid}`,
                folder,
                sizeBytes: size,
                receivedAt: isoOr(internal, isoOr(headerValue(headers, 'Date'), since)),
                subject: headerValue(headers, 'Subject'),
              });
            }
          }
        }
        await session.cmd('LOGOUT').catch(() => undefined);
      } finally {
        wire.destroy();
      }
      out.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
      return { messages: out.slice(0, max), truncated: truncated || out.length > max };
    },
    async read(m) {
      const at = m.id.lastIndexOf('/');
      const folder = m.id.slice(0, at);
      const [validity, uid] = m.id.slice(at + 1).split('-');
      if (!/^\d+$/.test(uid ?? '')) throw new ConnectorError('DENIED', 'not a message of this mailbox');
      const { session, wire } = await imapOpen(server, o);
      try {
        const ex = await session.cmd(`EXAMINE ${q(folder)}`);
        const now = ex.untagged.map((u) => /UIDVALIDITY (\d+)/i.exec(u.text)?.[1]).find((x) => x !== undefined) ?? '0';
        if (!ex.ok || now !== validity) throw new ConnectorError('FAILED', 'the folder changed; list it again');
        const f = await session.cmd(`UID FETCH ${uid} (BODY.PEEK[])`);
        const lit = f.untagged.find((u) => u.literals.length > 0)?.literals[0];
        if (!f.ok || lit === undefined) throw new ConnectorError('FAILED', 'the message is no longer there');
        await session.cmd('LOGOUT').catch(() => undefined);
        return new Uint8Array(lit);
      } finally {
        wire.destroy();
      }
    },
  };
}

// ---- POP3 ----

class Pop3Session {
  constructor(private readonly wire: Wire) {}
  async ok(): Promise<string> {
    const l = await this.wire.line();
    if (!l.startsWith('+OK')) throw new ConnectorError(/auth|pass|user|login/i.test(l) ? 'DENIED' : 'FAILED', 'the mail server refused');
    return l;
  }
  async cmd(c: string): Promise<string> {
    this.wire.write(`${c}\r\n`);
    return this.ok();
  }
  /** A multi-line answer, dot-unstuffed, as bytes (lines joined with CRLF). */
  async multi(c: string, max: number): Promise<Buffer> {
    await this.cmd(c);
    const parts: Buffer[] = [];
    let total = 0;
    for (;;) {
      const l = await this.wire.line(max + 2);
      if (l === '.') break;
      const line = Buffer.from(l.startsWith('..') ? l.slice(1) : l, 'latin1');
      total += line.length + 2;
      if (total > max) throw new ConnectorError('FAILED', 'a message is larger than XO reads');
      parts.push(line, Buffer.from('\r\n'));
    }
    return Buffer.concat(parts);
  }
}

async function popOpen(server: MailboxServer, o: MailReadOptions): Promise<{ s: Pop3Session; wire: Wire }> {
  if (server.password === undefined) throw new ConnectorError('DENIED', 'POP3 needs the mailbox password');
  const wire = new Wire(await openSocket(server, o));
  const s = new Pop3Session(wire);
  try {
    await s.ok();
    await s.cmd(`USER ${server.user}`);
    await s.cmd(`PASS ${server.password}`);
    return { s, wire };
  } catch (e) {
    wire.destroy();
    throw e instanceof ConnectorError && e.code === 'DENIED' ? new ConnectorError('DENIED', 'the mail server refused the sign-in') : e;
  }
}

/**
 * A POP3 mailbox (for example free Rediffmail). POP3 has no folders and no search: XO lists the server's message ids, finds where
 * `since` falls by reading a few messages' headers (TOP n 0), and pages forward from there, oldest first. Nothing is ever deleted.
 */
/**
 * Signed-in POP3 sessions kept for a few seconds between reads, by server and account. Only the open connection is kept, never the
 * password: a reader made for the next read (with the password revealed again) finds the session and uses it.
 */
const popSessions = new Map<
  string,
  {
    open?: { s: Pop3Session; wire: Wire; ids: ReadonlyMap<string, string> } | undefined;
    idle?: ReturnType<typeof setTimeout> | undefined;
    queue: Promise<unknown>;
  }
>();

export function pop3MailboxReader(server: MailboxServer, o: MailReadOptions = {}): MailboxReader {
  const max = o.maxMessageBytes ?? 30 * 1024 * 1024;
  const key = `${server.host}:${server.port}:${server.user}`;
  const slot = popSessions.get(key) ?? { queue: Promise.resolve() };
  popSessions.set(key, slot);
  const close = () => {
    if (slot.idle !== undefined) clearTimeout(slot.idle);
    const open = slot.open;
    if (open === undefined) return;
    slot.open = undefined;
    void open.s
      .cmd('QUIT')
      .catch(() => undefined)
      .finally(() => open.wire.destroy());
  };
  return {
    async list(since, limit) {
      const { s, wire } = await popOpen(server, o);
      try {
        const uidl = (await s.multi('UIDL', 4 * 1024 * 1024))
          .toString('latin1')
          .split('\r\n')
          .filter(Boolean)
          .map((l) => l.split(' '))
          .filter((p): p is [string, string] => p[1] !== undefined && /^[\x21-\x7e]{1,70}$/.test(p[1]));
        const sizes = new Map(
          (await s.multi('LIST', 4 * 1024 * 1024))
            .toString('latin1')
            .split('\r\n')
            .filter(Boolean)
            .map((l) => l.split(' ').map(Number) as [number, number]),
        );
        const head = new Map<number, { receivedAt: string; subject: string }>();
        const headerAt = async (i: number) => {
          let h = head.get(i);
          if (h === undefined) {
            const headers = (await s.multi(`TOP ${uidl[i]![0]} 0`, 256 * 1024)).toString('latin1');
            h = { receivedAt: isoOr(headerValue(headers, 'Date'), new Date(0).toISOString()), subject: headerValue(headers, 'Subject') };
            head.set(i, h);
          }
          return h;
        };
        // The server keeps messages in arrival order, give or take. Find where `since` falls by halving (a few round trips, not one
        // per message), step back over a margin for mail dated out of order, then page forward, oldest first. Paging forward from
        // `since` means a mailbox with more new mail than one sync takes is read in full over the next syncs: nothing is skipped.
        let lo = 0;
        let hi = uidl.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if ((await headerAt(mid)).receivedAt < since) lo = mid + 1;
          else hi = mid;
        }
        const from = Math.max(0, lo - 20);
        const found: ListedMessage[] = [];
        let truncated = false;
        for (let i = from; i < uidl.length; i++) {
          const h = await headerAt(i);
          if (h.receivedAt < since) continue;
          if (found.length >= limit) {
            truncated = true;
            break;
          }
          const num = Number(uidl[i]![0]);
          found.push({ id: uidl[i]![1], folder: 'INBOX', sizeBytes: sizes.get(num) ?? 0, receivedAt: h.receivedAt, subject: h.subject });
        }
        found.sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));
        await s.cmd('QUIT').catch(() => undefined);
        return { messages: found, truncated };
      } finally {
        wire.destroy();
      }
    },
    read(m) {
      // Reads in one sync share one signed-in session (closed after a short pause), not a sign-in per message: mail servers limit
      // how often an account may sign in.
      const run = slot.queue.then(async () => {
        if (slot.idle !== undefined) clearTimeout(slot.idle);
        if (slot.open === undefined) {
          const { s, wire } = await popOpen(server, o);
          const ids = new Map(
            (await s.multi('UIDL', 4 * 1024 * 1024))
              .toString('latin1')
              .split('\r\n')
              .map((l) => l.split(' '))
              .filter((p) => p[1] !== undefined)
              .map((p) => [p[1]!, p[0]!] as const),
          );
          slot.open = { s, wire, ids };
        }
        const session = slot.open;
        try {
          const num = session.ids.get(m.id);
          if (num === undefined) throw new ConnectorError('FAILED', 'the message is no longer on the server');
          return new Uint8Array(await session.s.multi(`RETR ${num}`, max));
        } catch (e) {
          close();
          throw e;
        } finally {
          if (slot.open !== undefined) slot.idle = setTimeout(close, 3000).unref();
        }
      });
      slot.queue = run.catch(() => undefined);
      return run;
    },
  };
}
