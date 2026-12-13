/**
 * PX-2 / PX-3 / UW-15 — what stands between a compiled document and a start, as Studio reads it: pages XO could not read (a
 * reviewer may rely on a source anyway, with a reason), review items open (a reviewer rules on each), and whether the data a
 * compilation read has changed shape since. Studio shows these and records a person's decision; the platform decides readiness.
 */
import { arr, bool, num, obj, str, strArr } from './wire';

export interface CompletenessView {
  readonly valid: boolean;
  readonly complete: boolean;
  readonly dimensions: readonly {
    readonly id: 'structure' | 'source-coverage' | 'review-items' | 'conflicts' | 'unparsed-sentences';
    readonly complete: boolean;
    readonly open: readonly { readonly ref: string; readonly detail: string }[];
    readonly closed: number;
  }[];
  readonly staleRulings: readonly { readonly rulingId: string; readonly reason: string }[];
}
const DIMENSIONS = new Set(['structure', 'source-coverage', 'review-items', 'conflicts', 'unparsed-sentences']);
export function parseCompleteness(v: unknown): CompletenessView {
  const o = obj(v, 'body');
  return {
    valid: bool(o['valid'], 'valid'),
    complete: bool(o['complete'], 'complete'),
    dimensions: arr(o['dimensions'], 'dimensions')
      .map((x, i) => obj(x, `dimensions[${i}]`))
      .filter((d) => DIMENSIONS.has(String(d['id'])))
      .map((d, i) => ({
        id: str(d['id'], `dimensions[${i}].id`) as CompletenessView['dimensions'][number]['id'],
        complete: str(d['status'], `dimensions[${i}].status`) === 'complete',
        open: arr(d['open'] ?? [], `dimensions[${i}].open`).map((y, j) => {
          const e = obj(y, `open[${j}]`);
          return { ref: str(e['ref'], 'ref'), detail: str(e['detail'], 'detail') };
        }),
        closed: num(d['closed'] ?? 0, `dimensions[${i}].closed`),
      })),
    staleRulings: arr(o['staleRulings'] ?? [], 'staleRulings').map((x, i) => {
      const s = obj(x, `staleRulings[${i}]`);
      return { rulingId: str(s['rulingId'], 'rulingId'), reason: str(s['reason'], 'reason') };
    }),
  };
}

export interface SourceQualityView {
  readonly status: string;
  readonly sources: readonly {
    readonly name: string;
    readonly digestSha256: string;
    readonly unwaived: readonly { readonly key: string; readonly detail: string }[];
    readonly waivers: readonly string[];
  }[];
}
export function parseSourceQuality(v: unknown): SourceQualityView {
  const o = obj(v, 'body');
  const a = o['assessment'] === undefined ? { sources: [] } : obj(o['assessment'], 'assessment');
  return {
    status: str(o['status'], 'status'),
    sources: arr(a['sources'] ?? [], 'assessment.sources').map((x, i) => {
      const s = obj(x, `sources[${i}]`);
      return {
        name: str(s['name'], 'name'),
        digestSha256: str(s['digestSha256'], 'digestSha256'),
        unwaived: arr(s['unwaived'] ?? [], 'unwaived').map((y, j) => {
          const f = obj(y, `unwaived[${j}]`);
          return { key: str(f['key'], 'key'), detail: str(f['detail'], 'detail') };
        }),
        waivers: strArr(s['waivers'] ?? [], 'waivers'),
      };
    }),
  };
}

export interface DataDriftView {
  readonly status: 'none' | 'warning' | 'blocking';
  readonly sources: readonly {
    readonly sourceName: string;
    readonly status: string;
    readonly differences: readonly {
      readonly severity: string;
      readonly header: string;
      readonly message: string;
      readonly renamedTo?: string;
    }[];
  }[];
}
export function parseDataDrift(v: unknown): DataDriftView {
  const d = obj(obj(v, 'body')['drift'], 'drift');
  const status = str(d['status'], 'drift.status');
  return {
    status: status === 'blocking' ? 'blocking' : status === 'warning' ? 'warning' : 'none',
    sources: arr(d['sources'] ?? [], 'drift.sources').map((x, i) => {
      const s = obj(x, `sources[${i}]`);
      return {
        sourceName: str(s['sourceName'], 'sourceName'),
        status: str(s['status'], 'status'),
        differences: arr(s['tables'] ?? [], 'tables').flatMap((t, j) =>
          arr(obj(obj(t, `tables[${j}]`)['report'], 'report')['differences'] ?? [], 'differences').map((y, k) => {
            const e = obj(y, `differences[${k}]`);
            return {
              severity: str(e['severity'], 'severity'),
              header: str(e['header'], 'header'),
              message: str(e['message'], 'message'),
              ...(typeof e['renamedTo'] === 'string' ? { renamedTo: e['renamedTo'] } : {}),
            };
          }),
        ),
      };
    }),
  };
}

export type RulingDecision =
  | { readonly kind: 'not-operational'; readonly note?: string }
  | { readonly kind: 'confirm-rule'; readonly condition: string; readonly outcome: string }
  | { readonly kind: 'resolve-conflict'; readonly prevails: 'a' | 'b'; readonly rationale: string }
  | { readonly kind: 'acknowledge'; readonly note: string };
