import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DocumentSchema } from '@xo/document-fields';
import {
  findHeaderRow,
  fingerprintOf,
  fromMinor,
  layoutSimilarity,
  mapTable,
  matchLayout,
  overlapOf,
  profileDocument,
  profileRows,
  proposeJoins,
  proposeRoles,
  reconcile,
  shapeOf,
  summarizeCoverage,
  toMinor,
  wordsOf,
  canonicalWords,
  applyModelAnswer,
  modelMappingRequest,
} from '../src/index.js';

// Two made-up schemas, as a pack would supply them: per-record lines, and dated receipts with a total.
const LINES: DocumentSchema = {
  id: 't.lines',
  version: 1,
  label: 'Lines',
  description: 'one row per record: an identifier and an amount',
  fields: [],
  tables: [
    {
      name: 'lines',
      label: 'Lines',
      columns: [
        { name: 'record_number', type: 'identifier', label: 'Record number', aliases: ['Record No'], required: true },
        { name: 'amount_due', type: 'money', label: 'Amount due', aliases: ['Due'], required: true },
        { name: 'counterparty', type: 'text', label: 'Counterparty', aliases: ['Party'] },
      ],
    },
  ],
  checks: [],
};
const RECEIPT: DocumentSchema = {
  id: 't.receipt',
  version: 1,
  label: 'Receipt',
  description: 'a dated receipt with its total and the records it settles',
  fields: [
    { name: 'paid_on', type: 'date', label: 'Paid on', aliases: ['Payment date'], required: true },
    { name: 'total', type: 'money', label: 'Total paid', aliases: ['Net paid'], required: true },
  ],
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

const lineRows = (header: string[], n = 5): string[][] => [
  ['Some Company Pvt Ltd', '', ''],
  ['Period', 'April', ''],
  header,
  ...Array.from({ length: n }, (_, i) => [`RN/2026/${1000 + i}`, `${(1250.5 + i).toFixed(2)}`, 'Party One']),
];

test('shapes: dates, amounts, identifiers, codes and text, told apart without meaning', () => {
  assert.equal(shapeOf('2026-04-01'), 'date');
  assert.equal(shapeOf('01/04/2026'), 'date');
  assert.equal(shapeOf('1-Apr-2026'), 'date');
  assert.equal(shapeOf('1,23,456.75'), 'decimal');
  assert.equal(shapeOf('(1,200.00)'), 'decimal');
  assert.equal(shapeOf('₹ 500'), 'integer');
  assert.equal(shapeOf('12.5%'), 'percent');
  assert.equal(shapeOf('RN/2026/1001'), 'identifier');
  assert.equal(shapeOf('3012345678901'), 'identifier', 'a long run of digits names something');
  assert.equal(shapeOf('BSC1'), 'code');
  assert.equal(shapeOf('Party One'), 'text');
  assert.equal(shapeOf(''), 'empty');
});

test('profile: the header row is found below a preamble; columns carry shapes, never values', () => {
  const rows = lineRows(['REC_NO', 'AMT DUE (Rs)', 'Party Name']);
  assert.equal(findHeaderRow(rows), 2);
  const p = profileRows(rows)!;
  assert.equal(p.records, 5);
  assert.deepEqual(
    p.columns.map((c) => [c.key, c.dominant]),
    [
      ['rec no', 'identifier'],
      ['amt due rs', 'decimal'],
      ['party name', 'text'],
    ],
  );
  assert.equal(p.columns[0]!.distinct, 1, 'every identifier different: a key candidate');
  assert.ok(!JSON.stringify(p).includes('RN/2026'), 'a profile carries no cell value');
  assert.deepEqual(
    p.details.map((d) => d.key),
    ['period'],
  );
});

test('words: abbreviations spelt out, underscores and camel case split, pack synonyms folded', () => {
  assert.deepEqual(wordsOf('REC_NO'), ['rec', 'number']);
  assert.deepEqual(wordsOf('amtDue'), ['amount', 'due']);
  const canon = canonicalWords({ record: ['rec', 'entry'] });
  assert.deepEqual(wordsOf('REC_NO', canon), ['record', 'number']);
});

test('mapping tiers: alias, words, then shape; each document column used once; evidence for each', () => {
  const p = profileRows(lineRows(['Record No', 'AMT DUE (Rs)', 'Misc']))!;
  const m = mapTable(LINES.tables[0]!, p);
  const by = (c: string) => m.columns.find((x) => x.column === c)!;
  assert.equal(by('record_number').proposed?.tier, 'alias');
  assert.equal(by('amount_due').proposed?.tier, 'words');
  assert.equal(by('amount_due').proposed?.header, 'AMT DUE (Rs)');
  assert.ok(by('amount_due').proposed!.evidence.some((e) => e.includes('look like numbers')));
  assert.equal(m.complete, true);

  // no name fits the amount: its values still do, as a weaker proposal
  const q = profileRows(lineRows(['Record No', 'Zzz', 'Misc']))!;
  const n = mapTable(LINES.tables[0]!, q);
  assert.equal(n.columns.find((x) => x.column === 'amount_due')!.proposed?.tier, 'shape');
  assert.ok(n.score < m.score);
});

test('a header whose values contradict it is held back', () => {
  const rows = [
    ['Record No', 'Amount due', 'Notes'],
    ...Array.from({ length: 4 }, (_, i) => [`RN${1000 + i}`, 'see note', `${100 + i}.00`]),
  ];
  const m = mapTable(LINES.tables[0]!, profileRows(rows)!);
  const amt = m.columns.find((x) => x.column === 'amount_due')!;
  // "Amount due" holds words; the numbers are in "Notes", found by shape, and win
  assert.equal(amt.proposed?.header, 'Notes');
});

test('roles: per-record lines and dated receipts told apart by structure, with evidence and what is missing', () => {
  const lines = profileDocument({ text: '', tables: [{ rows: lineRows(['Rec. No.', 'Due', 'Party']) }] });
  const r = proposeRoles(lines, [RECEIPT, LINES]);
  assert.equal(r[0]!.schemaId, 't.lines');
  assert.equal(r[0]!.strength, 'strong');
  const receipt = r.find((x) => x.schemaId === 't.receipt');
  if (receipt !== undefined) assert.ok(receipt.missing.includes('Paid on') && receipt.missing.includes('Total paid'));

  const paid = profileDocument({
    text: 'Payment date: 05/04/2026\nNet paid: 2,501.00',
    tables: [
      {
        rows: [
          ['Record number', 'Amount'],
          ['RN1', '1250.50'],
          ['RN2', '1250.50'],
        ],
      },
    ],
  });
  const q = proposeRoles(paid, [RECEIPT, LINES]);
  assert.equal(q[0]!.schemaId, 't.receipt');
  assert.ok(q[0]!.evidence.some((e) => e.includes('paid on')));
});

test('roles: nothing fits -> no proposal; a hint alone cannot place a document', () => {
  const doc = profileDocument({ text: 'Dear sir, please find attached.', tables: [] });
  assert.deepEqual(proposeRoles(doc, [LINES]), []);
  assert.deepEqual(proposeRoles(doc, [LINES], { hints: { 't.lines': { score: 1, evidence: ['the file name says so'] } } }), []);
});

test('layouts: tolerant fingerprint; exact repeat, extra column, reordered apply; a dropped mapped column and major change drift', () => {
  const base = profileRows(lineRows(['Rec No', 'Amt Due', 'Party']))!;
  const fp = fingerprintOf(base);
  const layout = {
    fingerprint: fp,
    schemaId: 't.lines',
    schemaVersion: 1,
    columnMaps: { lines: { record_number: 'Rec No', amount_due: 'Amt Due' } },
  };
  const doc = (h: string[]) => profileDocument({ text: '', tables: [{ rows: lineRows(h) }] });
  assert.equal(fingerprintOf(profileRows(lineRows(['party', 'AMT  DUE', 'rec-no']))!).id, fp.id, 'order, case, spacing, punctuation');
  assert.equal(matchLayout(layout, doc(['Rec No', 'Amt Due', 'Party'])).decision, 'apply');
  const extra = matchLayout(layout, doc(['Rec No', 'Amt Due', 'Party', 'Branch']), 0.7);
  assert.equal(extra.decision, 'apply');
  assert.deepEqual(extra.decision === 'apply' ? extra.added : [], ['branch']);
  assert.equal(matchLayout(layout, doc(['Party', 'Rec No', 'Amt Due'])).decision, 'apply');
  const dropped = matchLayout(layout, doc(['Rec No', 'Gross', 'Party']), 0.5);
  assert.equal(dropped.decision, 'drift');
  assert.ok(dropped.decision === 'drift' && dropped.missing.includes('Amt Due'));
  assert.equal(matchLayout(layout, doc(['Alpha', 'Beta', 'Gamma'])).decision, 'none');
  assert.equal(layoutSimilarity(['a', 'b'], ['a', 'b', 'c', 'd']), 0.5);
});

test('joins: counts of matched, only-in, ambiguous; similar identifiers are not the same', () => {
  const o = overlapOf(['P-1', 'P-2', 'P-3', 'P-3'], ['p1', 'P 2', 'P-4', 'P-11']);
  assert.deepEqual([o.matched, o.onlyInReference, o.onlyInReported, o.ambiguous], [2, 1, 2, 1]);
  const j = proposeJoins(
    { rows: 3, columns: { ref: ['A1', 'A2', 'A3'], other: ['x', 'y', 'z'] } },
    { rows: 2, columns: { key: ['a1', 'a3'], name: ['x', 'q'] } },
    { reference: ['ref', 'other'], reported: ['key', 'name'] },
  );
  assert.deepEqual([j[0]!.referenceColumn, j[0]!.reportedColumn, j[0]!.matched], ['ref', 'key', 2]);
});

test('money: minor units, decimal-safe', () => {
  assert.equal(toMinor(0.1 + 0.2), 30);
  assert.equal(toMinor('1,234.565'), 123457);
  assert.equal(toMinor(-12.5), -1250);
  assert.equal(fromMinor(123450), '1234.50');
  assert.equal(fromMinor(-5), '-0.05');
});

test('reconcile: every category, scoped by party; a tolerance is proposed, never applied', () => {
  const ref = (key: string, amount: number, party: string, row: number) => ({
    key,
    amount: toMinor(amount),
    party,
    ref: { sourceId: 'reg', row },
  });
  const rep = (key: string, amount: number, row: number) => ({
    key,
    amount: toMinor(amount),
    ref: { sourceId: 'st1', row, mapping: 'lay_1' },
  });
  const r = reconcile(
    [
      ref('A', 100, 'X', 1),
      ref('B', 200, 'X', 2),
      ref('C', 300, 'X', 3),
      ref('D', 50, 'X', 4),
      ref('E', 10, 'X', 5),
      ref('E', 10, 'X', 6),
      ref('Z', 999, 'Y', 7),
    ],
    [rep('A', 100, 1), rep('B', 199.99, 2), rep('C', 300.01, 3), rep('Q', 5, 4), rep('E', 10, 5)],
  );
  assert.deepEqual(r.counts, { matched: 1, underpaid: 1, overpaid: 1, missing_from_reported: 1, unexpected_in_reported: 1, ambiguous: 1 });
  assert.ok(!r.results.some((x) => x.key === 'Z'), 'party Y has no reported data: not "missing"');
  const b = r.results.find((x) => x.key === 'B')!;
  assert.deepEqual([b.expected, b.reported, b.difference], [20000, 19999, -1]);
  assert.equal(b.reportedRows[0]!.mapping, 'lay_1');
  assert.equal(r.toleranceProposal, undefined, 'two tiny differences are not a pattern');

  const many = reconcile(
    [1, 2, 3, 4].map((i) => ref(`K${i}`, 100, 'X', i)),
    [1, 2, 3, 4].map((i) => rep(`K${i}`, 100.01, i)),
  );
  assert.equal(many.counts.matched, 0);
  assert.equal(many.toleranceProposal?.tolerance, 1);
  assert.equal(
    reconcile(
      [1, 2, 3, 4].map((i) => ref(`K${i}`, 100, 'X', i)),
      [1, 2, 3, 4].map((i) => rep(`K${i}`, 100.01, i)),
      { tolerance: 1 },
    ).counts.matched,
    4,
  );
});

test('coverage: never complete while anything is unplaced, unread or without its reference', () => {
  const c = summarizeCoverage({
    received: ['a', 'b', 'c', 'd'],
    setAside: ['d'],
    gaps: [
      { sourceId: 'b', kind: 'unplaced', why: 'no role fits' },
      { sourceId: 'c', kind: 'awaiting_reference', why: 'no reference rows share its identifiers' },
    ],
  });
  assert.equal(c.status, 'incomplete');
  assert.deepEqual([c.received, c.placed, c.recorded, c.setAside], [3, 2, 2, 1]);
  assert.match(c.headline, /1 of 3 documents fully understood; 2 need a person/);
  assert.ok(c.gaps.every((g) => g.next.length > 0));
  assert.equal(summarizeCoverage({ received: [], setAside: [], gaps: [] }).status, 'empty');
  assert.equal(summarizeCoverage({ received: ['a'], setAside: [], gaps: [] }).status, 'complete');
});

test('model tier: the request carries headers and shapes only; an answer is kept only where values fit', () => {
  const p = profileRows(lineRows(['Record No', 'Qqq', 'Www']))!;
  const t = {
    ...LINES.tables[0]!,
    columns: LINES.tables[0]!.columns.map((c) => (c.name === 'amount_due' ? { ...c, aliases: [] as string[] } : c)),
  };
  const strict = {
    ...mapTable(t, p),
    columns: mapTable(t, p).columns.map((c) =>
      c.proposed?.tier === 'shape' ? { column: c.column, label: c.label, required: c.required, alternatives: [] } : c,
    ),
  };
  const req = modelMappingRequest(t, p, strict)!;
  assert.ok(!JSON.stringify(req).includes('RN/2026'));
  assert.ok(req.headers.some((h) => h.header === 'Qqq'));
  const kept = applyModelAnswer(t, p, strict, { amount_due: 'Qqq' });
  assert.equal(kept.columns.find((c) => c.column === 'amount_due')!.proposed?.tier, 'model');
  const refused = applyModelAnswer(t, p, strict, { amount_due: 'Www' });
  assert.equal(refused.columns.find((c) => c.column === 'amount_due')!.proposed, undefined, 'text values cannot be an amount');
});
