/**
 * P-5 — off-site backups: the object-store port (folder and S3-compatible), encryption, retention, and the restore drill.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage } from 'node:http';
import { mkdtemp, readFile, readdir, writeFile, mkdir, stat, truncate } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  FsObjectStore,
  S3ObjectStore,
  checkKey,
  createInstance,
  listOffsiteBackups,
  objectStoreFromEnv,
  openSealedFile,
  parseBackupKey,
  pushBackup,
  readOpsStatus,
  restoreDrill,
  sealFile,
  signV4,
  uriEncode,
} from '../src/index.js';

const V = '0.1.0';
const tmp = (p: string) => mkdtemp(join(tmpdir(), p));

test('P-5: Signature Version 4 matches the published AWS examples', () => {
  // AWS Signature Version 4 test suite, "get-vanilla"
  assert.equal(
    signV4({
      method: 'GET',
      host: 'example.amazonaws.com',
      path: '/',
      query: [],
      headers: { 'x-amz-date': '20150830T123600Z' },
      payloadHash: createHash('sha256').update('').digest('hex'),
      region: 'us-east-1',
      service: 'service',
      accessKeyId: 'AKIDEXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
      amzDate: '20150830T123600Z',
    }),
    'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31',
  );
  // Amazon S3 documentation, "GET Object" example
  const e3 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(
    signV4({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      query: [],
      headers: { range: 'bytes=0-9', 'x-amz-content-sha256': e3, 'x-amz-date': '20130524T000000Z' },
      payloadHash: e3,
      region: 'us-east-1',
      service: 's3',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE', // AWS's documented example id; secret-scan: allow
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      amzDate: '20130524T000000Z',
    }),
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41', // secret-scan: allow
  );
  assert.equal(uriEncode("a b/c!'()*"), 'a%20b%2Fc%21%27%28%29%2A');
  assert.equal(uriEncode('a b/c', false), 'a%20b/c');
});

test('P-5: object keys are checked; the folder store never leaves its folder', async () => {
  for (const bad of ['', '/abs', 'a/../b', 'a//b', 'a\\b', './a', 'a b']) assert.throws(() => checkKey(bad), /object key/);
  assert.equal(checkKey('backups/xoi_1/20260101T000000Z.tar.gz'), 'backups/xoi_1/20260101T000000Z.tar.gz');
  const dir = await tmp('xo-p5-fs-');
  const s = new FsObjectStore(join(dir, 'store'));
  const f = join(dir, 'f');
  await writeFile(f, 'hello');
  await s.put('a/b.txt', f);
  assert.deepEqual(
    (await s.list('a/')).map((x) => [x.key, x.size]),
    [['a/b.txt', 5]],
  );
  await assert.rejects(s.put('../escape', f), /object key/);
  await s.get('a/b.txt', join(dir, 'g'));
  assert.equal(await readFile(join(dir, 'g'), 'utf8'), 'hello');
  await assert.rejects(s.get('a/none', join(dir, 'h')), /no object/);
  await s.delete('a/b.txt');
  assert.deepEqual(await s.list(''), []);
});

/** A small S3-compatible server: path-style, checks every request's signature, pages listings two at a time. */
async function fakeS3(secret: string) {
  const objects = new Map<string, Buffer>();
  const seen: string[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const url = new URL(req.url ?? '/', 'http://x');
    const auth = String(req.headers['authorization'] ?? '');
    const signed = /SignedHeaders=([^,]+)/.exec(auth)?.[1]?.split(';') ?? [];
    const headers = Object.fromEntries(signed.filter((h) => h !== 'host').map((h) => [h, String(req.headers[h])]));
    const query = [...url.searchParams.entries()];
    const expected = signV4({
      method: req.method ?? 'GET',
      host: String(req.headers['host']),
      path: url.pathname,
      query,
      headers,
      payloadHash: String(req.headers['x-amz-content-sha256']),
      region: 'auto',
      service: 's3',
      accessKeyId: 'test-id',
      secretAccessKey: secret,
      amzDate: String(req.headers['x-amz-date']),
    });
    const hash = createHash('sha256').update(body).digest('hex');
    if (auth !== expected || hash !== req.headers['x-amz-content-sha256']) {
      res.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code></Error>');
      return;
    }
    seen.push(`${req.method} ${url.pathname}${url.search}`);
    const [, bucket, ...rest] = url.pathname.split('/');
    const key = decodeURIComponent(rest.join('/'));
    if (bucket !== 'xo-backups') return void res.writeHead(404).end('<Error><Code>NoSuchBucket</Code></Error>');
    if (req.method === 'PUT') {
      objects.set(key, body);
      return void res.writeHead(200).end();
    }
    if (req.method === 'DELETE') {
      objects.delete(key);
      return void res.writeHead(204).end();
    }
    if (key === '' && url.searchParams.get('list-type') === '2') {
      const prefix = url.searchParams.get('prefix') ?? '';
      const all = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(url.searchParams.get('continuation-token') ?? 0);
      const page = all.slice(start, start + 2);
      const more = start + 2 < all.length;
      const xml = `<ListBucketResult>${page.map((k) => `<Contents><Key>${k}</Key><Size>${objects.get(k)!.length}</Size><LastModified>2026-11-30T00:00:00.000Z</LastModified></Contents>`).join('')}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${start + 2}</NextContinuationToken>` : ''}</ListBucketResult>`;
      return void res.writeHead(200, { 'content-type': 'application/xml' }).end(xml);
    }
    const o = objects.get(key);
    if (o === undefined) return void res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
    res.writeHead(200).end(o);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return { endpoint: `http://127.0.0.1:${port}`, objects, seen, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test('P-5: the S3 adapter signs every request; put, get, paged list and delete work against an S3-compatible server', async () => {
  const secret = randomBytes(20).toString('hex');
  const s3 = await fakeS3(secret);
  try {
    const store = new S3ObjectStore({
      endpoint: s3.endpoint,
      region: 'auto',
      bucket: 'xo-backups',
      prefix: 'prod',
      accessKeyId: 'test-id',
      secretAccessKey: secret,
    });
    const dir = await tmp('xo-p5-s3-');
    const f = join(dir, 'f');
    await writeFile(f, randomBytes(3000));
    for (const k of ['backups/a/1.json', 'backups/a/2.json', 'backups/a/3 x.json'.replace(' ', '_'), 'backups/b/1.json'])
      await store.put(k, f);
    assert.ok(s3.objects.has('prod/backups/a/1.json'), 'the prefix is applied');
    const listed = await store.list('backups/a/');
    assert.deepEqual(
      listed.map((x) => x.key),
      ['backups/a/1.json', 'backups/a/2.json', 'backups/a/3_x.json'],
      'three keys across two pages',
    );
    await store.get('backups/a/2.json', join(dir, 'g'));
    assert.deepEqual(await readFile(join(dir, 'g')), await readFile(f));
    await assert.rejects(store.get('backups/none', join(dir, 'h')), /no object/);
    await store.delete('backups/a/1.json');
    assert.equal(s3.objects.has('prod/backups/a/1.json'), false);
    const wrong = new S3ObjectStore({
      endpoint: s3.endpoint,
      region: 'auto',
      bucket: 'xo-backups',
      accessKeyId: 'test-id',
      secretAccessKey: 'nope',
    });
    await assert.rejects(wrong.put('x', f), /SignatureDoesNotMatch/);
    assert.throws(
      () => new S3ObjectStore({ endpoint: 'http://s3.example.com', region: 'r', bucket: 'b-1', accessKeyId: 'a', secretAccessKey: 's' }),
      /https/,
    );
  } finally {
    await s3.close();
  }
});

test('P-5: XO_BACKUP_STORE is read plainly, and refuses what it cannot use', () => {
  assert.equal(objectStoreFromEnv({}), undefined);
  assert.match(objectStoreFromEnv({ XO_BACKUP_STORE: 'file:///var/backups/xo' })!.describe, /folder \/var\/backups\/xo/);
  assert.throws(() => objectStoreFromEnv({ XO_BACKUP_STORE: 's3://bucket/p' }), /ACCESS_KEY_ID/);
  assert.throws(() => objectStoreFromEnv({ XO_BACKUP_STORE: 'ftp://x' }), /file:\/\/\/folder or s3:\/\//);
  const s = objectStoreFromEnv({
    XO_BACKUP_STORE: 's3://my-bucket/xo',
    XO_BACKUP_S3_ACCESS_KEY_ID: 'a',
    XO_BACKUP_S3_SECRET_ACCESS_KEY: 'b',
    XO_BACKUP_S3_REGION: 'eu-west-1',
  })!;
  assert.match(s.describe, /s3:\/\/my-bucket\/xo at s3\.eu-west-1\.amazonaws\.com/);
  assert.doesNotMatch(s.describe, /\bb\b.*secret/);
  assert.throws(() => parseBackupKey('c2hvcnQ='), /32 bytes/);
  assert.equal(parseBackupKey(undefined), undefined);
});

test('P-5: encrypted backups round-trip over several chunks; a changed, cut or extended file, or the wrong key, is refused', async () => {
  const dir = await tmp('xo-p5-enc-');
  const plain = join(dir, 'p');
  const data = randomBytes(2 * 1024 * 1024 + 777);
  await writeFile(plain, data);
  const key = randomBytes(32);
  const sealed = join(dir, 's');
  await sealFile(plain, sealed, key);
  await openSealedFile(sealed, join(dir, 'o1'), key);
  assert.deepEqual(await readFile(join(dir, 'o1')), data);
  const raw = await readFile(sealed);
  const attempt = async (bytes: Buffer, k = key, name = `o-${Math.random()}`) => {
    const f = join(dir, `t-${name}`);
    await writeFile(f, bytes);
    await assert.rejects(openSealedFile(f, join(dir, name), k), /decrypt|cut short|damaged|not an encrypted/);
    await assert.rejects(stat(join(dir, name)), /ENOENT/, 'nothing is left behind');
  };
  const flipped = Buffer.from(raw);
  flipped[raw.length - 40]! ^= 1;
  await attempt(flipped);
  // cut after a whole chunk: the remaining last chunk is not marked final
  const firstChunkEnd = 7 + 8 + 4 + 1024 * 1024 + 16;
  await attempt(raw.subarray(0, firstChunkEnd));
  await attempt(raw.subarray(0, raw.length - 5));
  await attempt(Buffer.concat([raw, Buffer.from('extra')]));
  await attempt(raw, randomBytes(32));
  await attempt(Buffer.from('plain tar'));
});

async function instanceWithData(): Promise<string> {
  const data = join(await tmp('xo-p5-inst-'), 'data');
  await createInstance(data, { xoVersion: V });
  await mkdir(join(data, 'workspaces', 'ws_1'), { recursive: true });
  await writeFile(join(data, 'workspaces', 'ws_1', 'workspace.json'), JSON.stringify({ name: 'Payments desk' }));
  await writeFile(join(data, 'workspaces', 'ws_1', 'big.bin'), randomBytes(1_500_000));
  return data;
}

test('P-5: a pushed, encrypted backup restores in the drill; retention keeps the newest; the outcome is recorded', async () => {
  const data = await instanceWithData();
  const store = new FsObjectStore(join(await tmp('xo-p5-store-'), 'store'));
  const key = randomBytes(32);
  let t = Date.parse('2026-11-30T01:00:00Z');
  const now = () => new Date(t);
  const pushed: string[] = [];
  for (let i = 0; i < 3; i++) {
    const r = await pushBackup({ dataDir: data, store, xoVersion: V, encryptionKey: key, keep: 2, now });
    assert.equal(r.encrypted, true);
    pushed.push(r.key);
    t += 3_600_000;
  }
  const listed = await listOffsiteBackups(store);
  assert.deepEqual(
    listed.map((x) => x.key),
    pushed.slice(1),
    'the oldest was pruned',
  );
  assert.match(pushed[0]!, /^backups\/xoi_[0-9a-f]+\/20261130T010000Z\.tar\.gz\.xoenc$/);
  // what is in the store is not readable without the key
  const stored = await readFile(join((store as unknown as { root: string }).root, ...listed[1]!.key.split('/')));
  assert.equal(stored.includes(Buffer.from('Payments desk')), false);

  const report = await restoreDrill({ store, encryptionKey: key, recordIn: data, now });
  assert.equal(report.ok, true, report.problems.join('; '));
  assert.equal(report.key, pushed[2]);
  assert.ok((report.files ?? 0) >= 3);
  const status = await readOpsStatus(data, 'restore-drill');
  assert.equal(status.last?.ok, true);
  assert.equal((await readOpsStatus(data, 'offsite-backup')).lastOk?.key, pushed[2]);

  const noKey = await restoreDrill({ store, now });
  assert.equal(noKey.ok, false);
  assert.match(noKey.problems.join(), /encrypted and no XO_BACKUP_ENCRYPTION_KEY/);
  const stale = await restoreDrill({ store, encryptionKey: key, now: () => new Date(t + 72 * 3_600_000) });
  assert.match(stale.problems.join(), /hours old/);
});

test('P-5: the drill fails, and says why, when the newest backup was damaged or there is none', async () => {
  const data = await instanceWithData();
  const root = join(await tmp('xo-p5-store-'), 'store');
  const store = new FsObjectStore(root);
  const empty = await restoreDrill({ store, recordIn: data });
  assert.equal(empty.ok, false);
  assert.match(empty.problems.join(), /no complete backup/);
  const r = await pushBackup({ dataDir: data, store, xoVersion: V });
  const file = join(root, ...r.key.split('/'));
  await truncate(file, (await stat(file)).size - 100);
  const damaged = await restoreDrill({ store, recordIn: data });
  assert.equal(damaged.ok, false);
  assert.match(damaged.problems.join(), /checksum differs|verification/);
  const status = await readOpsStatus(data, 'restore-drill');
  assert.equal(status.last?.ok, false);
  assert.equal(status.lastOk, undefined);
  // the scratch folders are cleaned up
  assert.equal(
    (await readdir(tmpdir())).some((f) => f.startsWith('xo-drill-') && f.endsWith('restored')),
    false,
  );
});
