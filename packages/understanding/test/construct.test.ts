import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  asksToCompare,
  constructComparison,
  constructionId,
  groupDatasets,
  readFrame,
  schemaOf,
  type ConstructionDoc,
} from '../src/index.js';

// A made-up business with no pack: carriers bill for shipments; a manifest lists what was shipped and the agreed charge.
const manifest: ConstructionDoc = {
  sourceId: 'm1',
  filename: 'shipment_manifest_q2.xlsx',
  rows: [
    ['Consignment', 'Carrier', 'Agreed Charge', 'Ship Date'],
    ['CN-50001', 'Alpha Freight', '1200.00', '02/04/2026'],
    ['CN-50002', 'Alpha Freight', '800.00', '03/04/2026'],
    ['CN-50003', 'Alpha Freight', '450.50', '04/04/2026'],
    ['CN-60001', 'Beta Lines', '990.00', '05/04/2026'],
    ['CN-60002', 'Beta Lines', '310.00', '06/04/2026'],
  ],
};
const alphaApr: ConstructionDoc = {
  sourceId: 'a1',
  filename: 'alpha_freight_invoice_apr.xlsx',
  rows: [
    ['Alpha Freight Ltd — Invoice'],
    [],
    ['Ref', 'Desc', 'Billed', 'Tax'],
    ['CN-50001', 'pallets', '1200.00', '216.00'],
    ['CN-50002', 'boxes', '850.00', '153.00'],
  ],
};
const alphaMay: ConstructionDoc = {
  sourceId: 'a2',
  filename: 'alpha_freight_invoice_may.xlsx',
  rows: [
    ['Ref', 'Desc', 'Billed', 'Tax'],
    ['CN-50003', 'crates', '450.50', '81.09'],
    ['CN-59999', 'crates', '100.00', '18.00'],
  ],
};
const staff: ConstructionDoc = {
  sourceId: 's1',
  filename: 'staff_rota.xlsx',
  rows: [
    ['Name', 'Shift', 'Hours'],
    ['Person A', 'Early', '8'],
    ['Person B', 'Late', '8'],
  ],
};

test('datasets: same layout, one dataset, named from what its file names share', () => {
  const ds = groupDatasets([manifest, alphaApr, alphaMay, staff]);
  assert.deepEqual(
    ds.map((d) => [d.label, d.documents.length]),
    [
      ['Shipment manifest', 1],
      ['Alpha freight invoice', 2],
      ['Staff rota', 1],
    ],
  );
  assert.ok(!JSON.stringify(ds.map((d) => [d.label, d.fingerprint, d.profile])).includes('CN-5'), 'names and profiles carry no values');
});

test('construction: the reference, the key, the amounts and the party, each from evidence', () => {
  const r = constructComparison([alphaApr, manifest, staff, alphaMay]);
  assert.equal(r.outcome, 'composed');
  if (r.outcome !== 'composed') return;
  const p = r.plans[0]!;
  assert.equal(p.reference.label, 'Shipment manifest');
  assert.equal(p.reported.label, 'Alpha freight invoice');
  assert.deepEqual(p.key, { reference: 'consignment', reported: 'ref' });
  assert.deepEqual(p.amount, { reference: 'agreed charge', reported: 'billed', verified: true });
  assert.deepEqual(p.warnings, [], 'nothing left for a person to settle');
  assert.equal(p.party, 'carrier', 'one carrier per invoice document');
  assert.deepEqual(p.counts, { matched: 3, onlyInReference: 2, onlyInReported: 1, ambiguous: 0, amountsAgree: 2 });
  assert.deepEqual(p.origins, ['structure']);
  assert.ok(p.evidence.some((e) => e.includes('agree on 2 of 3')));
  assert.deepEqual(
    r.unused.map((d) => d.label),
    ['Staff rota'],
  );
});

test('hints: a goal names the sides; a hint the data contradicts is not followed, and says so', () => {
  const ds = groupDatasets([manifest, alphaApr, alphaMay, staff]);
  const goal = readFrame('Check the freight invoices against the shipment manifest', ds, 'goal')!;
  assert.equal(goal.reference, ds[0]!.id);
  assert.equal(goal.reported, ds[1]!.id);
  const wrong = readFrame('Compare the staff rota with the shipment manifest', ds, 'goal')!;
  const r = constructComparison([manifest, alphaApr, alphaMay, staff], [goal, wrong]);
  assert.equal(r.outcome, 'composed');
  if (r.outcome !== 'composed') return;
  assert.deepEqual(r.plans[0]!.origins, ['structure', 'goal']);
  assert.ok(r.plans[0]!.overruled.some((o) => o.includes('staff rota') && o.includes('not followed')));
  assert.equal(asksToCompare('Reconcile our freight bills'), true);
  assert.equal(asksToCompare('Send the weekly newsletter'), false);
});

test('when nothing can be built: one kind of table is a gap; unrelated tables are a question', () => {
  const one = constructComparison([manifest]);
  assert.equal(one.outcome, 'gap');
  const none = constructComparison([manifest, staff]);
  assert.equal(none.outcome, 'needs_clarification');
  assert.match(none.outcome === 'needs_clarification' ? none.why : '', /no two of them share identifiers/);
});

test('a dataset becomes a schema named by its headers and typed by its values; ids are stable', () => {
  const r = constructComparison([manifest, alphaApr, alphaMay]);
  if (r.outcome !== 'composed') return assert.fail(r.outcome);
  const p = r.plans[0]!;
  const { schema, columnOf } = schemaOf(p.reported, 'built.x', { key: p.key.reported, amount: p.amount!.reported });
  assert.equal(schema.id, 'built.x.alpha_freight_invoice');
  assert.deepEqual(
    schema.tables[0]!.columns.map((c) => [c.name, c.type, c.required === true]),
    [
      ['ref', 'identifier', true],
      ['desc', 'text', false],
      ['billed', 'money', true],
      ['tax', 'money', false],
    ],
  );
  assert.equal(columnOf['billed'], 'billed');
  const again = constructComparison([alphaMay, alphaApr, manifest]);
  assert.equal(again.outcome, 'composed');
  if (again.outcome === 'composed')
    assert.equal(constructionId(again.plans[0]!), constructionId(p), 'document order does not change the design');
});

test('amounts that agree on nothing are never presented as verified', () => {
  const billedWrong: ConstructionDoc = {
    sourceId: 'a3',
    filename: 'alpha_freight_invoice_jun.xlsx',
    rows: [
      ['Ref', 'Desc', 'Billed', 'Tax'],
      ['CN-50001', 'pallets', '1.00', '216.00'],
      ['CN-50002', 'boxes', '2.00', '153.00'],
    ],
  };
  const r = constructComparison([manifest, billedWrong]);
  if (r.outcome !== 'composed') return assert.fail(r.outcome);
  const p = r.plans[0]!;
  assert.equal(p.amount?.verified, false);
  assert.equal(p.counts.amountsAgree, 0);
  assert.ok(p.warnings.some((w) => w.startsWith('the amount columns were chosen by their names only')));
  assert.ok(p.evidence.some((e) => e.includes('closest by name')));
});

test('a direction the data does not decide is offered both ways, each with a warning; a goal that names it settles it', () => {
  const left: ConstructionDoc = {
    sourceId: 'l',
    filename: 'ledger_export.xlsx',
    rows: [
      ['Doc No', 'Value', 'Owner'],
      ['DOC-1001', '10.00', 'X'],
      ['DOC-1002', '20.00', 'X'],
      ['DOC-1003', '30.00', 'Y'],
    ],
  };
  const right: ConstructionDoc = {
    sourceId: 'r',
    filename: 'bank_lines.xlsx',
    rows: [
      ['Reference', 'Amount'],
      ['DOC-1001', '10.00'],
      ['DOC-1002', '20.00'],
      ['DOC-1004', '40.00'],
    ],
  };
  const r = constructComparison([left, right]);
  if (r.outcome !== 'composed') return assert.fail(r.outcome);
  assert.equal(r.plans.length, 2, 'both readings');
  assert.deepEqual(new Set(r.plans.map((p) => p.reference.label)), new Set(['Ledger', 'Bank lines']));
  for (const p of r.plans) assert.ok(p.warnings.some((w) => w.startsWith('the data does not say which is the reference')));
  const ds = groupDatasets([left, right]);
  const goal = readFrame('Check the bank lines against the ledger export', ds, 'goal')!;
  const g = constructComparison([left, right], [goal]);
  if (g.outcome !== 'composed') return assert.fail(g.outcome);
  assert.equal(g.plans[0]!.reference.label, 'Ledger');
  assert.ok(!g.plans[0]!.warnings.some((w) => w.startsWith('the data does not say')), 'the goal named it, and the data allows it');
});

test('with no column that says whose a reference row is, unmatched reference rows are flagged, not called owed', () => {
  const noParty: ConstructionDoc = {
    sourceId: 'm2',
    filename: 'shipment_manifest_q3.xlsx',
    rows: [
      ['Consignment', 'Agreed Charge'],
      ['CN-50001', '1200.00'],
      ['CN-50002', '800.00'],
      ['CN-60001', '990.00'],
    ],
  };
  const r = constructComparison([noParty, alphaApr]);
  if (r.outcome !== 'composed') return assert.fail(r.outcome);
  assert.equal(r.plans[0]!.party, undefined);
  assert.ok(r.plans[0]!.warnings.some((w) => w.startsWith('no column in Shipment manifest says whose each record is')));
});

test('layouts: an added column still groups; a renamed column splits, and the split is a second dataset, not a merge by guess', () => {
  const variant = (sourceId: string, header: string[]): ConstructionDoc => ({
    sourceId,
    filename: `alpha_freight_invoice_${sourceId}.xlsx`,
    rows: [header, ['CN-50001', 'pallets', '1200.00', '216.00', 'x', 'y'].slice(0, header.length)],
  });
  const base = ['Ref', 'Desc', 'Billed', 'Tax', 'Unit'];
  const ds = groupDatasets([
    variant('v1', base),
    variant('v2', [...base, 'Notes']),
    variant('v3', ['Ref', 'Desc', 'Billed', 'GST', 'Unit']),
  ]);
  assert.deepEqual(
    ds.map((d) => d.documents.map((x) => x.sourceId)),
    [['v1', 'v2'], ['v3']],
  );
});

test('multi-table workbooks: each table is a candidate; the related one is found whichever sheet it is on', () => {
  const sheet = (sourceId: string, name: string, rows: string[][]): ConstructionDoc => ({
    sourceId,
    filename: 'ops_workbook.xlsx',
    sheet: name,
    rows,
  });
  const r = constructComparison([
    sheet('w', 'Rota', staff.rows as string[][]),
    sheet('w', 'Manifest', manifest.rows as string[][]),
    alphaApr,
  ]);
  if (r.outcome !== 'composed') return assert.fail(r.outcome);
  assert.deepEqual([r.plans[0]!.reference.documents[0]!.sourceId, r.plans[0]!.reported.label], ['w', 'Alpha freight invoice']);
});
