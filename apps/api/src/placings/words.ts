/** ADR 0150 — the names and columns of one plan, for what is said about it. */
import { nameId, seeList, type RuleContext } from '@xo/placing';
import { columnFacts, type PlanWorkspace } from '@xo/understanding';
import type { Placing } from './store.js';

export function wordsFor(p: Placing, ws: PlanWorkspace, today: string): Omit<RuleContext, 'kind' | 'parts' | 'word' | 'span' | 'later'> {
  const d = ws.datasets.find((x) => x.id === p.spec.who.about);
  const places = ws.datasets.find((x) => x.id === p.spec.places?.about);
  const known = Object.entries(p.names).map(([id, label]) => ({ id, label }));
  const placeIds = new Set(Object.keys(p.placed));
  return {
    today,
    units:
      p.spec.kind === 'share'
        ? known.filter((x) => !placeIds.has(x.id))
        : known.filter((x) => !placeIds.has(x.id) || p.spec.places === undefined),
    facts: d === undefined ? [] : columnFacts(d),
    ...(p.spec.places !== undefined
      ? {
          places:
            p.spec.places.names?.map((n) => ({ id: nameId(n), label: n })) ??
            (places === undefined
              ? []
              : seeList(places, today).names.filter((n) => known.some((k) => k.label.toLowerCase() === n.label.toLowerCase()))),
        }
      : {}),
  };
}
