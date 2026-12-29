// ADR 0121 and 0123: what the team knows, and XO from the assistant a person already uses. The assistant here is the protocol's official
// client doing its own discovery, registration, sign-in, exchange and renewal; only the person's yes is pressed by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ADDRESS, CLAUDE, world, assistant, said, joins, type World } from './assistant-world.js';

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
      'our_numbers',
      'how_we_do_it',
      'what_needs_me',
      'list_workflows',
      'workflow_status',
      'compare_with_xo',
      'finished_document',
      'keep_finished_document',
      'plan_to_a_day',
      'keep_plan',
      'why_we_chose',
      'weigh_options',
      'work_out',
      'our_calculators',
      'what_we_agreed',
      'keep_meeting',
      'our_routines',
      'keep_routine',
      'our_trackers',
      'keep_track',
      'our_papers',
      'keep_paper',
      'what_people_say',
      'keep_words',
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
