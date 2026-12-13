/**
 * S15 — an organisation exported and imported through the API at any size: the archive streams while it downloads and while it
 * uploads (never held in memory), round-trips file for file, and an archive cut short or altered is refused with nothing written.
 *
 * The default run uses a 96 MiB file; `XO_TEST_ORG_ARCHIVE_GB=2` runs the register's 2 GB case.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat, truncate, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { TestServer, withTempDir } from './test-helpers.js';

const BIG = Math.floor(Number(process.env['XO_TEST_ORG_ARCHIVE_GB'] ?? '0') * 1024 ** 3) || 96 * 1024 * 1024;

/** POST and stream the answer to a file (never buffered). */
function download(server: TestServer, path: string, to: string): Promise<{ status: number; type: string | undefined }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${server.baseUrl}${path}`,
      { method: 'POST', headers: { ...TestServer.authHeader(server.apiKey), 'content-type': 'application/json', 'content-length': 2 } },
      (res) => {
        pipeline(res, createWriteStream(to)).then(
          () => resolve({ status: res.statusCode ?? 0, type: res.headers['content-type'] }),
          reject,
        );
      },
    );
    req.on('error', reject);
    req.end('{}');
  });
}

/** Stream a file up as the request body. */
async function upload(server: TestServer, path: string, from: string, auth = TestServer.authHeader(server.apiKey)) {
  const size = (await stat(from)).size;
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = http.request(
      `${server.baseUrl}${path}`,
      { method: 'POST', headers: { ...auth, 'content-type': 'application/x-tar', 'content-length': size } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    pipeline(createReadStream(from), req).catch(reject);
  });
}

interface Manifest {
  files: { path: string; size: number; sha256: string }[];
  workspaces: string[];
  totalBytes: number;
}

/** The manifest is the last entry: read it from the archive's tail. */
async function manifestOf(file: string): Promise<Manifest> {
  const size = (await stat(file)).size;
  const fh = await open(file, 'r');
  try {
    const tail = Buffer.alloc(Math.min(size, 16 * 1024 * 1024));
    await fh.read(tail, 0, tail.length, size - tail.length);
    const at = tail.lastIndexOf(Buffer.from('{"schema":"xo.organization-export.v2"'));
    const end = tail.indexOf(0, at);
    return JSON.parse(tail.subarray(at, end).toString('utf8')) as Manifest;
  } finally {
    await fh.close();
  }
}

test(`S15: an organisation of ${(BIG / 1024 ** 2).toFixed(0)} MiB exports and imports through the API, streamed, and round-trips`, async () => {
  await withTempDir('xo-s15-', async (dir) => {
    const a = await TestServer.start({ workspaceDataDir: join(dir, 'a', 'd'), workspacesDir: join(dir, 'a', 'w') });
    const b = await TestServer.start({ workspaceDataDir: join(dir, 'b', 'd'), workspacesDir: join(dir, 'b', 'w') });
    try {
      const org = (await a.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const ws = (await a.request('POST', '/workspaces', { name: 'Ops', orgId: org })).json<{ workspaceId: string }>().workspaceId;
      assert.equal(
        (await a.request('POST', `/workspaces/${ws}/sources?filename=notes.md`, Buffer.from('# Notes\n\nthe text\n'))).status,
        201,
      );
      // a large file in the workspace (written sparse: the export still reads and hashes every byte)
      const big = join(dir, 'a', 'd', ws, 'sources', 'big-recording.bin');
      await writeFile(big, Buffer.from('start'));
      await truncate(big, BIG);

      const before = process.memoryUsage().rss;
      const tar = join(dir, 'export.tar');
      const ex = await download(a, `/organizations/${org}/export?format=archive`, tar);
      assert.equal(ex.status, 200);
      assert.equal(ex.type, 'application/x-tar');
      const grew = process.memoryUsage().rss - before;
      assert.ok(grew < 256 * 1024 * 1024, `memory grew by ${(grew / 1024 ** 2).toFixed(0)} MiB while exporting`);
      const m = await manifestOf(tar);
      assert.ok(m.totalBytes >= BIG);
      assert.ok(m.files.some((f) => f.path === `workspaces/${ws}/data/sources/big-recording.bin` && f.size === BIG));
      assert.deepEqual(m.workspaces, [ws]);
      const audit = (await a.request('GET', `/organizations/${org}/audit/events`)).bodyText;
      assert.match(audit, /organization\.exported/);

      // cut short (no manifest): refused, nothing written
      const cut = join(dir, 'cut.tar');
      await pipeline(createReadStream(tar, { end: 4 * 1024 * 1024 - 1 }), createWriteStream(cut));
      const short = await upload(b, '/organizations/import', cut);
      assert.equal(short.status, 400, short.body);
      assert.match(short.body, /cut short|ends inside an entry/);
      // one byte changed inside a file: refused by its digest
      const bad = join(dir, 'bad.tar');
      await pipeline(createReadStream(tar), createWriteStream(bad));
      const fh = await open(bad, 'r+');
      await fh.write(Buffer.from('X'), 0, 1, 512 * 3 + 10);
      await fh.close();
      const altered = await upload(b, '/organizations/import', bad);
      assert.equal(altered.status, 400, altered.body);
      assert.match(altered.body, /does not match its digest|damaged/);
      assert.equal((await b.request('GET', `/workspaces/${ws}`)).status, 404, 'a refused import writes nothing');

      // someone who is not an owner of the exported organisation cannot import it
      const stranger = TestServer.authHeader((await b.issueAdditionalIdentity('stranger')).apiKey);
      assert.equal((await upload(b, '/organizations/import', tar, stranger)).status, 403);

      // the owner imports it: every file, the large one included, and the workspace opens
      const imp = await upload(b, '/organizations/import', tar);
      assert.equal(imp.status, 201, imp.body);
      const r = JSON.parse(imp.body) as { orgId: string; workspaces: number; files: number; bytes: number };
      assert.deepEqual([r.orgId, r.workspaces, r.files], [org, 1, m.files.length]);
      assert.equal((await stat(join(dir, 'b', 'd', ws, 'sources', 'big-recording.bin'))).size, BIG);
      assert.equal((await b.request('GET', `/workspaces/${ws}`)).status, 200);
      assert.equal((await upload(b, '/organizations/import', tar)).status, 409, 'already here');

      // exported again from there: the same files, byte for byte (the audit logs record the import itself)
      const tar2 = join(dir, 'export2.tar');
      assert.equal((await download(b, `/organizations/${org}/export?format=archive`, tar2)).status, 200);
      const strip = (x: Manifest) =>
        x.files
          .filter((f) => !f.path.startsWith('org/audit/') && !f.path.includes('/data/audit/'))
          .map((f) => `${f.path} ${f.size} ${f.sha256}`)
          .sort();
      assert.deepEqual(strip(await manifestOf(tar2)), strip(m));
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
