/**
 * ADR 0172 to 0174 — what people wrote who wanted something kept track of, and what they said later. Five sets of requests were written, each read once before
 * anything was changed for it: 7 of 34, 7 of 28, 8 of 28, 16 of 28 and 14 of 30 were set up as they were meant on that first try. Of 89 sentences said later, 55 did
 * what was meant at once and 15 did something else, which stands on the card and can be taken back. What is held here is what the reader does now; not every one is
 * what was meant. All were written by the one who built the reader.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  answerOf,
  asksTrack,
  bareAsk,
  bringIn,
  countsOf,
  isCode,
  isStill,
  lineWords,
  listInCode,
  nextStage,
  readSaid,
  rowsFor,
  standOf,
  stagesFrom,
  tableIn,
  trackIn,
  usualDays,
  type Line,
  type Said,
  type Track,
} from '../src/index.js';

const TODAY = '2026-12-29';
const own = (name: string): string => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
const shapeOf = (t: Track & { readonly guessed?: boolean }): string[] => [
  t.name,
  t.one,
  t.fields.map((f) => `${f.name}:${f.kind}${f.due === true ? '!' : ''}`).join(', '),
  t.stages.map((s) => s.name + (s.end === true ? '.' : '')).join(' > ') + (t.guessed === true ? ' ?' : ''),
];

test('a tracker out of a sentence: what it is about, what is known of each, where each can be, and whether anybody asked for one', () => {
  const all = JSON.parse(own('making.json')) as { said: string; read: string[] | null; sure?: false; door?: true; no?: true }[];
  assert.ok(all.length > 180);
  for (const c of all) {
    const w = trackIn(c.said);
    assert.deepEqual(w === undefined ? null : shapeOf(w.read), c.read, c.said);
    if (w !== undefined) assert.deepEqual([w.sure, w.read.door, w.no], [c.sure ?? true, c.door, c.no], c.said);
  }
});

interface Saying {
  readonly trackers: Readonly<Record<string, Track>>;
  readonly lines: Readonly<Record<string, Line[]>>;
  readonly said: readonly { readonly to: string; readonly said: string; readonly own: string; readonly elsewhere: string }[];
}
/** What was understood, in a line. */
function told(s: Said | undefined, t: Track, lines: readonly Line[]): string {
  if (s === undefined) return '—';
  const line = (id: string): string => {
    const l = lines.find((x) => x.id === id)!;
    return `#${l.no} ${lineWords(t, l)}`;
  };
  const values = (v: Readonly<Record<string, string>>): string[] =>
    t.fields.filter((f) => v[f.id] !== undefined).map((f) => `${f.name}=${v[f.id]!}`);
  const stage = (id: string | undefined): string => t.stages.find((x) => x.id === id)?.name ?? '';
  type Turn = Extract<Said, { kind: 'turn' }>['turn'];
  const turn = (x: Turn): string =>
    [x.stage !== undefined ? `→${stage(x.stage)}` : '', ...Object.entries(x.values ?? {}).map(([k, v]) => `${t.fields.find((f) => f.id === k)!.name}=${v}`), x.note !== undefined ? `note "${x.note}"` : '', x.off === true ? 'OFF' : '', x.still === true ? 'STILL' : ''].filter((y) => y !== '').join(' ; '); // prettier-ignore
  switch (s.kind) {
    case 'ask':
      return `ASK ${JSON.stringify(s.ask)} ⇒ ${answerOf(s.ask, t, lines, TODAY)}`;
    case 'add':
      return `ADD ${s.lines.map((r) => `${values(r.values).join(' | ')}${r.stage !== undefined ? ` @${stage(r.stage)}` : ''}${r.note !== undefined ? ` NOTE ${r.note}` : ''}`).join(' // ')}${s.sure ? '' : ' (loose)'}`; // prettier-ignore
    case 'turn':
      return `TURN ${line(s.line)} : ${turn(s.turn)}${s.sure ? '' : ' (loose)'}`;
    case 'which':
      return `WHICH ${s.lines.map(line).join(' / ')} : ${turn(s.turn)}`;
    case 'where':
      return `WHERE ${line(s.line)} "${s.said}"`;
    case 'shape':
      return `SHAPE ${JSON.stringify(s.shape)}`;
    default:
      return s.kind.toUpperCase();
  }
}
const SAYING = JSON.parse(own('saying.json')) as Saying;

test('what is said later: news of a line that is there, a new one, a question; two that fit alike are asked about', () => {
  for (const c of SAYING.said) {
    const [t, l] = [SAYING.trackers[c.to]!, SAYING.lines[c.to]!];
    assert.equal(told(readSaid(c.said, t, l, { today: TODAY, own: true }), t, l), c.own, c.said);
    assert.equal(told(readSaid(c.said, t, l, { today: TODAY }), t, l), c.elsewhere, `elsewhere: ${c.said}`);
  }
});

/** What was written for other parts of XO: none of it is a tracker, and next to none of it is news of one. */
const others = (): string[] => {
  const texts = (x: unknown): string[] =>
    typeof x === 'string'
      ? [x]
      : Array.isArray(x)
        ? x.flatMap(texts)
        : typeof x === 'object' && x !== null
          ? Object.values(x).flatMap(texts)
          : [];
  return ['agreed', 'roads', 'choosing', 'reckoning', 'placing', 'gather', 'whole-job', 'list-work', 'pictures', 'routines'].flatMap(
    (p) => {
      const dir = new URL(`../../${p}/test/`, import.meta.url);
      return readdirSync(dir, { recursive: true })
        .map(String)
        .filter((f) => /\.(?:json|txt)$/.test(f))
        .flatMap((f) => {
          const raw = readFileSync(new URL(f, dir), 'utf8');
          return f.endsWith('.txt') ? raw.split(/^### .*$/m).map((x) => x.split('\n=====\n')[0]!) : texts(JSON.parse(raw));
        })
        .filter((x) => x.trim().length > 11);
    },
  );
};
test('what was written for other parts of XO is left to them', () => {
  const all = [...new Set(others())];
  assert.ok(all.length > 500, String(all.length));
  assert.deepEqual(all.filter((x) => trackIn(x)?.sure === true).map((x) => x.slice(0, 80)), []); // prettier-ignore
  const taken = Object.entries(SAYING.trackers).flatMap(([k, t]) =>
    all.flatMap((x) => {
      const s = readSaid(x, t, SAYING.lines[k]!, { today: TODAY });
      return s === undefined || ((s.kind === 'ask' || s.kind === 'add' || s.kind === 'turn') && !s.sure) ? [] : [`${k}: ${x.slice(0, 80)}`];
    }),
  );
  assert.ok(taken.length <= 3, taken.join('\n'));
  // short questions that name no list are asked of them last, and every word has to be known
  const bare = Object.entries(SAYING.trackers).flatMap(([k, t]) =>
    all.flatMap((x) => (bareAsk(x, t, SAYING.lines[k]!, TODAY) !== undefined ? [x] : [])),
  );
  const short = [...new Set(bare)];
  assert.ok(short.length <= 4, short.join('\n'));
});

const pages = own('pages.txt').split(/^### \d+\n/m).slice(1).map((x) => x.trimEnd()); // prettier-ignore
const brought = (i: number) => {
  const p = pages[i - 1]!;
  const rows = isCode(p) ? listInCode(p) : tableIn(p);
  return rows === undefined ? undefined : bringIn(rows, TODAY);
};
test('one that is there already: tables as they are pasted, and the pages assistants make, of which nothing is run', () => {
  const said = pages.map((_p, i) => {
    const b = brought(i + 1)!;
    return [...shapeOf({ ...b.read, guessed: false }), b.lines.length, b.odd];
  });
  assert.deepEqual(said, [
    ['Job Applications', 'application', 'Company:person, Role:text, Date:date, Notes:text', 'Applied > Interview > Offer > Rejected.', 3, 0],
    ['Tool Lending', 'lending', 'Tool:text, Borrower:person, Since:date, Due back:date!', 'Lent out > Returned.', 2, 0],
    ['List', 'line', 'Title:text, Assigned to:person, Due date:date!, Priority:choice', 'To do > In progress', 2, 0],
    ['Problems', 'problem', 'Customer:person, Item:text, Problem:text, Ready by:date!', 'New > In progress > Done.', 3, 0],
    ['List', 'line', 'Name:person, Company:person, Email:contact, Value:number', 'Contacted > Proposal sent > Won.', 3, 0],
    ['List', 'line', 'Item:text, Qty:number, Where:text', '', 2, 0],
    ['Leads', 'lead', 'Name:person, Phone:contact, Source:text, Follow up:date!', 'New > Contacted > Quoted > Won. > Lost.', 3, 0],
    ['Volunteer hours', 'entry', 'Name:person, Date:date, Hours:number, Task:text', '', 2, 0],
    ['List', 'line', 'Text:text, Owner:person, Due:date!', 'To do > Doing > Done.', 4, 0],
    ['Books', 'book', 'Book:text, Lent to:person, Date:date, Returned:yes_no', '', 2, 0],
    ['Subscriptions', 'subscription', 'Service:text, Cost/mo:number, Renewal:date!, Owner:person', '✅ Active > ⚠️ To cancel > ❌ Cancelled.', 3, 0],
    ['List', 'line', 'Kunde:text, Artikel:text, Betrag:number, Fällig:date!', 'Offen > Bezahlt.', 3, 0],
    ['Guests', 'guest', 'Guest:person, Table:number, Coming:yes_no, Diet:text', '', 4, 0],
    ['Tickets', 'ticket', 'Number:text, Title:text, Reporter:text, Created:date', 'Open > Closed.', 2, 0],
    ['Plants', 'plant', 'Name:text, Room:text, Last watered:date, Next watering:date!, Notes:text', '', 2, 0],
    // the days this page works out as it runs are missing, and counted
    ['Tasks', 'task', 'Title:text, Due:date!, Done:yes_no', '', 2, 2],
  ]); // prettier-ignore
  // a card of a board is in the stage of its column
  const board = brought(9)!;
  assert.deepEqual(board.lines.map((l) => board.read.stages.find((s) => s.id === l.stage)?.name), ['To do', 'To do', 'Doing', 'Done']); // prettier-ignore
  const german = brought(12)!;
  assert.deepEqual(
    german.lines.map((l) => [l.values['f3'], l.values['f4']]),
    [
      ['189.9', '2027-01-15'],
      ['1240', '2026-12-02'],
      ['45', '2027-01-20'],
    ],
  );
  // what opens something is brought by nobody
  const secret = bringIn({ head: ['Service', 'Password', 'Owner'], rows: [['Mail', 'hunter2', 'Dana'], ['Shop', 'letmein', 'Omar']] }, TODAY)!; // prettier-ignore
  assert.ok(!JSON.stringify(secret).includes('hunter2'));
  assert.deepEqual(secret.lines.map((l) => Object.values(l.values)), [['Mail', 'Dana'], ['Shop', 'Omar']]); // prettier-ignore
});

test('rows with headings go on the tracker they are pasted into, column by column; rows about something else do not', () => {
  const [t, l] = [SAYING.trackers['jobs']!, SAYING.lines['jobs']!];
  const s = readSaid('Where\tWhat\tStatus\tUrgency\nFlat 2\tWindow does not close\tIn work\thigh\nFlat 9\tBell is silent\t\tlow', t, l, { today: TODAY, own: true }); // prettier-ignore
  assert.equal(told(s, t, l), 'ADD What=Window does not close | Where=Flat 2 | Urgency=High @In work // What=Bell is silent | Where=Flat 9 | Urgency=Low'); // prettier-ignore
  const other = tableIn('| Guest | Table |\n|---|---|\n| Anna | 3 |')!;
  assert.equal(rowsFor(other, t, TODAY), undefined);
  assert.equal(readSaid('| Guest | Table |\n|---|---|\n| Anna | 3 |', t, l, { today: TODAY, own: true }), undefined);
  assert.equal(readSaid('const rows = [\n  { a: 1 },\n];', t, l, { today: TODAY, own: true }), undefined);
});

test('the tracker itself is changed by saying so', () => {
  const t = SAYING.trackers['jobs']!;
  const said = (x: string) => JSON.stringify(asksTrack(x, t));
  assert.equal(said('call it House jobs'), '{"kind":"name","name":"House jobs"}');
  assert.equal(said('add a stage waiting for parts after planned'), '{"kind":"stage","name":"Waiting for parts","after":"g2"}');
  assert.equal(said('we also need the phone number'), '{"kind":"field","fields":[{"name":"Phone number","kind":"contact"}]}');
  assert.equal(said('rename the stage Reported to New'), '{"kind":"stage_name","stage":"g1","name":"New"}');
  assert.equal(said('Bruno fixed the tap'), undefined);
});

test('late, today, not a word for three weeks, and longer in a stage than such lines usually are', () => {
  const t: Track = { name: 'Repairs', one: 'repair', fields: [{ id: 'f1', name: 'Item', kind: 'text' }, { id: 'f2', name: 'Ready by', kind: 'date', due: true }], stages: stagesFrom(['New', 'In work', 'Done']) }; // prettier-ignore
  const line = (id: string, stage: string, due: string, touched = '2026-12-28'): Line => ({
    id,
    no: 1,
    at: `${touched}T08:00:00Z`,
    since: `${touched}T08:00:00Z`,
    touched: `${touched}T08:00:00Z`,
    stage,
    values: { f1: id, ...(due === '' ? {} : { f2: due }) },
    marks: [],
  });
  const l = [
    line('a', 'g1', '2026-12-28'),
    line('b', 'g2', '2026-12-29'),
    line('c', 'g1', '', '2026-12-01'),
    line('d', 'g3', '2026-12-01'),
  ];
  assert.deepEqual(l.map((x) => standOf(t, x, TODAY)), ['late', 'today', 'still', 'over']); // prettier-ignore
  assert.deepEqual(countsOf(t, l, TODAY), { open: 3, late: 1, today: 1, still: 1, over: 1 });
  assert.equal(isStill(t, l[2]!, TODAY), true);
  assert.equal(nextStage(t, l[0]!.stage)?.name, 'In work');
  assert.equal(nextStage(t, l[3]!.stage), undefined);
  assert.equal(usualDays([], 'g1'), undefined);
});
