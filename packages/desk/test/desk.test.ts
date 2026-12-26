import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  accountAnswer,
  handle,
  inWords,
  lettersAnswer,
  openAnswer,
  receivedAnswer,
  wordAnswer,
  type DeskLine,
  type Host,
} from '../src/index.js';

const line = (reference: string, o: Partial<DeskLine> = {}): DeskLine => ({
  reference,
  amount: 1000,
  received: 0,
  outstanding: 1000,
  state: 'open',
  ...o,
});

test('what is open: only what is asked for, the earliest due first, with what came in', () => {
  const a = openAnswer(
    [
      line('A2', { dueDate: '2026-12-20', amount: 150000, received: 50000, outstanding: 100000 }),
      line('A1', { dueDate: '2026-11-20', state: 'disputed' }),
      line('A3', { state: 'paid', outstanding: 0, received: 1000 }),
      line('A4', { state: 'person' }),
      line('A5', { state: 'cancelled' }),
    ],
    'INR',
    '2026-12-26',
    'Northside',
  );
  assert.equal(a.say, '₹1,01,000 is open on 2 lines, by our records of 26 December 2026.');
  assert.deepEqual(a.lines, [
    'A1: ₹1,000, due 20 November 2026, not agreed between us yet',
    'A2: ₹1,00,000 of ₹1,50,000, ₹50,000 has come in, due 20 December 2026',
  ]);
  // a line only a person speaks about is not hinted at
  assert.ok(!JSON.stringify(a).includes('A4'));
  assert.match(openAnswer([], 'INR', '2026-12-26', 'Northside').say, /^Nothing is open between you and Northside/);
});

test('whether money came: yes, in part, not yet, or no such line, whoever it belongs to', () => {
  const lines = [
    line('AT-301', { state: 'paid', received: 1000, outstanding: 0, lastCame: '2026-08-04' }),
    line('AT-302', { received: 400, outstanding: 600, lastCame: '2026-09-01' }),
    line('AT-303', { dueDate: '2026-12-30' }),
    line('AT-304', { state: 'person' }),
  ];
  const say = (r: string) => receivedAnswer(r, lines, 'INR', '2026-12-26').say;
  assert.equal(say('at 301'), 'Yes. ₹1,000 for AT-301 came in on 4 August 2026. Nothing more is open on it.');
  assert.equal(say('AT-302'), 'In part. ₹400 of ₹1,000 for AT-302 came in on 1 September 2026, and ₹600 is open.');
  assert.equal(say('AT-303'), 'Not yet. No payment has been put to AT-303, and ₹1,000 is open, due 30 December 2026.');
  assert.equal(say('AT-304'), 'A person here speaks about AT-304. Ask them.');
  assert.equal(receivedAnswer('AT-304', lines, 'INR', '2026-12-26').data['open'], null);
  assert.match(say('ZZ-9'), /^We have no line with the reference “ZZ-9” for you/);
});

test('an account is ours, not ours, or cannot be told; a letter that is not listed is not called false', () => {
  assert.match(accountAnswer('not_ours', 'Northside', 'ending 5500').say, /^No\. .* Do not pay it\./);
  assert.match(accountAnswer('cannot_tell', 'Northside', 'ending 5500').say, /Do not pay it before a person here has answered/);
  const l = lettersAnswer([{ at: '2026-12-01T08:00:00.000Z', subject: 'Payment due' }], 'Northside');
  assert.match(inWords(l), /- 1 December 2026: Payment due\nA letter that is not here can still be ours/);
  const w = wordAnswer(
    [
      { what: 'Send the note', by: '2026-12-20', state: 'late' },
      { what: 'Call Priya', by: '2026-12-02', state: 'kept', doneAt: '2026-12-01T09:00:00.000Z' },
    ],
    'Northside',
  );
  assert.deepEqual(w.lines, [
    'Send the note, by 20 December 2026. That day has passed, and it is not marked as done',
    'Done on 1 December 2026: Call Priya',
  ]);
});

test('the protocol: open, list, ask; what is not a question is refused, and a notification is not answered', async () => {
  const asked: unknown[] = [];
  const host: Host = {
    name: 'northside',
    instructions: 'Ask.',
    tools: [
      {
        name: 'has_it_arrived',
        title: 'Has it arrived?',
        description: 'x',
        readOnly: true,
        input: { reference: { description: 'the reference', maxLength: 10 } },
      },
    ],
    call: async (tool, args) => (asked.push([tool, args]), { text: 'Yes.', data: { found: true } }),
  };
  const rpc = async (method: string, params?: unknown, id: unknown = 1) =>
    (await handle({ jsonrpc: '2.0', id, method, params }, host)) as any;
  assert.equal((await rpc('initialize', { protocolVersion: '2025-03-26' })).result.protocolVersion, '2025-03-26');
  assert.equal((await rpc('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
  const [tool] = (await rpc('tools/list')).result.tools;
  assert.deepEqual([tool.name, tool.inputSchema.required, tool.annotations.readOnlyHint], ['has_it_arrived', ['reference'], true]);
  const said = await rpc('tools/call', { name: 'has_it_arrived', arguments: { reference: ' AT-1 ' } });
  assert.deepEqual(
    [said.result.content, said.result.structuredContent, said.result.isError],
    [[{ type: 'text', text: 'Yes.' }], { found: true }, false],
  );
  assert.deepEqual(asked, [['has_it_arrived', { reference: 'AT-1' }]]);
  for (const args of [{}, { reference: 'x'.repeat(11) }, { reference: 'a', __proto__x: 'b' }, { reference: { a: 1 } }, [1]])
    assert.equal((await rpc('tools/call', { name: 'has_it_arrived', arguments: args })).result.isError, true);
  assert.equal(asked.length, 1);
  assert.equal((await rpc('tools/call', { name: 'constructor' })).error.code, -32602);
  assert.equal((await rpc('resources/list')).error.code, -32601);
  assert.equal(((await handle([], host)) as any).error.code, -32600);
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, host), undefined);
  assert.equal(await handle({ jsonrpc: '2.0', id: 4, result: {} }, host), undefined);
});
