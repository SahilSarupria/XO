import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courseInWords, courseOf, resultOf, say, type Reading } from '../src/index.js';

const r = (day: string, value: number): Reading => ({ at: `${day}T06:00:00.000Z`, value, basis: {} });
const now = (day: string) => new Date(`${day}T12:00:00.000Z`);
const down = { direction: 'down_to' as const, target: 200_000, by: '2027-03-31' };
const INR = { kind: 'money' as const, currency: 'INR' };

test('no forecast from too little: one reading, or a few on nearby days', () => {
  assert.equal(courseOf(down, [], now('2026-12-01')).state, 'no_reading');
  const c = courseOf(
    down,
    [r('2026-12-01', 900_000), r('2026-12-02', 800_000), r('2026-12-03', 700_000), r('2026-12-04', 600_000)],
    now('2026-12-04'),
  );
  assert.equal(c.state, 'too_early');
  assert.equal(c.arrives, undefined);
  assert.equal(c.progress, 0.429);
});

test('on course, behind, and not moving, by the usual pace: one odd day does not decide it', () => {
  const days = ['01', '05', '09', '13', '17', '21'];
  const steady = days.map((d, i) => r(`2026-12-${d}`, 900_000 - i * 40_000)); // 10,000 a day
  steady[3] = r('2026-12-13', 1_500_000); // a statement read twice that day
  const c = courseOf(down, steady, now('2026-12-21'));
  assert.equal(c.state, 'on_course');
  assert.ok(Math.abs(c.perDay! + 10_000) < 1, String(c.perDay));
  assert.equal(c.arrives, '2027-02-09');
  assert.equal(courseOf({ ...down, by: '2027-01-15' }, steady, now('2026-12-21')).state, 'behind');
  assert.ok(courseOf({ ...down, by: '2027-01-15' }, steady, now('2026-12-21')).neededPerDay! < -10_000);
  const flat = days.map((d) => r(`2026-12-${d}`, 900_000));
  assert.equal(courseOf(down, flat, now('2026-12-21')).state, 'not_moving');
  const worse = days.map((d, i) => r(`2026-12-${d}`, 900_000 + i * 1000));
  assert.equal(courseOf(down, worse, now('2026-12-21')).state, 'not_moving');
  assert.ok(courseOf(down, worse, now('2026-12-21')).progress! < 0);
});

test('reached is the number, not the steps: it says since when it has held, slips when it goes back, and is missed after its day', () => {
  const read = [
    r('2026-12-01', 900_000),
    r('2026-12-10', 190_000),
    r('2026-12-12', 250_000),
    r('2026-12-20', 180_000),
    r('2026-12-22', 150_000),
  ];
  const c = courseOf(down, read, now('2026-12-22'));
  assert.equal(c.state, 'reached');
  assert.equal(c.reachedAt, '2026-12-20T06:00:00.000Z');
  assert.equal(courseOf(down, read.slice(0, 3), now('2026-12-12')).state, 'slipped');
  assert.equal(courseOf({ ...down, by: '2026-12-05' }, read.slice(0, 1), now('2026-12-12')).state, 'missed');
  const up = { direction: 'up_to' as const, target: 95 };
  assert.equal(courseOf(up, [r('2026-12-01', 40), r('2026-12-02', 96)], now('2026-12-02')).state, 'reached');
});

test('what was achieved, and the words for it', () => {
  assert.deepEqual(resultOf([r('2026-12-21', 150_000), r('2026-12-01', 900_000)]), {
    from: 900_000,
    to: 150_000,
    change: -750_000,
    days: 20,
    readings: 2,
    startedAt: '2026-12-01T06:00:00.000Z',
    endedAt: '2026-12-21T06:00:00.000Z',
  });
  assert.equal(resultOf([r('2026-12-01', 1)]), undefined);
  assert.equal(say(1234567, INR), '₹12,34,567');
  assert.equal(say(96.04, { kind: 'percent' }), '96%');
  assert.equal(say(3, { kind: 'count', noun: 'open queries' }), '3 open queries');
  assert.match(
    courseInWords(down, INR, courseOf(down, [r('2026-12-01', 900_000)], now('2026-12-01'))),
    /₹9,00,000 now, target ₹2,00,000 by 31 Mar 2027. Too early/,
  );
});
