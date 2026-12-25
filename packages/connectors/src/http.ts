import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivateAddress } from './net.js';
import { egress, type EgressDeps } from './egress.js';
import { ConnectorError, type Connector, type Json } from './types.js';

export interface HttpConfig {
  /** Operator-bound origin, e.g. https://api.example.com. Workflows pass only a path; they can never choose the host. */
  readonly baseUrl: string;
  readonly methods: readonly ('GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE')[];
  /** Path patterns: `*` matches one segment, `**` matches the rest. A path matching none is refused. */
  readonly pathPatterns: readonly string[];
  readonly maxResponseBytes: number;
  readonly maxRequestBytes?: number;
  /** Declared secret sent as `Authorization: Bearer <value>`. */
  readonly bearerSecret?: string;
  /** ADR 0092: send the declared secret in this header instead (`X-Api-Key: <value>`); requires `bearerSecret`. */
  readonly secretHeader?: string;
  /** Only for local development against localhost. Off by default. */
  readonly allowPrivateNetwork?: boolean;
  /**
   * ADR 0093: how a body is sent. `json` (the default), or `form`: `application/x-www-form-urlencoded`, nested objects and arrays
   * in bracket notation (`metadata[ref]=…`, `items[0]=…`), as payment and older REST APIs take it.
   */
  /** C4: `xml` sends the body (a string, already built and escaped by the caller) as `text/xml` (Tally's XML server takes it). */
  readonly bodyEncoding?: 'json' | 'form' | 'multipart' | 'xml';
  /** C4: the header the idempotency key goes in, when the system names its own (`X-Payout-Idempotency`); `Idempotency-Key` otherwise. */
  readonly idempotencyHeader?: string;
}

/** C13: one file of a multipart upload, its bytes in base64 (handed over by XO, never chosen by a workflow). */
export interface MultipartFile {
  readonly field: string;
  readonly filename: string;
  readonly contentType: string;
  readonly base64: string;
}

/** C13: a body as `multipart/form-data`: each text field a part, then each file. Names and file names are checked. */
export function multipartEncode(
  fields: Readonly<Record<string, Json>>,
  files: readonly MultipartFile[],
): { body: Buffer; contentType: string } {
  const boundary = `----xo${Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(12))).toString('hex')}`;
  const safe = (s: string, what: string): string => {
    if (/["\r\n\u0000]/.test(s) || s.length === 0 || s.length > 200) throw new ConnectorError('DENIED', `multipart ${what} is not allowed`);
    return s;
  };
  const parts: Buffer[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) continue;
    if (typeof v === 'object') throw new ConnectorError('DENIED', `multipart field ${k} must be text`);
    parts.push(
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${safe(k, 'field name')}"\r\n\r\n${String(v)}\r\n`, 'utf8'),
    );
  }
  for (const f of files) {
    if (!/^[a-z]+\/[A-Za-z0-9.+-]+$/.test(f.contentType)) throw new ConnectorError('DENIED', 'multipart file content type is not allowed');
    parts.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${safe(f.field, 'field name')}"; filename="${safe(f.filename, 'file name')}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        'utf8',
      ),
      Buffer.from(f.base64, 'base64'),
      Buffer.from('\r\n', 'utf8'),
    );
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

/** A body as `application/x-www-form-urlencoded`, nested values in bracket notation; null values are left out. */
export function formEncode(value: Record<string, Json>): string {
  const out = new URLSearchParams();
  const walk = (prefix: string, v: Json, depth: number): void => {
    if (depth > 8) throw new ConnectorError('DENIED', 'request body nests too deep for a form');
    if (v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${prefix}[${i}]`, x, depth + 1));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(`${prefix}[${k}]`, x, depth + 1);
    else out.append(prefix, String(v));
  };
  for (const [k, v] of Object.entries(value)) walk(k, v, 0);
  return out.toString();
}

export interface HttpDeps {
  readonly fetch?: typeof fetch;
  readonly resolve?: (host: string) => Promise<readonly string[]>;
  /** The pinned egress transport (tests): handed the vetted address, it must connect there. */
  readonly transport?: EgressDeps['transport'];
}

const defaultResolve = async (host: string): Promise<string[]> => (await lookup(host, { all: true })).map((r) => r.address);

export function pathProblem(path: string): string | undefined {
  if (!path.startsWith('/')) return 'path must start with "/"';
  if (path.length > 2048) return 'path too long';
  if (/[?#\\\u0000-\u001f]/.test(path)) return 'path contains forbidden characters (query goes in `query`)';
  let decoded: string;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return 'path is not valid percent-encoding';
  }
  if (decoded.includes('//') || path.includes('//')) return 'empty path segment';
  if (decoded.split('/').some((s) => s === '..' || s === '.')) return 'path traversal';
  if (/[\\\u0000-\u001f]/.test(decoded)) return 'path contains forbidden characters';
  return undefined;
}

export function matchesPattern(path: string, pattern: string): boolean {
  const p = path.split('/').slice(1);
  const q = pattern.split('/').slice(1);
  for (let i = 0; i < q.length; i++) {
    if (q[i] === '**') return true;
    if (i >= p.length) return false;
    if (q[i] !== '*' && q[i] !== p[i]) return false;
  }
  return p.length === q.length;
}

/** Generic REST connector. Operations: `get` (read), `send` (write; POST/PUT/PATCH/DELETE). */
export function httpConnector(cfg: HttpConfig, deps: HttpDeps = {}): Connector {
  const base = new URL(cfg.baseUrl);
  if (base.protocol !== 'https:' && !(cfg.allowPrivateNetwork === true && base.protocol === 'http:'))
    throw new Error('http connector: baseUrl must be https');
  if (cfg.idempotencyHeader !== undefined && !/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(cfg.idempotencyHeader))
    throw new Error('http connector: idempotencyHeader must be a header name');
  if (cfg.secretHeader !== undefined && !/^[A-Za-z][A-Za-z0-9-]{0,63}$/.test(cfg.secretHeader))
    throw new Error('http connector: secretHeader must be a header name');
  if (
    cfg.secretHeader !== undefined &&
    /^(?:host|content-length|content-type|idempotency-key|cookie|connection|transfer-encoding)$/i.test(cfg.secretHeader)
  )
    throw new Error('http connector: secretHeader cannot replace a header XO sets');
  const doFetch = deps.fetch ?? fetch; // used only when a transport is injected
  const resolve = deps.resolve ?? defaultResolve;

  async function run(
    method: string,
    args: Readonly<Record<string, Json>>,
    ctx: Parameters<Connector['operations'][string]['execute']>[1],
    write: boolean,
  ): Promise<Json> {
    if (!cfg.methods.includes(method as HttpConfig['methods'][number]))
      throw new ConnectorError('DENIED', `method ${method} is not allowed`);
    const path = args['path'];
    if (typeof path !== 'string') throw new ConnectorError('DENIED', 'args.path must be a string');
    const prob = pathProblem(path);
    if (prob !== undefined) throw new ConnectorError('DENIED', `path refused: ${prob}`);
    if (!cfg.pathPatterns.some((pat) => matchesPattern(path, pat)))
      throw new ConnectorError('DENIED', `path "${path}" matches no allowed pattern`);
    const url = new URL(path, base);
    if (url.origin !== base.origin) throw new ConnectorError('DENIED', 'resolved origin differs from the configured origin');
    const query = args['query'];
    if (query !== undefined) {
      if (typeof query !== 'object' || query === null || Array.isArray(query))
        throw new ConnectorError('DENIED', 'args.query must be an object');
      for (const [k, v] of Object.entries(query)) {
        if (typeof v === 'object' && v !== null) throw new ConnectorError('DENIED', `query.${k} must be a scalar`);
        url.searchParams.set(k, String(v));
      }
    }
    const headers: Record<string, string> = { accept: 'application/json, application/xml;q=0.8, text/plain;q=0.5' };
    let body: string | Buffer | undefined;
    if (write && cfg.bodyEncoding === 'multipart') {
      const b = args['body'] ?? {};
      if (typeof b !== 'object' || b === null || Array.isArray(b)) throw new ConnectorError('DENIED', 'a multipart body must be an object');
      const files = args['files'];
      if (files !== undefined && !Array.isArray(files)) throw new ConnectorError('DENIED', 'args.files must be a list');
      const m = multipartEncode(b, (files ?? []) as unknown as MultipartFile[]);
      body = m.body;
      headers['content-type'] = m.contentType;
      if (body.byteLength > (cfg.maxRequestBytes ?? 1_048_576)) throw new ConnectorError('DENIED', 'request body too large');
    } else if (write && args['body'] !== undefined) {
      const b = args['body'];
      if (cfg.bodyEncoding === 'form') {
        if (typeof b !== 'object' || b === null || Array.isArray(b)) throw new ConnectorError('DENIED', 'a form body must be an object');
        body = formEncode(b);
        headers['content-type'] = 'application/x-www-form-urlencoded';
      } else if (cfg.bodyEncoding === 'xml') {
        if (typeof b !== 'string' || !b.trimStart().startsWith('<'))
          throw new ConnectorError('DENIED', 'an XML body must be an XML document');
        body = b;
        headers['content-type'] = 'text/xml; charset=utf-8';
      } else {
        body = JSON.stringify(b);
        headers['content-type'] = 'application/json';
      }
      if (Buffer.byteLength(body) > (cfg.maxRequestBytes ?? 1_048_576)) throw new ConnectorError('DENIED', 'request body too large');
    }
    if (write && ctx.idempotencyKey !== undefined) headers[(cfg.idempotencyHeader ?? 'idempotency-key').toLowerCase()] = ctx.idempotencyKey;
    if (cfg.bearerSecret !== undefined) {
      if (cfg.secretHeader !== undefined) headers[cfg.secretHeader.toLowerCase()] = ctx.secret(cfg.bearerSecret);
      else headers['authorization'] = `Bearer ${ctx.secret(cfg.bearerSecret)}`;
    }
    if (deps.fetch === undefined) {
      // UW-9: the default transport is `egress`: the address is vetted and then PINNED for the connection, so a DNS answer that
      // changes between the check and the connect (rebinding) cannot send the request somewhere else.
      const r = await egress(
        { url: url.toString(), method: method as 'GET', headers, ...(body !== undefined ? { body } : {}), signal: ctx.signal },
        {
          allowedHosts: [base.hostname],
          ...(base.port !== '' ? { allowedPorts: [Number(base.port)] } : {}),
          ...(cfg.allowPrivateNetwork === true ? { allowPrivateNetwork: true } : {}),
          maxRequestBytes: cfg.maxRequestBytes ?? 1_048_576,
          maxResponseBytes: cfg.maxResponseBytes,
        },
        { resolve, ...(deps.transport !== undefined ? { transport: deps.transport } : {}) },
      );
      let parsedBody: Json = r.body;
      if ((r.headers['content-type'] ?? '').includes('json'))
        try {
          parsedBody = JSON.parse(r.body) as Json;
        } catch {
          parsedBody = r.body;
        }
      if (r.status >= 500) throw new ConnectorError('FAILED', `upstream status ${r.status}`);
      return { status: r.status, ok: r.status < 400, body: parsedBody };
    }
    // An injected `fetch` (tests, a host with its own transport) keeps the resolve-then-check guard.
    if (cfg.allowPrivateNetwork !== true) {
      const addrs = isIP(base.hostname) !== 0 ? [base.hostname.replace(/^\[|\]$/g, '')] : await resolve(base.hostname);
      if (addrs.length === 0 || addrs.some(isPrivateAddress))
        throw new ConnectorError('DENIED', `host ${base.hostname} resolves to a private or unresolvable address`);
    }
    const res = await doFetch(url, { method, headers, ...(body !== undefined ? { body } : {}), redirect: 'manual', signal: ctx.signal });
    if (res.status >= 300 && res.status < 400)
      throw new ConnectorError('DENIED', `redirect (${res.status}) refused; redirects could leave the allowed origin`);
    const declared = Number(res.headers.get('content-length') ?? '0');
    if (declared > cfg.maxResponseBytes) throw new ConnectorError('DENIED', 'response exceeds maxResponseBytes');
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (reader !== undefined)
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > cfg.maxResponseBytes) {
          await reader.cancel();
          throw new ConnectorError('DENIED', 'response exceeds maxResponseBytes');
        }
        chunks.push(value);
      }
    const text = Buffer.concat(chunks).toString('utf8');
    let parsed: Json = text;
    if ((res.headers.get('content-type') ?? '').includes('json'))
      try {
        parsed = JSON.parse(text) as Json;
      } catch {
        parsed = text;
      }
    if (res.status >= 500) throw new ConnectorError('FAILED', `upstream status ${res.status}`);
    return { status: res.status, ok: res.status < 400, body: parsed };
  }

  return {
    kind: 'http',
    operations: {
      get: { sideEffect: 'read', execute: (args, ctx) => run('GET', args, ctx, false) },
      send: {
        sideEffect: 'write',
        execute: (args, ctx) => {
          const method = args['method'];
          if (typeof method !== 'string' || method === 'GET')
            throw new ConnectorError('DENIED', 'args.method must be POST, PUT, PATCH or DELETE');
          return run(method, args, ctx, true);
        },
      },
    },
  };
}
