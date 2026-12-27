/** ADR 0133: what people of four trades ask for, read without a model, and the ways to it tried on their rows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindPlan, groupDatasets, type PlanWorkspace } from '@xo/understanding';
import {
  actsIn,
  checkWant,
  condWords,
  messageOf,
  proposalOf,
  readWant,
  sentenceOf,
  waysFor,
  whenWords,
  type MeansHere,
} from '../src/index.js';

const TODAY = '2026-12-26';
const day = (n: number) => new Date(Date.parse(TODAY) - n * 86_400_000).toISOString().slice(0, 10);
const of = <T>(a: readonly T[], i: number, k = 1): T => a[Math.floor(i / k) % a.length]!;
const list = (filename: string, head: string[], n: number, f: (i: number) => (string | number)[]) => ({
  sourceId: filename,
  filename,
  rows: [head, ...Array.from({ length: n }, (_, i) => f(i).map(String))],
});
const here = (...docs: ReturnType<typeof list>[]): PlanWorkspace => ({ datasets: groupDatasets(docs), files: [], members: [] });
const people = ['Isla Reid', 'Callum Fraser', 'Priya Nair', 'Ewan Muir', 'Sofia Rossi', 'Tom Baird', 'Aileen Grant', 'Marek Nowak'];
const mail = (p: string) => `${p.split(' ')[0]!.toLowerCase()}@mail.example`;
const bikes = here(
  list('repairs.csv', ['Job no', 'Received', 'Shop', 'Customer', 'Email', 'Price (£)', 'Status'], 80, (i) => [
    `R-${2000 + i}`,
    day(80 - i),
    of(['Leith', 'Cowgate', 'Portobello'], i),
    people[i % 8]!,
    mail(people[i % 8]!),
    20 + ((i * 13) % 120),
    i > 70 ? 'Ready' : i > 60 ? 'In work' : 'Collected',
  ]),
  list('stock.csv', ['Item', 'Supplier', 'Supplier email', 'In stock', 'Reorder level'], 40, (i) => [
    `${of(['Inner tube', 'Chain', 'Saddle'], i)} ${i}`,
    of(['Nordic Parts', 'Alba Cycles'], i),
    of(['orders@nordic.example', 'sales@alba.example'], i),
    (i * 7) % 30,
    10,
  ]),
);
const clinic = here(
  list('Appointments.xlsx', ['Appointment no', 'Date', 'Clinician', 'Patient', 'Patient email', 'Status'], 120, (i) => [
    `A-${i}`,
    day(90 - i),
    of(['Dr Rao', 'Dr Ellis'], i),
    people[i % 8]!,
    i % 9 ? mail(people[i % 8]!) : '',
    i > 90 ? 'Booked' : of(['Attended', 'Cancelled', 'No show', 'Attended'], i),
  ]),
);
const school = here(
  list('Trip payments.csv', ['Child', 'Class', 'Parent email', 'Amount due', 'Amount paid', 'Consent form'], 60, (i) => [
    `Child ${i}`,
    of(['3A', '3B', '4A'], i),
    `parent${i}@mail.example`,
    24,
    i % 3 ? 24 : i % 6 ? 10 : 0,
    i % 4 ? 'Yes' : '',
  ]),
  list('Library loans.csv', ['Book', 'Pupil', 'Borrowed', 'Return by', 'Returned'], 90, (i) => [
    `Book ${i}`,
    `Child ${i % 40}`,
    day(100 - i),
    day(86 - i),
    i % 3 ? day(80 - i) : '',
  ]),
);
const agency = here(
  list('Leads.xlsx', ['Company', 'Contact', 'Contact email', 'Stage', 'Value (€)', 'Last contacted'], 70, (i) => [
    `Company ${i}`,
    people[i % 8]!,
    `c${i}@co.example`,
    of(['New', 'Talking', 'Proposal sent', 'Won', 'Lost'], i),
    500 + ((i * 731) % 20_000),
    day((i * 3) % 120),
  ]),
);

test('people say what they want in their own words, and XO finds the list, the rows and what is to be done', () => {
  for (const [ws, q, want] of [
    [bikes, 'email every customer whose repair is ready', 'reach Repairs: status is Ready; once'],
    [
      bikes,
      'chase repairs that have been ready for more than a week',
      'reach Repairs: received was more than 7 days ago, status is Ready; once',
    ],
    [bikes, 'I want fewer repairs sitting uncollected', 'aim Repairs: status is not Collected; once'],
    [bikes, 'which items are we going to run out of?', 'list Stock: in stock is at most its reorder level; once'],
    [
      bikes,
      'list stock below its reorder level every Monday',
      'list Stock: in stock is under its reorder level; every Monday at 09:00 (UTC)',
    ],
    [
      bikes,
      'keep an eye on stock and warn me before we run out',
      'watch Stock: in stock is at most its reorder level; whenever the list changes',
    ],
    [bikes, 'write an email to Nordic Parts asking for a price list', 'reach Stock: supplier is Nordic Parts; once'],
    [clinic, 'email patients who did not show that they can book again', 'reach Appointments: status is No show; once'],
    [clinic, 'tell me when someone cancels', 'watch Appointments: status is Cancelled; whenever the list changes'],
    [clinic, 'list the appointments with Dr Rao next 7 days', 'list Appointments: clinician is Dr Rao, date is in the next 7 days; once'],
    [school, 'chase parents who have not paid for the trip', 'reach Trip payments: amount paid is under its amount due; once'],
    [school, 'email the parents who have not sent the consent form', 'reach Trip payments: no consent form; once'],
    [school, 'which books are overdue?', 'list Library loans: return by has passed, no returned; once'],
    [agency, 'follow up with leads we have not contacted for a month', 'reach Leads: last contacted was more than 30 days ago; once'],
    [agency, 'which leads are worth more than 10000?', 'list Leads: value (€) is over 10000; once'],
  ] as const) {
    const r = readWant(q, ws);
    assert.ok(r.want !== undefined && r.sure === true, q);
    const w = r.want;
    assert.equal(checkWant(w, ws), undefined, q);
    const name = ws.datasets.find((d) => d.id === w.about)!.label;
    assert.equal(`${w.act} ${name}: ${w.where.map(condWords).join(', ')}; ${whenWords(w.when)}`, want, q);
    assert.deepEqual(r.unused, [], q);
  }
});

test('what is not understood is said, never passed over', () => {
  // a "not" with nothing it belongs to
  const lost = readWant('email the customers that are not happy', bikes);
  assert.equal(lost.lost, true);
  assert.deepEqual(lost.unused, ['happy']);
  // work XO has no way for: the rows it is about are still a start
  const order = readWant('order more of everything below the reorder level', bikes);
  assert.deepEqual([order.gap, order.want?.act, order.want?.where.length], ['order', 'list', 1]);
  // nothing here is about that
  assert.equal(readWant('make a poster for the winter offer', bikes).want, undefined);
  assert.equal(readWant('what is the weather like', bikes).sure, undefined);
  // the kind of request is told by its verbs, in any order
  assert.deepEqual(actsIn('text customers when it is ready'), { acts: ['reach'], channel: 'text' });
  assert.equal(actsIn('write a reply to a customer').acts[0], 'write');
});

const MEANS: MeansHere = { sending: true, destinations: [], model: false };
test('each way is tried on today’s rows, and the best comes first with why', async () => {
  const r = readWant('email every customer whose repair is ready', bikes);
  const f = await waysFor(r.want!, bikes, MEANS, TODAY, { asked: r });
  assert.deepEqual([f.rows.of, f.rows.count], [80, 9]);
  const [first] = f.ways;
  // nine repairs of eight people: one email each
  assert.deepEqual([first!.act, first!.best, first!.reaches, first!.needs], ['reach', true, 8, []]);
  assert.ok(first!.because.includes('What you asked for'));
  assert.equal(f.ways.filter((w) => w.best).length, 1);
  // an aim: what does something about it comes with the number
  const aim = readWant('I want fewer no shows', clinic);
  const g = await waysFor(aim.want!, clinic, { ...MEANS, sending: false }, TODAY, { asked: aim });
  assert.deepEqual(
    g.ways.slice(0, 2).map((w) => [w.act, w.needs.length]),
    [
      ['aim', 0],
      ['reach', 1],
    ],
  );
  // people without an address are counted, with the reason
  const all = await waysFor({ ...aim.want!, act: 'reach', where: [] }, clinic, MEANS, TODAY);
  const mailWay = all.ways.find((w) => w.act === 'reach')!;
  assert.equal(mailWay.left[0]!.count, 14);
  assert.match(mailWay.left[0]!.why, /no address/);
});

test('what a business chose before, and how it went, moves a way up; nothing else does', async () => {
  const r = readWant('which leads are at proposal sent?', agency);
  const before = await waysFor(r.want!, agency, MEANS, TODAY, { asked: r });
  assert.equal(before.ways[0]!.act, 'list');
  const past = { chosen: { reach: 6 }, went: [{ act: 'reach' as const, reached: 40, target: 40 }] };
  const after = await waysFor({ ...r.want!, act: 'watch' }, agency, MEANS, TODAY, { asked: { acts: ['watch'] }, past });
  const place = (x: typeof before, a: string) => x.ways.findIndex((w) => w.act === a);
  assert.ok(place(after, 'reach') <= 1);
  assert.ok(after.ways[place(after, 'reach')]!.because.some((b) => /chose this 6 times/.test(b)));
  assert.ok(after.ways[place(after, 'reach')]!.because.some((b) => /Reached 40 of 40/.test(b)));
});

test('one earlier choice does not turn round what is asked for now', async () => {
  const aim = readWant('I want fewer repairs sitting uncollected', bikes, 'UTC', TODAY);
  const once = { chosen: { reach: 1 }, went: [{ act: 'reach' as const, reached: 8, target: 8 }] };
  const f = await waysFor(aim.want!, bikes, MEANS, TODAY, { asked: aim, past: once });
  assert.equal(f.ways[0]!.act, 'aim');
});

test('an email says what the person said, once to each, with everything of theirs in it', async () => {
  const r = readWant('tell customers with a ready repair that they can collect their bike', bikes);
  const m = messageOf(r.want!, bikes, 'Harbour Cycles');
  assert.match(m.body, /You can collect your bike\./);
  const b = await bindPlan(proposalOf(r.want!, bikes, { sender: 'Harbour Cycles' }), bikes, sentenceOf(r.want!, bikes), TODAY);
  assert.equal(b.outcome, 'composed');
  if (b.outcome !== 'composed') return;
  assert.deepEqual(b.dropped, []);
  assert.equal(b.batch.messages.length, 8);
  const two = b.batch.messages.find((x) => x.records.length === 2)!;
  assert.equal(two.body.split('\n').filter((l) => l.startsWith('- ')).length, 2);
  assert.ok(b.plan.message?.send, 'sending is asked for, after a person approves');
  // a question is asked in a way that can be sent
  const ask = readWant('email leads at proposal sent asking if they have any questions', agency);
  assert.match(messageOf(ask.want!, agency).body, /Please let us know if you have any questions\./);
});

const lettings = here(
  list('Rent roll.xlsx', ['Flat', 'Tenant', 'Tenant email', 'Rent', 'Due date', 'Paid on', 'Lease ends'], 48, (i) => [
    `Flat ${i}`,
    `Tenant ${i}`,
    `t${i}@mail.example`,
    700 + i * 5,
    day(20 - i),
    i % 4 ? day(18 - i) : '',
    day(-i * 9),
  ]),
  list('Repairs reported.csv', ['Reported', 'Flat', 'Problem', 'Priority', 'Contractor', 'Fixed on'], 60, (i) => [
    day(60 - i),
    `Flat ${i % 48}`,
    of(['Leak', 'Boiler', 'Lock'], i),
    of(['High', 'Low'], i),
    of(['Pat', 'Sam'], i),
    i % 3 ? day(55 - i) : '',
  ]),
);
const gym = here(
  list('Members.csv', ['Member', 'Email', 'Plan', 'Status', 'Joined', 'Holiday left', 'Gift aid'], 90, (i) => [
    `Member ${i}`,
    `m${i}@mail.example`,
    of(['Basic', 'Family'], i),
    of(['Active', 'Frozen', 'Left'], i),
    day(400 - i * 4),
    i % 25,
    i % 2 ? 'Yes' : 'No',
  ]),
  list('Classes.csv', ['Class', 'Coach', 'Day', 'Booked', 'Capacity'], 40, (i) => [
    `Class ${i}`,
    of(['Ana', 'Lee'], i),
    day(-i),
    i % 12,
    11,
  ]),
);

test('days, amounts, what is owed and what is still to do are read as people say them', () => {
  for (const [ws, q, want] of [
    [lettings, 'every Friday send me the unpaid rents', 'watch Rent roll: no paid on; every Friday at 09:00 (UTC)'],
    [lettings, 'email tenants whose lease ends in the next 60 days', 'reach Rent roll: lease ends is in the next 60 days; once'],
    [
      lettings,
      'list repairs reported more than two weeks ago that are not fixed',
      'list Repairs reported: reported was more than 14 days ago, no fixed on; once',
    ],
    [lettings, 'chase tenants who are behind on rent', 'reach Rent roll: due date has passed, no paid on; once'],
    [gym, 'list members who joined last month', 'list Members: joined is after 2026-10-31, joined is before 2026-12-01; once'],
    [gym, 'let me know when a class is full', 'watch Classes: booked is at least its capacity; whenever the list changes'],
    // the number belongs to the words after it, not to a time gone by
    [gym, 'remind members with more than 10 days holiday left to book it', 'reach Members: holiday left is over 10; once'],
    [gym, 'get more members to sign up for gift aid', 'aim Members: gift aid is Yes; once'],
  ] as const) {
    const r = readWant(q, ws, 'UTC', TODAY);
    assert.ok(r.want !== undefined, q);
    assert.equal(checkWant(r.want, ws), undefined, q);
    const name = ws.datasets.find((d) => d.id === r.want!.about)!.label;
    assert.equal(`${r.want.act} ${name}: ${r.want.where.map(condWords).join(', ')}; ${whenWords(r.want.when)}`, want, q);
    assert.equal(r.lost, undefined, q);
  }
  const top = readWant('list the ten highest rents', lettings, 'UTC', TODAY);
  assert.deepEqual(top.want?.top, { column: 'Rent', n: 10 });
});

test('nobody is written to by mistake: a “not” that was not understood, or a name with no address', async () => {
  const lost = readWant('email the customers that are not happy', bikes, 'UTC', TODAY);
  const f = await waysFor(lost.want!, bikes, MEANS, TODAY, { asked: lost });
  assert.notEqual(f.ways[0]!.act, 'reach');
  // "remind Dr Rao …": the addresses in that list are the patients'
  const rao = readWant('remind Dr Rao about the appointments', clinic, 'UTC', TODAY);
  assert.equal(rao.noAddress, 'Dr Rao');
  const g = await waysFor(rao.want!, clinic, MEANS, TODAY, { asked: rao });
  assert.equal(
    g.ways.some((w) => w.act === 'reach'),
    false,
  );
  // more people who have it: those to write to are the ones who have not
  const more = readWant('get more members to sign up for gift aid', gym, 'UTC', TODAY);
  const h = await waysFor(more.want!, gym, MEANS, TODAY, { asked: more });
  const others = h.ways.find((w) => w.act === 'reach')!;
  assert.deepEqual([others.title, others.where?.[0]?.value, others.reaches], ['Email the others', 'No', 45]);
});

test('what is to be said is taken from the words', () => {
  for (const [q, say] of [
    ['invite the active members to a lunch on 14 January', 'You are invited to a lunch on 14 January'],
    ['ask members if they want to renew', 'Please let us know if they want to renew'],
    ['remind the family members that classes start at 7', 'classes start at 7'],
    ['email members on the basic plan to pick a time', 'Please pick a time'],
  ] as const)
    assert.equal(readWant(q, gym, 'UTC', TODAY).want?.say, say, q);
});

test('any of several values, and the oldest or the newest few', () => {
  const read = (said: string) => readWant(said, bikes, 'UTC', TODAY).want;
  const any = read('email the customers of the repairs in Leith or Cowgate');
  const shop = any?.where.find((w) => w.column === 'Shop');
  assert.deepEqual([...(shop?.or ?? [])].sort(), ['Cowgate', 'Leith']);
  const old = read('email the customers of the five oldest repairs');
  assert.equal(old?.top?.n, 5);
  assert.equal(old?.top?.column, 'Received');
  assert.equal(old?.top?.day, true);
});
