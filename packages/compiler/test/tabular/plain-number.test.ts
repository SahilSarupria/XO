import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { plainNumber } from '../../src/tabular/xlsx.js';

describe('numbers as a person sees them in the cell', () => {
  it('writes out a number stored with an exponent, and leaves the rest alone', () => {
    assert.equal(plainNumber('1.23456789E8'), '123456789');
    assert.equal(plainNumber('1.2345678901234E14'), '123456789012340');
    assert.equal(plainNumber('1E-3'), '0.001');
    assert.equal(plainNumber('1234.5'), '1234.5');
    assert.equal(plainNumber('2.5E21'), '2.5E21', 'too large to write out keeps its exponent');
  });
});
