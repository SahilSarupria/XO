/**
 * K14 — each format read from a real sample file (test/fixtures/formats, sources and licences in its NOTICE.md): Outlook .msg,
 * Outlook's TNEF winmail.dat inside an email, rich-text bodies, Excel binary workbooks saved by Excel (2007 and 2016, and one Excel
 * encrypted), and HEIC photos.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import {
  CfbError,
  createDefaultSourceFrontendRegistry,
  heicToPng,
  isCfb,
  isHeic,
  msgToEml,
  MsgError,
  parseEmail,
  readCfb,
  readMsg,
  readTnef,
  tabularFromXlsx,
  TnefError,
} from '../../src/index.js';

const F = new URL('../fixtures/formats/', import.meta.url);
const file = (p: string) => new Uint8Array(readFileSync(new URL(p, F)));

describe('Outlook messages (.msg), saved by Outlook', () => {
  it('reads the envelope, the body and every attachment of a message', () => {
    const m = readMsg(file('msg/test1.msg'));
    assert.equal(m.subject, 'title');
    assert.deepEqual(m.to, [{ name: 'to@example.com', address: 'to@example.com' }]);
    assert.equal(m.body?.trim(), 'body');
    assert.equal(m.date?.toISOString(), '2019-03-05T07:22:17.671Z');

    const e = parseEmail(msgToEml(file('msg/attachmentFiles.msg')).eml, { withContent: true });
    assert.equal(e.from, '"hmailuser" <hmailuser@hmailserver.test>');
    assert.equal(e.body, 'attachmentFiles');
    assert.deepEqual(
      e.attachments.map((a) => [a.filename, a.contentType, a.size, a.content?.length]),
      [
        ['jpg.jpg', 'image/jpeg', 726, 726],
        ['png.png', 'image/png', 134, 134],
        ['tif.tif', 'image/tiff', 664, 664],
      ],
    );
    // the attached JPEG is the file itself
    assert.deepEqual([...e.attachments[0]!.content!.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  });

  it('reads 8-bit text in the code page of the message’s locale (Japanese, Shift-JIS)', () => {
    const m = readMsg(file('msg/nonUnicodeCP932.msg'));
    assert.equal(m.subject, '日本語 Non Unicode タイトル');
    assert.equal(m.body?.trim(), '日本語 Non Unicode 本文');
  });

  it('reads an attached message as an email of its own, nested two deep through large streams', () => {
    const e = parseEmail(msgToEml(file('msg/msgInMsg.msg')).eml, { withContent: true });
    assert.equal(e.body, 'I have attachments!');
    const [inner, png] = e.attachments;
    assert.equal(inner!.contentType, 'message/rfc822');
    assert.equal(inner!.filename, 'Microsoft Outlook テスト メッセージ.eml');
    assert.equal(png!.filename, 'green.png');
    const nested = parseEmail(inner!.content!);
    assert.equal(nested.subject, 'Microsoft Outlook テスト メッセージ');
    assert.match(nested.body, /Microsoft Outlook から自動送信されたものです/);

    // streams past the mini-stream cutoff, read through the FAT: the attached message holds a 64 KB file
    const big = parseEmail(msgToEml(file('msg/longerFat.msg')).eml, { withContent: true });
    const holder = parseEmail(big.attachments[0]!.content!, { withContent: true });
    assert.deepEqual(
      holder.attachments.map((a) => [a.filename, a.size]),
      [['64KB.bin', 65536]],
    );
  });

  it('reads a body kept only as compressed rich text carrying HTML, and keeps an inline picture inline', () => {
    const m = readMsg(file('msg/attachAndInline.msg'));
    assert.equal(m.bodyFrom, 'rtf');
    assert.match(m.html ?? '', /<body lang=JA/);
    assert.match(m.html ?? '', /cid:image001\.png@01D78380\.EF6DC500/);
    const e = parseEmail(msgToEml(file('msg/attachAndInline.msg')).eml, { withContent: true });
    assert.equal(e.bodySource, 'text/html');
    assert.deepEqual(
      e.attachments.map((a) => [a.filename, a.inline]),
      [
        ['attach.png', false],
        ['image001.png', true],
      ],
    );
  });

  it('is read by the email frontend as an email, marked as an Outlook message', () => {
    const r = createDefaultSourceFrontendRegistry().ingest({ kind: 'msg', bytes: file('msg/test1.msg'), sourcePath: 'test1.msg' });
    assert.ok(r.ok);
    assert.equal(r.value.sourceType, 'eml');
    assert.equal(r.value.metadata['format'], 'msg');
    assert.equal(r.value.metadata['subject'], 'title');
  });

  it('refuses a damaged or foreign compound file with the reason, never half-read', () => {
    const good = file('msg/test1.msg');
    assert.throws(() => readMsg(good.subarray(0, 1024)), MsgError);
    assert.throws(() => readMsg(file('xlsb/protected_passtika.xlsb')), /not an Outlook message/);
    // a FAT that points a directory sector at itself loops: refused, not followed forever
    const looped = new Uint8Array(good);
    const v = Buffer.from(looped.buffer);
    const firstDir = v.readUInt32LE(0x30);
    const fatSector = v.readUInt32LE(0x4c);
    v.writeUInt32LE(firstDir, (fatSector + 1) * 512 + firstDir * 4);
    assert.throws(
      () => readCfb(looped),
      (e: unknown) => e instanceof CfbError && /loops/.test(e.message),
    );
    assert.equal(isCfb(good), true);
    assert.equal(isCfb(file('xlsb/date.xlsb')), false);
  });
});

/** An email carrying a winmail.dat, as Outlook sends one. */
const withWinmail = (tnef: Uint8Array, body = '') =>
  Buffer.from(
    [
      'From: "Sender" <sender@example.test>',
      'To: <to@example.test>',
      'Subject: Files',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      body,
      '--b',
      'Content-Type: application/ms-tnef; name="winmail.dat"',
      'Content-Disposition: attachment; filename="winmail.dat"',
      'Content-Transfer-Encoding: base64',
      '',
      (
        Buffer.from(tnef)
          .toString('base64')
          .match(/.{1,76}/g) ?? []
      ).join('\r\n'),
      '--b--',
      '',
    ].join('\r\n'),
  );

describe('Outlook TNEF (winmail.dat), written by Outlook and Exchange', () => {
  it('opens the winmail.dat in an email: its files become the email’s attachments', () => {
    const e = parseEmail(withWinmail(file('tnef/two-files.tnef'), 'see attached'), { withContent: true });
    assert.equal(e.body, 'see attached');
    assert.deepEqual(
      e.attachments.map((a) => [a.filename, a.size]),
      [
        ['AUTHORS', 244],
        ['README', 893],
      ],
    );
    assert.match(new TextDecoder().decode(e.attachments[1]!.content), /tnef/i);
    assert.ok(e.findings.some((f) => /TNEF wrapper \(winmail\.dat\); it was opened: 2 attachment/.test(f)));
  });

  it('keeps long names, types and inline pictures, and uses its body when the email has none', () => {
    const e = parseEmail(withWinmail(file('tnef/unicode-mapi-attr-name.tnef')), { withContent: true });
    assert.deepEqual(
      e.attachments.map((a) => [a.filename, a.contentType, a.inline]),
      [
        ['spaconsole2.cfg', 'application/octet-stream', false],
        ['image001.png', 'image/png', true],
        ['image002.png', 'image/png', true],
        ['image003.png', 'image/png', true],
      ],
    );
    assert.equal(e.bodySource, 'text/html');
    const rtf = parseEmail(withWinmail(file('tnef/attachments.tnef')), { withContent: true });
    // the body was only in compressed RTF: decompressed and read as text
    assert.match(rtf.body, /^Casdasdfasdfasd\nCasdasdfasdfasd/);
    assert.deepEqual(
      rtf.attachments.map((a) => [a.filename, a.size]),
      [
        ['zappa_av1.jpg', 2937],
        ['bookmark.htm', 85805],
      ],
    );
    assert.equal(readTnef(file('tnef/body.tnef')).subject, 'Bill of Rights');
  });

  it('keeps a winmail.dat it cannot open as an attachment, and says why', () => {
    assert.throws(() => readTnef(file('tnef/badchecksum.tnef')), TnefError);
    const e = parseEmail(withWinmail(file('tnef/badchecksum.tnef')));
    assert.deepEqual(
      e.attachments.map((a) => a.filename),
      ['winmail.dat'],
    );
    assert.ok(e.findings.some((f) => /could not be opened: it is not a TNEF stream/.test(f)));
  });
});

describe('Excel binary workbooks (.xlsb), saved by Excel', () => {
  const cells = (name: string) => {
    const r = tabularFromXlsx(file(`xlsb/${name}`));
    if (!r.ok) throw r.error;
    return r.value.sheets.map((s) => ({ name: s.name, rows: s.rows.map((row) => row.cells.map((c) => [c.raw, c.kind])) }));
  };

  it('reads a workbook Excel 2007 wrote, whose sheet records carry four more bytes', () => {
    const s = cells('Simple.xlsb');
    assert.deepEqual(
      s.map((x) => x.name),
      ['Sheet1', 'Sheet2', 'Sheet3'],
    );
    assert.deepEqual(s[0]!.rows[0], [['This is an example spreadsheet created with Microsoft Excel 2007 Beta 2.', 'string']]);
  });

  it('reads numbers, text in any script, dates and formula results as Excel 2016 saved them', () => {
    const v = cells('testVarious.xlsb')[0]!.rows;
    assert.deepEqual(v.slice(0, 4), [
      [
        ['String', 'string'],
        ['This is a string', 'string'],
      ],
      [
        ['integer', 'string'],
        ['13', 'number'],
      ],
      [
        ['float', 'string'],
        ['13.1211231321', 'number'],
      ],
      [
        ['currency', 'string'],
        ['3.03', 'number'],
      ],
    ]);
    const date = tabularFromXlsx(file('xlsb/date.xlsb'));
    assert.ok(date.ok);
    const d = date.value.sheets[0]!.rows[0]!.cells[0]!;
    assert.equal(d.kind, 'date');
    assert.equal(d.date?.iso.slice(0, 10), '2013-01-12');
    assert.deepEqual(cells('51519.xlsb')[0]!.rows[1]!.slice(1, 3), [
      ['豊田', 'string'],
      ['豊田車会社', 'string'],
    ]);
    const f = cells('bug66682.xlsb')[0]!.rows;
    assert.deepEqual(f[5]!, [
      ['5', 'number'],
      ['abcd', 'string'],
      ['abcd', 'string'],
    ]);
    assert.deepEqual(f[6]![2], ['#DIV/0!', 'error']);
  });

  it('says a workbook Excel encrypted is password-protected, and what to do', () => {
    const r = tabularFromXlsx(file('xlsb/protected_passtika.xlsb'));
    assert.ok(!r.ok);
    assert.match(r.error.message, /password-protected \(Excel encrypted it\)\. Open it in Excel, remove the password/);
  });
});

describe('HEIC photos', () => {
  it('decodes a HEIC image to a PNG the reading tiers take', async () => {
    const pug = file('heic/zPug_3.heic');
    assert.equal(isHeic(pug), true);
    assert.equal(isHeic(file('msg/test1.msg')), false);
    const d = await heicToPng(pug);
    assert.ok(d.ok, d.ok ? '' : d.why);
    assert.deepEqual([d.width, d.height], [64, 64]);

    const note = await heicToPng(file('heic/delivery-note.heic'));
    assert.ok(note.ok);
    assert.deepEqual([note.width, note.height], [1200, 700]);
    // a well-formed PNG: signature, IHDR with the size, and pixel rows that inflate to width × height × 4 plus a filter byte each
    const png = Buffer.from(note.png);
    assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
    assert.equal(png.readUInt32BE(16), 1200);
    let at = 8;
    const idat: Buffer[] = [];
    while (at < png.length) {
      const len = png.readUInt32BE(at);
      if (png.subarray(at + 4, at + 8).toString('latin1') === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + len));
      at += 12 + len;
    }
    assert.equal(inflateSync(Buffer.concat(idat)).length, (1200 * 4 + 1) * 700);
  });

  it('says why a file that is not HEIC is not decoded', async () => {
    const r = await heicToPng(file('msg/test1.msg'));
    assert.deepEqual(r, { ok: false, why: 'it is not a HEIC image' });
  });
});
