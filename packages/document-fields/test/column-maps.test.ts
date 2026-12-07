import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDocumentFields, type DocumentSchema } from '../src/index.js';

const SCHEMA: DocumentSchema = {
  id: 't.lines',
  version: 1,
  label: 'Lines',
  description: 'lines',
  fields: [{ name: 'period', type: 'text', label: 'Period' }],
  tables: [
    {
      name: 'lines',
      label: 'Lines',
      columns: [
        { name: 'record_number', type: 'identifier', label: 'Record number', required: true },
        { name: 'amount', type: 'money', label: 'Amount', required: true },
      ],
    },
  ],
  checks: [],
};
const rows = [
  ['Month', 'April'],
  ['REC_ID', 'Qqq', 'Notes'],
  ['R-1', '10.50', 'x'],
  ['R-2', '20.00', 'y'],
];

test('a confirmed column map reads headers the schema does not name, with the row each value came from', async () => {
  const doc = { text: 'Month: April', tables: [{ rows }] };
  const plain = await readDocumentFields(doc, SCHEMA);
  assert.equal(plain.tables['lines'], undefined, 'without the map the names do not fit');
  const mapped = await readDocumentFields(doc, SCHEMA, {
    columnMaps: { lines: { record_number: 'REC_ID', amount: 'Qqq' } },
    fieldLabels: { period: 'Month' },
  });
  assert.equal(mapped.status, 'read');
  assert.deepEqual(
    mapped.tables['lines']!.map((r) => [r['record_number']!.value, r['amount']!.value, r['amount']!.at]),
    [
      ['R-1', 10.5, { table: 0, row: 3 }],
      ['R-2', 20, { table: 0, row: 4 }],
    ],
  );
  assert.equal(mapped.fields['period']?.value, 'April');
});

test('a map whose headers are not all there falls back to the schema names', async () => {
  const r = await readDocumentFields({ text: '', tables: [{ rows }] }, SCHEMA, {
    columnMaps: { lines: { record_number: 'Gone', amount: 'Qqq' } },
  });
  assert.equal(r.tables['lines'], undefined);
});

test('total and subtotal rows are left out and counted; a record missing its identifier is held alone and the rest stay usable', async () => {
  const doc = {
    text: '',
    tables: [
      {
        rows: [
          ['Record number', 'Amount', 'Holder', 'Branch'],
          ['R-1', '10.50', 'Holder A', 'North'],
          ['R-2', '20.00', 'Holder B', 'North'],
          ['', '30.50', 'Sub Total', ''],
          ['', '5.00', 'Holder C', 'South'],
          ['R-3', '7.00', 'Holder D', 'South'],
          ['Grand Total', '42.50', '', ''],
          ['', '42.50', '', ''],
        ],
      },
    ],
  };
  const r = await readDocumentFields(doc, SCHEMA);
  assert.deepEqual(r.summaryRows, { lines: [4, 7, 8] }, 'the subtotal and both totals are summaries, by document row');
  const ids = r.tables['lines']!.map((x) => x['record_number']?.value ?? null);
  assert.deepEqual(ids, ['R-1', 'R-2', null, 'R-3']);
  assert.equal(r.status, 'needs_review');
  assert.deepEqual(r.heldRows, { lines: [2] }, 'the record with no number is held on its own');
  assert.equal(r.rowsUsable, true, 'every other row may be used as read');
});

test('a reading with a missing required field is not usable row by row', async () => {
  const schema: DocumentSchema = { ...SCHEMA, fields: [{ name: 'period', type: 'text', label: 'Period', required: true }] };
  const doc = {
    text: '',
    tables: [
      {
        rows: [
          ['Record number', 'Amount'],
          ['', '5.00', 'x'],
          ['R-1', '1.00'],
        ],
      },
    ],
  };
  const r = await readDocumentFields(doc, schema);
  assert.equal(r.status, 'needs_review');
  assert.equal(r.rowsUsable, undefined);
});

test('a value for the whole document fills a column the document does not have, and never one it has', async () => {
  const schema: DocumentSchema = {
    ...SCHEMA,
    tables: [
      { ...SCHEMA.tables[0]!, columns: [...SCHEMA.tables[0]!.columns, { name: 'sender', type: 'text', label: 'Sender', required: true }] },
    ],
  };
  const constants = { lines: { sender: { value: 'ALPHA', from: 'the file name “ALPHA_lines.xlsx”' } } };
  const without = await readDocumentFields(
    {
      text: '',
      tables: [
        {
          rows: [
            ['Record number', 'Amount'],
            ['R-1', '1.00'],
          ],
        },
      ],
    },
    schema,
    { constants },
  );
  assert.equal(without.status, 'read');
  assert.deepEqual(without.tables['lines']![0]!['sender'], { value: 'ALPHA', quote: 'the file name “ALPHA_lines.xlsx”', via: 'document' });
  const has = await readDocumentFields(
    {
      text: '',
      tables: [
        {
          rows: [
            ['Record number', 'Amount', 'Sender'],
            ['R-1', '1.00', ''],
            ['R-2', '2.00', 'BETA'],
          ],
        },
      ],
    },
    schema,
    { constants },
  );
  assert.equal(has.tables['lines']![0]!['sender'], undefined, 'an empty cell of a column it has is not filled');
  assert.equal(has.tables['lines']![1]!['sender']!.value, 'BETA');
});

test('a grouped report: a row continuing the record above takes its identifier; a flat table never does', async () => {
  const schema: DocumentSchema = {
    ...SCHEMA,
    tables: [
      {
        ...SCHEMA.tables[0]!,
        columns: [
          { name: 'office', type: 'text', label: 'Office' },
          ...SCHEMA.tables[0]!.columns,
          { name: 'detail', type: 'identifier', label: 'Detail' },
        ],
      },
    ],
  };
  const grouped = await readDocumentFields(
    {
      text: '',
      tables: [
        {
          rows: [
            ['Office', 'Record number', 'Amount', 'Detail', 'Holder'],
            ['North', 'R-1', '10.00', '', 'H-A'],
            ['', 'R-2', '5.00', 'D-1', 'H-B'],
            ['', '', '6.00', 'D-2', 'H-B'],
            ['North Total', '', '21.00', ''],
          ],
        },
      ],
    },
    schema,
  );
  const rows = grouped.tables['lines']!;
  assert.deepEqual(
    rows.map((r) => [r['record_number']?.value, r['amount']?.value, r['detail']?.value ?? null]),
    [
      ['R-1', 10, null],
      ['R-2', 5, 'D-1'],
      ['R-2', 6, 'D-2'],
    ],
  );
  assert.match(rows[2]!['record_number']!.quote, /carried down from document row 3/);
  assert.equal(grouped.status, 'read');
  const flat = await readDocumentFields(
    {
      text: '',
      tables: [
        {
          rows: [
            ['Office', 'Record number', 'Amount', 'Detail'],
            ['North', 'R-1', '10.00', ''],
            ['South', '', '6.00', 'D-2'],
          ],
        },
      ],
    },
    schema,
  );
  assert.equal(flat.tables['lines']!.length, 2);
  assert.equal(flat.tables['lines']![1]!['record_number'], undefined, 'a flat table carries nothing down');
});

test('one table split over sheets with the same header is read as one', async () => {
  const head = ['Record number', 'Amount'];
  const r = await readDocumentFields(
    {
      text: '',
      tables: [
        { name: 'A', rows: [head, ['R-1', '1.00']] },
        { name: 'Summary', rows: [['Total', '3.00']] },
        { name: 'B', rows: [head, ['R-2', '2.00']] },
      ],
    },
    SCHEMA,
  );
  assert.deepEqual(
    r.tables['lines']!.map((x) => [x['record_number']!.value, x['amount']!.at!.table]),
    [
      ['R-1', 0],
      ['R-2', 2],
    ],
  );
});
