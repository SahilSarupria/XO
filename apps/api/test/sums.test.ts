/**
 * ADR 0160 to 0163 — sums: said, pasted or laid out; worked out by a program and never by a model; changed by words and by touch; kept as calculators with
 * figures of the business's own lists; as an Excel file that goes on working; and a page where customers see a price. In a sandbox, so nothing leaves.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import type { ModelProvider } from '@xo/ai-core';
import type { SumLine, SumShown } from '../src/sums/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

interface Answer {
  kind: string;
  sumId?: string;
  said?: string;
  quiet?: true;
  tile?: string;
  open?: string;
  sum?: SumShown;
}
type Changed = { sum: SumShown; said: string; tile?: string; open?: string; quiet?: true };
async function shop(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Works' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{
    workspace: { workspaceId: string; name?: string };
  }>().workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (name: string, bytes: string) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes));
    assert.equal(r.status, 201, r.bodyText);
  };
  let conversationId = '';
  const talk = async () => {
    conversationId = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>()
      .conversationId;
  };
  await talk();
  const ask = async (text: string, fresh = false): Promise<Answer> => {
    if (fresh) await talk();
    const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, timezone: 'Europe/London', conversationId });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Answer }>().answer;
  };
  const post = async <T>(path: string, b: unknown = {}, status = 200): Promise<T> => {
    const r = await server.request('POST', `${base}${path}`, b);
    assert.equal(r.status, status, r.bodyText);
    return r.json<T>();
  };
  const get = async <T>(path: string): Promise<T> => {
    const r = await server.request('GET', `${base}${path}`);
    assert.equal(r.status, 200, r.bodyText);
    return r.json<T>();
  };
  const act = (id: string, change: unknown, status = 200) => post<Changed>(`/sums/${id}/do`, { change }, status);
  return { base, put, ask, post, get, act, talk };
}
const withShop = (f: (s: Awaited<ReturnType<typeof shop>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-sums-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
      ...o,
    } as never);
    try {
      await f(await shop(server), server);
    } finally {
      await server.stop();
    }
  });
const tile = (s: SumShown, name: RegExp) => {
  const t = s.tiles.find((x) => name.test(x.name));
  assert.ok(t !== undefined, `${String(name)} in ${s.tiles.map((x) => x.name).join(', ')}`);
  return t;
};
const EVENING =
  'The band wants £600, the sound £250 and the licence £90. Tickets are £12 and each guest gets a drink that costs us £1.80. When do we break even?';

test('a sum said in a sentence: the answer, the numbers it is made of, what moves it, and the curve; then changed by saying it', () =>
  withShop(async (s) => {
    const a = await s.ask(EVENING);
    assert.equal(a.kind, 'sum');
    assert.equal(a.sum!.says, '93 tickets cover it, with £8.60 over.');
    assert.deepEqual(a.sum!.big, { words: '93 tickets', name: 'Tickets' });
    assert.equal(tile(a.sum!, /band/i).words, '£600');
    // 93 × 12 = 1116; 940 + 93 × 1.80 = 1107.40
    assert.deepEqual(
      a.sum!.lines.map((l) => [l.name, l.words]),
      [
        ['Comes in', '£1,116'],
        ['Goes out', '£1,107.40'],
        ['Left over', '£8.60'],
      ],
    );
    const c = a.sum!.curves[0]!;
    assert.deepEqual([c.name, c.of, c.level], ['Tickets', 'Left over', 0]);
    assert.ok(c.points.some((p) => p[0] === 0 && p[1] === -940 && p[3] === '−£940'));
    assert.equal(c.turn!.words, '93 tickets');
    assert.equal(a.sum!.levers[0]!.name, 'Price per ticket');
    assert.equal(a.sum!.levers[0]!.good, 'up', 'a higher price means fewer to sell');
    const b = await s.ask('what if tickets are £14?');
    assert.equal(b.sumId, a.sumId);
    // 940 / 12.20 = 77.05
    assert.equal(b.said, 'Price per ticket: £14 per ticket. 78 tickets cover it, with £11.60 over.');
    const t = await s.ask('what must a ticket cost if only 70 come?');
    // 940 / 70 + 1.80
    assert.match(t.said!, /£15\.23/);
    const u = await s.ask('undo');
    assert.match(u.said!, /^As it was before\. 78 tickets/);
    const w = await s.ask('we want £300 left over');
    // 1240 / 12.20 = 101.6
    assert.match(w.said!, /^102 tickets/);
    const m = await s.ask('what moves it most?');
    assert.equal(m.quiet, true);
    assert.match(m.said!, /^What moves it most: price per ticket\./);
    // a new question of its own is a sum of its own, even where some of its numbers would fit the one that stands there
    const o = await s.ask('What must I charge for a 3 hour class with 14 people if the room is £45 an hour and I want £150 for myself?');
    assert.notEqual(o.sumId, a.sumId);
    // (3 × 45 + 150) / 14
    assert.equal(o.sum!.big!.words, '£20.36');
    const n = await s.ask('What does it cost to feed 42 children at £2.85 a meal, five days a week?');
    assert.notEqual(n.sumId, a.sumId);
    assert.match(n.sum!.says, /£598\.50/);
    // and what is no sum goes where it always went
    assert.notEqual((await s.ask('Who was invited to the party?', true)).kind, 'sum');
  }));

test('what was not used is named, and its numbers can be put where they belong', () =>
  withShop(async (s) => {
    const a = await s.ask('We need £900 for the trip. 25 kids sell biscuits at £1.50 a pack. How many packs does each kid have to sell?');
    assert.equal(a.open, 'board');
    // read, the kids had no place; laid out they have one, and that is no answer until somebody says that it is right
    assert.equal(a.sum!.unsure, true);
    assert.match(a.said!, /Is it like this\?/);
    assert.equal(a.sum!.big!.words, '24');
    const b = a.sum!.board!;
    assert.deepEqual(
      b.chips.map((c) => [c.said, c.place]),
      [
        ['£900', 'out'],
        ['25 kids', 'many'],
        ['£1.50 a pack', 'in'],
      ],
    );
    assert.equal(b.comes, '24 cover it.');
    const laid = b.chips.map((c) => ({ id: c.id, place: c.place, by: c.by }));
    const d = await s.act(a.sumId!, { kind: 'board', find: 'many', chips: laid });
    assert.equal(d.sum.big!.words, '24');
    assert.deepEqual(d.sum.unused, []);
    assert.equal(d.sum.unsure, undefined);
    // only what each may be: a number of kids is no money
    const r = await s.post<{ error?: unknown }>(
      `/sums/${a.sumId!}/do`,
      { change: { kind: 'board', find: 'many', chips: laid.map((c) => ({ ...c, place: 'in' })) } },
      400,
    );
    assert.ok(r !== undefined);
    // nothing that comes in, and one asks how many: that is said, and nothing changes
    await s.act(a.sumId!, { kind: 'board', find: 'many', chips: laid.map((c) => (c.place === 'in' ? { ...c, place: 'out' } : c)) }, 412);
    assert.equal((await s.get<Changed>(`/sums/${a.sumId!}`)).sum.big!.words, '24');
    // a sum whose words XO cannot place at all, and no model: chips to put right, never a guess given as the answer
    const p = await s.ask('The hotel gives us 1 free room for every 10 paid. We need 33 rooms at £80. What do we pay?', true);
    assert.equal(p.kind, 'sum');
    assert.equal(p.open, 'board');
    assert.match(p.said!, /XO is not sure/);
  }));

test('read, and not sure that it was meant so: how it was read is shown and asked, and one tap settles it', () =>
  withShop(async (s) => {
    // every word is one of a plain sum
    const plain = await s.ask('How much is 14 rooms at £88 less 8%?');
    assert.equal(plain.sum!.unsure, undefined);
    // "sets up" may say anything
    const a = await s.ask('The choir hires the hall for £160 and a piano for £75. What does the evening come to?', true);
    assert.equal(a.sum!.unsure, true);
    assert.equal(a.quiet, true);
    assert.match(a.said!, /XO read it like this/);
    assert.match(a.sum!.says, /£235/);
    assert.ok(a.sum!.board !== undefined, 'its numbers can be laid out by hand');
    const yes = await s.act(a.sum!.sumId, { kind: 'sure' });
    assert.equal(yes.sum.unsure, undefined);
  }));

test('formulas as another assistant writes them, and a calculator of the team that is called by its name', () =>
  withShop(async (s, server) => {
    const a = await s.ask('Hours = 6\nRate = £35\nMaterials = £80\nPrice = (Hours × Rate + Materials) × 1.2');
    assert.equal(a.kind, 'sum');
    assert.equal(a.sum!.how, 'formulas');
    assert.match(a.sum!.says, /£348/);
    const k = await s.act(a.sumId!, { kind: 'keep', name: 'price a job' });
    assert.equal(k.sum.name, 'Price a job');
    const u = await s.ask('price a job: 8 hours, £120 materials', true);
    assert.equal(u.kind, 'sum');
    assert.notEqual(u.sumId, a.sumId);
    assert.deepEqual(u.sum!.calculator, { sumId: a.sumId, name: 'Price a job' });
    // (8 × 35 + 120) × 1.2
    assert.match(u.said!, /£480/);
    assert.match((await s.get<Changed>(`/sums/${a.sumId!}`)).sum.says, /£348/, 'the calculator stays as it is');
    assert.deepEqual(
      (await s.get<{ sums: SumLine[] }>('/sums')).sums.map((x) => x.name),
      ['Price a job'],
    );
    // what it cannot place is said
    const v = await s.ask('price a job: 8 hours and 3 ladders', true);
    assert.match(v.said!, /Not clear: “.*3 ladders”/);
    // kept twice under one name is refused
    const b = await s.ask('What is £240 plus 20%?', true);
    await s.act(b.sumId!, { kind: 'keep', name: 'Price a job' }, 412);
    // one kept calculator is one piece of work; trying numbers is none
    const done = await s.get<{ total: number; by: { kind: string; count: number }[] }>(
      `/work-done?month=${new Date().toISOString().slice(0, 7)}`,
    );
    assert.deepEqual(
      done.by.filter((x) => x.kind === 'calculator'),
      [{ kind: 'calculator', count: 1 }],
    );
    void server;
  }));

test('a number out of the business’s own list, looked up again whenever the sum is looked at', () =>
  withShop(async (s) => {
    await s.put('Jobs.csv', 'Job,Hours,Date\nKitchen,6,2026-11-03\nBathroom,9,2026-11-10\nHall,3,2026-11-17\n');
    const a = await s.ask('Price a job: 4 hours at £35 and £80 of materials');
    assert.match(a.sum!.says, /£220/);
    const hours = tile(a.sum!, /hours/i);
    const g = await s.get<{ figures: { ask: string; shown: string; list: string }[] }>(`/sums/${a.sumId!}/figures/${hours.id}`);
    assert.ok(
      g.figures.some((f) => /average hours/i.test(f.ask) && f.shown === '6'),
      JSON.stringify(g),
    );
    const f = await s.act(a.sumId!, { kind: 'figure', id: hours.id, ask: g.figures.find((x) => /average/i.test(x.ask))!.ask });
    // 6 × 35 + 80
    assert.match(f.said, /Hours: 6, from Jobs.*£290/);
    assert.equal(tile(f.sum, /hours/i).from!.list, 'Jobs');
    await s.put('Jobs.csv', 'Job,Hours,Date\nKitchen,6,2026-11-03\nBathroom,9,2026-11-10\nHall,3,2026-11-17\nRoof,14,2026-11-24\n');
    const n = (await s.get<Changed>(`/sums/${a.sumId!}`)).sum;
    // 8 × 35 + 80
    assert.match(n.says, /£360/);
    assert.equal(tile(n, /hours/i).from!.was, '6 hours');
    // a number typed in by hand is looked up no more
    const h = await s.act(a.sumId!, { kind: 'set', id: hours.id, value: 5 });
    assert.equal(tile(h.sum, /hours/i).from, undefined);
    assert.match(h.said, /£255/);
    // a question that gives no one number is no figure
    await s.act(a.sumId!, { kind: 'figure', id: hours.id, ask: 'the jobs' }, 412);
  }));

test('the Excel file works the sum out itself: every line is a formula, and so is what was turned round', () =>
  withShop(async (s, server) => {
    const a = await s.ask(EVENING);
    const r = await fetch(`${server.baseUrl}${s.base}/sums/${a.sumId!}/file`, { headers: { authorization: `Bearer ${server.apiKey}` } });
    assert.equal(r.status, 200);
    const x = unzip(Buffer.from(await r.arrayBuffer()));
    assert.match(x, /<f>MAX\(0,ROUNDUP\([^<]*\$B\$\d[^<]*,0\)\)<\/f><v>93<\/v>/);
    assert.equal((x.match(/<f>/g) ?? []).length, 4, 'the number that is found, and three lines');
    assert.match(x, /numFmt[^>]*£/);
  }));

test('a page for customers: what they may set, what it would cost, never how; who asks there is on Home, and gets a letter a person sends', () =>
  withShop(async (s, server) => {
    const a = await s.ask('Price a garden: 5 hours at £32, £60 of plants, and 20% on top');
    // (5 × 32 + 60) × 1.2
    assert.match(a.sum!.says, /£264/);
    const page = (b: unknown, status = 200) => s.post<Changed>(`/sums/${a.sumId!}/page`, b, status);
    await page({ on: true }, 412);
    await s.act(a.sumId!, { kind: 'keep', name: 'Garden day' });
    const [hours, rate] = [tile(a.sum!, /hours/i), tile(a.sum!, /per hour/i)];
    const p = await page({
      on: true,
      title: 'A day in your garden',
      note: 'Within 10 miles.',
      asks: [{ id: hours.id, label: 'Hours in your garden', low: 2, high: 12 }],
    });
    const url = p.sum.page!.url!;
    assert.match(url, /^https:\/\/xo\.example\/api\/price\//);
    const path = url.slice('https://xo.example/api'.length);
    const open = async (q = '', status = 200) => {
      const r = await server.request('GET', `${path}${q}`, undefined, {}, { skipAuth: true });
      assert.equal(r.status, status, r.bodyText.slice(0, 300));
      return r.bodyText;
    };
    const first = await open();
    assert.match(first, /A day in your garden/);
    assert.match(first, /name="v_q\d+" min="2" max="12" step="any" value="5"/);
    assert.ok(!/£32|£60|20%|£264|<script/i.test(first), 'nothing of how it is worked out');
    const cost = await open(`?v_${hours.id}=8`);
    // (8 × 32 + 60) × 1.2
    assert.match(cost, /£379\.20/);
    assert.match(cost, /An estimate/);
    assert.ok(!/£32|£60\b|20%/.test(cost));
    assert.match(await open(`?v_${hours.id}=40`, 422), /From 2 to 12/);
    assert.match(await open(`?v_${hours.id}=2.5`), /£168/);
    assert.match(await open(`?v_${hours.id}=soon`, 422), /Put in a number/);
    // a number customers were not asked for cannot be set from outside
    assert.match(await open(`?v_${hours.id}=8&v_${rate.id}=1`), /£379\.20/);
    const send = (form: Record<string, string>) =>
      server.request(
        'POST',
        path,
        Buffer.from(new URLSearchParams(form).toString()),
        { 'content-type': 'application/x-www-form-urlencoded' },
        { skipAuth: true },
      );
    assert.equal((await send({ [`v_${hours.id}`]: '8', name: 'Mira', contact: 'call me' })).status, 422);
    assert.equal((await send({ [`v_${hours.id}`]: '8', name: 'Bot', contact: 'bot@x.example', website: 'http://x' })).status, 303);
    assert.equal(
      (await send({ [`v_${hours.id}`]: '8', name: 'Mira Holt', contact: 'mira@home.example', note: 'The hedge is tall.' })).status,
      303,
    );
    assert.match(await open('?sent=1'), /Thank you/);
    const [line] = (await s.get<{ sums: SumLine[] }>('/sums')).sums;
    assert.deepEqual([line!.waiting, line!.enquiries], [1, 1], 'a filled-in box nobody sees is no person');
    const now = (await s.get<Changed>(`/sums/${a.sumId!}`)).sum;
    const e = now.enquiries[0]!;
    assert.deepEqual([e.name, e.contact, e.answer, e.note], ['Mira Holt', 'mira@home.example', '£379.20', 'The hedge is tall.']);
    const q = await s.post<{ sum: SumShown; draft: { text: string; to?: { name: string; email?: string } } }>(
      `/sums/${a.sumId!}/enquiries/${e.id}`,
      { write: true },
      201,
    );
    assert.equal(q.draft.to!.email, 'mira@home.example');
    assert.match(q.draft.text, /- Hours in your garden: 8 hours\n\nBy that it comes to £379\.20\. This is an estimate\./);
    assert.ok(q.sum.enquiries[0]!.seen !== undefined && q.sum.enquiries[0]!.draftId !== undefined);
    // an enquiry is a piece of work, once
    const done = await s.get<{ by: { kind: string; count: number }[] }>(`/work-done?month=${new Date().toISOString().slice(0, 7)}`);
    assert.deepEqual(
      done.by.filter((x) => x.kind === 'enquiry'),
      [{ kind: 'enquiry', count: 1 }],
    );
    // another link, and the old one opens nothing; closed, none does
    const again = await page({ on: true, renew: true });
    assert.notEqual(again.sum.page!.url, url);
    await open('', 404);
    await page({ on: false });
    assert.equal((await server.request('GET', again.sum.page!.url!.slice('https://xo.example/api'.length))).status, 404);
    // what is left for the business is no price to show
    const inside = await s.ask('What is left when I sell 90 mugs at £13 that cost me £5.50 each and the stall costs £85?', true);
    await s.act(inside.sumId!, { kind: 'keep', name: 'Mug stall' });
    const no = await server.request('POST', `${s.base}/sums/${inside.sumId!}/page`, { on: true });
    assert.equal(no.status, 412);
    assert.match(no.bodyText, /your profit/);
    // nothing of it stands in the log
    const log = await server.request('GET', `${s.base}/audit/events?limit=200`);
    assert.equal(log.status, 200, log.bodyText);
    // ids and hashes hold any digits: what is said about each thing is looked at
    const told = JSON.stringify(log.json<{ events: { event: string; detail?: unknown }[] }>().events.map((e) => [e.event, e.detail]));
    assert.match(told, /sum\./);
    assert.ok(!/Mira|379|hedge|mira@/.test(told), 'no name, figure or address');
  }));

test('a model writes a sum down where the words are too much for a program, and never says what it comes to', () => {
  const answers: string[] = [];
  const asked: string[] = [];
  const provider = {
    id: 'ollama',
    complete: async (r: unknown) => {
      asked.push(JSON.stringify(r));
      return { text: answers.shift() ?? '{}', usage: { inputTokens: 1, outputTokens: 1 }, finishReason: 'stop' as const };
    },
  } as unknown as ModelProvider;
  return withShop(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      const words = 'The hotel gives us 1 free room for every 10 paid. We need 33 rooms at £80. What do we pay?';
      answers.push(
        JSON.stringify({
          lines: 'Rooms = 33\nPrice = £80\nPaid of eleven = 10\nFree = 1\nPay = Rooms × Paid of eleven ÷ (Paid of eleven + Free) × Price',
        }),
      );
      const a = await s.ask(words);
      assert.equal(a.kind, 'sum');
      // 33 × 10 / 11 × 80
      assert.match(a.sum!.says, /£2,400/);
      assert.equal(a.sum!.byModel, true);
      // a figure nobody said is not taken: then the numbers are laid out for a person
      answers.push(JSON.stringify({ lines: 'Rooms = 33\nPrice = £85\nPay = Rooms × Price' }));
      const b = await s.ask(words, true);
      assert.equal(b.sum?.byModel, undefined);
      // what a program is sure to have read is never sent to a model
      const before = asked.length;
      assert.match((await s.ask('How much is 14 rooms at £88 less 8%?', true)).sum!.says, /£1,133\.44/);
      assert.equal(asked.length, before);
      // where it is not sure, the model reads it too: both come to the same, and nobody is asked
      const odd = 'The choir hires the hall for £160 and a piano for £75. What does the evening come to?';
      answers.push(JSON.stringify({ lines: 'Hall = £160\nPiano = £75\nCost = Hall + Piano' }));
      const same = await s.ask(odd, true);
      assert.equal(asked.length, before + 1);
      assert.match(same.sum!.says, /£235/);
      assert.equal(same.sum!.unsure, undefined);
      assert.equal(same.sum!.byModel, undefined);
      // they differ: a person says which it is
      answers.push(JSON.stringify({ lines: 'Hall = £160\nPiano = £75\nCost = Hall − Piano' }));
      const other = await s.ask(odd, true);
      assert.equal(other.sum!.unsure, true);
      assert.equal(other.sum!.byModel, true);
      assert.match(other.said!, /Is that how you meant it\?/);
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});

test('an assistant has its sums worked out here, and uses the team’s calculators instead of its own guess', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(
      await call('work_out', { sum: 'Hours = 8\nRate = £35\nMaterials = £120\nPrice = (Hours × Rate + Materials) × 1.2' }),
      /£480\. Worked out from: Hours 8/,
    );
    assert.match(await call('work_out', { sum: 'Good morning to you.' }), /could not read a sum/);
    assert.match(await call('our_calculators'), /keeps no calculator/);
    const made = (await x.ok('POST', `${x.base}/sums`, { text: 'Price a job: 6 hours at £35, £80 of materials, and 20% on top' }))
      .sum as SumShown;
    await x.ok('POST', `${x.base}/sums/${made.sumId}/do`, { change: { kind: 'keep', name: 'Price a job' } });
    assert.match(await call('our_calculators'), /- Price a job: .*£35/);
    assert.match(await call('our_calculators', { name: 'Price a job', numbers: '8 hours, £120 materials' }), /£480/);
    assert.match(await call('our_calculators', { name: 'Price a job', numbers: '3 ladders' }), /did not understand/);
    assert.match(await call('our_calculators', { name: 'Payroll' }), /no calculator/);
  }));

function unzip(b: Buffer): string {
  let out = '';
  for (let i = b.indexOf('PK\x03\x04', 0, 'latin1'); i >= 0;) {
    const [method, size, name, extra] = [b.readUInt16LE(i + 8), b.readUInt32LE(i + 18), b.readUInt16LE(i + 26), b.readUInt16LE(i + 28)];
    const from = i + 30 + name + extra;
    const bytes = b.subarray(from, from + size);
    out += (method === 8 ? inflateRawSync(bytes) : bytes).toString('utf8');
    i = b.indexOf('PK\x03\x04', from + size, 'latin1');
  }
  return out;
}
