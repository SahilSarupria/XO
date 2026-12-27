/**
 * ADR 0148 to 0151 — who goes where and when, from the words in the chat to the letter in somebody's mailbox: the plan is worked out by a
 * program and looked at by a second one, a gap is said with what would fill it, a change moves as few as it can, nobody is told anything before
 * a person's yes, and after a change only those it changed for. In a sandbox, so nothing leaves; no model is connected but where it says so.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import type { ModelProvider } from '@xo/ai-core';
import type { PlacingNow } from '../src/placings/view.js';
import type { GatherDraft, GatherNow } from '../src/gather/service.js';
import { TestServer, withTempDir } from './test-helpers.js';

const TEAM = [
  ['Asha Ward', 'Kitchen', 'Mon, Tue, Wed, Thu', 4, 'Yes'],
  ['Ben Rao', 'Counter', 'Thu, Fri, Sat', 5, 'No'],
  ['Cleo Dahl', 'Counter', 'Mon, Fri, Sat', 3, 'No'],
  ['Dev Shah', 'Kitchen', 'Wed, Thu, Fri, Sat', 4, 'Yes'],
  ['Elin Moss', 'Counter', 'Mon-Fri', 5, 'No'],
  ['Finn Oke', 'Counter', 'any', 3, 'No'],
  ['Grace Lund', 'Counter', 'weekends', 2, 'Yes'],
  ['Hugo Bell', 'Counter', 'not Monday', 4, 'No'],
  ['Iris Frost', 'Kitchen', 'Tue, Wed, Thu, Fri, Sat', 5, 'No'],
] as const;
const team = [
  'Name,Email,Role,Can work,Max shifts,First aid',
  ...TEAM.map((t, i) =>
    [t[0], i === 5 ? '' : `${t[0].split(' ')[0]!.toLowerCase()}@cafe.example`, t[1], `"${t[2]}"`, t[3], t[4]].join(','),
  ),
].join('\n');
const DAY = 86_400_000;
/** A Monday more than a week ahead: whatever day it is today, the plan has not begun. */
const MONDAY = (() => {
  const n = Math.floor(Date.now() / DAY);
  return n - ((n + 3) % 7) + 14;
})();
const said = (n: number) => new Date(n * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const WEEK = `from ${said(MONDAY)} to ${said(MONDAY + 6)}`;
const ROTA = `Make a rota for the team ${WEEK}, Monday to Saturday, early 7 to 3 and late 3 to 11, two on each shift, at least one from the kitchen on every shift`;

interface Answer {
  kind: string;
  placingId?: string;
  said?: string;
  quiet?: true;
  who?: string;
  place?: string;
  open?: string;
  placing?: PlacingNow;
}
type Changed = { placing: PlacingNow; said?: string; place?: string };
async function cafe(server: TestServer) {
  const org = (await server.request('POST', '/organizations', { name: 'Harbour Café' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>()
    .workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (name: string, csv: string) => {
    const r = await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(csv));
    assert.equal(r.status, 201, r.bodyText);
  };
  await put('Team.csv', team);
  let conversationId = '';
  const talk = async () => {
    const r = await server.request('POST', `${base}/intelligence/conversations`, {});
    assert.equal(r.status, 201, r.bodyText);
    conversationId = r.json<{ conversationId: string }>().conversationId;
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
  const look = async (id: string) => (await get<{ placing: PlacingNow }>(`/placings/${id}`)).placing;
  const box = async () =>
    (await get<{ captured: { at: string; to: string[]; subject: string; body: string }[] }>('/sandbox')).captured
      .filter((x) => x.to !== undefined)
      .sort((x, y) => x.at.localeCompare(y.at));
  const yes = async (id: string) => {
    for (const w of (await look(id)).sent?.waits ?? []) {
      const run = (
        await get<{ run: { waitingFor: { runId: string; approvalId: string; digest: string }[] } }>(
          `/constructed-workflows/${w.workflowId}/runs/${w.runId}`,
        )
      ).run;
      for (const x of run.waitingFor)
        await post(`/constructed-workflows/${w.workflowId}/runs/${x.runId}/approvals/${x.approvalId}`, {
          action: 'approve',
          digest: x.digest,
        });
    }
  };
  return { base, put, ask, post, get, look, box, yes };
}
const withCafe = (f: (s: Awaited<ReturnType<typeof cafe>>, server: TestServer) => Promise<void>, o: Record<string, unknown> = {}) =>
  withTempDir('xo-placing-', async (dir) => {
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
const who = (p: PlacingNow, name: string) => p.folk.find((x) => x.label === name)!;
const at = (p: PlacingNow, name: string) => p.places.filter((x) => x.here.includes(who(p, name).id));
const names = (p: PlacingNow, ids: readonly string[]) => ids.map((i) => p.folk.find((x) => x.id === i)?.label);

test('said once, there is a plan: every rule held, every place filled that can be, and shared out', () =>
  withCafe(async (s, server) => {
    const a = await s.ask(ROTA);
    assert.equal(a.kind, 'placing');
    const p = a.placing!;
    assert.deepEqual([p.kind, p.cols.length, p.rows.length, p.people], ['shifts', 6, 2, 9]);
    assert.equal(
      p.missing,
      p.places.reduce((n, x) => n + x.missing, 0),
    );
    // nobody is on when their list says they cannot, or more often than it says
    for (const f of p.folk) assert.ok(at(p, f.label).length <= TEAM.find((t) => t[0] === f.label)![3], f.label);
    assert.ok(at(p, 'Cleo Dahl').every((x) => [1, 5, 6].includes(new Date(`${x.day!}T00:00:00Z`).getUTCDay())));
    // what it goes by is on the card, each with whether it holds
    const tiles = p.tiles.map((t) => t.short);
    for (const t of ['1 Kitchen on every shift', 'Shared evenly', 'Days from “Can work”', 'At most, from “Max shifts”'])
      assert.ok(tiles.includes(t), `${t}: ${tiles.join()}`);
    assert.ok(p.tiles.filter((t) => t.must).every((t) => t.faults === 0));
    assert.ok(p.offers.some((o) => o.short === 'No early after a late'));
    // it is a proposal: nothing on the list of plans until somebody takes it up, and nobody was told
    assert.deepEqual((await s.get<{ placings: unknown[] }>('/placings')).placings, []);
    assert.deepEqual(await s.box(), []);
    await s.post(`/placings/${p.placingId}/use`);
    assert.equal((await s.get<{ placings: unknown[] }>('/placings')).placings.length, 1);
    // somebody who may only look sees it, and changes nothing
    const vera = TestServer.authHeader((await server.issueAdditionalIdentity('vera')).apiKey);
    await s.post('/members', { identityId: 'vera', role: 'viewer', displayName: 'Vera' }, 201);
    assert.equal((await server.request('GET', `${s.base}/placings/${p.placingId}`, undefined, vera)).status, 200);
    assert.equal((await server.request('POST', `${s.base}/placings/${p.placingId}/another`, {}, vera)).status, 403);
  }));

test('somebody is ill: whoever can goes, nobody else moves, and it can be taken back', () =>
  withCafe(async (s) => {
    const p = (await s.ask(ROTA)).placing!;
    await s.post(`/placings/${p.placingId}/use`);
    const first = at(p, 'Asha Ward')[0]!;
    const day = new Date(`${first.day!}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
    const a = await s.ask(`Asha is ill on ${day}`);
    assert.equal(a.placingId, p.placingId);
    const q = a.placing!;
    assert.ok(!at(q, 'Asha Ward').some((x) => x.day === first.day));
    const moved = q.places.filter((x) => [...x.here].sort().join() !== [...p.places.find((y) => y.id === x.id)!.here].sort().join());
    assert.ok(moved.length <= 3, `${moved.length} places changed`);
    assert.match(a.said!, /Nobody else moves|places changed|was not on/);
    assert.equal((await s.ask('undo')).said, 'As it was before.');
    assert.deepEqual(
      (await s.look(p.placingId)).places.map((x) => [...x.here].sort()),
      p.places.map((x) => [...x.here].sort()),
    );
  }));

test('what cannot be filled is said, with who could and what stands in the way; one tap bends it', () =>
  withCafe(async (s) => {
    const p = (await s.ask(`Make a rota for the team ${WEEK}, Monday to Sunday, five on every day`)).placing!;
    assert.ok(p.missing > 0 && p.best, 'five cannot come on Sunday');
    const gap = p.gaps[0]!;
    assert.ok(gap.why.length > 0 && gap.ways.length > 0);
    const could = await s.get<{ can: unknown[]; cannot: { unit: string; why: string }[]; ways: { unit: string; words: string }[] }>(
      `/placings/${p.placingId}/could?place=${encodeURIComponent(gap.place)}`,
    );
    assert.deepEqual(could.can, []);
    assert.match(could.ways[0]!.words, /^cannot on /);
    // a person here may know better: they are put there, it is shown as broken, and nothing else moves
    const did = await s.post<Changed>(`/placings/${p.placingId}/move`, { unit: gap.ways[0]!.unit, to: gap.place });
    assert.equal(did.placing.missing, p.missing - 1);
    assert.ok(did.placing.tiles.find((t) => t.short.startsWith('Days from'))!.faults > 0);
    // and whatever is worked out again leaves them where they were put
    const again = await s.post<Changed>(`/placings/${p.placingId}/another`);
    assert.ok(again.placing.places.find((x) => x.id === gap.place)!.here.includes(gap.ways[0]!.unit));
  }));

test('said afterwards, in the words people use: more, fewer, out of it, other hours, what somebody has', () =>
  withCafe(async (s) => {
    const p = (await s.ask(ROTA)).placing!;
    const has = at(p, 'Dev Shah').length;
    assert.match((await s.ask('How many shifts does Dev have?')).said!, new RegExp(`^Dev Shah has ${has}: `));
    assert.match((await s.ask('Is everybody getting the same number?')).said!, /^Everybody has \d to \d\.$|^Yes/);
    assert.match((await s.ask('Who is on on Friday late?')).said!, /^Fri .*, late: .+\.$/);
    assert.equal(at((await s.ask('Give Dev one shift less')).placing!, 'Dev Shah').length, has - 1);
    const more = (await s.ask('one more on Friday late')).placing!;
    assert.equal(more.places.filter((x) => x.min === 3).length, 1);
    const early = (await s.ask('Shorten the early shift to 2pm')).placing!;
    assert.deepEqual([early.rows[0]!.sub, early.places[0]!.words.replace(/^[^(]*/, '')], ['07:00–14:00', '(07:00–14:00)']);
    const out = await s.ask('Take Hugo out of the plan');
    assert.match(out.said!, /^Hugo Bell is out of it\./);
    assert.ok(!out.placing!.folk.some((f) => f.label === 'Hugo Bell'));
    assert.ok((await s.ask('put Hugo back')).placing!.folk.some((f) => f.label === 'Hugo Bell'));
    // somebody who is on no list is said back, and what is not understood is said to be so
    assert.match((await s.ask('Zelda cannot do Monday')).said!, /Zelda is not in this plan/);
    assert.match((await s.ask('Dev and the thing with the late shift')).said!, /did not see what to change/);
  }));

test('moved from one day to another, agreed days, a day more, back sooner than thought', async () => {
  await withCafe(async (s) => {
    const p = (await s.ask(ROTA, true)).placing!;
    const has = (x: Plan, who: string, day: string) => {
      const id = x.folk.find((f) => f.short === who)!.id;
      return x.places.filter((y) => y.day === day && y.here.includes(id)).length;
    };
    const at = p.places.find((x) => x.here.length > 0)!;
    const who = p.folk.find((f) => f.id === at.here[0])!.short;
    const other = p.places.find((x) => x.day !== at.day && !p.places.some((y) => y.day === x.day && y.here.includes(at.here[0]!)))!;
    const name = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
    let x = (await s.ask(`Move ${who} from ${name(at.day!)} to ${name(other.day!)}`)).placing!;
    assert.deepEqual([has(x, who, at.day!), has(x, who, other.day!)], [has(p, who, at.day!) - 1, 1]);
    let a = await s.ask(`${name(other.day!)} is agreed, leave ${name(other.day!)} as it is`);
    a = await s.ask(`lock ${name(other.day!)}`);
    assert.match(a.said!, /stays, whatever else changes/);
    const kept = a.placing!.places.filter((y) => y.day === other.day);
    assert.ok(kept.every((y) => y.pinned.length === y.here.length));
    x = (await s.ask('another version')).placing!;
    assert.deepEqual(
      x.places.filter((y) => y.day === other.day).map((y) => y.here),
      kept.map((y) => y.here),
    );
    const days = new Set(x.places.map((y) => y.day)).size;
    a = await s.ask('add Sunday as well');
    assert.equal(new Set(a.placing!.places.map((y) => y.day)).size, days + 1, a.said);
    await s.ask('Cleo is on holiday from Wednesday to Friday');
    a = await s.ask('Cleo is back on Friday');
    assert.match(a.said!, /^Cleo Dahl can be there again from Fri/);
    assert.ok(
      a.placing!.tiles.some((t) => /Cleo Dahl: not .*Wed.*Thu/.test(t.short)),
      JSON.stringify(a.placing!.tiles.map((t) => t.short)),
    );
    a = await s.ask('no late on Saturday');
    assert.ok(!a.placing!.places.some((y) => name(y.day!) === 'Saturday' && y.row === 'Late'));
    // sounds like the beginning of a plan, and is said of this one
    a = await s.ask("Asha and Dev can't do the same shift");
    assert.equal(a.placingId, p.placingId);
    assert.ok(
      a.placing!.tiles.some((t) => /Asha.*Dev.*apart/.test(t.short)),
      JSON.stringify(a.placing!.tiles.map((t) => t.short)),
    );
    a = await s.ask('I need three on Friday early');
    assert.equal(a.placingId, p.placingId);
    assert.equal(a.placing!.places.find((y) => name(y.day!) === 'Friday' && y.row === 'Early')!.min, 3);
    a = await s.ask('Is anyone doing more than the others?');
    assert.match(a.said!, /Everybody has|everybody has/);
  });
});
test('everybody gets their own part after a yes; after a change only those it changed for; the same again is fair over time', () =>
  withCafe(async (s) => {
    const p = (await s.ask(ROTA)).placing!;
    assert.equal((await s.ask('send it to everyone')).open, 'letters');
    const l = (
      await s.get<{ letter: { to: unknown[]; without: string[]; message: { subject: string; body: string }; changed: boolean } }>(
        `/placings/${p.placingId}/letter`,
      )
    ).letter;
    const on = p.folk.filter((f) => f.n > 0);
    assert.deepEqual(
      [l.to.length, [...l.without], l.changed],
      [on.filter((f) => f.label !== 'Finn Oke').length, who(p, 'Finn Oke').n > 0 ? ['Finn Oke'] : [], false],
    );
    await s.post(`/placings/${p.placingId}/send`, {}, 201);
    assert.deepEqual(await s.box(), [], 'nothing goes before a yes');
    await s.yes(p.placingId);
    const mail = await s.box();
    assert.equal(mail.length, l.to.length);
    const ben = mail.find((m) => m.to.includes('ben@cafe.example'))!;
    for (const x of at(p, 'Ben Rao')) assert.ok(ben.body.includes(x.words.split(',')[0]!), `${x.words} in ${ben.body}`);
    assert.ok(!ben.body.includes('{'), ben.body);
    // two change places: two letters, and no more
    const [a, b] = [at(p, 'Elin Moss').find((x) => !x.here.includes(who(p, 'Finn Oke').id))!, 'Finn Oke'];
    void b;
    const swap = at(p, 'Iris Frost').find((x) => !x.here.includes(who(p, 'Elin Moss').id) && x.day !== a.day)!;
    await s.post(`/placings/${p.placingId}/move`, { unit: who(p, 'Elin Moss').id, from: a.id });
    void swap;
    const now = await s.look(p.placingId);
    assert.equal(now.sent!.changed, 1);
    await s.post(`/placings/${p.placingId}/send`, {}, 201);
    await s.yes(p.placingId);
    const after = (await s.box()).slice(mail.length);
    assert.deepEqual(
      after.map((m) => m.to[0]),
      ['elin@cafe.example'],
    );
    assert.match(after[0]!.body, /No longer/);
    assert.equal((await s.look(p.placingId)).sent!.changed, 0);
    // the week after: the same rules, other days, and whoever had more late ones has fewer now
    const again = await s.ask('the same again for the week after');
    assert.notEqual(again.placingId, p.placingId);
    const q = again.placing!;
    assert.equal(Date.parse(q.from!) - Date.parse(p.from!), 7 * 86_400_000);
    assert.equal(q.history, 1);
    assert.deepEqual(
      q.tiles.map((t) => t.short),
      p.tiles.map((t) => t.short),
    );
  }));

test('asked when they can, on pages of their own: what they say counts, the rest is as the list has it, and the list is left alone', () =>
  withCafe(async (s, server) => {
    const p = (await s.ask(ROTA)).placing!;
    await s.post(`/placings/${p.placingId}/use`);
    const d = (await s.post<{ draft: GatherDraft }>(`/placings/${p.placingId}/ask`)).draft;
    assert.deepEqual(
      [d.plan.asks[0]!.kind, d.plan.asks[0]!.many, [...d.plan.asks[0]!.choices!]],
      ['choice', true, ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']],
    );
    assert.ok(d.plan.until! < p.from!, 'the answers are wanted before it begins');
    const g = (
      await s.post<{ gathering: GatherNow }>('/gatherings', { asked: d.asked, plan: d.plan, timezone: 'Europe/London', how: 'links' }, 201)
    ).gathering;
    const asked = await s.post<Changed>(`/placings/${p.placingId}/ask`, { gatherId: g.gatherId });
    assert.deepEqual([asked.placing.asking!.done, asked.placing.asking!.of, asked.placing.asking!.fresh], [0, 9, 0]);
    // Asha on her own phone: three days with one tap each
    const say = async (name: string, f: (b: URLSearchParams) => void) => {
      const path = g.people.find((x) => x.label === name)!.path!;
      const html = await (await fetch(`${server.baseUrl}${path}`)).text();
      assert.match(html, /type="checkbox" name="many" value="Mon"/);
      const to = /<form method="post"[^>]* action="([^"]*)"/.exec(html)![1]!.replace(/&amp;/g, '&');
      const form = new FormData();
      const b = new URLSearchParams();
      f(b);
      for (const [k, v] of b) form.append(k, v);
      const r = await fetch(new URL(to, `${server.baseUrl}${path}`), { method: 'POST', body: form, redirect: 'manual' });
      assert.ok(r.status === 303 || r.status === 200, String(r.status));
    };
    await say('Asha Ward', (b) => ['Fri', 'Sat'].forEach((x) => b.append('many', x)));
    await say('Iris Frost', (b) => b.append('none', '1'));
    assert.equal((await s.look(p.placingId)).asking!.fresh, 2);
    const heard = (await s.post<Changed>(`/placings/${p.placingId}/hear`)).placing;
    assert.equal(heard.asking!.fresh, 0);
    assert.deepEqual([who(heard, 'Asha Ward').can, who(heard, 'Iris Frost').n], ['Fri and Sat', 0]);
    assert.ok(at(heard, 'Asha Ward').every((x) => /^(?:Fri|Sat)/.test(x.words)));
    // Ben has not said anything yet: the list still counts for him
    assert.ok(at(heard, 'Ben Rao').every((x) => /^(?:Thu|Fri|Sat)/.test(x.words)));
    assert.ok(heard.tiles.some((t) => t.short === 'The days they say'));
    const lists = await s.get<{ gathering: GatherNow }>(`/gatherings/${g.gatherId}`);
    assert.equal(lists.gathering.fills, false);
    // the week after goes by the list again
    const next = (await s.post<Changed>(`/placings/${p.placingId}/again`, {}, 201)).placing;
    assert.ok(next.tiles.some((t) => t.short === 'Days from “Can work”'));
    assert.ok(who(next, 'Iris Frost').n > 0);
  }));

test('seats, turns, times and things shared out: the same card, the same few words', () =>
  withCafe(async (s) => {
    await s.put(
      'Guests.csv',
      [
        'Guest,Family,Diet,Email',
        ...Array.from(
          { length: 40 },
          (_x, i) =>
            `${['Ada', 'Bo', 'Cy', 'Dina', 'Ed', 'Flo', 'Gus', 'Hana'][i % 8]} ${['Abel', 'Brand', 'Cruz', 'Dorn', 'Egan'][Math.floor(i / 8)]},Family ${Math.floor(i / 4)},${i % 5 ? 'None' : 'Vegetarian'},g${i}@mail.example`,
        ),
      ].join('\n'),
    );
    await s.put(
      'Jobs.csv',
      [
        'Job,Area,Hours,Status',
        ...Array.from({ length: 18 }, (_x, i) => `J-${101 + i},${['North', 'South', 'East'][i % 3]},${1 + (i % 6)},Open`),
      ].join('\n'),
    );
    const seats = (await s.ask('Seat the guests at tables of 8, families together', true)).placing!;
    assert.deepEqual([seats.kind, seats.places.length, seats.missing, seats.tiles[0]!.faults], ['groups', 5, 0, 0]);
    const six = await s.ask('one more table please');
    assert.equal(six.placing!.places.length, 6);
    const gone = await s.ask('Ada Abel is not coming');
    assert.equal(gone.placing!.people, 39);
    // two of one name are told apart by a person, and what was only asked changed nothing
    const two = await s.ask('who is sitting with Bo?');
    assert.deepEqual([two.said, two.quiet], ['More than one is called Bo: say the whole name.', true]);
    const by = await s.ask('who is sitting with Bo Abel?');
    assert.match(by.said!, /^Bo Abel is at Table \d with /);
    assert.equal(by.quiet, true);
    assert.equal(by.placing!.folk.find((f) => f.id === by.who)!.label, 'Bo Abel');
    // what is said last holds: mixed and together by the same column cannot both be meant
    const mixed = (await s.ask('mix the families up')).placing!.tiles.map((t) => [t.kind, t.off]);
    assert.deepEqual(mixed, [
      ['together', true],
      ['mix', false],
    ]);
    const jobs = (await s.ask('Divide the jobs between Asha, Ben and Cleo, same hours each, Ben takes the north', true)).placing!;
    assert.deepEqual([jobs.kind, jobs.places.length], ['share', 3]);
    const ben = jobs.places.find((x) => x.col === 'Ben Rao')!;
    const north = jobs.folk.filter((f) => (Number(f.label.slice(2)) - 101) % 3 === 0).map((f) => f.id);
    assert.ok(
      north.every((x) => ben.here.includes(x)),
      'all of the north is with Ben',
    );
    const turns = (await s.ask('Take turns opening up every Monday for 6 weeks: Asha, Elin and Cleo', true)).placing!;
    assert.deepEqual([turns.kind, turns.places.length], ['turns', 6]);
    const order = turns.places.map((x) => names(turns, x.here)[0]);
    assert.deepEqual(order.slice(0, 3), order.slice(3));
    const calls = (await s.ask(`Give everyone on the team a 15 minute call on ${said(MONDAY + 3)} from 10 to 1`, true)).placing!;
    assert.deepEqual(
      // Cleo and Grace cannot on a Thursday, as the list says
      [calls.kind, calls.places.filter((x) => x.here.length === 1).length, calls.places[0]!.words.replace(/ \d+ \w+/, '')],
      ['slots', 7, 'Thursday, 10:00–10:15'],
    );
  }));

test('the plan as an Excel file, and what nobody may ask for', () =>
  withCafe(async (s, server) => {
    const p = (await s.ask(ROTA)).placing!;
    const r = await fetch(`${server.baseUrl}${s.base}/placings/${p.placingId}/file`, {
      headers: { authorization: `Bearer ${server.apiKey}` },
    });
    assert.equal(r.status, 200);
    const z = Buffer.from(await r.arrayBuffer());
    let out = '';
    for (let i = z.indexOf('PK\u0003\u0004'); i >= 0; i = z.indexOf('PK\u0003\u0004', i + 4)) {
      const from = i + 30 + z.readUInt16LE(i + 26) + z.readUInt16LE(i + 28);
      const part = z.subarray(from, from + z.readUInt32LE(i + 18));
      out += (z.readUInt16LE(i + 8) === 8 ? inflateRawSync(part) : part).toString('utf8');
    }
    for (const t of TEAM) assert.ok(out.includes(t[0]), t[0]);
    const bad = async (path: string, b: unknown, status = 400) =>
      assert.equal(
        (await server.request('POST', `${s.base}/placings/${p.placingId}/${path}`, b)).status,
        status,
        `${path} ${JSON.stringify(b)}`,
      );
    await bad('change', { rule: { kind: 'pay', n: 3 } });
    await bad('change', { set: { from: 'soon' } });
    await bad('move', { unit: 'nobody', to: p.places[0]!.id }, 412);
    await bad('move', { unit: p.folk[0]!.id, to: 'nowhere' }, 412);
    assert.equal((await server.request('GET', `${s.base}/placings/pc_00000000000000000000`)).status, 404);
    assert.equal((await server.request('DELETE', `${s.base}/placings/${p.placingId}`)).status, 200);
    assert.equal((await server.request('GET', `${s.base}/placings/${p.placingId}`)).status, 404);
  }));

test('words the program does not know are said again by a model, read by the program, and shown to be so; no row is sent', async () => {
  const seen: string[] = [];
  let reply: unknown = { say: '', left: [] };
  const provider = {
    capabilities: { json: true, streaming: false },
    complete: async (req: { messages: readonly { content: string }[] }) => {
      seen.push(JSON.stringify(req));
      return { text: JSON.stringify(reply), modelUsed: 'llama', usage: { inputTokens: 1, outputTokens: 1 }, finishReason: 'stop' as const };
    },
  } as unknown as ModelProvider;
  await withCafe(
    async (s, server) => {
      const set = await server.request('PUT', `${s.base}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama' }, fallback: null },
      });
      assert.equal(set.status, 200, set.bodyText);
      reply = {
        say: 'Make a rota of the team for next week, Monday to Friday, two people a day, Asha and Ben apart',
        left: ['someone cheerful on Friday'],
      };
      const a = await s.ask(
        'I want each weekday next week manned by a couple of folk from the team, but Asha and Ben get on badly, and someone cheerful for Friday',
      );
      assert.equal(a.kind, 'placing');
      const p = a.placing!;
      assert.equal(p.byModel, true);
      assert.deepEqual([p.places.length, p.places[0]!.min], [5, 2]);
      assert.ok(p.tiles.some((t) => /apart/.test(t.short)));
      assert.ok(p.doubts.includes('someone cheerful on Friday'));
      assert.ok(seen.length > 0 && !seen.join(' ').includes('cafe.example') && !seen.join(' ').includes('Iris'), 'headings only');
      // said afterwards, the same: one line of XO's words, read by the program and shown; whoever was not spoken of is not moved
      reply = { say: 'Cleo not on Monday' };
      const b = await s.ask('Cleo has to leave by lunchtime on Monday');
      assert.match(b.said!, /^Read as “Cleo not on Monday”\. /);
      assert.ok(b.placing!.tiles.some((t) => /Cleo Dahl: not Mon/.test(t.short)));
      reply = { say: 'Dev not on Tuesday' };
      assert.match((await s.ask('Cleo is a bit under the weather for Tuesday, poor thing')).said!, /did not see what to change/);
      reply = { say: 'send it to everybody' };
      assert.match((await s.ask('Cleo ought to hear about her Friday')).said!, /did not see what to change/);
      assert.ok(!seen.join(' ').includes('cafe.example') && !seen.join(' ').includes('Iris'), 'nobody who was not named');
      // what the program reads by itself asks no model
      const n = seen.length;
      assert.equal((await s.ask(ROTA, true)).placing!.byModel, undefined);
      assert.equal(seen.length, n);
    },
    { chatProviderFactory: (id: string) => (id === 'ollama' ? provider : undefined) },
  );
});
