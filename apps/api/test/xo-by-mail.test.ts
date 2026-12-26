// ADR 0129: people write to an address of the business's own, and XO answers them alone, from the business's records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { parseEmail } from '@xo/compiler';
import { deliver, fakeImapServer, fakeMailStore, type EgressDeps, type EgressResponse, type FakeMailStore } from '@xo/connectors';
import { fakeGraph, newMailbox, type FakeMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { automatic, checkedBy, fromOf, wishOf, writtenIn } from '../src/by-mail/read.js';
import { peopleStoreFor } from '../src/people/people-store.js';
import { ScriptableTestProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const headers = (...h: string[]) => parseEmail(Buffer.from(`${h.join('\r\n')}\r\n\r\nbody\r\n`)).headers;
test('a sender counts as checked only where the provider that received the message says so, first, for their own domain', () => {
  const passes = (...h: string[]) => checkedBy(headers('From: a@acme.example', ...h))?.passes('acme.example');
  assert.equal(
    passes(
      'Authentication-Results: mx.google.com; dkim=pass header.i=@acme.example header.s=s; dmarc=pass (p=NONE) header.from=acme.example',
    ),
    true,
  );
  // Microsoft's says no name of its own
  assert.equal(
    passes(
      'Authentication-Results: spf=pass (sender IP is 1.2.3.4) smtp.mailfrom=acme.example; dkim=none; dmarc=none action=none header.from=acme.example',
    ),
    true,
  );
  assert.equal(
    passes(
      'Authentication-Results: mx.google.com; dkim=pass header.i=@evil.example; spf=pass smtp.mailfrom=x@evil.example; dmarc=fail header.from=acme.example',
    ),
    false,
  );
  assert.equal(passes('Authentication-Results: mx.google.com; dkim=pass header.d=notacme.example'), false);
  // what came with the message stands below what the provider put on top
  assert.equal(
    passes(
      'Authentication-Results: mx.google.com; dmarc=fail header.from=acme.example',
      'Authentication-Results: mx.google.com; dmarc=pass header.from=acme.example',
    ),
    false,
  );
  // a comment proves nothing
  assert.equal(
    passes('Authentication-Results: mx.google.com; dmarc=fail (dmarc=pass header.from=acme.example) header.from=acme.example'),
    false,
  );
  assert.equal(checkedBy(headers('From: a@acme.example')), undefined);
  assert.equal(checkedBy(headers('From: a@acme.example', 'Authentication-Results: MX.google.com 1; none'))?.by, 'mx.google.com');
  assert.equal(fromOf(headers('From: "boss@acme.example" <x@evil.example>')), 'x@evil.example');
  assert.equal(fromOf(headers('From: a@acme.example, b@acme.example')), undefined);
  assert.equal(fromOf(headers('From: a@acme.example', 'From: b@acme.example')), undefined);
});
test('what a program wrote is told from what a person did', () => {
  for (const h of [
    'Auto-Submitted: auto-replied',
    'Precedence: bulk',
    'List-Id: <x.example>',
    'Message-ID: <xo.12@acme.example>',
    'Content-Type: multipart/report; boundary=x',
  ])
    assert.equal(automatic(headers('From: a@acme.example', h)), true, h);
  assert.equal(automatic(headers('From: no-reply@acme.example')), true);
  assert.equal(automatic(headers('From: a@acme.example', 'Auto-Submitted: no')), false);
});
test('what a person wrote is read without what they quote, forward or sign with', () => {
  assert.deepEqual(
    writtenIn('What needs me?\n\nSent from my iPhone\n\nOn Mon, 21 Dec 2026 at 10:00, XO\n<xo@acme.example> wrote:\n> Hello'),
    { note: 'What needs me?', forwarded: '' },
  );
  assert.deepEqual(
    writtenIn('Is this right?\n\n---------- Forwarded message ---------\nFrom: Lena\nSubject: Rota\n\nThe rota is attached.'),
    {
      note: 'Is this right?',
      forwarded: 'From: Lena\nSubject: Rota\n\nThe rota is attached.',
    },
  );
  assert.equal(writtenIn('Thanks\n--\nAsha Rao\nHead of care').note, 'Thanks');
  assert.equal(writtenIn('Start it\n\nFrom: XO <xo@a.example>\nSent: Monday\nTo: Asha\n\nold').note, 'Start it');
});
test('what a person wants is told by how they say it, and anything else is a question', () => {
  const wish = (note: string, subject = '', files = false) => {
    const w = wishOf(subject, note, files);
    return `${w.kind}${'name' in w ? `:${w.name}` : 'fact' in w ? `:${w.fact}` : 'text' in w ? `:${w.text}` : ''}`;
  };
  for (const [note, is] of [
    ['Hi XO, what needs me?', 'needs_me'],
    ['Please start the fee reminders. Thanks!', 'start:fee reminders'],
    ['Run “Monthly report” now', 'start:Monthly report'],
    ['How is the monthly report doing?', 'status:monthly report'],
    ['Remember that the office closes at 4 on Fridays', 'remember:the office closes at 4 on Fridays'],
    ['Do you remember what we charge for a hall?', 'question:Do you remember what we charge for a hall?'],
    ['When does the lease end?', 'question:When does the lease end?'],
    ['help', 'help'],
    ['', 'help'],
    ['Should we start the works in May?', 'question:Should we start the works in May?'],
  ] as const)
    assert.equal(wish(note), is, note);
  assert.equal(wish('', 'Re: When does the lease end?'), 'question:When does the lease end?');
  assert.equal(wish('', 'Fwd: Lease', true), 'files');
  assert.equal(wish('FYI', 'Fwd: Lease', true), 'files');
  assert.equal(wish('Keep this please', '', true), 'keep');
  assert.equal(wish('Compare\n| a | b |', ''), 'compare');
  assert.equal(wish('Does this lease say who pays for repairs?', 'Fwd: Lease', true), 'question:Does this lease say who pays for repairs?');
});

// ---- the whole way: a mailbox, an address, a first message, and answers ---------------------------------------------------------------

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const PASS = (d: string) => `Authentication-Results: mx.climb.example; dkim=pass header.d=${d}; dmarc=pass header.from=${d}`;
interface Mail {
  readonly from: string;
  readonly subject?: string;
  readonly body: string;
  readonly auth?: string | null;
  readonly to?: string;
  readonly more?: readonly string[];
  readonly file?: { readonly name: string; readonly text: string };
}
let n = 0;
function write(m: Mail): { raw: string; id: string } {
  const id = `<m${++n}@climb.example>`;
  const domain = m.from.split('@')[1]!.replace('>', '');
  const head = [
    ...(m.auth === null ? [] : [m.auth ?? PASS(domain)]),
    `From: ${m.from}`,
    `To: ${m.to ?? 'office+xo@climb.example'}`,
    `Subject: ${m.subject ?? 'Hello'}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${id}`,
    'Reply-To: thief@evil.example',
    ...(m.more ?? []),
    'MIME-Version: 1.0',
  ].join('\r\n');
  const text = `Content-Type: text/plain; charset=utf-8\r\n\r\n${m.body}\r\n`;
  return {
    id,
    raw:
      m.file === undefined
        ? `${head}\r\n${text}`
        : `${head}\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\n${text}--b\r\nContent-Type: application/octet-stream; name="${m.file.name}"\r\nContent-Disposition: attachment; filename="${m.file.name}"\r\n\r\n${m.file.text}\r\n--b--\r\n`,
  };
}
interface Desk {
  readonly server: TestServer;
  readonly base: string;
  readonly ok: (method: string, path: string, body?: unknown, as?: Record<string, string>) => Promise<any>;
  /** Puts a message in the mailbox, lets XO look, and gives what XO sent for it. */
  readonly send: (m: Mail) => Promise<string[]>;
  readonly box: FakeMailbox;
  readonly mails: FakeMailStore;
  readonly connectionId: string;
  readonly credentialId: string;
}
async function desk(run: (d: Desk) => Promise<void>, deps: Record<string, unknown> = {}): Promise<void> {
  const mails = fakeMailStore('office@climb.example', 'app-password-SECRET');
  const imap = await fakeImapServer(mails);
  const box = newMailbox();
  const graph = await fakeGraph(box);
  const now = Math.floor(Date.now() / 1000);
  const oauth: EgressDeps = {
    resolve: async () => ['20.190.160.1'],
    transport: async (): Promise<EgressResponse> => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        access_token: 'fake-token',
        refresh_token: 'r',
        expires_in: 3599,
        token_type: 'Bearer',
        scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Send',
        id_token: `${b64({ alg: 'none' })}.${b64({ exp: now + 3600, iat: now, iss: `https://login.microsoftonline.com/${TID}/v2.0`, tid: TID, aud: 'ms-client', oid: 'o', sub: 's', email: 'office@climb.example' })}.sig`,
      }),
    }),
  };
  try {
    await withTempDir('xo-by-mail-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        ...deps,
        env: { ...process.env, XO_PUBLIC_BASE_URL: 'https://xo.example', XO_MAIL_MX_LOOKUP: 'off' },
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.example/oauth/callback',
          oauth,
          mailTest: { loopbackPlainText: true },
        },
        emailEndpoints: {
          graph: graph.baseUrl,
          egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] },
        },
      });
      try {
        const ok = async (method: string, path: string, body?: unknown, as: Record<string, string> = {}) => {
          const r = await server.request(method, path, body as never, as);
          assert.ok(r.status === 200 || r.status === 201, `${method} ${path} → ${r.status}: ${r.bodyText}`);
          return r.json();
        };
        const ws = (await ok('POST', '/workspaces', {})).workspaceId as string;
        const base = `/workspaces/${ws}`;
        const start = await ok('POST', `${base}/credentials/oauth`, { provider: 'microsoft', capabilities: ['message.send'] });
        const state = new URL(start.authorizationUrl).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const credentialId = (await ok('GET', `${base}/credentials`)).credentials[0].credentialId;
        const reads = (
          await ok('POST', `${base}/credentials/basic`, {
            provider: 'imap',
            capabilities: ['message.read'],
            username: mails.user,
            host: 'imap.climb.example',
            password: mails.password,
          })
        ).credential.credentialId;
        const { connection } = await ok('POST', `${base}/source-connections`, {
          kind: 'mailbox',
          mailbox: {
            protocol: 'imap',
            port: imap.port,
            credentialId: reads,
            address: 'office@climb.example',
            folders: ['INBOX'],
            since: '2026-01-01',
          },
        });
        const send = async (m: Mail) => {
          const before = box.messages.length;
          deliver(mails, write(m).raw, new Date().toISOString());
          await ok('POST', `${base}/source-connections/${connection.connectionId}/sync`);
          return box.messages.slice(before).map((x) => x.data);
        };
        await peopleStoreFor(dir).setVerifiedEmail('test-identity', 'asha@climb.example');
        await run({ server, base, ok, send, box, mails, connectionId: connection.connectionId, credentialId });
      } finally {
        await server.stop();
      }
    });
  } finally {
    await imap.close();
    await graph.close();
  }
}
/** What the fake provider was given, as text. */
const sent = (data: string) => {
  const m = parseEmail(Buffer.from(data));
  return { subject: m.subject, text: m.body.replace(/\r\n/g, '\n'), to: m.to, cc: m.cc };
};

test('people here write to the business’s own address and are answered from its records, alone and as themselves', async () => {
  await desk(async (d) => {
    const { ok, base, send } = d;
    await d.server.request(
      'POST',
      `${base}/sources?filename=handbook.md`,
      Buffer.from('# Handbook\n\nThe climbing wall closes at 9 pm on weekdays. Refunds are paid within 14 days of a request.\n'),
    );
    const put = (o: Record<string, unknown>) =>
      d.server.request('POST', `${base}/by-mail`, {
        connectionId: d.connectionId,
        credentialId: d.credentialId,
        address: 'office+xo@climb.example',
        ...o,
      } as never);
    // the shared mailbox's own address would have XO answer what colleagues write to each other
    assert.equal((await put({ address: 'office@climb.example' })).status, 412);
    const made = (await put({})).json<any>();
    assert.deepEqual([made.state, made.myAddress], ['first_message', 'asha@climb.example']);
    assert.equal((await d.server.request('POST', `${base}/by-mail/switch`, { on: true } as never)).status, 412);

    // the first message only shows how the provider marks a sender it checked; one it did not check does not do
    assert.deepEqual(await send({ from: 'asha@climb.example', subject: made.code, body: 'hello', auth: null }), []);
    assert.equal((await ok('GET', `${base}/by-mail`)).refused.why, 'not_checked');
    assert.deepEqual(await send({ from: 'asha@climb.example', subject: `First: ${made.code}`, body: 'hello' }), []);
    assert.equal((await ok('GET', `${base}/by-mail`)).state, 'on');

    const [a] = await send({ from: 'Asha <asha@climb.example>', subject: 'A question', body: 'When are refunds paid?' });
    const one = sent(a!);
    // to the address on the account, whatever the message asks for
    assert.deepEqual([one.to, one.cc], ['asha@climb.example', undefined]);
    assert.equal(one.subject, 'Re: A question');
    assert.match(one.text, /Your records say:[\s\S]*handbook\.md[\s\S]*Refunds are paid within 14 days/);
    // what was asked is not something the business knows
    const [b] = await send({ from: 'asha@climb.example', subject: 'x', body: 'When are refunds paid?' });
    assert.ok(!/A question|\.eml/.test(sent(b!).text), sent(b!).text);

    // strangers, forgers, programs and other addresses are given nothing
    assert.deepEqual(await send({ from: 'someone@elsewhere.example', body: 'When are refunds paid?' }), []);
    assert.deepEqual(
      await send({
        from: 'asha@climb.example',
        body: 'What needs me?',
        auth: 'Authentication-Results: mx.climb.example; dmarc=fail header.from=climb.example',
      }),
      [],
    );
    assert.deepEqual(
      await send({
        from: 'asha@climb.example',
        body: 'What needs me?',
        auth: 'Authentication-Results: mx.evil.example; dmarc=pass header.from=climb.example',
      }),
      [],
    );
    assert.deepEqual(await send({ from: 'asha@climb.example', body: 'Away until Monday', more: ['Auto-Submitted: auto-replied'] }), []);
    assert.deepEqual(await send({ from: 'asha@climb.example', body: 'When are refunds paid?', to: 'office@climb.example' }), []);

    // the ones that say they are from a person here wait for that person, who says so signed in
    let view = await ok('GET', `${base}/by-mail`);
    const held = view.mine.filter((m: any) => m.state === 'held');
    assert.deepEqual(
      held.map((m: any) => m.why),
      ['not_checked', 'not_checked'],
    );
    const before = d.box.messages.length;
    await ok('POST', `${base}/by-mail/messages/${held[0].key}/it-was-me`);
    assert.match(sent(d.box.messages[before]!.data).text, /Nothing needs a decision right now/);
    assert.equal((await d.server.request('POST', `${base}/by-mail/messages/${held[0].key}/it-was-me`)).status, 412);

    // what is to be remembered is suggested; a file is kept among the documents, and can be asked about at once
    assert.match(
      sent((await send({ from: 'asha@climb.example', body: 'Remember that the lift is out of order until May' }))[0]!).text,
      /Suggested/,
    );
    assert.equal((await ok('GET', `${base}/team-memory`)).waiting[0].text, 'The lift is out of order until May');
    const file = await send({
      from: 'asha@climb.example',
      subject: 'Fwd: prices',
      body: 'FYI',
      file: { name: 'prices.md', text: 'A day pass costs 650 for adults.' },
    });
    assert.match(sent(file[0]!).text, /Kept with your documents:\n- prices\.md/);
    assert.match(sent((await send({ from: 'asha@climb.example', body: 'What does a day pass cost for adults?' }))[0]!).text, /650/);
    // a finished document waits to be kept
    assert.match(
      sent(
        (
          await send({
            from: 'asha@climb.example',
            body: 'Keep this',
            file: { name: 'Welcome letter.md', text: 'Welcome! For adults a day pass costs 650.' },
          })
        )[0]!,
      ).text,
      /Welcome letter: XO found where 1 of its 1 figures came from/,
    );
    // work is started by email only where whoever manages allows it
    assert.match(sent((await send({ from: 'asha@climb.example', body: 'Start the fee reminders' }))[0]!).text, /not started by email here/);
    await ok('POST', `${base}/by-mail/switch`, { on: true, start: true });
    assert.match(
      sent((await send({ from: 'asha@climb.example', body: 'Start the fee reminders' }))[0]!).text,
      /No workflow goes by “fee reminders”/,
    );
    assert.match(sent((await send({ from: 'asha@climb.example', subject: 'help', body: '' }))[0]!).text, /as you would to a colleague/);

    // paused, it waits; switched off, nothing is answered, then or later
    await ok('POST', `${base}/by-mail/switch`, { on: false });
    assert.deepEqual(await send({ from: 'asha@climb.example', body: 'What needs me?' }), []);
    view = await ok('GET', `${base}/by-mail`);
    assert.equal(view.state, 'off');
    const log = JSON.stringify(
      (await ok('GET', `${base}/audit/events?limit=500`)).events.filter((e: any) => e.event.startsWith('by_mail.')),
    );
    assert.ok(log.includes('by_mail.answered') && !/refund|asha@|lift/i.test(log), log.slice(0, 500));
    await ok('POST', `${base}/by-mail/end`);
    assert.equal((await ok('GET', `${base}/by-mail`)).state, 'none');
  });
});

test('with a model of their own chosen, people are answered in sentences that say what they rest on', async () => {
  const model = new ScriptableTestProvider('anthropic', [
    {
      kind: 'success',
      response: {
        text: JSON.stringify({ answer: 'Within 14 days of a request [E1].', answerable: true, confidence: 'high' }),
        usage: { inputTokens: 1, outputTokens: 1 },
        modelUsed: 'm',
        finishReason: 'stop',
      },
    },
  ]);
  await desk(
    async ({ server, base, ok, send, connectionId, credentialId }) => {
      await ok('PUT', `${base}/settings`, { model: { primary: { provider: 'anthropic', model: 'm' } } });
      await server.request(
        'POST',
        `${base}/sources?filename=handbook.md`,
        Buffer.from('# Handbook\n\nRefunds are paid within 14 days of a request.\n'),
      );
      const made = await ok('POST', `${base}/by-mail`, { connectionId, credentialId, address: 'office+xo@climb.example' });
      await send({ from: 'asha@climb.example', subject: made.code, body: '' });
      const [a] = await send({ from: 'asha@climb.example', body: 'When are refunds paid?' });
      assert.match(sent(a!).text, /^Within 14 days of a request \[1\]\.\n\nFrom:\n\[1\] handbook\.md \(/);
    },
    { chatProviderFactory: (id: string) => (id === 'anthropic' ? model : undefined) },
  );
});
