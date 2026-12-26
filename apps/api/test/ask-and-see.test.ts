// ADR 0131: ask and see. ADR 0132: what waits, the menu and an app's address, in the chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewFrom } from '../src/pictures/model.js';
import { tablesIn } from '@xo/pictures';
import { connectorAddress } from '../src/ask/pictures.js';
import { assistant, joins, said, world, type World } from './assistant-world.js';

const put = (x: World, name: string, text: string) =>
  x.server.request('POST', `${x.base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(text));
const ROWS = (leith: number) =>
  `Day,Shop,Takings (£)\n2026-11-02,Leith,${leith}\n2026-11-03,Cowgate,310\n2026-11-09,Leith,150\n2026-10-20,Leith,700\n2026-10-21,Cowgate,90\n`;

test('a question in the chat is answered with a picture, with no model set', async () => {
  await world(async (x) => {
    assert.equal((await put(x, 'sales.csv', ROWS(500))).status, 201);
    const chat = await x.ok('POST', `${x.base}/intelligence/conversations`, {});
    const ask = async (text: string, more: object = {}) =>
      (await x.ok('POST', `${x.base}/ask`, { text, context: { place: 'home' }, conversationId: chat.conversationId, ...more })).answer;
    const a = await ask('takings by shop in November 2026');
    assert.equal(a.kind, 'show');
    assert.deepEqual(
      a.picture.points.map((p: any) => [p.label, p.value, p.rows]),
      [
        ['Leith', 650, 2],
        ['Cowgate', 310, 1],
      ],
    );
    assert.equal(a.picture.from.source, 'sales.csv');
    // the next words change what is on the screen
    const b = await ask('what about October?');
    assert.deepEqual([b.kind, b.picture.value], ['show', 790]);
    const c = await ask('only Leith');
    assert.deepEqual([c.kind, c.picture.value], ['show', 700]);
    // the rows behind one bar
    const rows = await x.ok('POST', `${x.base}/pictures/behind`, { view: a.view, key: 'leith' });
    assert.deepEqual([rows.count, rows.rows.map((r: string[]) => r[2])], [2, ['500', '150']]);
    // it is in the conversation when that is opened again
    const thread = await x.ok('GET', `${x.base}/intelligence/conversations/${chat.conversationId}`);
    assert.deepEqual(
      thread.messages.filter((m: any) => m.role === 'assistant').map((m: any) => m.card?.kind),
      ['show', 'show', 'show'],
    );
    // what is not about its rows is not answered with a number
    const d = await ask('Who is our landlord?');
    assert.equal(d.kind, 'cannot');
    assert.match(d.whatWouldHelp, /still draws your numbers/);
  });
});

test('a word is asked about once, and known to everybody after', async () => {
  await world(async (x) => {
    await put(x, 'sales.csv', ROWS(500));
    const ask = async (text: string, more: object = {}, key?: Record<string, string>) =>
      (await x.ok('POST', `${x.base}/ask`, { text, context: { place: 'home' }, ...more }, key)).answer;
    const a = await ask('turnover by shop in November 2026');
    assert.deepEqual([a.kind, a.word, a.choices.map((c: any) => c.label)], ['mean', 'turnover', ['Takings (£)']]);
    // for this question only
    const once = await ask(a.asked, { meaning: { word: a.word, means: a.choices[0].means } });
    assert.deepEqual([once.kind, once.picture.value, once.ours], ['show', 960, [{ word: 'turnover', as: 'Takings (£)' }]]);
    assert.equal((await ask('turnover by shop')).kind, 'mean');
    const w = await x.ok('POST', `${x.base}/our-words`, { word: 'turnover', means: a.choices[0].means });
    assert.equal((await ask('turnover by shop')).kind, 'show');
    // somebody who may only look asks in the same words, and may not change what they mean
    const ravi = await joins(x, 'ravi', 'reviewer');
    assert.equal((await ask('turnover last month', {}, ravi)).kind, 'show');
    assert.equal((await x.server.request('POST', `${x.base}/our-words/${w.wordId}/end`, {} as never, ravi as never)).status, 403);
    // it means one thing in a file: what is said last holds
    assert.equal(
      (
        await x.server.request('POST', `${x.base}/our-words`, {
          word: 'turnover',
          means: { kind: 'column', source: 'sales.csv', column: 'Profit' },
        } as never)
      ).status,
      400,
    );
    await x.ok('POST', `${x.base}/our-words/${w.wordId}/end`, {});
    assert.equal((await ask('turnover by shop')).kind, 'mean');
    assert.deepEqual((await x.ok('GET', `${x.base}/our-words`)).words, []);
  });
});

test('a picture kept on the board says what the file says now, and says when it cannot', async () => {
  await world(async (x) => {
    await put(x, 'sales.csv', ROWS(500));
    const look = await x.ok('GET', `${x.base}/pictures/first-look`);
    assert.ok(look.pictures.length >= 2);
    assert.deepEqual(
      look.tables[0].columns.map((c: any) => c.kind),
      ['day', 'words', 'money'],
    );
    const view = (await x.ok('POST', `${x.base}/ask`, { text: 'takings in November 2026', context: { place: 'home' } })).answer.view;
    const kept = await x.ok('POST', `${x.base}/board`, { view });
    assert.equal((await x.ok('POST', `${x.base}/board`, { view })).pinId, kept.pinId, 'kept once');
    assert.equal(kept.board[0].picture.value, 960);
    await put(x, 'sales.csv', ROWS(900));
    assert.equal((await x.ok('GET', `${x.base}/board`)).board[0].picture.value, 1360);
    // private until it is shared
    const ravi = await joins(x, 'ravi', 'reviewer');
    assert.equal((await x.ok('GET', `${x.base}/board`, undefined, ravi)).board.length, 0);
    await x.ok('POST', `${x.base}/board/${kept.pinId}`, { shared: true, title: 'November' });
    const his = (await x.ok('GET', `${x.base}/board`, undefined, ravi)).board;
    assert.deepEqual([his.length, his[0].title, his[0].mine], [1, 'November', false]);
    assert.equal((await x.server.request('POST', `${x.base}/board/${kept.pinId}/end`, {} as never, ravi as never)).status, 403);
    // the column has another name now
    await put(x, 'sales.csv', ROWS(900).replace('Takings (£)', 'Income'));
    const gone = (await x.ok('GET', `${x.base}/board`)).board[0];
    assert.deepEqual([gone.picture, gone.problem], [null, 'Sales.csv has no column “Takings (£)” any more.']);
    const events = JSON.stringify(await x.ok('GET', `${x.base}/audit/events?limit=200`));
    assert.match(events, /board\.changed/);
    assert.doesNotMatch(events, /Takings|1360|"November"/);
  });
});

test('the menu, what waits and an app’s address are answered in the chat, and an address is not kept', async () => {
  await world(async (x) => {
    const chat = await x.ok('POST', `${x.base}/intelligence/conversations`, {});
    const ask = async (text: string) =>
      (await x.ok('POST', `${x.base}/ask`, { text, context: { place: 'home' }, conversationId: chat.conversationId })).answer;
    assert.equal((await ask('What can XO do?')).kind, 'menu');
    assert.deepEqual(await ask('What needs my attention today?'), { kind: 'waiting', items: [], more: 0, atRisk: [], did: [] });
    assert.deepEqual(await ask('connect https://mcp.crm.example/k/s3cret-key/mcp please'), { kind: 'plug', host: 'mcp.crm.example' });
    const thread = JSON.stringify(await x.ok('GET', `${x.base}/intelligence/conversations/${chat.conversationId}`));
    assert.doesNotMatch(thread, /s3cret/);
    assert.match(thread, /connect mcp\.crm\.example please/);
  });
  assert.equal(connectorAddress('what does https://example.com/terms say?'), undefined);
});

test('an assistant gets the same number, and the words to ask with when it does not', async () => {
  await world(async (x) => {
    await put(x, 'sales.csv', ROWS(500));
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const numbers = async (question: string) => said(await client.callTool({ name: 'our_numbers', arguments: { question } }));
    const r = await numbers('takings by shop in November 2026');
    assert.match(r, /In all: £960/);
    assert.match(r, /- Leith: £650/);
    assert.match(r, /From 3 of 5 rows of sales\.csv/);
    assert.match(await numbers('turnover by shop'), /does not know what “turnover” means here\. It could be: Takings/);
  });
});

test('what a model says is held against the columns that are there', () => {
  const t = tablesIn({
    key: 'k',
    name: 'sales.csv',
    tables: [
      {
        rows: ROWS(500)
          .trim()
          .split('\n')
          .map((l) => l.split(',')),
      },
    ],
  });
  const base = { table: '1', of: 'sum', column: 'takings (£)', by: 'Shop', step: '', only: [], dayColumn: '', from: '', to: '' };
  assert.deepEqual(viewFrom(base, t)?.by, { column: 'Shop' });
  assert.equal(viewFrom({ ...base, only: [{ column: 'Shop', is: 'Leith' }] }, t)?.where.length, 1);
  assert.equal(viewFrom({ ...base, only: [{ column: 'Shop', is: 'Dundee' }] }, t), undefined, 'a thing no row says');
  assert.equal(viewFrom({ ...base, column: 'Profit' }, t), undefined);
  assert.equal(viewFrom({ ...base, column: 'Shop' }, t), undefined, 'words do not add up');
  assert.equal(viewFrom({ ...base, table: '4' }, t), undefined);
  assert.equal(viewFrom({ ...base, of: 'none' }, t), undefined);
});
