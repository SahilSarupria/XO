/**
 * G2h end to end: a scanned certificate (a phone photo with no text layer, named IMG_…) is found for its member by what OCR reads
 * on it, read once and kept; and a judgment reads a 50,000-character contract whole, sent to the model in parts small enough to be
 * masked, with no more documents in one call than it may carry.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { PageTier } from '@xo/compiler';
import { ScriptableTestProvider, type ProviderRequest } from '@xo/ai-core';
import { batchesOf, partsOf } from '../src/goals/judge.js';
import { TestServer, withTempDir } from './test-helpers.js';

// a PNG header (IHDR 1200×1600) and a marker: what the stub OCR "reads" on each photo
const PNG = (marker: string) =>
  Buffer.concat([
    Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb0, 0, 0, 0x06, 0x40, 8, 0, 0, 0,
      0,
    ]),
    Buffer.from(marker),
  ]);
const READS: Record<string, string> = {
  asha: 'Certificate of Membership. This certifies that Asha Rao, member M-1, completed the course.',
  ben: 'Certificate of Membership. This certifies that Ben Das, member M-2, completed the course.',
};
let ocrCalls = 0;
const ocr: PageTier = {
  name: 'stub-ocr',
  version: '1',
  costClass: 'local',
  acceptsImages: true,
  handles: () => true,
  async recover(ctx) {
    ocrCalls++;
    const marker = Buffer.from(ctx.bytes).toString('latin1').slice(29);
    const text = READS[marker];
    return text === undefined ? undefined : { lines: [{ text, x: 40, y: 1500, fontSizePt: 12 }], confidence: 0.9 };
  },
};

const reply = (text: string) => ({ text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' as const });
/** Answers the renewal date it finds in the item's documents, read across all their parts. */
class Reader extends ScriptableTestProvider {
  override async complete(request: ProviderRequest) {
    this.callLog.push(request);
    const text = request.messages.map((m) => m.content).join('\n');
    if (!text.includes('You do one task for each item')) return reply('{}');
    const docs = new Map<number, string>();
    for (const m of text.matchAll(/Record "item_(\d+)(?:_part_\d+)?"[^\n]*:\n(\{[^\n]*\})/g)) {
      const r = JSON.parse(m[2]!) as { documents?: string };
      docs.set(Number(m[1]), `${docs.get(Number(m[1])) ?? ''}${r.documents ?? ''}`);
    }
    const answers = [...docs].flatMap(([key, d]) => {
      const date = /renewal date is (\d{4}-\d{2}-\d{2})/.exec(d)?.[1];
      return date !== undefined ? [{ key, column: 'Renewal Date', value: date }] : [];
    });
    return reply(JSON.stringify({ answers }));
  }
}

test('G2h: a scanned certificate is found for its member by the text OCR reads on it, and read only once', async () => {
  await withTempDir('xo-g2h-scan-', async (dir) => {
    ocrCalls = 0;
    const server = await TestServer.start({ workspaceDataDir: dir, extraction: { pageTiers: [ocr] } });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=members.csv`,
        Buffer.from('Member No,Name,Email\nM-1,Asha Rao,asha@x.example\nM-2,Ben Das,ben@x.example\n'),
      );
      await server.request('POST', `${base}/sources?filename=IMG_2041.png`, PNG('asha'));
      await server.request('POST', `${base}/sources?filename=IMG_2042.png`, PNG('ben'));
      const goal = { goal: 'Email every member their certificate' };
      const made = await server.request('POST', `${base}/workflow-designs`, goal);
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { trace: { preview: { to: string[]; attachments: { name: string }[] }[]; evidence: string[] } }[] }>()
        .designs[0]!;
      const byMember = Object.fromEntries(d.trace.preview.map((m) => [m.to[0], m.attachments.map((a) => a.name)]));
      assert.deepEqual(byMember, { 'asha@x.example': ['IMG_2041.png'], 'ben@x.example': ['IMG_2042.png'] }, JSON.stringify(d.trace));
      const calls = ocrCalls;
      assert.ok(calls >= 2);
      // kept by content: a second plan reads no scan again
      assert.equal((await server.request('POST', `${base}/workflow-designs`, goal)).status, 201);
      assert.equal(ocrCalls, calls, 'each scan was read once');
      assert.equal((await readdir(join(dir, ws, 'document-text'))).filter((f) => f.endsWith('.json')).length, 2);
    } finally {
      await server.stop();
    }
  });
});

test('G2h: a 50,000-character contract is read whole by the model, in parts', async () => {
  await withTempDir('xo-g2h-long-', async (dir) => {
    const model = new Reader('ollama', []);
    const server = await TestServer.start({ workspaceDataDir: dir, chatProviderFactory: (id) => (id === 'ollama' ? model : undefined) });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      await server.request(
        'POST',
        `${base}/sources?filename=members.csv`,
        Buffer.from('Member No,Name,Email\nM-1,Asha Rao,asha@x.example\nM-2,Ben Das,ben@x.example\n'),
      );
      const long = `Contract for M-1. ${'Terms and conditions apply. '.repeat(1800)}The renewal date is 2027-03-31.`;
      assert.ok(long.length > 50_000);
      await server.request('POST', `${base}/sources?filename=${encodeURIComponent('M-1 contract.txt')}`, Buffer.from(long));
      await server.request(
        'POST',
        `${base}/sources?filename=${encodeURIComponent('M-2 contract.txt')}`,
        Buffer.from('Contract for M-2. The renewal date is 2027-01-31.'),
      );
      await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Extract the renewal date from the contract file of each member',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{ designs: { trace: { table: { headers: string[]; rows: string[][] }; evidence: string[] } }[] }>().designs[0]!;
      const col = d.trace.table.headers.indexOf('Renewal Date');
      assert.ok(col >= 0, JSON.stringify(d.trace.table));
      assert.deepEqual(
        d.trace.table.rows.map((r) => r[col]).sort(),
        ['2027-01-31', '2027-03-31'],
        'the last line of the long one was read',
      );
      const judged = model.callLog.filter((r) => r.messages.some((m) => m.content.includes('You do one task for each item')));
      const sent = JSON.stringify(judged.map((r) => r.messages));
      assert.match(sent, /item_\d_part_5/, 'the long contract went in parts');
      assert.equal(judged.length, 1, 'the long contract and the short one fit one call (60,000 characters of documents)');
    } finally {
      await server.stop();
    }
  });
});

test('G2h: calls carry at most eight rows and 60,000 characters of documents; a part fits a masked record', () => {
  const short = Array.from({ length: 10 }, (_v, i) => ({ key: i, text: 'x'.repeat(1000) }));
  assert.deepEqual(
    batchesOf(short).map((b) => b.length),
    [8, 2],
  );
  const mixed = [{ text: 'x'.repeat(50_000) }, { text: 'y'.repeat(20_000) }, { text: 'z'.repeat(20_000) }, { text: undefined }];
  assert.deepEqual(
    batchesOf(mixed).map((b) => b.length),
    [1, 3],
  );
  assert.deepEqual(
    partsOf('a'.repeat(50_000)).map((p) => p.length),
    [12_000, 12_000, 12_000, 12_000, 2_000],
  );
  assert.equal(partsOf('a'.repeat(90_000)).join('').length, 60_000);
});
