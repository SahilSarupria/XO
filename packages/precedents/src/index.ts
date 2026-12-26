/**
 * What was decided before, and why (ADR 0115). A rule asks for a person when a row meets it. The person says go ahead or no, with the
 * reason in their own words. The next time the rule asks, the earlier decisions come first, the nearest first. When a rule is set aside
 * nearly every time, the decisions themselves show a better one.
 *
 * Nothing here decides anything or guesses a reason: it orders what people decided, and counts it.
 */
export type Fact = number | string | boolean;
export interface Decision {
  readonly decisionId: string;
  readonly said: 'go_ahead' | 'no';
  readonly why: string;
  readonly by: string;
  readonly at: string;
  /** The facts the rule reads, as they were for this row. */
  readonly facts: Readonly<Record<string, Fact>>;
  /** The company the row is about, and the fact that names it. */
  readonly company?: { readonly fact: string; readonly name: string };
}
export interface Asked {
  readonly facts: Readonly<Record<string, Fact>>;
  readonly company?: { readonly name: string };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** 0: the same in every fact both have; 1: nothing in common. */
function apart(a: Asked, d: Decision): number {
  const names = [...new Set([...Object.keys(a.facts), ...Object.keys(d.facts)])];
  if (names.length === 0) return 1;
  const one = (n: string): number => {
    const [x, y] = [a.facts[n], d.facts[n]];
    if (x === undefined || y === undefined) return 1;
    if (typeof x === 'number' && typeof y === 'number')
      return x === y ? 0 : Math.min(1, Math.abs(x - y) / Math.max(Math.abs(x), Math.abs(y)));
    return typeof x === 'string' && typeof y === 'string' ? (same(x, y) ? 0 : 1) : x === y ? 0 : 1;
  };
  return names.reduce((n, x) => n + one(x), 0) / names.length;
}
export interface Near {
  readonly decision: Decision;
  readonly sameCompany: boolean;
}
/** The decisions closest to this case: the same company first, then the nearest facts, then the latest. */
export function closest(a: Asked, all: readonly Decision[], n = 3): Near[] {
  return all
    .map((decision) => ({
      decision,
      sameCompany: a.company !== undefined && decision.company !== undefined && same(a.company.name, decision.company.name),
      far: apart(a, decision),
    }))
    .sort((x, y) => Number(y.sameCompany) - Number(x.sameCompany) || x.far - y.far || y.decision.at.localeCompare(x.decision.at))
    .slice(0, n)
    .map(({ decision, sameCompany }) => ({ decision, sameCompany }));
}

export interface TrackRecord {
  readonly times: number;
  readonly wentAhead: number;
  readonly refused: number;
}
export const trackRecord = (all: readonly Decision[]): TrackRecord => {
  const wentAhead = all.filter((d) => d.said === 'go_ahead').length;
  return { times: all.length, wentAhead, refused: all.length - wentAhead };
};

// ---- a better rule --------------------------------------------------------------------------------------------------------------

/** Below this many decisions, or this share set aside, a rule is left as it is. */
export const ENOUGH = { times: 5, share: 0.8 } as const;
export interface Better {
  readonly when: string;
  readonly change:
    | { readonly kind: 'number'; readonly fact: string; readonly from: number; readonly to: number }
    | { readonly kind: 'company'; readonly name: string };
  /** Of the decisions so far: how many would not have been asked, and how many would still be. */
  readonly notAsked: number;
  readonly stillAsked: number;
}

/** The parts joined by "and"; undefined when the condition has an "or", a choice or a bracket, which are left alone. */
function parts(when: string): string[] | undefined {
  // words in quotes may hold anything: they are blanked before looking for operators
  const bare = when.replace(/'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g, (m) => '_'.repeat(m.length));
  if (/\|\||\?|[()]/.test(bare)) return undefined;
  const out: string[] = [];
  let from = 0;
  for (let i = bare.indexOf('&&'); i !== -1; i = bare.indexOf('&&', i + 2)) {
    out.push(when.slice(from, i));
    from = i + 2;
  }
  return [...out, when.slice(from)].map((x) => x.trim());
}
const NUM = String.raw`-?\d[\d_]*(?:\.\d+)?`;
function numeric(part: string): { readonly fact: string; readonly above: boolean; readonly than: number } | undefined {
  const a = new RegExp(String.raw`^([A-Za-z_]\w*)\s*(>=|<=|>|<)\s*(${NUM})$`).exec(part);
  const b = a === null ? new RegExp(String.raw`^(${NUM})\s*(>=|<=|>|<)\s*([A-Za-z_]\w*)$`).exec(part) : null;
  if (a !== null) return { fact: a[1]!, above: a[2]!.startsWith('>'), than: Number(a[3]!.replace(/_/g, '')) };
  if (b !== null) return { fact: b[3]!, above: b[2]!.startsWith('<'), than: Number(b[1]!.replace(/_/g, '')) };
  return undefined;
}
/** The nearest round number that is not on the wrong side: 12,300 up is 13,000; what a person would have written. */
function round(n: number, up: boolean): number {
  if (n === 0) return 0;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(n))) - 1);
  return (up ? Math.ceil(n / step) : Math.floor(n / step)) * step;
}

/**
 * When a rule was set aside nearly every time, the smallest change that would not have asked in those cases and would still have asked
 * in every case a person refused. Nothing, when no such change is simple enough to say in a sentence.
 */
export function better(when: string, all: readonly Decision[]): Better | undefined {
  const { times, wentAhead } = trackRecord(all);
  if (times < ENOUGH.times || wentAhead / times < ENOUGH.share) return undefined;
  const ps = parts(when);
  if (ps === undefined) return undefined;
  const [yes, no] = [all.filter((d) => d.said === 'go_ahead'), all.filter((d) => d.said === 'no')];
  const found: Better[] = [];
  ps.forEach((p, i) => {
    const c = numeric(p);
    if (c === undefined) return;
    const of = (ds: readonly Decision[]) => ds.map((d) => d.facts[c.fact]).filter((x): x is number => typeof x === 'number');
    const [ok, refused] = [of(yes), of(no)];
    if (ok.length !== yes.length || refused.length !== no.length) return;
    // asks above: up to the highest that went ahead, and still below the lowest refused; the other way round when it asks below
    const edge = c.above ? Math.max(...ok) : Math.min(...ok);
    const holds = (n: number) => refused.every((r) => (c.above ? r > n : r < n)) && (c.above ? n >= edge : n <= edge);
    const to = [round(edge, c.above), edge].find(holds);
    if (to === undefined || to === c.than) return;
    found.push({
      when: ps.map((x, k) => (k === i ? `${c.fact} ${c.above ? '>' : '<'} ${to}` : x)).join(' && '),
      change: { kind: 'number', fact: c.fact, from: c.than, to },
      notAsked: yes.length,
      stillAsked: no.length,
    });
  });
  const who = yes[0]?.company;
  if (
    who !== undefined &&
    !/["\\]/.test(who.name) &&
    yes.every((d) => d.company !== undefined && d.company.name === who.name && d.company.fact === who.fact) &&
    !no.some((d) => d.company !== undefined && same(d.company.name, who.name)) &&
    // one company settling every case says more than a number does, unless somebody was refused by the number alone
    (no.length > 0 || found.length === 0)
  )
    found.push({
      when: [...ps, `${who.fact} != "${who.name}"`].join(' && '),
      change: { kind: 'company', name: who.name },
      notAsked: yes.length,
      stillAsked: no.length,
    });
  return found[0];
}
