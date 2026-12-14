/** An organisation rule's condition: built from choices into the platform's expression, and read back in words. */
import { describe, expect, it } from 'vitest';
import { conditionProblem, conditionWords, expressionOf, factName, literal } from '../../src/domain/ruleCondition';

describe('rule conditions', () => {
  it('names a column the way the platform reads a row', () => {
    expect(factName('Claims Last Year')).toBe('claims_last_year');
    expect(factName('policyNo')).toBe('policy_no');
    expect(factName('2024 total')).toBe('_2024_total');
  });

  it('writes values as the platform reads them: yes/no, numbers, and text with its quotes escaped', () => {
    expect(literal('Yes')).toBe('true');
    expect(literal('no')).toBe('false');
    expect(literal('1,200')).toBe('1200');
    expect(literal("O'Brien")).toBe("'O\\'Brien'");
  });

  it('joins every condition with and, and is empty while one is incomplete', () => {
    expect(
      expressionOf([
        { column: 'Product', op: '==', value: 'Landlord' },
        { column: 'Claims Last Year', op: '>', value: '3' },
      ]),
    ).toBe("product == 'Landlord' && claims_last_year > 3");
    expect(expressionOf([{ column: 'Product', op: '==', value: '' }])).toBe('');
  });

  it('asks for a number where more or less is compared', () => {
    expect(conditionProblem({ column: 'Product', op: '>', value: 'Home' })).toMatch(/number/);
    expect(conditionProblem({ column: 'Product', op: '==', value: 'Home' })).toBeUndefined();
  });

  it('reads a plain condition back in words, with the column as the business names it', () => {
    expect(conditionWords("product == 'Landlord' && claims_last_year > 3", ['Product', 'Claims Last Year'])).toBe(
      'Product is “Landlord” and Claims Last Year is more than 3',
    );
    expect(conditionWords('documents_complete == false || x != 2')).toBe('Documents complete is no or X is not 2');
    // anything else is shown as written
    expect(conditionWords('(a > 1) && b')).toBeUndefined();
    expect(conditionWords('days(a, b) > 3')).toBeUndefined();
  });
});
