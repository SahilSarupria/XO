/**
 * ADR 0101 end to end, between two made-up companies (a joinery and a café it supplies):
 *
 *   - the café answers line by line on a page with no account and no script; a mistake in the form keeps what was typed;
 *   - its answers change nothing until a person at the joinery takes them in; a line it does not accept is marked disputed with its
 *     words, and "already paid" never counts as money received;
 *   - the link's secret is kept only as a digest, a new link ends the old one, and every link that opens nothing looks the same;
 *   - the café's own XO opens the same link, prepares the answer from the café's own bills, and a person there sends it;
 *   - when both keep the connection, the next month's request arrives by itself; either side can end that;
 *   - both hold the same signed record, which can be verified without XO.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import { digestOf } from '@xo/both-sides';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGraph, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
type Asked = {
  requestId: string;
  status: string;
  toTake: number;
  theirXo: string | null;
  standing: {
    counts: Record<string, number>;
    amounts: Record<string, number>;
    lines: { line: string; taken: boolean; answer?: { says: string } }[];
  };
};
type Made = { request: Asked; link: { path: string; url: string | null }; message: { subject: string; body: string }; delivered: boolean };

async function setUp(server: TestServer, dir: string) {
  const workspace = async (name: string) =>
    (await server.request('POST', '/workspaces', { name })).json<{ workspaceId: string }>().workspaceId;
  const joinery = await workspace('Northside Joinery');
  const cafe = await workspace('Kettle & Co');
  const call =
    (ws: string) =>
    async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
      const r = await server.request(method, `/workspaces/${ws}${path}`, body as never);
      assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
      return r.json<T>();
    };
  const a = call(joinery);
  const b = call(cafe);
  const { ledger } = await a<{ ledger: { ledgerId: string } }>('POST', '/ledgers', {
    name: 'Sales',
    policy: { currency: 'INR' },
    intake: {},
  });
  const record = async (reference: string, amount: number, party = 'Kettle & Co') =>
    appendFile(
      join(dir, joinery, 'ledgers', ledger.ledgerId, 'events.jsonl'),
      `${JSON.stringify({
        type: 'expected.recorded',
        at: new Date(Date.now() - 40 * 86_400_000).toISOString(),
        item: { id: `exp:${reference}`, reference, party, amount, dueDate: day(-10), evidence: [{ sourceId: 's' }] },
      })}\n`,
    );
  return { joinery, cafe, a, b, ledgerId: ledger.ledgerId, record };
}

const form = (server: TestServer, path: string, fields: Record<string, string>) =>
  server.request('POST', path, Buffer.from(new URLSearchParams(fields).toString()), {
    'content-type': 'application/x-www-form-urlencoded',
    authorization: '',
  });

test('another company answers line by line through a link; nothing changes here until a person takes the answers in', async () => {
  await withTempDir('xo-both-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, env: { ...process.env, XO_PUBLIC_BASE_URL: 'https://xo.example' } });
    try {
      const { joinery, a, ledgerId, record } = await setUp(server, dir);
      await record('NJ-1001', 12000);
      await record('NJ-1002', 8500.5);
      await record('NJ-1003', 4000);
      await record('NJ-1004', 990);
      await record('ZZ-1', 5, 'Someone Else');

      const made = await a<Made>('POST', '/both-sides', { ledgerId, party: 'kettle & co', message: 'Year-end check <b>please</b>' });
      assert.equal(made.request.standing.lines.length, 4, 'only this party’s lines');
      assert.match(made.link.url!, /^https:\/\/xo\.example\/api\/both-sides\/ws_/);
      assert.ok(made.message.body.includes(made.link.url!));
      assert.equal(made.delivered, false);
      // the secret itself is nowhere on disk
      const secret = made.link.path.split('.').at(-1)!;
      for (const f of await readdir(join(dir, joinery, 'state', 'both-sides', 'asked')))
        assert.ok(!(await readFile(join(dir, joinery, 'state', 'both-sides', 'asked', f), 'utf8')).includes(secret));

      // the page: no account, no script, nothing loaded, and what this side typed is text there
      const page = await server.request('GET', made.link.path, undefined, { authorization: '' });
      assert.equal(page.status, 200, page.bodyText);
      assert.match(page.bodyText, /Northside Joinery asks you to check 4 lines/);
      assert.match(page.bodyText, /₹25,490\.50<\/strong> in all/);
      assert.ok(page.bodyText.includes('Year-end check &lt;b&gt;please&lt;/b&gt;'));
      assert.ok(!/<script|<img|<link/i.test(page.bodyText));
      assert.ok(!page.bodyText.includes('ZZ-1'));

      // a mistake: the page says what is wrong and keeps what was typed
      const wrong = await form(server, made.link.path, {
        name: 'Asha',
        says_l1: 'agree',
        says_l3: 'dispute',
        email: 'asha@kettle.example',
      });
      assert.equal(wrong.status, 400);
      assert.match(wrong.bodyText, /NJ-1003: say why you do not accept it/);
      assert.match(wrong.bodyText, /name="says_l1" value="agree" checked/);
      assert.match(wrong.bodyText, /value="Asha"/);

      const sent = await form(server, made.link.path, {
        name: 'Asha <Rao>',
        email: 'asha@kettle.example',
        says_l1: 'agree',
        says_l2: 'paid',
        date_l2: day(-3),
        ref_l2: 'UTR 778',
        says_l3: 'dispute',
        note_l3: 'Two doors came back',
        send: 'answers',
      });
      assert.equal(sent.status, 200, sent.bodyText);
      assert.match(sent.bodyText, /3 of 4 lines are answered/);

      const L = `/ledgers/${ledgerId}`;
      type Ledger = {
        expected: { reference: string; status: string; received: number }[];
        summary: { outstanding: number; receivedTotal: number };
      };
      const before = await a<Ledger>('GET', L);
      assert.ok(
        before.expected.every((x) => x.status !== 'disputed'),
        'an answer alone changes nothing',
      );

      const { request } = await a<{ request: Asked }>('GET', `/both-sides/${made.request.requestId}`);
      assert.equal(request.status, 'part_answered');
      assert.deepEqual(request.standing.counts, { agree: 1, different: 0, paid: 1, dispute: 1, no_record: 0, waiting: 1 });
      assert.equal(request.toTake, 3);
      const took = await a<{ taken: number; markedDisputed: number; request: Asked }>(
        'POST',
        `/both-sides/${made.request.requestId}/take`,
        {},
      );
      assert.deepEqual([took.taken, took.markedDisputed, took.request.toTake], [3, 1, 0]);
      const after = await a<Ledger>('GET', L);
      assert.equal(after.expected.find((x) => x.reference === 'NJ-1003')!.status, 'disputed');
      assert.equal(after.expected.find((x) => x.reference === 'NJ-1002')!.received, 0, '“already paid” is not money received');
      assert.equal(after.summary.receivedTotal, 0);

      // they change an answer: it is open again here; taking it does not undo a person's mark
      await form(server, made.link.path, { name: 'Asha', says_l1: 'different', amount_l1: '11,000', send: 'agree_rest' });
      const again = (await a<{ request: Asked }>('GET', `/both-sides/${made.request.requestId}`)).request;
      assert.equal(again.status, 'answered');
      assert.equal(again.standing.counts['different'], 1);
      assert.ok(again.toTake > 0);

      // the record both keep, verified with Node alone
      const mine = await a<{ record: Record<string, unknown> }>('GET', `/both-sides/${made.request.requestId}/record`);
      const theirs = JSON.parse(
        (await server.request('GET', `${made.link.path}?record=1`, undefined, { authorization: '' })).bodyText,
      ) as Record<string, unknown>;
      assert.equal(theirs['requestDigest'], mine.record['requestDigest']);
      assert.deepEqual(theirs['replies'], mine.record['replies']);
      const {
        signature,
        note: _n,
        ...signed
      } = theirs as { signature: { value: string; publicKeyPem: string; digest: string }; note: string };
      assert.equal(signature.digest, digestOf(signed));
      assert.ok(
        verify(null, Buffer.from(signature.digest), createPublicKey(signature.publicKeyPem), Buffer.from(signature.value, 'base64')),
      );

      // a new link ends the old one; a withdrawn request, a wrong secret and nonsense all look the same
      const renewed = await a<{ link: { path: string } }>('POST', `/both-sides/${made.request.requestId}/link`, {});
      const closed = await server.request('GET', made.link.path, undefined, { authorization: '' });
      assert.equal(closed.status, 404);
      assert.equal((await server.request('GET', renewed.link.path, undefined, { authorization: '' })).status, 200);
      await a('POST', `/both-sides/${made.request.requestId}/withdraw`, {});
      for (const p of [renewed.link.path, `${renewed.link.path.slice(0, -1)}x`, '/both-sides/nonsense'])
        assert.equal(
          (await server.request('GET', p, undefined, { authorization: '' })).bodyText.replace(/nonce="[^"]+"/, ''),
          closed.bodyText.replace(/nonce="[^"]+"/, ''),
        );
      assert.equal((await form(server, renewed.link.path, { name: 'A', says_l1: 'agree' })).status, 404);

      const log = (await server.request('GET', `/workspaces/${joinery}/audit/events?limit=200`)).bodyText;
      assert.match(log, /both_sides\.answered/);
      assert.ok(!/Two doors|asha@kettle|UTR 778/.test(log), 'the log holds counts, never what was said');
    } finally {
      await server.stop();
    }
  });
});

test('the other company’s own XO prepares the answer from its own bills, and a connection both keep brings the next request by itself', async () => {
  await withTempDir('xo-both-xo-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const { a, b, ledgerId, record, cafe } = await setUp(server, dir);
      await record('NJ-1001', 12000);
      await record('NJ-1002', 8500);
      await record('NJ-1003', 4000);
      const up = await server.request(
        'POST',
        `/workspaces/${cafe}/sources?filename=bills.csv`,
        Buffer.from(
          'Bill No,Supplier,Bill Date,Net Payable\nNJ/1001,Northside,2026-10-01,12000\nNJ/1002,Northside,2026-10-04,8000\nQQ/9,Other,2026-10-04,70\n',
        ),
      );
      assert.equal(up.status, 201);
      const made = await a<Made>('POST', '/both-sides', { ledgerId, party: 'Kettle & Co' });

      // the asker cannot open its own request as the other side, and a cut-off link says so
      await a('POST', '/both-sides/received', { link: `http://x${made.link.path}` }, [400]);
      await b('POST', '/both-sides/received', { link: 'http://x/both-sides/short' }, [400]);
      await b('POST', '/both-sides/received', { link: `http://localhost:4000${made.link.path}` });
      assert.equal(
        (await a<{ request: Asked }>('GET', `/both-sides/${made.request.requestId}`)).request.theirXo,
        null,
        'opening it tells the asker nothing',
      );

      type Received = {
        prepared: {
          list: { name: string; amountColumn: string };
          lines: { line: string; answer?: { line: string; says: string; amount?: number }; why: string }[];
        };
        connection: string | null;
      };
      const got = await b<Received>('GET', `/both-sides/received/${made.request.requestId}`);
      assert.deepEqual(
        got.prepared.lines.map((l) => [l.answer?.says, l.answer?.amount]),
        [
          ['agree', undefined],
          ['different', 8000],
          ['no_record', undefined],
        ],
        JSON.stringify(got.prepared),
      );
      const answers = got.prepared.lines.flatMap((l) => (l.answer !== undefined ? [l.answer] : []));
      const replied = await b<{ connection: string }>('POST', `/both-sides/received/${made.request.requestId}/reply`, {
        by: { name: 'Asha' },
        answers,
        keepConnection: true,
      });
      assert.equal(replied.connection, 'offered');
      const seen = (await a<{ request: Asked }>('GET', `/both-sides/${made.request.requestId}`)).request;
      assert.equal(seen.theirXo, 'Kettle & Co');
      assert.equal(seen.status, 'answered');

      // the offer does nothing by itself: the asker decides, and the side that offered cannot switch it on alone
      type List = {
        received: { requestId: string; open: boolean }[];
        connections: { connectionId: string; party: string; state: string }[];
        companies: { party: string; asked: number; answered: number; agreedShare: number }[];
      };
      const next1 = await a<Made>('POST', '/both-sides', { ledgerId, party: 'Kettle & Co' });
      assert.equal(next1.delivered, false);
      const [offered] = (await b<List>('GET', '/both-sides')).connections;
      assert.equal(offered!.state, 'offered');
      await b('PUT', `/both-sides/connections/${offered!.connectionId}`, { state: 'on' }, [412]);
      const [toDecide] = (await a<List>('GET', '/both-sides')).connections;
      assert.equal(toDecide!.state, 'to_decide');
      await a('PUT', `/both-sides/connections/${toDecide!.connectionId}`, { state: 'on' });

      const next2 = await a<Made>('POST', '/both-sides', { ledgerId, party: 'Kettle & Co' });
      assert.equal(next2.delivered, true, 'it goes straight to their XO');
      const inbox = await b<List>('GET', '/both-sides');
      assert.ok(inbox.received.some((r) => r.requestId === next2.request.requestId && r.open));

      // either side ends it at any time
      await b('PUT', `/both-sides/connections/${offered!.connectionId}`, { state: 'off' });
      assert.equal((await a<Made>('POST', '/both-sides', { ledgerId, party: 'Kettle & Co' })).delivered, false);

      const mine = await a<List>('GET', '/both-sides');
      assert.deepEqual(mine.companies, [
        { party: 'Kettle & Co', asked: 4, answered: 1, usualDays: 0, lines: 12, agreedShare: 0.333, disputed: 0 },
      ]);
      // nothing either side sees names the other's workspace
      assert.ok(!JSON.stringify(mine).includes(cafe));
    } finally {
      await server.stop();
    }
  });
});

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
test('emailing a request: only to an address the workspace allows, only with the link in force, and once', async () => {
  const box = newMailbox();
  const graph = await fakeGraph(box);
  const now = Math.floor(Date.now() / 1000);
  const oauth: EgressDeps = {
    resolve: async () => ['20.190.160.1'],
    transport: async (_req: VettedRequest): Promise<EgressResponse> => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        access_token: 'fake-token',
        refresh_token: 'r',
        expires_in: 3599,
        token_type: 'Bearer',
        scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Send',
        id_token: `${b64({ alg: 'none' })}.${b64({ exp: now + 3600, iat: now, iss: `https://login.microsoftonline.com/${TID}/v2.0`, tid: TID, aud: 'ms-client', oid: 'o', sub: 's', email: 'accounts@northside.example' })}.sig`,
      }),
    }),
  };
  try {
    await withTempDir('xo-both-mail-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        env: { ...process.env, XO_PUBLIC_BASE_URL: 'https://xo.example' },
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.example/oauth/callback',
          oauth,
        },
        emailEndpoints: {
          graph: graph.baseUrl,
          egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] },
        },
      });
      try {
        const { a, ledgerId, record, joinery } = await setUp(server, dir);
        await record('NJ-1001', 12000);
        await a('PUT', `/ledgers/${ledgerId}/follow-up`, {
          followUp: { contacts: { 'Kettle & Co': ['accounts@kettle.example'] }, subject: '{party}', body: '{items}' },
        });
        const start = await a<{ authorizationUrl: string }>('POST', '/credentials/oauth', {
          provider: 'microsoft',
          capabilities: ['message.send'],
        });
        const state = new URL(start.authorizationUrl).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const cred = (await a<{ credentials: { credentialId: string }[] }>('GET', '/credentials')).credentials[0]!;
        const made = await a<Made>('POST', '/both-sides', { ledgerId, party: 'Kettle & Co' });
        const send = (o: Record<string, unknown>) =>
          server.request('POST', `/workspaces/${joinery}/both-sides/${made.request.requestId}/send`, {
            credentialId: cred.credentialId,
            to: 'accounts@kettle.example',
            subject: made.message.subject,
            body: made.message.body,
            ...o,
          });
        assert.equal((await send({ body: 'Please look' })).status, 400, 'an email without the link is refused');
        const stranger = await send({ to: 'x@elsewhere.example' });
        assert.equal(stranger.json<{ outcome: string }>().outcome, 'failed', stranger.bodyText);
        assert.equal((await send({})).json<{ outcome: string }>().outcome, 'sent');
        const twice = await send({});
        assert.equal(twice.status, 412, twice.bodyText);
        assert.equal(box.messages.length, 1, 'a second press sends nothing');
        assert.match(box.messages[0]!.data, /accounts@kettle\.example/);
      } finally {
        await server.stop();
      }
    });
  } finally {
    await graph.close();
  }
});
