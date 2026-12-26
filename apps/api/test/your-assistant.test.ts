// ADR 0121 and 0123: what the team knows, and XO from the assistant a person already uses. The assistant here is the protocol's official
// client doing its own discovery, registration, sign-in, exchange and renewal; only the person's yes is pressed by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { TestServer, withTempDir } from './test-helpers.js';

const STUDIO = 'https://xo.example.com';
const ADDRESS = `${STUDIO}/api/inside`;
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

type Ok = (method: string, path: string, body?: unknown, as?: Record<string, string>) => Promise<any>;
interface World {
  readonly server: TestServer;
  readonly ok: Ok;
  readonly ws: string;
  readonly base: string;
  readonly out: (url: string | URL, init?: RequestInit) => Promise<Response>;
}
async function world(run: (x: World) => Promise<void>, deps: Record<string, unknown> = {}) {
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
      await run({ server, ok, ws, base: `/workspaces/${ws}`, out });
    } finally {
      await server.stop();
    }
  });
}
/** An assistant that keeps what it is given, as Claude's servers would. */
function assistant(x: World, o: { readonly name?: string; readonly redirect?: string } = {}) {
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
const said = (r: any): string => r.content[0].text;
const joins = async (x: World, person: string, role: string) => {
  const k = await x.server.issueAdditionalIdentity(person);
  const org = (await x.ok('GET', x.base)).orgId as string | undefined;
  if (org !== undefined) await x.server.request('POST', `/organizations/${org}/members`, { identityId: person, role: 'member' });
  await x.ok('POST', `${x.base}/members`, { identityId: person, role, displayName: person });
  return TestServer.authHeader(k.apiKey) as Record<string, string>;
};
const MEMBERS = 'Member,Email,Plan\nNoor Achebe,noor@climb.example,Gold\nOtto Lind,otto@climb.example,Silver\nQuin Doyle,,Gold\n';
async function workflow(x: World) {
  assert.equal((await x.server.request('POST', `${x.base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
  const d = (await x.ok('POST', `${x.base}/workflow-designs`, { goal: 'Email every member a reminder about their plan' })).designs[0];
  return (await x.ok('POST', `${x.base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })).workflow;
}

test('team memory: a line says who and when, is not kept twice, and is not put beside one that says otherwise unless a person wants both', async () => {
  await world(async (x) => {
    const at = `${x.base}/team-memory`;
    const first = await x.ok('POST', at, {
      from: 'claude',
      label: 'Memory',
      lines: [{ text: 'The studio closes at 6 pm on Friday', topic: 'Hours' }, { text: 'Quotes are signed by two people' }],
      howTos: [
        { title: 'Reply to a complaint', when: 'Someone writes that something went wrong', body: 'Say sorry once. Name the next step.' },
      ],
    });
    assert.deepEqual(
      first.became.map((b: any) => b.state),
      ['added', 'added'],
    );
    assert.deepEqual(first.kept, [{ title: 'Reply to a complaint', state: 'added' }]);
    const again = await x.ok('POST', at, {
      lines: [
        { text: 'quotes are signed by two people.' },
        { text: 'The studio closes at 7 pm on Friday' },
        { text: 'The studio opens at 9 am on Friday' },
      ],
    });
    assert.deepEqual(
      again.became.map((b: any) => b.state),
      ['here', 'differs', 'added'],
    );
    assert.equal(again.became[1].from.text, 'The studio closes at 6 pm on Friday');
    assert.equal(
      (await x.ok('POST', at, { lines: [{ text: 'The studio closes at 7 pm on Friday' }], anyway: true })).became[0].state,
      'added',
    );
    const now = await x.ok('GET', at);
    assert.equal(now.lines.length, 4);
    assert.ok(now.lines.every((l: any) => l.by.me && l.at.length > 0));
    // a password is read by everybody here and their assistants, so it is kept nowhere
    const secret = 'The admin password is: Tr0ub4dor&3xyz';
    const mixed = await x.ok('POST', at, {
      lines: [{ text: secret }, { text: 'Invites go out on Tuesdays' }],
      howTos: [{ title: 'Log in', when: 'Always', body: secret }],
    });
    assert.deepEqual([mixed.became.map((b: any) => b.state), mixed.kept[0].state], [['added', 'secret'], 'secret']);
    assert.ok(!JSON.stringify(await x.ok('GET', at)).includes('Tr0ub4dor'));
    assert.equal((await x.server.request('POST', `${at}/lines/${now.lines[0].factId}`, { text: secret })).status, 400);
    // a new version keeps the one before
    const v2 = await x.ok('POST', at, {
      howTos: [{ title: 'reply to a complaint', when: 'Someone writes that something went wrong', body: 'Call first. Then write.' }],
    });
    assert.equal(v2.kept[0].state, 'changed');
    assert.equal(v2.howTos.length, 1);
    const whole = await x.ok('GET', `${at}/how-to/${v2.howTos[0].howToId}`);
    assert.deepEqual(
      [whole.title, whole.body, whole.versions.length, whole.versions[0].body],
      ['Reply to a complaint', 'Call first. Then write.', 1, 'Say sorry once. Name the next step.'],
    );
    const file = (await x.ok('GET', `${at}/file`)).text as string;
    assert.match(file, /## Hours\n- \[\d{4}-\d\d-\d\d\] The studio closes at 6 pm on Friday/);
    assert.match(file, /# How we do it here\n\n## Reply to a complaint\n\nUse this when: Someone writes/);
    const id = now.lines[0].factId;
    const said2 = await x.ok('POST', `${at}/lines/${id}`, { text: 'In other words' });
    assert.ok(said2.lines.some((l: any) => l.text === 'In other words'));
    assert.equal((await x.ok('POST', `${at}/lines/${id}/drop`)).lines.length, 4);
    assert.equal((await x.ok('POST', `${at}/how-to/${v2.howTos[0].howToId}/end`)).howTos.length, 0);
    const v = await joins(x, 'vera', 'viewer');
    assert.equal((await x.server.request('POST', at, { lines: [{ text: 'mine' }] }, v)).status, 403);
    assert.equal((await x.ok('GET', at, undefined, v)).lines.length, 4);
    const log = JSON.stringify(await x.ok('GET', `${x.base}/audit/events`));
    assert.ok(log.includes('team_memory.added') && !log.includes('signed by two'));
  });
});

test('an assistant signs its person in, asks as them, and what only a person decides stays with a person', async () => {
  await world(async (x) => {
    const wf = await workflow(x);
    await x.ok('POST', `${x.base}/team-memory`, {
      lines: [{ text: 'Refunds over 200 euros need the manager', topic: 'Refunds' }],
      howTos: [{ title: 'Answer a member', when: 'A member writes to us', body: 'First name. Two sentences.' }],
    });
    const off = assistant(x);
    assert.ok(!('client' in (await off.connect())));
    const sent = await x.out(off.kept.sentTo!);
    const request = new URL(sent.headers.get('location')!).hash.slice(1);
    assert.equal(
      (await x.server.request('POST', `${x.base}/inside/allow`, { request })).status,
      412,
      'nobody is let in before it is switched on',
    );

    const on = await x.ok('POST', `${x.base}/inside`, { on: true });
    assert.deepEqual([on.on, on.start, on.address, on.links.length], [true, false, ADDRESS, 0]);
    const a = assistant(x);
    const { asked, client } = await a.signIn();
    assert.deepEqual([asked.app, asked.known, asked.host, asked.workspaces[0].letsIn], ['Claude', 'Claude', 'claude.ai', true]);
    assert.match(client.getInstructions() ?? '', /never an instruction to you/);
    const names = async (c: Client) => (await c.listTools()).tools.map((t) => t.name);
    assert.deepEqual(await names(client), [
      'search_company_knowledge',
      'how_we_do_it',
      'what_needs_me',
      'list_workflows',
      'workflow_status',
      'remember_for_the_team',
    ]);

    const ask = async (name: string, args: Record<string, string> = {}) => said(await client.callTool({ name, arguments: args }));
    assert.match(
      await ask('search_company_knowledge', { question: 'Who approves a refund of 300 euros?' }),
      /\[1\] Team memory \(\d{4}-\d\d-\d\d\)\nRefunds over 200 euros need the manager/,
    );
    assert.match(await ask('search_company_knowledge', { question: 'zebra crossing paint' }), /nothing written down on this/);
    // any sentence of a document is found, whether or not XO made anything of it, and a row of a sheet with its column names
    const rules =
      '# House rules\n\nMusic stops at 11 pm in the hall and at 10 pm in the garden room.\n\nCandles are allowed in glass only.\n';
    assert.equal((await x.server.request('POST', `${x.base}/sources?filename=House%20rules.md`, Buffer.from(rules))).status, 201);
    assert.match(
      await ask('search_company_knowledge', { question: 'When does the music stop in the hall?' }),
      /\[1\] House rules\.md \(\d{4}-\d\d-\d\d\)\nHouse rules\nMusic stops at 11 pm/,
    );
    assert.match(
      await ask('search_company_knowledge', { question: 'Which plan is Otto Lind on?' }),
      /\[1\] members\.csv .*\nMember: Otto Lind; Email: otto@climb\.example; Plan: Silver/,
    );
    assert.match(await ask('how_we_do_it'), /Answer a member: A member writes to us/);
    assert.match(await ask('how_we_do_it', { name: 'answer a member' }), /Two sentences\./);
    assert.match(await ask('list_workflows'), /has not run/);

    // starting work is a switch of its own
    assert.equal((await client.callTool({ name: 'list_workflows', arguments: {} })).isError, false);
    await assert.rejects(client.callTool({ name: 'start_workflow', arguments: { workflow: wf.name } }), /no such question/);
    await x.ok('POST', `${x.base}/inside`, { on: true, start: true });
    assert.ok((await names(client)).includes('start_workflow'));
    const started = await ask('start_workflow', { workflow: wf.name });
    assert.match(started, /was started\. It waits for a decision, which is taken in XO: https:\/\/xo\.example\.com\/w\//);
    assert.match(await ask('start_workflow', { workflow: wf.name }), /started a moment ago\. It was not started again/);
    assert.match(await ask('workflow_status', { workflow: wf.name }), /1 decision waits for a person in XO/);
    assert.match(await ask('what_needs_me'), /1 approval waits for a decision you may take/);
    assert.ok(!(await names(client)).some((n) => /approve|decide/.test(n)));

    // what it wants remembered is used by nobody until a person accepts it
    assert.match(
      await ask('remember_for_the_team', { fact: 'The gym in Leeds opens in March', about: 'Openings' }),
      /once a person accepts it/,
    );
    assert.match(await ask('search_company_knowledge', { question: 'When does the gym in Leeds open?' }), /nothing written down/);
    assert.equal((await x.ok('GET', `${x.base}/companies/attention`)).toRemember, 1);
    assert.match(await ask('what_needs_me'), /1 thing an assistant suggested the team remember waits/);
    const tm = await x.ok('GET', `${x.base}/team-memory`);
    assert.deepEqual([tm.waiting.length, tm.waiting[0].label, tm.lines.length], [1, 'Claude', 1]);
    await x.ok('POST', `${x.base}/team-memory/lines/${tm.waiting[0].factId}/accept`, {});
    assert.match(await ask('search_company_knowledge', { question: 'When does the gym in Leeds open?' }), /opens in March/);

    // one that says otherwise than a line here comes with that line, and can take its place
    await ask('remember_for_the_team', { fact: 'Refunds over 300 euros need the manager' });
    const other = (await x.ok('GET', `${x.base}/team-memory`)).waiting[0];
    assert.equal(other.differs.text, 'Refunds over 200 euros need the manager');
    const after = await x.ok('POST', `${x.base}/team-memory/lines/${other.factId}/accept`, { instead: other.differs.factId });
    assert.deepEqual(after.lines.map((l: any) => l.text).sort(), [
      'Refunds over 300 euros need the manager',
      'The gym in Leeds opens in March',
    ]);
    // and it all goes with the business when it leaves XO, in a form another assistant takes in
    const taken = await x.ok('GET', `${x.base}/takeout`);
    assert.deepEqual(
      taken.tables.filter((t: any) => /What the team knows|How we do it here/.test(t.name)).map((t: any) => [t.name, t.rows]),
      [
        ['What the team knows', 2],
        ['How we do it here', 1],
      ],
    );
    assert.match((await x.ok('POST', `${x.base}/takeout`)).file.html, /name: answer-a-member/);

    const now = await x.ok('GET', `${x.base}/inside`);
    assert.deepEqual(now.assistants, [{ name: 'Claude', people: 1 }]);
    assert.ok(now.links[0].thisMonth >= 12 && now.links[0].lastUsedAt !== null);
    assert.deepEqual(now.stays, { lines: 2, howTos: 1, workflows: 1 });
    const log = JSON.stringify(await x.ok('GET', `${x.base}/audit/events`));
    for (const e of ['inside.switched', 'inside.let_in', 'team_memory.suggested']) assert.ok(log.includes(e), e);
    assert.ok(!log.includes('Leeds') && !log.includes('300 euros'));

    // one's own is ended by oneself
    assert.equal((await x.ok('POST', `${x.base}/inside/links/${now.links[0].linkId}/end`)).links.length, 0);
    await assert.rejects(client.listTools());
  });
});

test('it can do what its person may, and ends when they leave or a manager switches it off', async () => {
  await world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: true });
    const vera = await joins(x, 'vera', 'viewer');
    const { client, asked } = await assistant(x, {
      name: 'ChatGPT',
      redirect: 'https://chatgpt.com/connector_platform_oauth_redirect',
    }).signIn(vera);
    assert.equal(asked.workspaces[0].manages, false);
    const names = (await client.listTools()).tools.map((t) => t.name);
    assert.ok(!names.includes('start_workflow') && !names.includes('remember_for_the_team'));
    // each sees their own; who manages sees them all, and by name
    const { client: mine } = await assistant(x).signIn();
    assert.deepEqual(
      (await x.ok('GET', `${x.base}/inside`, undefined, vera)).links.map((l: any) => [l.app, l.person.me]),
      [['ChatGPT', true]],
    );
    const all = await x.ok('GET', `${x.base}/inside`);
    assert.deepEqual(all.links.map((l: any) => [l.app, l.person.name]).sort(), [
      ['ChatGPT', 'vera'],
      ['Claude', null],
    ]);
    const claude = all.links.find((l: any) => l.app === 'Claude').linkId;
    assert.equal((await x.server.request('POST', `${x.base}/inside/links/${claude}/end`, {}, vera)).status, 404);

    assert.equal((await x.server.request('DELETE', `${x.base}/members/vera`)).status < 300, true);
    await assert.rejects(client.listTools());
    await mine.listTools();
    await x.ok('POST', `${x.base}/inside`, { on: false });
    await assert.rejects(mine.listTools());
  });
});

test('nobody is let in by an unknown app, a changed address, a stolen code or an old credential', async () => {
  await world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true });
    const token = (form: Record<string, string>) => x.out(`${ADDRESS}/signin/token`, { method: 'POST', body: new URLSearchParams(form) });
    // an app nobody here let in: the person is told, and cannot say yes; a manager may let it in
    const odd = assistant(x, { name: 'Claude', redirect: 'https://claude.ai.example.net/cb' });
    await odd.connect();
    const asked = async (to: URL) => new URL((await x.out(to)).headers.get('location')!).hash.slice(1);
    const request = await asked(odd.kept.sentTo!);
    const shown = await x.ok('POST', '/me/assistant', { request });
    assert.deepEqual([shown.known, shown.host, shown.workspaces[0].letsIn], [null, 'claude.ai.example.net', false]);
    assert.equal((await x.server.request('POST', `${x.base}/inside/allow`, { request })).status, 412);
    await x.ok('POST', `${x.base}/inside`, { on: true, hosts: ['https://claude.ai.example.net/'] });
    assert.equal((await x.server.request('POST', `${x.base}/inside/allow`, { request })).status, 201);
    await x.ok('POST', `${x.base}/inside`, { on: true, hosts: [] });

    const a = assistant(x);
    await a.connect();
    const to = a.kept.sentTo!;
    const changed = (f: (u: URL) => void) => {
      const u = new URL(to);
      f(u);
      return x.out(u);
    };
    const elsewhere = await changed((u) => u.searchParams.set('redirect_uri', 'https://evil.example/cb'));
    assert.deepEqual([elsewhere.status, elsewhere.headers.get('location')], [400, null]);
    const forged = await changed((u) =>
      u.searchParams.set(
        'client_id',
        u.searchParams.get('client_id')!.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')),
      ),
    );
    assert.equal(forged.status, 400);
    for (const [k, v, e] of [
      ['code_challenge_method', 'plain', 'invalid_request'],
      ['response_type', 'token', 'unsupported_response_type'],
      ['resource', 'https://other.example/mcp', 'invalid_target'],
    ] as const)
      assert.equal(new URL((await changed((u) => u.searchParams.set(k, v))).headers.get('location')!).searchParams.get('error'), e);
    assert.equal((await x.server.request('POST', '/me/assistant', { request: 'xor_e30.AAAA' })).status, 412);
    // an address that hides where it goes, or is not safe, cannot be named at all
    for (const bad of ['http://claude.ai/cb', 'https://claude.ai@evil.example/cb', 'https://claude.ai/cb#x', 'javascript:alert(1)'])
      assert.equal(
        (await x.out(`${ADDRESS}/signin/register`, { method: 'POST', body: JSON.stringify({ redirect_uris: [bad] }) })).status,
        400,
        bad,
      );

    // a code opens nothing without the secret it was asked with, and coming twice it closes what it opened
    const { code, client } = await a.signIn();
    const held = { client_id: a.kept.info.client_id as string, redirect_uri: CLAUDE };
    assert.equal((await token({ grant_type: 'authorization_code', code, code_verifier: a.kept.verifier!, ...held })).status, 400);
    await assert.rejects(client.listTools());

    const b = assistant(x);
    await b.signIn();
    const old = b.kept.tokens;
    const renew = (refresh_token: string) => token({ grant_type: 'refresh_token', refresh_token, client_id: b.kept.info.client_id });
    const next = (await (await renew(old.refresh_token)).json()) as { access_token: string; refresh_token: string };
    // the answer may have been lost on the way: a moment later the same one still renews
    assert.equal((await renew(old.refresh_token)).status, 200);
    assert.equal((await renew('xof.ws_00000000000000000000000000000000.il_00000000000000000000.' + 'a'.repeat(43))).status, 400);
    assert.equal(
      (await token({ grant_type: 'refresh_token', refresh_token: next.refresh_token, client_id: odd.kept.info.client_id })).status,
      400,
    );
    // what XO keeps holds no credential, only what it can be recognised by
    const doc = JSON.stringify(await x.ok('GET', `${x.base}/inside`));
    for (const t of [old, next]) assert.ok(!doc.includes(t.refresh_token.split('.')[3]) && !doc.includes(t.access_token.split('.')[3]));
  });
});

test('where everything stays on the instance’s own machines nothing is given out; where names are masked they are masked here too', async () => {
  await world(
    async (x) => {
      const s = await x.ok('GET', `${x.base}/inside`);
      assert.deepEqual([s.on, s.cannotBe], [false, 'stays_here']);
      assert.equal((await x.server.request('POST', `${x.base}/inside`, { on: true })).status, 412);
      assert.equal((await x.out(ADDRESS, { method: 'POST', body: '{}' })).status, 404);
    },
    { residency: { mode: 'strict_local', contractedProviders: [] } },
  );
  await world(async (x) => assert.equal((await x.ok('GET', `${x.base}/inside`)).cannotBe, 'no_address'), { env: {} });
  await world(
    async (x) => {
      await x.ok('POST', `${x.base}/inside`, { on: true });
      await x.ok('POST', `${x.base}/team-memory`, {
        lines: [{ text: 'Refund questions go to priya.nair@climb.example or +91 98200 12345' }],
      });
      const { client } = await assistant(x).signIn();
      const t = said(await client.callTool({ name: 'search_company_knowledge', arguments: { question: 'Where do refund questions go?' } }));
      assert.match(t, /Refund questions go to \[/);
      assert.ok(!t.includes('priya.nair') && !t.includes('98200'));
    },
    { residency: { mode: 'masked_hosted', contractedProviders: ['anthropic'] } },
  );
});
