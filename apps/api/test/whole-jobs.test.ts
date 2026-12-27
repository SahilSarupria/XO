/**
 * ADR 0142, 0143 — several steps said in one sentence, seen as a line, started, and walked to the end: nobody is written to before a yes,
 * nobody after they are done, and everybody is accounted for. In a sandbox, so nothing leaves; no model is connected anywhere.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalFsBlobStore } from '@xo/storage';
import { TestServer, withTempDir } from './test-helpers.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { jobsDue } from '../src/whole-jobs/daily.js';
import { planFrom } from '../src/whole-jobs/model.js';
import { planWorkspace } from '../src/goals/workspace-view.js';
import type { WholeNow, WholeShown } from '../src/whole-jobs/look.js';

const DAY = 86_400_000;
const day = (n: number, from = Date.now()) => new Date(from + n * DAY).toISOString().slice(0, 10);
const NAMES = ['Asha', 'Ben', 'Cleo', 'Dev', 'Elin', 'Finn', 'Gita', 'Hugo'];
/** Eight people; those in `paid` have paid, and Hugo has no address. */
const members = (paid: readonly string[]) =>
  [
    'Member no,Name,Email,Phone,Plan,Renews,Paid',
    ...NAMES.map((n, i) =>
      [
        `K-${100 + i}`,
        n,
        n === 'Hugo' ? '' : `${n.toLowerCase()}@mail.example`,
        `07700 90010${i}`,
        i % 2 ? 'Yearly' : 'Monthly',
        day(10 + i),
        paid.includes(n) ? 'Yes' : 'No',
      ].join(','),
    ),
  ].join('\n');

async function studio(server: TestServer, dir: string) {
  const org = (await server.request('POST', '/organizations', { name: 'Kiln Street' })).json<{ orgId: string }>().orgId;
  const ws = (await server.request('POST', `/organizations/${org}/sandboxes`, {})).json<{ workspace: { workspaceId: string } }>().workspace
    .workspaceId;
  const base = `/workspaces/${ws}`;
  const put = async (csv: string, name = 'members.csv') => {
    const r = await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(csv));
    assert.ok(r.status === 201 || r.status === 200, r.bodyText);
  };
  const ask = async (text: string) => {
    const r = await server.request('POST', `${base}/ask`, { text, context: { place: 'home' }, timezone: 'Europe/London' });
    assert.equal(r.status, 200, r.bodyText);
    return r.json<{ answer: { kind: string; again?: true; jobId?: string } & Partial<WholeShown> }>().answer;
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
  const box = async () =>
    (await get<{ captured: { to: string[]; subject: string; body: string }[] }>('/sandbox')).captured.filter((x) => x.to !== undefined);
  const job = async (id: string) => (await get<{ job: WholeNow }>(`/whole-jobs/${id}`)).job;
  /** Every email that waits is read and approved, or refused. */
  const yes = async (id: string, action: 'approve' | 'reject' = 'approve', on?: number) => {
    for (const s of (await job(id)).stops)
      for (const w of s.waits) {
        const W = `/constructed-workflows/${w.workflowId}/runs/${w.runId}`;
        const run = (await get<{ run: { waitingFor: { runId: string; approvalId: string; digest: string }[] } }>(W)).run;
        for (const x of run.waitingFor)
          await post(`/constructed-workflows/${w.workflowId}/runs/${x.runId}/approvals/${x.approvalId}`, {
            action,
            digest: x.digest,
            ...(action === 'reject' ? { reason: 'not now' } : {}),
          });
      }
    if (on === undefined) return (await post<{ job: WholeNow }>(`/whole-jobs/${id}/go-on`)).job;
    await at(on, 13);
    return job(id);
  };
  /** The days go by: the scheduler looks at every job at that moment. */
  const at = async (days: number, hour = 10) => {
    const now = new Date(`${day(days)}T${String(hour).padStart(2, '0')}:00:00Z`);
    return jobsDue(
      {
        workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)),
        dataConfig: { dataRootDir: dir } as never,
        env: {},
        log: (m) => assert.fail(m),
      },
      now,
      true,
    );
  };
  return { org, ws, base, put, ask, post, get, box, job, yes, at };
}
const withStudio = (f: (s: Awaited<ReturnType<typeof studio>>, server: TestServer, dir: string) => Promise<void>) =>
  withTempDir('xo-whole-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      await f(await studio(server, dir), server, dir);
    } finally {
      await server.stop();
    }
  });
const adds = (j: WholeNow) => {
  const a = j.account!;
  assert.equal(
    a.done + a.left + a.through + a.gone + Object.values(a.at).reduce((x, y) => x + y, 0),
    a.all,
    'the parts add up to all of them',
  );
};

test('one sentence, the whole job: seen as a line, started, and followed until everybody is accounted for', async () => {
  await withStudio(async ({ put, ask, post, get, box, job, yes, at }) => {
    await put(members(['Asha', 'Ben']));
    const a = await ask("email everyone who hasn't paid, remind them after a week if they still haven't, then tell me who is left");
    assert.equal(a.kind, 'whole');
    assert.deepEqual(
      a.stops!.map((s) => [s.do, s.who, s.when]),
      [
        ['write', 'all', 'Right away'],
        ['write', 'open', '1 week later'],
        ['tell', 'open', '1 week later'],
      ],
    );
    assert.deepEqual(
      [a.count, a.stops![0]!.letter!.reaches, a.stops![0]!.letter!.noAddress, a.open, a.done],
      [6, 5, 1, 'not paid yet', 'paid'],
    );
    assert.match(a.stops![0]!.letter!.message.body, /We have you down as “not paid yet”/);
    assert.equal(a.noMail, undefined, 'a sandbox catches what would be sent');
    // what seems to be missing is offered, and nothing is added by itself
    assert.ok(a.offers!.some((o) => o.id === 'call'));
    assert.ok(!a.offers!.some((o) => o.id === 'remind'), 'a reminder is there already');
    const called = a.offers!.find((o) => o.id === 'call')!;
    const two = (await post<{ job: WholeShown }>('/whole-jobs/look', { plan: called.plan, asked: a.asked, timezone: 'Europe/London' })).job;
    assert.deepEqual(
      two.stops.map((s) => s.do),
      ['write', 'call', 'write', 'tell'],
    );
    assert.equal(two.stops[1]!.count, 1);

    const started = (
      await post<{ job: WholeNow }>('/whole-jobs', { plan: two.plan, asked: a.asked, timezone: 'Europe/London', added: ['call'] }, 201)
    ).job;
    const id = started.jobId;
    adds(started);
    assert.equal(started.state, 'yes');
    assert.equal((await box()).length, 0, 'nothing goes before a yes');
    // the same one, started twice by a second tap, is one
    assert.equal(
      (await post<{ job: WholeNow }>('/whole-jobs', { plan: two.plan, asked: a.asked, timezone: 'Europe/London' }, 201)).job.jobId,
      id,
    );

    const sent = await yes(id);
    assert.equal((await box()).length, 5);
    adds(sent);
    assert.equal(sent.people.find((p) => p.label === 'Hugo')!.missed, 'no_address');
    const call = sent.news.find((n) => n.kind === 'call')!;
    assert.deepEqual([call.count, call.line], [1, '1 person to call']);

    // two pay, a week goes by: only those who are left are written to, and only after a yes
    await at(3);
    assert.equal((await box()).length, 5, 'nothing is due before its day');
    await put(members(['Asha', 'Ben', 'Cleo', 'Dev']));
    await at(7);
    const later = await job(id);
    adds(later);
    assert.deepEqual([later.account!.done, later.stops[2]!.here, later.stops[2]!.waits[0]!.count], [2, 4, 3]);
    // one of them pays while the reminder waits for a yes: it is taken back, and written again without them
    await put(members(['Asha', 'Ben', 'Cleo', 'Dev', 'Elin']));
    await at(7, 12);
    const again = await job(id);
    assert.deepEqual([again.account!.done, again.stops[2]!.waits.length, again.stops[2]!.waits[0]!.count], [3, 1, 2]);
    await yes(id, 'approve', 7);
    const mails = await box();
    assert.equal(mails.length, 7);
    assert.ok(!mails.slice(0, 2).some((m) => /elin|cleo|dev/.test(m.to.join())), 'nobody who has paid is reminded');
    await at(13);
    assert.equal((await job(id)).state, 'going', 'they have a week for it');
    await at(14);
    const end = await job(id);
    adds(end);
    assert.equal(end.state, 'finished');
    assert.match(end.news.find((n) => n.kind === 'finished')!.line, /^All 6 accounted for: 3 paid, 3 not paid yet$/);
    const left = end.news.find((n) => n.kind === 'tell')!;
    assert.deepEqual([left.count, left.line], [3, '3 not paid yet']);

    // the parts are workflows of the one engine, and none of them runs by itself over everybody
    const wfs = (await get<{ workflows: { workflowId: string; part?: { jobId: string } }[] }>('/constructed-workflows')).workflows;
    assert.ok(wfs.length === 2 && wfs.every((w) => w.part?.jobId === id));

    // done again by its name, with whoever has not paid now
    await post(`/whole-jobs/${id}/name`, { name: 'Dues round' });
    const said = await ask('do the dues round');
    assert.deepEqual([said.kind, said.jobId, said.again], ['whole_job', id, true]);
    const second = (await post<{ job: WholeNow }>(`/whole-jobs/${id}/again`)).job;
    assert.deepEqual([second.account!.all, second.rounds, second.state], [3, 2, 'yes']);
    await yes(id);
    assert.equal((await box()).length, 9, 'the same letter goes again on another occasion, once');
  });
});

test('who has every step behind them and still needs it is never counted with those who are done', async () => {
  await withStudio(async ({ put, ask, post, job, yes, at, get }) => {
    await put(members(['Asha', 'Ben']));
    const a = await ask("email everyone who hasn't paid, remind them after a week if they still haven't, then tell me who is left");
    const plan = a.offers!.find((o) => o.id === 'thank')!.plan;
    const id = (await post<{ job: WholeNow }>('/whole-jobs', { plan, asked: a.asked, timezone: 'UTC' }, 201)).job.jobId;
    await yes(id);
    await put(members(['Asha', 'Ben', 'Cleo', 'Dev']));
    await at(7);
    const thank = (await job(id)).stops.find((s) => s.who === 'done')!;
    assert.deepEqual([thank.here, thank.waits[0]!.count], [2, 2], 'two have paid, and wait for a word of thanks');
    await yes(id, 'approve', 7);
    await at(14);
    const now = await job(id);
    adds(now);
    assert.deepEqual([now.state, now.account!.done, now.account!.at], ['going', 2, { end: 4 }]);
    assert.deepEqual(
      now.people
        .filter((p) => p.at === 'end')
        .map((p) => p.label)
        .sort(),
      ['Elin', 'Finn', 'Gita', 'Hugo'],
    );
    assert.equal(now.stops.find((s) => s.who === 'done')!.here, 0, 'nobody is thanked who has not paid');
    // one pays long after the last step: thanked then, and the others stay as they are
    await put(members(['Asha', 'Ben', 'Cleo', 'Dev', 'Elin']));
    await at(40);
    assert.deepEqual((await job(id)).account!.at, { [thank.id]: 1, end: 3 });
    await yes(id, 'approve', 40);
    await at(106);
    const end = await job(id);
    adds(end);
    assert.equal(end.state, 'finished');
    assert.match(end.news.find((n) => n.kind === 'finished')!.line, /^All 6 accounted for: 3 paid, 3 not paid yet$/);
    assert.equal((await get<{ jobs: WholeNow[] }>('/whole-jobs')).jobs[0]!.account!.left, 3);
  });
});

test('taken off by hand, told that it is time, refused, and ended: nobody is written to who should not be', async () => {
  await withStudio(async ({ put, ask, post, box, job, yes, at, get }) => {
    await put(members(['Asha']));
    // what no list shows waits for a person
    const a = await ask("tell the yearly members that the kiln is off on Tuesday, then let them know when it's back");
    assert.equal(a.kind, 'whole');
    const id = (await post<{ job: WholeNow }>('/whole-jobs', { plan: a.plan, timezone: 'UTC' }, 201)).job.jobId;
    await yes(id);
    const first = (await box()).length;
    assert.equal(first, 3, 'four yearly members, one with no address');
    await at(30);
    const waits = await job(id);
    assert.equal(waits.state, 'asked');
    assert.equal(waits.stops[1]!.here, 4);
    // it is said on Home, too
    const today = await ask('what needs me today?');
    assert.ok(
      (today as unknown as { items: { kind: string; line: string }[] }).items.some(
        (i) => i.kind === 'job' && /Say so, and it goes on/.test(i.line),
      ),
    );
    // one of them was told by phone
    const ben = waits.people.find((p) => p.label === 'Ben')!;
    await post(`/whole-jobs/${id}/off`, { who: [ben.key] });
    await post(`/whole-jobs/${id}/off`, { who: ['nobody'] }, 412);
    await post(`/whole-jobs/${id}/time`, { stop: a.stops![1]!.id });
    await post(`/whole-jobs/${id}/time`, { stop: a.stops![0]!.id }, 412);
    // refused: it did not reach them, and that is said
    const no = await yes(id, 'reject');
    assert.equal((await box()).length, first);
    adds(no);
    assert.ok(no.account!.missed >= 3);

    // ended while something waits: it is taken back
    const b = await ask("email everyone who hasn't paid, and tell me on Friday who still hasn't");
    const other = (await post<{ job: WholeNow }>('/whole-jobs', { plan: b.plan, timezone: 'UTC' }, 201)).job;
    const w = other.stops[0]!.waits[0]!;
    await post(`/whole-jobs/${other.jobId}/end`);
    const run = (await get<{ run: { state: string; waitingFor: unknown[] } }>(`/constructed-workflows/${w.workflowId}/runs/${w.runId}`))
      .run;
    assert.deepEqual([run.state, run.waitingFor.length], ['cancelled', 0]);
    assert.ok(!(await get<{ jobs: { jobId: string }[] }>('/whole-jobs')).jobs.some((x) => x.jobId === other.jobId));
  });
});

test('each one at their own time, every Monday, figures and files, and a list that cannot be read', async () => {
  await withStudio(async ({ put, ask, post, box, job, yes, at, base }, server) => {
    await put(members([]));
    await put(
      ['Day,Shop,Takings', ...Array.from({ length: 40 }, (_, i) => [day(-i - 1), i % 2 ? 'Market' : 'Studio', 20 + i].join(','))].join(
        '\n',
      ),
      'sales.csv',
    );
    const a = await ask('remind members a week before they renew, and thank them when they have paid');
    assert.equal(a.kind, 'whole');
    const id = (await post<{ job: WholeNow }>('/whole-jobs', { plan: a.plan, timezone: 'UTC' }, 201)).job.jobId;
    assert.equal((await job(id)).account!.all, 0, 'nobody is due a week before today');
    await at(3);
    assert.deepEqual(
      (await job(id)).people.map((p) => p.label),
      ['Asha'],
    );
    await at(4);
    await yes(id, 'approve', 4);
    assert.equal((await box()).length, 2);
    await put(members(['Asha']));
    await at(5);
    await yes(id, 'approve', 5);
    assert.ok((await box()).some((m) => m.to[0] === 'asha@mail.example' && /thank/i.test(m.subject)));

    const f = await ask('make an Excel file of the members who have not paid, one sheet for each plan');
    if (f.kind === 'whole') assert.ok(f.stops!.some((s) => s.do === 'file'));
    const w = await ask("every Monday, add up last week's takings by shop, put it in an Excel file and email it to me");
    assert.equal(w.kind, 'whole', JSON.stringify(w).slice(0, 300));
    const every = (await post<{ job: WholeNow }>('/whole-jobs', { plan: w.plan, timezone: 'UTC' }, 201)).job;
    assert.equal(every.state, 'between');
    await at(8);
    const ran = await job(every.jobId);
    assert.equal(ran.rounds, 1);
    const told = ran.news.find((n) => n.kind === 'file')!;
    const x = await server.request('GET', `${base}/whole-jobs/${every.jobId}/file?of=${told.id}`);
    assert.equal(x.status, 200, x.bodyText);
    assert.ok(Number(x.headers['content-length'] ?? 1) > 0);
    // seen is seen, for the one who looked
    await post(`/whole-jobs/${every.jobId}/seen`);
    assert.ok((await job(every.jobId)).news.every((n) => n.seen));

    // the list loses the column it goes by: nobody moves, and that is said once
    await put('Member no,Name,Email\nK-1,Asha,asha@mail.example\nK-2,Ben,ben@mail.example');
    await at(9);
    const blind = await job(id);
    assert.equal(blind.state, 'blind', JSON.stringify([blind.state, blind.blind]));
    adds(blind);
    await at(10);
    assert.equal((await job(id)).news.filter((n) => n.kind === 'blind').length, 1);
  });
});

test('what a model proposes counts only as far as the list bears it out', async () => {
  await withStudio(async ({ put, ws }, _server, dir) => {
    await put(members(['Asha']));
    const w = await new FsWorkspaceStore(new LocalFsBlobStore(`${dir}/ws`)).get(ws);
    assert.ok(w.ok);
    const world = await planWorkspace(w.value, { dataRootDir: dir } as never);
    const step = (o: Record<string, unknown>) => ({
      do: 'email',
      who: 'all',
      only: [],
      when: 'at_once',
      number: '',
      column: '',
      say: '',
      people: [],
      repeat_days: '',
      ...o,
    });
    const m = planFrom(
      {
        list: String(world.datasets.findIndex((d) => d.label === 'Members') + 1),
        only: [
          { column: 'Paid', test: 'is', value: 'No' },
          { column: 'Colour', test: 'is', value: 'Blue' },
        ],
        done: [{ column: 'Paid', test: 'is', value: 'Yes' }],
        or_answered: '',
        start: 'now',
        start_day: '',
        steps: [
          step({}),
          step({ do: 'remind', who: 'not_done', when: 'days_later', number: '10' }),
          step({ do: 'tell', who: 'not_done', people: ['Nobody Here'] }),
        ],
        cannot: '',
      },
      world,
      'UTC',
      'chase the unpaid',
    )!;
    assert.deepEqual(m.plan.where, [{ column: 'Paid', test: 'equals', value: 'No' }]);
    assert.deepEqual(m.doubts['s1'], ['Colour is Blue']);
    assert.deepEqual(m.unknown, ['Nobody Here']);
    assert.deepEqual(
      m.plan.stops.map((s) => s.who),
      ['all', 'open', 'open'],
    );
    assert.equal(
      planFrom({ list: '9', only: [], done: [], start: 'now', steps: [step({})] }, world, 'UTC', 'x'),
      undefined,
      'letters to a list that is not there',
    );
  });
});

test('who may start what, and what stops it before anybody is written to', async () => {
  await withTempDir('xo-whole-may-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir, workspacesDir: `${dir}/ws` });
    try {
      const w = await server.request('POST', '/workspaces', { name: 'Kiln Street' });
      assert.equal(w.status, 201, w.bodyText);
      const base = `/workspaces/${w.json<{ workspaceId: string }>().workspaceId}`;
      const up = (name: string, csv: string) => server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(csv));
      await up('members.csv', members(['Asha', 'Ben']));
      const look = async (b: unknown) => {
        const r = await server.request('POST', `${base}/whole-jobs/look`, b);
        assert.equal(r.status, 200, r.bodyText);
        return r.json<{ job: WholeShown | null }>().job;
      };
      const job = (await look({ text: "email everyone who hasn't paid, remind them after a week, then tell me who is left" }))!;
      assert.equal(job.noMail, true, 'said before anybody taps Start');
      const why = async (plan: unknown, more: object = {}) => {
        const r = await server.request('POST', `${base}/whole-jobs`, { plan, ...more });
        return [r.status, r.json<{ error: { context?: { reason?: string } } }>().error.context?.reason];
      };
      assert.deepEqual(await why(job.plan), [412, 'no_mail']);
      const tell = { ...job.plan, stops: [{ id: 's1', do: 'tell', to: ['id_nobody'], who: 'all', when: { kind: 'then' } }] };
      assert.deepEqual(await why(tell), [412, 'not_here']);
      assert.equal((await why({ ...job.plan, stops: [] }))[0], 400);
      assert.equal((await why({ ...job.plan, extra: 1 }))[0], 400);
      assert.equal((await why({ ...job.plan, where: [{ column: 'Colour', test: 'equals', value: 'Blue' }] }))[0], 412);
      assert.equal(await look({ text: 'what is our refund policy' }), null);

      // only told: whoever may set up work may start it, without a mailbox; the list is put right first, and what is unclear is asked
      await up('stock.csv', ['Item,Shelf,In stock', 'Glaze,A,4', 'Glaze ,A,4', 'Clay,B,9'].join('\n'));
      const tidy = (await look({ text: 'clean up the stock list, then make an Excel file of it and tell me' }))!;
      assert.equal(tidy.stops[0]!.do, 'tidy');
      assert.ok(tidy.stops[0]!.tidy !== undefined, 'what would change is there before it starts');
      const r = await server.request('POST', `${base}/whole-jobs`, { plan: tidy.plan });
      if (r.status === 412) assert.equal(r.json<{ error: { context: { reason: string } } }>().error.context.reason, 'list_asks');
      else {
        assert.equal(r.status, 201, r.bodyText);
        const done = r.json<{ job: WholeNow }>().job;
        assert.equal(done.state, 'finished');
        adds(done);
      }
      assert.equal((await server.request('GET', `${base}/whole-jobs/wj_00000000000000000000`)).status, 404);
      assert.equal((await server.request('GET', `${base}/whole-jobs/..%2Fx`)).status, 404);
    } finally {
      await server.stop();
    }
  });
});
