import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addDays, everyInWords, rhythmOf } from '../src/index.js';

const monthly = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i * 30));

test('a monthly company is quiet after a second month passed without anything, and not a day before', () => {
  const days = monthly('2026-01-05', 9);
  const last = days.at(-1)!;
  const on = (n: number) => rhythmOf(days, addDays(last, n))!;
  assert.deepEqual([on(31).state, on(60).state, on(67).state, on(68).state], ['steady', 'steady', 'steady', 'quiet']);
  assert.deepEqual([on(68).usual, on(95).missed, on(68).last, on(68).quietFrom], [30, 3, last, addDays(last, 68)]);
  // the same day twice, and days the records do not reach yet, change nothing
  assert.deepEqual(rhythmOf([...days, last, addDays(last, 300)], addDays(last, 68)), on(68));
});

test('nothing is said of a company seen too seldom, or with no rhythm', () => {
  assert.equal(rhythmOf([], '2026-06-01'), undefined);
  assert.equal(rhythmOf(monthly('2026-01-01', 4), '2027-01-01')!.state, 'too_few');
  assert.equal(
    rhythmOf(['2026-01-01', '2026-01-04', '2026-02-20', '2026-02-22', '2026-05-01', '2026-05-03'], '2026-12-01')!.state,
    'irregular',
  );
});

test('a stretch that was empty last year too is said as such', () => {
  // every two weeks, from February to September only
  const season = (y: number) => Array.from({ length: 17 }, (_, i) => addDays(`${y}-02-02`, i * 14));
  const on = rhythmOf([...season(2025), ...season(2026)], '2026-11-15')!;
  assert.deepEqual([on.state, on.usual, on.lastYearToo], ['quiet', 14, true]);
  // the first winter has no year before it to be held against
  assert.equal(rhythmOf(season(2026), '2026-11-15')!.lastYearToo, undefined);
  // and one that came all through last autumn is missed now
  const always = Array.from({ length: 40 }, (_, i) => addDays('2025-02-02', i * 14));
  assert.equal(rhythmOf(always, '2026-11-15')!.lastYearToo, undefined);
  assert.equal(rhythmOf(always, '2026-11-15')!.state, 'quiet');
});

test('how often, in words', () => {
  assert.deepEqual([1, 7, 14, 30, 91, 45].map(everyInWords), [
    'nearly every day',
    'about every week',
    'about every two weeks',
    'about every month',
    'about every three months',
    'about every 45 days',
  ]);
});

/** The measurement the bounds rest on: simulated companies, a year each. Fixed seed, so it holds or it does not. */
test('few false alarms: steady companies have none, one that skips a month in ten seldom has one, one that buys at random is seldom watched', () => {
  let s = 20261226;
  const u = () => ((s = (Math.imul(s ^ (s >>> 15), 1 | s) + 0x6d2b79f5) | 0), ((s ^ (s >>> 14)) >>> 0) / 4294967296);
  const normal = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  const kinds: Record<string, () => number> = {
    monthly: () => 30 + Math.max(-6, Math.min(6, normal() * 2.5)),
    skips: () => 30 * (u() < 0.1 ? 2 : 1) + normal() * 3,
    random: () => Math.max(1, -20 * Math.log(u() + 1e-12)),
  };
  const share = (gap: () => number) => {
    let [wrong, watched, looks] = [0, 0, 0];
    const companies = 400;
    for (let i = 0; i < companies; i++) {
      const days = ['2024-01-01'];
      const next = () => days.push(addDays(days.at(-1)!, Math.max(1, Math.round(gap()))));
      for (let k = 0; k < 6; k++) next();
      const from = days.at(-1)!;
      let once = false;
      while (days.at(-1)! < addDays(from, 365)) {
        const before = [...days];
        next();
        looks++;
        const r = rhythmOf(before, addDays(days.at(-1)!, -1))!;
        if (r.state === 'steady' || r.state === 'quiet') watched++;
        if (r.state === 'quiet') once = true;
      }
      if (once) wrong++;
    }
    return { wrong: wrong / companies, watched: watched / looks };
  };
  const [monthly_, skips, random] = [share(kinds['monthly']!), share(kinds['skips']!), share(kinds['random']!)];
  assert.equal(monthly_.wrong, 0);
  assert.ok(skips.wrong < 0.04, String(skips.wrong));
  assert.ok(random.watched < 0.2, String(random.watched));
});
