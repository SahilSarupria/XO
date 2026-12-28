/**
 * ADR 0164 — about 150 notes of meetings, the way assistants, people and transcripts write them, with what was agreed in each written down by hand before the
 * reader saw them. Set "a" was there while it was built. The others were each read once before anything was changed for them; what came out of that first try
 * stands beside the floor held here. A thing is wrong without a word when it is kept as agreed and is not what the notes say.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { notesIn, readAgreed, type Found } from '../src/index.js';

const today = '2027-01-05';
interface Wanted {
  readonly kind: 'T' | 'D' | 'O' | 'X' | 'XT' | 'XD';
  readonly free: boolean;
  readonly who: string;
  readonly by: string;
  readonly words: string;
}
const KIND: Record<string, Found['kind']> = { T: 'task', D: 'decision', O: 'open' };
function notes(set: string): { id: string; text: string; want: Wanted[] }[] {
  return readFileSync(new URL(`./notes/${set}.txt`, import.meta.url), 'utf8')
    .split(/^### (?=[a-z]\d\d\b)/m)
    .filter((x) => x.trim() !== '')
    .map((x) => {
      const [text, want] = x.slice(x.indexOf('\n') + 1).split('\n=====\n');
      return {
        id: x.slice(0, 3),
        text: text!,
        want: want!
          .trim()
          .split('\n')
          .filter((l) => l !== '')
          .map((l) => {
            const at = l.indexOf(' ');
            const [mark, rest] = [l.slice(0, at), l.slice(at + 1)];
            const kind = mark.replace('?', '') as Wanted['kind'];
            const [who, by, words] = kind === 'T' ? rest.split('|') : ['', '', rest];
            return { kind, free: mark.startsWith('?'), who: who!, by: by ?? '', words: words ?? '' };
          }),
      };
    });
}
interface Score {
  right: number;
  asked: number;
  silent: number;
  things: number;
}
const has = (t: string, words: string): boolean =>
  words
    .toLowerCase()
    .split('+')
    .every((k) => t.toLowerCase().includes(k.trim()));
const names = (l: readonly string[]): string =>
  l
    .map((w) => w.trim().toLowerCase())
    .filter((w) => w !== '')
    .sort()
    .join();
function score(set: string): Score {
  const s: Score = { right: 0, asked: 0, silent: 0, things: 0 };
  for (const n of notes(set)) {
    const free = [...readAgreed(n.text, { today }).items];
    const words = (x: Found): string => `${x.text} ${x.about ?? ''}`;
    for (const w of n.want.filter((x) => !x.kind.startsWith('X'))) {
      const fit = (x: Found): number =>
        (x.kind === KIND[w.kind] ? 4 : 0) +
        (w.kind !== 'T' ? 3 : (names(x.who) === names(w.who.split(',')) ? 2 : 0) + ((x.by ?? '') === w.by ? 1 : 0));
      const hit = free.filter((x) => has(words(x), w.words)).sort((a, b) => fit(b) - fit(a))[0];
      if (!w.free) s.things++;
      if (hit === undefined) continue;
      free.splice(free.indexOf(hit), 1);
      if (w.free) continue;
      if (fit(hit) === 7) s[hit.ask === undefined ? 'right' : 'asked']++;
      else if (hit.ask === undefined) s.silent++;
    }
    for (const x of free) if (x.ask === undefined && !n.want.some((w) => w.kind === 'XT' && has(words(x), w.words))) s.silent++;
  }
  return s;
}
/** Per set: right at once, right after a yes, and wrong without a word at the most. */
const FLOOR: Record<string, readonly [number, number, number, string]> = {
  a: [107, 6, 0, 'written while the reader was built'],
  b: [101, 20, 8, 'first try: 45 right, 6 after a yes, 28 wrong without a word, of 150'],
  c: [82, 38, 3, 'first try: 52 right, 16 after a yes, 24 wrong without a word, of 145'],
  d: [66, 22, 1, 'first try: 45 right, 17 after a yes, 15 wrong without a word, of 118'],
  e: [31, 18, 11, 'first try: 27 right, 19 after a yes, 17 wrong without a word, of 86'],
  f: [51, 0, 2, 'notes with headings; first try: 48 right, 4 after a yes, 2 wrong without a word, of 53'],
  g: [7, 9, 9, 'notes without headings; first try: 7 right, 9 after a yes, 9 wrong without a word, of 39'],
};
for (const [set, [right, asked, silent, note]] of Object.entries(FLOOR))
  test(`notes ${set}: ${note}`, () => {
    const s = score(set);
    assert.ok(s.right >= right, `${s.right} of ${s.things} right, ${right} before`);
    assert.ok(s.right + s.asked >= right + asked, `${s.right + s.asked} right or right after a yes, ${right + asked} before`);
    assert.ok(s.silent <= silent, `${s.silent} wrong without a word, ${silent} before`);
  });
test('no line is lost without a word: it was read, or it is among those nothing was read from', () => {
  const flat = (t: string): string =>
    t
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  let [all, lost] = [0, 0];
  for (const set of ['a', 'b', 'c', 'd', 'e', 'f', 'g'])
    for (const n of notes(set)) {
      const r = readAgreed(n.text, { today });
      const kept = flat([...r.items.map((x) => `${x.line} ${x.text} ${x.about ?? ''}`), ...r.left.map((x) => x.line)].join('\n'));
      for (const l of n.text.split('\n')) {
        // titles, tables and the names of parts are no lines of their own
        if (/^\s*(?:#|\||\*\*)|:\s*\**\s*$|^\s*(?:date|topic|agenda)\b/i.test(l)) continue;
        const w = flat(l)
          .split(' ')
          .filter((x) => x.length > 3);
        if (w.length < 5) continue;
        all++;
        if (w.filter((x) => !kept.includes(x)).length > w.length / 2) lost++;
      }
    }
  assert.ok(all > 400 && lost / all < 0.03, `${lost} of ${all}`);
});

const read = (t: string, people: string[] = []) => readAgreed(t, { today, people });
const said = (t: string, people: string[] = []) =>
  read(t, people).items.map((x) => `${x.kind[0]} ${x.who.join('+')} ${x.by ?? ''} ${x.text}${x.ask === undefined ? '' : ` ?${x.ask}`}`);
test('notes with headings, as assistants write them', () => {
  const r = read(
    [
      '# Shop meeting, 4 January 2027',
      '**Attendees:** Anna, Ben, Carla',
      '## Decisions',
      '- Open on Sundays from 1 February',
      '## Action items',
      '- **Ben**: order the grinder by Friday',
      '- **Carla**: ask the landlord about the sign',
      '- Find somebody for the posters',
      '## Open questions',
      '- Do we need a permit for the sign?',
      '## Discussion',
      'Tea could go up by 20 cents some day.',
      'Next meeting: 11 January',
    ].join('\n'),
  );
  assert.equal(r.how, 'listed');
  assert.equal(r.day, '2027-01-04');
  assert.equal(r.next, '2027-01-11');
  assert.deepEqual(r.people, ['Anna', 'Ben', 'Carla']);
  assert.deepEqual(
    r.items.map((x) => [x.kind, x.who.join('+'), x.by ?? '', x.text, x.ask ?? '']),
    [
      ['decision', '', '', 'Open on Sundays from 1 February', ''],
      ['task', 'Ben', '2027-01-08', 'Order the grinder', ''],
      ['task', 'Carla', '', 'Ask the landlord about the sign', ''],
      ['task', '', '', 'Find somebody for the posters', ''],
      ['open', '', '', 'Do we need a permit for the sign?', ''],
    ],
  );
  assert.ok(r.left.some((l) => l.line.startsWith('Tea could')));
  assert.equal(r.items[1]!.line.replace(/\*/g, ''), 'Ben: order the grinder by Friday');
});
test('a “maybe” is never kept as something somebody has to do, and what was turned down is not decided', () => {
  for (const t of [
    'Notes\nAnna: maybe we could look for a second printer\nBen orders paper by Friday\nWe agreed to close at 6 on Sundays',
    'Notes\nWe might ask Ben to paint the wall\nBen orders paper by Friday\nWe agreed to close at 6 on Sundays',
  ]) {
    const r = read(t, ['Anna', 'Ben']);
    assert.equal(
      r.items.some((x) => /second printer|paint the wall/.test(x.text) && x.ask === undefined),
      false,
      JSON.stringify(r.items),
    );
    assert.ok(r.items.some((x) => x.kind === 'task' && x.who[0] === 'Ben' && x.by === '2027-01-08' && x.ask === undefined));
  }
});
test('a table, and a conversation with its names and times', () => {
  assert.deepEqual(
    said(
      'Weekly meeting\n\n| Task | Owner | Deadline |\n|---|---|---|\n| Order boxes | Mia | 12 January |\n| Count the stock | Leo | |\n\nDecisions\n- No sale in February',
    ),
    ['t Mia 2027-01-12 Order boxes', 't Leo  Count the stock', 'd   No sale in February'],
  );
  const r = read(
    [
      'Mia (10:02): Who can call the printer?',
      'Leo (10:02): I will call the printer tomorrow.',
      'Mia (10:03): Great. We agreed to print 500 flyers.',
      'Leo (10:04): Maybe we need posters too, no idea.',
    ].join('\n'),
  );
  assert.equal(r.how, 'said');
  assert.deepEqual(r.people, ['Mia', 'Leo']);
  assert.ok(r.items.some((x) => x.kind === 'task' && x.who[0] === 'Leo' && x.by === '2027-01-06' && /printer/i.test(x.text)));
  const asked = said('Mia: Hello.\nLeo: Can you call the printer by Friday?\nMia: Sure.\nLeo: And who opens on Monday?\nMia: No idea yet.');
  assert.ok(asked.includes('t Mia 2027-01-08 Call the printer'), asked.join('\n'));
  assert.deepEqual(
    said(
      'Club committee, 4 January\nPresent: Ada, Dario, Edda\n- Dario and Edda look after the drinks\n- Ada looks after the hall by 8 January',
    ),
    ['t Dario+Edda  Take care of the drinks', 't Ada 2027-01-08 Take care of the hall'],
  );
  assert.equal(read('Club committee, 4 January\nWe agreed that entry stays free.\nAda books the hall by Friday.').name, 'Club committee');
  assert.equal(
    r.items.some((x) => /posters/i.test(x.text) && x.ask === undefined),
    false,
  );
});
test('a plan is no meeting: of the 60 kept with the reader of plans none is taken for one, and nearly all notes are', () => {
  const plans = JSON.parse(readFileSync(new URL('../../roads/test/plans.json', import.meta.url), 'utf8')) as { text: string }[];
  for (const p of plans) assert.equal(notesIn(p.text, { today }), undefined, p.text.slice(0, 80));
  const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].flatMap(notes);
  const taken = all.filter((n) => notesIn(n.text, { today }) !== undefined).length;
  assert.ok(taken >= 128, `${taken} of ${all.length}`);
});
test('what is taken for notes, and what is something else', () => {
  const o = { today, people: ['Anna', 'Ben'] };
  const n = 'Team meeting\nDecisions\n- Open on Sundays\nActions\n- Ben: order the grinder by Friday';
  assert.equal(notesIn(n, o)?.sure, true);
  assert.equal(notesIn(`keep these:\n${n}`, o)?.sure, true);
  for (const t of [
    `Write a letter to the landlord from these notes:\n${n}`,
    'What did we decide in the last meeting?',
    'Prepare the agenda for tomorrow’s team meeting',
    'Milk\nBread\nEggs\nButter',
    'Dear Ms Hart,\n\nthank you for your letter. We are pleased to confirm the order of 40 chairs.\n\nKind regards\nAnna',
    'We want to move the shop to Mill Lane by 1 June. First find a van, then pack the boxes, then paint the walls. Make a plan.',
    'Two storage units. Unit A is at £120 a month, 10 minutes from us. Unit B is at £135 a month, 25 minutes from us. Which one?',
    'Rules for the kitchen\n- Wash your hands\n- Ben checks the fridge every Monday\n- Phones stay in the locker',
    'Dear team,\nfrom Monday we open at 7. Ben has the first shift. Please be there ten minutes early. Anna will bring the new keys on Friday.\nThanks, Asha',
    'Pancakes\n\n200 g flour\n3 eggs\n\nMix the flour and the eggs.\nLet it rest for 20 minutes.\nBake them in a hot pan.',
    'Hi Anna,\n\nthanks for the call yesterday. Could you send me the price for 40 chairs by Friday? We also need two long tables.\n\nBest\nTom Reed',
  ])
    assert.equal(notesIn(t, o), undefined, t);
});
