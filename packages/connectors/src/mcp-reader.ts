import { pinnedFetch } from './pinned-fetch.js';
import { ConnectorError, type Json } from './types.js';

/**
 * ADR 0130 — reading from any app that offers a connector for assistants (a remote Model Context Protocol server), by its address.
 *
 * Unlike {@link mcpConnector}, which an operator binds to a workflow step, this one is for look-ups a person chose: it lists what the app
 * offers, with what the app says of each, and calls one of them. Every request goes through {@link pinnedFetch}: public addresses only,
 * pinned at connect, no redirects. Answers are capped and are data, never instructions.
 */
export interface McpTool {
  readonly name: string;
  readonly title?: string;
  readonly description?: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** What the app itself says of it: that it only reads, that it changes something, or nothing. */
  readonly says: 'reads' | 'changes' | 'nothing';
}
export interface McpAnswer {
  readonly text: string;
  readonly structured?: Json;
}
export interface McpServerInfo {
  readonly name?: string;
  readonly version?: string;
}
export const MCP_READ_LIMITS = { bytes: 4 * 1024 * 1024, tools: 500, pages: 20, timeoutMs: 60_000 } as const;
const PROTOCOL = '2025-11-25';

/** The app wants somebody to sign in (or to sign in again); `challenge` is its WWW-Authenticate header. */
export class McpSignInNeeded extends ConnectorError {
  constructor(readonly challenge: string) {
    super('DENIED', 'the app wants somebody to sign in', 'none');
    this.name = 'McpSignInNeeded';
  }
}
const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

export interface McpReaderOptions {
  readonly url: URL;
  /** Sent as `Authorization: Bearer`, or under a header of its own. */
  readonly token?: string;
  readonly header?: string;
  readonly allowPrivate?: boolean;
}
export interface McpReader {
  readonly server: McpServerInfo;
  tools(): Promise<McpTool[]>;
  call(tool: string, args: Readonly<Record<string, unknown>>): Promise<McpAnswer>;
  close(): Promise<void>;
}

export async function openMcpReader(o: McpReaderOptions): Promise<McpReader> {
  if (o.url.protocol !== 'https:' && o.allowPrivate !== true) throw new ConnectorError('DENIED', 'the address starts with https', 'none');
  let id = 0;
  let session: string | undefined;
  let version: string | undefined;
  const signal = () => AbortSignal.timeout(MCP_READ_LIMITS.timeoutMs);
  const send = async (method: 'POST' | 'DELETE', body?: unknown): Promise<Response> => {
    const res = await pinnedFetch(
      o.url,
      {
        method,
        headers: {
          accept: 'application/json, text/event-stream',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(o.token !== undefined ? (o.header !== undefined ? { [o.header]: o.token } : { authorization: `Bearer ${o.token}` }) : {}),
          ...(session !== undefined ? { 'mcp-session-id': session } : {}),
          ...(version !== undefined ? { 'mcp-protocol-version': version } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: signal(),
      },
      { allowPrivate: o.allowPrivate === true },
    );
    const given = res.headers.get('mcp-session-id');
    if (given !== null) session = given;
    return res;
  };
  const ask = async (method: string, params: unknown): Promise<unknown> => {
    const n = ++id;
    const res = await send('POST', { jsonrpc: '2.0', id: n, method, params });
    if (res.status === 401 || (res.status === 403 && /insufficient_scope/.test(res.headers.get('www-authenticate') ?? ''))) {
      await res.body?.cancel();
      throw new McpSignInNeeded(res.headers.get('www-authenticate') ?? '');
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      throw new ConnectorError('DENIED', 'the address sends XO on to another one; use the address it ends at', 'none');
    }
    if (res.status >= 400) {
      await res.body?.cancel();
      throw new ConnectorError(
        res.status >= 500 ? 'FAILED' : 'DENIED',
        res.status === 404 || res.status === 405
          ? 'there is no connector at this address'
          : `the app answered with an error (${res.status})`,
        'none',
      );
    }
    const m = await answerOf(res, n);
    if (m['error'] !== undefined)
      throw new ConnectorError(
        'DENIED',
        `the app says: ${(str(rec(m['error'])['message']) ?? 'something went wrong').slice(0, 300)}`,
        'none',
      );
    return m['result'];
  };
  const hello = rec(await ask('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'XO', version: '1' } }));
  version = str(hello['protocolVersion']);
  await send('POST', { jsonrpc: '2.0', method: 'notifications/initialized' }).then(
    (r) => r.body?.cancel(),
    () => undefined,
  );
  const info = rec(hello['serverInfo']);
  const name = str(info['title']) ?? str(info['name']);
  return {
    server: {
      ...(name !== undefined ? { name: name.slice(0, 80) } : {}),
      ...(str(info['version']) !== undefined ? { version: str(info['version'])!.slice(0, 40) } : {}),
    },
    async tools() {
      const out: McpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MCP_READ_LIMITS.pages; page++) {
        const r = rec(await ask('tools/list', cursor !== undefined ? { cursor } : {}));
        for (const t of Array.isArray(r['tools']) ? r['tools'].map(rec) : []) {
          const called = str(t['name']);
          if (called === undefined || called.length > 200 || out.length >= MCP_READ_LIMITS.tools) continue;
          const hints = rec(t['annotations']);
          const title = str(t['title']) ?? str(hints['title']);
          out.push({
            name: called,
            ...(title !== undefined ? { title: title.slice(0, 120) } : {}),
            ...(str(t['description']) !== undefined ? { description: str(t['description'])!.slice(0, 2000) } : {}),
            inputSchema: rec(t['inputSchema']),
            says:
              hints['readOnlyHint'] === true
                ? 'reads'
                : hints['readOnlyHint'] === false || hints['destructiveHint'] === true
                  ? 'changes'
                  : 'nothing',
          });
        }
        cursor = str(r['nextCursor']);
        if (cursor === undefined) break;
      }
      return out;
    },
    async call(tool, args) {
      const r = rec(await ask('tools/call', { name: tool, arguments: args }));
      const text = (Array.isArray(r['content']) ? r['content'].map(rec) : [])
        .flatMap((c) =>
          c['type'] === 'text' ? [str(c['text']) ?? ''] : c['type'] === 'resource' ? [str(rec(c['resource'])['text']) ?? ''] : [],
        )
        .join('\n');
      if (r['isError'] === true)
        throw new ConnectorError('DENIED', `the app says: ${text.slice(0, 300) || 'it could not do this'}`, 'none');
      return {
        text,
        ...(r['structuredContent'] !== undefined && r['structuredContent'] !== null ? { structured: r['structuredContent'] as Json } : {}),
      };
    },
    async close() {
      if (session === undefined) return;
      await send('DELETE').then(
        (r) => r.body?.cancel(),
        () => undefined,
      );
    },
  };
}

/** The message that answers request `n`: a JSON body, or the first one in a stream, which is left once it is there. */
async function answerOf(res: Response, n: number): Promise<Record<string, unknown>> {
  const reader = res.body?.getReader();
  const none = () => new ConnectorError('FAILED', 'the app did not answer in a way XO understands', 'none');
  if (reader === undefined) throw none();
  const stream = (res.headers.get('content-type') ?? '').includes('text/event-stream');
  const decoder = new TextDecoder();
  let text = '';
  let size = 0;
  const mine = (raw: string): Record<string, unknown> | undefined => {
    try {
      const v = JSON.parse(raw) as unknown;
      return (Array.isArray(v) ? v : [v]).map(rec).find((m) => m['id'] === n && (m['result'] !== undefined || m['error'] !== undefined));
    } catch {
      return undefined;
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (value !== undefined) {
      size += value.byteLength;
      if (size > MCP_READ_LIMITS.bytes) {
        await reader.cancel();
        throw new ConnectorError('DENIED', 'the answer is larger than XO takes in at once; ask for less', 'none');
      }
      text += decoder.decode(value, { stream: true });
    }
    if (stream) {
      const blocks = text.split(/\r?\n\r?\n/);
      text = done ? '' : (blocks.pop() ?? '');
      for (const b of blocks) {
        const data = b
          .split(/\r?\n/)
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart())
          .join('\n');
        const m = data !== '' ? mine(data) : undefined;
        if (m !== undefined) {
          await reader.cancel().catch(() => undefined);
          return m;
        }
      }
    }
    if (done) break;
  }
  const m = stream ? undefined : mine(text);
  if (m === undefined) throw none();
  return m;
}
