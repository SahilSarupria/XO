// G7: message templates with fields, formats, fallbacks and conditions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTemplate, renderTemplate } from '../src/index.js';

const T = (t: string) => {
  const p = parseTemplate(t);
  assert.ok(p.ok, p.ok ? '' : p.problem);
  return p.nodes;
};

test('G7: fields, formats, fallbacks and conditions render per row; a needed empty field is reported', () => {
  const body = T(
    'Dear {Member:title},\n{#if Status = overdue}Your payment of ₹{Amount Due:money} was due on {Due Date:date}.{else}Thank you: you are up to date.{/if}{#if Note} Note: {Note}{/if}\nRegards, {Desk|the accounts desk}',
  );
  const rows = Array.from({ length: 100 }, (_, i) => ({
    Member: `member ${i + 1}`,
    Status: i % 3 === 0 ? 'Overdue' : 'paid',
    'Amount Due': i % 3 === 0 ? String(1000 + i * 10.5) : '',
    'Due Date': '2026-05-03',
    Note: i === 4 ? 'card on file' : '',
    Desk: i === 7 ? 'Asha' : '',
  }));
  const out = rows.map((r) => renderTemplate(body, (n) => (r as Record<string, string>)[n]));
  assert.equal(out.length, 100);
  assert.ok(out.every((o) => o.missing.length === 0));
  assert.equal(out[0]!.text, 'Dear Member 1,\nYour payment of ₹1,000.00 was due on 3 May 2026.\nRegards, the accounts desk');
  assert.equal(out[1]!.text, 'Dear Member 2,\nThank you: you are up to date.\nRegards, the accounts desk', 'the amount is not needed here');
  assert.match(out[4]!.text, /up to date\. Note: card on file/);
  assert.match(out[7]!.text, /Regards, Asha$/);
  assert.equal(out[99]!.text.split('\n')[1], 'Your payment of ₹2,039.50 was due on 3 May 2026.');
  // an overdue row with no amount: held, with the field named
  const held = renderTemplate(body, (n) => ({ Member: 'x', Status: 'overdue', 'Due Date': '2026-05-03' })[n]);
  assert.deepEqual(held.missing, ['Amount Due']);
});

test('G7: numeric comparisons, unless, contains; templates that cannot be read are refused with the reason', () => {
  const t = T('{#if Amount > 5000}large{else}small{/if}/{#unless Email}no email{/unless}/{#if Plan contains gold}gold{/if}');
  assert.equal(renderTemplate(t, (n) => ({ Amount: '6,000', Email: '', Plan: 'Gold Plus' })[n]).text, 'large/no email/gold');
  assert.equal(renderTemplate(t, (n) => ({ Amount: '400', Email: 'a@b.c', Plan: 'basic' })[n]).text, 'small//');
  for (const [bad, why] of [
    ['{#if Status}open', /never closed/],
    ['{/if}', /closes nothing/],
    ['{else}', /no “\{#if …\}”/],
    ['{Amount:currency}', /not a format/],
    ['{#loop x}', /not something a template understands/],
  ] as const) {
    const p = parseTemplate(bad);
    assert.equal(p.ok, false, bad);
    assert.match(p.ok ? '' : p.problem, why);
  }
  const p = parseTemplate('Hi {Member}, {#if Status = paid}thanks{/if} {Amount:money|0}');
  assert.ok(p.ok);
  assert.deepEqual(p.ok ? p.fields.sort() : [], ['Amount', 'Member', 'Status']);
});

test('G3: a design is named after its goal, in its own verb and object', async () => {
  const { goalName } = await import('../src/index.js');
  assert.equal(
    goalName('Check which policies are eligible for renewal and give me the list'),
    'Check which policies are eligible for renewal',
  );
  assert.equal(goalName('Every day at 7am, tell me the total order value per customer'), 'Tell me the total order value per customer');
  assert.equal(goalName('Please can you email every member a reminder'), 'Email every member a reminder');
  assert.equal(
    goalName('I want XO to reconcile April statements and then email the differences to accounts'),
    'Reconcile April statements',
  );
  assert.equal(goalName('ok'), undefined);
});

test('G2b: {#each} repeats once per row of a grouped message and {count} says how many; a row missing a field is named', () => {
  const t = T('Hello {Client},\nYour {count} items:\n{#each}- {Item} ({Amount:money})\n{/each}Bye');
  const rows = [
    { Client: 'Asha', Item: 'P-1', Amount: '1000' },
    { Client: 'Asha', Item: 'P-2', Amount: '250.5' },
    { Client: 'Asha', Item: 'P-3', Amount: '' },
  ].map((r) => (n: string) => (r as Record<string, string>)[n]);
  const out = renderTemplate(t, (n) => (n === 'count' ? '3' : rows[0]!(n)), rows);
  assert.equal(out.text, 'Hello Asha,\nYour 3 items:\n- P-1 (1,000.00)\n- P-2 (250.50)\n- P-3 ()\nBye');
  assert.deepEqual(out.missing, ['Amount']);
  assert.equal(parseTemplate('{#each}{#each}x{/each}{/each}').ok, false, 'not nested');
  assert.equal(parseTemplate('{#each}x').ok, false, 'closed');
});

test('a day in a letter is written as the business writes days', () => {
  const day = (t: string) => renderTemplate(T(t), () => '2026-08-03').text;
  assert.deepEqual(
    [day('{Due:date}'), day('{Due:date_short}'), day('{Due:date_us}'), day('{Due:date_iso}')],
    ['3 August 2026', '3 Aug 2026', 'August 3, 2026', '2026-08-03'],
  );
  assert.equal(parseTemplate('{Due:date_long}').ok, false);
});
