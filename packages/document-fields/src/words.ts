/**
 * Reading a goal's words, shared by the goal readers (@xo/capability-registry's needs and @xo/understanding's terms) so they read
 * a describing word the same way.
 */

const STATE_WORDS = new Set([
  'due',
  'overdue',
  'new',
  'late',
  'open',
  'active',
  'inactive',
  'current',
  'urgent',
  'recent',
  'delinquent',
  'dormant',
  'vacant',
  'compliant',
  'valid',
  'invalid',
  'outstanding',
  'pending',
  'eligible',
  'ineligible',
]);
const NOT_STATE = new Set([
  'thing',
  'something',
  'anything',
  'everything',
  'nothing',
  'string',
  'building',
  'meeting',
  'need',
  'feed',
  'seed',
]);

/**
 * Whether a word describes a state a row can be in ("eligible", "unpaid", "approved", "expiring"), rather than naming a kind of
 * thing ("client", "sales"). In "each eligible policy" the state word picks rows; "policy" is the thing.
 */
export function describesState(word: string): boolean {
  const w = word.toLowerCase();
  if (NOT_STATE.has(w)) return false;
  return STATE_WORDS.has(w) || /^un\p{L}{3,}$/u.test(w) || /\p{L}{3,}(?:ible|able|ed|ing)$/u.test(w);
}

/** A state word that is the negation of another ("unpaid" of "paid"), with the word it negates; undefined otherwise. */
export function negatedState(word: string): string | undefined {
  const w = word.toLowerCase();
  return /^un\p{L}{3,}$/u.test(w) && !STATE_WORDS.has(w) ? w.slice(2) : undefined;
}
