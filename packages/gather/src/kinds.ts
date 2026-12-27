/**
 * ADR 0146 — one thing that is asked of somebody: what it is called in the list, how it reads to the one who answers, and what kind of
 * answer it takes. The kind decides the field they see and how the answer is held against what makes sense.
 */
export type AnswerKind = 'text' | 'long' | 'number' | 'date' | 'time' | 'yes_no' | 'choice' | 'email' | 'phone' | 'file';
export const ANSWER_KINDS: readonly AnswerKind[] = ['text', 'long', 'number', 'date', 'time', 'yes_no', 'choice', 'email', 'phone', 'file'];
export interface Ask {
  readonly id: string;
  /** What it is called in the list: the heading of the column it fills, or of a new one. */
  readonly title: string;
  /** As the one who answers reads it. */
  readonly question: string;
  readonly kind: AnswerKind;
  readonly choices?: readonly string[];
  /** As many of the choices as they like: "which days can you". */
  readonly many?: true;
  /** The choices are the list's own: something else may be written as well. */
  readonly other?: true;
  /** The column of the list that holds it; none where the list has no such column yet. */
  readonly column?: string;
  /** What the day is of: the end of something, a birth, or one that is still to come. */
  readonly day?: 'ends' | 'born' | 'coming';
  /** It stands on the file asked for by this one, and is read from there. */
  readonly on?: string;
  /** "Any allergies": having none is an answer. */
  readonly none?: true;
  /** They are shown what the list holds, and say whether it is still right. */
  readonly check?: true;
}
export const GATHER_LIMITS = {
  asks: 12,
  title: 60,
  question: 200,
  choices: 12,
  choice: 60,
  people: 500,
  /** Answers through one link that anybody may open. */
  open: 2_000,
  text: 500,
  long: 2_000,
  days: 180,
} as const;

/** What is wrong with asks as they come from outside, or nothing. */
export function checkAsks(asks: readonly Ask[]): string | undefined {
  if (asks.length === 0) return 'at least one thing to ask for';
  if (asks.length > GATHER_LIMITS.asks) return `up to ${GATHER_LIMITS.asks} things to ask for`;
  const ids = new Set<string>();
  for (const a of asks) {
    if (!/^a\d{1,3}$/.test(a.id) || ids.has(a.id)) return 'each thing to ask for once';
    ids.add(a.id);
    if (a.title.trim() === '' || a.title.length > GATHER_LIMITS.title) return `a name of up to ${GATHER_LIMITS.title} characters for each`;
    if (a.question.trim() === '' || a.question.length > GATHER_LIMITS.question)
      return `a question of up to ${GATHER_LIMITS.question} characters`;
    if (!ANSWER_KINDS.includes(a.kind)) return `a kind of answer for “${a.title}”`;
    if (a.kind === 'choice') {
      const c = a.choices ?? [];
      if (c.length < 2 || c.length > GATHER_LIMITS.choices || new Set(c.map((x) => x.toLowerCase())).size !== c.length)
        return `2 to ${GATHER_LIMITS.choices} different choices for “${a.title}”`;
      if (c.some((x) => x.trim() === '' || x.length > GATHER_LIMITS.choice)) return `choices of up to ${GATHER_LIMITS.choice} characters`;
    }
    if (a.on !== undefined && !asks.some((x) => x.id === a.on && x.kind === 'file')) return `the file “${a.title}” stands on`;
  }
  if (new Set(asks.map((a) => a.title.trim().toLowerCase())).size !== asks.length) return 'two things with the same name';
  return undefined;
}
