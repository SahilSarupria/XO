import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSourceFrontendRegistry, readXlsxWorkbook, rkValue, tabularFromXlsx } from '../../src/index.js';
import { xlsb } from './xlsb-builder.js';

test('xlsb: strings, numbers, a dated cell, booleans, errors and a hidden sheet, as the same typed cells as xlsx', () => {
  const bytes = xlsb([
    {
      name: 'Statement',
      rows: [
        ['Policy No', 'Brokerage', 'Issued', 'Paid', 'Check'],
        ['NIC/1', 1234.5, { date: 46113 }, true, { error: 0x07 }],
        ['NIC/2', { rk: (25 << 2) | 2 }, null, false, 'ok'],
      ],
      merge: [0, 0, 0, 1],
    },
    { name: 'Notes', hidden: true, rows: [['internal']] },
  ]);
  const wb = readXlsxWorkbook(bytes);
  assert.ok(wb.ok, wb.ok ? '' : wb.error.message);
  const [s1, s2] = wb.value.sheets;
  const cells = s1!.rows.flatMap((r) => r.cells.map((c) => [c.ref, c.kind, c.raw, c.date?.iso]));
  assert.deepEqual(cells, [
    ['Statement!A1', 'string', 'Policy No', undefined],
    ['Statement!B1', 'string', 'Brokerage', undefined],
    ['Statement!C1', 'string', 'Issued', undefined],
    ['Statement!D1', 'string', 'Paid', undefined],
    ['Statement!E1', 'string', 'Check', undefined],
    ['Statement!A2', 'string', 'NIC/1', undefined],
    ['Statement!B2', 'number', '1234.5', undefined],
    ['Statement!C2', 'date', '46113', '2026-04-01'],
    ['Statement!D2', 'boolean', '1', undefined],
    ['Statement!E2', 'error', '#DIV/0!', undefined],
    ['Statement!A3', 'string', 'NIC/2', undefined],
    ['Statement!B3', 'number', '25', undefined],
    ['Statement!D3', 'boolean', '0', undefined],
    ['Statement!E3', 'string', 'ok', undefined],
  ]);
  assert.deepEqual(s1!.merges, ['A1:B1']);
  assert.equal(s2!.hidden, true);
  assert.ok(wb.value.findings.some((f) => f.code === 'HIDDEN_SHEET'));
  const t = tabularFromXlsx(bytes);
  assert.ok(t.ok && t.value.recordSets.length > 0);
});

test('xlsb: the 1904 date system and RK numbers (integers, scaled by 100, and doubles)', () => {
  const wb = readXlsxWorkbook(xlsb([{ name: 'S', rows: [[{ date: 0 }]] }], { date1904: true }));
  assert.ok(wb.ok);
  assert.equal(wb.value.dateSystem, 1904);
  assert.equal(wb.value.sheets[0]!.rows[0]!.cells[0]!.date?.iso, '1904-01-01');
  assert.equal(rkValue((-7 << 2) | 2), -7);
  assert.equal(rkValue((12345 << 2) | 3), 123.45);
  const b = Buffer.alloc(8);
  b.writeDoubleLE(1.5);
  assert.equal(rkValue(b.readUInt32LE(4)), 1.5);
});

test('xlsb: damaged input is refused loudly, never read as empty', () => {
  const good = Buffer.from(xlsb([{ name: 'S', rows: [['a', 1]] }]));
  // cut the worksheet part short inside a record: the ZIP CRC no longer matches, or the record runs past the part
  const i = good.indexOf(Buffer.from('xl/worksheets/sheet1.bin'));
  const broken = Buffer.from(good);
  broken[i + 30] = (broken[i + 30]! + 1) & 0xff;
  const r = readXlsxWorkbook(broken);
  assert.equal(r.ok, false);
  assert.match(r.ok ? '' : r.error.message, /cannot read this workbook/);
});

test('xlsb through the source registry: the document reader sees its tables and text', () => {
  const reg = createDefaultSourceFrontendRegistry();
  const bytes = xlsb([
    {
      name: 'Data',
      rows: [
        ['Policy No', 'Amount'],
        ['P-1', 10],
        ['P-2', 20],
      ],
    },
  ]);
  const r = reg.ingest({ kind: 'xlsx', bytes, sourcePath: 'insurer.xlsb' });
  assert.ok(r.ok, r.ok ? '' : r.error.message);
  assert.ok(r.value.content.kind === 'document' && (r.value.content.tables?.sheets.length ?? 0) === 1);
});
