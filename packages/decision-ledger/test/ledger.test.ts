import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  casesOf,
  checkRecord,
  FileDecisionLedger,
  knowledgeHealth,
  LedgerRecordError,
  replay,
  toReview,
  valueOf,
  type DecisionRecord,
  type LedgerRecord,
} from '../src/index.js';

let n = 0;
const at = (day: number): string => `2026-${day > 30 ? '12' : '11'}-${String(((day - 1) % 30) + 1).padStart(2, '0')}T10:00:00Z`;
const decision = (p: Partial<DecisionRecord> & Pick<DecisionRecord, 'tier'>): DecisionRecord => ({
  type: 'decision',
  id: `d${++n}`,
  at: at(1),
  kind: 'placement',
  scope: 'ext_1',
  subject: `src_${n}`,
  decided: p.tier !== 'person',
  ...p,
});
const use = (calls = 1) => ({
  provider: 'gemini',
  calls,
  inputTokens: 300,
  outputTokens: 40,
  costMicros: 90,
  latencyMs: 800,
  bytesSent: 1200,
});

describe('records carry ids and counts, never content', () => {
  it('accepts a well-formed decision and outcome', () => {
    assert.doesNotThrow(() => checkRecord(decision({ tier: 'rule', answer: 'schema_a', fingerprint: 'fp_1' })));
    assert.doesNotThrow(() => checkRecord({ type: 'outcome', id: 'o1', at: at(2), decision: 'd1', outcome: 'confirmed' }));
  });
  it('refuses a sentence, a value with spaces, unknown fields, and a model or knowledge decision without its evidence', () => {
    assert.throws(() => checkRecord(decision({ tier: 'rule', answer: 'Asha Rao owes 1,250' })), LedgerRecordError);
    assert.throws(() => checkRecord({ ...decision({ tier: 'rule' }), note: 'free text' }), /unknown field note/);
    assert.throws(() => checkRecord(decision({ tier: 'model' })), /model call cost/);
    assert.throws(() => checkRecord(decision({ tier: 'knowledge' })), /names the knowledge/);
    assert.throws(() => checkRecord({ ...decision({ tier: 'model' }), model: { ...use(), prompt: 'x' } }), /unknown field prompt/);
    assert.throws(() => checkRecord({ type: 'outcome', id: 'o', at: at(2), decision: 'd1', outcome: 'corrected' }), /should have been/);
  });
});

describe('replaying new knowledge against what stands', () => {
  const history: LedgerRecord[] = [
    decision({ tier: 'person', subject: 'a', fingerprint: 'fp_x', answer: 'schema_1', decided: true }),
    decision({ tier: 'model', subject: 'b', fingerprint: 'fp_x', answer: 'schema_1', model: use() }),
    decision({ tier: 'rule', subject: 'c', fingerprint: 'fp_y', answer: 'schema_2' }),
    decision({ tier: 'person', subject: 'd', fingerprint: 'fp_z', decided: false }),
  ];
  // d's person answered later
  history.push({ type: 'outcome', id: 'o_d', at: at(3), decision: history[3]!.id, outcome: 'corrected', answer: 'schema_3' });

  it('builds one case per subject with the answer that stands', () => {
    const cases = casesOf(history, 'placement');
    assert.equal(cases.length, 4);
    assert.equal(cases.find((c) => c.subject === 'd')!.answer, 'schema_3');
    assert.equal(cases.find((c) => c.subject === 'd')!.confirmed, true);
    assert.equal(cases.find((c) => c.subject === 'c')!.confirmed, false);
  });

  it('knowledge that agrees is safe and counts the cases it would have decided alone', () => {
    const r = replay(({ fingerprint: fp }) => (fp === 'fp_x' ? 'schema_1' : undefined), casesOf(history, 'placement'));
    assert.equal(r.safe, true);
    assert.deepEqual([...r.covers].sort(), ['a', 'b']);
    assert.equal(r.applies, 2);
  });

  it('knowledge that contradicts a person is not safe; contradicting a rule is only flagged', () => {
    const r = replay(
      ({ fingerprint: fp }) => (fp === 'fp_z' ? 'schema_9' : fp === 'fp_y' ? 'schema_9' : undefined),
      casesOf(history, 'placement'),
    );
    assert.equal(r.safe, false);
    assert.deepEqual(r.conflicts, [{ subject: 'd', stands: 'schema_3', would: 'schema_9' }]);
    assert.deepEqual(r.overrides, [{ subject: 'c', stands: 'schema_2', would: 'schema_9' }]);
  });
});

describe('an open question is not a past answer', () => {
  it('is left out of the cases until a person answers it', () => {
    const open = decision({ tier: 'person', subject: 'q', fingerprint: 'fp_q', answer: 'schema_1' });
    assert.equal(casesOf([open], 'placement').length, 0);
    const answered: LedgerRecord[] = [open, { type: 'outcome', id: 'o_q', at: at(2), decision: open.id, outcome: 'confirmed' }];
    assert.equal(casesOf(answered, 'placement')[0]!.answer, 'schema_1');
  });
});

describe('watching approved knowledge', () => {
  it('counts uses, confirmations and corrections, and lists knowledge a person corrected for review', () => {
    const k1 = decision({ tier: 'knowledge', knowledge: ['claim_1'], answer: 's1' });
    const k2 = decision({ tier: 'knowledge', knowledge: ['claim_1'], answer: 's1' });
    const k3 = decision({ tier: 'knowledge', knowledge: ['claim_2'], answer: 's2' });
    const records: LedgerRecord[] = [
      k1,
      k2,
      k3,
      { type: 'outcome', id: 'o1', at: at(4), decision: k1.id, outcome: 'confirmed' },
      { type: 'outcome', id: 'o2', at: at(4), decision: k3.id, outcome: 'corrected', answer: 's9' },
    ];
    const h = knowledgeHealth(records);
    assert.deepEqual(
      h.map((x) => [x.knowledge, x.uses, x.confirmed, x.corrected]),
      [
        ['claim_1', 2, 1, 0],
        ['claim_2', 1, 0, 1],
      ],
    );
    assert.deepEqual(
      toReview(h).map((x) => x.knowledge),
      ['claim_2'],
    );
  });
});

describe('what the decisions cost and saved', () => {
  const records: LedgerRecord[] = [
    // month one: a person and a model do most of it
    decision({ tier: 'person', at: at(2), subjectBytes: 10_000, decided: false }),
    decision({ tier: 'model', at: at(3), subjectBytes: 10_000, model: use() }),
    decision({ tier: 'rule', at: at(4), subjectBytes: 10_000 }),
    // month two: knowledge a person confirmed decides it
    decision({ tier: 'knowledge', at: at(32), subjectBytes: 10_000, knowledge: ['claim_1'] }),
    decision({ tier: 'knowledge', at: at(33), subjectBytes: 10_000, knowledge: ['claim_1'] }),
    decision({ tier: 'rule', at: at(34), subjectBytes: 10_000 }),
  ];
  records.push({ type: 'outcome', id: 'o_p', at: at(5), decision: records[0]!.id, outcome: 'confirmed', compiled: 'claim_1' });

  it('counts each tier, what the model cost and sent, what a person compiled, and the trend by month', () => {
    const v = valueOf(records);
    assert.deepEqual(v.byTier, { rule: 2, knowledge: 2, model: 1, person: 1 });
    assert.equal(v.withoutModelOrPerson, 4);
    assert.equal(v.waiting, 0);
    assert.equal(v.model.calls, 1);
    assert.equal(v.model.bytesSent, 1200);
    assert.equal(v.compiled, 1);
    assert.deepEqual(
      v.trend.map((t) => [t.period, t.byTier.person + t.byTier.model, t.byTier.rule + t.byTier.knowledge]),
      [
        ['2026-11', 2, 1],
        ['2026-12', 0, 3],
      ],
    );
  });

  it('estimates sending every document to a model on stated assumptions, and says what XO did not send or spend', () => {
    const v = valueOf(records, {
      counterfactual: {
        tokensPerByte: 0.25,
        outputTokensPerDecision: 500,
        pricePerMillionInput: 100_000,
        pricePerMillionOutput: 400_000,
        currency: 'USD',
      },
    });
    const c = v.comparison!;
    assert.equal(c.calls, 6);
    assert.equal(c.bytesSent, 60_000);
    assert.equal(c.inputTokens, 15_000);
    assert.equal(c.outputTokens, 3_000);
    assert.equal(c.costMicros, Math.round((15_000 * 100_000 + 3_000 * 400_000) / 1_000_000));
    assert.equal(c.saved.bytes, 60_000 - 1200);
    assert.equal(c.saved.calls, 5);
    assert.ok(c.assumptions.length >= 4);
  });

  it('gives no money figure without prices', () => {
    const v = valueOf(records, { counterfactual: { tokensPerByte: 0.25, outputTokensPerDecision: 500 } });
    assert.equal(v.comparison!.costMicros, undefined);
    assert.ok(v.comparison!.assumptions.some((a) => a.includes('no prices')));
  });
});

describe('a later decision replaces an open one', () => {
  it('a question knowledge answered later no longer waits, and is counted once, while its model cost still counts', () => {
    const asked = decision({ tier: 'model', subject: 'doc_1', decided: false, model: use(), at: at(2) });
    const placed = decision({ tier: 'knowledge', subject: 'doc_1', knowledge: ['claim_9'], answer: 's1', at: at(3) });
    const v = valueOf([asked, placed]);
    assert.equal(v.decisions, 1);
    assert.equal(v.waiting, 0);
    assert.deepEqual(v.byTier, { rule: 0, knowledge: 1, model: 0, person: 0 });
    assert.equal(v.model.calls, 1);
  });
});

describe('the ledger file', () => {
  it('appends checked records, reads them back, and skips a torn line', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'xo-dl-')), 'ledger.jsonl');
    const l = new FileDecisionLedger(path);
    await l.append([decision({ tier: 'rule' }), decision({ tier: 'model', model: use() })]);
    appendFileSync(path, '{"type":"decision","id":"to');
    const got = await l.read();
    assert.equal(got.records.length, 2);
    assert.equal(got.skipped, 1);
    await assert.rejects(l.append([{ ...decision({ tier: 'rule' }), subject: 'a value with spaces' } as LedgerRecord]), LedgerRecordError);
    assert.equal(readFileSync(path, 'utf8').includes('spaces'), false);
  });
});
