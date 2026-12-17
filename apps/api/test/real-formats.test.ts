/**
 * K14 — each format arrives through the real API from a real sample file (packages/compiler/test/fixtures/formats, sources and
 * licences in its NOTICE.md): an Outlook .msg with its attachments opened as sources, an attached Outlook message, an email whose
 * attachments are inside a winmail.dat, an Excel 2007 binary workbook, one Excel encrypted, and a HEIC photo read by local OCR.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createTesseractTier, shutdownTesseract } from '@xo/compiler';
import { TestServer, withTempDir } from './test-helpers.js';

const fixture = (p: string) => readFileSync(new URL(`../../../packages/compiler/test/fixtures/formats/${p}`, import.meta.url));

interface Upload {
  sourceId: string;
  mediaType: string;
  stats?: Record<string, number>;
  ingestNotes?: string[];
  attachments?: { filename?: string; sourceId?: string; notOpened?: string }[];
}

test('K14 API: Outlook messages, winmail.dat and Excel binary workbooks saved by Excel arrive as the files people send', async () => {
  await withTempDir('xo-k14-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const upload = async (name: string, bytes: Buffer) =>
        server.request('POST', `/workspaces/${ws}/sources?filename=${encodeURIComponent(name)}`, bytes);

      // an Outlook message: read as an email, its pictures opened as sources of their own, a format XO does not read listed with why
      const msg = await upload('Photos from site.msg', fixture('msg/attachmentFiles.msg'));
      assert.equal(msg.status, 201, msg.bodyText);
      const m = msg.json<Upload>();
      assert.equal(m.mediaType, 'application/vnd.ms-outlook');
      assert.deepEqual(
        m.attachments!.map((a) => [a.filename, a.sourceId !== undefined, a.notOpened !== undefined]),
        [
          ['jpg.jpg', true, false],
          ['png.png', true, false],
          ['tif.tif', false, true],
        ],
      );
      const child = (await server.request('GET', `/workspaces/${ws}/sources/${m.attachments![0]!.sourceId!}`)).json<{
        byteSize: number;
        mediaType: string;
        origin?: { kind: string };
      }>();
      assert.deepEqual(
        [child.byteSize, child.mediaType, child.origin?.kind],
        [726, 'image/jpeg', 'email-attachment'],
        'the attached photo, as it was attached',
      );

      // an Outlook message attached to an Outlook message is opened as an email of its own
      const nested = (await upload('Forwarded.msg', fixture('msg/msgInMsg.msg'))).json<Upload>();
      const inner = nested.attachments!.find((a) => a.filename?.endsWith('.eml'));
      assert.ok(inner?.sourceId !== undefined, JSON.stringify(nested.attachments));
      const innerRec = (await server.request('GET', `/workspaces/${ws}/sources/${inner.sourceId}`)).json<{
        extension: string;
        origin?: { kind: string };
      }>();
      assert.deepEqual([innerRec.extension, innerRec.origin?.kind], ['.eml', 'email-attachment']);

      // a winmail.dat: its files are the email's attachments
      const tnef = fixture('tnef/attachments.tnef');
      const eml = Buffer.from(
        [
          'From: <sender@example.test>',
          'To: <to@example.test>',
          'Subject: Site photos',
          'MIME-Version: 1.0',
          'Content-Type: multipart/mixed; boundary="b"',
          '',
          '--b',
          'Content-Type: application/ms-tnef; name="winmail.dat"',
          'Content-Transfer-Encoding: base64',
          '',
          (tnef.toString('base64').match(/.{1,76}/g) ?? []).join('\r\n'),
          '--b--',
          '',
        ].join('\r\n'),
      );
      const w = (await upload('site photos.eml', eml)).json<Upload>();
      assert.deepEqual(
        w.attachments!.map((a) => [a.filename, a.sourceId !== undefined]),
        [
          ['zappa_av1.jpg', true],
          ['bookmark.htm', true],
        ],
      );
      assert.ok(w.ingestNotes!.some((n) => /winmail\.dat\); it was opened: 2 attachment\(s\) and its body/.test(n)));

      // a workbook Excel 2007 saved, and one Excel encrypted
      const simple = await upload('Simple.xlsb', fixture('xlsb/Simple.xlsb'));
      assert.equal(simple.status, 201, simple.bodyText);
      assert.equal(simple.json<Upload>().stats?.['sheets'], 3);
      const locked = await upload('Brokerage April.xlsb', fixture('xlsb/protected_passtika.xlsb'));
      assert.equal(locked.status, 400);
      assert.match(locked.bodyText, /password-protected \(Excel encrypted it\)/);
      const lockedWord = await upload('Policy.docx', fixture('xlsb/protected_passtika.xlsb'));
      assert.equal(lockedWord.status, 400);
      assert.match(lockedWord.bodyText, /password-protected \(Word encrypted it\)/);
      // a damaged Outlook message is refused with the reason
      const broken = await upload('broken.msg', fixture('msg/test1.msg').subarray(0, 2048));
      assert.equal(broken.status, 400);
      assert.match(broken.bodyText, /cannot read this \.msg/);
    } finally {
      await server.stop();
    }
  });
});

interface CompilationWire {
  status: string;
  sourceReport?: { textRecovery?: { pagesRecovered: number }; plainTextPreview?: string };
}

test('K14 API: a HEIC photo is decoded and read by local OCR; with HEIC decoding off it stays unread, saying why', async () => {
  await withTempDir('xo-k14-heic-', async (dir) => {
    const tier = createTesseractTier({ workers: 1 });
    try {
      for (const readHeic of [true, false]) {
        const server = await TestServer.start({
          workspaceDataDir: `${dir}/${String(readHeic)}`,
          extraction: { pageTiers: [tier], ...(readHeic ? {} : { readHeic: false }) },
        });
        try {
          const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
          const up = await server.request('POST', `/workspaces/${ws}/sources?filename=IMG_4417.HEIC`, fixture('heic/delivery-note.heic'));
          assert.equal(up.status, 201, up.bodyText);
          assert.equal(up.json<Upload>().mediaType, 'image/heic');
          const sourceId = up.json<Upload>().sourceId;
          const res = await server.request('POST', `/workspaces/${ws}/sources/${sourceId}/compile`);
          const rec = res.json<CompilationWire & { errorMessage?: string }>();
          if (!readHeic) {
            // nothing else to read in it: the compilation says why the photo was not read
            assert.equal(rec.status, 'failed');
            assert.match(
              rec.errorMessage ?? '',
              /IMG_4417\.HEIC: HEIC photos are not read on this server \(its operator turned HEIC decoding off\)/,
            );
            continue;
          }
          assert.equal(rec.status, 'succeeded', res.bodyText);
          const art = await server.request(
            'GET',
            `/workspaces/${ws}/compilations/${res.json<{ compilationId: string }>().compilationId}/artifact`,
          );
          const source = art.json<{ sources: { semanticExtractionAvailable: boolean; unitCount?: number }[] }>().sources[0]!;
          assert.equal(rec.sourceReport?.textRecovery?.pagesRecovered, 1, res.bodyText);
          // the photo's five lines were read: the note number among them, as written
          assert.equal(source.semanticExtractionAvailable, true);
          assert.equal(source.unitCount, 5);
          assert.match(art.bodyText, /Note number: DN-48213/);
        } finally {
          await server.stop();
        }
      }
    } finally {
      await shutdownTesseract();
    }
  });
});
