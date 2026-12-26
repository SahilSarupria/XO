/** ADR 0119 — what of this business's own word concerns one person now. Home and the daily brief both ask this. */
import { here, nameOf } from '../know-how/service.js';
import { roleAllows } from '../workspace/permissions.js';
import { roleOf } from '../workspace/workspace.js';
import { wordsNow, type Where, type WordNow } from './service.js';

export interface WordForPerson {
  readonly wordId: string;
  readonly company: string;
  readonly what: string;
  readonly by: string;
  readonly days: number;
  readonly with: { readonly name: string | null; readonly here: boolean } | null;
}
/** What of it concerns one person now: their own that is late or close; for whoever manages, what is late or kept by nobody here. */
export async function wordsFor(c: Where, person: string, now = new Date()): Promise<{ late: WordForPerson[]; soon: WordForPerson[] }> {
  const people = here(c.workspace);
  const manages = roleAllows(roleOf(c.workspace, person) ?? 'viewer', 'manage');
  const near = (await wordsNow(c, now)).words.filter((x) => x.state === 'late' || x.state === 'soon');
  const shown = near.filter((x) => x.word.keptBy === person || (manages && (x.state === 'late' || !people.has(x.word.keptBy))));
  const said = (x: WordNow): WordForPerson => ({
    wordId: x.word.wordId,
    company: x.word.company,
    what: x.word.what,
    by: x.word.by,
    days: x.days,
    with:
      x.word.keptBy === person
        ? null
        : {
            name: nameOf(c.workspace, x.word.keptBy) ?? (x.word.keptBy === c.workspace.identityId ? 'The owner' : null),
            here: people.has(x.word.keptBy),
          },
  });
  return { late: shown.filter((x) => x.state === 'late').map(said), soon: shown.filter((x) => x.state === 'soon').map(said) };
}
