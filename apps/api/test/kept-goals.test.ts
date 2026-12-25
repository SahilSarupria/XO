/**
 * ADR 0102 end to end, for a made-up joinery that is owed money by two cafés:
 *
 *   - a goal starts from the number as it is, taken by XO from the ledger; it cannot be typed in, and one already met is refused;
 *   - it says who is holding it back, how much, and the one next step, and that changes as the other company answers;
 *   - the scheduler measures it once a day; when the money is in, it is reached, and the result says from what to what;
 *   - a target moved later is seen as moved; closing says whether it was reached from the readings, whoever closes it;
 *   - a number only a person can read is taken from the person and shown as theirs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { keepGoalsDue } from '../src/kept-goals/daily.js';
import { composeBrief } from '../src/notifications/daily-brief.js';

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
type Goal = {
  goal: {
    goalId: string;
    status: string;
    measuredFrom: string;
    readings: { value: number; basis: Record<string, unknown> }[];
    changes?: unknown[];
    closed?: { reached: boolean };
  };
  course: { state: string; progress: number };
  inWords: string;
  result: { from: number; to: number; change: number } | null;
  holdingBack: { what: string; amount: number; count: number; why: string; next: { action: string; say: string; ref?: string } }[];
};

test('a goal is measured from the records, says what holds it back, and is reached when the number gets there', async () => {
  await withTempDir('xo-goals-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', { name: 'Northside Joinery' })).json<{ workspaceId: string }>().workspaceId;
      const call = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
        const r = await server.request(method, `/workspaces/${ws}${path}`, body as never);
        assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      const { ledger } = await call<{ ledger: { ledgerId: string } }>('POST', '/ledgers', {
        name: 'Sales',
        policy: { currency: 'INR' },
        intake: {},
      });
      const log = (e: unknown) => appendFile(join(dir, ws, 'ledgers', ledger.ledgerId, 'events.jsonl'), `${JSON.stringify(e)}\n`);
      const at = new Date(Date.now() - 40 * 86_400_000).toISOString();
      for (const [reference, party, amount, due] of [
        ['NJ-1', 'Kettle & Co', 9000, -30],
        ['NJ-2', 'Kettle & Co', 1000, -5],
        ['NJ-3', 'Bean There', 4000, -12],
        ['NJ-4', 'Bean There', 7000, 20],
      ] as const)
        await log({
          type: 'expected.recorded',
          at,
          item: { id: `exp:${reference}`, reference, party, amount, dueDate: day(due), evidence: [{ sourceId: 's' }] },
        });

      type Measures = { measures: { measure: { kind: string; what?: string }; value: number; from: string }[] };
      const { measures } = await call<Measures>('GET', '/kept-goals/measures');
      assert.deepEqual(
        measures.map((m) => [m.measure.what ?? m.measure.kind, m.value]),
        [
          ['overdue', 14000],
          ['open', 21000],
          ['disputed', 0],
          ['settled_share', 0],
        ],
      );

      const measure = { kind: 'ledger', ledgerId: ledger.ledgerId, what: 'overdue' };
      await call('POST', '/kept-goals', { title: 'x', measure, direction: 'down_to', target: 20000 }, [412]);
      await call('POST', '/kept-goals', { title: 'x', measure, direction: 'down_to', target: 1, by: '2020-01-01' }, [400]);
      const g = await call<Goal>('POST', '/kept-goals', {
        title: 'Overdue under ₹5,000',
        measure,
        direction: 'down_to',
        target: 5000,
        by: day(60),
      });
      const id = g.goal.goalId;
      assert.equal(g.goal.measuredFrom, 'overdue in “Sales”');
      assert.equal(g.goal.readings[0]!.value, 14000);
      assert.match(g.inWords, /₹14,000 now, target ₹5,000 by .* Too early/);
      assert.deepEqual(
        g.holdingBack.map((h) => [h.what, h.amount, h.count, h.next.action]),
        [
          ['Kettle & Co', 10000, 2, 'ask'],
          ['Bean There', 4000, 1, 'ask'],
        ],
      );
      assert.match(g.holdingBack[0]!.why, /2 lines, the oldest 30 days late; they have not been asked/);
      await call('POST', `/kept-goals/${id}/readings`, { value: 1 }, [412]);

      // asked, then answered: what holds it back and the next step follow
      const asked = await call<{ request: { requestId: string }; link: { path: string } }>('POST', '/both-sides', {
        ledgerId: ledger.ledgerId,
        party: 'Kettle & Co',
      });
      const first = async () => (await call<Goal>('GET', `/kept-goals/${id}`)).holdingBack[0]!;
      assert.deepEqual([(await first()).next.action, (await first()).why], ['remind', 'asked today, no answer yet']);
      await server.request(
        'POST',
        asked.link.path,
        Buffer.from(new URLSearchParams({ name: 'Asha', says_l1: 'paid', ref_l1: 'UTR 9', says_l2: 'agree', send: 'answers' }).toString()),
        { authorization: '', 'content-type': 'application/x-www-form-urlencoded' },
      );
      assert.equal((await first()).next.action, 'take_answers');
      await call('POST', `/both-sides/${asked.request.requestId}/take`, {});
      const paid = await first();
      assert.deepEqual([paid.next.action, paid.amount, paid.count], ['find_payment', 10000, 2]);
      assert.match(paid.why, /they say 1 line is paid already/);

      // the scheduler measures once a day; the money is in, and the goal is reached
      const file = join(dir, ws, 'state', 'kept-goals', (await readdir(join(dir, ws, 'state', 'kept-goals')))[0]!);
      const kept = JSON.parse(await readFile(file, 'utf8')) as { readings: { at: string }[] };
      kept.readings[0]!.at = new Date(Date.now() - 10 * 86_400_000).toISOString();
      await writeFile(file, JSON.stringify(kept));
      await log({
        type: 'received.recorded',
        at: new Date().toISOString(),
        item: { id: 'rcv:1', date: day(0), amount: 10000, references: ['NJ-1', 'NJ-2'], evidence: [] },
      });
      await call('POST', `/ledgers/${ledger.ledgerId}/match`, {});
      const w = {
        get: async (x: string) =>
          x === ws
            ? { ok: true as const, value: { workspaceId: ws, identityId: 'test', createdAt: at } }
            : { ok: false as const, error: new Error('no') },
      };
      const d = { workspaceStore: w as never, dataConfig: { dataRootDir: dir } as never, env: {} };
      assert.equal(await keepGoalsDue(d, new Date(), true), 1);
      assert.equal(await keepGoalsDue(d, new Date(), true), 0, 'once a day');
      const done = await call<Goal>('GET', `/kept-goals/${id}`);
      assert.equal(done.course.state, 'reached');
      assert.equal(done.goal.readings.length, 2);
      assert.deepEqual([done.result!.from, done.result!.to, done.result!.change], [14000, 4000, -10000]);

      // the brief says it from the log alone
      const events = (
        await call<{ events: { event: string; target?: { id: string }; detail?: Record<string, unknown> }[] }>(
          'GET',
          '/audit/events?limit=100',
        )
      ).events;
      const brief = composeBrief({
        now: new Date(),
        since: new Date(Date.now() - 86_400_000),
        tasks: [],
        plans: [],
        audit: events.map((e) => ({
          event: e.event,
          result: 'succeeded',
          ...(e.target !== undefined ? { target: e.target.id } : {}),
          ...(e.detail !== undefined ? { detail: e.detail } : {}),
        })),
        setAside: { total: 0, groups: [] },
        stops: { instance: false, workspacePaused: false, named: 0 },
        limits: [],
      });
      assert.deepEqual(brief.xoDid, ['1 goal was reached.']);
      assert.match(brief.needsYou[0]!, /1 request to another company was answered/);

      // a harder target: it is seen as moved, and closing it says what the readings say
      const moved = await call<Goal>('PUT', `/kept-goals/${id}`, { target: 1000 });
      assert.equal(moved.course.state, 'too_early');
      assert.equal(moved.goal.changes!.length, 1);
      const closed = await call<Goal>('POST', `/kept-goals/${id}/close`, { note: 'good enough' });
      assert.deepEqual([closed.goal.status, closed.goal.closed!.reached], ['closed', false]);
      await call('POST', `/kept-goals/${id}/readings`, {}, [412]);

      // a number only a person can read
      const own = await call<Goal>('POST', '/kept-goals', {
        title: 'Google rating',
        measure: { kind: 'person', unit: { kind: 'count', noun: 'stars' } },
        direction: 'up_to',
        target: 4.5,
        startsAt: 3.9,
      });
      const after = await call<Goal>('POST', `/kept-goals/${own.goal.goalId}/readings`, { value: 4.6 });
      assert.equal(after.course.state, 'reached');
      assert.ok(
        after.goal.readings.every((r) => typeof r.basis['by'] === 'string'),
        'shown as the person’s',
      );
      const list = await call<{ goals: Goal[]; reached: number; open: number }>('GET', '/kept-goals');
      assert.deepEqual([list.goals.length, list.reached, list.open], [2, 1, 1]);
    } finally {
      await server.stop();
    }
  });
});
