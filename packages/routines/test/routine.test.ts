import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asksRoutine,
  asksWords,
  betterKey,
  betterOf,
  betterWords,
  changed,
  dayWords,
  dueBetween,
  figureIn,
  fitOf,
  ideasFor,
  isDue,
  isLate,
  isOver,
  nextDue,
  readings,
  readingsWords,
  readRoutine,
  readRoutineChange,
  routineIn,
  slotsBetween,
  spanIn,
  standOf,
  stepsOn,
  take,
  whenIn,
  whenWords,
  type Answer,
  type Run,
  type Step,
  type When,
} from '../src/index.js';

const LIST = `Closing
- Wipe all tables
- Clean the coffee machine
- Check the fridge temperature (below 5 °C)
- Count the till and write down the amount
- Take a photo of the counter
- Close the windows
- Turn off the lights
- Set the alarm
- Any damage? yes/no`;
const steps = readRoutine(LIST).steps;
const today = '2026-12-29'; // a Tuesday
const daily: When = { kind: 'days', days: [1, 2, 3, 4, 5, 6, 7], by: '22:00' };
const r = { name: 'Closing', steps, when: daily, today };
const said = (t: string) => readRoutineChange(t, r).changes[0];
const run = (day: string, answers: Record<string, Partial<Answer>>, done = true): Run => ({
  id: day,
  day,
  at: `${day}T21:00:00Z`,
  version: 1,
  answers: Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, { at: `${day}T21:00:00Z`, ...a }])),
  ...(done ? { done: `${day}T21:30:00Z` } : {}),
});

test('days: when it is due, and when the next time is', () => {
  const on = (t: string): When => whenIn(t)!.when!;
  assert.equal(whenWords(on('every weekday by 7 am')), 'Monday to Friday by 7:00');
  assert.deepEqual(dueBetween(on('every Monday and Thursday'), '2026-12-28', '2027-01-05'), ['2026-12-28', '2026-12-31', '2027-01-04']);
  assert.equal(nextDue(on('the last working day of the month'), '2026-12-29'), '2026-12-31');
  assert.equal(nextDue(on('the first Monday of the month'), '2026-12-29'), '2027-01-04');
  assert.equal(isDue(on('every day except Sunday'), '2026-12-27'), false);
  const twice = on('readings at 9:00, 13:00 and 17:00');
  assert.equal(slotsBetween(twice, today, today).length, 3);
  assert.equal(slotsBetween({ kind: 'each', of: 'guest' }, today, today).length, 0);
});

test('an answer is held against its limits while whoever gives it still stands there', () => {
  const fridge = steps.find((s) => /fridge/i.test(s.text))!;
  assert.equal(asksWords(fridge), 'a number, below 5 °C');
  assert.deepEqual(take(fridge, '4,2'), { ok: true, value: '4.2' });
  const warm = take(fridge, '8.1 °C');
  assert.ok(warm.ok && warm.odd === true && warm.why === '8.1 °C is not below 5 °C');
  assert.equal(take(fridge, 'cold').ok, false);
  assert.equal(take(fridge, '').ok, false);
  const damage = steps.at(-1)!;
  const yes = take(damage, 'yes');
  assert.ok(yes.ok && yes.odd === true);
  const no = take(damage, 'No');
  assert.ok(no.ok && no.odd === undefined);
  assert.equal(figureIn('1,250.50'), 1250.5);
  assert.equal(figureIn('1.250,50'), 1250.5);
  assert.equal(figureIn('-18'), -18);
  assert.equal(figureIn('3 or 4'), undefined);
});

test('what is said later: limits, days, steps, places, answers', () => {
  const step = (t: string): Step | undefined => {
    const c = said(t);
    return c !== undefined && 'step' in c ? changed(steps, c).find((s) => s.id === c.step) : undefined;
  };
  assert.deepEqual([step('the fridge must be below 4')?.max, step('fridge can be up to 6 degrees')?.max], [4, 6]);
  assert.deepEqual(step('windows only on Fridays')?.only, [5]);
  assert.equal(step('make the windows a photo')?.kind, 'photo');
  assert.equal(step('just a tick for the till')?.kind, 'tick');
  assert.equal(step('if the fridge is warm call Petra')?.otherwise, 'If the fridge is warm call Petra');
  const add = changed(steps, said('add water the plants before the lights')!);
  assert.equal(
    add.findIndex((s) => s.text === 'Water the plants') + 1,
    add.findIndex((s) => /lights/.test(s.text)),
  );
  assert.equal(new Set(add.map((s) => s.id)).size, add.length);
  assert.equal(changed(steps, said('put the alarm first')!)[0]!.text, 'Set the alarm');
  assert.equal(changed(steps, said('take out the alarm')!).length, steps.length - 1);
  assert.deepEqual(said('not on Sundays'), { kind: 'when', when: { kind: 'days', days: [1, 2, 3, 4, 5, 6], by: '22:00' } });
  assert.deepEqual(said('fridge 4.2, till 312.50'), {
    kind: 'did',
    answers: [
      { step: 's3', value: '4.2' },
      { step: 's4', value: '312.5' },
    ],
  });
  assert.deepEqual(said('no photo today because the camera is broken'), {
    kind: 'did',
    answers: [{ step: 's5', skipped: 'The camera is broken' }],
  });
  assert.equal(said('start one for Mia')?.kind, 'begin');
  assert.equal(said('undo')?.kind, 'undo');
  for (const t of ["what's the weather tomorrow?", "thanks, that's great", 'send it to Anna']) assert.equal(said(t), undefined, t);
});

test('questions: which day, which step, and what they are about', () => {
  assert.deepEqual(spanIn('last week', today), { from: '2026-12-21', to: '2026-12-27', said: 'last week' });
  assert.equal(spanIn('on Tuesday', today)?.from, '2026-12-22');
  assert.equal(spanIn('last month', today)?.to, '2026-11-30');
  const was = said('did anyone check the fridge yesterday?');
  assert.ok(was?.kind === 'ask' && was.ask.kind === 'was' && was.ask.step === 's3' && was.ask.span.from === '2026-12-28');
  const who = said('who closed yesterday?');
  assert.ok(who?.kind === 'ask' && who.ask.kind === 'by' && who.ask.step === undefined);
  // the name of the list beside a step only says which list
  for (const t of ['did anyone check the fridge yesterday when closing?', 'did anyone check the fridge when we closed yesterday?']) {
    const at = said(t);
    assert.ok(at?.kind === 'ask' && at.ask.kind === 'was' && at.ask.step === 's3', `${t}: ${JSON.stringify(at)}`);
  }
  for (const t of ['was the closing done last week?', 'was the closing done properly yesterday?', 'what was odd when closing last week?']) {
    const at = said(t);
    assert.ok(at?.kind === 'ask' && !('step' in at.ask && at.ask.step !== undefined), `${t}: ${JSON.stringify(at)}`);
  }
  assert.equal(asksRoutine('How do we close the café?', today)?.kind, 'how');
  assert.equal(asksRoutine('What was skipped last week when closing?', today)?.kind, 'skipped');
  assert.equal(asksRoutine('Wipe the tables', today), undefined);
  assert.ok(fitOf('close the café', r) >= 0.5);
  assert.equal(fitOf('the sales in March', r), 0);
});

test('the days: done, odd, begun, not done, and still time in the night after', () => {
  const [slot] = slotsBetween(daily, '2026-12-28', '2026-12-28');
  assert.equal(isOver(slot!, { day: '2026-12-29', time: '01:30' }), false);
  assert.equal(isLate(slot!, { day: '2026-12-29', time: '01:30' }), true);
  assert.equal(isOver(slot!, { day: '2026-12-29', time: '09:00' }), true);
  assert.equal(standOf(undefined, true), 'missed');
  assert.equal(standOf(run('2026-12-28', { s1: {} }, false), true), 'part');
  assert.equal(standOf(run('2026-12-28', { s3: { value: '8', odd: true } }), true), 'odd');
  assert.equal(standOf(run('2026-12-28', { s3: { value: '4' } }), true), 'done');
  assert.equal(stepsOn([{ ...steps[0]!, only: [5] }], today).length, 0);
  assert.equal(dayWords('2026-12-28', today), 'yesterday');
  const l = readings(steps[2]!, [run('2026-12-28', { s3: { value: '8.1', odd: true } }), run('2026-12-27', { s3: { value: '4' } })]);
  assert.deepEqual(
    l.map((x) => x.value),
    [4, 8.1],
  );
  assert.equal(readingsWords(steps[2]!, l), '4 to 8.1 °C, 1 of 2 outside');
});

test('what could be better is said of the steps, once, and only with days that speak for it', () => {
  const days = dueBetween(daily, '2026-11-20', '2026-12-28');
  const runs = days.map((d, i) =>
    run(d, {
      s1: {},
      s2: i % 7 === 2 ? { skipped: 'Closed kitchen' } : {},
      s3: { value: i % 2 === 0 ? '6' : '4', ...(i % 2 === 0 ? { odd: true as const } : {}) },
      s6: i % 5 < 4 ? { skipped: 'No windows open' } : {},
    }),
  );
  const l = betterOf(steps, runs);
  assert.deepEqual(
    l.map((b) => b.kind),
    ['not_on', 'limit', 'drop'],
  );
  assert.match(betterWords(l[2]!, steps).says, /was left out \d+ of \d+ times, mostly: “No windows open”/);
  assert.equal(betterOf(steps, runs, l.map(betterKey)).length, 0);
  assert.equal(betterOf(steps, runs.slice(0, 3)).length, 0);
});

test('a list is asked for without steps: ideas are offered, and none of them is on it', () => {
  const x = routineIn('Make a checklist for closing the café');
  assert.ok(x?.empty === true && x.read.steps.length === 0 && x.read.name === 'Closing the café');
  assert.ok(ideasFor('closing').length >= 6);
  assert.equal(ideasFor('closing', [{ text: 'Lights off' }]).length, ideasFor('closing').length - 1);
  assert.deepEqual(routineIn('New colleagues need the same things from us each time')?.read.when, { kind: 'each', of: 'new colleague' });
});
