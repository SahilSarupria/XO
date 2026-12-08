import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  applyProposal,
  checkProposal,
  createDatabaseFile,
  DatabaseCreateError,
  planDatabase,
  shapeSummary,
  sqlIdentifier,
  typeOf,
  type SourceTable,
} from '../src/index.js';

/** Synthetic data only: every name, number and code here is made up for this test. */
const customers: SourceTable = {
  source: 'Customer List 2026.xlsx / Sheet 1',
  header: ['Customer ID', 'Full Name', 'Code', 'Balance', 'Joined', 'Active', 'Notes', 'Order'],
  rows: [
    [101, 'Asha Rao', '0012', 1250.5, '2026-01-04', true, 'prefers email', 'a'],
    [102, 'Ben Hale', '0107', 0, '2026-02-11', false, null, 'b'],
    [103, 'Cara Diaz', '1,23,456', 99.99, '2026-03-02', true, 'call after 6', 'c'],
  ],
};

describe('identifiers', () => {
  it('turns any header into a safe, unique, lower-case name and keeps the rest out of the SQL', () => {
    const taken = new Set<string>();
    assert.equal(sqlIdentifier('Customer ID', taken, 'x'), 'customer_id');
    assert.equal(sqlIdentifier('Customer-ID', taken, 'x'), 'customer_id_2');
    assert.equal(sqlIdentifier('2026 total', taken, 'x'), 'c_2026_total');
    assert.equal(sqlIdentifier('Order', taken, 'x'), 'order_col');
    assert.equal(sqlIdentifier('  ', taken, 'column_4'), 'column_4');
    assert.equal(sqlIdentifier('Café Préférences', taken, 'x'), 'cafe_preferences');
  });
});

describe('type inference', () => {
  it('keeps values as they were written: leading zeros, grouping commas and long numbers stay text', () => {
    assert.equal(typeOf(['0012', '0107']), 'TEXT');
    assert.equal(typeOf(['1,23,456']), 'TEXT');
    assert.equal(typeOf(['12345678901234567890']), 'TEXT');
    assert.equal(typeOf([1, 2, 3]), 'INTEGER');
    assert.equal(typeOf(['10', '20']), 'INTEGER');
    assert.equal(typeOf([1250.5, '0.25']), 'REAL');
    assert.equal(typeOf([true, false]), 'TEXT');
    assert.equal(typeOf([null, null]), 'TEXT');
    assert.equal(typeOf(['7', 'seven']), 'TEXT');
  });

  it('plans one table with typed columns, nullability, uniqueness and a key only when a column is unique and never empty', () => {
    const plan = planDatabase([customers]);
    const t = plan.tables[0]!;
    assert.equal(t.name, 'customer_list_2026_xlsx_sheet_1');
    const byName = Object.fromEntries(t.columns.map((c) => [c.name, c]));
    assert.equal(byName['customer_id']!.type, 'INTEGER');
    assert.equal(byName['code']!.type, 'TEXT');
    assert.equal(byName['balance']!.type, 'REAL');
    assert.equal(byName['notes']!.nullable, true);
    assert.equal(t.primaryKey, 'customer_id');
    assert.ok(plan.notes.some((n) => n.includes('floating-point')));
  });

  it('pads short rows and reports rows whose width differs from the header', () => {
    const plan = planDatabase([{ source: 'short.csv', header: ['a', 'b'], rows: [['x', 'y'], ['z']] }]);
    assert.ok(plan.notes.some((n) => n.includes('1 row(s) have a different number of cells')));
    assert.equal(plan.tables[0]!.columns[1]!.nullable, true);
  });
});

describe('creating the file', () => {
  it('writes a new database in one transaction, reads every cell back and reports only counts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-dbc-'));
    const path = join(dir, 'workspace.db');
    const result = await createDatabaseFile(path, [customers]);
    assert.equal(result.ok, true);
    assert.equal(result.tables[0]!.rows, 3);
    assert.equal(result.tables[0]!.storedRows, 3);
    assert.ok(Object.values(result.tables[0]!.mismatches).every((n) => n === 0));
    // the result names columns and counts; no cell value is in it
    const json = JSON.stringify(result);
    assert.equal(json.includes('Asha'), false);
    assert.equal(json.includes('0012'), false);
  });

  it('refuses to overwrite an existing file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-dbc-'));
    const path = join(dir, 'exists.db');
    writeFileSync(path, 'not a database');
    await assert.rejects(createDatabaseFile(path, [customers]), (e: unknown) => e instanceof DatabaseCreateError && e.reason === 'exists');
    assert.equal(readFileSync(path, 'utf8'), 'not a database');
  });

  it('rolls back and removes the file when a write fails, so no half database is left', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-dbc-'));
    const path = join(dir, 'broken.db');
    // a plan whose key is not unique in the data: SQLite refuses the second row
    const plan = planDatabase([{ source: 'k', header: ['id'], rows: [[1], [2]] }]);
    const bad = {
      ...plan,
      tables: [{ ...plan.tables[0]!, primaryKey: 'id', columns: plan.tables[0]!.columns.map((c) => ({ ...c, unique: false })) }],
    };
    const dup: SourceTable = { source: 'k', header: ['id'], rows: [[1], [1]] };
    await assert.rejects(createDatabaseFile(path, [dup], bad));
    assert.equal(existsSync(path), false);
  });

  it('refuses a value that would not keep its value in its planned type', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-dbc-'));
    const plan = planDatabase([{ source: 'n', header: ['code'], rows: [['1'], ['2']] }]);
    const forced = { ...plan, tables: [{ ...plan.tables[0]!, columns: [{ ...plan.tables[0]!.columns[0]!, type: 'INTEGER' as const }] }] };
    const src: SourceTable = { source: 'n', header: ['code'], rows: [['1'], ['0012']] };
    await assert.rejects(
      createDatabaseFile(join(dir, 'x.db'), [src], forced),
      (e: unknown) => e instanceof DatabaseCreateError && e.reason === 'unsafe_value',
    );
  });
});

describe('model-assisted proposals', () => {
  it('shows a model headers and value shapes only, never a value', () => {
    const json = JSON.stringify(shapeSummary([customers]));
    for (const secret of ['Asha', 'Rao', '0012', '1,23,456', 'prefers email', '2026-01-04', '1250.5']) {
      assert.equal(json.includes(secret), false, `shape summary leaked ${secret}`);
    }
    const id = shapeSummary([customers])[0]!.columns[0]!;
    assert.equal(id.shapes.integer, 3);
  });

  it('accepts a proposal that names, types and keys columns the data supports', () => {
    const plan = planDatabase([customers]);
    const proposal = {
      tables: [
        {
          source: customers.source,
          name: 'customers',
          columns: [
            { source: 'Customer ID', name: 'customer_id', primaryKey: true },
            { source: 'Code', name: 'branch_code', type: 'TEXT' },
            { source: 'Full Name', name: 'full_name' },
          ],
        },
      ],
    };
    const applied = applyProposal(plan, [customers], proposal);
    assert.equal(applied.ok, true);
    if (!applied.ok) return;
    assert.equal(applied.plan.tables[0]!.name, 'customers');
    assert.equal(applied.plan.tables[0]!.primaryKey, 'customer_id');
    assert.ok(applied.plan.tables[0]!.columns.some((c) => c.name === 'branch_code'));
  });

  it('rejects a proposal that would change a value, make a key non-unique, or invent a column', () => {
    const plan = planDatabase([customers]);
    const problems = checkProposal(plan, [customers], {
      tables: [
        {
          source: customers.source,
          columns: [
            { source: 'Code', type: 'INTEGER' }, // '0012' would lose its zero
            { source: 'Notes', primaryKey: true }, // has an empty cell, so it cannot be a key
            { source: 'Not A Header', name: 'made_up' },
          ],
        },
      ],
    });
    const reasons = problems.map((p) => p.reason).join(' | ');
    assert.match(reasons, /would not keep their value as INTEGER/);
    assert.match(reasons, /present and unique/);
    assert.match(reasons, /not a header of this table/);
  });

  it('rejects unknown fields, unsafe names, tables XO never read, and non-objects', () => {
    const plan = planDatabase([customers]);
    assert.ok(checkProposal(plan, [customers], 'drop table everything').length > 0);
    assert.ok(checkProposal(plan, [customers], { tables: [], extra: 1 }).some((p) => p.reason.includes('unknown field')));
    assert.ok(
      checkProposal(plan, [customers], { tables: [{ source: 'Other file', columns: [] }] }).some((p) =>
        p.reason.includes('not a table XO read'),
      ),
    );
    assert.ok(checkProposal(plan, [customers], { tables: [{ source: customers.source, name: 'x; DROP TABLE y' }] }).length > 0);
  });

  it('a rejected proposal changes nothing', () => {
    const plan = planDatabase([customers]);
    const applied = applyProposal(plan, [customers], { tables: [{ source: customers.source, name: 'bad name!' }] });
    assert.equal(applied.ok, false);
    assert.equal(plan.tables[0]!.name, 'customer_list_2026_xlsx_sheet_1');
  });
});
