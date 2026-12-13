import type { ServerResponse } from 'node:http';
import { StreamBody, type ApiResponse } from './types.js';
import { scrubResponseBody } from '../protection/quote-scrub.js';

/**
 * The one place an `ApiResponse` becomes real bytes on the wire. Route
 * handlers and the error-mapping layer never write to `ServerResponse`
 * themselves — this mirrors `apps/cli`'s `printResult` being the only
 * place a `CommandResult` becomes real stdout writes.
 */
export function writeResponse(res: ServerResponse, response: ApiResponse): void {
  const headers: Record<string, string> = { ...response.headers };

  if (response.body === undefined) {
    res.writeHead(response.status, headers);
    res.end();
    return;
  }

  if (response.body instanceof StreamBody) {
    if (headers['content-type'] === undefined) headers['content-type'] = 'application/octet-stream';
    res.writeHead(response.status, headers);
    const src = response.body.stream as NodeJS.ReadableStream & { destroy?: (e?: Error) => void };
    // a client that goes away stops the producer; a producer that fails cuts the response short (no manifest: never importable)
    res.on('close', () => src.destroy?.());
    src.on('error', () => res.destroy());
    src.pipe(res);
    return;
  }

  if (Buffer.isBuffer(response.body) || response.body instanceof Uint8Array) {
    if (headers['content-type'] === undefined) headers['content-type'] = 'application/octet-stream';
    res.writeHead(response.status, headers);
    res.end(response.body);
    return;
  }

  if (headers['content-type'] === undefined) headers['content-type'] = 'application/json; charset=utf-8';
  res.writeHead(response.status, headers);
  // S18: every quotation of a source document in a JSON answer is scrubbed here, so no route can forget it
  res.end(JSON.stringify(scrubResponseBody(response.body)));
}
