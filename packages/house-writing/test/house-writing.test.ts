/** ADR 0136: how a business writes: said in a sentence, kept on a text, and learned from what somebody changes. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { check, dayLike, keyOf, learn, putRight, remember, rulesIn, tell, toAsk, type Rule } from '../src/index.js';

test('a rule is what somebody says in their own sentence, and nothing where they say nothing about writing', () => {
  for (const [said, want] of [
    ['We never use exclamation marks', [{ kind: 'never', mark: 'exclamation' }]],
    ['Please no em dashes', [{ kind: 'never', mark: 'em_dash' }]],
    ['We write British English', [{ kind: 'spelling', way: 'british' }]],
    ['Say "riders" instead of "customers"', [{ kind: 'instead', of: 'customers', say: 'riders' }]],
    ['Don’t say “cheap”, say “good value”', [{ kind: 'instead', of: 'cheap', say: 'good value' }]],
    ['Avoid the word synergy', [{ kind: 'instead', of: 'synergy', say: null }]],
    ['Sign off with "Speak soon"', [{ kind: 'ending', is: 'Speak soon,' }]],
    ['Start emails with "Hi Anna,"', [{ kind: 'greeting', is: 'Hi {name},' }]],
    ['Keep sentences under 20 words', [{ kind: 'sentence', most: 20 }]],
    ['Write dates like 3 January 2026', [{ kind: 'date', like: '3 January 2026' }]],
    ['The shops close at 5 pm in winter', []],
    ['Never promise a day without asking the workshop', []],
    ['Tell the customer the price before any work starts', []],
  ] as const)
    assert.deepEqual(rulesIn(said), want, said);
  // what XO writes down after a yes is read as the same rule again
  for (const r of [
    { kind: 'instead', of: 'customers', say: 'riders' },
    { kind: 'instead', of: 'synergy', say: null },
    { kind: 'never', mark: 'em_dash' },
    { kind: 'spelling', way: 'british' },
    { kind: 'greeting', is: 'Hi {name},' },
    { kind: 'greeting', is: 'Hello,' },
    { kind: 'ending', is: 'Speak soon,' },
    { kind: 'short_forms', way: 'avoid' },
    { kind: 'short_forms', way: 'use' },
    { kind: 'date', like: '3 January 2026' },
    { kind: 'date', like: 'January 3, 2026' },
    { kind: 'sentence', most: 20 },
    { kind: 'length', most: 120 },
  ] as Rule[])
    assert.deepEqual(rulesIn(tell([r])), [r], tell([r]));
});

test('a text is put right where a rule says what to write, and pointed at where only a person can', () => {
  const rules: Rule[] = [
    { kind: 'greeting', is: 'Hi {name},' },
    { kind: 'ending', is: 'Speak soon,' },
    { kind: 'never', mark: 'exclamation' },
    { kind: 'never', mark: 'em_dash' },
    { kind: 'spelling', way: 'british' },
    { kind: 'instead', of: 'customer', say: 'rider' },
    { kind: 'short_forms', way: 'avoid' },
    { kind: 'date', like: '3 January 2026' },
  ];
  const text =
    'Dear Isla,\n\nGreat news! your bike — the gray one — is ready on 2026-12-28. We don\'t close early for our customers. See "Customer care!" at https://x.example/customer.\n\nKind regards,\nHarbour';
  const found = check(text, rules, { message: true });
  assert.equal(
    putRight(text, found),
    'Hi Isla,\n\nGreat news. Your bike, the grey one, is ready on 28 December 2026. We do not close early for our riders. See "Customer care!" at https://x.example/customer.\n\nSpeak soon,\nHarbour',
  );
  assert.deepEqual(check(putRight(text, found), rules, { message: true }), [], 'once right, it stays as it is');
  const long = check('This is a sentence that goes on for much longer than anybody would like to read.', [{ kind: 'sentence', most: 8 }]);
  assert.deepEqual([long.length, long[0]!.say], [1, undefined]);
  assert.equal(dayLike(2026, 0, 3, 'January 3, 2026'), 'January 3, 2026');
});

test('a change says how somebody writes; a name, a figure or another text says nothing about it', () => {
  const was = 'Hello Isla Reid,\n\nThe customer can collect the bike — it is ready! It costs £95.\n\nKind regards,\nHarbour';
  const now = 'Hi Isla,\n\nThe rider can collect the bike, it is ready. It costs £90.\n\nSpeak soon,\nHarbour';
  assert.deepEqual(
    learn(was, now, { values: ['Isla Reid', '£95'] })
      .map(keyOf)
      .sort(),
    ['ending', 'greeting', 'instead:customer', 'never:em_dash', 'never:exclamation'],
  );
  assert.deepEqual(
    learn('We will see Tom on Friday.', 'We will see Priya on Monday.', { values: ['Tom'] }).filter((r) => r.kind !== 'instead'),
    [],
  );
  assert.deepEqual(learn('The color is right.', 'The colour is right.'), [{ kind: 'spelling', way: 'british' }]);
  assert.deepEqual(learn("We don't open.", 'We do not open.'), [{ kind: 'short_forms', way: 'avoid' }]);
  assert.deepEqual(learn('Your bike is ready.', 'I am sorry to say that we have lost the wheel and need another week for it.'), []);
});

test('it is asked about after the second time, once, and never when it is a rule already', () => {
  const r: Rule = { kind: 'instead', of: 'customer', say: 'rider' };
  let seen = remember([], [r], '2026-12-26');
  assert.deepEqual(toAsk(seen, []), []);
  seen = remember(seen, [r], '2026-12-27');
  assert.equal(toAsk(seen, [])[0]!.times, 2);
  assert.deepEqual(toAsk(seen, [r]), []);
  assert.deepEqual(
    toAsk(
      seen.map((s) => ({ ...s, answered: 'no' as const })),
      [],
    ),
    [],
  );
});
