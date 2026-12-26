/**
 * The part of the Model Context Protocol an assistant needs to ask: it opens (`initialize`), sees what can be asked (`tools/list`) and
 * asks (`tools/call`), each a JSON-RPC message in one HTTP request, answered in that request. No session is kept and nothing is pushed,
 * which the protocol allows. Whoever holds the address may ask, as with the page it belongs to.
 */
export const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const;

export interface Tool {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly input: Readonly<Record<string, { readonly description: string; readonly maxLength: number; readonly optional?: boolean }>>;
  /** False for the one that leaves a question with a person. */
  readonly readOnly: boolean;
}
export interface Answered {
  readonly text: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly failed?: boolean;
}
export interface Host {
  readonly name: string;
  readonly instructions: string;
  readonly tools: readonly Tool[];
  readonly call: (tool: string, args: Readonly<Record<string, string>>) => Promise<Answered>;
}
/** `undefined`: nothing is to be answered (a notification), which HTTP says with 202 and an empty body. */
export type Reply = Readonly<Record<string, unknown>> | undefined;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const error = (id: unknown, code: number, message: string): Reply => ({
  jsonrpc: '2.0',
  id: typeof id === 'string' || typeof id === 'number' ? id : null,
  error: { code, message },
});

/** The arguments a tool takes, as text and nothing more than it takes; or what is wrong with them. */
export function argumentsFor(t: Tool, raw: unknown): { readonly args: Readonly<Record<string, string>> } | { readonly wrong: string } {
  const given = raw === undefined || raw === null ? {} : raw;
  if (!isObject(given)) return { wrong: 'the arguments are an object' };
  const args: Record<string, string> = {};
  for (const [name, v] of Object.entries(given)) {
    const spec = Object.prototype.hasOwnProperty.call(t.input, name) ? t.input[name] : undefined;
    if (spec === undefined) return { wrong: `“${t.name}” takes no other argument than ${Object.keys(t.input).join(', ') || 'none'}` };
    if (typeof v !== 'string' && typeof v !== 'number') return { wrong: `"${name}" is text` };
    const s = String(v).trim();
    if (s.length > spec.maxLength) return { wrong: `"${name}" is text of up to ${spec.maxLength} characters` };
    if (s !== '') args[name] = s;
  }
  const missing = Object.entries(t.input).find(([n, x]) => x.optional !== true && args[n] === undefined);
  return missing !== undefined ? { wrong: `"${missing[0]}" is missing: ${missing[1].description}` } : { args };
}

export async function handle(message: unknown, host: Host): Promise<Reply> {
  if (!isObject(message) || message['jsonrpc'] !== '2.0' || typeof message['method'] !== 'string')
    // an answer to something nobody asked, or no message at all
    return isObject(message) && ('result' in message || 'error' in message) ? undefined : error(null, -32600, 'not a JSON-RPC 2.0 request');
  const { id, method } = message;
  if (id === undefined) return undefined;
  const params = isObject(message['params']) ? message['params'] : {};
  const ok = (result: Record<string, unknown>): Reply => ({ jsonrpc: '2.0', id, result });
  switch (method) {
    case 'initialize': {
      const asked = params['protocolVersion'];
      return ok({
        protocolVersion: VERSIONS.find((v) => v === asked) ?? VERSIONS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: host.name, version: '1.0.0' },
        instructions: host.instructions,
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({
        tools: host.tools.map((t) => ({
          name: t.name,
          title: t.title,
          description: t.description,
          inputSchema: {
            type: 'object',
            properties: Object.fromEntries(
              Object.entries(t.input).map(([n, x]) => [n, { type: 'string', description: x.description, maxLength: x.maxLength }]),
            ),
            required: Object.entries(t.input).flatMap(([n, x]) => (x.optional === true ? [] : [n])),
            additionalProperties: false,
          },
          annotations: { readOnlyHint: t.readOnly, destructiveHint: false, openWorldHint: false },
        })),
      });
    case 'tools/call': {
      const t = host.tools.find((x) => x.name === params['name']);
      if (t === undefined) return error(id, -32602, 'there is no such question here');
      const a = argumentsFor(t, params['arguments']);
      // what is wrong with a question goes back to the assistant as its answer, so it can ask again
      const said: Answered = 'wrong' in a ? { text: a.wrong, data: {}, failed: true } : await host.call(t.name, a.args);
      return ok({
        content: [{ type: 'text', text: said.text }],
        structuredContent: { ...said.data },
        isError: said.failed === true,
      });
    }
    default:
      return error(id, -32601, 'this method is not spoken here');
  }
}
