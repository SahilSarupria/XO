/**
 * A5 — a document dropped into chat, linked to the record it is about: the row of one of the workspace's lists whose identifier
 * (its key, such as a member number) or whose name appears in the file's name or in what XO read of it. Only a single clear match
 * is a link; a document that names several records, or none, is said to, and nothing is guessed.
 */
import { recordsOf, type Dataset, type OrganisationModel } from '@xo/understanding';

export interface DocumentLink {
  /** The list the record is in, as the organisation calls it. */
  readonly list: string;
  readonly entityTypeId: string;
  /** The column and value it was found by. */
  readonly by: { readonly column: string; readonly value: string };
  /** What the record is called (its name column), when it has one. */
  readonly label?: string;
  /** The record's values, its first twelve columns. */
  readonly values: Readonly<Record<string, string>>;
}

export type LinkOutcome = { readonly linked: DocumentLink } | { readonly several: readonly string[] } | { readonly none: true };

const tokens = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
const phrase = (s: string) => ` ${tokens(s).join(' ')} `;
/** An identifier specific enough to mean one record: a code with letters and digits ("M-1", "P-0042"), or four characters at least. */
const identifies = (v: string) => {
  const a = v.replace(/[^\p{L}\p{N}]/gu, '');
  return a.length >= 4 || (a.length >= 2 && /\p{L}/u.test(a) && /\p{N}/u.test(a));
};
/** A column of codes ("M-1", "P-0042", "2024/117"): most of its values hold a digit and read as one short token run. */
const codeLike = (values: readonly string[]) => {
  const filled = values.map((v) => v.trim()).filter((v) => v !== '');
  if (filled.length === 0) return false;
  const codes = filled.filter((v) => /\p{N}/u.test(v) && /^[\p{L}\p{N}][\p{L}\p{N}\-/._ ]{0,30}$/u.test(v));
  return codes.length / filled.length >= 0.8;
};
/** A name specific enough to mean one record: four letters at least. */
const names = (v: string) => v.replace(/[^\p{L}]/gu, '').length >= 4;

/**
 * Finds the one record a document is about. An identifier counts more than a name: a document that holds a member number and
 * another member's name is linked by the number. A bare short number ("12") or a short word never counts: it would match too much.
 */
export function linkDocument(
  model: OrganisationModel,
  datasets: readonly Dataset[],
  doc: { readonly name: string; readonly text: string },
): LinkOutcome {
  const hay = phrase(`${doc.name.replace(/\.[a-z0-9]{1,5}$/i, '')} ${doc.text.slice(0, 60_000)}`);
  const hits: { score: number; link: DocumentLink }[] = [];
  for (const e of model.entityTypes) {
    const d = datasets.find((x) => x.id === e.datasetId);
    if (d === undefined) continue;
    const rows = recordsOf(d);
    // every column whose values tell the rows apart (the key, a reference number, an address), and the one people name them by
    const columns = [
      ...new Map(
        [
          ...(e.key !== undefined ? [{ header: e.key, weight: 2 }] : []),
          ...e.attributes
            .filter(
              (a) =>
                a.header !== e.label &&
                a.distinct >= 0.95 &&
                (['identifier', 'reference', 'email', 'phone', 'url'].includes(a.role) || codeLike(rows.map((r) => r[a.header] ?? ''))),
            )
            .map((a) => ({ header: a.header, weight: 2 })),
          ...(e.label !== undefined && e.label !== e.key ? [{ header: e.label, weight: 1 }] : []),
        ].map((c) => [c.header, c] as const),
      ).values(),
    ];
    for (const row of rows) {
      let score = 0;
      let by: DocumentLink['by'] | undefined;
      for (const c of columns) {
        const v = (row[c.header] ?? '').trim();
        if (!(c.weight === 2 ? identifies(v) : names(v))) continue;
        if (hay.includes(phrase(v))) {
          score += c.weight;
          by ??= { column: c.header, value: v };
        }
      }
      if (by === undefined) continue;
      const values = Object.fromEntries(
        Object.entries(row)
          .filter(([, v]) => v !== '')
          .slice(0, 12),
      );
      hits.push({
        score,
        link: {
          list: e.name,
          entityTypeId: e.id,
          by,
          ...(e.label !== undefined && (row[e.label] ?? '') !== '' ? { label: row[e.label]! } : {}),
          values,
        },
      });
    }
  }
  if (hits.length === 0) return { none: true };
  const best = Math.max(...hits.map((h) => h.score));
  const top = hits.filter((h) => h.score === best);
  if (top.length === 1) return { linked: top[0]!.link };
  return { several: top.slice(0, 3).map((h) => `${h.link.label ?? h.link.by.value} (${h.link.list})`) };
}
