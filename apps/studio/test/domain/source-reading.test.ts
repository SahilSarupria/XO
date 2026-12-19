/** U6 — each source says how XO reads it: a list as rows at once, a document when it is needed, a procedure once analysed. */
import { describe, expect, it } from 'vitest';
import { howXoReads } from '../../src/domain/sourceReading';

describe('how XO reads a source', () => {
  it('a list is read as rows as soon as it arrives', () => {
    expect(howXoReads('members.xlsx', undefined).label).toBe('Read as a list');
    expect(howXoReads('Book1.CSV', undefined).tone).toBe('success');
  });
  it('a document or a photo is read when a goal or a question needs it', () => {
    expect(howXoReads('policy.pdf', undefined)).toMatchObject({ label: 'Read when needed', tone: 'neutral' });
    expect(howXoReads('IMG_2210.jpg', undefined).detail).toMatch(/first time a goal or a question needs it/);
  });
  it('a document analysed is read as a procedure; one that failed or is under way says so', () => {
    expect(howXoReads('policy.pdf', { status: 'succeeded' }).label).toBe('Read as a procedure');
    expect(howXoReads('policy.pdf', { status: 'failed' }).label).toBe('Could not be read');
    expect(howXoReads('policy.pdf', { status: 'running' }).label).toBe('Reading…');
  });
});
