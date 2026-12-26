/**
 * ADR 0095 §WS2B — an answer that is a card (here: no model can be used) is saved in its conversation with the question, so the
 * conversation reopens with both; before, it reopened empty. A question asked outside a conversation saves nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveResidency } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

test('a card answer is saved in its conversation, after its question, once', async () => {
  await withTempDir('xo-cards-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, residency: resolveResidency({ XO_RESIDENCY: 'strict_local' }) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const id = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>().conversationId;
      const r = await server.request('POST', `${base}/ask`, {
        text: 'what is due this week?',
        context: { place: 'home' },
        conversationId: id,
      });
      assert.equal(r.json<{ answer: { kind: string } }>().answer.kind, 'cannot');
      const c = (await server.request('GET', `${base}/intelligence/conversations/${id}`)).json<{
        title: string;
        messages: { role: string; content: string; card?: { kind: string } }[];
      }>();
      assert.equal(c.title, 'what is due this week?');
      assert.deepEqual(
        c.messages.map((m) => [m.role, m.card?.kind]),
        [
          ['user', undefined],
          ['assistant', 'cannot'],
        ],
      );
      assert.equal(c.messages[0]!.content, 'what is due this week?');
      assert.match(c.messages[1]!.content, /needs an AI model/);
      // without a conversation nothing is saved anywhere
      await server.request('POST', `${base}/ask`, { text: 'and next week?', context: { place: 'home' } });
      const all = (await server.request('GET', `${base}/intelligence/conversations`)).json<{ conversations: { messageCount: number }[] }>();
      assert.deepEqual(
        all.conversations.map((x) => x.messageCount),
        [2],
      );
    } finally {
      await server.stop();
    }
  });
});
