/** ADR 0137: a page written from the records, and a text held against them. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tablesIn } from '@xo/pictures';
import { addUp, fillIn, held, openIn, pageFor, readAsk, wordFile, type Options, type Page, type World } from '../src/index.js';

const csv = (s: string) =>
  s
    .trim()
    .split('\n')
    .map((l) => l.split(','));
const NAMES = ['Isla Reid', 'Tom Baird', 'Priya Nair', 'Hexa Labs GmbH'];
const jobs = [
  'Number,Date,Work,Customer,Email,Price (£),Status',
  ...Array.from({ length: 24 }, (_, i) => {
    const day = new Date(Date.UTC(2026, 9, 20 + i * 3)).toISOString().slice(0, 10);
    const n = NAMES[i % 4]!;
    return `W-${100 + i},${day},${['Full service', 'Repair', 'Cleaning'][i % 3]},${n},${n === 'Hexa Labs GmbH' ? 'orders@hexa.example' : `${n.split(' ')[0]!.toLowerCase()}@mail.example`},${[90, 40, 25][i % 3]! + (i % 2) * 10},${i === 5 || i === 13 ? 'Cancelled' : i > 20 ? 'Ready' : 'Done'}`;
  }),
].join('\n');
const prices = 'Service,Unit,Price (£)\nDesign,hour,95\nWorkshop,day,1200.50\nExtra revision,round,150';
const events =
  'Event,Day,Place,Booked\nOpen day,2027-01-16,Main hall,64\nCooking class,2027-01-23,Kitchen,20\nReading evening,2027-02-06,Library,11';
const guide = `# Guide\n\n## Opening\n\nUnlock the door at 8:45. Count the till: it must hold £100. The office opens at 9 am.\n\n## Closing\n\nWe close at 5 pm. Cash up, lock the till and set the alarm.\n\nCall us on 020 7946 0999.`;
const w: World = {
  business: 'Harbour Works',
  // a Sunday
  today: Date.parse('2026-12-27') / 86_400_000,
  words: [],
  open: ['2 decisions wait for you'],
  tables: [
    ...tablesIn({ key: 'jobs.csv', name: 'jobs.csv', tables: [{ rows: csv(jobs) }] }),
    ...tablesIn({ key: 'prices.csv', name: 'prices.csv', tables: [{ rows: csv(prices) }] }),
    ...tablesIn({ key: 'events.csv', name: 'events.csv', tables: [{ rows: csv(events) }] }),
  ],
  docs: [{ name: 'Guide.md', text: guide }],
};
const page = (q: string, o?: Options): Page => {
  const a = readAsk(q);
  assert.ok(a !== undefined, `not read: ${q}`);
  const p = pageFor(a, w, o);
  assert.ok(p !== undefined, `nothing written: ${q}`);
  return p;
};
const says = (p: Page, label: string) => p.blanks.find((b) => b.label === label)?.say.map((s) => s.say) ?? [];

test('what is wanted is read from the words, and what is no page is left alone', () => {
  for (const [q, what, called] of [
    ['write a letter to Isla Reid about her repair', 'message', 'letter'],
    ['please prepare a quote for two design hours', 'paper', 'quote'],
    ['turn the guide into a checklist', 'steps', 'checklist'],
    ['summarise the guide', 'summary', 'summary'],
    ['draft a job ad for a cook', 'notice', 'job ad'],
    ['write an update to Tom Baird that it is done', 'message', 'update'],
  ] as const) {
    const a = readAsk(q);
    assert.deepEqual([a?.what, a?.called], [what, called], q);
  }
  for (const q of ['how many jobs did we do last month?', 'what does the guide say about closing?', 'make a list of customers', 'tidy up'])
    assert.equal(readAsk(q), undefined, q);
  // a verb that could be for many is a page only where one person who is here is named
  assert.equal(readAsk('email everybody whose job is ready')?.loose, true);
  assert.equal(pageFor(readAsk('email everybody whose job is ready')!, w), undefined);
});

test('a message is about their own rows, says what was asked, and leaves open what only a person knows', () => {
  const p = page('reply to Isla Reid that her repair is ready');
  assert.equal(p.text.split('\n')[0], 'Hello Isla,');
  assert.match(p.text, /Your repair is ready/);
  assert.equal(p.to?.email, 'isla@mail.example');
  assert.match(p.text, /Kind regards,\nHarbour Works$/);
  // a company is not called by its first word
  assert.equal(page('write an email to Hexa Labs GmbH asking for a price list').text.split('\n')[0], 'Hello,');
  const sorry = page('draft an apology to Priya Nair for the delay');
  assert.match(sorry.text, /We are sorry for the delay\./);
  assert.deepEqual(openIn(sorry.text), ['What happened', 'What happens now']);
  assert.ok(sorry.pick !== undefined && sorry.pick.say.length > 1, 'which of hers it is can be chosen');
  const other = pageFor(readAsk('draft an apology to Priya Nair for the delay')!, w, { row: Number(sorry.pick!.say[2]!.id.slice(4)) })!;
  assert.match(other.text, new RegExp(sorry.pick!.say[2]!.label.split(', ')[1]!));
  // nobody was named: they are asked for, out of the list
  assert.ok(says(page('write a reply to a customer who says the repair took too long'), 'Name').includes('Tom Baird'));
  // "on Friday" is said with its day
  assert.match(page('write to Tom Baird that we cannot come before Friday').text, /before Friday 1 January 2027/);
});

test('a price comes from the records: the one there is, or those there were to choose from', () => {
  const p = page('prepare a quote for a full service for Isla Reid');
  assert.match(p.text, /\| Full service \| \[Price of full service\] \|/);
  assert.match(p.text, /\| Total \| \[Total\] \|/);
  const offered = p.blanks.find((b) => b.label === 'Price of full service')!.say;
  assert.ok(offered.length >= 2 && offered.every((s) => s.why !== undefined && s.from?.kind === 'row'), JSON.stringify(offered));
  assert.equal(addUp(fillIn(p.text, 'Price of full service', '£95')).match(/\| Total \| (.+?) \|/)?.[1], '£95');
  const q = page('prepare a quote for 3 design hours, a two day workshop and an extra revision for Hexa Labs GmbH');
  assert.match(q.text, /\| Workshop \| 2 \| £1,200\.50 \| £2,401 \|/);
  assert.match(q.text, /\| Total \|\s+\|\s+\| £2,836 \|/, q.text);
  // a line somebody changes is added up again
  assert.match(addUp(q.text.replace('| Workshop | 2 |', '| Workshop | 1 |')), /\| Total \|\s+\|\s+\| £1,635\.50 \|/);
});

test('what came to nothing is left out of a sum, and said', () => {
  const p = page('prepare a statement for Tom Baird with everything this year');
  assert.deepEqual(p.leftOut, { rows: 2, says: 'Cancelled' });
  assert.doesNotMatch(p.text, /W-105|W-113/);
  const all = page('prepare a statement for Tom Baird with everything this year', { all: true });
  assert.match(all.text, /W-105/);
  assert.equal(all.leftOut, undefined);
  const month = page('write a summary of november for the board');
  assert.ok(month.leftOut !== undefined, month.text);
});

test('a time is put in figures XO works out, each with how', () => {
  const p = page('write a summary of november for the board');
  assert.match(p.text, /# November 2026/);
  const figures = p.facts.filter((f) => f.from.kind === 'figure');
  assert.ok(figures.length >= 3 && figures.every((f) => f.from.kind === 'figure' && f.from.read.length > 5));
  assert.deepEqual(
    held(p.text, p.facts).filter((s) => s.is === 'unknown'),
    [],
  );
  const r = page('write a report on price by work in november');
  assert.match(r.text, /\| Full service \| £\d+ \|/);
});

test('steps and summaries are a document’s own sentences', () => {
  const p = page('turn the guide into a checklist for new staff');
  assert.match(p.text, /☐ Unlock the door at 8:45\./);
  assert.match(p.text, /☐ Cash up, lock the till and set the alarm\./);
  assert.doesNotMatch(p.text, /☐ The office opens/);
  const c = page('write instructions for closing');
  assert.match(c.text, /We close at 5 pm\.\n\n☐ Cash up/);
  for (const f of page('summarise the guide').facts) if (f.from.kind === 'text') assert.ok(guide.includes(f.from.sentence));
});

test('something for everybody: the day and the place of what it is about, and how to reach the business', () => {
  const p = page('make an announcement for the open day');
  assert.match(p.text, /# Open day\n\nDay: 16 January 2027\nPlace: Main hall/);
  // what is no business of the public is offered, not said
  assert.doesNotMatch(p.text, /64/);
  assert.deepEqual(says(p, 'How to reach you'), ['020 7946 0999']);
  assert.match(
    page('write an invitation to the cooking class for Tom Baird').text,
    /You are invited to our cooking class\.\n\n- Day: 23 January 2027/,
  );
  assert.match(page('draft a job ad for a cook').text, /is looking for a cook\./);
  assert.equal(page('write a message to all customers about the opening hours').every?.source, 'jobs.csv');
  assert.ok(says(page('write the agenda for the meeting'), 'First point').includes('2 decisions wait for you'));
});

test('a figure or a name that nothing here says is found, wherever it came from', () => {
  const p = page('reply to Isla Reid that her repair is ready');
  const bad = `${p.text}\n\nIt costs £4,312 and Gustav Holm will bring it on 3 March 2027. We open at 9 am. It has been so since 1987.\n\nPetra Lind will ring you. Warm regards to all.`;
  const un = held(bad, p.facts, { said: 'reply to Isla Reid', names: true, known: `Harbour Works ${guide}` })
    .filter((s) => s.is === 'unknown')
    .map((s) => bad.slice(s.from, s.to));
  assert.deepEqual(un, ['£4,312', 'Gustav Holm', '3 March 2027', '9 am.', '1987', 'Petra Lind']);
  // what the person said is theirs, and a day written another way is the same day
  const day = p.facts.find((f) => /2026$/.test(f.as))!;
  const [d, m, y] = day.as.split(' ');
  const t = `On ${m} ${d}, ${y} we said 45 minutes.`;
  assert.deepEqual(
    held(t, p.facts, { said: 'about 45 minutes' }).map((s) => s.is),
    ['fact', 'yours'],
  );
});

test('a page is a Word file with its headings, its lists and its tables', async () => {
  const { readFinished } = await import('@xo/made-from');
  const p = page('prepare a quote for a two day workshop for Tom Baird');
  const bytes = wordFile(p.text);
  assert.deepEqual(bytes, wordFile(p.text));
  const said = readFinished('.docx', bytes)
    .pieces.map((x) => x.text)
    .join('\n');
  assert.match(said, /Quote for Tom Baird/);
  assert.match(said, /£2,401/);
  assert.doesNotMatch(said, /\|/);
});

test('where the list says otherwise than the person did, it is said, and “not ready” is not “ready”', () => {
  const p = page('write to Isla Reid that her job W-100 is ready');
  assert.deepEqual(p.against, { column: 'Status', says: 'Done' });
  const ok = page('write to Tom Baird that his job is ready');
  assert.equal(ok.against, undefined, ok.text);
  assert.deepEqual(ok.like, [{ column: 'Status', value: 'Ready' }]);
  const no = page('write to Tom Baird that his job is not ready yet');
  assert.equal(no.against, undefined);
  assert.deepEqual(no.like, [{ column: 'Status', value: 'Ready', not: true }]);
});
