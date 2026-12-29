/**
 * ADR 0168 to 0171 — the way something is done here, and whether it was: a list brought from anywhere, asked about where the words leave it open, gone through on a
 * page with no account, seen day by day, asked about in any conversation, and made better with a yes. In a sandbox; no model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import { dayNo, isoOf, type Step } from '@xo/routines';
import { LocalFsBlobStore } from '@xo/storage';
import { answer, beginRun, clockOf, newHand } from '../src/routines/service.js';
import { changeRoutine, getRoutine, type KeptRoutine } from '../src/routines/store.js';
import type { RoutineLine, RoutineShown, StepShown } from '../src/routines/view.js';
import type { Where } from '../src/ways/service.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

const LIST = [
  '# Closing Checklist',
  '',
  '**When:** Every evening',
  '',
  '## Kitchen',
  '- [ ] Clean the coffee machine',
  '- [ ] Check the fridge temperature (must be below 5 °C)',
  '',
  '## Front',
  '- [ ] Count the till and write down the amount',
  '- [ ] Take a photo of the counter',
  '- [ ] Any damage? yes/no',
  '- [ ] Set the alarm',
  '',
  'If the fridge is too warm call Petra.',
].join('\n');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
interface Answer {
  kind: string;
  routineId?: string;
  said?: string;
  quiet?: true;
  step?: string;
  run?: string;
  open?: string;
  lit?: string[];
  routine?: RoutineShown;
}
type Changed = { routine: RoutineShown; said: string; run?: string };
type Links = { link: { open: boolean; url?: string; runs: { for: string; run: string; url: string }[]; pages: string[] } };

async function team(server: TestServer, dir: string) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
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
      timezone: 'UTC',
      conversationId,
      ...(documents !== undefined ? { documents } : {}),
    });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: Answer }>().answer;
  };
  const post = async <T>(path: string, b: unknown = {}, status = 200): Promise<T> => {
    const r = await server.request('POST', `${base}${path}`, b);
    assert.equal(r.status, status, `${path}: ${r.bodyText}`);
    return r.json<T>();
  };
  const get = async <T>(path: string): Promise<T> => {
    const r = await server.request('GET', `${base}${path}`);
    assert.equal(r.status, 200, r.bodyText);
    return r.json<T>();
  };
  const look = async (id: string) => (await get<{ routine: RoutineShown }>(`/routines/${id}`)).routine;
  const act = async (id: string, change: unknown, status = 200) => await post<Changed>(`/routines/${id}/do`, { change }, status);
  const say = async (id: string, text: string) => await post<Changed>(`/routines/${id}/say`, { text });
  const linkOf = async (id: string) => (await get<Links>(`/routines/${id}/link`)).link;
  /** Somebody with a phone: opens the link, follows what the page says, and sends its forms. */
  const phone = (address: string) => {
    let url = `${server.baseUrl}${new URL(address).pathname.replace(/^\/api/, '')}`;
    const follow = async (r: Response): Promise<{ status: number; html: string }> => {
      if (r.status === 303) {
        url = new URL(r.headers.get('location')!, url).toString();
        return follow(await fetch(url, { redirect: 'manual' }));
      }
      return { status: r.status, html: await r.text() };
    };
    const h1 = (html: string) => /<h1>(.*?)<\/h1>/.exec(html)?.[1];
    let page = '';
    const seen = async (r: Response) => {
      const x = await follow(r);
      page = x.html;
      return { ...x, h1: h1(x.html) };
    };
    return {
      open: async (q = '') => {
        url = new URL(q, url).toString();
        return seen(await fetch(url, { redirect: 'manual' }));
      },
      send: async (fields: Record<string, string | File>) => {
        const f = new FormData();
        const form = /<form method="post"[^>]* action="([^"]*)">(.*?)<\/form>/s.exec(page)!;
        for (const [, k, v] of form[2]!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)) f.append(k!, v!);
        for (const [k, v] of Object.entries(fields)) f.set(k, v);
        return seen(await fetch(new URL(form[1]!.replace(/&amp;/g, '&'), url), { method: 'POST', body: f, redirect: 'manual' }));
      },
      go: async (words: string) => {
        const a = [...page.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].find((x) => x[2]!.replace(/<[^>]+>/g, '').includes(words));
        assert.ok(a, `no link “${words}”`);
        url = new URL(a[1]!.replace(/&amp;/g, '&'), url).toString();
        return seen(await fetch(url, { redirect: 'manual' }));
      },
      html: () => page,
    };
  };
  const ws = await new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)).get(made.workspaceId);
  assert.ok(ws.ok);
  const c = { workspace: (ws as { value: Where['workspace'] }).value, dataConfig: { dataRootDir: dir }, env: {} } as Where;
  /** As if it had been in use for some weeks: each day is gone through by somebody, as `f` says. */
  const weeks = async (
    id: string,
    days: number,
    f: (day: string, i: number, s: Step) => { value?: string; skipped?: string; odd?: true; note?: string } | undefined,
  ) => {
    const today = clockOf(await getRoutine(c, id)).day;
    const from = isoOf(dayNo(today) - days);
    let r: KeptRoutine = await changeRoutine(c, id, (x) => ({ ...x, kept: { ...x.kept!, day: from } }));
    for (let i = 0; i < days; i++) {
      const day = isoOf(dayNo(from) + i);
      const at = new Date(`${day}T21:40:00Z`);
      if (f(day, i, r.steps[0]!) === undefined) continue;
      const run = await beginRun(c, r, { hand: { id: newHand(), name: i % 2 === 0 ? 'Mia' : 'Ben' } }, at);
      for (const s of r.steps) await answer(c, r, run.id, s.id, { by: i % 2 === 0 ? 'Mia' : 'Ben', ...f(day, i, s) }, at);
      r = await getRoutine(c, id);
    }
    return { today, from };
  };
  return { base, ask, post, get, look, act, say, linkOf, phone, weeks, talk };
}
const withTeam = (f: (s: Awaited<ReturnType<typeof team>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-routines-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
      ...o,
    } as never);
    try {
      await f(await team(server, dir), server);
    } finally {
      await server.stop();
    }
  });
const step = (r: RoutineShown, w: string): StepShown => r.steps.find((x) => x.text.toLowerCase().includes(w))!;

test('a checklist is pasted: each step is answered with what tells most, and it is changed by saying so', () =>
  withTeam(async (s, server) => {
    const a = await s.ask(LIST);
    assert.equal(a.kind, 'routine');
    const r = a.routine!;
    assert.deepEqual([r.name, r.whenSays, r.kept, r.left], ['Closing', 'Every day', false, []]);
    assert.deepEqual(
      r.steps.map((x) => [x.kind, x.asks, x.text]),
      [
        ['tick', 'a tick', 'Clean the coffee machine'],
        ['number', 'a number, below 5 °C', 'Check the fridge temperature'],
        ['number', 'a number', 'Count the till and write down the amount'],
        ['photo', 'a photo', 'Take a photo of the counter'],
        ['yes_no', 'yes or no', 'Any damage?'],
        ['tick', 'a tick', 'Set the alarm'],
      ],
    );
    assert.equal(step(r, 'fridge').otherwise, 'If the fridge is too warm call Petra');
    // said on, in the same conversation
    const cold = await s.ask('the fridge must be below 4');
    assert.equal(step(cold.routine!, 'fridge').max, 4);
    assert.match(cold.said!, /below 4 °C/);
    const more = await s.ask('also water the plants, only on Fridays');
    assert.deepEqual([step(more.routine!, 'plants').kind, step(more.routine!, 'plants').only], ['tick', [5]]);
    const back = await s.ask('undo');
    assert.equal(step(back.routine!, 'plants'), undefined);
    assert.equal((await s.say(r.routineId, 'by 22:00')).routine.whenSays, 'Every day by 22:00');
    // the screen: every field is checked
    assert.equal(
      (await s.act(r.routineId, { kind: 'move', step: step(r, 'alarm').id, to: 'first' })).routine.steps[0]!.text,
      'Set the alarm',
    );
    await s.act(r.routineId, { kind: 'when', when: { kind: 'days', days: [0, 9] } }, 400);
    await s.act(r.routineId, { kind: 'step', step: 's2', min: 9, max: 2 }, 412);
    await s.act(r.routineId, { kind: 'drop', steps: ['s99'] }, 404);
    await s.act(r.routineId, { kind: 'step', step: 's1', as: 'choice' }, 400);
    // nothing can be gone through before a person uses it
    assert.equal((await s.linkOf(r.routineId)).open, false);
    await s.post(`/routines/${r.routineId}/answers`, { all: true }, 412);
    const entries = (await server.request('GET', `${s.base}/audit/events?limit=200`)).json<{ events: { event: string }[] }>().events;
    assert.ok(entries.some((e) => e.event === 'routine.made') && entries.some((e) => e.event === 'routine.changed'));
    assert.ok(!JSON.stringify(entries).includes('Petra'));
  }));

test('a list is asked for and nobody named a step: ideas wait to be tapped, and none of them is on it', () =>
  withTeam(async (s) => {
    const r = (await s.ask('Make a checklist for closing the shop')).routine!;
    assert.deepEqual([r.name, r.steps.length, r.whenever], ['Closing the shop', 0, true]);
    assert.ok(r.ideas.length >= 6);
    await s.post(`/routines/${r.routineId}/keep`, {}, 412);
    const two = await s.act(r.routineId, { kind: 'ideas', ids: r.ideas.slice(0, 2).map((x) => x.id) });
    assert.deepEqual([two.routine.steps.length, two.routine.ideas.length], [2, r.ideas.length - 2]);
    const own = await s.ask('add: feed the cat');
    assert.equal(own.routine!.steps.length, 3);
    // a sentence is enough, and what comes round is seen
    const box = (await s.ask('Every Monday someone has to check the first aid box', true)).routine!;
    assert.deepEqual([box.whenSays, box.steps.length, box.name], ['Mondays', 1, 'Check the first aid box']);
    const each = (await s.ask('New colleagues need the same things from us each time', true)).routine!;
    assert.equal(each.whenSays, 'For each new colleague');
  }));

test('it is gone through on a phone: one step at a time, a reading out of its limits is asked about on the spot, and "not today" is an answer', () =>
  withTeam(async (s, server) => {
    const id = (await s.ask(LIST)).routineId!;
    await s.post(`/routines/${id}/keep`);
    const l = await s.linkOf(id);
    assert.ok(l.open && l.url!.startsWith('https://xo.example/api/do/') && l.pages.length === 2);
    const p = s.phone(l.url!);
    const start = await p.open();
    assert.deepEqual([start.status, start.h1], [200, 'Closing']);
    assert.ok(!/<script/i.test(start.html) && /For today/.test(start.html) && /6 steps/.test(start.html));
    assert.match((await p.send({ name: '  ' })).html, /Please write your name/);
    assert.equal((await p.send({ name: 'Mia' })).h1, 'Clean the coffee machine');
    assert.ok(!p.html().includes('Mia'), 'the page names nobody');
    const fridge = await p.send({ v: '1' });
    assert.equal(fridge.h1, 'Check the fridge temperature');
    assert.match(fridge.html, /Should be below 5 °C/);
    assert.match((await p.send({ v: 'cold' })).html, /is no figure XO can read/);
    const odd = await p.send({ v: '8,1' });
    assert.equal(odd.h1, '8.1 °C');
    assert.match(odd.html, /8\.1 °C is not below 5 °C/);
    assert.match(odd.html, /If the fridge is too warm call Petra/);
    assert.equal((await p.send({ n: 'The door did not close. Petra is told.' })).h1, 'Count the till and write down the amount');
    assert.equal((await p.go('Not today')).h1, 'Why not today?');
    assert.equal((await p.send({ v: 'The till was shared with the market' })).h1, 'Take a photo of the counter');
    assert.match((await p.send({ v: 'x' })).html, /Take a photo or choose one/);
    assert.equal((await p.send({ file: new File([PNG], 'IMG_1.png', { type: 'image/png' }) })).h1, 'Any damage?');
    // a second one opens the link: the same list goes on
    const q = s.phone(l.url!);
    assert.match((await q.open()).html, /4 of 6 done/);
    assert.equal((await q.send({ name: 'Ben' })).h1, 'Any damage?');
    assert.equal((await q.send({ v: 'No' })).h1, 'Set the alarm');
    const end = await q.send({ v: '1' });
    assert.equal(end.h1, 'All done. Thank you!');
    assert.match((await q.send({ v: 'We are out of filters' })).html, /Passed on/);

    const r = await s.look(id);
    assert.deepEqual([r.now!.state, r.sum!.says], ['next', 'Done, something odd once']);
    const run = r.runs[0]!;
    assert.deepEqual(run.who, ['Mia', 'Ben']);
    assert.deepEqual(run.count, { done: 6, of: 6, odd: 1, skipped: 1 });
    assert.equal(run.answers[1]!.says, '8.1 °C, should be below 5 °C');
    assert.equal(run.answers[3]!.files!.length, 1);
    assert.equal(r.wall.cells.find((c) => c.run === run.id)!.stand, 'odd');
    // what was raised goes to somebody, and the answer stands on the page
    assert.deepEqual(
      r.matters.map((m) => [m.who, m.text]),
      [
        ['Ben', 'We are out of filters'],
        ['Mia', 'The door did not close. Petra is told.'],
      ],
    );
    const [line] = (await s.get<{ routines: RoutineLine[] }>('/routines')).routines;
    assert.deepEqual([line!.raised, line!.done, line!.of], [2, 6, 6]);
    const told = await s.post<Changed>(`/routines/${id}/raised/${r.matters[0]!.id}`, { text: 'New ones come on Friday' });
    assert.equal(told.routine.matters[0]!.answer!.text, 'New ones come on Friday');
    const again = await s.phone(l.url!).open();
    assert.match(again.html, /New ones come on Friday/);
    assert.ok(!/Mia|Ben/.test(again.html));
    assert.match(again.html, /comes round again tomorrow/);

    // asked in any conversation
    const asked = await s.ask('Did anyone check the fridge today?', true);
    assert.match(
      asked.said!,
      /^Yes\. Mia did “Check the fridge temperature” today at \d{1,2}:\d\d: 8\.1 °C, should be below 5 °C\. The door did not close/,
    );
    assert.match((await s.ask('Who closed today?', true)).said!, /^Mia and Ben, today at/);
    assert.match((await s.ask('What was left out this week when closing?', true)).said!, /till.*market/);
    assert.match((await s.ask('How do we close?', true)).said!, /6 steps, every day/);

    // one finished piece of work for the month, however often
    const made = await s.get<{ by: { kind: string; count: number }[] }>('/work-done');
    assert.equal(made.by.find((x) => x.kind === 'routine')?.count, 1);
    const f = await fetch(`${server.baseUrl}${s.base}/routines/${id}/file`, { headers: { authorization: `Bearer ${server.apiKey}` } });
    assert.match(f.headers.get('content-disposition')!, /Closing\.xlsx/);
    const entries = (await server.request('GET', `${s.base}/audit/events?limit=300`)).json<{
      events: { event: string; detail?: Record<string, unknown> }[];
    }>().events;
    assert.deepEqual(entries.find((e) => e.event === 'routine.finished')?.detail, { steps: 6, odd: 1, skipped: 1 });
    assert.ok(!/Mia|filters|door did not/.test(JSON.stringify(entries)));

    // the link is changed: the old one opens nothing any more
    const fresh = (await s.post<Links>(`/routines/${id}/link`)).link;
    assert.equal((await s.phone(l.url!).open()).status, 404);
    assert.equal((await s.phone(fresh.url!).open()).status, 200);
    await s.post(`/routines/${id}/end`);
    assert.equal((await s.phone(fresh.url!).open()).status, 404);
  }));

test('for each new one its own list and its own link; said here, a step counts as done', () =>
  withTeam(async (s) => {
    const r = (await s.ask('For every new colleague: contract signed, key handed over, account created, tour of the building')).routine!;
    assert.equal(r.whenSays, 'For each new colleague');
    await s.post(`/routines/${r.routineId}/keep`);
    const mia = await s.ask('start one for Mia');
    assert.deepEqual(
      mia.routine!.open.map((o) => [o.for, o.done, o.of]),
      [['Mia', 0, 4]],
    );
    await s.ask('start one for Tom');
    const l = await s.linkOf(r.routineId);
    assert.deepEqual(l.runs.map((x) => x.for).sort(), ['Mia', 'Tom']);
    // the link of one opens that one, and does not tell of the others
    const p = s.phone(l.runs.find((x) => x.for === 'Mia')!.url);
    const first = await p.open();
    assert.match(first.html, /For Mia/);
    assert.ok(!first.html.includes('Tom'));
    assert.equal((await p.send({ name: 'Asha' })).h1, 'Contract signed');
    assert.equal((await p.send({ v: '1' })).h1, 'Key handed over');
    assert.equal((await s.look(r.routineId)).open.find((o) => o.for === 'Mia')!.done, 1);
    // the link for all begins one for whoever is named
    const q = s.phone(l.url!);
    await q.open();
    assert.ok(!/Mia|Tom/.test(q.html()));
    assert.match((await q.send({ name: 'Asha' })).html, /for whom or what/);
    await q.send({ name: 'Asha', for: 'Kim' });
    assert.equal((await s.look(r.routineId)).open.length, 3);
    // said in another conversation, where one list is for each new one
    assert.equal((await s.ask('Start one for Lea', true)).routine?.open.length, 4);

    // done here: a figure in a sentence, and what needs more than a tick is said
    const c = (await s.ask(LIST, true)).routine!;
    await s.post(`/routines/${c.routineId}/keep`);
    const said = await s.ask('fridge 4.2, till 312.50');
    assert.match(said.said!, /Check the fridge temperature, 4\.2 °C; Count the till and write down the amount, 312\.5\. 4 of 6 left/);
    const rest = await s.ask('everything is done');
    assert.match(rest.said!, /2 steps still need more than a tick: Take a photo of the counter; Any damage\?/);
    assert.equal(rest.routine!.now!.done, 4);
    // and a reading said in another conversation finds the list that has it
    const other = await s.ask('The fridge temperature is 3.9', true);
    assert.equal(other.kind, 'routine');
    assert.match(other.said!, /3\.9 °C/);
  }));

test('the days are seen, and what they speak for is offered once', () =>
  withTeam(async (s) => {
    const r = (await s.ask(LIST)).routine!;
    await s.post(`/routines/${r.routineId}/keep`);
    const fridge = step(r, 'fridge').id;
    const till = step(r, 'till').id;
    const { today } = await s.weeks(r.routineId, 24, (_day, i, x) =>
      i === 20
        ? undefined
        : x.id === fridge
          ? i === 22
            ? { value: '8.1', odd: true, note: 'Door open' }
            : { value: String(3 + (i % 3) * 0.5) }
          : x.id === till && i % 6 !== 0
            ? { skipped: 'Counted by the office' }
            : x.kind === 'tick' || x.kind === 'photo'
              ? {}
              : { value: x.kind === 'yes_no' ? 'No' : '250' },
    );
    const now = await s.look(r.routineId);
    const cells = now.wall.cells.filter((c) => c.day < today && c.stand !== 'before');
    assert.deepEqual(
      [cells.length, cells.filter((c) => c.stand === 'missed').length, cells.filter((c) => c.stand === 'odd').length],
      [24, 1, 1],
    );
    assert.equal(now.sum!.says, 'Done 23 of 24 times, something odd once');
    assert.equal(step(now, 'fridge').readsSays, '3 to 8.1 °C, 1 of 23 outside');
    assert.equal(step(now, 'fridge').reads!.length, 23);
    const drop = now.better.find((b) => b.kind === 'drop')!;
    assert.match(drop.says, /left out \d+ of 23 times, mostly: “Counted by the office”/);
    // the answers in words, from the days
    const y = isoOf(dayNo(today) - 4);
    assert.match((await s.ask(`Was the closing done on ${y}?`, true)).said!, /^No\. Nobody went through it/);
    assert.match((await s.ask('Was anything odd in the last 3 days when closing?', true)).said!, /8\.1 °C.*Door open/);
    assert.match((await s.ask('Show me the fridge readings', true)).said!, /3 to 8\.1 °C, 1 of \d+ outside/);
    // no, and it is not brought up again; yes, and the step is gone, but its days stay
    const no = await s.act(r.routineId, { kind: 'improve', key: drop.key, yes: false });
    assert.ok(!no.routine.better.some((b) => b.key === drop.key));
    const gone = await s.say(r.routineId, 'take out the till');
    assert.equal(step(gone.routine, 'till'), undefined);
    assert.ok(gone.routine.runs.some((x) => x.answers.some((a) => a.step === till)));
    // taken away with everything that was said in it
    await s.get('/routines');
  }));

test('two lists that fit alike: which one is meant is asked, and one tap answers', () =>
  withTeam(async (w) => {
    const first = await w.ask('Opening checklist:\n- Turn on the oven\n- Check the fridge (below 5 °C)\n- Unlock the door', true);
    await w.post(`/routines/${first.routineId}/keep`);
    const second = await w.ask(LIST, true);
    await w.post(`/routines/${second.routineId}/keep`);
    const names = [first, second].map((x) => x.routine!.name);
    type Which = { kind: string; question: string; choices: string[] };
    const which = (await w.ask('The fridge is 4.2', true)) as unknown as Which;
    assert.equal(which.kind, 'clarify');
    assert.equal(which.question, 'Which list do you mean?');
    assert.deepEqual([...which.choices].sort(), names.map((n) => `${n}: the fridge is 4.2`).sort());
    const mine = which.choices.find((c) => c.startsWith(names[1]!))!;
    const told = await w.ask(mine);
    assert.equal(told.routineId, second.routineId);
    const asked = (await w.ask('Did anyone check the fridge today?', true)) as unknown as Which;
    assert.equal(asked.kind, 'clarify');
    const yes = await w.ask(asked.choices.find((c) => c.startsWith(names[1]!))!);
    assert.equal(yes.routineId, second.routineId);
    assert.match(yes.said!, /^Yes\. .*4\.2/);
    const no = await w.ask(
      asked.choices.find((c) => c.startsWith(names[0]!))!,
      true,
    );
    assert.equal(no.routineId, first.routineId);
    assert.doesNotMatch(no.said!, /^Yes/);
    // the same name twice could not be told apart
    const again = await w.ask(LIST, true);
    const kept = await w.post<{ routine: RoutineShown }>(`/routines/${again.routineId}/keep`);
    assert.equal(kept.routine.name, `${names[1]} 2`);
    assert.equal((await w.ask('Which checklists do we have?', true)).kind, 'going');
  }));
test('own instructions dropped as a file; a model names ideas, and nothing it says is on the list', () => {
  const answers = [
    JSON.stringify({
      steps: ['Close the filter tap', 'Filter pressure below 3 bar', 'Photo of the new filter', 7, 'Close the filter tap'],
    }),
  ];
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async () => ({
      text: answers.shift() ?? '{}',
      modelUsed: 'llama',
      usage: { inputTokens: 1, outputTokens: 1 },
      finishReason: 'stop' as const,
    }),
  } as unknown as ModelProvider;
  return withTeam(
    async (s, server) => {
      const put = await server.request('POST', `${s.base}/sources?filename=${encodeURIComponent('How we close.txt')}`, Buffer.from(LIST));
      assert.equal(put.status, 201, put.bodyText);
      const file = await s.ask('', false, [put.json<{ sourceId: string }>().sourceId]);
      assert.deepEqual([file.kind, file.routine?.steps.length], ['routine', 6]);
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      const r = (await s.ask('Write a step by step guide for changing the filter', true)).routine!;
      assert.deepEqual([r.steps.length, r.ideasByModel], [0, true]);
      // a limit a model names is no limit
      assert.deepEqual(
        r.ideas.map((x) => [x.kind, x.text, x.max]),
        [
          ['tick', 'Close the filter tap', undefined],
          ['number', 'Filter pressure', undefined],
          ['photo', 'Photo of the new filter', undefined],
        ],
      );
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});

test('an assistant hands a list over, a person uses it in XO, and any assistant is told whether it was done', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('our_routines'), /No list people go through/);
    const handed = await call('keep_routine', {
      steps: LIST.split('\n').slice(4).join('\n'),
      name: 'Closing',
      when: 'every evening by 10 pm',
    });
    assert.match(handed, /“Closing” with 6 steps, 4 of them answered with more than a tick/);
    // nobody can open it, and it counts for nothing, until a person uses it
    assert.match(await call('our_routines'), /No list people go through/);
    const [line] = (await x.ok('GET', `${x.base}/routines`)).routines as RoutineLine[];
    assert.deepEqual([line!.name, line!.kept, line!.handed, line!.whenSays], ['Closing', false, 'Claude', 'Every day by 22:00']);
    await x.ok('POST', `${x.base}/routines/${line!.routineId}/keep`, {});
    await x.ok('POST', `${x.base}/routines/${line!.routineId}/say`, { text: 'fridge 8.1' });
    assert.match(
      await call('our_routines'),
      /Closing \(every day by 22:00, 6 steps\): 1 of 6 done.*Raised and not answered: Check the fridge temperature, 8\.1 °C/s,
    );
    assert.match(await call('our_routines', { question: 'How do we close?' }), /1\. Clean the coffee machine/);
    assert.match(await call('our_routines', { question: 'Did anyone check the fridge today?' }), /^Yes\./);
    await call('keep_routine', { steps: '- Turn on the oven\n- Check the fridge (below 5 °C)', name: 'Opening', when: 'every morning' });
    const two = ((await x.ok('GET', `${x.base}/routines`)).routines as RoutineLine[]).find((l) => l.name === 'Opening')!;
    await x.ok('POST', `${x.base}/routines/${two.routineId}/keep`, {});
    assert.match(await call('our_routines', { question: 'Did anyone check the fridge today?' }), /^More than one list fits: /);
    assert.match(await call('our_routines', { question: 'Did anyone check the fridge today when closing?' }), /^Yes\./);
  }));
