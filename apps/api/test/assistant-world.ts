/** A workspace on an instance with an address, and an assistant that is the protocol's official client doing its own sign-in. */
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { TestServer, withTempDir } from './test-helpers.js';

export const STUDIO = 'https://xo.example.com';
export const ADDRESS = `${STUDIO}/api/inside`;
export const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

export type Ok = (method: string, path: string, body?: unknown, as?: Record<string, string>) => Promise<any>;
export interface World {
  readonly server: TestServer;
  readonly ok: Ok;
  readonly ws: string;
  readonly base: string;
  /** Where the instance keeps its data. */
  readonly dir: string;
  readonly out: (url: string | URL, init?: RequestInit) => Promise<Response>;
}
export async function world(run: (x: World) => Promise<void>, deps: Record<string, unknown> = {}) {
  await withTempDir('xo-inside-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_BASE_URL: STUDIO },
      ...deps,
    });
    try {
      const ok: Ok = async (method, path, body, as = {}) => {
        const r = await server.request(method, path, body as never, as);
        assert.ok(r.status === 200 || r.status === 201, `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json();
      };
      const org = (await ok('POST', '/organizations', { name: 'Climb' })).orgId as string;
      const ws = (await ok('POST', `/organizations/${org}/sandboxes`, {})).workspace.workspaceId as string;
      // the internet as an assistant sees it: Studio and the API behind one address, and nothing else there
      const out = (url: string | URL, init?: RequestInit) => {
        const u = new URL(url);
        assert.equal(u.origin, STUDIO, `asked ${u.origin}`);
        const path = u.pathname.startsWith('/api/')
          ? u.pathname.slice(4)
          : u.pathname.startsWith('/.well-known/oauth-')
            ? u.pathname
            : '/nowhere-in-studio';
        return fetch(`${server.baseUrl}${path}${u.search}`, { ...init, redirect: 'manual' });
      };
      await run({ server, ok, ws, base: `/workspaces/${ws}`, dir, out });
    } finally {
      await server.stop();
    }
  });
}
/** An assistant that keeps what it is given, as Claude's servers would. */
export function assistant(x: World, o: { readonly name?: string; readonly redirect?: string } = {}) {
  const kept: { info?: any; tokens?: any; verifier?: string; sentTo?: URL } = {};
  const provider: OAuthClientProvider = {
    redirectUrl: o.redirect ?? CLAUDE,
    clientMetadata: { client_name: o.name ?? 'Claude', redirect_uris: [o.redirect ?? CLAUDE], token_endpoint_auth_method: 'none' },
    state: () => 'st-1',
    clientInformation: () => kept.info,
    saveClientInformation: (i) => void (kept.info = i),
    tokens: () => kept.tokens,
    saveTokens: (t) => void (kept.tokens = t),
    redirectToAuthorization: (u) => void (kept.sentTo = u),
    saveCodeVerifier: (v) => void (kept.verifier = v),
    codeVerifier: () => kept.verifier!,
  };
  const connect = async () => {
    const t = new StreamableHTTPClientTransport(new URL(ADDRESS), { authProvider: provider, fetch: x.out as never });
    const client = new Client({ name: 'test', version: '1' });
    try {
      await client.connect(t as never);
      return { client, transport: t };
    } catch (e) {
      if (e instanceof UnauthorizedError) return { transport: t };
      throw e;
    }
  };
  /** The person's browser: from the assistant to XO, to Studio, a yes there, and back to the assistant with what it is given. */
  const signIn = async (as?: Record<string, string>) => {
    const first = await connect();
    assert.equal('client' in first, false, 'nobody is let in before signing in');
    const r = await x.out(kept.sentTo!);
    assert.equal(r.status, 302, await r.text());
    const to = new URL(r.headers.get('location')!);
    assert.equal(`${to.origin}${to.pathname}`, `${STUDIO}/let-in`);
    const request = to.hash.slice(1);
    const asked = await x.ok('POST', '/me/assistant', { request }, as);
    const back = new URL((await x.ok('POST', `${x.base}/inside/allow`, { request }, as)).to);
    assert.equal(`${back.origin}${back.pathname}`, o.redirect ?? CLAUDE);
    assert.equal(back.searchParams.get('state'), 'st-1');
    assert.equal(back.searchParams.get('iss'), `${ADDRESS}/signin`);
    const code = back.searchParams.get('code')!;
    await first.transport.finishAuth(code);
    const again = await connect();
    assert.ok('client' in again && again.client !== undefined);
    return { asked, code, client: again.client };
  };
  return { kept, connect, signIn };
}
export const said = (r: any): string => r.content[0].text;
export const joins = async (x: World, person: string, role: string) => {
  const k = await x.server.issueAdditionalIdentity(person);
  const org = (await x.ok('GET', x.base)).orgId as string | undefined;
  if (org !== undefined) await x.server.request('POST', `/organizations/${org}/members`, { identityId: person, role: 'member' });
  await x.ok('POST', `${x.base}/members`, { identityId: person, role, displayName: person });
  return TestServer.authHeader(k.apiKey) as Record<string, string>;
};
