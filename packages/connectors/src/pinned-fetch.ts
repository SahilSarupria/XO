import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { assertConnectable, pinnedLookup, type Resolver } from './net.js';
import { ConnectorError } from './types.js';

export interface PinnedFetchInit {
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Text, or bytes (X4: a package archive). */
  readonly body?: string | Uint8Array;
  readonly signal: AbortSignal;
}

export interface PinnedFetchPolicy {
  readonly allowPrivate?: boolean;
  readonly resolve?: Resolver;
}

/**
 * C8: a `fetch`-shaped request whose DNS answer is vetted and used for the connection in one step (see {@link pinnedLookup}).
 * Redirects are never followed (the caller sees the 3xx); TLS verifies the certificate against the original host name. The
 * response streams, so a caller can still cap what it reads.
 */
export function pinnedFetch(url: URL, init: PinnedFetchInit, policy: PinnedFetchPolicy = {}): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    const secure = url.protocol === 'https:';
    if (!secure && url.protocol !== 'http:') return reject(new ConnectorError('DENIED', `protocol ${url.protocol} is not allowed`));
    try {
      assertConnectable(url.hostname, policy.allowPrivate);
    } catch (e) {
      return reject(new ConnectorError('DENIED', (e as Error).message, 'none'));
    }
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const headers: Record<string, string> = { ...init.headers, host: url.host };
    if (init.body !== undefined)
      headers['content-length'] = String(typeof init.body === 'string' ? Buffer.byteLength(init.body) : init.body.byteLength);
    const send = secure ? httpsRequest : httpRequest;
    const req = send(
      {
        host,
        port: url.port === '' ? (secure ? 443 : 80) : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: init.method,
        headers,
        signal: init.signal,
        lookup: pinnedLookup({
          allowPrivate: policy.allowPrivate === true,
          ...(policy.resolve !== undefined ? { resolve: policy.resolve } : {}),
        }) as never,
        ...(secure && isIP(host) === 0 ? { servername: host } : {}),
      },
      (res: IncomingMessage) => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue;
          if (Array.isArray(v)) for (const x of v) h.append(k, x);
          else h.set(k, v);
        }
        const status = res.statusCode ?? 0;
        const nullBody = status === 204 || status === 304 || init.method === 'HEAD';
        resolve(new Response(nullBody ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>), { status, headers: h }));
      },
    );
    req.on('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'EXO_PRIVATE_ADDRESS') reject(new ConnectorError('DENIED', e.message, 'none'));
      else if (e.name === 'AbortError') reject(new ConnectorError('TIMEOUT', 'request aborted'));
      else reject(new ConnectorError('FAILED', e.message, e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND' ? 'none' : undefined));
    });
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
