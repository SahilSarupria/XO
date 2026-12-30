/**
 * G2g — a message posted to a chat system that needs its own sign-in is read back from the channel. A team's chat system (a
 * fake on this machine, "Teamchat", declared as an integration with OAuth 2: its access token refreshed from a refresh token)
 * posts each approved message and answers with the message's id; XO then finds that message in the channel and compares its text
 * with what was sent. A message that reads back differently is handed to a person, never assumed posted; a system that cannot
 * find a message keeps the receipt check it always had.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { contractById } from '@xo/capability-registry';
import { readBackInputs } from '../src/capabilities/operations.js';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS = 'Member ID,Full Name,Email\nM-1,Asha Rao,asha@mail.example\nM-2,Ben Ortiz,ben@mail.example\n';

/** Teamchat: OAuth 2 refresh; posts kept by id; reading a message back shows it as HTML, the way chat systems do. */
function teamchat(o: { garble?: string } = {}) {
  const posts = new Map<string, string>();
  const seen: { method: string; path: string; auth?: string }[] = [];
  let n = 0;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (url.pathname === '/oauth/token') {
        const f = new URLSearchParams(raw);
        if (f.get('grant_type') !== 'refresh_token' || f.get('refresh_token') !== 'tc-refresh')
          return send(400, { error: 'invalid_grant' });
        return send(200, { access_token: `tc-access-${++n}`, expires_in: 3600 });
      }
      seen.push({
        method: req.method ?? '',
        path: url.pathname,
        ...(req.headers.authorization !== undefined ? { auth: req.headers.authorization } : {}),
      });
      if (!/^Bearer tc-access-\d+$/.test(req.headers.authorization ?? '')) return send(401, { error: 'signed out' });
      if (req.method === 'POST' && url.pathname === '/api/messages') {
        const text = String((JSON.parse(raw) as { text?: unknown }).text ?? '');
        const id = `msg${posts.size + 1}`;
        posts.set(id, o.garble !== undefined && text.includes(o.garble) ? 'something else entirely' : text);
        return send(201, { ok: true, id });
      }
      const m = /^\/api\/messages\/([^/]+)$/.exec(url.pathname);
      if (req.method === 'GET' && m !== null) {
        const t = posts.get(decodeURIComponent(m[1]!));
        if (t === undefined) return send(404, { error: 'no such message' });
        // the channel gives text back as HTML
        return send(200, { id: m[1], body: { content: `<p>${t.replace(/&/g, '&amp;').replace(/\n/g, '<br>')}</p>` } });
      }
      send(404, { error: 'not found' });
    });
  });
  return { server, posts, seen };
}

type Run = {
  runId: string;
  state: string;
  waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[];
};

async function withTeamchat(
  o: { garble?: string; finder?: boolean },
  fn: (c: { server: TestServer; W: string; fake: ReturnType<typeof teamchat> }) => Promise<void>,
) {
  const fake = teamchat(o);
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-g2g-chat-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/oauth/callback',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
        const added = await server.request('POST', `${base}/integrations`, {
          name: 'Teamchat',
          system: 'chat',
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'oauth2', tokenUrl: `http://127.0.0.1:${port}/oauth/token`, clientId: 'tc-client' },
          key: 'tc-secret',
          refreshToken: 'tc-refresh',
        });
        assert.equal(added.status, 201, added.bodyText);
        const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
        const put = async (b: Record<string, unknown>) => {
          const r = await server.request('PUT', `${I}/operations`, b);
          assert.equal(r.status, 201, r.bodyText);
          return r.json<{ operation: { operationId: string } }>().operation.operationId;
        };
        const post = await put({
          capability: 'communication.chat.post',
          label: 'Post in the team channel',
          method: 'POST',
          path: '/messages',
          body: { text: '{text}' },
          succeedsWhen: { field: '/ok', equals: 'true' },
          outputs: { Posted: '/ok', 'Message id': '/id' },
        });
        const sample = { text: 'XO check' };
        const ask = await server.request('POST', `${I}/operations/${post}/verify`, { sample });
        assert.equal(ask.status, 200, ask.bodyText);
        assert.equal(
          (await server.request('POST', `${I}/operations/${post}/verify`, { sample, confirm: ask.json<{ digest: string }>().digest }))
            .status,
          200,
        );
        if (o.finder !== false) {
          const find = await put({
            capability: 'communication.chat.find',
            label: 'Find a message it posted',
            method: 'GET',
            path: '/messages/{message}',
            notFoundStatus: 404,
            outputs: { Found: 'exists:/id', Text: '/body/content' },
          });
          const checked = await server.request('POST', `${I}/operations/${find}/verify`, { sample: { message: 'msg-none' } });
          assert.equal(checked.status, 200, checked.bodyText);
        }
        const made = await server.request('POST', `${base}/workflow-designs`, {
          goal: 'Post a message in Teamchat for each member',
        });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{
          designs: { designId: string; digest: string; trace: { capabilities?: { uses: { capability: string }[] } } }[];
        }>().designs[0]!;
        assert.deepEqual(
          d.trace.capabilities?.uses.map((u) => u.capability),
          ['communication.chat.post'],
        );
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        await fn({ server, W: `${base}/constructed-workflows/${wf}`, fake });
      } finally {
        await server.stop();
      }
    });
  } finally {
    fake.server.close();
  }
}

const approveRun = async (server: TestServer, W: string): Promise<Run> => {
  const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
  assert.equal(run.state, 'waiting', JSON.stringify(run));
  const a = run.waitingFor[0]!;
  return (await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })).json<{
    run: Run;
  }>().run;
};

test('G2g: each message posted through a sign-in of its own is read back from the channel, by the id it got', async () => {
  await withTeamchat({}, async ({ server, W, fake }) => {
    const done = await approveRun(server, W);
    assert.equal(done.state, 'completed', JSON.stringify(done));
    assert.equal(fake.posts.size, 2);
    const posted = fake.seen.filter((s) => s.method === 'POST' && s.path === '/api/messages').length;
    const readBack = fake.seen
      .filter((s) => s.method === 'GET' && /^\/api\/messages\/msg[12]$/.test(s.path))
      .map((s) => s.path)
      .sort();
    assert.equal(posted, 2);
    assert.deepEqual(readBack, ['/api/messages/msg1', '/api/messages/msg2'], 'each read back by the id its post answered with');
    assert.ok(
      fake.seen.every((s) => /^Bearer tc-access-\d+$/.test(s.auth ?? '')),
      'every call with a refreshed token',
    );
  });
});

test('G2g: a message that reads back differently is handed to a person, and not posted again', async () => {
  await withTeamchat({ garble: 'Ben Ortiz' }, async ({ server, W, fake }) => {
    const done = await approveRun(server, W);
    assert.equal(done.state, 'escalated', 'XO cannot tell Ben’s message is in the channel as sent');
    assert.equal(fake.posts.size, 2);
    const again = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
    assert.notEqual(again.state, 'failed');
    assert.equal(fake.seen.filter((s) => s.method === 'POST').length, 2, 'nothing posted twice');
  });
});

test('G2g: a chat system with no checked way to find a message keeps the receipt check', async () => {
  await withTeamchat({ finder: false }, async ({ server, W, fake }) => {
    const done = await approveRun(server, W);
    assert.equal(done.state, 'completed', JSON.stringify(done));
    assert.equal(fake.seen.filter((s) => s.method === 'GET').length, 0, 'nothing to read back with');
  });
});

test('G2g: the read-back is asked with the id the change answered with, when the reader needs one', () => {
  const post = contractById('communication.chat.post')!;
  const find = contractById('communication.chat.find')!;
  assert.deepEqual(readBackInputs(post, find, { text: 'Hi' }, { Posted: 'yes', 'Message id': 'm-7' }), { text: 'Hi', message: 'm-7' });
  assert.equal(readBackInputs(post, find, { text: 'Hi' }, { Posted: 'yes' }), undefined, 'no id: nothing to read it back by');
  // a reader whose identifier the change already has keeps it (records read back by their reference)
  const create = contractById('records.record.create')!;
  const rfind = contractById('records.record.find')!;
  assert.deepEqual(readBackInputs(create, rfind, { reference: 'M-1', name: 'Asha' }, { 'Record id': 'R-1' }), {
    reference: 'M-1',
    name: 'Asha',
  });
});
