/** ADR 0133 — how many rows of a list are like this, for a goal that is about them. */
import { checkWant, condWords, rowsOfWant, type Want } from '@xo/ways';
import { worldOf, type Where } from './service.js';

export async function countRows(
  c: Where,
  want: Want,
  now: Date,
): Promise<{ readonly count: number; readonly of: number; readonly noun: string; readonly from: string } | { readonly why: string }> {
  const ws = await worldOf(c, c.workspace.identityId);
  const wrong = checkWant(want, ws);
  if (wrong !== undefined) return { why: `XO cannot count them any more: ${wrong}` };
  const b = await rowsOfWant(want, ws, now.toISOString().slice(0, 10));
  if (b === undefined) return { why: 'the list cannot be read' };
  const d = ws.datasets.find((x) => x.id === want.about)!;
  const word = d.label
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .trim()
    .split(/\s+/)
    .at(-1)!
    .toLowerCase();
  return {
    count: b.items.length,
    of: b.read,
    noun: /^[\p{L}-]+s$/u.test(word) ? word : 'rows',
    from: `rows of “${d.label}”${want.where.length > 0 ? ` where ${want.where.map(condWords).join(' and ')}` : ''}`,
  };
}
