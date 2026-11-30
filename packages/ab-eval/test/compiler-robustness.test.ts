import assert from 'node:assert/strict';
import test from 'node:test';
import { compilerRobustness, MANUAL_VARIANTS, variantManualMarkdown } from '../src/index.js';

test('rewritten manuals carry the same rule numbers as the original (so the oracle still applies)', () => {
  for (const v of MANUAL_VARIANTS) {
    const t = variantManualMarkdown(v);
    for (const n of [
      /\$25,000/,
      /\$150/,
      /\$85/,
      /\b9 (calendar )?days/,
      /\b30 days/,
      /\b60 days/,
      /\$2\.50/,
      /\$4\.00/,
      /\$1\.75/,
      /\b6 hours/,
    ])
      assert.match(t, n, `${v.id} lost ${n}`);
  }
});

test('pattern extraction: the original compiles and agrees with the oracle; rewritten manuals FAIL CLOSED (approvals held, nothing auto-approved wrongly)', async () => {
  const rows = await compilerRobustness({ mode: 'pattern' });
  const original = rows.find((r) => r.manual === 'original')!;
  assert.equal(original.agreement.pass, original.agreement.total);
  assert.equal(original.openForReview, 0);
  for (const r of rows.filter((x) => x.manual !== 'original')) {
    assert.ok(r.openForReview > 0, `${r.manual}: unrecognised rules must be listed for review`);
    assert.equal(r.approvalsHeld, true, `${r.manual}: approvals must be held while a rule is not understood`);
  }
});

test('model-assisted mode is wired: a model that skips everything accepts nothing and changes nothing', async () => {
  const rows = await compilerRobustness({ mode: 'model-assisted', model: async () => '{"skip":true}' });
  assert.ok(rows.every((r) => r.acceptedFromModel === 0));
  assert.ok(rows.filter((r) => r.manual !== 'original').every((r) => r.approvalsHeld));
});
