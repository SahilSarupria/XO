/**
 * In-memory mail servers for tests, rehearsals and the dummy experiment: one store of messages served over IMAP and POP3 on
 * loopback, plain text. They speak only what XO's readers use, and record every command so a test can prove nothing changed the
 * mailbox (no STORE, no DELE, no EXPUNGE, no plain FETCH that would set \Seen).
 */
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

export interface FakeStoredMessage {
  readonly folder: string;
  readonly uid: number;
  /** RFC 822 text, CRLF line endings. */
  readonly raw: string;
  readonly receivedAt: string;
}

export interface FakeMailStore {
  readonly user: string;
  readonly password: string;
  /** XOAUTH2 bearer token accepted, if any. */
  readonly accessToken?: string;
  readonly uidValidity: number;
  readonly messages: FakeStoredMessage[];
  readonly folders: string[];
}

export function fakeMailStore(user: string, password: string, extra: Partial<FakeMailStore> = {}): FakeMailStore {
  return { user, password, uidValidity: 7, messages: [], folders: ['INBOX', 'Sent', 'Statements'], ...extra };
}

/** Adds a message, giving it the next UID in its folder. */
export function deliver(store: FakeMailStore, raw: string, receivedAt: string, folder = 'INBOX'): FakeStoredMessage {
  const uid = Math.max(0, ...store.messages.filter((m) => m.folder === folder).map((m) => m.uid)) + 1;
  const m = { folder, uid, raw: raw.replace(/\r?\n/g, '\r\n'), receivedAt };
  store.messages.push(m);
  return m;
}

export interface FakeMailServer {
  readonly port: number;
  /** Every command line received, with secrets masked. */
  readonly commands: string[];
  close(): Promise<void>;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const internalDate = (iso: string): string => {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
};
const parseImapDate = (s: string): number => {
  const m = /^(\d{1,2})-(\w{3})-(\d{4})$/.exec(s);
  return m === null ? 0 : Date.UTC(Number(m[3]), MONTHS.indexOf(m[2]!), Number(m[1]));
};
const headerBlock = (raw: string): string => raw.slice(0, raw.indexOf('\r\n\r\n') + 4 || raw.length);
const pickHeaders = (raw: string, names: string[]): string =>
  headerBlock(raw)
    .split(/\r\n(?![ \t])/)
    .filter((l) => names.some((n) => l.toLowerCase().startsWith(`${n.toLowerCase()}:`)))
    .map((l) => `${l}\r\n`)
    .join('') + '\r\n';

async function listen(server: Server): Promise<number> {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return (server.address() as AddressInfo).port;
}

function lines(s: Socket, onLine: (l: string) => unknown): void {
  let buf = '';
  s.setEncoding('latin1');
  s.on('error', () => undefined);
  s.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const l = buf.slice(0, i);
      buf = buf.slice(i + 2);
      onLine(l);
    }
  });
}

export async function fakeImapServer(store: FakeMailStore): Promise<FakeMailServer> {
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.write('* OK fake IMAP4rev1 ready\r\n');
    let authed = false;
    let folder: string | undefined;
    lines(s, (line): unknown => {
      const [tag = '', cmdRaw = '', ...rest] = line.split(' ');
      const cmd = cmdRaw.toUpperCase();
      commands.push(cmd === 'LOGIN' || cmd === 'AUTHENTICATE' ? `${cmd} ***` : `${cmd} ${rest.join(' ')}`.trim());
      const no = (t: string) => s.write(`${tag} NO ${t}\r\n`);
      if (cmd === 'LOGIN') {
        const m = /^"((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/.exec(rest.join(' '));
        authed = m !== null && m[1] === store.user && m[2]!.replace(/\\(.)/g, '$1') === store.password;
        return authed ? s.write(`${tag} OK logged in\r\n`) : no('[AUTHENTICATIONFAILED] invalid credentials');
      }
      if (cmd === 'AUTHENTICATE') {
        const decoded = Buffer.from(rest[1] ?? '', 'base64').toString('utf8');
        authed = store.accessToken !== undefined && decoded === `user=${store.user}\u0001auth=Bearer ${store.accessToken}\u0001\u0001`;
        return authed ? s.write(`${tag} OK authenticated\r\n`) : no('[AUTHENTICATIONFAILED] invalid token');
      }
      if (cmd === 'LOGOUT') {
        s.write(`* BYE\r\n${tag} OK bye\r\n`);
        return void s.end();
      }
      if (!authed) return s.write(`${tag} BAD not authenticated\r\n`);
      if (cmd === 'LIST') {
        for (const f of store.folders) s.write(`* LIST (\\HasNoChildren${f === 'Sent' ? ' \\Sent' : ''}) "/" "${f}"\r\n`);
        return s.write(`${tag} OK done\r\n`);
      }
      if (cmd === 'EXAMINE') {
        const name = /^"(.*)"$/.exec(rest.join(' '))?.[1];
        if (name === undefined || !store.folders.includes(name)) return no('no such folder');
        folder = name;
        const n = store.messages.filter((m) => m.folder === name).length;
        return s.write(`* ${n} EXISTS\r\n* OK [UIDVALIDITY ${store.uidValidity}] ok\r\n${tag} OK [READ-ONLY] done\r\n`);
      }
      if (cmd === 'UID' && folder !== undefined) {
        const sub = (rest[0] ?? '').toUpperCase();
        const inFolder = store.messages.filter((m) => m.folder === folder);
        if (sub === 'SEARCH') {
          const since = rest[1]?.toUpperCase() === 'SINCE' ? parseImapDate(rest[2] ?? '') : 0;
          const hits = inFolder.filter((m) => Date.parse(m.receivedAt) >= since).map((m) => m.uid);
          return s.write(`* SEARCH${hits.length > 0 ? ` ${hits.join(' ')}` : ''}\r\n${tag} OK done\r\n`);
        }
        if (sub === 'FETCH') {
          const want = new Set((rest[1] ?? '').split(',').map(Number));
          const what = rest.slice(2).join(' ').toUpperCase();
          if (!what.includes('PEEK')) return s.write(`${tag} BAD XO must never fetch without PEEK\r\n`);
          inFolder
            .filter((m) => want.has(m.uid))
            .forEach((m, i) => {
              if (what.includes('BODY.PEEK[]')) {
                const b = Buffer.from(m.raw, 'latin1');
                s.write(`* ${i + 1} FETCH (UID ${m.uid} BODY[] {${b.length}}\r\n`);
                s.write(b);
                s.write(')\r\n');
              } else {
                const h = Buffer.from(pickHeaders(m.raw, ['Subject', 'Date']), 'latin1');
                s.write(
                  `* ${i + 1} FETCH (UID ${m.uid} RFC822.SIZE ${Buffer.byteLength(m.raw, 'latin1')} INTERNALDATE "${internalDate(m.receivedAt)}" BODY[HEADER.FIELDS (SUBJECT DATE)] {${h.length}}\r\n`,
                );
                s.write(h);
                s.write(')\r\n');
              }
            });
          return s.write(`${tag} OK done\r\n`);
        }
      }
      return s.write(`${tag} BAD unsupported\r\n`);
    });
  });
  const port = await listen(server);
  return {
    port,
    commands,
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise((r) => server.close(() => r()));
    },
  };
}

/** POP3 has no folders: it serves the INBOX messages only, oldest first, as a real server does. */
export async function fakePop3Server(store: FakeMailStore): Promise<FakeMailServer> {
  const commands: string[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
    s.write('+OK fake POP3 ready\r\n');
    let user: string | undefined;
    let authed = false;
    const inbox = () => store.messages.filter((m) => m.folder === 'INBOX').sort((a, b) => a.uid - b.uid);
    const multi = (head: string, body: string[]) =>
      s.write(`+OK ${head}\r\n${body.map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n')}${body.length > 0 ? '\r\n' : ''}.\r\n`);
    lines(s, (line): unknown => {
      const [cmdRaw = '', ...args] = line.split(' ');
      const cmd = cmdRaw.toUpperCase();
      commands.push(cmd === 'PASS' ? 'PASS ***' : line);
      if (cmd === 'USER') {
        user = args.join(' ');
        return s.write('+OK\r\n');
      }
      if (cmd === 'PASS') {
        authed = user === store.user && args.join(' ') === store.password;
        return s.write(authed ? '+OK logged in\r\n' : '-ERR [AUTH] invalid password\r\n');
      }
      if (cmd === 'QUIT') {
        s.write('+OK bye\r\n');
        return void s.end();
      }
      if (!authed) return s.write('-ERR not authenticated\r\n');
      const msgs = inbox();
      if (cmd === 'UIDL')
        return multi(
          '',
          msgs.map((m, i) => `${i + 1} uid-${store.uidValidity}-${m.uid}`),
        );
      if (cmd === 'LIST')
        return multi(
          '',
          msgs.map((m, i) => `${i + 1} ${Buffer.byteLength(m.raw, 'latin1')}`),
        );
      const m = msgs[Number(args[0]) - 1];
      if (m === undefined) return s.write('-ERR no such message\r\n');
      if (cmd === 'TOP')
        return multi(
          '',
          headerBlock(m.raw)
            .replace(/\r\n\r\n$/, '')
            .split('\r\n'),
        );
      if (cmd === 'RETR') return multi('', m.raw.replace(/\r\n$/, '').split('\r\n'));
      return s.write('-ERR XO never uses this command\r\n');
    });
  });
  const port = await listen(server);
  return {
    port,
    commands,
    close: () => {
      for (const s of sockets) s.destroy();
      return new Promise((r) => server.close(() => r()));
    },
  };
}
