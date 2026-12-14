import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeExpression } from '../src/expr.js';

test('V6: an expression as a person reads it', () => {
  assert.equal(describeExpression('claims_last_year > 3 && !renewed'), 'claims last year is more than 3 and not renewed');
  assert.equal(
    describeExpression("status == 'lapsed' || (days_to_renewal < 0 && premium >= 50000)"),
    'status is “lapsed” or (days to renewal is less than 0 and premium is at least 50000)',
  );
  assert.equal(describeExpression('eligible == true'), 'eligible is yes');
  assert.equal(describeExpression('abs(balance - 10) <= 2'), 'abs of (balance minus 10) is at most 2');
  assert.equal(describeExpression('x != null'), 'x is not empty');
  assert.throws(() => describeExpression('x >'));
});
