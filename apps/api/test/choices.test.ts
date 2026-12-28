/**
 * ADR 0156 to 0159 — choosing between options: brought in any way, summed for the numbers of whoever chooses, ordered by what counts for them and never by a
 * model; what would change the answer; what is not said; the decision kept with its reasons; and colleagues who say what counts for them before they see the
 * others. In a sandbox, so nothing leaves; no model is connected but where it says so.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import type { ModelProvider } from '@xo/ai-core';
import { shutdownPdfium } from '@xo/compiler';
import { mixed } from '../src/choices/page.js';
import type { KeptChoice } from '../src/choices/store.js';
import type { ChoiceLine, ChoiceShown } from '../src/choices/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { pdfOf } from './paper-files.js';
import { TestServer, withTempDir } from './test-helpers.js';

after(async () => {
  await shutdownPdfium();
});

interface Answer {
  kind: string;
  choiceId?: string;
  said?: string;
  quiet?: true;
  option?: string;
  open?: string;
  choice?: ChoiceShown;
  draft?: { text: string; subject?: string; to?: { name: string; email?: string } };
}
type Changed = { choice: ChoiceShown; said: string; option?: string; quiet?: true };
async function hall(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (name: string, bytes: string | Buffer) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(bytes as string));
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  await put(
    'Team.csv',
    'Name,Email,Role\nAsha Ward,asha@cafe.example,Kitchen\nBen Rao,ben@cafe.example,Counter\nCleo Dahl,cleo@cafe.example,Counter\nDev Shah,,Kitchen\n',
  );
  let conversationId = '';
  const talk = async () => {
    conversationId = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>()
      .conversationId;
  };
  await talk();
  const ask = async (text: string, fresh = false, documents?: readonly string[]): Promise<Answer> => {
    if (fresh) await talk();
    const r = await server.request('POST', `${base}/ask`, {
      text,
      context: { place: 'home' },
      timezone: 'Europe/London',
      conversationId,
      ...(documents !== undefined ? { documents } : {}),
    });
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
  const look = async (id: string) => (await get<{ choice: ChoiceShown }>(`/choices/${id}`)).choice;
  return { base, put, ask, post, get, look, talk };
}
const withHall = (f: (s: Awaited<ReturnType<typeof hall>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-choices-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
      ...o,
    } as never);
    try {
      await f(await hall(server), server);
    } finally {
      await server.stop();
    }
  });
const named = (c: ChoiceShown, name: string) => {
  const o = c.options.find((x) => x.name.toLowerCase().includes(name.toLowerCase()));
  assert.ok(o !== undefined, `${name} in ${c.options.map((x) => x.name).join(', ')}`);
  return o;
};
const firstOf = (c: ChoiceShown) => c.options.find((o) => o.id === c.first)?.name;
const aspect = (c: ChoiceShown, name: RegExp) => {
  const a = c.aspects.find((x) => name.test(x.name));
  assert.ok(a !== undefined, `${String(name)} in ${c.aspects.map((x) => x.name).join(', ')}`);
  return a;
};
/** What Claude would answer: a table that is right today and still there next week. */
const TABLE = [
  'Here is a comparison of the three venues:',
  '',
  '| Venue | Hire | Seats | Walk from station | Parking |',
  '|---|---|---|---|---|',
  '| Harbour Hall | £1,200 | 120 | 5 min | Yes |',
  '| The Old Mill | £950 | 90 | 18 min | Yes |',
  '| School gym | £400 | 150 | 12 min | No |',
  '',
  '**My recommendation:** Harbour Hall.',
].join('\n');
const ONE = pdfOf([
  [
    [40, 62, 'BrightClean Services Ltd'],
    [40, 82, '14 Mill Road, Leith'],
    [40, 97, 'hello@brightclean.example'],
    [40, 127, 'Quotation Q-2214'],
    [40, 152, 'Evening clean, five evenings a week, per month'],
    [440, 152, '£640.00'],
    [40, 172, 'Deep clean at the start (once)'],
    [440, 172, '£180.00'],
    [40, 202, 'All prices exclude VAT at 20%.'],
    [40, 222, 'Minimum contract: 12 months'],
    [40, 242, 'Cleaning materials: included'],
  ],
]);
const TWO = pdfOf([
  [
    [40, 62, 'Tideway Facilities'],
    [40, 82, 'Proposal, 17 December 2026'],
    [40, 122, 'Monthly fee (incl. VAT)'],
    [440, 122, '£812'],
    [40, 142, 'Set-up'],
    [440, 142, '£95 incl. VAT'],
    [40, 172, 'Materials: supplied by you'],
    [40, 192, 'Minimum term: 6 months'],
  ],
]);

test('a comparison an assistant wrote is taken over, and what is said about it changes what comes first', () =>
  withHall(async (s) => {
    const a = await s.ask(`${TABLE}\n\nWhich one should we take for 100 people?`);
    assert.equal(a.kind, 'choice');
    let c = a.choice!;
    assert.deepEqual(c.options.map((o) => [o.name, o.cost?.words]).sort(), [
      ['Harbour Hall', '£1,200'],
      ['School gym', '£400'],
      ['The Old Mill', '£950'],
    ]);
    // 90 seats are too few for 100 people: out, and it says why
    assert.match(named(c, 'Old Mill').out!, /at least 100/);
    assert.match((await s.ask('it has to seat at least 80')).said!, /Old Mill is in it again/);
    c = await s.look(a.choiceId!);
    assert.equal(named(c, 'Old Mill').out, undefined);
    assert.equal(firstOf((await s.ask('parking is a must')).choice!), 'Harbour Hall');
    const undone = await s.ask('undo that');
    assert.equal(named(undone.choice!, 'gym').out, undefined);
    // only the price: the gym; said again in one message with something else
    assert.equal(firstOf((await s.ask('only the price matters')).choice!), 'School gym');
    const both = await s.ask('parking matters a lot, and the price matters little');
    assert.deepEqual([aspect(both.choice!, /parking/i).counts, aspect(both.choice!, /cost/i).counts], [3, 1]);
    // both have parking, and the price tells them apart
    assert.equal(firstOf(both.choice!), 'The Old Mill');
    // asked, and nothing changes
    const why = await s.ask('why not the school gym?');
    assert.deepEqual([why.quiet, why.kind], [true, 'choice']);
    assert.match(why.said!, /gym/i);
    assert.equal((await s.look(a.choiceId!)).options.length, 3);
    // something else in the same conversation is answered as always
    assert.notEqual((await s.ask('what needs my attention today?')).kind, 'choice');
  }));

test('quotes dropped on the chat: summed for a year with tax, each figure with its place, and nothing filled in that is not said', () =>
  withHall(async (s, server) => {
    const ids = [await s.put('quote-1.pdf', ONE), await s.put('quote-2.pdf', TWO)];
    const a = await s.ask('Which of these quotes should we take?', true, ids);
    assert.equal(a.kind, 'choice');
    const c = a.choice!;
    assert.deepEqual([c.how, c.for, c.rate], ['papers', 'for 12 months', 20]);
    const one = named(c, 'BrightClean');
    const two = named(c, 'Tideway');
    // (640 × 12 + 180) × 1.2 and 812 × 12 + 95
    assert.deepEqual([one.cost!.words, two.cost!.words], ['£9,432', '£9,839']);
    assert.equal(one.parts.length, 2);
    assert.ok(one.parts.every((p) => p.at !== undefined && p.at.page === 1));
    assert.equal(one.mail, 'hello@brightclean.example');
    assert.deepEqual([one.cells[aspect(c, /material/i).id]!.v, two.cells[aspect(c, /material/i).id]!.v], [true, false]);
    const page = await fetch(`${server.baseUrl}${s.base}/choices/${c.choiceId}/page/${one.from!.sourceId}/1`, {
      headers: { authorization: `Bearer ${server.apiKey}` },
    });
    assert.deepEqual([page.status, page.headers.get('content-type')?.startsWith('image/')], [200, true]);
    // for two years, and without the tax a business gets back
    const long = await s.post<Changed>(`/choices/${c.choiceId}/say`, { text: 'for 24 months, without tax' });
    assert.equal(named(long.choice, 'BrightClean').cost!.words, '£15,540');
    // the first clean is not wanted: it is taken out of the sum
    const off = one.parts.find((p) => /deep/i.test(p.label))!;
    const less = await s.post<Changed>(`/choices/${c.choiceId}/do`, {
      change: { kind: 'part', option: one.id, part: off.id, off: true },
    });
    assert.equal(named(less.choice, 'BrightClean').cost!.words, '£15,360');
    // the letter asks what is open, says nothing nobody knows, and waits to be sent by a person
    const letter = await s.post<{ draft: { text: string; to?: { name: string; email?: string } } }>(
      `/choices/${c.choiceId}/write`,
      { option: one.id },
      201,
    );
    assert.match(letter.draft.text, /thank you for your offer/);
    assert.equal(letter.draft.to?.email, 'hello@brightclean.example');
    assert.ok(!/Tideway/i.test(letter.draft.text), 'nobody hears who else made an offer');
    const f = await fetch(`${server.baseUrl}${s.base}/choices/${c.choiceId}/file`, {
      headers: { authorization: `Bearer ${server.apiKey}` },
    });
    const sheet = unzip(Buffer.from(await f.arrayBuffer()));
    assert.ok(sheet.includes('Tideway Facilities') && sheet.includes('Side by side') && sheet.includes('not counted'));
  }));

test('a list here is chosen from by its name; options that are only named wait for what is said of them', () =>
  withHall(async (s) => {
    await s.put('Venues.csv', 'Name,Hire (£),Seats,Parking\nHarbour Hall,1200,120,yes\nThe Old Mill,950,90,yes\nSchool gym,400,150,no\n');
    const a = await s.ask('Which of our venues should we take for the party? The price matters most', true);
    assert.deepEqual([a.kind, a.choice!.how, firstOf(a.choice!)], ['choice', 'list', 'School gym']);
    const b = await s.ask('Help me decide between Alder House and Birch Lodge for the away day', true);
    assert.deepEqual([b.choice!.options.map((o) => o.name), b.choice!.asks[0]!.kind], [['Alder House', 'Birch Lodge'], 'values']);
    assert.equal(b.choice!.first, undefined);
    const n = await s.ask('Alder House £900, 20 minutes away, parking. Birch Lodge £700, 45 minutes away, no parking');
    assert.equal(n.choiceId, b.choiceId);
    assert.deepEqual([named(n.choice!, 'Alder').cost?.words, named(n.choice!, 'Birch').cost?.words], ['£900', '£700']);
    assert.equal(n.choice!.name, b.choice!.name);
    // a question about figures of the list is none
    assert.notEqual((await s.ask('how many venues do we have?', true)).kind, 'choice');
  }));

test('a share of what goes through is asked for and summed, and a question about one thing changes nothing', () =>
  withHall(async (s) => {
    const a = await s.ask(
      'Which one is cheaper for us?\nPayly: 1.4% + 20p per payment, no monthly fee, paid out next day\nCashwise: 1.1% + 10p per payment, £15 a month, paid out after 3 days',
    );
    assert.equal(a.kind, 'choice');
    assert.ok(
      a.choice!.options.every((o) => o.cost?.words === undefined),
      'nothing is summed while it is not said of how much',
    );
    assert.deepEqual(
      a.choice!.asks.filter((x) => x.kind === 'need').map((x) => [x.need, x.thing, x.every]),
      [
        ['sum', undefined, 'month'],
        ['unit', 'payment', 'month'],
      ],
    );
    const b = (await s.ask('we take about £5,000 a month in 250 payments')).choice!;
    assert.equal(firstOf(b), 'Cashwise');
    // a year of it: 5,000 at 1.4% and 250 at 20p a month; 5,000 at 1.1%, 250 at 10p and 15 a month
    assert.deepEqual([named(b, 'Payly').cost?.words, named(b, 'Cashwise').cost?.words], ['£1,440', '£1,140']);
    assert.match(b.for, /^for 250 payments and £5,000 a month, over 12 months$/);
    const c = await s.ask('which is the cheapest?');
    assert.deepEqual([c.quiet, c.said], [true, 'Cashwise: £1,140. Then Payly, £1,440.']);
    assert.deepEqual(await s.look(b.choiceId), b);
  }));

test('what would change the answer is worked out: tried, it does', () =>
  withHall(async (s) => {
    const c = (await s.ask(`${TABLE}\nWhich one should we take?`)).choice!;
    assert.ok(c.turns.length > 0);
    const said = (await s.ask('what would change the answer?')).said!;
    assert.match(said, /would be first/);
    for (const t of c.turns.filter((x) => x.change !== undefined)) {
      const next = (await s.post<Changed>(`/choices/${c.choiceId}/do`, { change: t.change })).choice;
      assert.ok(next.first !== c.first || next.level.length > 0, t.words);
      await s.post(`/choices/${c.choiceId}/do`, { change: { kind: 'undo' } });
    }
    assert.equal((await s.look(c.choiceId)).first, c.first);
    // one question at a time: the answer moves what counts, and holds
    const d = c.duel!;
    const next = (await s.post<Changed>(`/choices/${c.choiceId}/do`, { change: { kind: 'rather', win: d.other, lose: d.first } })).choice;
    if (next.other !== true)
      assert.ok(next.options.findIndex((o) => o.id === d.other) < next.options.findIndex((o) => o.id === d.first), next.says);
    // what the screen sends is held against what there is
    await s.post(`/choices/${c.choiceId}/do`, { change: { kind: 'counts', aspect: 'a99', level: 2 } }, 412);
    await s.post(`/choices/${c.choiceId}/do`, { change: { kind: 'counts', aspect: 'cost', level: 9 } }, 400);
    await s.post(`/choices/${c.choiceId}/do`, { change: { kind: 'counts', aspect: 'cost', level: 2, extra: 1 } }, 400);
  }));

test('decided with a reason: answered from any conversation, brought up again on its day, and one finished piece of work', () =>
  withHall(async (s) => {
    const c = (await s.ask(`${TABLE}\nWhich one should we take?`)).choice!;
    const a = await s.ask('we take Harbour Hall because guests can walk there from the station');
    assert.equal(a.choice!.decided!.name, 'Harbour Hall');
    assert.match(a.choice!.decided!.why!, /walk there from the station/);
    const why = await s.ask('Why did we choose Harbour Hall?', true);
    assert.deepEqual([why.kind, why.choiceId], ['choice', c.choiceId]);
    assert.match(why.said!, /Harbour Hall was chosen on .* because guests can walk there from the station\./);
    assert.match(why.said!, /The others were .*School gym/);
    // nothing changes under a decision; opened again, it does
    await s.post(`/choices/${c.choiceId}/do`, { change: { kind: 'counts', aspect: 'cost', level: 3 } }, 412);
    await s.post(`/choices/${c.choiceId}/look`, { on: '2020-01-01' }, 412);
    const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    assert.equal((await s.post<Changed>(`/choices/${c.choiceId}/look`, { on: day })).choice.look, day);
    assert.equal(
      (await s.post<Changed>(`/choices/${c.choiceId}/went`, { how: 'well', note: 'Everybody found it' })).choice.went!.how,
      'well',
    );
    const work = await s.get<{ by: { kind: string; count: number }[] }>('/work-done');
    assert.deepEqual(
      work.by.filter((x) => x.kind === 'decision').map((x) => x.count),
      [1],
    );
    const again = (await s.post<Changed>(`/choices/${c.choiceId}/again`, {}, 201)).choice;
    assert.deepEqual([again.options.length, again.decided, again.how], [3, undefined, 'again']);
    assert.equal((await s.post<Changed>(`/choices/${c.choiceId}/open`)).choice.decided, undefined);
    const lines = (await s.get<{ choices: ChoiceLine[] }>('/choices')).choices;
    assert.ok(lines.length <= 2);
  }));

test('people are laid side by side and put in no order', () =>
  withHall(async (s) => {
    const a = await s.ask(
      'Which candidate should we hire?\n\n| Candidate | Years of experience | Salary | Notice |\n|---|---|---|---|\n| Ida Brandt | 6 | £31,000 | 4 weeks |\n| Jon Reyes | 2 | £26,000 | 1 week |',
    );
    assert.equal(a.kind, 'choice');
    assert.deepEqual([a.choice!.people, a.choice!.first, a.choice!.turns.length, a.choice!.duel], [true, undefined, 0, undefined]);
    assert.ok(a.choice!.options.every((o) => o.has === 0));
  }));

test('colleagues say what counts for them on a page of their own, which never shows what anybody else said', () =>
  withHall(async (s, server) => {
    const c = (await s.ask(`${TABLE}\nWhich one should we take?`)).choice!;
    const l = await s.get<{ letter: { message: { subject: string; body: string } }; here: { name: string; mail: boolean }[] }>(
      `/choices/${c.choiceId}/letter`,
    );
    assert.deepEqual(
      l.here
        .filter((x) => x.mail)
        .map((x) => x.name)
        .sort(),
      ['Asha Ward', 'Ben Rao', 'Cleo Dahl'],
    );
    const r = (await s.post<Changed>(`/choices/${c.choiceId}/people`, { names: ['Asha Ward', 'Ben Rao'] })).choice;
    assert.deepEqual([r.waits, r.links!.length], [['Asha Ward', 'Ben Rao'], 2]);
    const pathOf = (name: string) => new URL(r.links!.find((x) => x.name === name)!.url).pathname.replace('/api', '');
    const page = async (path: string, form?: Record<string, string>) => {
      const x = await fetch(`${server.baseUrl}${path}`, {
        redirect: 'manual',
        ...(form !== undefined
          ? { method: 'POST', body: new URLSearchParams(form), headers: { 'content-type': 'application/x-www-form-urlencoded' } }
          : {}),
      });
      return { status: x.status, text: await x.text() };
    };
    const mine = await page(pathOf('Asha Ward'));
    assert.equal(mine.status, 200);
    assert.ok(!/Ben Rao|<script/.test(mine.text));
    assert.match(mine.text, /Which one would you take\?/);
    const gym = named(c, 'gym').id;
    const parking = aspect(c, /parking/i).id;
    assert.equal((await page(pathOf('Asha Ward'), { pick: 'o99' })).status, 422);
    assert.equal(
      (await page(pathOf('Asha Ward'), { w_cost: '3', [`w_${parking}`]: '0', pick: gym, why: 'It is <b>cheap</b>' })).status,
      303,
    );
    assert.match((await page(`${pathOf('Asha Ward')}?said=1`)).text, /By what you say counts/);
    assert.ok(!(await page(pathOf('Ben Rao'))).text.includes('cheap'));
    const seen = await s.look(c.choiceId);
    assert.deepEqual(
      [seen.views.map((v) => [v.who, v.pick, v.why]), seen.waits],
      [[['Asha Ward', gym, 'It is <b>cheap</b>']], ['Ben Rao']],
    );
    // a link with one letter changed opens nothing; decided, the page says what and takes no more
    const path = pathOf('Ben Rao');
    assert.equal((await page(`${path.slice(0, -1)}${path.endsWith('A') ? 'B' : 'A'}`)).status, 404);
    // letters go only after a yes, through the one engine
    const sent = (await s.post<Changed>(`/choices/${c.choiceId}/send`, { names: ['Ben Rao'] }, 201)).choice;
    assert.deepEqual([sent.sent!.people, sent.sent!.over], [1, false]);
    const box = await s.get<{ captured: { to?: string[] }[] }>('/sandbox');
    assert.equal(box.captured.filter((x) => x.to !== undefined).length, 0);
    await s.post(`/choices/${c.choiceId}/decide`, { option: gym, why: 'It fits' });
    assert.match((await page(path)).text, /It is decided/);
  }));

test('what stands first is taken more often: each of them sees the options in an order of their own, the same one every time', () =>
  withHall(async (s) => {
    const c = (await s.ask(`${TABLE}\nWhich one should we take?`)).choice!;
    const kept = { choiceId: c.choiceId, options: c.options.map((o) => ({ id: o.id, name: o.name })) } as unknown as KeptChoice;
    const order = (who: string) => mixed(kept, who).map((o) => o.id);
    const all = Array.from({ length: 60 }, (_, i) => order(`Person ${i}`));
    assert.deepEqual(order('Person 7'), all[7]);
    for (const o of c.options) {
      const first = all.filter((x) => x[0] === o.id).length;
      assert.ok(first >= 8 && first <= 34, `${o.name} stands first for ${first} of 60`);
    }
    assert.ok(all.every((x) => new Set(x).size === c.options.length));
  }));

test('with a model: long sentences are written as a table and read by the program; it never decides, and no figure is taken that nobody said', () => {
  const answers: string[] = [];
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async () => ({
      text: answers.shift() ?? '{}',
      modelUsed: 'llama',
      usage: { inputTokens: 1, outputTokens: 1 },
      finishReason: 'stop' as const,
    }),
  } as unknown as ModelProvider;
  return withHall(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      answers.push(
        JSON.stringify({
          table:
            'Option | Price | Delivery | Guarantee\nMarlow | £2,400 | 3 weeks | 5 years\nDunes | £1,950 | 9 weeks | \nGhost | £10 | 1 week | 1 year',
        }),
      );
      const a = await s.ask(
        'We cannot decide who should make the counter. The people at Marlow were lovely and would do it for £2,400, it takes them 3 weeks and they stand behind it for 5 years, while Dunes, whom my brother knows, came back at £1,950 and never said when.',
        true,
      );
      assert.equal(a.kind, 'choice');
      assert.deepEqual(a.choice!.options.map((o) => o.name).sort(), ['Dunes', 'Marlow'], 'an option nobody named is none');
      assert.equal(named(a.choice!, 'Dunes').cells[aspect(a.choice!, /time needed/i).id], undefined, 'nine weeks were never said');
      answers.push(JSON.stringify({ say: 'we take Marlow' }));
      const b = await s.ask('they must be the better ones, my heart says');
      assert.equal(b.choice?.decided, undefined);
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});

test('an assistant hands options over, a person decides in XO, and any assistant is told what was decided and why', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('why_we_chose'), /No decision is kept/);
    assert.match(await call('weigh_options', { name: 'Van', options: 'Let us think about it.' }), /found no options/);
    const table =
      '| Option | Price | Range | Seats |\n|---|---|---|---|\n| Lease | £320 a month | 180 miles | 3 |\n| Second-hand | £9,800 | | 3 |';
    assert.match(await call('weigh_options', { name: 'Delivery van', options: table }), /Handed over: 2 options/);
    const [line] = (await x.ok('GET', `${x.base}/choices`)).choices as ChoiceLine[];
    assert.deepEqual([line!.name, line!.handed], ['Delivery van', 'Claude']);
    const c = (await x.ok('GET', `${x.base}/choices/${line!.choiceId}`)).choice as ChoiceShown;
    await x.ok('POST', `${x.base}/choices/${line!.choiceId}/decide`, { option: named(c, 'lease').id, why: 'no big sum at once' });
    assert.match(await call('why_we_chose', { about: 'the van' }), /Lease was chosen on .*, because no big sum at once\./);
    assert.match(await call('why_we_chose', { about: 'wedding' }), /Nothing about “wedding” was decided/);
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
