/**
 * One way of working, offered to many clients (ADR 0113, 0114). A firm that looks after several businesses keeps its due dates and
 * its rules once. Each client takes or leaves them. A rule learned at one client can help the others only if nothing of that client
 * goes with it, and only where it holds on the other client's own answers.
 */
import { meets, settledQuestions, truthOf, type JudgedCase, type JudgmentStep, type LearnedRule } from '@xo/judgments';

export interface Lesson {
  readonly rule: LearnedRule;
  /** The step it answers, in the words it is asked in: the same words are the same step at every client. */
  readonly step: JudgmentStep;
}
/** Every piece of text that would leave with a lesson, for a person to read before it does. */
export const textsOf = (l: Lesson): string[] => [
  l.step.instruction,
  ...l.step.into,
  ...(l.step.labels ?? []),
  ...(l.rule.when.column === '(document)' ? [] : [l.rule.when.column]),
  l.rule.when.value,
  l.rule.then,
];

export type Carried = { readonly what: string; readonly why: 'number' | 'address' | 'name' };
/**
 * What of a client a lesson would carry: a long number, an address, or a name the client's own records hold. `isName` says which
 * words of a text are such names. One is enough to keep the lesson at home.
 */
export function carries(l: Lesson, isName: (text: string) => readonly string[]): Carried[] {
  const out = new Map<string, Carried>();
  for (const t of textsOf(l)) {
    for (const m of t.matchAll(/[^\s@]+@[^\s@]+\.[^\s@]+|https?:\/\/\S+|\bwww\.\S+/giu)) out.set(m[0], { what: m[0], why: 'address' });
    for (const m of t.matchAll(/[\p{L}\d][\d\p{L}/.-]*/gu))
      if ((m[0].match(/\d/g) ?? []).length >= 4) out.set(m[0], { what: m[0], why: 'number' });
    for (const n of isName(t)) if (!out.has(n)) out.set(n, { what: n, why: 'name' });
  }
  return [...out.values()];
}

export interface Trial {
  /** Answers people here settled for this step. */
  readonly settled: number;
  /** Of those, the ones the rule speaks about. */
  readonly speaksOf: number;
  readonly right: number;
  readonly wrong: number;
  readonly verdict:
    /** It agrees with everything settled here that it speaks about. */
    | 'holds'
    | 'does_not_hold'
    /** It speaks about none of them, or none are settled: nothing here says whether it is right. */
    | 'not_tried';
}
const tidy = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
/** What the rule would have said about the answers people here stand behind, against what they said. */
export function tryLesson(l: Lesson, cases: readonly JudgedCase[]): Trial {
  const settled = settledQuestions(cases.filter((c) => c.step === l.rule.step));
  const spoken = settled.filter((c) => meets(c, l.rule.when));
  const right = spoken.filter((c) => tidy(truthOf(c)?.[l.rule.column] ?? '') === tidy(l.rule.then)).length;
  const wrong = spoken.length - right;
  return {
    settled: settled.length,
    speaksOf: spoken.length,
    right,
    wrong,
    verdict: wrong > 0 ? 'does_not_hold' : spoken.length === 0 ? 'not_tried' : 'holds',
  };
}
export function trialInWords(t: Trial): string {
  if (t.settled === 0) return 'nobody here has settled one of these yet, so it cannot be tried';
  if (t.speaksOf === 0) return `it says nothing about the ${t.settled} settled here, so it cannot be tried`;
  return t.wrong === 0
    ? `right on ${t.right === 1 ? 'the 1' : `all ${t.right}`} settled here that it speaks about`
    : `wrong on ${t.speaksOf === 1 ? 'the 1' : `${t.wrong} of the ${t.speaksOf}`} settled here that it speaks about`;
}

// ---- what a client was offered ----------------------------------------------------------------------------------------------------

/** A part of a firm's method. `rev` goes up when it changes. */
export interface Offered {
  readonly itemId: string;
  readonly rev: number;
}
export interface Answer {
  readonly rev: number;
  readonly said: 'taken' | 'left';
}
/** What waits for this client: never answered, or changed since it was taken. What was left stays left, whatever changed. */
export const waiting = <T extends Offered>(method: readonly T[], answers: Readonly<Record<string, Answer>>): T[] =>
  method.filter((m) => {
    const a = answers[m.itemId];
    return a === undefined || (a.said === 'taken' && a.rev < m.rev);
  });
