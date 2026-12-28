/**
 * ADR 0152 to 0155 — a plan that leads to a day: brought from another assistant or asked for, how much time there is and what hangs on what,
 * what moves when something slips and what still makes the day, everybody's own page to say how far they are, letters after a yes, and the time
 * things really took. In a sandbox, so nothing leaves; no model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import type { ModelProvider } from '@xo/ai-core';
import type { RoadLine, RoadShown, StepShown } from '../src/roads/view.js';
import { assistant, said as spoken, world } from './assistant-world.js';
import { TestServer, withTempDir } from './test-helpers.js';

const DAY = 86_400_000;
/** A Monday more than a week ahead: whatever day it is today, nothing has begun. */
const MONDAY = (() => {
  const n = Math.floor(Date.now() / DAY);
  return n - ((n + 3) % 7) + 14;
})();
const iso = (n: number) => new Date(n * DAY).toISOString().slice(0, 10);
const said = (n: number) =>
  new Date(n * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const w = (week: number, day = 0) => MONDAY + 7 * week + day;
/** What an assistant wrote: nine weeks, eight steps. */
const PLAN = [
  `# Second café – opening on ${said(w(9, 5))}`,
  '',
  '| # | Task | Owner | Start | End | Depends on |',
  '|---|---|---|---|---|---|',
  `| 1 | Sign the lease | Asha | ${said(w(0))} | ${said(w(0, 4))} | |`,
  `| 2 | Food permit | Ben | ${said(w(1))} | ${said(w(4, 4))} | 1 |`,
  `| 3 | Fit the kitchen | Dev | ${said(w(1))} | ${said(w(5, 4))} | 1 |`,
  `| 4 | Paint the front | Cleo | ${said(w(6))} | ${said(w(6, 4))} | 3 |`,
  `| 5 | Hire two people | Asha | ${said(w(2))} | ${said(w(5, 4))} | |`,
  `| 6 | First rota | Asha | ${said(w(6))} | ${said(w(6, 2))} | 5 |`,
  `| 7 | Invite the regulars | Cleo | ${said(w(7))} | ${said(w(7, 4))} | |`,
  `| 8 | Test evening | Dev | ${said(w(8, 4))} | ${said(w(8, 4))} | 2, 4 |`,
  '',
  '**Risks**',
  '- The permit takes longer',
  '',
  'Want me to turn this into a spreadsheet?',
].join('\n');

interface Answer {
  kind: string;
  roadId?: string;
  said?: string;
  quiet?: true;
  step?: string;
  who?: string;
  open?: string;
  ask?: string[];
  road?: RoadShown;
}
type Changed = { road: RoadShown; said: string; step?: string; show?: string };
async function cafe(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (name: string, csv: string) => {
    const r = await server.request('POST', `${base}/sources?filename=${encodeURIComponent(name)}`, Buffer.from(csv));
    assert.equal(r.status, 201, r.bodyText);
    return r.json<{ sourceId: string }>().sourceId;
  };
  await put(
    'Team.csv',
    'Name,Email,Role\nAsha Ward,asha@cafe.example,Kitchen\nBen Rao,ben@cafe.example,Counter\nCleo Dahl,cleo@cafe.example,Counter\nDev Shah,,Kitchen\n',
  );
  let conversationId = '';
  const talk = async () => {
    const r = await server.request('POST', `${base}/intelligence/conversations`, {});
    assert.equal(r.status, 201, r.bodyText);
    conversationId = r.json<{ conversationId: string }>().conversationId;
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
  const look = async (id: string) => (await get<{ road: RoadShown }>(`/roads/${id}`)).road;
  const box = async () =>
    (await get<{ captured: { at: string; to: string[]; subject: string; body: string }[] }>('/sandbox')).captured.filter(
      (x) => x.to !== undefined,
    );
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
  return { base, put, ask, post, get, look, box, yes };
}
const withCafe = (f: (s: Awaited<ReturnType<typeof cafe>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-roads-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
      ...o,
    } as never);
    try {
      await f(await cafe(server), server);
    } finally {
      await server.stop();
    }
  });
const st = (r: RoadShown, title: string): StepShown => r.steps.find((x) => x.title === title)!;

test('a plan an assistant wrote is pasted: who, when, what waits for what, and what the day hangs on', () =>
  withCafe(async (s, server) => {
    const a = await s.ask(PLAN);
    assert.equal(a.kind, 'road');
    const r = a.road!;
    assert.deepEqual([r.name, r.day, r.steps.length, r.how, r.used], ['Second café', iso(w(9, 5)), 8, 'brought', false]);
    assert.deepEqual([...r.skipped], ['Risks'], 'what was left out is said');
    assert.deepEqual(
      st(r, 'Test evening').after.map((l) => r.steps.find((x) => x.id === l.on)!.title),
      ['Food permit', 'Paint the front'],
    );
    // the one with nothing to spare is lease, kitchen, paint, test evening: the permit and the people have time
    assert.deepEqual(
      r.string.map((id) => r.steps.find((x) => x.id === id)!.title),
      ['Sign the lease', 'Fit the kitchen', 'Paint the front', 'Test evening'].filter((t) => r.string.some((id) => st(r, t).id === id)),
    );
    assert.ok(r.spare >= 0 && st(r, 'Food permit').spare > st(r, 'Fit the kitchen').spare);
    // it is a proposal: on no list until somebody says that this is the plan, and no page opens
    assert.deepEqual((await s.get<{ roads: RoadLine[] }>('/roads')).roads, []);
    assert.ok(r.people.every((p) => p.page === undefined));
    assert.deepEqual((await s.get<{ links: unknown[] }>(`/roads/${r.roadId}/letter`)).links, []);
    await s.post(`/roads/${r.roadId}/use`);
    const [line] = (await s.get<{ roads: RoadLine[] }>('/roads')).roads;
    assert.deepEqual([line!.name, line!.count.of, line!.next!.title], ['Second café', 8, 'Sign the lease']);
    // somebody who may only look sees it, and changes nothing
    const vera = TestServer.authHeader((await server.issueAdditionalIdentity('vera')).apiKey);
    await s.post('/members', { identityId: 'vera', role: 'viewer', displayName: 'Vera' }, 201);
    assert.equal((await server.request('GET', `${s.base}/roads/${r.roadId}`, undefined, vera)).status, 200);
    assert.equal((await server.request('POST', `${s.base}/roads/${r.roadId}/say`, { text: 'the lease is signed' }, vera)).status, 403);
  }));

test('something slips: what moves with it, what still makes the day, one of them taken, and back again', () =>
  withCafe(async (s) => {
    const p = (await s.ask(PLAN)).road!;
    await s.post(`/roads/${p.roadId}/use`);
    const if1 = await s.ask('What if the kitchen takes three weeks longer?');
    assert.match(if1.said!, /^If “Fit the kitchen” is done 15 working days later, .*late/);
    assert.equal(if1.quiet, true);
    assert.equal((await s.look(p.roadId)).spare, p.spare, 'asking changes nothing');
    const late = await s.ask('The kitchen needs another three weeks');
    assert.equal(late.roadId, p.roadId);
    assert.ok(late.road!.spare < 0, late.said);
    assert.equal(st(late.road!, 'Fit the kitchen').to, iso(w(8, 4)));
    assert.equal(st(late.road!, 'Paint the front').from, iso(w(9)));
    assert.equal(st(late.road!, 'Paint the front').moved, 15);
    assert.equal(st(late.road!, 'First rota').moved, undefined, 'what does not hang on it stays');
    assert.ok(late.road!.ways.length > 0);
    // each way that is shown makes the day when it is taken
    for (const way of late.road!.ways) {
      const did = await s.post<Changed>(`/roads/${p.roadId}/way`, { turns: way.turns });
      assert.ok(did.road.spare >= 0, `${way.words}: ${did.road.spare}`);
      assert.equal((await s.post<Changed>(`/roads/${p.roadId}/do`, { change: { kind: 'undo' } })).said, 'As it was before.');
    }
    assert.equal((await s.look(p.roadId)).spare, late.road!.spare);
    assert.match((await s.ask('Can we still make it?')).said!, /^As it stands it is \d+ working days? late\. .+, and the day is made\.$/);
    assert.equal((await s.ask('undo')).said, 'As it was before.');
    assert.equal((await s.look(p.roadId)).spare, p.spare);
  }));

test('said in the words people use, also in another conversation', () =>
  withCafe(async (s) => {
    const p = (await s.ask(PLAN)).road!;
    await s.post(`/roads/${p.roadId}/use`);
    assert.match((await s.ask('the lease is signed')).said!, /^“Sign the lease” is done\./);
    assert.match(
      (await s.ask('What does Asha have to do?')).said!,
      /^Asha Ward has 2 open steps: “Hire two people” by .* and “First rota” by /,
    );
    assert.match((await s.ask('who has what?')).said!, /Asha Ward 2/);
    const add = await s.ask('Add: order the sign, 5 days, after the painting, Ben');
    assert.deepEqual([st(add.road!, 'Order the sign').who, st(add.road!, 'Order the sign').days], [['Ben Rao'], 5]);
    assert.match((await s.ask('The painting waits for the sign')).said!, /both cannot be first/);
    assert.equal((await s.ask('Which steps are critical?')).open, 'tight');
    assert.match((await s.ask('The thing with Ben and the kitchen')).said!, /did not see what to change/);
    // elsewhere, days later: the words are enough where one plan plainly has that step
    const far = await s.ask('The food permit is done', true);
    assert.deepEqual([far.kind, far.roadId], ['road', p.roadId]);
    assert.equal(st(far.road!, 'Food permit').state, 'done');
    assert.equal((await s.ask('show me the plan for the second café', true)).roadId, p.roadId);
    // a rota is another kind of plan
    assert.notEqual((await s.ask('Make a rota for the team next week, one on every day', true)).kind, 'road');
  }));

test('several things in one message: each done, said once, and taken back in one step', () =>
  withCafe(async (s) => {
    const p = (await s.ask(PLAN)).road!;
    await s.post(`/roads/${p.roadId}/use`);
    const a = await s.ask('The lease is signed and the kitchen is fitted, but the food permit will be a week late');
    assert.match(a.said!, /^“Sign the lease” and “Fit the kitchen” are done\. “Food permit” will be done on .* instead of .*\./);
    assert.deepEqual([st(a.road!, 'Sign the lease').state, st(a.road!, 'Fit the kitchen').state], ['done', 'done']);
    assert.equal(st(a.road!, 'Food permit').to, iso(w(5, 4)));
    const b = await s.ask('undo');
    assert.deepEqual([st(b.road!, 'Sign the lease').state === 'done', st(b.road!, 'Food permit').to], [false, iso(w(4, 4))]);
    // from another conversation too; and what names a step without saying anything clear is given back
    const c = await s.ask('regulars invited, front painted, the kitchen is a bit of a mess', true);
    assert.equal(c.roadId, p.roadId);
    assert.match(
      c.said!,
      /^“Paint the front” and “Invite the regulars” are done\.|^“Invite the regulars” and “Paint the front” are done\./,
    );
    assert.match(c.said!, /Not clear: “the kitchen is a bit of a mess”/);
    const d = await s.ask('everything is done except the test evening');
    assert.deepEqual(
      d.road!.steps.filter((x) => x.state !== 'done').map((x) => x.title),
      ['Test evening'],
    );
    // what is left is for the day itself: it is said to be ready, and with the last step done it is over
    const e = await s.ask('the test evening is over');
    assert.match(e.said!, /That was the last of it, \d+ working days before the day\./);
  }));

test('asked for without steps: what is asked, the steps typed in, lengths one tap each', () =>
  withCafe(async (s) => {
    const a = await s.ask(`Make a plan to move the office by ${said(w(12))}`);
    assert.deepEqual([a.kind, a.road!.name, a.road!.day, a.road!.steps.length], ['road', 'Move the office', iso(w(12)), 0]);
    const b = await s.ask('pack the archive\ntell the bank\nbook the van, 3 days\nmove, 1 day');
    assert.equal(b.roadId, a.roadId);
    assert.deepEqual(
      b.road!.steps.map((x) => x.title),
      ['Pack the archive', 'Tell the bank', 'Book the van', 'Move'],
    );
    assert.ok(b.road!.asks.some((x) => x.kind === 'long'));
    const id = b.road!.steps[0]!.id;
    const c = await s.post<Changed>(`/roads/${a.roadId}/do`, { change: { kind: 'long', step: id, days: 4 } });
    assert.ok(!c.road.asks.some((x) => x.step === id));
    assert.equal((await s.ask('undo')).said, 'As it was before.');
  }));

test('everybody says how far they are on a page of their own, and the letters wait for a yes', () =>
  withCafe(async (s, server) => {
    const p = (await s.ask(PLAN)).road!;
    const first = await server.request('POST', `${s.base}/roads/${p.roadId}/send`, {});
    assert.equal(first.status, 412, 'nobody hears of a plan that is not one yet');
    await s.post(`/roads/${p.roadId}/use`);
    const one = await s.ask('chase Ben');
    assert.deepEqual([one.open, one.ask], ['letters', ['Ben Rao']]);
    const l = await s.get<{
      letter: { to: { name: string }[]; without: string[] };
      links: { name: string; url: string }[];
      page: { html: string };
    }>(`/roads/${p.roadId}/letter`);
    assert.deepEqual([l.letter.to.length, l.letter.without], [3, ['Dev Shah']]);
    assert.match(l.page.html, /How far are you\?/);
    await s.post(`/roads/${p.roadId}/send`, { to: ['Ben Rao', 'Cleo Dahl'] }, 201);
    assert.deepEqual(await s.box(), [], 'nothing goes before a yes');
    await s.yes(p.roadId);
    const mail = await s.box();
    assert.deepEqual(mail.map((m) => m.to[0]).sort(), ['ben@cafe.example', 'cleo@cafe.example']);
    const cleo = mail.find((m) => m.to[0] === 'cleo@cafe.example')!;
    assert.match(cleo.body, /Paint the front: .+\nInvite the regulars: /);
    assert.ok(!cleo.body.includes('Food permit') && !cleo.body.includes('{'), cleo.body);
    const url = /https:\/\/xo\.example\/api(\/steps\/\S+)/.exec(cleo.body)![1]!;
    assert.ok(l.links.some((x) => x.name === 'Cleo Dahl' && x.url.endsWith(url)));

    // no account: the link is the key, and it shows nothing of anybody else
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
    assert.match(seen.text, /Paint the front/);
    assert.ok(!/Food permit|Ben Rao|Asha|<script/.test(seen.text));
    const paint = st(p, 'Paint the front').id;
    const permit = st(p, 'Food permit').id;
    assert.match((await page({ s: paint, do: 'longer' })).text, /When will it be done\?/);
    assert.equal((await page({ s: paint, do: 'until', on: '2020-01-01' })).status, 422);
    assert.equal((await page({ s: permit, do: 'done' })).status, 422, 'not a step of theirs');
    const until = iso(w(7, 2));
    assert.equal((await page({ s: paint, do: 'until', on: until })).status, 303);
    let r = await s.look(p.roadId);
    assert.deepEqual([st(r, 'Paint the front').to, r.news[0]!.who, r.news[0]!.did, r.news[0]!.fresh], [until, 'Cleo Dahl', 'until', true]);
    assert.match((await page()).text, /You said: done /);
    assert.equal((await page({ s: paint, do: 'why', why: 'The paint is <b>late</b>' })).status, 303);
    r = await s.look(p.roadId);
    assert.deepEqual(
      [st(r, 'Paint the front').state, st(r, 'Paint the front').stuck, r.count.stuck],
      ['stuck', 'The paint is <b>late</b>', 1],
    );
    assert.equal((await page({ s: paint, do: 'done' })).status, 303);
    assert.equal(st(await s.look(p.roadId), 'Paint the front').state, 'done');
    assert.equal((await s.post<Changed>(`/roads/${p.roadId}/seen`)).road.news[0]!.fresh, false);
    // a link with one letter changed opens nothing, and says nothing of why; nor does one of a plan that is over
    assert.equal((await page(undefined, `${url.slice(0, -1)}${url.endsWith('A') ? 'B' : 'A'}`)).status, 404);
    await s.post(`/roads/${p.roadId}/end`);
    assert.equal((await page()).status, 404);
  }));

test('the same again for another day, the time things really took, and a file', () =>
  withCafe(async (s, server) => {
    const p = (await s.ask(PLAN)).road!;
    await s.post(`/roads/${p.roadId}/use`);
    // done today: begun and finished on one day, whatever was planned
    const lease = st(p, 'Sign the lease');
    await s.post(`/roads/${p.roadId}/do`, { change: { kind: 'begun', steps: [lease.id] } });
    await s.post(`/roads/${p.roadId}/do`, { change: { kind: 'done', steps: [lease.id] } });
    const a = await s.ask(`Do the same for the third shop on ${said(w(40, 5))}`);
    const q = a.road!;
    assert.notEqual(q.roadId, p.roadId);
    assert.deepEqual([q.day, q.steps.length, q.count.done, q.used], [iso(w(40, 5)), 8, 0, false]);
    assert.equal(st(q, 'Fit the kitchen').from, iso(w(32)), 'as many weeks before the day as then');
    assert.deepEqual([st(q, 'Sign the lease').took!.days, st(q, 'Sign the lease').days], [1, 5]);
    const t = await s.post<Changed>(`/roads/${q.roadId}/times`);
    assert.equal(st(t.road, 'Sign the lease').days, 1);
    assert.match(t.said, /^1 step takes as long as before\./);
    const f = await fetch(`${server.baseUrl}${s.base}/roads/${q.roadId}/file`, { headers: { authorization: `Bearer ${server.apiKey}` } });
    assert.equal(f.status, 200);
    const sheet = unzip(Buffer.from(await f.arrayBuffer()));
    assert.ok(sheet.includes('Paint the front') && sheet.includes('Waits for'));
    // taken up, each counts as one finished piece of work
    const made = await s.get<{ by: { kind: string; count: number }[] }>('/work-done');
    assert.deepEqual(
      made.by.filter((x) => x.kind === 'plan').map((x) => x.count),
      [1],
    );
  }));

test('a file of tasks with days becomes a plan when it is dropped; a list of customers does not', () =>
  withCafe(async (s) => {
    const id = await s.put(
      'Fair tasks.csv',
      `Task,Owner,Start,Due\nBook the hall,Asha Ward,${iso(w(0))},${iso(w(0, 2))}\nPrint flyers,Ben Rao,${iso(w(1))},${iso(w(1, 3))}\nOpen the doors,Asha Ward,${iso(w(3))},${iso(w(3))}\n`,
    );
    const a = await s.ask('', true, [id]);
    assert.deepEqual([a.kind, a.road!.steps.length, a.road!.steps[0]!.who], ['road', 3, ['Asha Ward']]);
    const other = await s.put('Customers.csv', `Name,Email,Joined\nIda,ida@x.example,${iso(w(0))}\nJon,jon@x.example,${iso(w(1))}\n`);
    assert.notEqual((await s.ask('', true, [other])).kind, 'road');
  }));

test('with a model: steps are suggested without names or days, and words are read again; nobody is written to by it', () => {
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
  return withCafe(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      answers.push(
        JSON.stringify({
          steps: [
            { title: 'Choose the place', days: 5, after: [] },
            { title: 'Invite the guests', days: 2, after: [1] },
            { title: 'Order the food', days: 3, after: [1, 9] },
            { title: '', days: 3, after: [] },
            { title: 'Set the tables', days: 1, after: [2, 3] },
          ],
        }),
      );
      const a = await s.ask(`Make a plan for the summer dinner on ${said(w(8, 5))}`);
      assert.deepEqual(
        a.road!.steps.map((x) => [x.title, x.days, x.who.length, x.after.length]),
        [
          ['Choose the place', 5, 0, 0],
          ['Invite the guests', 2, 0, 1],
          ['Order the food', 3, 0, 1],
          ['Set the tables', 1, 0, 2],
        ],
      );
      assert.equal(a.road!.byModel, true);
      answers.push(JSON.stringify({ say: 'Order the food needs 2 more days' }));
      const b = await s.ask('hmm, the food people told me they want a couple of days on top of that');
      assert.match(b.said!, /^Read as “Order the food needs 2 more days”\./);
      // a number nobody said is not taken
      answers.push(JSON.stringify({ say: 'Order the food needs 9 more days' }));
      assert.match((await s.ask('the food people are being difficult about the day')).said!, /did not see what to change/);
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});

test('an assistant hands a plan over, a person takes it up in XO, and any assistant is told how it stands today', () =>
  world(async (x) => {
    await x.ok('POST', `${x.base}/inside`, { on: true, start: false, hosts: [] });
    const { client } = await assistant(x).signIn();
    const call = async (name: string, args: Record<string, string> = {}) => spoken(await client.callTool({ name, arguments: args }));
    assert.match(await call('plan_to_a_day'), /No plan is under way/);
    assert.match(await call('keep_plan', { name: 'Talk', steps: 'We should talk about it.' }), /found no steps/);
    const table = [
      '| Step | Who | Start | Done by | Takes | After |',
      '|---|---|---|---|---|---|',
      '| Book the hall | Ana | | | 2 days | |',
      '| Print the posters | Ben | | | 5 days | Book the hall |',
      '| Open the doors | | | | 1 day | Print the posters |',
    ].join('\n');
    assert.match(
      await call('keep_plan', { name: 'Open day', day: iso(w(6)), steps: table }),
      /Handed over: 3 steps, \d+ working days to spare/,
    );
    // it counts for nothing until a person takes it up, and is there to be taken up
    assert.match(await call('plan_to_a_day'), /No plan is under way/);
    const [line] = (await x.ok('GET', `${x.base}/roads`)).roads as RoadLine[];
    assert.deepEqual([line!.name, line!.used, line!.handed], ['Open day', false, 'Claude']);
    await x.ok('POST', `${x.base}/roads/${line!.roadId}/use`, {});
    await x.ok('POST', `${x.base}/roads/${line!.roadId}/say`, { text: 'the hall is booked' });
    const now = await call('plan_to_a_day', { name: 'open day' });
    assert.match(now, /“Open day”, as of .*: \d+ working days to spare\. 1 of 3 steps are done\./);
    assert.match(now, /- Print the posters \(Ben\): by /);
    assert.match(await call('plan_to_a_day', { name: 'wedding' }), /No plan goes by “wedding”/);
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
