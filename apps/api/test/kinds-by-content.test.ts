/**
 * K1 end to end: files the scanner named ("scan_001.txt", "IMG_…") are told apart by the form they are written on. The organisation
 * model reads text it can have without recognising an image: a photo is told by content only once OCR has read it for something else
 * (a plan, a compilation), and reading the organisation never runs OCR itself. A name a person gives a kind told by content is kept as it grows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PageTier } from '@xo/compiler';
import { TestServer, withTempDir } from './test-helpers.js';

const LETTERHEAD = 'MEHTA ELECTRICALS\nShop 4, Station Road, Thane 400601\n';
const quotation = (n: number, who: string) =>
  `${LETTERHEAD}QUOTATION\nQuote No: Q-${n}    Date: 0${n}/03/2026\nTo: ${who}\nItem    Qty    Rate    Amount\nLED panel 12 450 5400\nValid until: 30/04/2026\nTerms and conditions\nPrepared by: Ravi`;
const delivery = (n: number, who: string) =>
  `${LETTERHEAD}DELIVERY NOTE\nDelivery No: D-${n}\nDelivered to: ${who}\nVehicle: MH04 ${n}00\nGoods received in good condition\nReceived by: ________`;

const PNG = (marker: string) =>
  Buffer.concat([
    Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0xb0, 0, 0, 0x06, 0x40, 8, 0, 0, 0,
      0,
    ]),
    Buffer.from(marker),
  ]);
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
    const text = marker.startsWith('q') ? quotation(Number(marker.slice(1)), 'Walk-in') : undefined;
    return text === undefined
      ? undefined
      : { lines: text.split('\n').map((t, i) => ({ text: t, x: 40, y: 1500 - i * 20, fontSizePt: 12 })), confidence: 0.9 };
  },
};

type Kind = { id: string; name: string; files: number; toldBy: string; sourceIds: string[]; signature: { content?: string[] } };
const kinds = async (server: TestServer, base: string) => {
  const r = await server.request('GET', `${base}/organisation`);
  assert.equal(r.status, 200, r.bodyText);
  return r.json<{ organisation: { documentKinds: Kind[] } }>().organisation.documentKinds;
};

test('K1: kinds of document told by what they say, through the API, without recognising an image to do it', async () => {
  await withTempDir('xo-k1-kinds-', async (dir) => {
    ocrCalls = 0;
    const server = await TestServer.start({ workspaceDataDir: dir, extraction: { pageTiers: [ocr] } });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const up = async (name: string, bytes: Buffer) =>
        assert.equal((await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, bytes)).status, 201);
      for (const [i, w] of ['Asha', 'Ben', 'Chen'].entries()) await up(`scan_00${i + 1}.txt`, Buffer.from(quotation(i + 1, w)));
      for (const [i, w] of ['Dina', 'Eli', 'Fay'].entries()) await up(`scan_01${i + 1}.txt`, Buffer.from(delivery(i + 1, w)));
      await up('IMG_3001.png', PNG('q4'));

      const first = await kinds(server, base);
      const quotes = first.find((k) => k.name === 'Quotation')!;
      assert.ok(quotes !== undefined, JSON.stringify(first.map((k) => [k.name, k.files])));
      assert.equal(quotes.toldBy, 'content');
      assert.equal(quotes.files, 3, 'the photo is not read to tell kinds');
      assert.ok(first.some((k) => k.name === 'Delivery note' && k.files === 3 && k.toldBy === 'content'));
      assert.equal(ocrCalls, 0, 'reading the organisation recognised no image');

      // a person names the kind told by content
      const said = await server.request('POST', `${base}/organisation/answers`, {
        about: 'document-kind',
        documentKindId: quotes.id,
        name: 'Quotes we sent',
      });
      assert.equal(said.status, 201, said.bodyText);

      // the photo is read once by OCR for something else (a plan, a compilation): from then on it is told by what it says, and
      // the name said for the kind still holds although its signature may move
      const bytes = PNG('q4');
      await mkdir(join(dir, ws, 'document-text'), { recursive: true });
      await writeFile(
        join(dir, ws, 'document-text', `${createHash('sha256').update(bytes).digest('hex')}.json`),
        JSON.stringify({ text: quotation(4, 'Walk-in'), pages: 1, recovered: 1 }),
      );
      const after = await kinds(server, base);
      const named = after.find((k) => k.name === 'Quotes we sent');
      assert.ok(named !== undefined && named.files === 4, JSON.stringify(after.map((k) => [k.name, k.files])));
      assert.equal(ocrCalls, 0, 'the organisation still recognised nothing itself');
    } finally {
      await server.stop();
    }
  });
});
