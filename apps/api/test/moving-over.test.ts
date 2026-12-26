// ADR 0128: the work still done elsewhere, where each piece stands, and what a subscription still holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alike, nextOf, planStandings, renewsOn, type Piece, type Standing } from '../src/moving/service.js';
import { joins, world } from './assistant-world.js';

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('the next day a subscription renews, the last of a short month included', () => {
  assert.equal(renewsOn({ renews: '2026-01-31', every: 'month' }, '2026-02-10'), '2026-02-28');
  assert.equal(renewsOn({ renews: '2026-01-31', every: 'month' }, '2026-03-01'), '2026-03-31');
  assert.equal(renewsOn({ renews: '2024-02-29', every: 'year' }, '2026-03-01'), '2027-02-28');
  assert.equal(renewsOn({ renews: '2027-01-14', every: 'year' }, '2026-12-26'), '2027-01-14');
});
test('two ways of saying the same work are one; what differs in a word that matters is not', () => {
  assert.ok(
    alike(
      'Turn the class register into a table of who missed two classes',
      'Make a table of who missed two classes from the class register',
    ),
  );
  assert.ok(!alike('Write the weekly newsletter', 'Write the monthly rota for the crew'));
});
test('what is nearly through comes first, then what is set up, then what takes the most time', () => {
  const p = (id: string, minutes?: number): Piece => ({
    pieceId: id,
    words: id,
    where: 'claude',
    person: 'me',
    at: '2026-12-01',
    ...(minutes !== undefined ? { minutes } : {}),
  });
  const s = (piece: Piece, state: Standing['state'], perMonth: number, right?: Standing['right']): Standing => ({
    piece,
    state,
    perMonth,
    ...(right !== undefined ? { right } : {}),
  });
  const all = [s(p('a', 10), 'there', 21), s(p('b', 60), 'there', 4.3), s(p('c'), 'stays', 21), s(p('d', 90), 'let_go', 21)];
  assert.equal(nextOf(all)?.piece.pieceId, 'b');
  assert.equal(nextOf([...all, s(p('e', 1), 'set_up', 1)])?.piece.pieceId, 'e');
  assert.equal(nextOf([...all, s(p('e', 1), 'set_up', 1), s(p('f'), 'compared', 1, { inARow: 2, need: 3 })])?.piece.pieceId, 'f');
  assert.equal(nextOf([all[2]!, all[3]!]), undefined);
  const plan = {
    planId: 'x',
    where: 'claude' as const,
    name: 'Claude Team',
    renews: '2027-01-14',
    every: 'year' as const,
    notice: 5,
    by: 'me',
    at: '',
  };
  const [st] = planStandings({ schema: 'xo.moving.v1', pieces: [], plans: [plan], left: [] }, all, new Date('2026-12-26T10:00:00Z'));
  assert.deepEqual([st!.decideBy, st!.days, st!.still, st!.stays, st!.moved, st!.soon], ['2027-01-09', 14, 2, 1, 1, true]);
});

test('a person puts their own work on the list; XO says what it does itself, and what a subscription still holds', async () => {
  await world(async (x) => {
    const put = (pieces: unknown[], as?: Record<string, string>) => x.ok('POST', `${x.base}/moving/pieces`, { pieces }, as);
    let l = await put([
      { words: 'Send each member whose fee is due a reminder', where: 'claude', every: 'week', minutes: 40 },
      { words: 'Write a poem for the newsletter', where: 'claude', every: 'month' },
      { words: 'Translate the safety notice', where: 'other', app: 'DeepL' },
    ]);
    assert.deepEqual(
      l.pieces.map((p: any) => [p.state, p.person === null, p.mine, p.minutesAMonth]),
      [
        ['there', false, true, 172],
        ['there', false, true, null],
        ['there', false, true, null],
      ],
    );
    assert.equal(l.next, l.pieces[0].pieceId);
    // said again, it is the same piece of work
    l = await put([{ words: 'Remind each member whose fee is due', where: 'claude', every: 'month' }]);
    assert.deepEqual([l.pieces.length, l.pieces[0].every], [3, 'month']);

    // what stays stays, with why; what a person no longer asks for is let go
    l = await x.ok('POST', `${x.base}/moving/pieces/${l.pieces[1].pieceId}`, { stays: { why: 'It is better at poems' } });
    assert.deepEqual([l.pieces[1].state, l.pieces[1].stays.why], ['stays', 'It is better at poems']);
    l = await x.ok('POST', `${x.base}/moving/pieces/${l.pieces[2].pieceId}`, { letGo: true });
    assert.equal(l.pieces[2].state, 'let_go');

    // counted in the person's own browser: how much, never what
    l = await x.ok('POST', `${x.base}/moving/left`, {
      where: 'claude',
      newest: iso(-1),
      links: 7,
      documents: 2,
      lines: 11,
      howTos: 1,
      asked: [{ pieceId: l.pieces[0].pieceId, last: iso(-3) }],
    });
    assert.equal(l.pieces[0].asked.last, iso(-3));
    l = await x.ok('POST', `${x.base}/moving/plans`, {
      where: 'claude',
      name: 'Claude Team',
      seats: 5,
      price: { amount: 1500, currency: 'USD' },
      renews: iso(30),
      every: 'year',
      notice: 10,
    });
    const [p] = l.plans;
    assert.deepEqual([p.decideBy, p.days, p.still, p.stays, p.moved, p.left.links, p.counted, p.soon], [iso(20), 20, 1, 1, 0, 7, 1, true]);
    assert.deepEqual((await x.ok('GET', `${x.base}/companies/attention`)).renewing, [{ name: 'Claude Team', decideBy: iso(20) }]);

    // a colleague puts theirs on, and keeps no subscription
    const asha = await joins(x, 'asha', 'publisher');
    l = await put([{ words: 'Remind each member whose fee is due', where: 'claude' }], asha);
    assert.deepEqual([l.pieces.length, l.mayPlan], [4, false]);
    assert.equal((await x.server.request('POST', `${x.base}/moving/plans/${p.planId}/end`, {} as never, asha)).status, 403);
    const viewer = await joins(x, 'vera', 'viewer');
    assert.equal((await x.server.request('POST', `${x.base}/moving/pieces`, { pieces: [] } as never, viewer)).status, 403);
    for (const bad of [
      { words: 'The password is: Tr0ub4dor&3x', where: 'claude' },
      { words: 'x', where: 'nowhere' },
      { words: 'Do it', where: 'other' },
    ])
      assert.equal((await x.server.request('POST', `${x.base}/moving/pieces`, { pieces: [bad] } as never)).status, 400);
    // what is written down, without the ids and seals beside it
    const log = JSON.stringify(
      (await x.ok('GET', `${x.base}/audit/events?limit=200`)).events
        .filter((e: any) => e.event.startsWith('moving.'))
        .map((e: any) => [e.event, e.detail]),
    );
    assert.ok(log.includes('moving.plan_changed') && !/reminder|poem|1500|Claude Team/.test(log), log);
  });
});
test('where a piece of work stands follows what XO does: set up, side by side, done here, and not asked for there any more', async () => {
  await world(async (x) => {
    const guests = [
      ['Noor Achebe', 'noor', 3, '4 Jan 2027'],
      ['Otto Lind', 'otto', 1, '4 Jan 2027'],
      ['Quin Doyle', 'quin', 5, '6 Jan 2027'],
    ] as const;
    const csv = `Guest,Email,Nights,Arrives\n${guests.map(([n, e, k, d]) => `${n},${e}@inn.example,${k},${new Date(`${d} UTC`).toISOString().slice(0, 10)}`).join('\n')}\n`;
    assert.equal((await x.server.request('POST', `${x.base}/sources?filename=guests.csv`, Buffer.from(csv))).status, 201);
    const piece = async () => (await x.ok('GET', `${x.base}/moving`)).pieces[0];
    const words = 'Email the guests a reminder about their arrival';
    await x.ok('POST', `${x.base}/moving/pieces`, { pieces: [{ words, where: 'claude', every: 'week' }] });
    assert.equal((await piece()).state, 'there');

    const d = (await x.ok('POST', `${x.base}/workflow-designs`, { goal: 'Email every guest a reminder about their arrival' })).designs[0];
    const { workflow } = await x.ok('POST', `${x.base}/workflow-designs/${d.designId}/approve`, {
      digest: d.digest,
      acknowledgeWarnings: true,
    });
    let p = await piece();
    assert.deepEqual([p.state, p.workflow.workflowId, p.workflow.guessed], ['set_up', workflow.workflowId, true]);
    // it only looks like it: a person says so, and it is not taken for it again
    p = (await x.ok('POST', `${x.base}/moving/pieces/${p.pieceId}`, { not: workflow.workflowId })).pieces[0];
    assert.equal(p.state, 'there');
    p = (await x.ok('POST', `${x.base}/moving/pieces/${p.pieceId}`, { workflowId: workflow.workflowId })).pieces[0];
    assert.deepEqual([p.state, p.workflow.guessed], ['set_up', false]);

    const side = await x.ok('POST', `${x.base}/side-by-side`, { workflowId: workflow.workflowId, today: 'claude', need: 1 });
    p = await piece();
    assert.deepEqual([p.state, p.right], ['compared', { inARow: 0, need: 1 }]);
    const table = `| Guest | Nights | Arrival |\n|---|---|---|\n${guests.map(([n, , k, day]) => `| ${n} | ${k} | ${day} |`).join('\n')}`;
    await x.ok('POST', `${x.base}/side-by-side/${side.sideId}/times`, { text: table });
    assert.deepEqual((await piece()).right, { inARow: 1, need: 1 });
    await x.ok('POST', `${x.base}/side-by-side/${side.sideId}/take-over`, {});
    p = await piece();
    assert.equal(p.state, 'here');
    assert.equal(p.workflow.since.slice(0, 10), iso(0));

    // a download that goes further than that day: asked for since, it is still there; not asked for since, it is let go
    const left = (newest: string, last?: string) =>
      x.ok('POST', `${x.base}/moving/left`, {
        where: 'claude',
        newest,
        links: 0,
        documents: 0,
        lines: 0,
        howTos: 0,
        asked: last === undefined ? [] : [{ pieceId: p.pieceId, last }],
      });
    assert.equal((await left(iso(1), iso(1))).pieces[0].state, 'here');
    assert.equal((await left(iso(1), iso(-3))).pieces[0].state, 'let_go');
  });
});
