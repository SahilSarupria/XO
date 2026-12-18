/**
 * A5 — a file or a photo dropped into chat is read (a photo by the server's OCR), linked to the record it is about (the row of a
 * list whose identifier or name it holds), and the answer is about that record: the model gets the record's values with the
 * document. A document that names several records is linked to none, and says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PageTier } from '@xo/compiler';
import { ScriptableTestProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const PNG = (marker: string) =>
  Buffer.concat([
    Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb0, 0, 0, 0x06, 0x40, 8, 0, 0, 0,
      0,
    ]),
    Buffer.from(marker),
  ]);
const READS: Record<string, string> = {
  one: 'Certificate of Cover. Member M-1 is covered until 31 March 2027.',
  two: 'Group note: Asha Rao and Ben Das attended the session.',
};
const ocr: PageTier = {
  name: 'stub-ocr',
  version: '1',
  costClass: 'local',
  acceptsImages: true,
  handles: () => true,
  async recover(ctx) {
    const text = READS[Buffer.from(ctx.bytes).toString('latin1').slice(29)];
    return text === undefined ? undefined : { lines: [{ text, x: 40, y: 1500, fontSizePt: 12 }], confidence: 0.9 };
  },
};
const reply = (text: string) => ({
  kind: 'success' as const,
  response: { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'l', finishReason: 'stop' as const },
});

interface Stored {
  messages: {
    documents?: { name: string; ocr?: boolean; linked?: { list: string; by: string; value: string; label?: string }; names?: string[] }[];
  }[];
}

test('A5: a photo dropped into chat is read, linked to its member, and answered about that member', async () => {
  await withTempDir('xo-a5-', async (dir) => {
    const model = new ScriptableTestProvider('ollama', [reply('Asha Rao (M-1) is covered until 31 March 2027.'), reply('Two members.')]);
    const server = await TestServer.start({
      workspaceDataDir: dir,
      extraction: { pageTiers: [ocr] },
      chatProviderFactory: (id) => (id === 'ollama' ? model : undefined),
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=members.csv`,
        Buffer.from('Member No,Name,Email,Plan\nM-1,Asha Rao,asha@x.example,Gold\nM-2,Ben Das,ben@x.example,Silver\n'),
      );
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      const up = async (name: string, marker: string) =>
        (await server.request('POST', `${base}/sources?filename=${name}`, PNG(marker))).json<{ sourceId: string }>().sourceId;
      const photo = await up('IMG_7731.png', 'one');
      const thread = (await server.request('POST', `${base}/chats`, {})).json<{ threadId: string }>().threadId;

      const sent = await server.request('POST', `${base}/chats/${thread}/messages`, {
        content: 'When does this member’s cover end, and what plan are they on?',
        documents: [photo],
      });
      assert.equal(sent.status, 201, sent.bodyText);
      const asked = model.callLog[0]!.messages.map((m) => m.content).join('\n');
      assert.match(asked, /covered until 31 March 2027/, 'the photo was read');
      assert.match(asked, /about the record of “Members” whose “Member No” is “M-1” \(Asha Rao\)/);
      assert.match(asked, /Plan: Gold/, 'the record’s values go with it');
      let stored = (await server.request('GET', `${base}/chats/${thread}`)).json<Stored>();
      assert.deepEqual(stored.messages[0]!.documents![0], {
        sourceId: photo,
        name: 'IMG_7731.png',
        truncated: false,
        ocr: true,
        linked: { list: 'Members', by: 'Member No', value: 'M-1', label: 'Asha Rao' },
      } as never);

      // a document that names two members is linked to neither
      const both = await up('IMG_7732.png', 'two');
      assert.equal(
        (await server.request('POST', `${base}/chats/${thread}/messages`, { content: 'Who is this about?', documents: [both] })).status,
        201,
      );
      stored = (await server.request('GET', `${base}/chats/${thread}`)).json<Stored>();
      const second = stored.messages[2]!.documents![0]!;
      assert.equal(second.linked, undefined);
      assert.deepEqual([...second.names!].sort(), ['Asha Rao (Members)', 'Ben Das (Members)']);
    } finally {
      await server.stop();
    }
  });
});
