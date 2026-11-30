import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTrees } from '@xo/capability-layer';
import { parseVocabulary, proposeEvidenceVocabulary } from '@xo/compiler';
import { compileManual, seedEvidenceVocabulary } from '../src/index.js';

const BOOL = { name: 'flag_x', type: 'boolean', description: 'whether the thing happened' } as const;

test('parseVocabulary: accepts a well-formed proposal for a boolean input', () => {
  const r = parseVocabulary(
    JSON.stringify({
      cues: ['happened', 'occurred', 'took place', 'event'],
      values: [
        { value: true, patterns: ['it happened', 'did occur'] },
        { value: false, patterns: ['did not happen', 'never occurred'] },
      ],
    }),
    BOOL,
  );
  assert.ok(typeof r !== 'string');
  if (typeof r !== 'string') assert.equal(r.values.length, 2);
});

test('parseVocabulary: rejects patterns that are too broad, malformed, or lookarounds; and replies without enough cues or labels', () => {
  const bad = (patterns: string[]) =>
    parseVocabulary(
      JSON.stringify({
        cues: ['a1', 'b2', 'c3'],
        values: [
          { value: true, patterns },
          { value: false, patterns: ['did not happen'] },
        ],
      }),
      BOOL,
    );
  assert.equal(typeof bad(['.*']), 'string'); // nothing usable left for `true`
  assert.equal(typeof bad(['(']), 'string'); // does not compile
  assert.equal(typeof bad(['(?=x)thing']), 'string'); // lookaround
  assert.equal(typeof bad(['a?']), 'string'); // matches the empty string
  assert.equal(typeof parseVocabulary('not json', BOOL), 'string');
  assert.equal(typeof parseVocabulary(JSON.stringify({ cues: ['only one'], values: [] }), BOOL), 'string');
});

test('proposeEvidenceVocabulary: proposals become entries; junk replies are reported, never used; derivable inputs are skipped', async () => {
  const { bundle } = await compileManual();
  const trees = parseTrees(JSON.parse(new TextDecoder().decode(bundle.components.find((c) => c.kind === 'decision_trees')!.data)))!;
  let calls = 0;
  const model = async (prompt: string): Promise<string> => {
    calls++;
    if (/Input: damage_pct/.test(prompt)) return 'sorry, no';
    const labelled = /labels: (true\|false)/.test(prompt);
    return JSON.stringify({
      cues: ['alpha one', 'beta two', 'gamma three'],
      values: labelled
        ? [
            { value: true, patterns: ['yes it did'] },
            { value: false, patterns: ['no it did not'] },
          ]
        : [],
    });
  };
  const p = await proposeEvidenceVocabulary(trees, model);
  assert.ok(calls > 5);
  assert.ok(p.rejected.some((r) => r.input === 'damage_pct'));
  assert.ok(!p.entries.some((e) => e.names.includes('days_to_file'))); // recomputed by the runtime: nothing to propose
  assert.ok(p.entries.length > 0 && p.entries.every((e) => e.cues.length >= 3));
});

test('a model-proposed vocabulary enters the BKB as derivation "model", is applied once approved, and changes the digest', async () => {
  const a = await seedEvidenceVocabulary(
    [{ concept: 'c', names: ['declared_value_usd'], cues: ['alpha', 'beta', 'gamma'] }],
    undefined,
    'proposal-test',
    'model',
  );
  const b = await seedEvidenceVocabulary(
    [{ concept: 'c', names: ['declared_value_usd'], cues: ['alpha', 'beta', 'delta'] }],
    undefined,
    'proposal-test-2',
    'model',
  );
  assert.deepEqual(a.lexicon.lookup('any', 'declared_value_usd')?.cues, ['alpha', 'beta', 'gamma']);
  assert.notEqual(a.lexicon.digest, b.lexicon.digest);
  const recs = await a.kb.records((await a.kb.head()).stateId, { kind: 'entity', type: 'xo:EvidenceLexiconEntry' });
  assert.equal(recs.length, 1);
  assert.equal(recs[0]!.record.derivation, 'model');
});
