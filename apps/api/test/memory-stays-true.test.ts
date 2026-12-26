// ADR 0125 and 0126: lines somebody should look at again, and what passes between the team's memory and the assistants people use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { against, rowAgainst } from '../src/team-memory/otherwise.js';
import { doubtsIn, endsOn, Library, type Said } from '../src/team-memory/doubt.js';
import { folderNameOf } from '../src/team-memory/file.js';
import type { Fact } from '../src/team-memory/service.js';
import { assistant, joins, said, world } from './assistant-world.js';

test('a sentence says otherwise only where it speaks of the same thing with another figure, day or "no longer"', () => {
  for (const [line, other, is] of [
    ['Refunds are paid within 14 days', 'From 1 January refunds are paid within 10 days.', 'otherwise'],
    ['Refunds are paid within 14 days', 'Refunds are paid within 14 days of the request.', 'same'],
    ['The studio closes at 6 pm on Friday', 'On Friday the studio closes at 7 pm.', 'otherwise'],
    ['The studio closes at 6 pm on Friday', 'The studio closes at 18:00 on Friday.', 'same'],
    ['Quotes are signed by two people', 'Quotes are signed by three people from now on.', 'otherwise'],
    ['We accept cheques from schools', 'We no longer accept cheques from schools.', 'otherwise'],
    ['Deposits are 20% of the price', 'Deposits are 30 percent of the price', 'otherwise'],
    ['Reports are sent weekly to the board', 'Reports are sent monthly to the board', 'otherwise'],
    ['The Pune office closes at 6 pm', 'The Mumbai office closes at 7 pm', undefined],
    ['We keep records for 7 years', 'Backups are kept for 30 days', undefined],
    ['Room 12 is booked by the design team', 'Room 14 is booked by the design team', undefined],
    ['Parking costs 40 a day', 'Parking has 40 spaces', undefined],
  ] as const)
    assert.equal(against(line, other), is, `${line} / ${other}`);
  const row = 'Name: Riya Sen; Day rate: 4500; City: Pune';
  assert.equal(rowAgainst('The day rate for Riya Sen is ₹4,000', row), 'otherwise');
  assert.equal(rowAgainst('The day rate for Riya Sen is ₹4,500', row), 'same');
  assert.equal(rowAgainst('The day rate for Amit Rao is ₹4,000', row), undefined);
});
test('a line ends on the day its own words give', () => {
  const at = '2026-01-10T00:00:00Z';
  for (const [text, day] of [
    ['The office is closed until 5 February 2026', '2026-02-05'],
    ['Priya is on leave till 3 Feb', '2026-02-03'],
    ['The offer runs from 1 March 2026 to 31 March 2026', '2026-03-31'],
    ['We will move to the new office in June 2026', '2026-06-30'],
    ['The licence expires on 30/04/2026', '2026-04-30'],
    ['The studio opened on 4 May 2019', undefined],
    ['Prices went up on 1 January 2026', undefined],
    ['Two people sign every quote', undefined],
  ] as const)
    assert.equal(endsOn(text, at), day, text);
});
const fact = (factId: string, text: string, at: string, o: Partial<Fact> = {}): Fact => ({
  factId,
  text,
  at,
  by: 'me',
  from: { kind: 'person' },
  ...o,
});
test('what came after a line speaks for or against it; the older of two lines is asked about; time does the rest', () => {
  const now = new Date('2027-01-10T00:00:00Z');
  const doc = (text: string, asOf: string, source = 'Handbook.pdf'): Said => ({ source, asOf, text, row: false });
  const facts = [
    fact('a', 'Refunds are paid within 14 days', '2026-12-01T00:00:00Z'),
    fact('b', 'Quotes are signed by two people', '2026-01-01T00:00:00Z'),
    fact('c', 'The shop closes at 6 pm on Sunday', '2026-11-01T00:00:00Z'),
    fact('d', 'The shop closes at 5 pm on Sunday', '2026-12-01T00:00:00Z'),
    fact('e', 'We write in a friendly tone', '2026-03-01T00:00:00Z'),
    fact('f', 'Deliveries take 3 days', '2026-05-01T00:00:00Z'),
    fact('g', 'Hiring is on hold for now', '2026-09-01T00:00:00Z'),
    fact('h', 'Bookings are open until 3 January 2027', '2026-12-20T00:00:00Z'),
    fact('i', 'We write in a friendly tone to schools', '2026-06-01T00:00:00Z', { by: 'gone' }),
  ];
  const d = doubtsIn(
    facts,
    new Library([
      doc('Refunds are paid within 21 days.', '2026-11-01T00:00:00Z', 'Old.pdf'),
      doc('Refunds are paid within 10 days.', '2026-12-20T00:00:00Z'),
      doc('Quotes are signed by two people.', '2026-12-20T00:00:00Z'),
    ]),
    now,
    (id) => id === 'me',
  );
  assert.deepEqual(d.get('a'), {
    why: 'newer',
    source: 'Handbook.pdf',
    asOf: '2026-12-20T00:00:00Z',
    says: 'Refunds are paid within 10 days.',
  });
  assert.equal(d.get('b'), undefined, 'a newer document says the same');
  assert.deepEqual([d.get('c')?.why, d.get('d')?.why], ['other', undefined]);
  assert.equal(d.get('e'), undefined, 'a habit is asked about once a year');
  assert.equal(d.get('f')?.why, 'long');
  assert.equal(d.get('g')?.why, 'for_now');
  assert.equal(d.get('h')?.why, 'passed');
  assert.equal(d.get('i')?.why, 'long', 'sooner where whoever said it has left');
});

test('a newer document puts a line in doubt; the assistant is told both sides; one answer settles it and what it said before is kept', async () => {
  await world(async (x) => {
    const at = `${x.base}/team-memory`;
    const first = await x.ok('POST', at, {
      lines: [{ text: 'Refunds are paid within 14 days', topic: 'Refunds' }, { text: 'Quotes are signed by two people' }],
    });
    assert.deepEqual((await x.ok('GET', `${at}/doubts`)).ask, []);
    await x.ok('POST', `${x.base}/inside`, { on: true });
    const { client } = await assistant(x).signIn();
    const ask = async () =>
      said(await client!.callTool({ name: 'search_company_knowledge', arguments: { question: 'Within how many days are refunds paid?' } }));
    assert.doesNotMatch(await ask(), /IN DOUBT:|IN DOUBT, nobody/);
    const up = await x.server.request(
      'POST',
      `${x.base}/sources?filename=policy.txt`,
      Buffer.from('Our policy.\n\nFrom 1 January refunds are paid within 10 days.\n'),
    );
    assert.equal(up.status, 201);
    const d = await x.ok('GET', `${at}/doubts`);
    assert.deepEqual(
      d.ask.map((q: any) => [q.text, q.doubt.why, q.doubt.source, q.doubt.says]),
      [['Refunds are paid within 14 days', 'newer', 'policy.txt', 'From 1 January refunds are paid within 10 days.']],
    );
    assert.deepEqual([d.pressing, d.total], [1, 1]);
    assert.match(
      await ask(),
      /Refunds are paid within 14 days \(.*IN DOUBT, nobody has settled it yet: a newer document, “policy\.txt” of [\d-]+, says “From 1 January refunds are paid within 10 days\./,
    );
    assert.equal((await x.ok('GET', `${x.base}/companies/attention`)).inDoubt, 1);

    const id = d.ask[0].factId;
    const v = await x.ok('POST', `${at}/lines/${id}`, { text: 'Refunds are paid within 10 days', source: 'policy.txt' });
    const l = v.lines.find((y: any) => y.factId === id);
    assert.deepEqual(
      [l.text, l.from, l.label, l.was.map((w: any) => w.text)],
      ['Refunds are paid within 10 days', 'file', 'policy.txt', ['Refunds are paid within 14 days']],
    );
    assert.equal((await x.ok('GET', `${at}/doubts`)).total, 0);
    assert.doesNotMatch(await ask(), /nobody has settled/);
    // or it holds after all, and the document is not brought up again
    await x.ok('POST', at, { lines: [{ text: 'Quotes are signed by 2 people at most' }], anyway: true });
    assert.equal(first.lines.length, 2);
  });
});

test('a copy for an assistant that cannot sign in is in the open format, leaves out what is in doubt, and is known to be out of date', async () => {
  await world(async (x) => {
    const at = `${x.base}/team-memory`;
    assert.equal((await x.server.request('POST', `${at}/copy`, { for: 'claude' })).status, 412, 'nothing to take');
    await x.ok('POST', at, {
      lines: [{ text: 'Quotes are signed by two people', topic: 'Quotes' }, { text: 'The offer runs until 1 May 2020' }],
      howTos: [
        {
          title: 'Reply to a complaint',
          when: 'Someone writes that <something> went wrong',
          body: 'Say sorry once.\n\nName the next step.',
        },
        { title: 'शिकायत का जवाब', when: 'जब कोई शिकायत करे', body: 'एक बार माफ़ी माँगें।' },
      ],
    });
    const c = await x.ok('POST', `${at}/copy`, { for: 'chatgpt' });
    assert.equal(c.held, 1);
    assert.deepEqual(c.files.map((f: any) => f.path).slice(0, 2), ['what-our-team-knows/SKILL.md', 'reply-to-a-complaint/SKILL.md']);
    for (const f of c.files) {
      const [, head, body] = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(f.text)!;
      const y = parse(head!) as any;
      assert.equal(y.name, f.path.split('/')[0]);
      assert.match(y.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert.ok(y.name.length <= 64 && y.description.length > 0 && y.description.length <= 1024 && !/[<>]/.test(y.description));
      assert.ok(Object.values(y.metadata).every((v) => typeof v === 'string'));
      assert.ok(body!.trim().length > 0 && !f.text.includes('2020'));
    }
    assert.deepEqual(
      c.copies.map((k: any) => [k.for, k.linesChanged, k.changed, k.gone]),
      [['chatgpt', false, [], 0]],
    );
    await x.ok('POST', at, {
      howTos: [
        { title: 'Reply to a complaint', when: 'Someone writes that <something> went wrong', body: 'Say sorry once. Offer a refund.' },
      ],
    });
    const later = await x.ok('GET', `${at}/mine`);
    assert.deepEqual(
      later.copies.map((k: any) => [k.for, k.linesChanged, k.changed]),
      [['chatgpt', false, ['Reply to a complaint']]],
    );
    assert.equal(folderNameOf('Claude: reply — to a (hard) complaint!', 'ht_1'), 'reply-to-a-hard-complaint');
  });
});

test('what a person left out of a download is remembered as marks, for them alone', async () => {
  await world(async (x) => {
    const mine = `${x.base}/team-memory/mine`;
    assert.deepEqual(await x.ok('GET', mine), { salt: null, left: [], last: null, copies: [] });
    const salt = '0123456789abcdef'.repeat(2);
    const a = await x.ok('POST', mine, { salt, left: ['aaaaaaaa', 'bbbbbbbb'], from: 'claude', newest: '2026-12-20T10:00:00Z' });
    assert.deepEqual([a.salt, a.left, a.last.newest], [salt, ['aaaaaaaa', 'bbbbbbbb'], '2026-12-20T10:00:00.000Z']);
    const b = await x.ok('POST', mine, { salt, left: ['bbbbbbbb', 'cccccccc'], from: 'claude', newest: '2026-12-01T10:00:00Z' });
    assert.deepEqual([b.left.length, b.last.newest], [3, '2026-12-20T10:00:00.000Z']);
    assert.equal(
      (await x.server.request('POST', mine, { salt, left: ['Our wages went up'], from: 'claude' })).status,
      400,
      'a line itself is not taken',
    );
    assert.equal((await x.server.request('POST', mine, { salt: 'f'.repeat(32), left: [], from: 'claude' })).status, 412);
    const ben = await joins(x, 'ben', 'reviewer');
    assert.deepEqual((await x.ok('GET', mine, undefined, ben)).left, []);
    assert.deepEqual((await x.ok('POST', mine, { again: true })).left, []);
  });
});
