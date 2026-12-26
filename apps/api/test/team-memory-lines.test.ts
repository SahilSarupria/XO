// ADR 0121: what counts as the same line, as one that says otherwise, as a password, and as an answer to a question.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passagesOf } from '../src/inside/passages.js';
import { differsFrom, holdsSecret, rank, sameLine } from '../src/team-memory/lines.js';

test('the same line in another case or with other punctuation is the same; another number or day says otherwise; another word is another thing', () => {
  assert.ok(sameLine('Quotes are signed by two people.', 'quotes are  signed by two people'));
  assert.ok(sameLine('चालान पर दो लोग हस्ताक्षर करते हैं', 'चालान पर दो लोग हस्ताक्षर करते हैं।'));
  assert.ok(!sameLine('We close at 6', 'We close at 7'));
  for (const [a, b] of [
    ['We close at 6 pm on Friday', 'We close at 7 pm on Friday'],
    ['The team meets every Monday', 'The team meets every Tuesday'],
    ['Reports are sent weekly to Ana', 'Reports are sent monthly to Ana'],
  ])
    assert.ok(differsFrom(a!, b!), a);
  for (const [a, b] of [
    ['We open at 6 pm on Friday', 'We close at 7 pm on Friday'],
    ['Ana signs the quotes', 'Ben signs the quotes'],
    ['We close at 6 pm on Friday', 'We close at 6 pm on Friday'],
    ['Room 4', 'Room 5'],
  ])
    assert.ok(!differsFrom(a!, b!), `${a} / ${b}`);
});

test('a password is seen in a sentence too; talk about passwords is not one', () => {
  for (const s of [
    'The admin password is: Tr0ub4dor&3xyz',
    'password=hunter22!',
    'PIN for the back door is 4821',
    'Our API key for maps is AIzaSyD-9tSrke72PouQMnMX-a7eZSW0jkFMBWY',
    'api_key=sk-live-9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c',
  ])
    assert.ok(holdsSecret(s), s);
  for (const s of [
    'Passwords are changed every 90 days',
    'The password policy is on the wiki',
    'The secret is starting early',
    'Never send a password by email',
    'Refunds over 200 euros need the manager',
  ])
    assert.ok(!holdsSecret(s), s);
});

test('lines are found by what they share with the question, rare words counting more, and common words alone find nothing', () => {
  const all = ['Refunds over 200 euros need the manager', 'Our logo is dark green', 'The manager is on leave on Fridays'].map((text) => ({
    of: text,
    text,
  }));
  assert.equal(rank('who approves refunds?', all, 5)[0]?.of, all[0]!.of);
  assert.deepEqual(rank('what is the of a', all, 5), []);
  assert.deepEqual(
    rank('refund manager', all, 5).map((x) => x.of),
    [all[0]!.of, all[2]!.of],
  );
});

test('a document is cut under its headings, long paragraphs at a sentence, and a sheet row by row with its columns named', () => {
  const long = 'One sentence that says something of note. '.repeat(40).trim();
  const p = passagesOf(`Before any heading.\n\n# Hours\n\nWe open at nine.\n\nWe close at six.\n\n## Notes\n\n${long}`, []);
  assert.deepEqual(p.slice(0, 2), ['Before any heading.', 'Hours\nWe open at nine.\nWe close at six.']);
  assert.ok(p.length === 4 && p.slice(2).every((x) => x.startsWith('Notes\n') && x.endsWith('.') && x.length <= 910));
  assert.deepEqual(
    passagesOf('Guest,Table\nNoor,4', [
      {
        name: 'Sheet1',
        rows: [
          ['Guest', 'Table', ''],
          ['Noor', '4', 'window'],
          ['', '', ''],
        ],
      },
    ]),
    ['Guest: Noor; Table: 4; window'],
  );
});
