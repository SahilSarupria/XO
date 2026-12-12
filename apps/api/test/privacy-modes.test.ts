/**
 * ADR 0095 §WS2D — the three privacy modes, proved on what actually reaches the provider (the payload a hosted model would get).
 *
 *   strict_local   no hosted call at all
 *   masked_hosted  only the protected values are replaced by placeholders; the rest of the message goes as written, the reply is
 *                  restored locally, and a conversation's placeholders mean nothing in another conversation
 *   open           the message goes as the person wrote it
 *
 * And the regression behind "every message is flagged": a workspace's category and amount columns ("Policy Status": active,
 * lapsed; "Account Balance") made ordinary words protected, and a protected word in XO's own instructions blocked every request.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { jsonResponse, resolveResidency, type ModelProvider, type ProviderRequest } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const CSV = [
  'Policy No,Holder,Email,Policy Status,Account Balance,Claims Last Year',
  'HB-1001,Anika Rao,anika.rao@example.test,active,"1,840.00",0',
  'HB-1002,Ben Okafor,ben.okafor@example.test,active,"2,210.50",1',
  'HB-1003,Chloe Martin,chloe.martin@example.test,lapsed,"1,320.00",4',
  'HB-1004,Dev Malhotra,dev.malhotra@example.test,active,"2,650.00",0',
  'HB-1005,Elena Petrova,elena.petrova@example.test,approved,"640.00",2',
  'HB-1006,Farid Haddad,farid.haddad@example.test,active,"1,180.00",2',
  'HB-1007,Grace Lin,grace.lin@example.test,approved,"1,990.00",0',
  'HB-1008,Hugo Weber,hugo.weber@example.test,lapsed,"2,440.00",0',
  'HB-1009,Isha Kapoor,isha.kapoor@example.test,active,"4,800.00",1',
  'HB-1010,Jonas Berg,jonas.berg@example.test,active,"520.00",0',
].join('\n');

const SENSITIVE = 'Check whether customer Anika Rao, account HB-1001, is due for renewal';
const ORDINARY = 'Which active policies were approved this month?';

/** A hosted model stand-in: keeps every request exactly as it would be sent, and answers with the first placeholder it saw. */
function hosted(): ModelProvider & { sent: string[] } {
  const sent: string[] = [];
  return {
    id: 'gemini',
    sent,
    describeCapabilities: () => ({ chat: true }) as never,
    async complete(req: ProviderRequest) {
      const body = JSON.stringify(req);
      sent.push(body);
      const placeholder = /\b[A-Z][A-Z0-9]{1,30}_\d{4,6}\b/.exec(body)?.[0];
      return jsonResponse(
        { answer: placeholder !== undefined ? `Looked at ${placeholder}.` : 'Looked at it.', answerable: true, confidence: 'high' },
        { inputTokens: 10, outputTokens: 5 },
        'gemini-test',
      ) as never;
    },
  } as ModelProvider & { sent: string[] };
}

async function withMode(
  mode: 'strict_local' | 'masked_hosted' | 'open',
  fn: (t: {
    ask: (text: string, conversationId: string) => Promise<{ kind: string; text?: string }>;
    newConversation: () => Promise<string>;
    model: ReturnType<typeof hosted>;
    dir: string;
  }) => Promise<void>,
) {
  const model = hosted();
  await withTempDir('xo-privacy-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      },
      residency: resolveResidency({ XO_RESIDENCY: mode, ...(mode === 'masked_hosted' ? { XO_HOSTED_MODEL_PROVIDERS: 'gemini' } : {}) }),
      chatProviderFactory: (id) => (id === 'gemini' ? model : undefined),
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(CSV))).status, 201);
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'gemini', model: 'gemini-3.5-flash' } } });
      const newConversation = async () =>
        (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>().conversationId;
      const ask = async (text: string, conversationId: string) => {
        const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, conversationId });
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ answer: { kind: string; text?: string } }>().answer;
      };
      await fn({ ask, newConversation, model, dir });
    } finally {
      await server.stop();
    }
  });
}

test('strict_local: no hosted call is made, whatever is asked', async () => {
  await withMode('strict_local', async ({ ask, newConversation, model }) => {
    const c = await newConversation();
    assert.equal((await ask(SENSITIVE, c)).kind, 'cannot');
    assert.equal((await ask(ORDINARY, c)).kind, 'cannot');
    assert.equal(model.sent.length, 0, 'nothing reached the provider');
  });
});

test('masked_hosted: only the protected values are replaced; the rest goes as written and the reply is restored here', async () => {
  await withMode('masked_hosted', async ({ ask, newConversation, model, dir }) => {
    const c = await newConversation();
    const answer = await ask(SENSITIVE, c);
    assert.equal(answer.kind, 'answer');
    assert.ok(model.sent.length >= 1, 'the provider was asked');
    for (const body of model.sent) {
      assert.ok(!body.includes('Anika Rao') && !body.includes('HB-1001'), 'no protected value left as itself');
    }
    const question = model.sent.at(-1)!;
    assert.match(question, /Check whether customer PERSON_\d{4,6}, account ID_\d{4,6}, is due for renewal/, 'the rest is intact');
    assert.match(answer.text ?? '', /Anika Rao/, 'the reply was restored before the person saw it');

    // an ordinary question is not flagged: nothing in it is replaced (a category column's "active", "approved" are not identities)
    const before = model.sent.length;
    const plain = await ask(ORDINARY, c);
    assert.equal(plain.kind, 'answer');
    assert.ok(model.sent.length > before, 'it was sent');
    assert.match(model.sent.at(-1)!, /Which active policies were approved this month\?/);

    // a conversation's placeholders mean nothing in another: the same placeholder text in another conversation stays as it is
    const other = await newConversation();
    const leaked = /PERSON_\d{4,6}/.exec(question)![0];
    const cross = await ask(`What does ${leaked} mean?`, other);
    assert.doesNotMatch(cross.text ?? '', /Anika Rao/, 'never restored outside its own conversation');

    // nothing protected was written to the audit log or the logs XO keeps
    const leaks: string[] = [];
    const walk = async (d: string): Promise<void> => {
      for (const e of await readdir(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) {
          // the person's own sources and conversations hold what they wrote, by design
          if (!['sources', 'conversations', 'intelligence'].includes(e.name)) await walk(p);
        } else if ((await readFile(p, 'utf8').catch(() => '')).includes('Anika Rao') && !p.includes('source'))
          leaks.push(p.slice(dir.length));
      }
    };
    await walk(dir);
    assert.deepEqual(
      leaks.filter((p) => /audit|log/i.test(p)),
      [],
      'no protected value in the audit log',
    );
  });
});

test('open: the message goes to the provider as the person wrote it (development only)', async () => {
  await withMode('open', async ({ ask, newConversation, model }) => {
    const c = await newConversation();
    const answer = await ask(SENSITIVE, c);
    assert.equal(answer.kind, 'answer');
    assert.ok(model.sent.some((b) => b.includes('Check whether customer Anika Rao, account HB-1001, is due for renewal')));
    assert.ok(
      model.sent.every((b) => !/PERSON_\d{4,6}/.test(b)),
      'nothing was replaced',
    );
  });
  assert.throws(() => resolveResidency({ XO_RESIDENCY: 'open', NODE_ENV: 'production' }), /development only/);
});

test('the modes cannot collapse into each other: the same message, three payloads', async () => {
  const seen: Record<string, string[]> = {};
  for (const mode of ['strict_local', 'masked_hosted', 'open'] as const)
    await withMode(mode, async ({ ask, newConversation, model }) => {
      await ask(SENSITIVE, await newConversation());
      seen[mode] = model.sent;
    });
  assert.equal(seen['strict_local']!.length, 0);
  assert.ok(seen['masked_hosted']!.length > 0 && seen['masked_hosted']!.every((b) => !b.includes('Anika Rao')));
  assert.ok(seen['open']!.some((b) => b.includes('Anika Rao')));
});
