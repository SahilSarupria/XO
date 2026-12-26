/**
 * ADR 0112 — what of the due dates concerns one person: what they keep; and for whoever manages the workspace, what is late with
 * somebody else and anything kept by nobody who is still here. Home and the daily brief both ask this.
 */
import { here, nameOf } from '../know-how/service.js';
import { roleAllows } from '../workspace/permissions.js';
import { roleOf } from '../workspace/workspace.js';
import { dueNow, type DueItem, type Where } from './service.js';

export interface DueForPerson extends DueItem {
  /** Set when it is somebody else's: their name, or that nobody here keeps it. */
  readonly with: { readonly name: string | null; readonly here: boolean } | null;
}
export async function dueFor(
  c: Where,
  person: string,
  now = new Date(),
  within = 3,
): Promise<{ readonly late: DueForPerson[]; readonly soon: DueForPerson[] }> {
  const [d, people] = [await dueNow(c, now, within), here(c.workspace)];
  const manages = roleAllows(roleOf(c.workspace, person) ?? 'viewer', 'manage');
  const mine = (x: DueItem, late: boolean) => x.keptBy === person || (manages && (late || !people.has(x.keptBy)));
  const said = (x: DueItem): DueForPerson => ({
    ...x,
    with:
      x.keptBy === person
        ? null
        : {
            name: nameOf(c.workspace, x.keptBy) ?? (x.keptBy === c.workspace.identityId ? 'The owner' : null),
            here: people.has(x.keptBy),
          },
  });
  return { late: d.late.filter((x) => mine(x, true)).map(said), soon: d.soon.filter((x) => mine(x, false)).map(said) };
}
