/**
 * ADR 0146, 0147 — what is missing is asked for from the people who have it: seen before anybody is asked, answered on a page of their own with
 * no account, held against what makes sense while they are there, put into the list, and nobody reminded who has given everything.
 * In a sandbox, so nothing leaves; no model is connected anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { jobsDue } from '../src/whole-jobs/daily.js';
import { gatheringsDue } from '../src/gather/daily.js';
import { planWorkspace } from '../src/goals/workspace-view.js';
import type { GatherDraft, GatherNow } from '../src/gather/service.js';
import { pdfOf } from './paper-files.js';

const DAY = 86_400_000;
const day = (n: number, from = Date.now()) => new Date(from + n * DAY).toISOString().slice(0, 10);
const NAMES = ['Asha Ward', 'Ben Rao', 'Cleo Dahl', 'Dev Shah', 'Elin Moss', 'Finn Oke'];
const crew = [
  'Name,Email,Team,Shirt size,First aid certificate,Certificate runs out',
  ...NAMES.map((n, i) =>
    [
      n,
      i === 5 ? '' : `${n.split(' ')[0]!.toLowerCase()}@mail.example`,
      i % 2 ? 'Gate' : 'Kitchen',
      i === 0 ? 'M' : '',
      i === 0 ? 'Yes' : '',
      i === 0 ? '14/03/2029' : '',
    ].join(','),
  ),
].join('\n');

interface Answer {
  kind: string;
  plan?: GatherDraft['plan'];
  draft?: GatherDraft;
  gatherId?: string;
  gathering?: GatherNow;
}
async function fair(server: TestServer, dir: string) {
  const org = (await server.request('POST', '/organizations', { name: 'Riverside Fair' })).json<{ orgId: string }>().orgId;
  const made = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{
    workspace: { workspaceId: string; name: string };
  }>().workspace;
  const base = `/workspaces/${made.workspaceId}`;
  const put = async (csv: string, name = 'crew.csv') => {
    const r = await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(csv));
    assert.ok(r.status === 201 || r.status === 200, r.bodyText);
  };
  const ask = async (text: string) => {
    const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, timezone: 'Europe/London' });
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
  const now = async (id: string) => (await get<{ gathering: GatherNow }>(`/gatherings/${id}`)).gathering;
  const box = async () =>
    (await get<{ captured: { at: string; to: string[]; subject: string; body: string }[] }>('/sandbox')).captured
      .filter((x) => x.to !== undefined)
      .sort((x, y) => x.at.localeCompare(y.at));
  const yes = async (id: string) => {
    for (const w of (await now(id)).job?.letters ?? []) {
      const W = `/constructed-workflows/${w.workflowId}/runs/${w.runId}`;
      const run = (await get<{ run: { waitingFor: { runId: string; approvalId: string; digest: string }[] } }>(W)).run;
      for (const x of run.waitingFor)
        await post(`/constructed-workflows/${w.workflowId}/runs/${x.runId}/approvals/${x.approvalId}`, {
          action: 'approve',
          digest: x.digest,
        });
    }
    await post(`/gatherings/${id}/seen`);
  };
  const deps = {
    workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)),
    dataConfig: { dataRootDir: dir } as never,
    env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
    log: (m: string) => assert.fail(m),
  };
  /** The days go by: the scheduler looks at that moment. */
  const at = async (days: number, hour = 10) => {
    const t = new Date(`${day(days)}T${String(hour).padStart(2, '0')}:00:00Z`);
    await gatheringsDue(deps, t, true);
    return jobsDue(deps, t, true);
  };
  /** Somebody on their own phone: no account, no cookie. */
  const phone = (path: string) => {
    let url = `${server.baseUrl}${path}`;
    const follow = async (r: Response): Promise<{ status: number; html: string }> => {
      if (r.status === 303) {
        url = new URL(r.headers.get('location')!, url).toString();
        return follow(await fetch(url, { redirect: 'manual' }));
      }
      return { status: r.status, html: await r.text() };
    };
    const h1 = (html: string) => /<h1>(.*?)<\/h1>/.exec(html)?.[1];
    return {
      open: async (q = '') => {
        const r = await follow(await fetch(new URL(q, url), { redirect: 'manual' }));
        return { ...r, h1: h1(r.html) };
      },
      send: async (fields: Record<string, string | File>, q?: string) => {
        const f = new FormData();
        for (const [k, v] of Object.entries(fields)) f.append(k, v);
        const page = await fetch(url, { redirect: 'manual' });
        const to = q ?? /<form method="post"[^>]* action="([^"]*)"/.exec(await page.text())![1]!.replace(/&amp;/g, '&');
        const r = await follow(await fetch(new URL(to, url), { method: 'POST', body: f, redirect: 'manual' }));
        return { ...r, h1: h1(r.html) };
      },
    };
  };
  const rows = async () => {
    const ws = await planWorkspace(((await deps.workspaceStore.get(made.workspaceId)) as { value: never }).value, {
      dataRootDir: dir,
    } as never);
    const d = ws.datasets.find((x) => x.profile.columns.some((c) => c.header === 'Shirt size'))!;
    const col = (h: string) => d.values[d.profile.columns.find((c) => c.header === h)?.key ?? '']?.map((v) => v.value) ?? [];
    return { id: d.id, col, heads: d.profile.columns.map((c) => c.header), lists: ws.datasets.length };
  };
  /** The words in an Excel file. */
  const sheetOf = async (path: string): Promise<string> => {
    const r = await fetch(`${server.baseUrl}${base}${path}`, { headers: { authorization: `Bearer ${server.apiKey}` } });
    assert.equal(r.status, 200);
    const z = Buffer.from(await r.arrayBuffer());
    let out = '';
    for (let i = z.indexOf('PK\u0003\u0004'); i >= 0; i = z.indexOf('PK\u0003\u0004', i + 4)) {
      const from = i + 30 + z.readUInt16LE(i + 26) + z.readUInt16LE(i + 28);
      const part = z.subarray(from, from + z.readUInt32LE(i + 18));
      out += (z.readUInt16LE(i + 8) === 8 ? inflateRawSync(part) : part).toString('utf8');
    }
    return out;
  };
  return { ...made, base, put, ask, post, get, now, box, yes, at, phone, rows, sheetOf };
}
const withFair = (f: (s: Awaited<ReturnType<typeof fair>>, server: TestServer) => Promise<void>) =>
  withTempDir('xo-gather-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      workspacesDir: `${dir}/ws`,
      env: { XO_PUBLIC_API_URL: 'https://xo.example/api' },
    });
    try {
      await f(await fair(server, dir), server);
    } finally {
      await server.stop();
    }
  });
const linkIn = (body: string) => /https:\/\/xo\.example\/api(\/asked\/[^\s]+)/.exec(body)![1]!;

test('one sentence: who lacks what is seen, each is asked on a page of their own, and the list fills', async () => {
  await withFair(async ({ put, ask, post, get, now, box, yes, at, phone, rows }) => {
    await put(crew);
    const before = await rows();
    const a = await ask(
      `get everyone's shirt size and a photo of their first aid certificate and when it runs out by ${new Date(Date.now() + 8 * DAY).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}`,
    );
    assert.equal(a.kind, 'gather');
    const d = a.draft!;
    assert.deepEqual(
      a.plan!.asks.map((x) => [x.title, x.kind, x.column ?? null, x.on ?? null]),
      [
        ['Shirt size', 'choice', 'Shirt size', null],
        ['First aid certificate', 'file', 'First aid certificate', null],
        ['Certificate runs out', 'date', 'Certificate runs out', 'a2'],
      ],
    );
    assert.deepEqual(
      [d.meant, d.count, d.people.filter((p) => p.mail).length, a.plan!.until],
      [6, 5, 4, day(8)],
      'Asha has it all; Finn has no address',
    );
    assert.equal(d.pages.length, 4, 'their page, a document for each thing and the end');
    assert.equal(
      d.letters!.row.at(-1),
      'give us your shirt size and a photo of your first aid certificate',
      'the last day is read off the photo, so nobody is asked for it beside it',
    );
    assert.match(d.letters!.first.body, /\{Their page\}/);
    await post('/gatherings', { plan: a.plan, how: 'mail', letters: { first: { subject: 'Hello', body: 'Please answer.' } } }, 412);
    assert.deepEqual(d.remind, { days: 4, most: 1 });

    const g0 = (
      await post<{ gathering: GatherNow }>('/gatherings', { plan: a.plan, asked: 'x', timezone: 'Europe/London', how: 'mail' }, 201)
    ).gathering;
    assert.equal((await box()).length, 0, 'nobody is written to before a yes');
    assert.deepEqual([g0.waits, g0.count.people, g0.count.waiting], [4, 5, 5]);
    await yes(g0.gatherId);
    const first = await box();
    assert.equal(first.length, 4);
    const ben = first.find((m) => m.to.includes('ben@mail.example'))!;
    assert.match(ben.body, /Hello Ben Rao/);
    assert.equal(new Set(first.map((m) => linkIn(m.body))).size, 4, 'each has a page of their own');

    // Ben, on his phone: one thing at a time
    const p = phone(linkIn(ben.body));
    const one = await p.open();
    assert.equal(one.h1, 'Your shirt size');
    assert.match(one.html, /For Ben Rao/);
    assert.ok(!/<script/i.test(one.html), 'no script on it');
    assert.ok(!one.html.includes('Asha'), 'nothing of anybody else');
    const two = await p.send({ pick: 'L' });
    assert.equal(two.h1, 'A photo of your first aid certificate');
    const cert = pdfOf([
      [
        [60, 740, 'First Aid Certificate', 20],
        [60, 700, 'This certifies that'],
        [60, 676, 'Ben Rao'],
        [60, 640, 'Certificate number:'],
        [220, 640, 'FA-20931'],
        [60, 616, 'Valid until:'],
        [220, 616, '9 May 2028'],
      ],
    ]);
    const three = await p.send({ file: new File([new Uint8Array(cert)], 'scan.pdf', { type: 'application/pdf' }) });
    assert.match(three.h1!, /run out|expiry|end/i);
    assert.match(three.html, /We read this on what you sent/);
    assert.match(three.html, /value="2028-05-09"/, 'its last day was read off the paper');
    const end = await p.send({ v: '2028-05-09' });
    assert.equal(end.h1, 'That is everything. Thank you.');
    assert.match(end.html, /9 May 2028/);

    // the list has it at once when somebody looks, in the list's own way of writing, and is still the same list
    const g1 = (await post<{ gathering: GatherNow }>(`/gatherings/${g0.gatherId}/seen`)).gathering;
    assert.equal(g1.count.done, 1);
    assert.equal(g1.people.find((x) => x.label === 'Ben Rao')!.pieces[2]!.read, true);
    const after = await rows();
    assert.equal(after.id, before.id);
    assert.deepEqual(after.col('Shirt size').slice(0, 3), ['M', 'L', '']);
    assert.equal(after.col('Certificate runs out')[1], '09/05/2028');
    assert.equal(after.col('First aid certificate')[1], 'Ben Rao - First aid certificate.pdf');

    // Cleo gives a part and wants to be reminded tomorrow; Dev says it is not for him
    const cleo = phone(linkIn(first.find((m) => m.to.includes('cleo@mail.example'))!.body));
    await cleo.open();
    await cleo.send({ pick: 'S' });
    assert.equal((await cleo.open('?do=later')).h1, 'When is a good time?');
    assert.equal((await cleo.send({ day: day(1) }, '?do=later')).h1, 'All right, later');
    const dev = phone(linkIn(first.find((m) => m.to.includes('dev@mail.example'))!.body));
    assert.equal((await dev.open('?do=off')).h1, 'This is not for you?');
    assert.equal((await dev.send({ v: 'I left in June' }, '?do=off')).h1, 'Thank you for telling us');

    // the next day: a reminder for Cleo alone, about what is still missing
    await at(1);
    await yes(g0.gatherId);
    const second = (await box()).slice(4);
    assert.deepEqual(
      second.map((m) => m.to[0]),
      ['cleo@mail.example'],
    );
    assert.match(second[0]!.body, /could you still give us a photo of your first aid certificate\?/);
    assert.ok(!/shirt size/.test(second[0]!.body), 'not what she gave already');
    assert.equal(linkIn(second[0]!.body), linkIn(first.find((m) => m.to.includes('cleo@mail.example'))!.body), 'the same page');

    // four days on: Elin, who did nothing; nobody who is done, off, or reminded a moment ago
    await at(4);
    await yes(g0.gatherId);
    assert.deepEqual(
      (await box()).slice(5).map((m) => m.to[0]),
      ['elin@mail.example'],
    );

    // on the day itself whoever asked is told who is left
    await at(8);
    const waiting = (await get<{ answer?: unknown }>(`/whole-jobs`)) as unknown as { jobs: { news: { line: string }[] }[] };
    assert.ok(waiting.jobs[0]!.news.some((x) => /still to answer/.test(x.line)));
    const g2 = await now(g0.gatherId);
    assert.deepEqual([g2.count.done, g2.count.some, g2.count.off, g2.count.look], [1, 1, 1, 1], 'what Dev wrote is there to be looked at');
    assert.equal(g2.people.find((x) => x.label === 'Dev Shah')!.off!.note, 'I left in June');
    const q = await ask('how are the shirt sizes going?');
    assert.deepEqual([q.kind, q.gatherId], ['gathering', g0.gatherId]);
  });
});

test('asked once more: whoever was done comes back, with the reason, and is written to about that alone', async () => {
  await withFair(async ({ put, ask, post, now, box, yes, at, phone }) => {
    await put(crew.split('\n').slice(0, 5).join('\n'));
    const a = await ask(
      'Get the shirt size, a photo of the first aid certificate and when it runs out from everyone who has none, by next Friday',
    );
    assert.equal(a.kind, 'gather', JSON.stringify(a).slice(0, 300));
    const g0 = (
      await post<{ gathering: GatherNow }>(
        '/gatherings',
        { plan: { ...a.plan!, until: day(12), again: 4 }, how: 'mail', timezone: 'Europe/London' },
        201,
      )
    ).gathering;
    const id = g0.gatherId;
    await yes(id);
    const first = await box();
    assert.equal(first.length, 3);
    const pageOf = (who: string) => phone(linkIn(first.find((m) => m.to.includes(`${who}@mail.example`))!.body));
    const paper = (name: string, until: string) =>
      new File(
        [
          new Uint8Array(
            pdfOf([
              [
                [60, 740, 'First Aid Certificate', 20],
                [60, 676, name],
                [60, 616, 'Valid until:'],
                [220, 616, until],
              ],
            ]),
          ),
        ],
        'scan.pdf',
        { type: 'application/pdf' },
      );
    // Ben's has run out, and he has no newer one; Cleo sends her brother's; Dev has none
    const ben = pageOf('ben');
    await ben.open();
    await ben.send({ pick: 'L' });
    await ben.send({ file: paper('Ben Rao', '9 May 2024') });
    assert.match((await ben.send({ v: '2024-05-09' })).html, /That was over on 9 May 2024/);
    assert.equal((await ben.send({ v: '2024-05-09', sure: '1' })).h1, 'That is everything. Thank you.');
    const cleo = pageOf('cleo');
    await cleo.open();
    await cleo.send({ pick: 'S' });
    await cleo.send({ file: paper('Marcus Dahl', '9 May 2028') });
    assert.equal((await cleo.send({ v: '2028-05-09' })).h1, 'That is everything. Thank you.');
    const dev = pageOf('dev');
    await dev.open();
    await dev.send({ pick: 'M' });
    await dev.open('?at=a2&do=cannot');
    const over = await dev.send({ v: 'The course is in March' }, '?at=a2&do=cannot');
    assert.equal(over.h1, 'That is everything. Thank you.', 'the last day of a paper he does not have is not asked for');

    let g = await now(id);
    const piece = (who: string, ask: string) => g.people.find((x) => x.label === who)!.pieces.find((x) => x.ask === ask)!;
    assert.deepEqual([g.count.done, g.count.look], [3, 3]);
    assert.equal(piece('Ben Rao', 'a3').look, 'Over since 9 May 2024');
    assert.equal(piece('Cleo Dahl', 'a2').look, '“Cleo Dahl” does not stand on it');
    assert.deepEqual(
      [piece('Dev Shah', 'a2').state, piece('Dev Shah', 'a2').check, piece('Dev Shah', 'a3').state, piece('Dev Shah', 'a3').check],
      ['cannot', true, 'cannot', undefined],
      'one thing to look at, not two',
    );
    await at(0, 12);

    // that Dev has none is fine; the two others are asked for a newer one, and for their own
    const who = (label: string) => g.people.find((x) => x.label === label)!.id;
    g = (await post<{ gathering: GatherNow }>(`/gatherings/${id}/right`, { person: who('Dev Shah'), piece: 'a2' })).gathering;
    assert.equal(g.count.look, 2);
    g = (await post<{ gathering: GatherNow }>(`/gatherings/${id}/again`, { person: who('Ben Rao'), piece: 'a3' })).gathering;
    assert.deepEqual(
      [piece('Ben Rao', 'a2').state, piece('Ben Rao', 'a3').state],
      ['missing', 'missing'],
      'a newer paper, not another day',
    );
    g = (await post<{ gathering: GatherNow }>(`/gatherings/${id}/again`, { person: who('Cleo Dahl'), piece: 'a2' })).gathering;
    assert.deepEqual([g.count.done, g.count.look, g.job!.next?.day], [1, 0, day(1)]);

    assert.equal((await box()).length, 3, 'and nothing went by itself');
    await at(1);
    await yes(id);
    const more = (await box()).slice(3);
    assert.deepEqual(more.map((m) => m.to[0]).sort(), ['ben@mail.example', 'cleo@mail.example']);
    for (const m of more) assert.match(m.body, /could you still give us a photo of your first aid certificate\?/);
    const again = await ben.open('?');
    assert.equal(again.h1, 'A photo of your first aid certificate');
    assert.match(again.html, /The one you sent ended on 9 May 2024/);
    assert.match((await cleo.open('?')).html, /Your name does not stand on the one you sent/);
    // the new paper brings its own last day
    const three = await ben.send({ file: paper('Ben Rao', '1 June 2029') });
    assert.match(three.html, /value="2029-06-01"/);
    assert.equal((await ben.send({ v: '2029-06-01' })).h1, 'That is everything. Thank you.');
    g = await now(id);
    assert.deepEqual([g.count.done, g.count.look, piece('Ben Rao', 'a3').value], [2, 0, '1 June 2029']);

    // he sends yet another one later: what was said of the one before does not stay behind
    assert.match((await ben.open('?at=a2&change=1')).html, /A new one takes its place/);
    await ben.send({ file: paper('Ben Rao', '2 July 2030') }, '?at=a2');
    g = await now(id);
    assert.equal(piece('Ben Rao', 'a3').state, 'missing');
  });
});

test('an answer is held against what makes sense, and what would change the list waits for somebody here', async () => {
  await withFair(async ({ put, ask, post, phone, rows, now, sheetOf }) => {
    await put(
      [
        'Runner,Email,Shirt size,Phone,Age',
        ...NAMES.map((n, i) => [n, `r${i}@mail.example`, 'M', i % 2 ? '' : `07700 90010${i}`, 30 + i].join(',')),
      ].join('\n'),
      'runners.csv',
    );
    const a = await ask('ask all runners to confirm their phone number, their age and their date of birth');
    assert.equal(a.kind, 'gather');
    assert.deepEqual(
      a.plan!.asks.map((x) => [x.title, x.kind, x.check ?? false]),
      [
        ['Phone', 'phone', true],
        ['Age', 'number', true],
        ['Date of birth', 'date', false],
      ],
    );
    const g = (await post<{ gathering: GatherNow }>('/gatherings', { plan: a.plan, timezone: 'UTC', how: 'links' }, 201)).gathering;
    // whoever sends the links another way finds them beside the names
    const file = await sheetOf(`/gatherings/${g.gatherId}/file`);
    assert.match(file, /Their page/);
    for (const x of g.people) assert.ok(file.includes(`https://xo.example/api${x.path!}`), x.label);
    const p = phone(g.people[0]!.path!);
    const one = await p.open();
    assert.match(one.html, /This is what we have/);
    assert.match(one.html, /07700 900100/);
    await p.send({ same: '1' });
    // another age than the list has: asked about where it is far off, and kept to be looked at
    const odd = await p.send({ v: '3o' }, '?at=a2');
    assert.equal(odd.status, 422);
    assert.match(odd.html, /That is no number/);
    const far = await p.send({ v: '900' }, '?at=a2');
    assert.match(far.html, /much more than usual here/);
    const next = await p.send({ v: '31' }, '?at=a2');
    assert.equal(next.h1, 'Your date of birth');
    assert.match((await p.send({ v: day(20) })).html, /still to come/);
    assert.match((await p.send({ v: day(-100) })).html, /less than two years ago/);
    assert.equal((await p.send({ v: '1994-02-03' })).h1, 'That is everything. Thank you.');
    let me = (await now(g.gatherId)).people[0]!;
    assert.deepEqual(
      me.pieces.map((x) => [x.state, x.value]),
      [
        ['in', '07700 900100'],
        ['look', '31'],
        ['in', '3 February 1994'],
      ],
    );
    assert.equal(me.pieces[1]!.look, 'The list says 30');
    await post(`/gatherings/${g.gatherId}/seen`);
    assert.equal((await rows()).col('Age')[0], '30', 'not before somebody says so');
    assert.deepEqual((await rows()).heads.at(-1), 'Date of birth', 'a new column');
    await post(`/gatherings/${g.gatherId}/right`, { person: me.id, piece: 'a2' });
    assert.equal((await rows()).col('Age')[0], '31');

    // asked once more, with the reason; typed in for somebody who rang
    await post(`/gatherings/${g.gatherId}/again`, { person: me.id, piece: 'a3', why: 'Is it 1994 or 1949?' });
    me = (await now(g.gatherId)).people[0]!;
    assert.equal(me.standing, 'some');
    assert.match((await p.open('?')).html, /Asked once more: Is it 1994 or 1949\?/);
    await p.send({ v: '1949-02-03' });
    await post(`/gatherings/${g.gatherId}/seen`);
    assert.equal((await rows()).col('Date of birth')[0], '1949-02-03', 'their own answer takes the place of their own answer');
    await post(`/gatherings/${g.gatherId}/type`, { person: g.people[1]!.id, piece: 'a1', value: '07700 900555' });
    assert.equal((await rows()).col('Phone')[1], '07700 900555');
    // a new link ends the old ones; ended, nothing opens
    await post(`/gatherings/${g.gatherId}/links`);
    assert.equal((await phone(g.people[0]!.path!).open()).h1, 'This page is closed');
    const fresh = (await now(g.gatherId)).people[0]!.path!;
    assert.equal((await phone(fresh).open()).status, 200);
    await post(`/gatherings/${g.gatherId}/end`);
    assert.equal((await phone(fresh).open()).status, 404);
  });
});

test('one link anybody may open: each answer is a row, and secrets are not asked for', async () => {
  await withFair(async ({ ask, post, phone, now, get }) => {
    const a = await ask('make a sign-up form for the open day with name, email, how many people are coming and any allergies');
    assert.equal(a.kind, 'gather');
    assert.deepEqual(
      [a.plan!.mode, a.plan!.purpose, a.plan!.asks.map((x) => x.kind)],
      ['open', 'the open day', ['text', 'email', 'number', 'text']],
    );
    const g = (await post<{ gathering: GatherNow }>('/gatherings', { plan: a.plan, timezone: 'UTC', how: 'links' }, 201)).gathering;
    for (const [name, many] of [
      ['Noor Haddad', '3'],
      ['Leo Falk', '2'],
    ] as const) {
      const p = phone(g.path!);
      assert.equal((await p.open()).h1, 'Your name');
      assert.equal((await p.send({ v: name })).h1, 'Your email');
      assert.match((await p.send({ v: 'noor.example' })).html, /no email address/);
      await p.send({ v: `${name.split(' ')[0]!.toLowerCase()}@mail.example` });
      await p.send({ v: many });
      const end = await p.send({ none: '1' });
      assert.equal(end.h1, 'That is everything. Thank you.');
    }
    // a program that fills in the box no person sees is nobody
    await phone(g.path!).send({ v: 'Buy now', website: 'http://spam.example' });
    await post(`/gatherings/${g.gatherId}/seen`);
    const x = await now(g.gatherId);
    assert.deepEqual([x.count.people, x.people.map((p) => p.label)], [2, ['Leo Falk', 'Noor Haddad']]);
    assert.deepEqual(
      x.tally.map((t) => [t.ask, t.sum ?? t.bars]),
      [
        ['a3', 5],
        ['a4', [{ label: 'None', count: 2 }]],
      ],
      'added up from the answers',
    );
    const sources = (await get<{ sources: { originalFilename: string }[] }>('/sources')).sources
      .map((s) => s.originalFilename)
      .filter((x) => !/^Sample/.test(x));
    assert.deepEqual(sources, ['Open day.csv'], 'a list of this workspace, once');
    const how = await ask('how many people are coming in total?');
    assert.notEqual(how.kind, 'gather');

    const bank = await ask('make a form with name, bank account number and shoe size');
    assert.deepEqual([bank.plan!.asks.map((y) => y.title), bank.draft!.refused], [['Name', 'Shoe size'], ['Bank account number']]);
    await post('/gatherings', { plan: { ...bank.plan, asks: [{ id: 'a1', title: 'Card number', kind: 'text' }] }, how: 'links' }, 412);
  });
});
