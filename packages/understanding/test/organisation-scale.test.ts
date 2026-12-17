/**
 * K17 — the organisation model at the size of a real business: 100 lists (ten of them 5,000 rows) and 50,000 files in ten kinds,
 * modelled in full: every list, every relationship between them, and the owner of every kind measured on every record and file.
 * The bound in the register is ten minutes; the time is printed so a slower change is seen before it gets there.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveOrganisation, groupDatasets, ORGANISATION_LIMITS, type ConstructionDoc, type PlanFile } from '../src/index.js';

const WORDS = [
  'Alpha',
  'Bravo',
  'Cedar',
  'Delta',
  'Ember',
  'Fjord',
  'Grove',
  'Harbor',
  'Iris',
  'Juniper',
  'Kestrel',
  'Lumen',
  'Maple',
  'Nimbus',
  'Onyx',
  'Pine',
  'Quartz',
  'Raven',
  'Sage',
  'Tundra',
];
const noun = (i: number) => `${WORDS[i % 20]}${WORDS[Math.floor(i / 20) % 20]}`;
const KINDS = ['contract', 'statement', 'letter', 'report', 'scan'];

test('K17: 100 lists and 50,000 files are modelled in full, well inside ten minutes', { timeout: 600_000 }, async () => {
  const docs: ConstructionDoc[] = [];
  for (let i = 0; i < 100; i++) {
    const n = i < 10 ? 5000 : 400;
    const head = [
      `${noun(i)} ID`,
      `${noun(i)} Name`,
      'Email',
      `${noun(i)} Status`,
      `Amount ${i}`,
      `Opened ${i}`,
      ...(i > 0 ? [`${noun(i - 1)} Ref`] : []),
    ];
    const rows: string[][] = [head];
    for (let r = 0; r < n; r++)
      rows.push([
        `K${i}-${10000 + r}`,
        `${WORDS[r % 20]} ${WORDS[(r * 7 + i) % 20]} ${r}`,
        `p${r}.${i}@co${i % 5}.example`,
        r % 3 === 0 ? 'Open' : 'Closed',
        String(100 + ((r * 37) % 900)),
        `2026-0${1 + (r % 9)}-1${r % 9}`,
        ...(i > 0 ? [`K${i - 1}-${10000 + (r % 400)}`] : []),
      ]);
    docs.push({ sourceId: `l${i}`, filename: `${noun(i)} register.xlsx`, rows });
  }
  // a kind per folder: each of the ten large lists' records has one file, named by its id
  const files: PlanFile[] = [];
  for (let k = 0; k < 10; k++)
    for (let j = 0; j < 5000; j++)
      files.push({
        sourceId: `f${k}-${j}`,
        name: `K${k}-${10000 + j} ${KINDS[k % 5]}.pdf`,
        folder: `${noun(k)} papers`,
        extension: '.pdf',
        sha256: `s${k}-${j}`,
        size: 100,
        mediaType: 'application/pdf',
      });
  const started = Date.now();
  const datasets = groupDatasets(docs);
  const m = await deriveOrganisation({ datasets, files, asOf: '2026-06-15' });
  const ms = Date.now() - started;
  console.log(`K17 scale: 100 lists, 50,000 files modelled in ${(ms / 1000).toFixed(1)} s`);
  assert.ok(ms < 600_000, `${ms} ms`);
  assert.ok(ORGANISATION_LIMITS.lists >= 100 && ORGANISATION_LIMITS.filesForOwners >= 50_000);
  assert.equal(m.entityTypes.length, 100, 'every list, not the first 24');
  assert.equal(m.relationships.length, 99, 'each list’s reference to the one before it');
  assert.equal(m.documentKinds.length, 10);
  for (const k of m.documentKinds) {
    // a kind of 5,000 files, its owner measured on all 5,000 records (not the first 500, not given up past 3,000 files)
    assert.equal(k.files, 5000, k.name);
    assert.ok(k.belongsTo !== undefined, `${k.name} has an owner`);
    assert.equal(k.belongsTo.records, 5000, k.name);
    assert.equal(k.belongsTo.recordsWithFile, 5000, k.name);
    const owner = m.entityTypes.find((e) => e.id === k.belongsTo!.entityTypeId)!;
    assert.equal(owner.records, 5000, `${k.name} belongs to a 5,000-row list`);
  }
});
