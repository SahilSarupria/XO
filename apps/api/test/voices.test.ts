/**
 * ADR 0180, 0181 — what people said in their own words: read out of a file, a document or a pasted text, kept, sorted the way a person wants it, asked about in any
 * conversation, gone on with next month, answered; what an assistant asks and hands over. In a sandbox; no model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import type { PileLine, PileShown, SaidShown } from '../src/voices/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

interface Answer {
  kind: string;
  pileId?: string;
  said?: string;
  quiet?: true;
  none?: true;
  groups?: string[];
  words?: SaidShown[];
  pile?: PileShown;
  lines?: PileLine[];
  question?: string;
  choices?: string[];
  draft?: { draftId: string; text: string; to?: { name: string; email?: string }; blanks?: { label: string }[] };
}
const OCT: readonly (readonly [string, number, string, string])[] = [
  ['2026-10-02', 5, 'Best cinnamon buns in town and such friendly staff!', 'Anna Berg'],
  ['2026-10-03', 2, 'Waited 25 minutes for two coffees.', 'Tom Reed'],
  ['2026-10-05', 5, 'The buns are a dream.', 'Priya N'],
  ['2026-10-09', 1, 'My daughter had an allergic reaction, the nuts were not marked on the menu.', 'Sue P'],
  ['2026-10-12', 2, 'The queue was out of the door again.', 'Klaus M'],
  ['2026-10-15', 3, 'The wifi never works.', 'Ivo L'],
  ['2026-10-19', 2, 'Queue again, only one till open.', 'Ada W'],
  ['2026-10-23', 4, 'Lovely place, but slow service on a Saturday.', 'Ben C'],
  ['2026-10-26', 5, 'Kind people and great buns.', 'Dev K'],
];
const NOV: typeof OCT = [
  ['2026-11-03', 5, 'So quick now, two tills open!', 'Tom Reed'],
  ['2026-11-06', 5, 'Buns, buns, buns. Perfect.', 'Eva S'],
  ['2026-11-09', 3, 'Where can one park?', 'Finn O'],
  ['2026-11-12', 2, 'Parking is a nightmare.', 'Gita R'],
  ['2026-11-15', 4, 'Good soup and nice staff.', 'Hugo T'],
  ['2026-11-20', 5, 'Friendly as always.', 'Iris V'],
  ['2026-11-25', 4, 'The wifi works again, thank you.', 'Jon B'],
];
const file = (l: typeof OCT, head = 'Date,Stars,Comment,Name,Email'): string => `${head}\n${l.map(([d, s, t, n]) => `${d},${s},"${t}",${n},${n.split(' ')[0]!.toLowerCase()}@x.example`).join('\n')}\n`; // prettier-ignore

async function team(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>();
  const base = `/workspaces/${made.workspace.workspaceId}`;
  let conversationId = '';
  const talk = async () => {
    conversationId = (await server.request('POST', `${base}/intelligence/conversations`, {})).json<{ conversationId: string }>().conversationId; // prettier-ignore
  };
  await talk();
  const ask = async (text: string, fresh = false, documents?: readonly string[]): Promise<Answer> => {
    if (fresh) await talk();
    const r = await server.request('POST', `${base}/ask`, {
      text,
      context: { place: 'home', ...(text === '' && documents?.length === 1 ? { documentId: documents[0] } : {}) },
      timezone: 'UTC',
      conversationId,
      ...(documents !== undefined ? { documents } : {}),
    });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Answer }>().answer;
  };
  const post = async <T = { pile: PileShown }>(path: string, b: unknown = {}, status = 200): Promise<T> => {
    const r = await server.request('POST', `${base}${path}`, b);
    assert.equal(r.status, status, `${path}: ${r.bodyText}`);
    return r.json<T>();
  };
  const get = async <T>(path: string): Promise<T> => {
    const r = await server.request('GET', `${base}${path}`);
    assert.equal(r.status, 200, r.bodyText);
    return r.json<T>();
  };
  const up = async (name: string, body: string): Promise<string> => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(body) as never);
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  return { base, ask, post, get, up };
}
const withTeam = (f: (s: Awaited<ReturnType<typeof team>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-voices-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws`, env: {}, ...o } as never);
    try {
      await f(await team(server), server);
    } finally {
      await server.stop();
    }
  });
const named = (p: PileShown, name: string) => p.groups.find((g) => g.name === name)!;

test('a file dropped without a word: who speaks of what, the serious one first, and the words behind every number', () =>
  withTeam(async (s) => {
    const a = await s.ask('', true, [await s.up('Guest reviews.csv', file(OCT))]);
    assert.equal(a.kind, 'voices', JSON.stringify(a).slice(0, 300));
    const p = a.pile!;
    assert.deepEqual([p.name, p.people, p.kept, p.mark], ['Guest reviews', 9, false, 3.2]);
    assert.deepEqual([named(p, 'Waiting').people, named(p, 'Buns').good], [4, 3]);
    assert.deepEqual(p.serious.map((x) => [x.serious, x.who, x.seen === true]), [['hurt', 'Sue P', false]]); // prettier-ignore
    // a letter for each, and those who must not be overlooked in capitals
    assert.equal(named(p, 'Waiting').dots.length, 4);
    assert.match([...p.groups.map((g) => g.dots), p.alone.dots].join(''), /B/);
    const q = await s.get<{ said: SaidShown[]; all: number }>(`/voices/${p.pileId}/said?group=${encodeURIComponent(named(p, 'Waiting').id)}`); // prettier-ignore
    assert.equal(q.all, 4);
    for (const x of q.said) {
      const row = OCT.find((r) => r[2] === x.text);
      assert.ok(row !== undefined, 'word for word as it was written');
      assert.ok(x.from >= 0 && x.to <= x.text.length);
    }
    const good = await s.get<{ said: SaidShown[] }>(`/voices/${p.pileId}/said?month=2026-10&tone=good`);
    assert.equal(new Set(good.said.map((x) => x.voice)).size, p.counts.good, 'each person is counted once');
    // nothing is kept, so nothing is asked of it elsewhere
    assert.deepEqual((await s.get<{ piles: PileLine[] }>('/voices')).piles, []);
  }));

test('kept, it is asked about in any conversation; the next file goes on with it, and then and now are held against each other', () =>
  withTeam(async (s) => {
    const a = await s.ask('', true, [await s.up('Guest reviews.csv', file(OCT))]);
    assert.match((await s.ask('keep it')).said!, /^Kept\./);
    const wait = named(a.pile!, 'Waiting').id;
    assert.match((await s.ask('what do they complain about?', true)).said!, /^Most complain about: waiting \(4\)/);
    assert.match((await s.ask('how many mention the wifi?', true)).said!, /^1 of 9 speaks of wifi/);
    const did = await s.ask('we opened a second till because of the queue on 1 November');
    assert.equal(did.kind, 'voices', JSON.stringify(did).slice(0, 300));
    assert.match(did.said!, /^Noted at Waiting\./);
    const b = await s.ask('', true, [await s.up('Reviews November.csv', file([...OCT, ...NOV]))]);
    assert.deepEqual([b.pileId, b.pile!.people], [a.pileId, 16], 'the same people are not counted twice');
    assert.equal(b.kind, 'voices', JSON.stringify(b).slice(0, 300));
    assert.match(b.said!, /^7 new voices in Guest reviews/);
    assert.equal(named(b.pile!, 'Waiting').id, wait, 'the groups are the same');
    assert.ok(b.pile!.groups.some((g) => g.name === 'Parking'));
    const better = await s.ask('has the wait got better?', true);
    assert.equal(better.kind, 'voices', JSON.stringify(better).slice(0, 300));
    assert.match(better.said!, /0 of 7 since 1 November, 4 of 9 before/);
    const d = named(b.pile!, 'Waiting').did![0]!;
    assert.deepEqual([d.day, d.shift.before.people, d.shift.now.people], ['2026-11-01', 4, 0]);
    // the third time there is nothing new in it
    assert.match((await s.ask('', true, [await s.up('Again.csv', file(NOV))])).said!, /^Nothing new in it/);
    // the same file for somebody else's goal is not taken away from other readers
    assert.notEqual((await s.ask('what were our sales last month?')).kind, 'voices');
  }));

test('what a person puts right holds, also for those who come later', () =>
  withTeam(async (s, server) => {
    const p = (await s.post('/voices', { text: OCT.map((r) => r[2]).join('\n'), name: 'Guest reviews', timezone: 'UTC' }, 201)).pile;
    const at = `/voices/${p.pileId}`;
    const wait = named(p, 'Waiting').id;
    let x = (await s.post(`${at}/sort`, { do: 'name', group: wait, name: 'The queue' })).pile;
    assert.equal(named(x, 'The queue').people, 4);
    const nuts = (await s.get<{ said: SaidShown[] }>(`${at}/said?word=nuts`)).said[0]!;
    x = (await s.post(`${at}/sort`, { do: 'put', said: nuts.id, group: wait, tone: 'plain' })).pile;
    assert.equal(named(x, 'The queue').people, 5);
    x = (await s.post(`${at}/sort`, { do: 'add', name: 'Dogs' })).pile;
    x = (await s.post(`${at}/add`, { text: 'The queue again, 20 minutes.\nTwo dogs under the table.\nDogs everywhere!' })).pile;
    assert.deepEqual([named(x, 'The queue').people, named(x, 'Dogs').people], [6, 2]);
    x = (await s.post(`${at}/sort`, { do: 'join', group: wait, with: named(x, 'Dogs').id })).pile;
    assert.deepEqual([named(x, 'The queue').people, x.groups.some((g) => g.name === 'Dogs')], [8, false]);
    // said in the chat it is the same
    await s.post(`${at}/keep`, {});
    await s.ask('what do people say in Guest reviews?', true);
    assert.match((await s.ask('rename buns to Bakery')).said!, /is called Bakery now/);
    assert.match((await s.ask('everything about cinnamon belongs to the queue')).said!, /goes into The queue/);
    for (const [path, b] of [
      ['sort', { do: 'name', group: wait, name: 'Bakery' }],
      ['sort', { do: 'put', said: 'g9n9.0', group: wait }],
      ['sort', { do: 'nothing' }],
      ['mark', { voice: 'g9n9', as: 'seen' }],
      ['add', { text: '' }],
      ['add', {}],
    ] as const) {
      // prettier-ignore
      const r = await server.request('POST', `${s.base}${at}/${path}`, b);
      assert.ok(r.status >= 400 && r.status < 500, `${path} ${JSON.stringify(b)}: ${r.status}`);
    }
    assert.equal(
      (await s.get<{ pile: PileShown }>(at)).pile.groups.some((g) => g.name === 'Bakery'),
      true,
    );
  }));

test('answers are drafts for one person or for all, and nothing goes out', () =>
  withTeam(async (s) => {
    const a = await s.ask('', true, [await s.up('Guest reviews.csv', file(OCT))]);
    const at = `/voices/${a.pileId}`;
    await s.post(`${at}/sort`, { do: 'did', group: named(a.pile!, 'Waiting').id, day: '2026-11-01', note: 'we opened a second till' });
    const tom = (await s.get<{ said: SaidShown[] }>(`${at}/said?word=${encodeURIComponent('two coffees')}`)).said[0]!;
    const one = (await s.post<{ draft: NonNullable<Answer['draft']> }>(`${at}/letter`, { said: tom.id }, 201)).draft;
    assert.deepEqual([one.to?.name, one.to?.email], ['Tom Reed', 'tom@x.example']);
    assert.match(one.text, /“Waited 25 minutes for two coffees”/);
    assert.match(one.text, /we opened a second till/);
    assert.deepEqual(one.blanks?.map((b) => b.label), ['what you want to say']); // prettier-ignore
    const all = (await s.post<{ draft: NonNullable<Answer['draft']> }>(`${at}/letter`, {}, 201)).draft;
    assert.match(all.text, /^9 of you told us/);
    assert.match(all.text, /- Waiting \(4 of you\): we opened a second till/);
    const x = await s.ask('answer Sue');
    assert.deepEqual([x.kind, x.draft?.to?.name], ['draft', 'Sue P']);
    // read and answered are ticked off by a person
    let p = (await s.post(`${at}/mark`, { voice: a.pile!.serious[0]!.voice, as: 'seen' })).pile;
    assert.equal(p.serious[0]!.seen, true);
    await s.post(`${at}/keep`, {});
    assert.equal((await s.get<{ piles: PileLine[] }>('/voices')).piles[0]!.serious, 0);
    p = (await s.post(`${at}/mark`, { voice: a.pile!.serious[0]!.voice, as: 'seen', on: false })).pile;
    assert.equal((await s.get<{ piles: PileLine[] }>('/voices')).piles[0]!.serious, 1);
  }));

test('pasted, in a document or in a list that is here: it is the same reader', () =>
  withTeam(async (s, server) => {
    const pasted = await s.ask(`What do our guests say?\n${OCT.map((r) => `- ${r[2]}`).join('\n')}`, true);
    assert.deepEqual([pasted.kind, pasted.pile!.people, pasted.pile!.name], ['voices', 9, 'What guests say']);
    const text = await s.ask('what do they complain about?', true, [await s.up('comments.txt', OCT.map((r) => r[2]).join('\n'))]);
    assert.deepEqual([text.kind, text.pileId], ['voices', pasted.pileId], 'the same words are the pile that is there');
    // a list with a column somebody wrote into, and nothing kept: asked for, it is read
    await s.up('Members.csv', 'Name,Town,Joined\nAnna,Leeds,2024\nBen,York,2025\nCleo,Hull,2023\n');
    await s.up('Survey.csv', `Branch,What should we change?\n${['Longer opening hours please', 'The changing rooms are filthy', 'Nothing, all good', 'Cleaner changing rooms', 'Open on Sundays'].map((x, i) => `${i % 2 === 0 ? 'North' : 'South'},"${x}"`).join('\n')}\n`); // prettier-ignore
    const list = await s.ask('what do people say in the survey?', true);
    assert.deepEqual([list.kind, list.pile?.name, list.pile?.people], ['voices', 'Survey', 5], JSON.stringify(list).slice(0, 300));
    assert.match((await s.ask('what do they want in North?')).said!, /North/);
    // nothing of anybody's words in it
    const none = await server.request('POST', `${s.base}/voices`, { documentId: await s.up('Prices.csv', 'Item,Price\nTea,2\nCoffee,3\nBun,4\n') }); // prettier-ignore
    assert.equal(none.status, 412);
    assert.match(none.bodyText, /found nothing in that document/);
  }));

test('several piles: which one is meant is asked back, unless only one of them knows', () =>
  withTeam(async (s) => {
    for (const [name, l] of [
      ['Guest reviews', OCT.map((r) => r[2])],
      ['Staff survey', ['The rota comes too late.', 'Rota changes without notice.', 'My boss is great.', 'Great boss.', 'Pay is too low.']],
    ] as const) {
      // prettier-ignore
      const p = (await s.post('/voices', { text: l.join('\n'), name, timezone: 'UTC' }, 201)).pile;
      await s.post(`/voices/${p.pileId}/keep`, {});
    }
    const both = await s.ask('what do people complain about?', true);
    assert.equal(both.kind, 'clarify', JSON.stringify(both).slice(0, 200));
    assert.match(
      (
        await s.ask(
          both.choices!.find((x) => x.startsWith('Staff survey'))!,
          true,
        )
      ).said!,
      /rota/i,
    );
    const rota = await s.ask('how many complain about the rota?', true);
    assert.match(rota.said!, /^2 of 5 are not happy with/);
    const mine = await s.ask('what does the staff complain about?', true);
    assert.equal(mine.pile?.name, 'Staff survey');
    const all = await s.ask('what do people say?', true);
    assert.deepEqual([all.kind, all.lines?.length], ['piles', 2], JSON.stringify(all).slice(0, 200));
  }));

test('for the rest of XO it is a list like any other, and goes when the pile goes', () =>
  withTeam(async (s, server) => {
    const a = await s.ask('', true, [await s.up('Guest reviews.csv', file(OCT))]);
    await s.post(`/voices/${a.pileId}/keep`, {});
    const f = await server.request('GET', `${s.base}/voices/${a.pileId}/file`);
    assert.match(f.bodyText, /^\uFEFFDay,Who,Email,Mark,Words,About,Meant as\r?\n/);
    assert.match(f.bodyText, /2026-10-12,Klaus M,klaus@x\.example,2,The queue was out of the door again\.?,Waiting,Complaint/);
    const watch = (await s.ask('tell me when there are more than 5 complaints about waiting', true)) as unknown as { kind: string; want: { act: string; where: unknown[] } }; // prettier-ignore
    assert.deepEqual([watch.kind, watch.want.act, watch.want.where], ['ways', 'watch', [{ column: 'About', test: 'equals', value: 'Waiting' }, { column: 'Meant as', test: 'equals', value: 'Complaint' }]]); // prettier-ignore
    const files = async (): Promise<string[]> => (await s.get<{ sources: { originalFilename: string }[] }>('/sources')).sources.map((x) => x.originalFilename); // prettier-ignore
    await s.get('/pictures/overview').catch(() => undefined);
    assert.ok(
      (await files()).some((x) => x === 'Guest reviews by what it is about.csv'),
      (await files()).join(', '),
    );
    assert.equal((await server.request('DELETE', `${s.base}/voices/${a.pileId}`)).status, 200);
    assert.equal((await server.request('GET', `${s.base}/voices/${a.pileId}`)).status, 404);
    assert.ok(!(await files()).some((x) => / by what it is about\.csv$/.test(x)));
  }));

test('a name that is to be left out is gone from every pile and from the list made of it', () =>
  world(async (x) => {
    const p = (await x.ok('POST', `${x.base}/voices`, { text: 'Klaus: The queue was out of the door again\nAda: Klaus at the till is so kind\nBen: great buns\nCleo: buns are a dream', name: 'Guests' })).pile as PileShown; // prettier-ignore
    await x.ok('POST', `${x.base}/voices/${p.pileId}/keep`, {});
    const subject = { names: ['Klaus'], emails: [], phones: [] };
    const r = (await x.ok('POST', `${x.base}/data-requests`, { kind: 'erasure', subject, verification: 'by phone' })).request;
    const found = (await x.ok('POST', `${x.base}/data-requests/${r.requestId}/search`, {})).request as { findings: { area: string }[] };
    assert.ok(
      found.findings.some((f) => f.area === 'voices'),
      JSON.stringify(found.findings),
    );
    await x.ok('POST', `${x.base}/data-requests/${r.requestId}/erase`, { deleteSources: [] });
    const after = (await x.ok('GET', `${x.base}/voices/${p.pileId}`)).pile as PileShown;
    const words = JSON.stringify(await x.ok('GET', `${x.base}/voices/${p.pileId}/said`));
    assert.doesNotMatch(JSON.stringify(after) + words, /Klaus/);
    assert.equal(after.people, 4);
  }));

test('a model may say where the rest belongs, by number; it adds no word, and what the program sorted stands', () => {
  const answers = [
    JSON.stringify({ sorted: [{ line: 1, group: 'new: Opening times', tone: 'wish' }, { line: 2, group: 'new: Opening times', tone: 'wish' }, { line: 99, group: 'u:wait', tone: 'bad' }, { line: 3, group: 'u:wait', tone: 'invented' }] }),
    'no JSON at all',
  ]; // prettier-ignore
  const asked: string[] = [];
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async (r: unknown) => {
      asked.push(JSON.stringify(r));
      return {
        text: answers.shift() ?? '{}',
        modelUsed: 'llama',
        usage: { inputTokens: 1, outputTokens: 1 },
        finishReason: 'stop' as const,
      };
    },
  } as unknown as ModelProvider;
  return withTeam(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, { model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null } }); // prettier-ignore
      assert.equal(set.status, 200, set.bodyText);
      const odd = ['On Mondays one stands before a shut door.', 'Six is when the day begins for us bakers.'];
      const a = await s.ask(`What do our guests say?\n${[...odd, ...OCT.map((r) => r[2])].join('\n')}`, true);
      assert.equal(a.kind, 'voices');
      const g = a.pile!.groups.find((x) => x.name === 'Opening times');
      assert.deepEqual([g?.people, g?.byModel], [2, true], JSON.stringify(a.pile!.groups.map((x) => [x.name, x.people])));
      assert.equal(named(a.pile!, 'Waiting').people, 4, 'what the words say themselves is not asked for');
      assert.doesNotMatch(asked[0]!, /queue was out of the door/);
      const b = await s.ask(`What do our guests say?\n${[...odd, ...NOV.map((r) => r[2])].join('\n')}`, true);
      assert.equal(b.kind, 'voices', 'a model that answers anything else changes nothing');
    },
    { chatProviderFactory: (x: string) => (x === 'ollama' ? provider : undefined) },
  );
});

test('an assistant asks what people say and hands words over; keeping them stays with a person', () =>
  world(async (x) => {
    const p = (await x.ok('POST', `${x.base}/voices`, { text: OCT.map((r) => r[2]).join('\n') })).pile as PileShown;
    await x.ok('POST', `${x.base}/voices/${p.pileId}/keep`, {});
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('what_people_say'), /- What people say: /);
    const out = await call('what_people_say', { question: 'what do people complain about?' });
    assert.match(out, /Most complain about: waiting \(4\)[\s\S]*Their words:\n- “/);
    assert.match(await call('what_people_say', { question: 'anything serious?', pile: 'the gym' }), /Nothing kept here goes by that/);
    const handed = await call('keep_words', { text: 'Too loud.\nLoud music again.\nGreat soup.\nLovely soup.\nCold inside.', name: 'Evening guests' }); // prettier-ignore
    assert.match(handed, /Handed over/);
    const l = (await x.ok('GET', `${x.base}/voices`)).piles as PileLine[];
    assert.deepEqual(l.filter((y) => !y.kept).map((y) => [y.name, y.handed]), [['Evening guests', 'Claude']]); // prettier-ignore
    assert.doesNotMatch(await call('what_people_say'), /Evening guests/, 'handed over is not kept');
  }));
