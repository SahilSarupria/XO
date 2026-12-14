// G2e: when a plan's wait before sending ends.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitUntil, waitWords } from '../src/index.js';

test('G2e: working days skip the weekend and holidays and end at the hour, in the wait’s time zone', () => {
  // Friday 18 Dec 2026, 15:00 in Kolkata (09:30Z)
  const fri = new Date('2026-12-18T09:30:00Z');
  const w = { workingDays: 3, at: '09:00', timezone: 'Asia/Kolkata' };
  assert.equal(waitUntil(w, fri).toISOString(), '2026-12-23T03:30:00.000Z', 'Wednesday 09:00 IST');
  assert.equal(waitUntil(w, fri, new Set(['2026-12-22'])).toISOString(), '2026-12-24T03:30:00.000Z', 'a holiday is skipped');
  assert.equal(waitUntil({ days: 2, at: '09:00', timezone: 'UTC' }, fri).toISOString(), '2026-12-20T09:00:00.000Z', 'calendar days');
  // late on Friday in UTC is already Saturday in Kolkata: the count starts from the local day
  assert.equal(
    waitUntil({ workingDays: 1, at: '09:00', timezone: 'Asia/Kolkata' }, new Date('2026-12-18T20:00:00Z')).toISOString(),
    '2026-12-21T03:30:00.000Z',
  );
  // across a daylight change (London, last Sunday of March): 09:00 local is 08:00Z after it
  assert.equal(
    waitUntil({ days: 3, at: '09:00', timezone: 'Europe/London' }, new Date('2026-03-27T12:00:00Z')).toISOString(),
    '2026-03-30T08:00:00.000Z',
  );
  assert.equal(waitWords(w), '3 working days (to 09:00, Asia/Kolkata)');
});
