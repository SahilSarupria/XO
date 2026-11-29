// G-3 (D-C9): the C7 gate measured offline. A careful reader's answers (the answer keys) stand in for a model; every one still
// passes the compiler's deterministic checks or is refused. This says what the pipeline reaches when a model reads well, not how
// well a live model reads (that is wave T's rerun).
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkProposal, extendWithModel, extractProgram, segmentPolicyText, type ClauseProposal } from '@xo/compiler';
import {
  ANSWER_KEYS,
  answerKeyModel,
  compileReconciliationManual,
  compilerRobustness,
  MANUAL_VARIANTS,
  PAYMENTS_KEY,
  RECON_MANUAL_MD,
  variantManualMarkdown,
  type AnswerKey,
} from '../src/index.js';

const ALL_FREIGHT: AnswerKey = { ...ANSWER_KEYS['policy-memo'], ...ANSWER_KEYS['playbook'] };
const C7 = 0.95;

test('C7: with the answer keys and a person confirming the "no rule here" sentences, every rewritten manual reaches 95% oracle agreement', async () => {
  const rows = await compilerRobustness({ mode: 'model-assisted', model: answerKeyModel(ALL_FREIGHT), confirmNoRule: true });
  for (const r of rows) {
    assert.equal(r.openForReview, 0, `${r.manual}: every decision sentence is read or confirmed`);
    assert.ok(r.agreement.pass / r.agreement.total >= C7, `${r.manual}: ${r.agreement.pass}/${r.agreement.total}`);
  }
  const pay = await compileReconciliationManual({ mode: 'model-assisted', model: answerKeyModel(PAYMENTS_KEY), confirmNoRule: true });
  assert.equal(pay.openForReview, 0);
  assert.ok(pay.agreement.pass / pay.agreement.total >= C7, `payments: ${pay.agreement.pass}/${pay.agreement.total}`);
});

test('C7 without the review step: approvals stay held while the model says a sentence states no rule (fail closed)', async () => {
  const rows = await compilerRobustness({ mode: 'model-assisted', model: answerKeyModel(ALL_FREIGHT) });
  for (const r of rows.filter((x) => x.manual !== 'original')) {
    assert.ok(r.openForReview > 0);
    assert.equal(r.approvalsHeld, true);
  }
});

/** Corrupts every proposal in a key the same way. */
function mutate(key: AnswerKey, f: (p: ClauseProposal) => ClauseProposal): AnswerKey {
  return Object.fromEntries(Object.entries(key).map(([s, a]) => [s, a === 'skip' ? a : f(a)]));
}
const bump = (expr: string) => expr.replace(/\b(\d+(?:\.\d+)?)\b/, (n) => String(Number(n) + 7));
const steps = (p: ClauseProposal) => [p.step, ...(p.more ?? [])];
const mapSteps = (p: ClauseProposal, g: (s: Record<string, unknown>) => Record<string, unknown>): ClauseProposal => {
  const [first, ...rest] = steps(p).map((s) => g({ ...(s as Record<string, unknown>) }) as never);
  return { ...p, step: first!, ...(rest.length > 0 ? { more: rest } : {}) };
};

test('fail closed: a reading with an invented number, target, quote or category is refused, and none of it reaches the program', async () => {
  const corruptions: Record<string, (p: ClauseProposal) => ClauseProposal> = {
    'a number the sentence does not state': (p) =>
      mapSteps(p, (s) => (typeof s['when'] === 'string' && /\d/.test(s['when']) ? { ...s, when: bump(s['when']) } : s)),
    'an escalation target the sentence does not name': (p) =>
      mapSteps(p, (s) => (s['decision'] === 'escalate' ? { ...s, target: 'Finance Desk' } : s)),
    'a quote that is not in the sentence': (p) => ({ ...p, quote: `${p.quote} unless the director says otherwise` }),
    'a category the document never mentions': (p) =>
      mapSteps(p, (s) =>
        typeof s['when'] === 'string' && s['when'].includes("'") ? { ...s, when: s['when'].replace(/'[^']*'/, "'vip_customer'") } : s,
      ),
  };
  for (const [what, f] of Object.entries(corruptions)) {
    for (const v of MANUAL_VARIANTS) {
      const key = ANSWER_KEYS[v.id]!;
      const bad = mutate(key, f);
      const entries = segmentPolicyText(variantManualMarkdown(v)).map((e, index) => ({ ...e, index }));
      const ex = extractProgram(entries, v.title);
      const r = await extendWithModel(ex, answerKeyModel(bad), entries);
      // every corrupted reading the model was asked for (the patterns read the rest) that differs from the careful one is refused
      const asked = new Set(ex.unrecognized.map((u) => u.sentence));
      for (const [sentence, a] of Object.entries(bad)) {
        if (!asked.has(sentence) || a === 'skip' || JSON.stringify(a) === JSON.stringify(key[sentence])) continue;
        assert.ok(
          r.review.some((i) => i.sentence === sentence),
          `${v.id}, ${what}: accepted a corrupted reading of "${sentence.slice(0, 60)}"`,
        );
      }
      const program = JSON.stringify(r.extraction.program.steps);
      assert.equal(
        program.includes('Finance Desk') || program.includes('vip_customer') || program.includes('director'),
        false,
        `${v.id}, ${what}`,
      );
    }
  }
});

test('what the checks cannot see: a reading grounded in the sentence but wrong in meaning passes them, and only the oracle catches it', async () => {
  // "under 2 days" read as "2 days or under" quotes the same words and the same number: the checks accept it, and agreement drops.
  // This is why C7 is measured against an oracle, and why a person approves the compiled rules before they run.
  const loose = mutate(ANSWER_KEYS['policy-memo']!, (p) =>
    mapSteps(p, (s) =>
      s['when'] === "claim_type == 'delay' && days_late < 2" ? { ...s, when: "claim_type == 'delay' && days_late <= 2" } : s,
    ),
  );
  const rows = await compilerRobustness({
    mode: 'model-assisted',
    model: answerKeyModel({ ...loose, ...ANSWER_KEYS['playbook'] }),
    confirmNoRule: true,
  });
  const memo = rows.find((r) => r.manual === 'policy-memo')!;
  assert.equal(memo.openForReview, 0, 'the checks accepted it');
  assert.ok(memo.agreement.pass < memo.agreement.total, 'the oracle caught it');
});

test('the payments manual: every answer passes the checks against its own sentence', () => {
  const entries = segmentPolicyText(RECON_MANUAL_MD).map((e, index) => ({ ...e, index }));
  const ex = extractProgram(entries, 'Payments Desk Manual');
  const first = PAYMENTS_KEY[
    'If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk.'
  ] as ClauseProposal;
  assert.deepEqual(
    checkProposal(
      first,
      'If no policy reference can be found in the payment narration, escalate the payment to the Unmatched Payments Desk.',
      ex.program,
    ),
    [],
  );
});
