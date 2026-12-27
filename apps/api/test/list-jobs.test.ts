/**
 * ADR 0139, 0140 — a file dropped into the chat: what looks wrong is shown, what is asked for is done as steps that can be switched off,
 * doubts are asked about, the result is taken or kept, and the next file of that shape comes out the same.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { listsDue } from '../src/list-jobs/daily.js';
import type { JobShown } from '../src/list-jobs/service.js';

const GROWERS = [
  ['Tag', 'Grower', 'Phone', 'Potted', 'Price', 'Bench'],
  ['P-1', 'ISLA REID', '07700 900123', '03/02/2026', '£4.50', 'North'],
  ['P-2', 'Omar  Haddad ', '+44 7700 900456', '14 Feb 2026', '6', 'north'],
  ['P-3', 'Mei Tan', '07700 900789', '19/03/2026', '£1,250.00', 'South'],
  ['P-3', 'Mei Tan', '07700900789', '2026-03-19', '£1,250.00', 'South'],
  ['P-4', 'Ruth Okoye', '07700 900111', '19/03/2026', '£12.00', 'Suoth'],
  ['', '', '', '', '', ''],
  ['P-5', 'Ivo Marsh', '07700 900321', '25/04/2026', '£7.00', 'South'],
  ['P-6', 'Lena Orr', '07700 900322', '26/04/2026', '£8.00', 'South'],
];
const csvOf = (rows: readonly (readonly string[])[]) => rows.map((r) => r.map((c) => (/[",]/.test(c) ? `"${c}"` : c)).join(',')).join('\n');

type Answer = { kind: string; job: JobShown; reason?: string; picture?: { title: string } };
async function desk(server: TestServer) {
  const ws = (await server.request('POST', '/workspaces', { name: 'Harbour Plants' })).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  const put = async (name: string, rows: readonly (readonly string[])[]) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(csvOf(rows)));
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  const ask = async (text: string, documents: readonly string[] = [], conversationId?: string) => {
    const r = await server.request('POST', `${base}/ask`, {
      ...(text !== '' ? { text } : {}),
      context: { place: 'home' },
      ...(documents.length > 0 ? { documents } : {}),
      ...(conversationId !== undefined ? { conversationId } : {}),
    });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Answer }>().answer;
  };
  const work = async (text: string, documents: readonly string[], conversationId?: string) => {
    const a = await ask(text, documents, conversationId);
    assert.equal(a.kind, 'job', `${text}: ${JSON.stringify(a).slice(0, 300)}`);
    return a.job;
  };
  const post = async <T>(path: string, body: unknown = {}, status = 200) => {
    const r = await server.request('POST', `${base}${path}`, body);
    assert.equal(r.status, status, r.bodyText);
    return r.json<T>();
  };
  const get = async <T>(path: string, status = 200) => {
    const r = await server.request('GET', `${base}${path}`);
    assert.equal(r.status, status, r.bodyText);
    return r.json<T>();
  };
  return { ws, base, put, ask, work, post, get };
}
const withDesk = (
  f: (s: Awaited<ReturnType<typeof desk>>, server: TestServer, dir: string) => Promise<void>,
  more: Record<string, unknown> = {},
) =>
  withTempDir('xo-lists-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws`, ...more });
    try {
      await f(await desk(server), server, dir);
    } finally {
      await server.stop();
    }
  });
const column = (j: JobShown, name: string) => j.table.rows.map((r) => r.cells[j.table.head.indexOf(name)]!.now);
const step = (j: JobShown, start: string) => j.steps.find((s) => s.key.startsWith(start));

test('a file dropped without a word: what looks wrong is shown from above, and one tap puts it right', () =>
  withDesk(async (s) => {
    const id = await s.put('plants.csv', GROWERS);
    const j = await s.work('', [id]);
    assert.equal(j.is, 'look');
    assert.ok(step(j, 'days:Potted') !== undefined && step(j, 'phones:Phone') !== undefined);
    assert.equal(j.count.came, 8);
    assert.equal(j.count.are + j.count.gone, 8);
    // the file from above: each line a row, each cell the step that changed it
    assert.equal(j.above!.columns.length, 6);
    assert.equal(
      j.above!.lines.reduce((n, l) => n + l.rows, 0),
      8,
    );
    assert.ok(j.above!.lines.some((l) => l.out > 0));
    assert.deepEqual(
      j.questions.map((q) => q.id),
      ['alike:Bench:Suoth'],
    );
    const right = (await s.post<{ job: JobShown }>(`/list-jobs/${j.jobId}/right`)).job;
    assert.equal(right.is, 'work');
    assert.deepEqual(column(right, 'Grower').slice(0, 2), ['Isla Reid', 'Omar Haddad']);
    assert.deepEqual(column(right, 'Potted').slice(0, 2), ['03/02/2026', '14/02/2026']);
    // a tap on a switch, and that kind of change goes back
    const off = (await s.post<{ job: JobShown }>(`/list-jobs/${j.jobId}/switch`, { key: 'days:Potted', on: false })).job;
    assert.equal(column(off, 'Potted')[1], '14 Feb 2026');
    assert.equal(step(off, 'days:Potted')!.on, false);
    assert.ok(step(off, 'days:Potted')!.cells > 0, 'what it would do is still said');
    await s.post(`/list-jobs/${j.jobId}/switch`, { key: 'nothing', on: false }, 400);
    // an answer is one of those that were offered
    await s.post(`/list-jobs/${j.jobId}/answer`, { answers: { 'alike:Bench:Suoth': 'maybe' } }, 400);
    const yes = (await s.post<{ job: JobShown }>(`/list-jobs/${j.jobId}/answer`, { answers: { 'alike:Bench:Suoth': 'yes' } })).job;
    assert.deepEqual(yes.questions, []);
    assert.ok(!column(yes, 'Bench').includes('Suoth'));
  }));

test('words become steps, what follows goes on from there, and the result is a file with every change in it', () =>
  withDesk(async (s, server) => {
    const id = await s.put('plants.csv', GROWERS);
    const conversation = (await server.request('POST', `${s.base}/intelligence/conversations`, {})).json<{ conversationId: string }>()
      .conversationId;
    const j = await s.work('clean this up and sort by price, highest first', [id], conversation);
    assert.equal(column(j, 'Price')[0], '£1,250.00');
    assert.deepEqual(j.unread, []);
    const next = await s.work('now only the ones in South', [], conversation);
    assert.equal(next.after, j.jobId);
    assert.ok(column(next, 'Bench').every((b) => b === 'South'));
    // "undo" is the one before
    assert.equal((await s.work('undo that', [], conversation)).jobId, j.jobId);
    const x = await server.request('GET', `${s.base}/list-jobs/${next.jobId}/file?as=xlsx`);
    assert.equal(x.status, 200);
    assert.match(String(x.headers['content-disposition']), /\.xlsx/);
    const c = await server.request('GET', `${s.base}/list-jobs/${j.jobId}/file?as=csv`);
    assert.match(c.bodyText, /Isla Reid/);
    const rows = (await s.get<{ table: JobShown['table'] }>(`/list-jobs/${j.jobId}/rows?show=out`)).table;
    assert.equal(rows.total, 1, 'the row that came twice');
    await s.get(`/list-jobs/${j.jobId}/rows?show=sideways`, 400);
    // what is done by hand is counted as a finished piece of work
    const done = await s.get<{ done?: { by: { kind: string; count: number }[] }; by?: { kind: string; count: number }[] }>('/work-done');
    assert.ok(JSON.stringify(done).includes('"list"'));
  }));

test('two files: columns are brought over, and what changed between them is held apart', () =>
  withDesk(async (s) => {
    const a = await s.put('plants.csv', GROWERS);
    const b = await s.put('benches.csv', [
      ['Bench', 'House'],
      ['North', 'Glass 1'],
      ['South', 'Glass 2'],
    ]);
    const j = await s.work('add the house from the benches file', [a, b]);
    assert.ok(j.table.head.includes('House'));
    assert.equal(column(j, 'House')[0], 'Glass 1');
    const later = await s.put('plants may.csv', [
      GROWERS[0]!,
      ...GROWERS.slice(1, 4),
      ['P-9', 'Asa Lund', '07700 900999', '01/05/2026', '£3.00', 'North'],
    ]);
    const c = await s.work('what changed between these two?', [a, later]);
    assert.equal(c.is, 'compare');
    assert.equal(c.compared!.new, 1);
    assert.equal(c.compared!.gone, 3);
    const needs = await s.ask('compare this with the other file', [a]);
    assert.equal(needs.kind, 'cannot');
    assert.match(needs.reason!, /two files/);
  }));

test('kept here it takes the place of the file that came, and the next file of that shape is done the same, asking only what is new', () =>
  withDesk(async (s, _server, dir) => {
    const id = await s.put('plants.csv', GROWERS);
    const j = await s.work('clean this up', [id]);
    // nothing is kept while something is still to be answered
    await s.post(`/list-jobs/${j.jobId}/use`, {}, 412);
    await s.post(`/list-jobs/${j.jobId}/answer`, { answers: { 'alike:Bench:Suoth': 'yes' } });
    const used = await s.post<{ sourceId: string; name: string; job: JobShown }>(`/list-jobs/${j.jobId}/use`, {}, 201);
    assert.equal(used.name, 'plants.csv');
    assert.equal(used.job.used?.how, 'here');
    const kept = await s.post<{ recipe: { recipeId: string; here: boolean } }>(`/list-jobs/${j.jobId}/every`, {}, 201);
    assert.equal(kept.recipe.here, true);
    const next = await s.put('plants.csv', [
      GROWERS[0]!,
      ['P-7', 'ASA LUND', '07700900999', '2026-05-02', '3', 'NORTH'],
      ['P-8', 'Bo Lind', '07700900998', '2026-05-03', '4', 'Suoth'],
      ['P-9', 'Cy Park', '07700900997', '2026-05-04', '5', 'South'],
      ['P-10', 'Di Ross', '07700900996', '2026-05-05', '5', 'South'],
    ]);
    const store = new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`));
    const due = () => listsDue({ workspaceStore: store, dataConfig: { dataRootDir: dir } as never }, new Date(), true);
    assert.equal(await due(), 1);
    assert.equal(await due(), 0, 'each file once');
    const r = (await s.get<{ recipes: { runs: { jobId: string; asks: number; sourceId: string }[] }[] }>('/list-recipes')).recipes[0]!;
    assert.equal(r.runs.length, 2);
    assert.equal(r.runs[0]!.sourceId, next);
    assert.equal(r.runs[0]!.asks, 0, 'Suoth was answered the last time');
    const done = (await s.get<{ job: JobShown }>(`/list-jobs/${r.runs[0]!.jobId}`)).job;
    assert.deepEqual(column(done, 'Potted')[0], '02/05/2026');
    assert.deepEqual(column(done, 'Phone')[0], '07700 900999');
    assert.deepEqual(column(done, 'Bench').slice(0, 2), ['North', 'South']);
    assert.equal(done.used?.how, 'here');
    // one that no file before it had is asked, and it waits for the person
    await s.put('plants.csv', [
      GROWERS[0]!,
      ...['P-20', 'P-21', 'P-22', 'P-23', 'P-24'].map((t, i) => [t, `Bo Lind`, `0770090080${i}`, '2026-05-13', '4', 'South']),
      ['P-25', 'Bo Lind', '07700900809', '2026-05-13', '4', 'Sotuh'],
    ]);
    assert.equal(await due(), 1);
    const waiting = (await s.ask('what needs my attention?')) as unknown as { items: { kind: string; jobId?: string; count?: number }[] };
    const card = waiting.items.find((x) => x.kind === 'list')!;
    assert.equal(card.count, 1);
    const q = (await s.get<{ job: JobShown }>(`/list-jobs/${card.jobId}`)).job;
    assert.equal(q.used, undefined);
    const settled = (await s.post<{ job: JobShown }>(`/list-jobs/${card.jobId}/answer`, { answers: { [q.questions[0]!.id]: 'yes' } })).job;
    assert.deepEqual(settled.questions, []);
    assert.equal((await s.get<{ job: JobShown }>(`/list-jobs/${card.jobId}`)).job.used?.how, 'here', 'answered, it takes its place');
    assert.equal(await due(), 0);
    // dropped into the chat without a word, it is known too
    const again = await s.work('', [
      await s.put('plants june.csv', [
        GROWERS[0]!,
        ['P-11', 'EVA HOLT', '07700900995', '2026-06-05', '5', 'South'],
        ['P-12', 'Al Fox', '07700900994', '2026-06-06', '5', 'North'],
      ]),
    ]);
    assert.equal(again.is, 'work');
    assert.equal(column(again, 'Grower')[0], 'Eva Holt');
    await s.post(`/list-recipes/${kept.recipe.recipeId}/end`);
    assert.deepEqual((await s.get<{ recipes: unknown[] }>('/list-recipes')).recipes, []);
  }));

test('what the words leave open is read by a model as steps, held against the columns; no cell comes from it', async () => {
  const seen: string[] = [];
  let reply: unknown = { steps: [], cannot: '' };
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async (req: { messages: readonly { content: string }[] }) => {
      seen.push(JSON.stringify(req));
      return { text: JSON.stringify(reply), modelUsed: 'llama', usage: { inputTokens: 1, outputTokens: 1 }, finishReason: 'stop' as const };
    },
  } as unknown as ModelProvider;
  await withDesk(
    async (s, server) => {
      const id = await s.put('plants.csv', GROWERS);
      // no model: the file is looked at, and what was not understood is said
      const without = await s.work('please prioritise the glasshouse folk for me', [id]);
      assert.equal(without.is, 'look');
      assert.equal(without.unread.length, 1);
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      const empty = { columns: [], by: [], test: '', value: '', to: '', how: '', list: '' };
      reply = {
        steps: [
          { ...empty, do: 'keep_rows', columns: ['Bench'], test: 'is', value: 'South' },
          { ...empty, do: 'sort_down', columns: ['Price'] },
          { ...empty, do: 'keep_rows', columns: ['Colour'], test: 'is', value: 'red' },
        ],
        cannot: '',
      };
      const j = await s.work('please prioritise the glasshouse folk for me', [id]);
      assert.ok(seen.length > 0);
      assert.equal(j.byModel, true);
      assert.ok(j.unread.some((u) => /colour/i.test(u)));
      assert.ok(!seen.join(' ').includes('Isla'), 'no row is sent');
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});
