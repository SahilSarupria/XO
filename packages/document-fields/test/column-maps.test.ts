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
