/** ADR 0170 — what the days say, in a sentence that can be read out. */
import { limitWords, withUnit } from './limits.js';
import type { Answer, Run, Step } from './model.js';
import { answerWords } from './check.js';
import { dayName, dayNo, weekday } from './when.js';
import type { Stand } from './wall.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "today", "yesterday", "Tuesday", "Tuesday 15 December". */
export function dayWords(day: string, today: string): string {
  const back = dayNo(today) - dayNo(day);
  if (back === 0) return 'today';
  if (back === 1) return 'yesterday';
  if (back === -1) return 'tomorrow';
  const long = `${dayName(weekday(day))} ${Number(day.slice(8, 10))} ${MONTHS[Number(day.slice(5, 7)) - 1]!}`;
  return back > 1 && back < 7
    ? dayName(weekday(day))
    : day.slice(0, 4) === today.slice(0, 4) || Math.abs(back) < 60
      ? long
      : `${long} ${day.slice(0, 4)}`;
}
export const KIND_WORDS: Readonly<Record<Step['kind'], string>> = {
  tick: 'a tick',
  number: 'a number',
  photo: 'a photo',
  choice: 'one of several',
  yes_no: 'yes or no',
  words: 'a few words',
};
/** "a number, below 5 °C", "calm, busy or chaotic". */
export function asksWords(s: Step): string {
  if (s.kind === 'number') {
    const l = limitWords(s);
    return l === '' ? `a number${s.unit !== undefined ? ` in ${s.unit}` : ''}` : `a number, ${l}`;
  }
  if (s.kind === 'choice' && s.choices !== undefined)
    return s.choices.length > 1 ? `${s.choices.slice(0, -1).join(', ')} or ${s.choices.at(-1)!}` : (s.choices[0] ?? '');
  return KIND_WORDS[s.kind];
}
export const STAND_WORDS: Readonly<Record<Stand, string>> = {
  done: 'done',
  odd: 'done, with something odd',
  part: 'begun, not finished',
  missed: 'not done',
  now: 'not done yet',
  ahead: 'still to come',
};
/** Everything of a run that is worth reading: what was out of the ordinary, and what was left out. */
export function worthOf(
  r: Pick<Run, 'answers'>,
  steps: readonly Step[],
): readonly { readonly step: Step; readonly answer: Answer; readonly says: string }[] {
  return steps.flatMap((s) => {
    const a = r.answers[s.id];
    if (a === undefined || (a.odd !== true && a.skipped === undefined && a.note === undefined && s.kind !== 'words')) return [];
    const l = a.odd === true && s.kind === 'number' ? limitWords(s) : '';
    return [{ step: s, answer: a, says: `${s.text}: ${answerWords(s, a)}${l !== '' ? ` (should be ${l})` : ''}` }];
  });
}
export { withUnit };
