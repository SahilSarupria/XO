import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EXPERTS, expertInterviewSuite, interview } from '../suites/expert-interview.js';

describe('K11: the expert interview suite', () => {
  it('about 30 minutes of answers give a decision that matches each simulated expert on at least 90% of 50 fresh cases', async () => {
    const r = await expertInterviewSuite.run();
    const min = r.measures.find((m) => m.id === 'expert-interview/min-agreement')!.value!;
    assert.ok(min >= 0.9, `lowest agreement ${min}`);
    assert.ok(r.measures.find((m) => m.id === 'expert-interview/min-agreement-with-slips')!.value! >= 0.85);
    assert.equal(r.sets[0]!.cases, EXPERTS.length);
  });
  it('is deterministic: the same expert gives the same interview', () => {
    assert.deepEqual(interview(EXPERTS[2]!, 20), interview(EXPERTS[2]!, 20));
  });
});
