import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  FolderError,
  gmailMailboxPort,
  graphMailboxPort,
  mailboxSourceReader,
  mailboxWindowStart,
  validMailboxLocation,
  type DriveHttp,
  type MailboxPort,
} from '../src/index.js';

const http = (routes: Record<string, unknown>, bytes: Record<string, string> = {}): DriveHttp & { seen: string[] } => {
  const seen: string[] = [];
  return {
    seen,
    async getJson(url) {
      seen.push(url);
      const hit = Object.entries(routes).find(([k]) => url.includes(k));
      if (hit === undefined) throw new Error(`unexpected ${url}`);
      return hit[1];
    },
    async getBytes(url) {
      seen.push(url);
      const hit = Object.entries(bytes).find(([k]) => url.includes(k));
      if (hit === undefined) throw new Error(`unexpected ${url}`);
      return new Uint8Array(Buffer.from(hit[1]));
    },
    async getPublicBytes() {
      throw new Error('not used');
    },
  };
};

describe('mailbox source connections (Phase 1.1)', () => {
  it('turns each message into an .eml item, a window the sync must not treat as removals', async () => {
    const port: MailboxPort = {
      async list() {
        return {
          messages: [
            { id: 'INBOX/7-1', sizeBytes: 900, receivedAt: '2026-11-03T09:00:00.000Z', subject: 'Payment advice: Oct / Nov' },
            { id: 'INBOX/7-2', sizeBytes: 900, receivedAt: '2026-11-04T09:00:00.000Z', subject: '' },
            { id: 'INBOX/7-3', sizeBytes: 90 * 1024 * 1024, receivedAt: '2026-11-05T09:00:00.000Z', subject: 'Huge' },
          ],
          truncated: true,
        };
      },
      async read(m) {
        return new TextEncoder().encode(`raw ${m.id}`);
      },
    };
    const r = mailboxSourceReader(port, '2026-11-01T00:00:00Z');
    const listing = await r.list();
    assert.equal(listing.window, true);
    assert.equal(listing.truncated, 'max_files');
    assert.deepEqual(
      listing.items.map((i) => [i.key, i.name, i.extension]),
      [
        ['mail/INBOX/7-1', '2026-11-03 Payment advice  Oct   Nov.eml'.replace(/\s+/g, ' '), '.eml'],
        ['mail/INBOX/7-2', '2026-11-04 No subject.eml', '.eml'],
      ],
    );
    assert.deepEqual(listing.skipped, { too_large: 1 });
    assert.equal(new TextDecoder().decode(await r.read(listing.items[0]!)), 'raw INBOX/7-1');
  });

  it('maps a refused sign-in to an unusable credential and anything else to an unreachable mailbox', async () => {
    const failing = (code: string, message: string): MailboxPort => ({
      list: async () => {
        throw Object.assign(new Error(message), { code });
      },
      read: async () => new Uint8Array(),
    });
    await assert.rejects(mailboxSourceReader(failing('DENIED', 'the mail server refused the sign-in'), '2026-01-01').list(), {
      code: 'credential_unusable',
    });
    await assert.rejects(
      mailboxSourceReader(failing('FAILED', 'timed out'), '2026-01-01').list(),
      (e) => e instanceof FolderError && e.code === 'remote_unavailable',
    );
  });

  it('starts each window a few days before the newest message held, never before the configured date', () => {
    const m = { protocol: 'imap' as const, credentialId: 'c', address: 'a@b.in', folders: [], since: '2026-10-01' };
    assert.equal(mailboxWindowStart(m, undefined), '2026-10-01T00:00:00.000Z');
    assert.equal(mailboxWindowStart(m, '2026-11-20T10:00:00.000Z'), '2026-11-17T10:00:00.000Z');
    assert.equal(mailboxWindowStart(m, '2026-10-02T00:00:00.000Z'), '2026-10-01T00:00:00.000Z');
    assert.equal(validMailboxLocation(m), true);
    assert.equal(validMailboxLocation({ ...m, folders: ['IN\r\nBOX'] }), false);
    assert.equal(validMailboxLocation({ ...m, address: 'not an address' }), false);
  });

  it('reads Outlook.com / Microsoft 365 through Graph: oldest first, bounded, raw MIME', async () => {
    const h = http(
      {
        '/me/mailFolders/inbox/messages': {
          value: [
            { id: 'AAMk1', subject: 'Statement', receivedDateTime: '2026-11-02T08:00:00Z' },
            { id: 'bad id!', subject: 'x', receivedDateTime: '2026-11-02T08:00:00Z' },
          ],
        },
      },
      { '/me/messages/AAMk1/$value': 'From: x\r\n\r\nhi' },
    );
    const p = graphMailboxPort([], h);
    const { messages } = await p.list('2026-11-01T00:00:00Z', 10);
    assert.deepEqual(
      messages.map((m) => m.id),
      ['AAMk1'],
    );
    assert.match(decodeURIComponent(h.seen[0]!), /receivedDateTime ge 2026-11-01T00:00:00.000Z.*receivedDateTime asc/);
    assert.equal(Buffer.from(await p.read(messages[0]!)).toString(), 'From: x\r\n\r\nhi');
    assert.throws(() => graphMailboxPort(['../me'], h), /not a mail folder/);
  });

  it('reads Gmail through its API: keeps the oldest when there are more than a sync takes', async () => {
    const h = http({
      'messages?labelIds=INBOX': { messages: [{ id: 'm3' }, { id: 'm2' }, { id: 'm1' }] },
      'messages/m1?format=metadata': {
        internalDate: String(Date.parse('2026-11-01T01:00:00Z')),
        sizeEstimate: 120,
        payload: { headers: [{ name: 'Subject', value: 'first' }] },
      },
      'messages/m2?format=metadata': {
        internalDate: String(Date.parse('2026-11-02T01:00:00Z')),
        sizeEstimate: 120,
        payload: { headers: [] },
      },
      'messages/m1?format=raw': { raw: Buffer.from('From: g\r\n\r\nraw').toString('base64url') },
    });
    const p = gmailMailboxPort([], h);
    const { messages, truncated } = await p.list('2026-10-31T00:00:00Z', 2);
    assert.equal(truncated, true);
    assert.deepEqual(
      messages.map((m) => [m.id, m.subject]),
      [
        ['m1', 'first'],
        ['m2', ''],
      ],
    );
    assert.match(decodeURIComponent(h.seen[0]!), /q=after:\d+/);
    assert.equal(Buffer.from(await p.read(messages[0]!)).toString(), 'From: g\r\n\r\nraw');
  });
});
