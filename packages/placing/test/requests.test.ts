/**
 * ADR 0149 — 195 requests in ordinary words, over the lists of twenty-odd small organisations. Each was written before anything was tuned to it,
 * in six rounds; what it was read as then, and the figures of the first try, stand in the ADR. Here it is kept, so that a rule for one way of
 * saying something does not quietly break another. Where words were used for nothing, they stand in the line as "not used".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kindIn, mayPlan, readPlan } from '../src/index.js';
import { signature } from './signature.js';
import * as worlds from './worlds.js';

const all = JSON.parse(readFileSync(new URL('./requests.json', import.meta.url), 'utf8')) as { list: string; say: string; read: string }[];
const world = (name: string) => (worlds as unknown as Record<string, Parameters<typeof readPlan>[1]>)[name]!;

test('every request is still read as it was', () => {
  const other = all.flatMap((x) => {
    const read = signature(readPlan(x.say, world(x.list), { today: worlds.TODAY }));
    return read === x.read ? [] : [`${x.say}\n  was ${x.read}\n  is  ${read}`];
  });
  assert.deepEqual(other, []);
});
test('what is left alone is little, and a model may be asked about it', () => {
  const left = all.filter((x) => x.read === '-');
  assert.ok(left.length <= 13, String(left.length));
  assert.ok(left.filter((x) => mayPlan(x.say)).length >= left.length / 2);
});
test('what asks for no plan is taken for none', () => {
  for (const t of [
    'make a table with name and certificate number',
    'Make it a table',
    'Get the T-shirt sizes of all volunteers in a table',
    'Who is in this file?',
    'Who does this credential belong to?',
    'Rotate the keys',
    'The rota is wrong',
    'Show me the rota',
    'How many shifts did we fill last week?',
    'Schedule a time to build out a team charter',
    'Split the sales by region',
    'Group the orders by customer and show the total',
    'Remind everyone who has not paid, every week',
    'Write to the guests who have not answered',
    'Share the report with everyone',
    'Call five customers per day next week',
    'What is the average age of the group?',
    'The florist needs the table plan five days before',
    'Merge the two lists and remove doubles',
    'Who ordered more than twice this month?',
  ])
    assert.equal(kindIn(t), undefined, t);
});
test('a name that more than one has is not guessed, and a name on no list is said back', () => {
  const twice = readPlan('Put Alma and Bjorn in different teams and split everybody into 3 teams', world('league'), {
    today: worlds.TODAY,
  })!;
  assert.deepEqual([...twice.twice], ['Alma', 'Bjorn']);
  const none = readPlan("Next week's rota for the team, Zelda can't do Monday", world('cafe'), { today: worlds.TODAY })!;
  assert.deepEqual([...none.unknown], ['Zelda']);
});
