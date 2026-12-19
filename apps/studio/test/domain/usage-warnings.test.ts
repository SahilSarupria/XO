import { describe, expect, it } from 'vitest';
import { usageWarnings } from '../../src/domain/usageWarnings';

describe('usage warnings (U7)', () => {
  const u = (
    meters: {
      limit: 'runsPerMonth' | 'storageBytes' | 'members' | 'connectedSources' | 'modelCallsPerMonth';
      used: number;
      allowed: number | null;
    }[],
  ) => ({
    planName: 'Team',
    meters,
  });
  it('nothing below 80%, and nothing for a meter without a limit', () => {
    expect(
      usageWarnings(
        u([
          { limit: 'runsPerMonth', used: 79, allowed: 100 },
          { limit: 'members', used: 900, allowed: null },
        ]),
      ),
    ).toEqual([]);
  });
  it('near at 80%, reached at the limit or past it; reached ones come first', () => {
    const w = usageWarnings(
      u([
        { limit: 'runsPerMonth', used: 80, allowed: 100 },
        { limit: 'connectedSources', used: 6, allowed: 5 },
      ]),
    );
    expect(w.map((x) => [x.meter, x.level])).toEqual([
      ['connectedSources', 'reached'],
      ['runsPerMonth', 'near'],
    ]);
    expect(w[0]!.text).toBe(
      'Connected sources: the Team plan’s limit of 5 is reached, so no more sources can be connected. Change the plan, or make room.',
    );
    expect(w[1]!.text).toContain('80 of 100 used (80%)');
  });
  it('a zero allowance is not a warning about use (the plan offers none of it)', () => {
    expect(usageWarnings(u([{ limit: 'modelCallsPerMonth', used: 0, allowed: 0 }]))).toEqual([]);
  });
});
