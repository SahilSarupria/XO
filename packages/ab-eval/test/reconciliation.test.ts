import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anonymizeRecon,
  verifyAnonymisation,
  classifyPayment,
  generateReconDataset,
  parseCsv,
  reconcile,
  RECON_ACTIONS,
  RECON_SYNTH_MATCHER_CONFIG,
  RECON_SYNTH_PAYER_ALIASES,
  scoreRecon,
  toCsv,
} from '../src/index.js';

test('csv round-trips quotes, commas and newlines', () => {
  const rows = [
    { a: 'x,y', b: 'say "hi"', c: 'line1\nline2' },
    { a: '', b: '1', c: '2' },
  ];
  assert.deepEqual(parseCsv(toCsv(rows, ['a', 'b', 'c'])), rows);
});

test('the desk oracle applies the manual in order: an earlier rule wins', () => {
  const base = {
    reference_found: true,
    payer_matches_policy: true,
    repeats_reconciled_payment: false,
    days_after_due: 3,
    amount_difference_pct: 0,
  };
  assert.equal(classifyPayment(base).action, 'match');
  assert.equal(classifyPayment({ ...base, reference_found: false, payer_matches_policy: false }).action, 'unmatched');
  assert.equal(classifyPayment({ ...base, payer_matches_policy: false, repeats_reconciled_payment: true }).action, 'wrong_payer');
  assert.equal(classifyPayment({ ...base, repeats_reconciled_payment: true, days_after_due: 90 }).action, 'duplicate');
  assert.equal(classifyPayment({ ...base, days_after_due: 31, amount_difference_pct: 50 }).action, 'late');
  assert.equal(classifyPayment({ ...base, amount_difference_pct: 0.5 }).action, 'match');
  assert.equal(classifyPayment({ ...base, amount_difference_pct: 0.51 }).action, 'short_pay');
  assert.equal(classifyPayment({ ...base, amount_difference_pct: 10.01 }).action, 'short_pay_major');
  assert.equal(classifyPayment({ ...base, amount_difference_pct: -0.51 }).action, 'over_pay');
});

test('synthetic dataset is deterministic and covers every exception type', () => {
  const a = generateReconDataset(11, 150);
  assert.deepEqual(
    a.bank.map((b) => b.narration),
    generateReconDataset(11, 150).bank.map((b) => b.narration),
  );
  const seen = new Set(a.labels.map((l) => l.action));
  for (const act of RECON_ACTIONS) assert.ok(seen.has(act), `no ${act} case generated`);
  assert.equal(a.labels.length, a.bank.length);
});

test('reference engine on synthetic data: zero false matches, and every decision names its evidence', () => {
  const d = generateReconDataset(3, 300);
  const dec = reconcile(d.bank, d.ledger, RECON_SYNTH_MATCHER_CONFIG);
  const s = scoreRecon(dec, d.labels);
  assert.equal(s.falseMatches, 0);
  assert.ok(s.actionAccuracy > 0.97, `action accuracy ${s.actionAccuracy}`);
  assert.ok(dec.every((x) => x.evidence.length > 0));
});

test('ambiguity escalates: two different references in one narration is never matched', () => {
  const ledger = [
    { id: 'L1', reference: 'AB-1001-111111', payer: 'Acme Insurance', expectedAmount: 1000, dueDate: '2026-02-01' },
    { id: 'L2', reference: 'AB-1002-222222', payer: 'Acme Insurance', expectedAmount: 1000, dueDate: '2026-02-01' },
  ];
  const [d] = reconcile([{ id: 'B1', date: '2026-02-02', amount: 1000, narration: 'ACME PAYS AB1001111111 AND AB1002222222' }], ledger);
  assert.equal(d!.action, 'unmatched');
  assert.equal(d!.escalated, true);
});

test('a false match is counted and named by the scorer', () => {
  const s = scoreRecon(
    [{ creditId: 'B1', ledgerId: 'L9', action: 'match', evidence: 'x', escalated: false }],
    [{ creditId: 'B1', ledgerId: 'L1', action: 'match' }],
  );
  assert.equal(s.falseMatches, 1);
  assert.equal(s.falseMatchDetails[0]!.creditId, 'B1');
});

test('anonymization removes payer names and references everywhere, keeps amounts and dates, and the engine still works on the result', () => {
  const d = generateReconDataset(5, 120);
  const a = anonymizeRecon(d, { salt: 'pilot', payerAliases: RECON_SYNTH_PAYER_ALIASES });
  const blob = JSON.stringify([a.ledger, a.bank]);
  for (const l of d.ledger) {
    assert.ok(!blob.includes(l.reference), `reference ${l.reference} leaked`);
    assert.ok(!blob.toUpperCase().includes(l.reference.replace(/-/g, '')), 'reference without dashes leaked');
    assert.ok(!blob.includes(l.payer), `payer ${l.payer} leaked`);
  }
  assert.deepEqual(
    a.bank.map((b) => [b.amount, b.date]),
    d.bank.map((b) => [b.amount, b.date]),
  );
  const s = scoreRecon(reconcile(a.bank, a.ledger), a.labels);
  assert.equal(s.falseMatches, 0);
  assert.ok(s.actionAccuracy > 0.97, `after anonymization ${s.actionAccuracy}`);
});

test('anonymization learns payer abbreviations from the data: no alias list needed, and the engine still recognises payers', () => {
  const d = generateReconDataset(9, 200);
  const a = anonymizeRecon(d, { salt: 'x' });
  const blob = JSON.stringify(a.bank);
  for (const p of ['NWA', 'BPK', 'CML', 'DSH', 'EVG']) assert.ok(!new RegExp(`\\b${p}\\b`).test(blob), `${p} leaked`);
  const s = scoreRecon(reconcile(a.bank, a.ledger), a.labels);
  assert.equal(s.falseMatches, 0);
  assert.ok(s.actionAccuracy > 0.97, `accuracy ${s.actionAccuracy}`);
});

test('anonymisation preserves decisions exactly (the self-check), and the check catches a change', () => {
  const d = generateReconDataset(9, 200);
  const a = anonymizeRecon(d, { salt: 'x' });
  const before = reconcile(d.bank, d.ledger, RECON_SYNTH_MATCHER_CONFIG);
  const after = reconcile(a.bank, a.ledger, {});
  assert.equal(verifyAnonymisation(before, after).changed, 0);
  const tampered = after.map((x, i) => (i === 0 ? { ...x, action: 'late' as const } : x));
  assert.equal(verifyAnonymisation(before, tampered).changed, 1);
});
