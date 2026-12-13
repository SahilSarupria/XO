// A2 acceptance: on 500 sentences naming people and companies XO was never given, at least 95% are masked before any hosted call.
// The fresh set was written after the detector was tuned and run once; its number is the one quoted (register A2).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measureUnseenNames } from '../suites/unseen-names.js';

test('A2: the fresh set of 500 unseen-name sentences is at least 95% masked', () => {
  const m = measureUnseenNames('fresh');
  assert.equal(m.sentences, 500);
  assert.ok(m.maskedRate >= 0.95, `masked ${m.maskedRate}`);
  assert.ok(m.falseMaskRate <= 0.05, `false masks ${m.falseMaskRate}`);
});

test('A2: the development set stays above its floor (no regression on what was already fixed)', () => {
  const m = measureUnseenNames('development');
  assert.ok(m.maskedRate >= 0.99, `masked ${m.maskedRate}`);
  assert.ok(m.listedMaskedRate >= 0.99);
});
