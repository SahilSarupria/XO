/**
 * ADR 0130 — an app that offers a connector for assistants, as a stand-in on this machine: the protocol's own server (the official SDK),
 * behind a sign-in as the specification describes it (RFC 9728, 8414, 7591, PKCE, a new refresh token each time).
 */
import { createHash, randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

export interface StandIn {
  readonly address: string;
  /** What it was asked, in order: tool and what with. */
  readonly asked: { readonly tool: string; readonly args: unknown }[];
  /** A person saying yes in the app: what the app sends back to `redirect_uri`. */
  readonly agree: (authorizationUrl: string) => {
    readonly to: string;
    readonly code: string;
    readonly state: string;
    readonly iss: string;
  };
  /** Every token it gave stops working; refresh tokens too when `all`. */
  readonly forget: (all: boolean) => void;
  readonly registered: Record<string, unknown>[];
  readonly revoked: string[];
  readonly close: () => Promise<void>;
}
type Tools = (s: McpServer, note: (tool: string, args: unknown) => void) => void;
const read = async (req: IncomingMessage): Promise<string> => {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
};
const say = (res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) =>
  void res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));

export async function standIn(
  tools: Tools,
  o: {
    readonly signIn?: boolean;
    readonly key?: { header: string; value: string };
    readonly noRegistration?: boolean;
    readonly path?: string;
  } = {},
): Promise<StandIn> {
  const asked: StandIn['asked'] = [];
  const registered: Record<string, unknown>[] = [];
  const revoked: string[] = [];
  const codes = new Map<string, { challenge: string; redirect: string; client: string; resource: string }>();
  const access = new Set<string>();
  const refresh = new Set<string>();
  const path = o.path ?? '/mcp';
  let origin = '';
  const give = () => {
    const [a, r] = [randomBytes(12).toString('hex'), randomBytes(12).toString('hex')];
    access.add(a);
    refresh.add(r);
    return { access_token: a, refresh_token: r, token_type: 'Bearer', expires_in: 3600 };
  };
  const http = createServer((req, res) => {
    void (async () => {
      const u = new URL(req.url ?? '/', origin);
      if (u.pathname === `/.well-known/oauth-protected-resource${path}` && o.signIn === true)
        return say(res, 200, { resource: `${origin}${path}`, authorization_servers: [origin], scopes_supported: ['orders:read'] });
      if (u.pathname === '/.well-known/oauth-authorization-server' && o.signIn === true)
        return say(res, 200, {
          issuer: origin,
          authorization_endpoint: `${origin}/agree`,
          token_endpoint: `${origin}/token`,
          revocation_endpoint: `${origin}/revoke`,
          ...(o.noRegistration === true ? {} : { registration_endpoint: `${origin}/register` }),
          code_challenge_methods_supported: ['S256'],
          authorization_response_iss_parameter_supported: true,
        });
      if (u.pathname === '/register') {
        const b = JSON.parse(await read(req)) as Record<string, unknown>;
        registered.push(b);
        return say(res, 201, { ...b, client_id: 'client-1' });
      }
      if (u.pathname === '/revoke') {
        revoked.push(new URLSearchParams(await read(req)).get('token') ?? '');
        return say(res, 200, {});
      }
      if (u.pathname === '/token') {
        const f = new URLSearchParams(await read(req));
        if (f.get('grant_type') === 'refresh_token')
          return refresh.delete(f.get('refresh_token') ?? '') ? say(res, 200, give()) : say(res, 400, { error: 'invalid_grant' });
        const c = codes.get(f.get('code') ?? '');
        codes.delete(f.get('code') ?? '');
        const right =
          c !== undefined &&
          c.challenge ===
            createHash('sha256')
              .update(f.get('code_verifier') ?? '')
              .digest('base64url') &&
          c.redirect === f.get('redirect_uri') &&
          c.client === (f.get('client_id') ?? 'client-by-hand') &&
          c.resource === f.get('resource');
        return right ? say(res, 200, give()) : say(res, 400, { error: 'invalid_grant' });
      }
      if (u.pathname !== path) return say(res, 404, {});
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
      if (o.signIn === true && !access.has(token))
        return say(
          res,
          401,
          { error: 'invalid_token' },
          { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource${path}"` },
        );
      if (o.key !== undefined && req.headers[o.key.header.toLowerCase()] !== o.key.value)
        return say(res, 401, {}, { 'www-authenticate': 'Bearer' });
      const server = new McpServer({ name: 'orders', title: 'Orderly', version: '3' });
      tools(server, (tool, args) => asked.push({ tool, args }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on('close', () => void transport.close());
      await server.connect(transport as never);
      await transport.handleRequest(req, res);
    })().catch((e: unknown) => say(res, 500, { error: String(e) }));
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return {
    address: `${origin}${path}`,
    asked,
    registered,
    revoked,
    agree: (url) => {
      const u = new URL(url);
      const q = (k: string) => u.searchParams.get(k) ?? '';
      const code = randomBytes(8).toString('hex');
      codes.set(code, { challenge: q('code_challenge'), redirect: q('redirect_uri'), client: q('client_id'), resource: q('resource') });
      return { to: q('redirect_uri'), code, state: q('state'), iss: origin };
    },
    forget: (all) => {
      access.clear();
      if (all) refresh.clear();
    },
    close: () => new Promise((r) => void http.close(() => r())),
  };
}
