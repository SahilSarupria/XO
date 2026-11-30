import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  deliver,
  fakeImapServer,
  fakeMailStore,
  fakePop3Server,
  imapFolders,
  imapMailboxReader,
  pop3MailboxReader,
  type FakeMailServer,
} from '../src/index.js';

const msg = (subject: string, date: string, body = 'Hello') =>
  `From: insurer@example.com\nTo: broker@example.com\nSubject: ${subject}\nDate: ${new Date(date).toUTCString()}\nMessage-ID: <${subject.replace(/\W/g, '')}@example.com>\n\n${body}\n.leading dot line\n`;

describe('mailbox reading (Phase 1.1)', () => {
  const store = fakeMailStore('broker@example.com', 'p"ss\\word', { accessToken: 'tok-1' });
  deliver(store, msg('October statement', '2026-10-28T09:00:00Z'), '2026-10-28T09:00:00Z');
  deliver(store, msg('Payment advice', '2026-11-03T09:00:00Z'), '2026-11-03T09:00:00Z');
  deliver(store, msg('=?UTF-8?B?4oK5IHJlY2VpdmVk?=', '2026-11-10T09:00:00Z'), '2026-11-10T09:00:00Z');
  deliver(store, msg('Filed statement', '2026-11-11T09:00:00Z'), '2026-11-11T09:00:00Z', 'Statements');
  let imap: FakeMailServer;
  let pop: FakeMailServer;
  const o = { allowLoopback: true };
  before(async () => {
    imap = await fakeImapServer(store);
    pop = await fakePop3Server(store);
  });
  after(async () => {
    await imap.close();
    await pop.close();
  });
  const server = (port: number, extra = {}) => ({ host: '127.0.0.1', port, security: 'none' as const, user: store.user, ...extra });

  it('IMAP lists folders, then lists and reads messages since a date without changing anything', async () => {
    assert.deepEqual(await imapFolders(server(imap.port, { password: store.password }), o), ['INBOX', 'Sent', 'Statements']);
    const r = imapMailboxReader(server(imap.port, { password: store.password }), ['INBOX', 'Statements'], o);
    const { messages, truncated } = await r.list('2026-11-01T00:00:00Z', 10);
    assert.equal(truncated, false);
    assert.deepEqual(
      messages.map((m) => m.subject),
      ['Payment advice', '₹ received', 'Filed statement'],
    );
    assert.equal(messages[2]!.id, 'Statements/7-1');
    const bytes = Buffer.from(await r.read(messages[0]!)).toString('latin1');
    assert.equal(bytes, store.messages[1]!.raw);
    assert.ok(
      imap.commands.every((c) => !/^(STORE|EXPUNGE|SELECT|DELETE|COPY|MOVE)/.test(c)),
      imap.commands.join('\n'),
    );
  });

  it('IMAP signs in with XOAUTH2 and refuses a wrong password', async () => {
    const r = imapMailboxReader(server(imap.port, { accessToken: 'tok-1' }), [], o);
    assert.equal((await r.list('2026-01-01T00:00:00Z', 1)).truncated, true);
    await assert.rejects(imapMailboxReader(server(imap.port, { password: 'nope' }), [], o).list('2026-01-01T00:00:00Z', 5), {
      code: 'DENIED',
    });
  });

  it('IMAP refuses a changed folder (UIDVALIDITY) when reading', async () => {
    const r = imapMailboxReader(server(imap.port, { password: store.password }), [], o);
    await assert.rejects(r.read({ id: 'INBOX/99-1', folder: 'INBOX', sizeBytes: 1, receivedAt: '', subject: '' }), /changed/);
  });

  it('POP3 lists by the Date header, reads byte-exact, and never deletes', async () => {
    const r = pop3MailboxReader(server(pop.port, { password: store.password }), o);
    const { messages } = await r.list('2026-11-01T00:00:00Z', 10);
    assert.deepEqual(
      messages.map((m) => m.subject),
      ['Payment advice', '₹ received'],
    );
    assert.equal(Buffer.from(await r.read(messages[0]!)).toString('latin1'), store.messages[1]!.raw);
    assert.ok(pop.commands.every((c) => !/^(DELE|RSET)/i.test(c)));
    await assert.rejects(pop3MailboxReader(server(pop.port, { password: 'x' }), o).list('2026-01-01T00:00:00Z', 5), { code: 'DENIED' });
  });

  it('POP3 finds a date in a large mailbox in a few round trips, and pages forward so nothing is skipped', async () => {
    const big = fakeMailStore('busy@example.com', 'pw');
    for (let d = 0; d < 400; d++) {
      const at = new Date(Date.UTC(2026, 0, 1) + d * 6 * 3_600_000).toISOString();
      deliver(big, msg(`Mail ${d}`, at), at);
    }
    const server2 = await fakePop3Server(big);
    try {
      const r = pop3MailboxReader({ host: '127.0.0.1', port: server2.port, security: 'none', user: big.user, password: 'pw' }, o);
      const since = new Date(Date.UTC(2026, 0, 1) + 150 * 6 * 3_600_000).toISOString();
      const first = await r.list(since, 40);
      assert.equal(first.truncated, true);
      assert.deepEqual(
        [first.messages[0]!.subject, first.messages.at(-1)!.subject],
        ['Mail 150', 'Mail 189'],
        'the oldest on or after the date come first',
      );
      const tops = server2.commands.filter((c) => c.startsWith('TOP')).length;
      assert.ok(tops < 80, `${tops} header reads for 400 messages`);
      const next = await r.list(first.messages.at(-1)!.receivedAt, 500);
      assert.equal(next.truncated, false);
      assert.equal(next.messages.length, 400 - 189, 'the rest, from where the last page ended');
      const before = server2.commands.filter((c) => c.startsWith('PASS')).length;
      for (const m of next.messages.slice(0, 5))
        await pop3MailboxReader({ host: '127.0.0.1', port: server2.port, security: 'none', user: big.user, password: 'pw' }, o).read(m);
      assert.equal(server2.commands.filter((c) => c.startsWith('PASS')).length - before, 1, 'five reads, one sign-in');
    } finally {
      await server2.close();
    }
  });

  it('refuses this machine, private addresses and plain text off loopback', async () => {
    await assert.rejects(imapFolders(server(imap.port, { password: 'x' })), /this machine/);
    await assert.rejects(imapFolders({ host: '10.0.0.5', port: 993, security: 'tls', user: 'u', password: 'p' }), /private/);
    await assert.rejects(imapFolders({ host: 'mail.example.com', port: 143, security: 'none', user: 'u', password: 'p' }), /without TLS/);
  });
});
