/**
 * L7 — whether an XO works the same on each of the workspace's models, as Studio reads it: what it gives each model (or why it
 * cannot be used with one), its tests compared across models, and its decisions, which no model makes.
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export interface ModelPortabilityView {
  readonly provider: string;
  readonly model: string;
  readonly family: string;
  readonly servedAs: string | null;
  readonly level: string;
  readonly given: readonly string[];
  readonly skipped: readonly { readonly kind: string; readonly reason: string }[];
  readonly degradedBecause?: string;
  readonly refused?: string;
  readonly selected?: 'primary' | 'fallback';
  readonly reachable: boolean;
  readonly tests?: {
    readonly runId: string;
    readonly finishedAt: string;
    readonly scored: number;
    readonly withXo: number | null;
    readonly alone: number | null;
  };
}

export interface PortabilityView {
  readonly package: { readonly name: string; readonly version: string };
  readonly models: readonly ModelPortabilityView[];
  readonly tests: {
    readonly limit: number;
    readonly compared: number;
    readonly pairs: readonly {
      readonly a: string;
      readonly b: string;
      readonly common: number;
      readonly aRight: number;
      readonly bRight: number;
      readonly gap: number | null;
      readonly within: boolean | null;
      readonly differing: readonly string[];
    }[];
    readonly largestGap: number | null;
    readonly within: boolean | null;
    readonly note?: string;
  };
  readonly decisions: {
    readonly count: number;
    readonly cases: number;
    readonly agreed: number;
    readonly differing: readonly { readonly decision: string; readonly expected: string; readonly got: string }[];
  };
}

const numOrNull = (v: unknown, at: string): number | null => (v === null ? null : num(v, at));
const boolOrNull = (v: unknown, at: string): boolean | null => (v === null ? null : bool(v, at));

export function parsePortability(v: unknown): PortabilityView {
  const b = obj(v, 'body');
  const p = obj(b['package'], 'package');
  const t = obj(b['tests'], 'tests');
  const d = obj(b['decisions'], 'decisions');
  const note = optStr(t['note'], 'tests.note');
  return {
    package: { name: str(p['name'], 'package.name'), version: str(p['version'], 'package.version') },
    models: arr(b['models'], 'models').map((x, i) => {
      const at = `models[${i}]`;
      const m = obj(x, at);
      const degraded = optStr(m['degradedBecause'], `${at}.degradedBecause`);
      const refused = optStr(m['refused'], `${at}.refused`);
      const selected = optStr(m['selected'], `${at}.selected`);
      const tests = m['tests'] === undefined ? undefined : obj(m['tests'], `${at}.tests`);
      return {
        provider: str(m['provider'], `${at}.provider`),
        model: str(m['model'], `${at}.model`),
        family: str(m['family'], `${at}.family`),
        servedAs: m['servedAs'] === null ? null : str(m['servedAs'], `${at}.servedAs`),
        level: str(m['level'], `${at}.level`),
        given: strArr(m['given'], `${at}.given`),
        skipped: arr(m['skipped'], `${at}.skipped`).map((y, k) => {
          const s = obj(y, `${at}.skipped[${k}]`);
          return { kind: str(s['kind'], `${at}.skipped[${k}].kind`), reason: str(s['reason'], `${at}.skipped[${k}].reason`) };
        }),
        ...(degraded !== undefined ? { degradedBecause: degraded } : {}),
        ...(refused !== undefined ? { refused } : {}),
        ...(selected === 'primary' || selected === 'fallback' ? { selected } : {}),
        reachable: bool(m['reachable'], `${at}.reachable`),
        ...(tests !== undefined
          ? {
              tests: {
                runId: str(tests['runId'], `${at}.tests.runId`),
                finishedAt: str(tests['finishedAt'], `${at}.tests.finishedAt`),
                scored: num(tests['scored'], `${at}.tests.scored`),
                withXo: numOrNull(tests['withXo'], `${at}.tests.withXo`),
                alone: numOrNull(tests['alone'], `${at}.tests.alone`),
              },
            }
          : {}),
      };
    }),
    tests: {
      limit: num(t['limit'], 'tests.limit'),
      compared: num(t['compared'], 'tests.compared'),
      pairs: arr(t['pairs'], 'tests.pairs').map((x, i) => {
        const at = `tests.pairs[${i}]`;
        const q = obj(x, at);
        return {
          a: str(q['a'], `${at}.a`),
          b: str(q['b'], `${at}.b`),
          common: num(q['common'], `${at}.common`),
          aRight: num(q['aRight'], `${at}.aRight`),
          bRight: num(q['bRight'], `${at}.bRight`),
          gap: numOrNull(q['gap'], `${at}.gap`),
          within: boolOrNull(q['within'], `${at}.within`),
          differing: strArr(q['differing'], `${at}.differing`),
        };
      }),
      largestGap: numOrNull(t['largestGap'], 'tests.largestGap'),
      within: boolOrNull(t['within'], 'tests.within'),
      ...(note !== undefined ? { note } : {}),
    },
    decisions: {
      count: num(d['count'], 'decisions.count'),
      cases: num(d['cases'], 'decisions.cases'),
      agreed: num(d['agreed'], 'decisions.agreed'),
      differing: arr(d['differing'], 'decisions.differing').map((x, i) => {
        const q = obj(x, `decisions.differing[${i}]`);
        return {
          decision: str(q['decision'], `decisions.differing[${i}].decision`),
          expected: str(q['expected'], `decisions.differing[${i}].expected`),
          got: str(q['got'], `decisions.differing[${i}].got`),
        };
      }),
    },
  };
}
