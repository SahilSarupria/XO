import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { modelPortabilitySuite } from '../suites/model-portability.js';

describe('L7: the model portability suite', () => {
  it('every shipped XO is usable on every model family, gives each the same expertise, and decides its own cases with no model', async () => {
    const r = await modelPortabilitySuite.run();
    const value = (id: string) => r.measures.find((m) => m.id === `model-portability/${id}`)!;
    for (const id of ['served', 'same-expertise', 'decisions-agree']) {
      const m = value(id);
      assert.equal(m.value, 1, `${id}: ${m.numerator} of ${m.denominator}`);
      assert.ok((m.denominator ?? 0) > 0, `${id} measured something`);
    }
    assert.equal(r.mode, 'deterministic');
  });
});
