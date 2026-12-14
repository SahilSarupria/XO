/** The pre-start check's findings without the platform's codes; what is not recognised is shown as written. */
import { describe, expect, it } from 'vitest';
import { findingWords, itemWords } from '../../src/domain/readinessWords';

describe('pre-start check findings in words', () => {
  it('reads an open-items finding as a count of what is open, with each item’s words and no codes', () => {
    expect(
      findingWords(
        'unparsed-sentences: 2 open item(s) — uncovered-sentence: "Sample data"; uncovered-sentence: "Never match one credit twice."',
      ),
    ).toBe('2 sentences XO could not read as rules still open: "Sample data"; "Never match one credit twice."');
    expect(findingWords('review-items: 1 open item(s)')).toBe('1 item waiting for review still open');
  });

  it('says what a person does instead of the platform’s term', () => {
    expect(findingWords('"Hold the credit": assign the role that performs this human task')).toBe(
      '"Hold the credit": say who does this step',
    );
    expect(findingWords('"Post": not approved for its current contract')).toBe('"Post": not approved yet for what it does now');
  });

  it('leaves what it does not know as written', () => {
    expect(findingWords('the compiled graph is structurally invalid')).toBe('The compiled graph is structurally invalid');
    expect(itemWords('uncovered-sentence: Claims over 5000 go to the manager.')).toBe('Claims over 5000 go to the manager.');
  });
});
