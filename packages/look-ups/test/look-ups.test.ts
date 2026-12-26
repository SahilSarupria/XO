// ADR 0130: what an app's look-up asks for, and its answer as rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOf, argsOf, csvOf, daysIn, fieldsOf, joinRows, movesWithTime, nextField } from '../src/index.js';

const json = (v: unknown) => answerOf({ text: JSON.stringify(v) });
const rows = (a: ReturnType<typeof answerOf>) => (a.kind === 'rows' ? [a.headers, ...a.rows] : a);

test('what a look-up asks for is read from the ways apps describe it', () => {
  const fields = fieldsOf({
    type: 'object',
    required: ['project_id'],
    $defs: { State: { enum: ['open', 'closed'], type: 'string' } },
    properties: {
      updatedAfter: { type: 'string', format: 'date-time', description: 'Only issues changed after this time' },
      state: { $ref: '#/$defs/State', description: 'Which issues', default: 'open' },
      limit: { anyOf: [{ type: 'integer' }, { type: 'null' }], default: 50, title: 'Limit' },
      labels: { type: 'array', items: { type: 'string' } },
      from_date: { type: 'string', description: 'First day (YYYY-MM-DD)' },
      archived: { type: ['boolean', 'null'] },
      order: { oneOf: [{ const: 'newest' }, { const: 'oldest' }] },
      filter: { type: 'object', properties: { x: { type: 'string' } } },
      project_id: { type: 'string' },
    },
  });
  assert.deepEqual(
    fields.map((f) => [f.name, f.title, f.kind, f.needed, f.usual ?? f.choices ?? null]),
    [
      ['project_id', 'Project id', 'words', true, null],
      ['updatedAfter', 'Updated after', 'time', false, null],
      ['state', 'State', 'choice', false, 'open'],
      ['limit', 'Limit', 'number', false, '50'],
      ['labels', 'Labels', 'words_list', false, null],
      ['from_date', 'From date', 'day', false, null],
      ['archived', 'Archived', 'yes_no', false, null],
      ['order', 'Order', 'choice', false, ['newest', 'oldest']],
      ['filter', 'Filter', 'json', false, null],
    ],
  );
  const ask = (f: Record<string, string>) => argsOf(fields, f, '2026-12-26');
  assert.deepEqual(
    ask({
      project_id: 'p1',
      updatedAfter: '{today-7}',
      state: 'closed',
      limit: '20',
      labels: 'a, b',
      from_date: '{month-1}',
      archived: 'no',
      filter: '{"x":"y"}',
    }),
    {
      ok: true,
      args: {
        project_id: 'p1',
        updatedAfter: '2026-12-19T00:00:00.000Z',
        state: 'closed',
        limit: 20,
        labels: ['a', 'b'],
        from_date: '2026-11-01',
        archived: false,
        filter: { x: 'y' },
      },
    },
  );
  for (const [f, field] of [
    [{}, 'project_id'],
    [{ project_id: 'p', limit: 'many' }, 'limit'],
    [{ project_id: 'p', limit: '1.5' }, 'limit'],
    [{ project_id: 'p', state: 'half' }, 'state'],
    [{ project_id: 'p', filter: 'x' }, 'filter'],
    [{ project_id: 'p', from_date: 'soon' }, 'from_date'],
  ] as const) {
    const r = ask(f as Record<string, string>);
    assert.ok(!r.ok && r.field === field, JSON.stringify([f, r]));
  }
  assert.deepEqual(fieldsOf({}), []);
  // a description that points at itself ends
  assert.equal(fieldsOf({ properties: { a: { $ref: '#/properties/a' } } })[0]?.kind, 'words');
});
test('a day that moves with time is worked out when it is asked', () => {
  assert.equal(daysIn('{today}', '2026-03-01'), '2026-03-01');
  assert.equal(daysIn('{today-1}', '2026-03-01'), '2026-02-28');
  assert.equal(daysIn('from {month} to {month+1}', '2026-12-26'), 'from 2026-12-01 to 2027-01-01');
  assert.equal(daysIn('{year}', '2026-12-26'), '2026-01-01');
  assert.ok(movesWithTime('{today-7}') && !movesWithTime('2026-12-26') && !movesWithTime('{todays}'));
});
test('the answers apps give are read as rows, by shape', () => {
  // a list of things, each with a thing inside it
  assert.deepEqual(
    rows(
      json({
        items: [
          {
            id: 1,
            title: 'Fix the door',
            assignee: { id: 7, name: 'Ila' },
            labels: [{ name: 'urgent' }, { name: 'shop' }],
            closed_at: null,
          },
          { id: 2, title: 'Order, "blue" paint', assignee: null, labels: [], closed_at: null, points: 3 },
        ],
        total_count: 2,
      }),
    ),
    [
      ['id', 'title', 'assignee id', 'assignee name', 'labels', 'points'],
      ['1', 'Fix the door', '7', 'Ila', 'urgent; shop', ''],
      ['2', 'Order, "blue" paint', '', '', '', '3'],
    ],
  );
  // what a thing says of itself is kept apart from it
  assert.deepEqual(rows(json({ results: [{ id: '9', properties: { dealname: 'Boathouse', amount: '4200' } }] })), [
    ['id', 'dealname', 'amount'],
    ['9', 'Boathouse', '4200'],
  ]);
  // a line for each thing, a table in a text, a bare list, one thing
  assert.deepEqual(rows(answerOf({ text: '{"a":1}\n{"a":2}' })), [['a'], ['1'], ['2']]);
  assert.deepEqual(rows(answerOf({ text: 'Here are the orders:\n\n| Order | Total |\n|---|---|\n| 17 | £40 |\n| 18 | £55 |' })), [
    ['Order', 'Total'],
    ['17', '£40'],
    ['18', '£55'],
  ]);
  assert.deepEqual(rows(json(['red', 'blue'])), [['value'], ['red'], ['blue']]);
  assert.deepEqual(rows(json({ balance: 1200, currency: 'EUR' })), [
    ['balance', 'currency'],
    ['1200', 'EUR'],
  ]);
  // given as data, and as data wrapped once more
  assert.deepEqual(rows(answerOf({ text: 'x', structured: { result: [{ a: 1 }] } })), [['a'], ['1']]);
  assert.deepEqual(rows(answerOf({ text: '', structured: { result: '[{"a":1}]' } })), [['a'], ['1']]);
  // words are words, and nothing is nothing
  assert.equal(answerOf({ text: 'The shop opens at nine. Ask for Ila.' }).kind, 'words');
  assert.equal(json({ items: [], total_count: 0 }).kind, 'nothing');
  assert.equal(json([]).kind, 'nothing');
  assert.equal(answerOf({ text: '  ' }).kind, 'nothing');
});
test('half a list is said to be half a list', () => {
  const more = (v: unknown) => {
    const a = json(v);
    return [a.more, a.next ?? null];
  };
  const one = [{ a: 1 }];
  assert.deepEqual(more({ results: one, has_more: true, next_cursor: 'abc' }), [true, 'abc']);
  assert.deepEqual(more({ data: one, paging: { next: { after: '9' } }, nextPageToken: 't' }), [true, 't']);
  assert.deepEqual(more({ items: one, total_count: 240 }), [true, null]);
  assert.deepEqual(more({ items: one, incomplete_results: true }), [true, null]);
  assert.deepEqual(more({ items: one, incomplete_results: false }), [false, null]);
  assert.deepEqual(more({ issues: one, pageInfo: { hasNextPage: false, endCursor: 'z' } }), [false, null]);
  assert.deepEqual(more({ issues: one, pageInfo: { hasNextPage: true, endCursor: 'z' } }), [true, 'z']);
  // a sum of money is no count
  assert.deepEqual(more({ lines: one, total: 480 }), [false, null]);
  assert.equal(nextField(fieldsOf({ properties: { q: {}, cursor: {}, page: {} } })), 'cursor');
  assert.equal(nextField(fieldsOf({ properties: { q: {}, pageToken: {} } })), 'pageToken');
  assert.equal(nextField(fieldsOf({ properties: { q: {} } })), undefined);
  assert.deepEqual(joinRows({ headers: ['a', 'b'], rows: [['1', '2']] }, { headers: ['b', 'c'], rows: [['3', '4']] }), {
    headers: ['a', 'b', 'c'],
    rows: [
      ['1', '2', ''],
      ['', '3', '4'],
    ],
  });
  assert.equal(csvOf({ headers: ['a', 'b'], rows: [['1,5', 'say "x"']] }), 'a,b\n"1,5","say ""x"""\n');
});
