/**
 * ADR 0094 — an application's entities, mapped onto the organisation's own lists.
 *
 * An application says what it keeps ("policy": policy_no, holder, email); the organisation model knows what the business's lists
 * are (ADR 0091). An entity maps to the list whose columns say most of its fields (at least half of them), and its key field to
 * that list's column; an entity that names a key maps only to a list that holds it (ADR 0095). The map is computed from both, every time, never stored: when either changes, it follows. It is used to
 * say what an application's data is in the business's own words, and to run a workflow an event starts on the rows of the
 * entity the event is about, and only those.
 */
import type { OrgEntityType, OrganisationModel } from '@xo/understanding';
import type { AppEntity } from './applications.js';

export interface EntityMapping {
  readonly entity: string;
  readonly entityTypeId: string;
  /** The list's name in the organisation's words. */
  readonly list: string;
  /** Each field of the entity that a column of the list says, and that column. */
  readonly fields: readonly { readonly field: string; readonly column: string }[];
  /** The entity's key field and the column that holds it, when both are known. */
  readonly key?: { readonly field: string; readonly column: string };
  /** Share of the entity's fields the list has. */
  readonly coverage: number;
}

const norm = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function columnFor(field: string, t: OrgEntityType): string | undefined {
  const f = norm(field);
  return t.attributes.find((a) => norm(a.header) === f)?.header;
}

/** Each entity, mapped to the list that best says its fields (at least half of them), or left out. */
export function mapEntities(entities: readonly AppEntity[], org: OrganisationModel): EntityMapping[] {
  const out: EntityMapping[] = [];
  for (const e of entities) {
    let best: EntityMapping | undefined;
    for (const t of org.entityTypes) {
      const fields = e.fields
        .map((f) => ({ field: f.name, column: columnFor(f.name, t) }))
        .filter((x): x is { field: string; column: string } => x.column !== undefined);
      const coverage = e.fields.length === 0 ? 0 : fields.length / e.fields.length;
      if (coverage < 0.5) continue;
      const keyColumn = e.key !== undefined ? columnFor(e.key, t) : undefined;
      // ADR 0095: an entity that names its key is that list only when the list holds the key: a list of policies that only
      // shares a quote's reference to its policy is not a list of quotes
      if (e.key !== undefined && keyColumn === undefined) continue;
      const m: EntityMapping = {
        entity: e.name,
        entityTypeId: t.id,
        list: t.name,
        fields,
        ...(e.key !== undefined && keyColumn !== undefined ? { key: { field: e.key, column: keyColumn } } : {}),
        coverage: Math.round(coverage * 100) / 100,
      };
      if (
        best === undefined ||
        m.coverage > best.coverage ||
        (m.coverage === best.coverage && m.key !== undefined && best.key === undefined)
      )
        best = m;
    }
    if (best !== undefined) out.push(best);
  }
  return out;
}
