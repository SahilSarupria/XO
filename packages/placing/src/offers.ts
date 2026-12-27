/** ADR 0149 — rules nobody said, that would make sense of this list: shown as tiles that are off. A tap puts one in; none is ever put in alone. */
import { columnFacts, type Dataset } from '@xo/understanding';
import type { Place, Rule, Unit } from './model.js';
import { ruleWords, type PlanSpec } from './spec.js';

export interface Offer {
  readonly rule: Rule;
  readonly short: string;
}
const NOT_A_SORT = /\b(?:name|e-?mail|phone|mobile|address|notes?|comments?|id|no|number|code|avail\w*|off|holiday|leave|date|day)\b/i;
export function offersFor(s: PlanSpec, units: readonly Unit[], places: readonly Place[], list?: Dataset): readonly Offer[] {
  const facts = list === undefined ? [] : columnFacts(list).filter((f) => !s.free.some((c) => c.column === f.header));
  const out: Rule[] = [];
  const has = (k: Rule['kind'], column?: string) =>
    s.rules.some(
      (r) =>
        r.kind === k &&
        (column === undefined || ('column' in r && r.column === column) || ('by' in r && 'column' in r.by && r.by.column === column)),
    );
  let n = 0;
  const add = (r: Rule extends infer R ? (R extends Rule ? Omit<R, 'id'> : never) : never) => out.push({ ...r, id: `o${++n}` } as Rule);
  const sort = facts.filter(
    (f) => f.date < 0.5 && f.number < 0.6 && f.email < 0.5 && !NOT_A_SORT.test(f.header) && (f.values?.length ?? 0) >= 2,
  );
  const valued = (h: string) => new Set(units.map((u) => (u.values[h] ?? '').trim().toLowerCase()).filter((v) => v !== ''));
  // jobs that go round by the week are no shifts
  if (s.kind === 'shifts' && s.every !== 'week') {
    const parts = (s.parts ?? []).flatMap((p) => (p.name !== undefined ? [p.name] : []));
    if (parts.length >= 2 && !has('next') && !has('rest')) add({ kind: 'next', first: parts.at(-1)!, then: parts[0]! });
    const total = places.reduce((k, x) => k + x.min, 0);
    const weeks = Math.max(1, new Set(places.map((x) => x.day)).size / 7);
    if (!has('most') && units.length > 0 && !units.some((u) => u.most !== undefined))
      add({ kind: 'most', n: Math.min(7, Math.ceil(total / units.length / Math.ceil(weeks)) + 1), per: 'week' });
    if (!has('row') && new Set(places.map((x) => x.day)).size >= 6) add({ kind: 'row', n: 5 });
    for (const f of facts) {
      const yes = (f.values ?? []).filter((v) => /^(?:yes|y|true|x|✓|✔)$/i.test(v.trim()));
      if (yes.length > 0 && !s.rules.some((r) => r.kind === 'has' && 'column' in r.who && r.who.column === f.header))
        add({ kind: 'has', n: 1, who: { column: f.header, values: yes } });
    }
  }
  if (s.kind === 'groups' || s.kind === 'share') {
    const big = Math.max(1, ...places.map((x) => x.max));
    for (const f of sort) {
      const k = valued(f.header).size;
      if (k < 2) continue;
      const each = units.length / k;
      // nearly everybody has another one: it sorts nobody
      if (each < 1.5) continue;
      if (s.kind === 'share') {
        if (k <= 12 && !has('same', f.header)) add({ kind: 'same', column: f.header });
        continue;
      }
      if (each >= 1.5 && each <= big / 1.5 && k > 6 && !has('together', f.header) && !has('apart', f.header))
        add({ kind: 'together', by: { column: f.header } });
      else if (k <= 12 && !has('mix', f.header) && !has('apart', f.header) && !has('together', f.header))
        add({ kind: 'mix', column: f.header });
    }
    if (s.kind === 'share')
      for (const f of facts)
        if (f.number >= 0.6 && f.date < 0.5 && !/\b(?:id|no|number|code|phone|year)\b/i.test(f.header) && !has('weigh'))
          add({ kind: 'weigh', column: f.header });
  }
  return out.slice(0, 4).map((rule) => ({ rule, short: ruleWords(rule, units, s).short }));
}
