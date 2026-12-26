import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { multilingualReadingSuite, RECEIPT, syntheticMultilingualSet } from '../suites/multilingual-reading.js';

const value = (r: Awaited<ReturnType<typeof multilingualReadingSuite.run>>, id: string) => r.measures.find((m) => m.id === id)?.value;

describe('K5: the multilingual reading suite', () => {
  it('reads Hindi and mixed documents as well as English on the synthetic set, with no value read wrong', async () => {
    const r = await multilingualReadingSuite.run();
    for (const lang of ['en', 'hi', 'mixed']) assert.equal(value(r, `multilingual-reading/${lang}/field-accuracy`), 1, lang);
    assert.equal(value(r, 'multilingual-reading/hi/gap-to-english'), 0);
    assert.equal(value(r, 'multilingual-reading/mixed/gap-to-english'), 0);
    assert.equal(value(r, 'multilingual-reading/wrong-values'), 0);
    assert.equal(r.sets[0]!.cases, 60);
  });

  it('the set is 20 documents in each language, the same records in each', () => {
    const { labels } = syntheticMultilingualSet();
    for (const lang of ['en', 'hi', 'mixed']) assert.equal(labels.documents.filter((d) => d.language === lang).length, 20);
    const amounts = (lang: string) =>
      labels.documents.filter((d) => d.language === lang).map((d) => d.fields?.['amount'] ?? d.tables?.['lines']?.[0]?.['amount']);
    assert.deepEqual(amounts('hi'), amounts('en'));
  });

  it('reads a set kept outside the repository, reports counts only, and refuses a file outside it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-ml-'));
    try {
      await mkdir(join(dir, 'docs'));
      await writeFile(join(dir, 'schema.json'), JSON.stringify(RECEIPT));
      await writeFile(join(dir, 'docs', 'a.txt'), 'ग्राहक का नाम: सुनीता शर्मा\nराशि: रु. १,२००/-');
      await writeFile(join(dir, 'docs', 'b.txt'), 'Customer name: Sunita Sharma\nAmount: Rs. 1,200');
      const labels = {
        provenance: 'real',
        labelledBy: 'a reviewer',
        labelledWith: 'blind',
        schema: 'schema.json',
        documents: [
          { file: 'docs/a.txt', language: 'hi', fields: { customer_name: 'सुनीता शर्मा', amount: 1200 } },
          { file: 'docs/b.txt', language: 'en', fields: { customer_name: 'Sunita Sharma', amount: 1300 } },
        ],
      };
      await writeFile(join(dir, 'labels.json'), JSON.stringify(labels));
      const r = (await multilingualReadingSuite.runExternal!({ externalSets: { 'multilingual-reading': dir }, repoRoot: '/' }))!;
      assert.equal(r.sets[0]!.provenance, 'real');
      assert.equal(value(r, 'multilingual-reading-external/hi/field-accuracy'), 1);
      assert.equal(value(r, 'multilingual-reading-external/en/field-accuracy'), 0.5);
      assert.equal(value(r, 'multilingual-reading-external/wrong-values'), 1);
      assert.deepEqual(r.notes, [], 'no customer value in the notes');
      await writeFile(
        join(dir, 'labels.json'),
        JSON.stringify({ ...labels, documents: [{ file: '../x.txt', language: 'hi', fields: {} }] }),
      );
      await assert.rejects(
        () => multilingualReadingSuite.runExternal!({ externalSets: { 'multilingual-reading': dir }, repoRoot: '/' }),
        /outside the set/,
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
