/**
 * ADR 0164 to 0166 — what was agreed in a meeting: brought from anywhere, looked over by a person, followed until it is done, joined with the next notes, and
 * asked about in any conversation; a page for each person, letters after a yes, and what an assistant may hand over and ask. In a sandbox, so nothing leaves; no
 * model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ModelProvider } from '@xo/ai-core';
import type { ItemShown, MeetingLine, MeetingShown } from '../src/meetings/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
const now = Math.floor(Date.now() / DAY);
const iso = (n: number) => new Date((now + n) * DAY).toISOString().slice(0, 10);
const long = (n: number) =>
  new Date((now + n) * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const FIRST = [
  `# Team meeting, ${long(-7)}`,
  '',
  '**Attendees:** Asha, Ben, Cleo, Dev',
  '',
  '## Decisions',
  '- Open on Sundays from the spring',
  '',
  '## Action items',
  `- **Ben**: Order the grinder by ${long(20)}`,
  '- **Cleo**: Ask the landlord about the outside sign',
  `- **Asha**: Draft the Sunday rota by ${long(21)}`,
  '- Find somebody for the posters',
  '',
  '## Open questions',
  '- Do we need a permit for the sign?',
  '',
  '## Discussion',
  'Tea could go up by 20 cents some day.',
].join('\n');
const SECOND = [
  `Team meeting ${long(0)}`,
  'Done',
  '- Grinder ordered',
  'Decisions',
  '- Open on Saturdays instead of Sundays from the spring',
  'Action items',
  `- Asha: draft the Sunday rota by ${long(28)}`,
  '- Dev: print new opening hours',
].join('\n');
interface Answer {
  kind: string;
  meetingId?: string;
  said?: string;
  quiet?: true;
  item?: string;
  who?: string;
  open?: string;
  lit?: string[];
  ask?: string[];
  found?: { text: string; name: string }[];
  meeting?: MeetingShown;
}
type Changed = { meeting: MeetingShown; said: string };
async function team(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (name: string, text: string) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(text));
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  await put(
    'Team.csv',
    'Name,Email,Role\nAsha,asha@cafe.example,Kitchen\nBen,ben@cafe.example,Counter\nCleo,cleo@cafe.example,Counter\nDev,,Kitchen\n',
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
  const look = async (id: string) => (await get<{ meeting: MeetingShown }>(`/meetings/${id}`)).meeting;
  const act = async (id: string, change: unknown) => await post<Changed>(`/meetings/${id}/do`, { change });
  const box = async () =>
    (await get<{ captured: { to: string[]; subject: string; body: string }[] }>('/sandbox')).captured.filter((x) => x.to !== undefined);
  const yes = async (id: string) => {
    for (const x of (await look(id)).sent?.waits ?? []) {
      const run = (
        await get<{ run: { waitingFor: { runId: string; approvalId: string; digest: string }[] } }>(
          `/constructed-workflows/${x.workflowId}/runs/${x.runId}`,
        )
      ).run;
      for (const y of run.waitingFor)
        await post(`/constructed-workflows/${x.workflowId}/runs/${y.runId}/approvals/${y.approvalId}`, {
          action: 'approve',
          digest: y.digest,
        });
    }
  };
  return { base, put, ask, post, get, look, act, box, yes, talk };
}
const withTeam = (f: (s: Awaited<ReturnType<typeof team>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-meetings-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
      ...o,
    } as never);
    try {
      await f(await team(server), server);
    } finally {
      await server.stop();
    }
  });
const it = (m: MeetingShown, w: string): ItemShown => m.items.find((x) => x.text.toLowerCase().includes(w))!;

test('notes are pasted: what was decided, who does what by when, what is open, and what nothing was read from', () =>
  withTeam(async (s) => {
    const a = await s.ask(FIRST);
    assert.equal(a.kind, 'meeting');
    const m = a.meeting!;
    assert.deepEqual([m.name, m.day, m.kept, m.says], ['Team meeting', iso(-7), false, '1 decided, 4 to do and 1 open']);
    assert.deepEqual(
      m.items.map((x) => [x.kind, x.who.join('+'), x.by ?? '', x.text]),
      [
        ['decision', '', '', 'Open on Sundays from the spring'],
        ['task', 'Ben', iso(20), 'Order the grinder'],
        ['task', 'Cleo', '', 'Ask the landlord about the outside sign'],
        ['task', 'Asha', iso(21), 'Draft the Sunday rota'],
        ['task', '', '', 'Find somebody for the posters'],
        ['open', '', '', 'Do we need a permit for the sign?'],
      ],
    );
    assert.deepEqual(
      m.people.map((p) => [p.name, p.open, p.mail === true]),
      [
        ['Asha', 1, true],
        ['Ben', 1, true],
        ['Cleo', 1, true],
        ['Dev', 0, false],
      ],
    );
    assert.deepEqual(
      m.left.map((l) => l.line),
      ['Tea could go up by 20 cents some day.'],
    );
    // looked over: somebody takes what has nobody, a line left out is something after all, and one step back
    const given = await s.act(m.meetingId, { kind: 'who', items: [it(m, 'posters').id], who: ['Dev'] });
    assert.deepEqual(it(given.meeting, 'posters').who, ['Dev']);
    const taken = await s.act(m.meetingId, { kind: 'take', line: m.left[0]!.line, as: 'open' });
    assert.equal(taken.meeting.left.length, 0);
    assert.equal(it(taken.meeting, 'tea').kind, 'open');
    const back = await s.act(m.meetingId, { kind: 'undo' });
    assert.deepEqual([back.meeting.left.length, it(back.meeting, 'tea')], [1, undefined]);
    // nobody hears of it before it is kept
    await s.post(`/meetings/${m.meetingId}/send`, {}, 412);
    const kept = await s.post<Changed>(`/meetings/${m.meetingId}/keep`);
    assert.equal(kept.meeting.kept, true);
    const [line] = (await s.get<{ meetings: MeetingLine[] }>('/meetings')).meetings;
    assert.deepEqual([line!.name, line!.open, line!.late, line!.questions], ['Team meeting', 4, 0, 1]);
    const made = await s.get<{ by: { kind: string; count: number }[] }>('/work-done');
    assert.equal(made.by.find((x) => x.kind === 'meeting')?.count, 1);
  }));

test('a line that nobody plainly said yes to is asked about, and does not count before', () =>
  withTeam(async (s) => {
    const m = (
      await s.ask(
        'Notes from the team call\nBen orders the milk by Friday\nWe agreed to close at six on Sundays\nCleo could maybe paint the back wall\nWe need a new broom',
      )
    ).meeting!;
    const wall = it(m, 'back wall');
    assert.ok(wall === undefined || wall.ask !== undefined);
    assert.ok(!(m.people.find((p) => p.name === 'Cleo')?.open ?? 0));
    const first = m.items.find((x) => x.ask !== undefined);
    if (first !== undefined) {
      const n = m.asks.length;
      const off = await s.act(m.meetingId, { kind: 'settle', item: first.id, as: 'off' });
      assert.equal(off.meeting.asks.length, n - 1);
      assert.equal(
        off.meeting.items.some((x) => x.id === first.id),
        false,
      );
    }
  }));

test('what is said later: done, longer, somebody else, an answer, something more, and taken back', () =>
  withTeam(async (s) => {
    const m = (await s.ask(FIRST)).meeting!;
    await s.post(`/meetings/${m.meetingId}/keep`);
    let a = await s.ask('the grinder is ordered');
    assert.equal(it(a.meeting!, 'grinder').stand, 'done');
    a = await s.ask(`Asha needs until ${long(30)} for the rota`);
    assert.deepEqual([it(a.meeting!, 'rota').by, it(a.meeting!, 'rota').first !== undefined], [iso(30), true]);
    a = await s.ask('undo');
    assert.equal(it(a.meeting!, 'rota').by, iso(21));
    a = await s.ask('Dev does the posters');
    assert.deepEqual(it(a.meeting!, 'posters').who, ['Dev']);
    a = await s.ask('Do we need a permit for the sign: yes, it costs 80 euros');
    assert.match(a.meeting!.items.find((x) => x.kind === 'open' && /permit/.test(x.text))!.now ?? '', /yes, it costs 80 euros/i);
    a = await s.ask('we also decided to close on Mondays');
    assert.equal(it(a.meeting!, 'mondays').kind, 'decision');
    a = await s.ask('What does Cleo have to do?');
    assert.deepEqual([a.who, a.quiet], ['Cleo', true]);
    a = await s.ask('prepare the agenda for the next meeting');
    assert.equal(a.open, 'agenda');
    // in another conversation, and for somebody who was not there
    a = await s.ask('What did we decide about Mondays?', true);
    assert.deepEqual([a.kind, a.lit], ['meeting', [it(a.meeting!, 'mondays').id]]);
    a = await s.ask('What did we decide about the car park?', true);
    assert.match(a.said!, /Nothing about “car park” was decided/);
    a = await s.ask('Cleo asked the landlord about the outside sign', true);
    assert.equal(it(a.meeting!, 'landlord').stand, 'done');
    // what is not about it is left to the others
    assert.notEqual((await s.ask('How many people are on the team list?', true)).kind, 'meeting');
    const found = await s.get<{ found: { text: string; day: string }[] }>('/meetings/agreed?about=mondays');
    assert.deepEqual(
      found.found.map((f) => f.text),
      ['Close on Mondays'],
    );
  }));

test('the next notes go on from the last ones: done, moved, decided differently, still open', () =>
  withTeam(async (s) => {
    const m = (await s.ask(FIRST)).meeting!;
    await s.post(`/meetings/${m.meetingId}/keep`);
    const next = (await s.ask(SECOND, true)).meeting!;
    assert.deepEqual([next.maybe?.meetingId, next.maybe?.name], [m.meetingId, 'Team meeting']);
    const did = await s.post<Changed>(`/meetings/${next.meetingId}/next`, { yes: true });
    const now2 = did.meeting;
    assert.deepEqual([now2.meetingId, now2.no], [m.meetingId, 2]);
    assert.deepEqual(now2.since!.matches.map((x) => x.what).sort(), ['done', 'instead', 'moved'], JSON.stringify(now2.since));
    assert.equal(it(now2, 'grinder').stand, 'done');
    assert.equal(it(now2, 'rota').by, iso(28));
    assert.match(it(now2, 'open on sundays').now!, /Saturdays/);
    assert.equal(it(now2, 'landlord').times, 2);
    // the conversation that brought them goes on with the meeting they belong to
    assert.equal((await s.look(next.meetingId)).meetingId, m.meetingId);
    assert.equal(it((await s.ask('the opening hours are printed')).meeting!, 'opening hours').stand, 'done');
    await s.ask('undo');
    // one of the matches was none
    const at = now2.since!.matches.find((x) => x.what === 'instead')!;
    const apart = await s.act(m.meetingId, { kind: 'apart', no: 2, match: at.at });
    assert.equal(it(apart.meeting, 'open on sundays').now, undefined);
    assert.equal((await s.get<{ meetings: MeetingLine[] }>('/meetings')).meetings.length, 1);
    // a meeting of its own
    const other = (await s.ask(SECOND.replace('Grinder ordered', 'Fridge repaired'), true)).meeting!;
    if (other.maybe !== undefined) {
      const own = await s.post<Changed>(`/meetings/${other.meetingId}/next`, { yes: false });
      assert.deepEqual([own.meeting.meetingId, own.meeting.maybe], [other.meetingId, undefined]);
    }
  }));

test('everybody has a page of their own, and the letters wait for a yes', () =>
  withTeam(async (s, server) => {
    const m = (await s.ask(FIRST)).meeting!;
    await s.act(m.meetingId, { kind: 'who', items: [it(m, 'posters').id], who: ['Dev'] });
    await s.post(`/meetings/${m.meetingId}/keep`);
    const tell = await s.ask('send everyone their tasks');
    assert.equal(tell.open, 'letters');
    const l = await s.get<{ letter: { to: { name: string }[]; without: string[] }; links: { name: string; url: string }[] }>(
      `/meetings/${m.meetingId}/letter`,
    );
    assert.deepEqual([l.letter.to.map((x) => x.name).sort(), l.letter.without], [['Asha', 'Ben', 'Cleo'], ['Dev']]);
    await s.post(`/meetings/${m.meetingId}/send`, { to: ['Ben', 'Cleo'] }, 201);
    assert.deepEqual(await s.box(), [], 'nothing goes before a yes');
    await s.yes(m.meetingId);
    const mail = await s.box();
    assert.deepEqual(mail.map((x) => x.to[0]).sort(), ['ben@cafe.example', 'cleo@cafe.example']);
    const ben = mail.find((x) => x.to[0] === 'ben@cafe.example')!;
    assert.match(ben.body, /Order the grinder, by /);
    assert.match(ben.body, /Open on Sundays from the spring/);
    assert.ok(!/landlord|rota|\{/.test(ben.body), ben.body);
    const url = /https:\/\/xo\.example\/api(\/agreed\/\S+)/.exec(ben.body)![1]!;

    const page = async (body?: Record<string, string>, at = url) => {
      const r = await fetch(`${server.baseUrl}${at}`, {
        redirect: 'manual',
        ...(body !== undefined
          ? { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body).toString() }
          : {}),
      });
      return { status: r.status, text: await r.text() };
    };
    const seen = await page();
    assert.equal(seen.status, 200);
    assert.match(seen.text, /Order the grinder/);
    assert.match(seen.text, /Open on Sundays from the spring/);
    assert.ok(!/landlord|\brota\b|posters|Cleo|<script/.test(seen.text), 'nothing of anybody else');
    const grinder = it(m, 'grinder').id;
    assert.match((await page({ s: grinder, do: 'longer' })).text, /When will it be done\?/);
    assert.equal((await page({ s: grinder, do: 'until', on: '2020-01-01' })).status, 422);
    assert.equal((await page({ s: it(m, 'landlord').id, do: 'done' })).status, 422, 'not theirs');
    assert.equal((await page({ s: grinder, do: 'until', on: iso(40) })).status, 303);
    let r = await s.look(m.meetingId);
    assert.deepEqual([it(r, 'grinder').by, r.news[0]!.who, r.news[0]!.fresh], [iso(40), 'Ben', true]);
    assert.equal((await page({ s: grinder, do: 'why', why: 'The shop is <b>shut</b>' })).status, 303);
    r = await s.look(m.meetingId);
    assert.deepEqual([it(r, 'grinder').stand, it(r, 'grinder').stuck], ['stuck', 'The shop is <b>shut</b>']);
    assert.equal((await page({ s: grinder, do: 'done' })).status, 303);
    assert.equal(it(await s.look(m.meetingId), 'grinder').stand, 'done');
    assert.equal((await s.post<Changed>(`/meetings/${m.meetingId}/seen`)).meeting.news[0]!.fresh, false);
    // a link with one letter changed opens nothing; nor does one of a meeting that is closed
    assert.equal((await page(undefined, `${url.slice(0, -1)}${url.endsWith('A') ? 'B' : 'A'}`)).status, 404);
    await s.post(`/meetings/${m.meetingId}/end`);
    assert.equal((await page()).status, 404);
    // the log says that something was agreed, and nothing of what
    const log = await server.request('GET', `${s.base}/audit/events?limit=200`);
    const entries = log.json<{ events: { event: string }[] }>().events.filter((e) => e.event.startsWith('meeting.'));
    assert.deepEqual([...new Set(entries.map((e) => e.event))].sort(), [
      'meeting.changed',
      'meeting.ended',
      'meeting.heard',
      'meeting.kept',
      'meeting.made',
      'meeting.sent',
    ]);
    assert.ok(!/grinder|Ben|landlord|Team meeting/.test(JSON.stringify(entries)));
  }));

test('notes come as a file, and a file of something else does not become a meeting', () =>
  withTeam(async (s) => {
    const id = await s.put('Notes.md', FIRST);
    const a = await s.ask('', true, [id]);
    assert.deepEqual([a.kind, a.meeting?.items.length], ['meeting', 6]);
    const b = await s.ask('What was agreed here?', true, [id]);
    assert.equal(b.kind, 'meeting');
    const other = await s.put(
      'Letter.txt',
      'Dear Ms Hart,\n\nthank you for your letter. We are glad to confirm the order.\n\nKind regards\nAsha',
    );
    assert.notEqual((await s.ask('What is this about?', true, [other])).kind, 'meeting');
    // dropped without a word: notes are kept in the conversation, any other file is read for what it is
    const drop = async (documentId: string) => {
      const { conversationId } = await s.post<{ conversationId: string }>('/intelligence/conversations', {}, 201);
      const { answer } = await s.post<{ answer: Answer }>('/ask', {
        text: '',
        context: { place: 'home', documentId },
        conversationId,
        documents: [documentId],
      });
      const kept = await s.get<{ title: string; messages: { role: string; content: string; card?: { kind: string } }[] }>(
        `/intelligence/conversations/${conversationId}`,
      );
      return [answer.kind, kept.title, kept.messages[0]!.content, kept.messages[1]!.card?.kind];
    };
    assert.deepEqual(await drop(id), ['meeting', 'Team meeting', 'Notes.md', 'meeting']);
    assert.deepEqual(await drop(other), ['analyse', 'Letter.txt', 'Letter.txt', 'analyse']);
  }));

test('what is wrong is refused in words, and somebody who may only read changes nothing', () =>
  withTeam(async (s, server) => {
    const m = (await s.ask(FIRST)).meeting!;
    for (const change of [
      { kind: 'nothing' },
      { kind: 'settle', item: 'x', as: 'task' },
      { kind: 'settle', item: 'i1', as: 'dream' },
      { kind: 'by', item: 'i2', by: 'soon' },
      { kind: 'done', items: [] },
      { kind: 'who', items: ['i2'], who: [''] },
      { kind: 'done', items: ['i2'], also: 1 },
    ])
      await s.post(`/meetings/${m.meetingId}/do`, { change }, 400);
    await s.post(`/meetings/${m.meetingId}/do`, { change: { kind: 'done', items: ['i99'] } }, 412);
    await s.post(`/meetings/${m.meetingId}/say`, { text: 'the moon is green' }, 412);
    await s.post(`/meetings/${m.meetingId}/next`, { yes: true }, 412);
    await s.post('/meetings', { text: FIRST, timezone: 'Mars/Base' }, 400);
    assert.equal((await server.request('GET', `${s.base}/meetings/mt_0000000000000000`)).status, 404);
    assert.equal((await server.request('GET', `${s.base}/meetings/agreed?what=dreams`)).status, 400);
    const gone = await server.request('DELETE', `${s.base}/meetings/${m.meetingId}`);
    assert.equal(gone.status, 200);
    assert.equal((await server.request('GET', `${s.base}/meetings/${m.meetingId}`)).status, 404);
  }));

test('with a model: lines the program could not place are read once more, always with a question, and nothing is invented', () => {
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
  return withTeam(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      const plain = `${FIRST}\nThe dishwasher makes a noise and Dev knows somebody for it.\nIt rained a lot last week.`;
      answers.push(
        JSON.stringify({
          found: [
            { line: 2, kind: 'task', text: 'Dev knows somebody for the dishwasher', who: 'Dev' },
            { line: 3, kind: 'task', text: 'Buy umbrellas for everybody', who: 'Ben' },
            { line: 9, kind: 'decision', text: 'Close the shop', who: '' },
          ],
        }),
      );
      const m = (await s.ask(plain)).meeting!;
      const dish = it(m, 'dishwasher');
      assert.deepEqual([dish.ask, dish.who, m.byModel], ['kind', ['Dev'], true], JSON.stringify(m.items));
      assert.equal(it(m, 'umbrellas'), undefined);
      assert.equal(it(m, 'close the shop'), undefined);
      assert.ok(m.left.some((l) => l.line.startsWith('It rained')));
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});

test('an assistant hands the notes over, a person keeps them in XO, and any assistant is told how it stands today', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('what_we_agreed'), /No notes of a meeting are kept/);
    assert.match(await call('keep_meeting', { notes: 'It was a nice talk about the weather.' }), /found nothing/i);
    const handed = await call('keep_meeting', { notes: FIRST.split('\n').slice(2).join('\n'), name: 'Shop meeting', day: long(-7) });
    assert.match(handed, /1 decided, 4 to do, 1 open/);
    // it counts for nothing until a person keeps it
    assert.match(await call('what_we_agreed'), /No notes of a meeting are kept/);
    const [line] = (await x.ok('GET', `${x.base}/meetings`)).meetings as MeetingLine[];
    assert.deepEqual([line!.name, line!.day, line!.kept, line!.handed], ['Shop meeting', iso(-7), false, 'Claude']);
    await x.ok('POST', `${x.base}/meetings/${line!.meetingId}/keep`, {});
    await x.ok('POST', `${x.base}/meetings/${line!.meetingId}/say`, { text: 'the grinder is ordered' });
    const all = await call('what_we_agreed');
    assert.match(all, /Shop meeting/);
    assert.match(all, /landlord/);
    assert.match(await call('what_we_agreed', { about: 'Sundays' }), /Open on Sundays from the spring/);
    assert.match(await call('what_we_agreed', { about: 'spaceships' }), /Nothing about “spaceships”/);
  }));
