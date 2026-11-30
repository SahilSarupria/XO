/**
 * P-5 — where backups go when they leave the machine. A small port (`ObjectStore`) with two adapters:
 *
 * - `FsObjectStore`: a folder. In production it is for a mounted network volume; in tests and CI it is the fake.
 * - `S3ObjectStore`: any S3-compatible service (AWS S3, Cloudflare R2, Backblaze B2, MinIO, …), signed with AWS Signature
 *   Version 4 using only `node:crypto` and `fetch`. Path-style addressing, so a custom endpoint works without DNS tricks.
 *
 * `objectStoreFromEnv` reads `XO_BACKUP_STORE` (`file:///abs/path` or `s3://bucket/prefix`) and the S3 settings. Keys are relative,
 * slash-separated and checked; an object store is never asked for `..` or an absolute key.
 */
import { createHash, createHmac } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

export interface StoredObject {
  readonly key: string;
  readonly size: number;
  readonly modifiedAt: string;
}

export interface ObjectStore {
  /** A human-readable name for logs and messages (never a credential). */
  readonly describe: string;
  put(key: string, file: string): Promise<void>;
  get(key: string, file: string): Promise<void>;
  list(prefix: string): Promise<StoredObject[]>;
  delete(key: string): Promise<void>;
}

export class ObjectStoreError extends Error {}

export function checkKey(key: string): string {
  if (
    key === '' ||
    key.length > 512 ||
    key.startsWith('/') ||
    key.includes('\\') ||
    key.split('/').some((p) => p === '' || p === '.' || p === '..')
  )
    throw new ObjectStoreError(`"${key}" is not a valid object key`);
  if (!/^[A-Za-z0-9._\-/]+$/.test(key)) throw new ObjectStoreError(`"${key}" has characters an object key may not use`);
  return key;
}

export class FsObjectStore implements ObjectStore {
  readonly describe: string;
  constructor(private readonly root: string) {
    this.describe = `folder ${root}`;
  }
  private path(key: string): string {
    return join(this.root, ...checkKey(key).split('/'));
  }
  async put(key: string, file: string): Promise<void> {
    const to = this.path(key);
    await mkdir(dirname(to), { recursive: true, mode: 0o700 });
    const tmp = `${to}.partial-${process.pid}`;
    await pipeline(createReadStream(file), createWriteStream(tmp, { mode: 0o600 }));
    await rename(tmp, to); // a reader never sees half an object
  }
  async get(key: string, file: string): Promise<void> {
    try {
      await pipeline(createReadStream(this.path(key)), createWriteStream(file, { mode: 0o600, flags: 'wx' }));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw new ObjectStoreError(`no object "${key}" in ${this.describe}`);
      throw e;
    }
  }
  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw e;
      }
      for (const e of entries) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (e.isFile() && !e.name.includes('.partial-')) {
          const key = relative(this.root, p).split(sep).join('/');
          if (!key.startsWith(prefix)) continue;
          const s = await stat(p);
          out.push({ key, size: s.size, modifiedAt: s.mtime.toISOString() });
        }
      }
    };
    await walk(this.root);
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }
  async delete(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }
}

// ---- S3 (Signature Version 4) ----

export interface S3Options {
  readonly endpoint: string; // e.g. https://s3.eu-west-1.amazonaws.com or https://<account>.r2.cloudflarestorage.com
  readonly region: string;
  readonly bucket: string;
  readonly prefix?: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
}

const sha256hex = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
const hmac = (k: Buffer | string, s: string) => createHmac('sha256', k).update(s).digest();
/** RFC 3986 encoding as SigV4 wants it (`encodeURIComponent` leaves `!'()*` alone). */
export const uriEncode = (s: string, slash = true) =>
  [...s]
    .map((c) =>
      /[A-Za-z0-9\-._~]/.test(c) || (!slash && c === '/')
        ? c
        : [...Buffer.from(c, 'utf8')].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join(''),
    )
    .join('');

export interface SignInput {
  readonly method: string;
  readonly host: string;
  readonly path: string; // already encoded
  readonly query: readonly (readonly [string, string])[];
  readonly headers: Readonly<Record<string, string>>; // lower-case names; host is added
  readonly payloadHash: string;
  readonly region: string;
  readonly service: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly amzDate: string; // YYYYMMDDTHHMMSSZ
}

/** AWS Signature Version 4. Returns the Authorization header value. Exported so the test can check AWS's published vector. */
export function signV4(i: SignInput): string {
  const headers: Record<string, string> = { host: i.host, ...i.headers };
  const names = Object.keys(headers)
    .map((h) => h.toLowerCase())
    .sort();
  const canonicalHeaders = names.map((n) => `${n}:${String(headers[n]).trim().replace(/\s+/g, ' ')}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalQuery = [...i.query]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&');
  const canonical = [i.method, i.path, canonicalQuery, canonicalHeaders, signedHeaders, i.payloadHash].join('\n');
  const date = i.amzDate.slice(0, 8);
  const scope = `${date}/${i.region}/${i.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', i.amzDate, scope, sha256hex(canonical)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${i.secretAccessKey}`, date), i.region), i.service), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(toSign).digest('hex');
  return `AWS4-HMAC-SHA256 Credential=${i.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
}

async function fileSha256(file: string): Promise<string> {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer);
  return h.digest('hex');
}

export class S3ObjectStore implements ObjectStore {
  readonly describe: string;
  private readonly base: URL;
  private readonly fetch: typeof fetch;
  constructor(private readonly o: S3Options) {
    this.base = new URL(o.endpoint);
    if (this.base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(this.base.hostname))
      throw new ObjectStoreError('the S3 endpoint must use https (plain http only on loopback, for tests)');
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(o.bucket)) throw new ObjectStoreError(`"${o.bucket}" is not a valid bucket name`);
    this.fetch = o.fetch ?? fetch;
    this.describe = `s3://${o.bucket}/${o.prefix ?? ''} at ${this.base.host}`;
  }
  private full(key: string): string {
    const p = (this.o.prefix ?? '').replace(/^\/+|\/+$/g, '');
    return p === '' ? checkKey(key) : `${p}/${checkKey(key)}`;
  }
  private async send(
    method: 'GET' | 'PUT' | 'DELETE',
    objectKey: string | undefined,
    query: [string, string][],
    body?: { file: string; size: number; sha: string },
  ): Promise<Response> {
    const now = (this.o.now ?? (() => new Date()))();
    const amzDate = now
      .toISOString()
      .replace(/[-:]/g, '')
      .replace(/\.\d{3}/, '');
    const path = `/${uriEncode(this.o.bucket)}${objectKey !== undefined ? `/${uriEncode(objectKey, false)}` : ''}`;
    const payloadHash = body?.sha ?? sha256hex('');
    const headers: Record<string, string> = {
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      ...(this.o.sessionToken !== undefined ? { 'x-amz-security-token': this.o.sessionToken } : {}),
      ...(body !== undefined ? { 'content-length': String(body.size) } : {}),
    };
    const authorization = signV4({
      method,
      host: this.base.host,
      path,
      query,
      headers,
      payloadHash,
      region: this.o.region,
      service: 's3',
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      amzDate,
    });
    const qs = query.map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join('&');
    const url = `${this.base.origin}${path}${qs !== '' ? `?${qs}` : ''}`;
    const init: RequestInit & { duplex?: 'half' } = { method, headers: { ...headers, authorization } };
    if (body !== undefined) {
      init.body = Readable.toWeb(createReadStream(body.file)) as unknown as NonNullable<RequestInit['body']>;
      init.duplex = 'half';
    }
    return this.fetch(url, init);
  }
  private async fail(what: string, r: Response): Promise<never> {
    const text = await r.text().catch(() => '');
    const code = /<Code>([^<]{1,64})<\/Code>/.exec(text)?.[1] ?? `HTTP ${r.status}`;
    throw new ObjectStoreError(`${what} failed at ${this.describe}: ${code}`);
  }
  async put(key: string, file: string): Promise<void> {
    const size = (await stat(file)).size;
    if (size > 5 * 1024 ** 3) throw new ObjectStoreError('backups over 5 GiB need multipart upload, which this adapter does not do yet');
    const r = await this.send('PUT', this.full(key), [], { file, size, sha: await fileSha256(file) });
    if (!r.ok) await this.fail(`uploading ${key}`, r);
    await r.body?.cancel();
  }
  async get(key: string, file: string): Promise<void> {
    const r = await this.send('GET', this.full(key), []);
    if (r.status === 404) throw new ObjectStoreError(`no object "${key}" in ${this.describe}`);
    if (!r.ok || r.body === null) await this.fail(`downloading ${key}`, r);
    await pipeline(Readable.fromWeb(r.body as never), createWriteStream(file, { mode: 0o600, flags: 'wx' }));
  }
  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    const p = (this.o.prefix ?? '').replace(/^\/+|\/+$/g, '');
    const full = p === '' ? prefix : `${p}/${prefix}`;
    let token: string | undefined;
    for (let page = 0; page < 1000; page++) {
      const q: [string, string][] = [
        ['list-type', '2'],
        ['prefix', full],
        ...(token !== undefined ? ([['continuation-token', token]] as [string, string][]) : []),
      ];
      const r = await this.send('GET', undefined, q);
      if (!r.ok) await this.fail('listing', r);
      const xml = await r.text();
      for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const k = /<Key>([^<]*)<\/Key>/.exec(m[1]!)?.[1];
        if (k === undefined) continue;
        const key = decodeXml(k);
        out.push({
          key: p === '' ? key : key.slice(p.length + 1),
          size: Number(/<Size>(\d+)<\/Size>/.exec(m[1]!)?.[1] ?? 0),
          modifiedAt: /<LastModified>([^<]*)<\/LastModified>/.exec(m[1]!)?.[1] ?? '',
        });
      }
      if (!/<IsTruncated>true<\/IsTruncated>/.test(xml)) break;
      token = decodeXml(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml)?.[1] ?? '');
      if (token === '') break;
    }
    return out.sort((a, b) => a.key.localeCompare(b.key));
  }
  async delete(key: string): Promise<void> {
    const r = await this.send('DELETE', this.full(key), []);
    if (!r.ok && r.status !== 404) await this.fail(`deleting ${key}`, r);
    await r.body?.cancel();
  }
}

const decodeXml = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

/**
 * `XO_BACKUP_STORE`: `file:///absolute/folder` or `s3://bucket[/prefix]`. For S3: `XO_BACKUP_S3_ENDPOINT` (default
 * `https://s3.<region>.amazonaws.com`), `XO_BACKUP_S3_REGION` (default `us-east-1`), `XO_BACKUP_S3_ACCESS_KEY_ID`,
 * `XO_BACKUP_S3_SECRET_ACCESS_KEY`, optional `XO_BACKUP_S3_SESSION_TOKEN`. Undefined when no store is configured.
 */
export function objectStoreFromEnv(env: Readonly<Record<string, string | undefined>>, fetchImpl?: typeof fetch): ObjectStore | undefined {
  const raw = (env['XO_BACKUP_STORE'] ?? '').trim();
  if (raw === '') return undefined;
  if (raw.startsWith('file://')) {
    const path = fileURLToPath(raw);
    return new FsObjectStore(path);
  }
  const m = /^s3:\/\/([^/]+)(?:\/(.*))?$/.exec(raw);
  if (m === null) throw new ObjectStoreError(`XO_BACKUP_STORE must be file:///folder or s3://bucket[/prefix] (got "${raw}")`);
  const id = env['XO_BACKUP_S3_ACCESS_KEY_ID'];
  const secret = env['XO_BACKUP_S3_SECRET_ACCESS_KEY'];
  if (id === undefined || id === '' || secret === undefined || secret === '')
    throw new ObjectStoreError('an s3:// backup store needs XO_BACKUP_S3_ACCESS_KEY_ID and XO_BACKUP_S3_SECRET_ACCESS_KEY');
  const region = env['XO_BACKUP_S3_REGION'] ?? 'us-east-1';
  return new S3ObjectStore({
    endpoint: env['XO_BACKUP_S3_ENDPOINT'] ?? `https://s3.${region}.amazonaws.com`,
    region,
    bucket: m[1]!,
    ...(m[2] !== undefined && m[2] !== '' ? { prefix: m[2] } : {}),
    accessKeyId: id,
    secretAccessKey: secret,
    ...(env['XO_BACKUP_S3_SESSION_TOKEN'] !== undefined ? { sessionToken: env['XO_BACKUP_S3_SESSION_TOKEN'] } : {}),
    ...(fetchImpl !== undefined ? { fetch: fetchImpl } : {}),
  });
}
