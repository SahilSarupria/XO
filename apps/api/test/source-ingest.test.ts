import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateRawSync } from 'node:zlib';
import { TestServer, withTempDir } from './test-helpers.js';
import { DocxError, extractDocxText } from '../src/sources/docx-text.js';
import { buildCompilerSourceInput } from '../src/compilations/source-input-adapter.js';
import {
  isPublicAddress,
  safeFetch,
  validateImportUrl,
  type LookupFn,
  type TransportFn,
  type TransportRequest,
} from '../src/sources/safe-fetch.js';

// ---------------------------------------------------------------- a minimal ZIP/.docx writer (test only)

function zip(files: Record<string, string>, opts: { store?: boolean } = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, 'utf8');
    const method = opts.store ? 0 : 8;
    const body = opts.store ? data : deflateRawSync(data);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const p = (t: string, style?: string, list = false) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${list ? '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>' : ''}</w:pPr><w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
const docx = (body: string, extra: Record<string, string> = {}) =>
  zip({
    '[Content_Types].xml': '<Types/>',
    'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
    ...extra,
  });

// ---------------------------------------------------------------- docx extraction

test('docx: headings, paragraphs, lists, tables and entities become plain text; limits are reported', () => {
  const body =
    p('Claims SOP', 'Heading1') +
    p('Escalate when the claim exceeds the limit &amp; no proof exists.') +
    p('Check the policy is active', undefined, true) +
    '<w:tbl><w:tr><w:tc>' +
    p('Item') +
    '</w:tc><w:tc>' +
    p('Limit | cap') +
    '</w:tc></w:tr><w:tr><w:tc>' +
    p('TV') +
    '</w:tc><w:tc>' +
    p('50,000') +
    '</w:tc></w:tr></w:tbl>' +
    '<w:p><w:r><w:delText>removed text</w:delText></w:r></w:p>';
  const out = extractDocxText(docx(body, { 'word/footer1.xml': '<x/>' }));
  assert.match(out.text, /^# Claims SOP/);
  assert.ok(out.text.includes('Escalate when the claim exceeds the limit & no proof exists.'));
  assert.ok(out.text.includes('- Check the policy is active'));
  assert.ok(out.text.includes('| Item | Limit \\| cap |'));
  assert.ok(out.text.includes('| TV | 50,000 |'));
  assert.ok(!out.text.includes('removed text'), 'tracked deletions are excluded');
  assert.equal(out.stats.tableRows, 2);
  assert.ok(
    out.notes.some((n) => /numbering/i.test(n)),
    'list numbering loss is disclosed',
  );
  assert.ok(out.notes.some((n) => /footers/i.test(n)));
});

test('docx: list numbering, nesting and check boxes are read (UW-3c), and the compiler is given the Word file itself', () => {
  const numbering = `<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;
  const item = (t: string, level: number) =>
    `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>${t}</w:t></w:r></w:p>`;
  const bytes = docx(item('Open the claim', 0) + item('Check the policy number', 1) + item('Assign an adjuster', 0), {
    'word/numbering.xml': numbering,
  });
  const out = extractDocxText(bytes);
  assert.equal(out.text, '1. Open the claim\n  a. Check the policy number\n2. Assign an adjuster');
  assert.equal(
    out.notes.some((n) => /numbering/i.test(n)),
    false,
    'numbering that is read is not reported as lost',
  );
  assert.deepEqual(buildCompilerSourceInput('.docx', bytes, 'claims.docx'), { kind: 'docx', bytes, sourcePath: 'claims.docx' });
});

test('docx: stored (uncompressed) entries work too', () => {
  const stored = zip({ 'word/document.xml': `<w:document ${W}><w:body>${p('hello world')}</w:body></w:document>` }, { store: true });
  assert.match(extractDocxText(stored).text, /hello world/);
});

test('docx: refuses things that are not readable Word documents', () => {
  assert.throws(() => extractDocxText(Buffer.from('not a zip at all, just text')), DocxError);
  assert.throws(() => extractDocxText(zip({ 'other.xml': '<x/>' })), /word\/document\.xml is missing/);
  assert.throws(() => extractDocxText(docx('<w:p></w:p>')), /no extractable text/);
  const truncated = docx(p('x')).subarray(0, 40);
  assert.throws(() => extractDocxText(truncated), DocxError);
});

test('docx: a decompression bomb is refused rather than exhausting memory', () => {
  const huge = 'A'.repeat(35 * 1024 * 1024); // inflates past the 30 MB safety cap, compresses to a few KB
  assert.throws(() => extractDocxText(zip({ 'word/document.xml': huge })), DocxError);
});

// ---------------------------------------------------------------- SSRF defenses

test('address classification: private, loopback, link-local, metadata, mapped and embedded IPv4 are all refused', () => {
  const blocked = [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::ffff:10.0.0.1',
    '64:ff9b::a00:1',
    '2002:7f00:1::',
    '2001:db8::1',
  ];
  for (const a of blocked) assert.equal(isPublicAddress(a), false, a);
  for (const a of ['8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])
    assert.equal(isPublicAddress(a), true, a);
  assert.equal(isPublicAddress('not-an-ip'), false);
});

test('url validation: https only, no credentials, no odd ports, no private literals or local names', () => {
  for (const bad of [
    'http://example.com/a.pdf',
    'ftp://example.com/a',
    'file:///etc/passwd',
    'https://user:pw@example.com/a',
    'https://example.com:8443/a',
    'https://localhost/a',
    'https://foo.localhost/a',
    'https://db.internal/a',
    'https://printer.local/a',
    'https://127.0.0.1/a',
    'https://[::1]/a',
    'https://169.254.169.254/latest/meta-data',
    'https://10.0.0.5/a',
    'not a url',
    '',
  ])
    assert.throws(() => validateImportUrl(bad), `${bad} must be refused`);
  assert.equal(validateImportUrl('https://example.com/a.pdf').hostname, 'example.com');
});

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
const okTransport: TransportFn = async () => ({
  status: 200,
  headers: { 'content-type': 'application/pdf' },
  body: new Uint8Array([1, 2, 3]),
});

test('safeFetch: a name that resolves to ANY non-public address is refused, and the transport is never called', async () => {
  let called = 0;
  const transport: TransportFn = async (r) => {
    called++;
    return okTransport(r);
  };
  for (const answers of [['127.0.0.1'], ['93.184.216.34', '10.0.0.7'], ['169.254.169.254'], ['::1']]) {
    const lookup: LookupFn = async () => answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }) as const);
    await assert.rejects(() => safeFetch('https://evil.example/a.pdf', { lookup, transport }), /non-public/);
  }
  assert.equal(called, 0);
});

test('safeFetch: connects to the address it vetted (DNS is resolved once, not re-resolved by the transport)', async () => {
  let seen: TransportRequest | undefined;
  const out = await safeFetch('https://example.com/a.pdf', {
    lookup: publicLookup,
    transport: async (r) => {
      seen = r;
      return okTransport(r);
    },
  });
  assert.equal(seen?.address.address, '93.184.216.34');
  assert.equal(out.bytes.length, 3);
});

test('safeFetch: redirects are re-validated hop by hop and capped', async () => {
  const toPrivate: TransportFn = async () => ({ status: 302, headers: { location: 'https://127.0.0.1/secret' }, body: new Uint8Array() });
  await assert.rejects(
    () => safeFetch('https://example.com/a', { lookup: publicLookup, transport: toPrivate }),
    /not a public internet address/,
  );
  const toHttp: TransportFn = async () => ({ status: 301, headers: { location: 'http://example.com/a' }, body: new Uint8Array() });
  await assert.rejects(() => safeFetch('https://example.com/a', { lookup: publicLookup, transport: toHttp }), /only https/);
  const rebinding: LookupFn = async (h) =>
    h === 'good.example' ? [{ address: '93.184.216.34', family: 4 }] : [{ address: '192.168.0.9', family: 4 }];
  const hop: TransportFn = async () => ({
    status: 302,
    headers: { location: 'https://internal-looking.example/x' },
    body: new Uint8Array(),
  });
  await assert.rejects(() => safeFetch('https://good.example/a', { lookup: rebinding, transport: hop }), /non-public/);
  const loop: TransportFn = async () => ({ status: 302, headers: { location: 'https://example.com/again' }, body: new Uint8Array() });
  await assert.rejects(() => safeFetch('https://example.com/a', { lookup: publicLookup, transport: loop }), /too many redirects/);
});

test('safeFetch: non-200, empty and oversized responses are refused', async () => {
  await assert.rejects(
    () =>
      safeFetch('https://example.com/a', {
        lookup: publicLookup,
        transport: async () => ({ status: 404, headers: {}, body: new Uint8Array([1]) }),
      }),
    /HTTP 404/,
  );
  await assert.rejects(
    () =>
      safeFetch('https://example.com/a', {
        lookup: publicLookup,
        transport: async () => ({ status: 200, headers: {}, body: new Uint8Array() }),
      }),
    /empty/,
  );
  await assert.rejects(
    () =>
      safeFetch(
        'https://example.com/a',
        { lookup: publicLookup, transport: async () => ({ status: 200, headers: {}, body: new Uint8Array(20) }) },
        { maxBytes: 10, timeoutMs: 1000, maxRedirects: 3 },
      ),
    /larger than/,
  );
});

// ---------------------------------------------------------------- routes

async function withServer<T>(
  importFetch: { lookup?: LookupFn; transport?: TransportFn },
  fn: (c: { server: TestServer; base: string }) => Promise<T>,
): Promise<T> {
  return withTempDir('xo-api-data-', async (dataDir) =>
    withTempDir('xo-api-workspaces-', async (workspacesDir) => {
      const server = await TestServer.start({ workspaceDataDir: dataDir, workspacesDir, importFetch });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        return await fn({ server, base: `/workspaces/${ws}` });
      } finally {
        await server.stop();
      }
    }),
  );
}

const sopDocx = docx(
  p('Claims SOP', 'Heading1') + p('Escalate large claims to a senior handler.') + p('Verify the policy is active on the date of loss.'),
);

test('upload .docx: accepted, measured, notes disclosed; compile reads it as a document source', async () => {
  await withServer({}, async ({ server, base }) => {
    const res = await server.request('POST', `${base}/sources?filename=claims-sop.docx`, sopDocx);
    assert.equal(res.status, 201, res.bodyText);
    const rec = res.json<{
      sourceId: string;
      extension: string;
      mediaType: string;
      stats?: { words: number };
      origin?: { kind: string };
    }>();
    assert.equal(rec.extension, '.docx');
    assert.match(rec.mediaType, /wordprocessingml/);
    assert.ok((rec.stats?.words ?? 0) > 5);
    assert.equal(rec.origin?.kind, 'upload');
    const compiled = await server.request('POST', `${base}/sources/${rec.sourceId}/compile`);
    assert.ok(
      compiled.status === 201 || compiled.status === 200,
      `compile must not error out on a docx: ${compiled.status} ${compiled.bodyText}`,
    );
    const body = compiled.json<{ status: string }>();
    assert.ok(body.status === 'succeeded' || body.status === 'failed');
  });
});

test('upload .docx: a corrupt or non-docx file is refused at the door with a 400', async () => {
  await withServer({}, async ({ server, base }) => {
    const bad = await server.request('POST', `${base}/sources?filename=fake.docx`, Buffer.from('plain text pretending to be word'));
    assert.equal(bad.status, 400);
    // PX-1: text is not a ZIP container, so the content check refuses it before the Word reader runs, with a structured code.
    assert.match(bad.bodyText, /not what a \\?"\.docx\\?" file holds/);
    assert.equal(
      bad.json<{ error: { context: { sourceRejection: string } } }>().error.context.sourceRejection,
      'SOURCE_SIGNATURE_MISMATCH',
    );
    // A real ZIP that is not a Word document still reaches the Word reader, which says why.
    const zipNotWord = await server.request('POST', `${base}/sources?filename=other.docx`, zip({ 'word/other.xml': '<x/>' }));
    assert.equal(zipNotWord.status, 400);
    assert.match(zipNotWord.bodyText, /cannot read this \.docx/);
    assert.equal((await server.request('GET', `${base}/sources`)).json<{ sources: unknown[] }>().sources.length, 0, 'nothing was stored');
  });
});

test('csv and text uploads record row/word counts', async () => {
  await withServer({}, async ({ server, base }) => {
    const csv = (
      await server.request('POST', `${base}/sources?filename=past.csv`, Buffer.from('id,decision\n1,paid\n2,denied\n3,paid\n'))
    ).json<{ stats: { rows: number } }>();
    assert.equal(csv.stats.rows, 3);
    const txt = (await server.request('POST', `${base}/sources?filename=n.txt`, Buffer.from('one two three'))).json<{
      stats: { words: number };
    }>();
    assert.equal(txt.stats.words, 3);
  });
});

test('import from link: stores the file, records origin without the query string, and is audited', async () => {
  const transport: TransportFn = async () => ({
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
    body: new TextEncoder().encode('policy clause one two three'),
  });
  await withServer({ lookup: publicLookup, transport }, async ({ server, base }) => {
    const res = await server.request('POST', `${base}/sources/import`, { url: 'https://docs.example.com/files/terms.txt?token=SECRET123' });
    assert.equal(res.status, 201, res.bodyText);
    const rec = res.json<{ originalFilename: string; origin: { kind: string; url: string }; stats: { words: number } }>();
    assert.equal(rec.originalFilename, 'terms.txt');
    assert.equal(rec.origin.url, 'https://docs.example.com/files/terms.txt');
    assert.ok(!res.bodyText.includes('SECRET123'));
    const audit = await server.request('GET', `${base}/audit/events?event=source.imported`);
    assert.equal(audit.json<{ events: unknown[] }>().events.length, 1);
    assert.ok(!audit.bodyText.includes('SECRET123'), 'a token in the query string never reaches the audit log');
  });
});

test('import from link: file type comes from the content type when the URL has no extension; unknown types are refused', async () => {
  const pdf: TransportFn = async () => ({
    status: 200,
    headers: { 'content-type': 'application/pdf' },
    body: new TextEncoder().encode('%PDF-1.4\n%%EOF'),
  });
  await withServer({ lookup: publicLookup, transport: pdf }, async ({ server, base }) => {
    const res = (await server.request('POST', `${base}/sources/import`, { url: 'https://example.com/download/12345' })).json<{
      originalFilename: string;
      extension: string;
    }>();
    assert.equal(res.originalFilename, '12345.pdf');
    assert.equal(res.extension, '.pdf');
  });
  const exe: TransportFn = async () => ({
    status: 200,
    headers: { 'content-type': 'application/x-msdownload' },
    body: new Uint8Array([77, 90]),
  });
  await withServer({ lookup: publicLookup, transport: exe }, async ({ server, base }) => {
    assert.equal((await server.request('POST', `${base}/sources/import`, { url: 'https://example.com/setup' })).status, 400);
  });
});

test('import from link: SSRF attempts through the route are refused and nothing is stored', async () => {
  let calls = 0;
  const transport: TransportFn = async () => {
    calls++;
    return okTransport({} as TransportRequest);
  };
  await withServer({ lookup: async () => [{ address: '127.0.0.1', family: 4 }], transport }, async ({ server, base }) => {
    for (const url of [
      'https://evil.example/a.pdf',
      'https://169.254.169.254/latest/meta-data/',
      'http://example.com/a.pdf',
      'https://localhost/a.pdf',
    ]) {
      assert.equal((await server.request('POST', `${base}/sources/import`, { url })).status, 400, url);
    }
    assert.equal((await server.request('POST', `${base}/sources/import`, {})).status, 400);
    assert.equal(calls, 0);
    assert.equal((await server.request('GET', `${base}/sources`)).json<{ sources: unknown[] }>().sources.length, 0);
  });
});

test('import from link: blocked in air-gapped mode, and for roles without author permission', async () => {
  await withServer({ lookup: publicLookup, transport: okTransport }, async ({ server, base }) => {
    const viewer = await server.issueAdditionalIdentity('v');
    await server.request('POST', `${base}/members`, { identityId: 'v', role: 'viewer' });
    assert.equal(
      (await server.request('POST', `${base}/sources/import`, { url: 'https://example.com/a.pdf' }, TestServer.authHeader(viewer.apiKey)))
        .status,
      403,
    );
    await server.request('PUT', `${base}/settings`, { airGapped: true });
    const res = await server.request('POST', `${base}/sources/import`, { url: 'https://example.com/a.pdf' });
    assert.equal(res.status, 412);
    assert.match(res.bodyText, /air-gapped/);
  });
});

// ---------------------------------------------------------------- parser denial-of-service regressions

test('docx: malformed XML cannot make extraction super-linear (a regex tokenizer took ~19 s on 512 KB)', () => {
  const shapes: Record<string, string> = {
    'unterminated tags': '<w:p>' + '<w:t '.repeat(400_000),
    'bare angle brackets': '<'.repeat(2_000_000),
    'closing brackets only': '>'.repeat(2_000_000),
    alternating: '<w:p><'.repeat(300_000),
    'huge attribute run': `<w:t ${'a="b" '.repeat(300_000)}`,
    'unterminated entity': `<w:t>${'&amp'.repeat(400_000)}`,
  };
  for (const [name, xml] of Object.entries(shapes)) {
    const archive = zip({ 'word/document.xml': `<w:document ${W}><w:body>${xml}</w:body></w:document>` });
    const started = Date.now();
    try {
      extractDocxText(archive);
    } catch (cause) {
      assert.ok(cause instanceof DocxError, `${name}: only a clean DocxError is acceptable`);
    }
    assert.ok(Date.now() - started < 2_000, `${name}: took ${Date.now() - started} ms; extraction must be linear in the input`);
  }
});

test('docx: a large, well-formed document still extracts completely and quickly', () => {
  const body = Array.from({ length: 40_000 }, (_, i) => p(`Clause ${i}: the insured shall notify the insurer promptly.`)).join('');
  const started = Date.now();
  const out = extractDocxText(docx(body));
  assert.equal(out.stats.paragraphs, 40_000);
  assert.ok(out.text.includes('Clause 39999:'));
  assert.ok(Date.now() - started < 3_000, `took ${Date.now() - started} ms`);
});

test('url validation: numeric and mapped spellings of private addresses are all refused', () => {
  for (const bad of [
    'https://2130706433/a', // decimal 127.0.0.1
    'https://0x7f000001/a', // hex
    'https://0177.0.0.1/a', // octal
    'https://127.1/a', // short form
    'https://[::ffff:7f00:1]/a', // IPv4-mapped loopback
    'https://[::ffff:127.0.0.1]/a',
    'https://[0:0:0:0:0:0:0:1]/a', // long-form ::1
    'https://localhost./a', // trailing dot
    'https://LOCALHOST/a',
    'https://169.254.169.254.nip.io@evil.example/a', // credentials trick
  ]) {
    assert.throws(() => validateImportUrl(bad), `${bad} must be refused`);
  }
});

test('transport: a server that trickles bytes forever is cut off by the hard deadline, not just the idle timeout', async () => {
  const { EventEmitter } = await import('node:events');
  const { createHttpsTransport } = await import('../src/sources/safe-fetch.js');
  let destroyed = false;
  const fakeRequest = ((_options: unknown, onResponse: (res: unknown) => void) => {
    const req = new EventEmitter() as EventEmitter & { end: () => void; destroy: () => void };
    req.destroy = () => {
      destroyed = true;
    };
    req.end = () => {
      const res = new EventEmitter() as EventEmitter & { headers: Record<string, string>; statusCode: number; destroy: () => void };
      res.headers = {};
      res.statusCode = 200;
      res.destroy = () => {};
      onResponse(res);
      // One byte every 10 ms, forever: never idle for longer than the idle limit.
      const timer = setInterval(() => res.emit('data', Buffer.from('x')), 10);
      req.once('close-test', () => clearInterval(timer));
      setTimeout(() => clearInterval(timer), 1_000).unref();
    };
    return req;
  }) as never;
  const transport = createHttpsTransport(fakeRequest);
  const started = Date.now();
  await assert.rejects(
    () =>
      transport({
        url: new URL('https://example.com/slow'),
        address: { address: '93.184.216.34', family: 4 },
        timeoutMs: 100,
        maxBytes: 10_000_000,
      }),
    /took too long/,
  );
  assert.ok(Date.now() - started < 600, `cut off after ${Date.now() - started} ms (deadline is 2 x the idle limit)`);
  assert.equal(destroyed, true, 'the connection was torn down');
});

// ── UW-3: workbooks and emails ──────────────────────────────────────────────────────────────────────────────────────

const XLSX_NS =
  'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const clientsXlsx = zip({
  'xl/workbook.xml': `<workbook ${XLSX_NS}><sheets><sheet name="Clients" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels':
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml': `<worksheet ${XLSX_NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Client</t></is></c><c r="B1" t="inlineStr"><is><t>Premium</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Asha Rao</t></is></c><c r="B2"><v>12000</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>Ravi Iyer</t></is></c><c r="B3"><v>8450</v></c></row></sheetData><mergeCells><mergeCell ref="A2:A3"/></mergeCells></worksheet>`,
});

test('UW-3 upload .xlsx: read into record sets at the door; counts and reader findings are shown; compile reads it', async () => {
  await withServer({}, async ({ server, base }) => {
    const res = await server.request('POST', `${base}/sources?filename=clients.xlsx`, clientsXlsx);
    assert.equal(res.status, 201, res.bodyText);
    const rec = res.json<{
      sourceId: string;
      mediaType: string;
      stats: { rows: number; sheets: number; tables: number };
      ingestNotes?: string[];
    }>();
    assert.match(rec.mediaType, /spreadsheetml/);
    assert.deepEqual(rec.stats, { rows: 2, sheets: 1, tables: 1 });
    assert.ok(
      rec.ingestNotes?.some((n) => /Clients!A2:A3: merged range/.test(n)),
      JSON.stringify(rec.ingestNotes),
    );
    const compiled = await server.request('POST', `${base}/sources/${rec.sourceId}/compile`);
    assert.ok(compiled.status === 201 || compiled.status === 200, compiled.bodyText);
  });
});

test('UW-3 upload: a broken workbook, a hostile workbook and a broken CSV are refused at the door with the reason', async () => {
  await withServer({}, async ({ server, base }) => {
    const cases: [string, Buffer, RegExp][] = [
      // PX-1: text is not a ZIP container, so the content check refuses it before the workbook reader runs.
      ['fake.xlsx', Buffer.from('name,amount\n1,2'), /not what a \\?"\.xlsx\\?" file holds \(a ZIP container or an Office compound file\)/],
      ['bomb.xlsx', zip({ 'xl/workbook.xml': '<!DOCTYPE x [<!ENTITY a "a">]><workbook/>' }), /DOCTYPE/],
      ['open.csv', Buffer.from('a,b\n"never closed,1'), /cannot read this \.csv: a quoted field that starts on line 2 is never closed/],
      ['bin.csv', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]), /the content is a ZIP container, not what a \\?"\.csv\\?" file holds/],
    ];
    for (const [name, body, pattern] of cases) {
      const res = await server.request('POST', `${base}/sources?filename=${name}`, body);
      assert.equal(res.status, 400, `${name}: ${res.bodyText}`);
      assert.match(res.bodyText, pattern, name);
    }
    assert.equal((await server.request('GET', `${base}/sources`)).json<{ sources: unknown[] }>().sources.length, 0, 'nothing was stored');
  });
});

test('UW-3 upload .eml: the message is read at the door, its attachment is opened as its own source, and compile reads the body', async () => {
  const eml = Buffer.from(
    [
      'From: Priya <priya@example.com>',
      'To: ops@example.com',
      'Subject: Renewal for Asha Rao',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Please renew policy P-9 before 31 March 2026.',
      '--b',
      'Content-Type: application/pdf',
      'Content-Disposition: attachment; filename="cert.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4').toString('base64'),
      '--b--',
    ].join('\r\n'),
  );
  await withServer({}, async ({ server, base }) => {
    const res = await server.request('POST', `${base}/sources?filename=renewal.eml`, eml);
    assert.equal(res.status, 201, res.bodyText);
    const rec = res.json<{ sourceId: string; mediaType: string; stats: { words: number; attachments: number }; ingestNotes?: string[] }>();
    assert.equal(rec.mediaType, 'message/rfc822');
    assert.equal(rec.stats.attachments, 1);
    assert.ok(rec.ingestNotes?.some((n) => /^Opened 1 attachment\(s\) as their own sources: cert\.pdf\.$/.test(n)));
    const compiled = await server.request('POST', `${base}/sources/${rec.sourceId}/compile`);
    assert.ok(compiled.status === 201 || compiled.status === 200, compiled.bodyText);
    const notEmail = await server.request('POST', `${base}/sources?filename=fake.eml`, Buffer.from('just some words'));
    assert.equal(notEmail.status, 400);
    assert.match(notEmail.bodyText, /cannot read this \.eml: it has no email headers/);
  });
});

test('UW-3 compile: the compilation record carries the source report — quality, page accounting and proposed document kinds', async () => {
  await withServer({}, async ({ server, base }) => {
    const up = await server.request(
      'POST',
      `${base}/sources?filename=certificate-asha.txt`,
      Buffer.from('Certificate of Insurance\n\nThis is to certify that Asha Rao holds policy P-9. Valid until 31 March 2027.'),
    );
    assert.equal(up.status, 201, up.bodyText);
    const compiled = await server.request('POST', `${base}/sources/${up.json<{ sourceId: string }>().sourceId}/compile`);
    const rec = compiled.json<{
      status: string;
      compilationId: string;
      sourceReport?: { qualityState?: string; kindProposals: { kind: string; status: string; evidence: { where: string }[] }[] };
    }>();
    assert.equal(rec.status, 'succeeded', compiled.bodyText);
    assert.equal(rec.sourceReport?.kindProposals[0]?.kind, 'certificate');
    assert.equal(rec.sourceReport?.kindProposals[0]?.status, 'proposed');
    const again = (await server.request('GET', `${base}/compilations/${rec.compilationId}`)).json<{ sourceReport?: unknown }>();
    assert.deepEqual(again.sourceReport, rec.sourceReport, 'stored with the record');
  });
});
