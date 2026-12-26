// ADR 0130: any app that offers a connector for assistants, plugged in by its address; its look-ups are documents that stay up to date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { challengeOf, findMcpSignIn } from '@xo/connectors';
import { joins, world, type World } from './assistant-world.js';
import { standIn, type StandIn } from './app-stand-in.js';

const credentials = {
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example.com/oauth/callback',
  mailTest: { loopbackPlainText: true },
};
interface Order {
  id: number;
  customer: { id: number; name: string };
  total: number;
  status: string;
}
const ORDERS = (): Order[] => [
  { id: 101, customer: { id: 1, name: 'Boathouse' }, total: 420, status: 'open' },
  { id: 102, customer: { id: 2, name: 'Mill Cafe' }, total: 180, status: 'open' },
  { id: 103, customer: { id: 1, name: 'Boathouse' }, total: 95, status: 'paid' },
];
/** An app with orders: one look-up that says it reads, one that says nothing, one that changes something. */
const app = (orders: { now: Order[]; reads?: boolean; page?: number }, o: Parameters<typeof standIn>[1] = {}) =>
  standIn((s, note) => {
    s.registerTool(
      'list_orders',
      {
        title: 'List orders',
        description: 'Orders in the shop',
        inputSchema: { status: z.enum(['open', 'paid']).optional(), since: z.string().date().optional(), cursor: z.string().optional() },
        annotations: orders.reads === false ? { readOnlyHint: false, destructiveHint: true } : { readOnlyHint: true },
      },
      async (args) => {
        note('list_orders', args);
        const all = orders.now.filter((x) => args.status === undefined || x.status === args.status);
        const [from, size] = [Number(args.cursor ?? 0), orders.page ?? 100];
        const next = from + size < all.length ? String(from + size) : null;
        return { content: [{ type: 'text', text: JSON.stringify({ orders: all.slice(from, from + size), next_cursor: next }) }] };
      },
    );
    s.registerTool('opening_hours', { description: 'When the shop is open', inputSchema: { place: z.string() } }, async (args) => {
      note('opening_hours', args);
      return { content: [{ type: 'text', text: `The shop in ${args.place} is open from nine to five.` }] };
    });
    s.registerTool(
      'delete_order',
      { inputSchema: { id: z.number() }, annotations: { readOnlyHint: false, destructiveHint: true } },
      async (args) => {
        note('delete_order', args);
        return { content: [{ type: 'text', text: 'gone' }] };
      },
    );
  }, o);
const inWorld = async (a: StandIn, run: (x: World) => Promise<void>) => {
  try {
    await world(run, { credentials });
  } finally {
    await a.close();
  }
};
const at = (x: World) => `${x.base}/plugs`;
const documents = async (x: World) =>
  ((await x.ok('GET', `${x.base}/sources`)).sources as any[])
    .filter((s) => s.retired === undefined && !s.originalFilename.startsWith('Sample'))
    .map((s) => s.originalFilename);

test('an app that wants a sign-in: a manager signs in once, and what they choose becomes a document that stays up to date', async () => {
  const shop: Parameters<typeof app>[0] = { now: ORDERS(), page: 2 };
  const a = await app(shop, { signIn: true });
  await inWorld(a, async (x) => {
    let p = await x.ok('POST', at(x), { address: a.address });
    assert.deepEqual([p.way, p.state, p.tools.length], ['sign_in', 'sign_in', 0]);
    assert.deepEqual(a.registered[0]!['redirect_uris'], ['https://xo.example.com/app-signed-in']);
    assert.equal((await x.server.request('POST', at(x), { address: a.address } as never)).status, 409, 'plugged in once');

    const { address } = await x.ok('POST', `${at(x)}/${p.plugId}/sign-in`, {});
    const u = new URL(address);
    assert.deepEqual(
      [u.searchParams.get('code_challenge_method'), u.searchParams.get('resource'), u.searchParams.get('scope')],
      ['S256', a.address, 'orders:read'],
    );
    const back = a.agree(address);
    // somebody else cannot end it, nor can an answer from elsewhere; either uses nothing up for the person who began
    const other = await joins(x, 'maya', 'admin');
    const end = (b: object, as?: Record<string, string>) => x.server.request('POST', `${at(x)}/signed-in`, b as never, as);
    assert.equal((await end({ state: back.state, code: back.code, iss: back.iss }, other)).status, 412);
    assert.equal((await end({ state: `${back.state}x`, code: back.code, iss: back.iss })).status, 412);
    p = await x.ok('POST', `${at(x)}/signed-in`, { state: back.state, code: back.code, iss: back.iss });
    assert.equal((await end({ state: back.state, code: back.code, iss: back.iss })).status, 412, 'once');

    // what changes something is not offered, and what the app says nothing of is said to be so
    assert.deepEqual(
      [p.state, p.name, p.leftOut, p.tools.map((t: any) => [t.name, t.reads])],
      [
        'ready',
        'Orderly',
        1,
        [
          ['List orders', 'app'],
          ['Opening hours', 'unsaid'],
        ],
      ],
    );
    assert.deepEqual(
      p.tools[0].fields.map((f: any) => [f.title, f.kind, f.needed]),
      [
        ['Status', 'choice', false],
        ['Since', 'day', false],
        ['Cursor', 'words', false],
      ],
    );

    // seen before it is kept
    const seen = await x.ok('POST', `${at(x)}/${p.plugId}/try`, { tool: 'list_orders', filled: { status: 'open', since: '{today-7}' } });
    assert.deepEqual([seen.kind, seen.columns, seen.count], ['rows', ['id', 'customer id', 'customer name', 'total', 'status'], 2]);
    const day = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
    assert.deepEqual(a.asked.at(-1), { tool: 'list_orders', args: { status: 'open', since: day } });
    assert.deepEqual(await documents(x), []);

    // kept: every page of it, as a document like any other
    p = await x.ok('POST', `${at(x)}/${p.plugId}/look-ups`, { name: 'Orders', tool: 'list_orders', filled: {}, every: 'hour' });
    assert.deepEqual([p.every, p.freshness, p.lookUps[0].problem], ['hour', 'current', null]);
    assert.deepEqual(await documents(x), ['Orders.csv']);
    const text = async (id: string) => (await x.server.request('GET', `${x.base}/sources/${id}/content`)).bodyText;
    assert.equal(
      await text(p.lookUps[0].sourceId),
      'id,customer id,customer name,total,status\n101,1,Boathouse,420,open\n102,2,Mill Cafe,180,open\n103,1,Boathouse,95,paid\n',
    );
    // a finished document that was made from it knows where its figures came from
    const report = await x.ok('POST', `${x.base}/finished`, {
      title: 'Orders this week',
      madeWith: 'claude',
      text: '# Orders\n\nThe total of the orders is 695.\n',
    });
    assert.equal(report.known, 1);

    // the app has something new; its token ran out as well, and is renewed without anybody
    shop.now = [...ORDERS().slice(0, 2), { id: 104, customer: { id: 3, name: 'Quay Books' }, total: 60, status: 'open' }];
    a.forget(false);
    await x.ok('POST', `${x.base}/source-connections/${p.connectionId}/sync`);
    p = await x.ok('GET', `${at(x)}/${p.plugId}`);
    assert.match(await text(p.lookUps[0].sourceId), /104,3,Quay Books,60,open/);
    assert.deepEqual(await documents(x), ['Orders.csv'], 'one is current');
    assert.equal((await x.ok('GET', `${x.base}/finished/${report.docId}`)).places[0].now, '660');
    // on a day with none, the document says that there are none
    shop.now = [];
    await x.ok('POST', `${x.base}/source-connections/${p.connectionId}/sync`);
    p = await x.ok('GET', `${at(x)}/${p.plugId}`);
    assert.equal(await text(p.lookUps[0].sourceId), 'id,customer id,customer name,total,status\n');

    // what only read may change something one day: it is not asked with any more, and the document stays as it was
    shop.now = ORDERS();
    shop.reads = false;
    const before = a.asked.length;
    await x.ok('POST', `${x.base}/source-connections/${p.connectionId}/sync`);
    p = await x.ok('GET', `${at(x)}/${p.plugId}`);
    assert.equal(a.asked.length, before);
    assert.match(p.lookUps[0].problem, /says that “List orders” changes something/);
    shop.reads = true;

    // the sign-in ended there: XO says so and keeps what it has
    a.forget(true);
    await x.ok('POST', `${x.base}/source-connections/${p.connectionId}/sync`);
    p = await x.ok('GET', `${at(x)}/${p.plugId}`);
    assert.deepEqual([p.state, p.freshness], ['sign_in', 'needs_attention']);
    assert.match(p.problem, /wants somebody to sign in again/);
    assert.deepEqual(await documents(x), ['Orders.csv']);
    const again = a.agree((await x.ok('POST', `${at(x)}/${p.plugId}/sign-in`, {})).address);
    p = await x.ok('POST', `${at(x)}/signed-in`, { state: again.state, code: again.code, iss: again.iss });
    assert.equal(p.state, 'ready');

    // taken out: the app is told, and what it brought is not current any more
    const viewer = await joins(x, 'vera', 'viewer');
    assert.equal((await x.server.request('POST', `${at(x)}/${p.plugId}/end`, {} as never, viewer)).status, 403);
    await x.ok('POST', `${at(x)}/${p.plugId}/end`, {});
    assert.equal(a.revoked.length, 1);
    assert.deepEqual([(await x.ok('GET', at(x))).apps, await documents(x)], [[], []]);
    const log = JSON.stringify(
      (await x.ok('GET', `${x.base}/audit/events?limit=500`)).events
        .filter((e: any) => /^app\./.test(e.event))
        .map((e: any) => [e.event, e.detail]),
    );
    assert.ok(/app\.connected/.test(log) && /app\.signed_in/.test(log) && !/Orders|127\.0|orders:read/.test(log), log);
  });
});

test('what an app says nothing of is asked only after a person says that it reads; what changes something never is', async () => {
  const a = await app({ now: ORDERS() }, { key: { header: 'X-Api-Key', value: 'k-12345678' } });
  await inWorld(a, async (x) => {
    const wants = await x.server.request('POST', at(x), { address: a.address } as never);
    assert.match(wants.bodyText, /wants a key/);
    assert.match(
      (await x.server.request('POST', at(x), { address: a.address, key: 'wrong-key', header: 'X-Api-Key' } as never)).bodyText,
      /does not take this key/,
    );
    const p = await x.ok('POST', at(x), { address: a.address, key: 'k-12345678', header: 'X-Api-Key', name: 'Shop' });
    assert.deepEqual([p.name, p.way, p.state], ['Shop', 'key', 'ready']);
    const ask = (b: object, what = 'try') => x.server.request('POST', `${at(x)}/${p.plugId}/${what}`, b as never);
    assert.equal((await ask({ tool: 'opening_hours', filled: { place: 'York' } })).status, 412);
    assert.equal((await ask({ tool: 'delete_order', filled: { id: '101' }, onlyReads: true })).status, 412);
    assert.equal((await ask({ tool: 'delete_order', name: 'x', filled: { id: '101' }, onlyReads: true }, 'look-ups')).status, 412);
    assert.deepEqual(a.asked, []);
    const said = (await ask({ tool: 'opening_hours', filled: { place: 'York' }, onlyReads: true })).json() as any;
    assert.deepEqual([said.kind, said.text], ['words', 'The shop in York is open from nine to five.']);
    assert.match((await ask({ tool: 'opening_hours', filled: {}, onlyReads: true })).bodyText, /“Place” is needed/);
    const kept = (
      await ask({ tool: 'opening_hours', name: 'Opening hours', filled: { place: 'York' }, onlyReads: true }, 'look-ups')
    ).json() as any;
    assert.deepEqual([kept.tools[1].reads, await documents(x)], ['person', ['Opening hours.txt']]);
    assert.equal((await ask({ tool: 'list_orders', name: 'Opening hours', filled: {} }, 'look-ups')).status, 409, 'a name is one document');
    assert.equal((await ask({ tool: 'list_orders', name: 'a/b', filled: {} }, 'look-ups')).status, 400);
    // dropped: its document stops being current, and nobody's word for it is left over
    const gone = await x.ok('POST', `${at(x)}/${p.plugId}/look-ups/${kept.lookUps[0].lookUpId}/end`, {});
    assert.deepEqual([gone.lookUps, gone.tools[1].reads, await documents(x)], [[], 'unsaid', []]);
    // the key is nowhere in an answer
    assert.ok(!JSON.stringify(await x.ok('GET', at(x))).includes('k-12345678'));
  });
});

test('half a list is not taken for a whole one, unless a person wants a part', async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...ORDERS()[0]!, id: i }));
  const a = await standIn((s, note) => {
    s.registerTool('recent', { inputSchema: {}, annotations: { readOnlyHint: true } }, async (args) => {
      note('recent', args);
      return { content: [{ type: 'text', text: JSON.stringify({ orders: many.slice(0, 10), total_count: many.length }) }] };
    });
  });
  await inWorld(a, async (x) => {
    const p = await x.ok('POST', at(x), { address: a.address });
    assert.equal(p.way, 'open');
    assert.equal((await x.ok('POST', `${at(x)}/${p.plugId}/try`, { tool: 'recent' })).more, true);
    const keep = (b: object) =>
      x.server.request('POST', `${at(x)}/${p.plugId}/look-ups`, { name: 'Recent', tool: 'recent', ...b } as never);
    assert.match((await keep({})).bodyText, /holds more than it gives at once/);
    const kept = (await keep({ part: true })).json() as any;
    assert.deepEqual([kept.lookUps[0].part, kept.lookUps[0].problem], [true, null]);
  });
});

test('an app that takes only clients it knows is given the id a person fetched there', async () => {
  const a = await app({ now: ORDERS() }, { signIn: true, noRegistration: true });
  await inWorld(a, async (x) => {
    let p = await x.ok('POST', at(x), { address: a.address });
    assert.equal(p.state, 'needs_client');
    assert.equal((await x.server.request('POST', `${at(x)}/${p.plugId}/sign-in`, {} as never)).status, 412);
    p = await x.ok('POST', `${at(x)}/${p.plugId}/client`, { clientId: 'client-by-hand', clientSecret: 'given-there' });
    const back = a.agree((await x.ok('POST', `${at(x)}/${p.plugId}/sign-in`, {})).address);
    p = await x.ok('POST', `${at(x)}/signed-in`, { state: back.state, code: back.code, iss: back.iss });
    assert.equal(p.state, 'ready');
  });
});

test('a sign-in that speaks for another address, or for somebody else, is not followed', async () => {
  assert.deepEqual(challengeOf('Bearer error="invalid_token", resource_metadata="https://a.example/x", scope=read'), {
    error: 'invalid_token',
    resource_metadata: 'https://a.example/x',
    scope: 'read',
  });
  const { createServer } = await import('node:http');
  let origin = '';
  let about: Record<string, unknown> = {};
  let who: Record<string, unknown> = {};
  const s = createServer((req, res) => {
    const b =
      req.url?.includes('protected-resource') === true ? about : req.url?.includes('authorization-server') === true ? who : undefined;
    res.writeHead(b === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(b ?? {}));
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${(s.address() as { port: number }).port}`;
  const find = () => findMcpSignIn(new URL(`${origin}/mcp`), '', true);
  const good = { issuer: origin, authorization_endpoint: `${origin}/a`, token_endpoint: `${origin}/t` };
  try {
    [about, who] = [{ resource: `${origin}/mcp`, authorization_servers: [origin] }, good];
    assert.equal((await find())?.issuer, origin);
    about = { resource: 'https://bank.example/mcp', authorization_servers: [origin] };
    await assert.rejects(find(), /for another address/);
    about = { resource: `${origin}/other`, authorization_servers: [origin] };
    await assert.rejects(find(), /for another address/);
    about = { resource: `${origin}/mcp`, authorization_servers: [origin] };
    who = { ...good, issuer: 'https://bank.example' };
    await assert.rejects(find(), /says it is somebody else/);
    who = { ...good, code_challenge_methods_supported: ['plain'] };
    await assert.rejects(find(), /protection XO needs/);
    // on the internet nothing on this machine or in this network is asked
    await assert.rejects(
      findMcpSignIn(new URL('https://10.0.0.8/mcp'), 'Bearer resource_metadata="http://127.0.0.1/x"').then((r) =>
        r === undefined ? Promise.reject(new Error('none')) : r,
      ),
      /none/,
    );
  } finally {
    s.close();
  }
});
