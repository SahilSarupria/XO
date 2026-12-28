/**
 * ADR 0136 to 0138 — a page asked for in the chat and written from the records; what is open in it filled, changed, sent for one and for
 * everybody like that one; the way a business writes learned from two changes; and scheduled tasks of another assistant brought over.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import type { DraftShown } from '../src/drafts/service.js';
import { lookAgain } from '../src/watches/service.js';
import { cronTime, type TaskBecomes } from '../src/watches/tasks.js';
import type { WaysShown } from '../src/ways/service.js';

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const NAMES = ['Isla Reid', 'Tom Baird', 'Priya Nair', 'Ewan Muir'];
// the last one came in today, so that this week has a row on a Monday as well
const jobs = [
  'Job no,Received,Work,Customer,Email,Price (£),Status',
  ...Array.from({ length: 80 }, (_, i) => {
    const n = NAMES[i % 4]!;
    return `R-${2000 + i},${day(79 - i)},${['Full service', 'Repair', 'Cleaning'][i % 3]},${n},${n.split(' ')[0]!.toLowerCase()}@mail.example,${[90, 40, 25][i % 3]! + (i % 2) * 10},${i === 41 ? 'Cancelled' : i >= 74 ? 'Ready' : 'Done'}`;
  }),
].join('\n');
const guide =
  '# Guide\n\n## Opening\n\nUnlock the door at 8:45. Count the till: it must hold £100.\n\n## Closing\n\nWe close at 5 pm. Lock the till and set the alarm.\n';

async function shop(server: TestServer) {
  const ws = (await server.request('POST', '/workspaces', { name: 'Harbour Works' })).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  for (const [n, t] of [
    ['jobs.csv', jobs],
    ['Guide.md', guide],
  ] as const)
    assert.equal((await server.request('POST', `${base}/sources?filename=${n}`, Buffer.from(t))).status, 201);
  const ask = async (text: string) => {
    const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, timezone: 'Europe/London' });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: { kind: string; draft: DraftShown; tell?: { ask: string; schedule: unknown; words: string } } }>().answer;
  };
  const write = async (text: string) => {
    const a = await ask(text);
    assert.equal(a.kind, 'draft', `${text}: ${JSON.stringify(a).slice(0, 200)}`);
    return a.draft;
  };
  const post = async <T>(path: string, body: unknown, status = 200) => {
    const r = await server.request('POST', `${base}${path}`, body);
    assert.equal(r.status, status, r.bodyText);
    return r.json<T>();
  };
  return { ws, base, ask, write, post };
}
const withShop = (
  f: (s: Awaited<ReturnType<typeof shop>>, server: TestServer, dir: string) => Promise<void>,
  more: Record<string, unknown> = {},
) =>
  withTempDir('xo-drafts-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws`, ...more });
    try {
      await f(await shop(server), server, dir);
    } finally {
      await server.stop();
    }
  });

test('a quote: the price is chosen from what was paid, the total is added up, a tap shows where, and it is taken as a Word file', () =>
  withShop(async (s, server) => {
    const d = await s.write('prepare a quote for a full service for Isla Reid');
    assert.equal(d.title, 'Quote for Isla Reid');
    assert.equal(d.to?.email, 'isla@mail.example');
    assert.equal(d.byModel, undefined);
    const blank = d.blanks.find((b) => b.label === 'Price of full service')!;
    assert.ok(blank.say.length >= 2 && blank.say.every((x) => x.why !== undefined));
    const f = (await s.post<{ draft: DraftShown }>(`/drafts/${d.draftId}/fill`, { label: blank.label, say: blank.say[0]!.say })).draft;
    assert.match(f.text, new RegExp(`\\| Total \\| ${blank.say[0]!.say} \\|`));
    const price = f.facts.find((x) => x.as === blank.say[0]!.say)!;
    const at = (await server.request('GET', `${s.base}/drafts/${d.draftId}/facts/${price.id}`)).json<{
      fact: { kind: string; source: string; headers: string[]; cells: string[]; at: number };
    }>().fact;
    assert.deepEqual([at.kind, at.source, at.headers[at.at]], ['row', 'jobs.csv', 'Price (£)']);
    assert.ok(blank.say[0]!.say.includes(at.cells[at.at]!));
    const word = await server.request('GET', `${s.base}/drafts/${d.draftId}/word`);
    assert.match(String(word.headers['content-type']), /wordprocessingml/);
    // somebody else's page is nobody's
    assert.equal((await server.request('GET', `${s.base}/drafts/dr_${'0'.repeat(20)}`)).status, 404);
    // only the kinds and counts are in the audit log
    await s.post(`/drafts/${d.draftId}/done`, { how: 'word' });
    // a page somebody took is a finished piece of work, once however often it is taken
    await s.post(`/drafts/${d.draftId}/done`, { how: 'copied' });
    const done = (await server.request('GET', `${s.base}/work-done`)).json<{ by: { kind: string; count: number }[] }>();
    assert.deepEqual(
      done.by.find((b) => b.kind === 'page'),
      { kind: 'page', count: 1 },
    );
    const log = (await server.request('GET', `${s.base}/audit/events`)).bodyText;
    assert.match(log, /draft\.done/);
    assert.doesNotMatch(log, /Isla/);
  }));

test('a letter to one becomes a letter to everybody like that one, and nothing about one person goes to another', () =>
  withShop(async (s, server) => {
    const d = await s.write('write to Tom Baird that his repair is ready');
    assert.match(d.text, /^Hello Tom,\n\nYour repair is ready: /);
    const open = await server.request(
      'POST',
      `${s.base}/drafts/${(await s.write('write a reply to Tom Baird about his repair')).draftId}/ways`,
      { every: false },
    );
    assert.equal(open.status, 412, 'what is open is filled before it goes anywhere');
    const one = await s.post<{ ways: WaysShown }>(`/drafts/${d.draftId}/ways`, { every: false });
    assert.equal(one.ways.rows?.count, 1);
    assert.equal(one.ways.message?.body, d.text);
    const all = await s.post<{ ways: WaysShown; same: string[] }>(`/drafts/${d.draftId}/ways`, { every: true });
    assert.match(all.ways.message!.body, /^Hello \{Customer\|there\},\n\nYour repair is ready: \{Work\}, \{Job no\}, \{Received:date\}\./);
    assert.ok(
      all.ways.want!.where.some((c) => c.column === 'Status' && c.value === 'Ready'),
      JSON.stringify(all.ways.want),
    );
    // days that come from each row are written as this business writes them
    await s.post('/team-memory', { lines: [{ text: 'Write dates like 3 Jan 2026' }] }, 201);
    const ours = await s.post<{ ways: WaysShown }>(`/drafts/${d.draftId}/ways`, { every: true });
    assert.match(ours.ways.message!.body, /\{Received:date_short\}/);
    // "the 20 jobs since …" is true of Tom alone
    const t = await s.write('write a thank you note to Tom Baird');
    const for1 = t.blanks.find((b) => b.label === 'what you are thankful for')!.say[0]!.say;
    assert.match(for1, /^the 20 jobs since /);
    await s.post(`/drafts/${t.draftId}/fill`, { label: 'what you are thankful for', say: for1 });
    await s.post(`/drafts/${t.draftId}/fill`, { label: 'Anything to add', say: 'It means a lot to all of us.' });
    const no = await server.request('POST', `${s.base}/drafts/${t.draftId}/ways`, { every: true });
    assert.equal(no.status, 412);
    assert.match(no.bodyText, /Tom Baird alone/);
  }));

test('the same change in two pages is asked about once; with a yes it holds for every page and can be taken out again', () =>
  withShop(async (s, server) => {
    const change = async (name: string, how: string) => {
      const d = await s.write(`write to ${name} that the order is ready`);
      const text = d.text.replace('Hello ', 'Hi ').replace('Kind regards,', 'Speak soon,');
      await s.post(`/drafts/${d.draftId}/text`, { text });
      return (await s.post<{ ask: { key: string; say: string }[] }>(`/drafts/${d.draftId}/done`, { how })).ask;
    };
    assert.deepEqual(await change('Tom Baird', 'copied'), []);
    const [q] = await change('Priya Nair', 'copied');
    assert.match(q!.say, /Hi \{name\}|Speak soon/);
    for (;;) {
      const w = (await server.request('GET', `${s.base}/writing`)).json<{ ask: { key: string }[] }>().ask[0];
      if (w === undefined) break;
      await s.post('/writing', { key: w.key, yes: true });
    }
    const next = await s.write('write to Ewan Muir that the order is ready');
    assert.match(next.text, /^Hi Ewan,/);
    assert.match(next.text, /Speak soon,\nHarbour Works$/);
    assert.equal(next.rules.length, 2);
    // the rule is a line of the team's memory: taken out there, it holds no more
    const rules = (await server.request('GET', `${s.base}/writing`)).json<{ rules: { factId: string; say: string }[] }>().rules;
    await s.post(`/team-memory/lines/${rules.find((r) => /Hi/.test(r.say))!.factId}/drop`, {});
    assert.match((await s.write('write to Isla Reid that the order is ready')).text, /^Hello Isla,/);
  }));

test('a summary says what it left out, every figure can be looked at, and it can come every Monday', () =>
  withShop(async (s, server, dir) => {
    const d = await s.write(`write a summary of the past 60 days`);
    assert.deepEqual(d.leftOut, { rows: 1, says: 'Cancelled' }, d.text);
    assert.deepEqual(
      d.spans.filter((x) => x.is === 'unknown'),
      [],
    );
    const f = d.facts.find((x) => x.kind === 'figure')!;
    const at = (await server.request('GET', `${s.base}/drafts/${d.draftId}/facts/${f.id}`)).json<{
      fact: { kind: string; picture: { title: string } };
    }>().fact;
    assert.equal(at.kind, 'figure');
    const a = await s.ask('every Monday at 8am send me a summary of last week');
    assert.equal(a.kind, 'draft');
    assert.match(a.tell!.words, /every Monday at 08:00/);
    await s.post('/watches', { on: { kind: 'page', ask: a.tell!.ask, schedule: a.tell!.schedule } }, 201);
    const w = await new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)).get(s.ws);
    assert.ok(w.ok);
    const c = { workspace: w.value, dataConfig: { dataRootDir: dir } as never, env: {} };
    // the next Monday: the week before it has rows, whatever day this runs
    const monday = new Date(Date.now() + ((8 - new Date().getUTCDay()) % 7 || 7) * 86_400_000);
    const [news] = await lookAgain(c, new Date(`${monday.toISOString().slice(0, 10)}T12:00:00Z`));
    assert.match(news!.told.draftId!, /^dr_/);
    const kept = (await server.request('GET', `${s.base}/drafts/${news!.told.draftId!}`)).json<{ draft: DraftShown }>().draft;
    assert.match(kept.text, /## Jobs/);
  }));

test('scheduled tasks of another assistant: each is tried here first, and what XO has no means for is said', () =>
  withShop(async (s) => {
    const r = await s.post<{ tasks: TaskBecomes[] }>('/scheduled-tasks', {
      timezone: 'Europe/London',
      tasks: [
        {
          name: 'weekly',
          cron: '0 9 * * 1',
          prompt: 'You are a helpful analyst. Summarise last week’s jobs for the owner. Use a table and be concise.',
        },
        { name: 'price', cron: '30 8 * * 1-5', prompt: 'Tell me the total price by work this month.' },
        { name: 'ready', cron: '0 17 * * *', prompt: 'Email every customer whose job is ready that they can collect it.' },
        { name: 'news', cron: '0 7 * * *', prompt: 'Search the web for the latest industry news and give me five bullet points.' },
        { name: 'opening', when: 'every morning', prompt: 'Give me the checklist for opening.' },
      ],
    });
    assert.deepEqual(
      r.tasks.map((t) => t.is),
      ['page', 'figure', 'work', 'nothing', 'page'],
      JSON.stringify(r.tasks, null, 1),
    );
    assert.match(r.tasks[1]!.when!, /every weekday at 08:30/);
    assert.match(r.tasks[3]!.without!, /web/);
    await s.post('/watches', { on: r.tasks[0]!.on, name: 'weekly' }, 201);
    await s.post('/watches', { on: r.tasks[1]!.on, name: 'price' }, 201);
    assert.deepEqual(cronTime('0 9 31 * *', 'UTC'), {
      schedule: { every: 'month', day: 28, at: '09:00', timezone: 'UTC' },
      why: 'day 31 is not in every month: day 28 here',
    });
    assert.equal(cronTime('*/5 * * * *', 'UTC').schedule?.every, 'hour');
    assert.equal(cronTime('0 9 * * sun', 'UTC').schedule?.weekday, 0);
    assert.equal(cronTime('nonsense', 'UTC').schedule, undefined);
  }));

test('a model writes the words and never the values: what it makes up is marked, and without one the page is written all the same', async () => {
  let sent = '';
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async (req: { messages: readonly { content: string }[] }) => {
      sent = JSON.stringify(req);
      const list = req.messages.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
      const id = /(F\d+)\. Work:/.exec(list)?.[1] ?? 'F99';
      return {
        text: JSON.stringify({
          title: 'Ready',
          subject: 'Your {' + id + '}',
          text: `Hello Tom,\n\nGood news: your {${id}} is ready. It comes to £4,312, and Gustav Holm will bring it. We can meet on [the day].\n\n{F98}\n\nKind regards,\nHarbour Works`,
        }),
        modelUsed: 'llama',
        usage: { inputTokens: 1, outputTokens: 1 },
        finishReason: 'stop' as const,
      };
    },
  } as unknown as ModelProvider;
  await withShop(
    async (s, server) => {
      const r = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.ok(r.status === 200, r.bodyText);
      const d = await s.write('write to Tom Baird that his repair is ready');
      assert.equal(d.byModel, true, `${d.text}\n${sent.slice(0, 300)}`);
      assert.match(d.text, /your (?:Full service|Repair|Cleaning) is ready/);
      assert.deepEqual(
        d.spans.filter((x) => x.is === 'unknown').map((x) => d.text.slice(x.from, x.to)),
        ['£4,312', 'Gustav Holm'],
      );
      assert.match(d.text, /\[to be filled in\]/);
      // filling one gap makes none of the rest true, and what the person writes is theirs
      await s.post(`/drafts/${d.draftId}/text`, { text: d.text.replace('[the day]', '4 March 2027 with Petra Lind') });
      const e = (await server.request('GET', `${s.base}/drafts/${d.draftId}`)).json<{ draft: DraftShown }>().draft;
      const marked = (k: string) => e.spans.filter((x) => x.is === k).map((x) => e.text.slice(x.from, x.to));
      assert.deepEqual(marked('unknown'), ['£4,312', 'Gustav Holm']);
      assert.deepEqual(marked('yours'), ['4 March 2027', 'Petra Lind']);
      // a price is never left to it
      assert.equal((await s.write('prepare a quote for a full service for Isla Reid')).byModel, undefined);
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});
