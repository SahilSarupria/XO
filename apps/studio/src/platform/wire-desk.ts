/**
 * How a desk (a reconciliation ledger) is going (ADR 0070, 0074; the pilot scorecard): what it handled and how much by itself, the
 * pilot's success criteria worked out from what was recorded, the dashboard's versions, and the ledger's own log in words.
 */
import { arr, num, obj, optStr, str } from './wire';
import { formatNumber } from '../domain/locale';

const rate = (v: unknown, path: string): number | null => (v === null || v === undefined ? null : num(v, path));

export interface LedgerMeasuresView {
  readonly from: string;
  readonly to: string;
  readonly documents: number;
  readonly byChannel: Readonly<Record<string, number>>;
  readonly expected: number;
  readonly received: number;
  readonly matchedByRule: number;
  readonly matchedByPerson: number;
  readonly undone: number;
  readonly automaticShare: number | null;
  readonly chasersSent: number;
  readonly repliesLinked: number;
  readonly personDecisions: number;
  readonly modelCalls: number;
  readonly arrivalToLedger: { readonly median: number; readonly p95: number; readonly count: number } | null;
  readonly manualMinutes: number;
  readonly personMinutes: number;
}
export function parseLedgerMeasures(v: unknown): LedgerMeasuresView {
  const m = obj(obj(v, 'body')['measures'], 'measures');
  const docs = obj(m['documents'], 'measures.documents');
  const items = obj(m['items'], 'measures.items');
  const matching = obj(m['matching'], 'measures.matching');
  const f = obj(m['followUp'], 'measures.followUp');
  const effort = obj(m['effort'], 'measures.effort');
  const a = m['arrivalToLedgerMinutes'];
  const ab = a === null || a === undefined ? null : obj(a, 'measures.arrivalToLedgerMinutes');
  return {
    from: str(m['from'], 'measures.from'),
    to: str(m['to'], 'measures.to'),
    documents: num(docs['total'], 'measures.documents.total'),
    byChannel: Object.fromEntries(
      Object.entries(obj(docs['byChannel'] ?? {}, 'measures.documents.byChannel')).map(([k, x]) => [k, num(x, `byChannel.${k}`)]),
    ),
    expected: num(items['expected'], 'measures.items.expected'),
    received: num(items['received'], 'measures.items.received'),
    matchedByRule: num(matching['byRule'], 'measures.matching.byRule'),
    matchedByPerson: num(matching['byPerson'], 'measures.matching.byPerson'),
    undone: num(matching['undone'], 'measures.matching.undone'),
    automaticShare: rate(matching['automaticShare'], 'measures.matching.automaticShare'),
    chasersSent: num(f['chasersSent'], 'measures.followUp.chasersSent'),
    repliesLinked: num(f['repliesLinked'], 'measures.followUp.repliesLinked'),
    personDecisions: num(m['personDecisions'], 'measures.personDecisions'),
    modelCalls: num(m['modelCalls'], 'measures.modelCalls'),
    arrivalToLedger:
      ab === null
        ? null
        : { median: num(ab['median'], 'arrival.median'), p95: num(ab['p95'], 'arrival.p95'), count: num(ab['count'], 'arrival.count') },
    manualMinutes: num(effort['manualMinutes'], 'measures.effort.manualMinutes'),
    personMinutes: num(effort['personMinutes'], 'measures.effort.personMinutes'),
  };
}

export interface CriterionView {
  readonly n: number;
  readonly measure: string;
  readonly target: string;
  readonly gate: 'must' | 'should';
  readonly value?: number;
  /** null: not measured in the period. */
  readonly met: boolean | null;
  readonly basis: string;
}
export interface ScorecardView {
  readonly from: string;
  readonly to: string;
  readonly criteria: readonly CriterionView[];
  readonly mustMet: number;
  readonly mustFailed: number;
  readonly mustNotMeasured: number;
}
export function parseScorecard(v: unknown): ScorecardView {
  const o = obj(v, 'body');
  const s = obj(o['summary'], 'summary');
  return {
    from: str(o['from'], 'from'),
    to: str(o['to'], 'to'),
    criteria: arr(o['criteria'], 'criteria').map((x, i) => {
      const c = obj(x, `criteria[${i}]`);
      const met = c['met'];
      return {
        n: num(c['n'], `criteria[${i}].n`),
        measure: str(c['measure'], `criteria[${i}].measure`),
        target: str(c['target'], `criteria[${i}].target`),
        gate: str(c['gate'], `criteria[${i}].gate`) === 'must' ? 'must' : 'should',
        ...(typeof c['value'] === 'number' ? { value: c['value'] } : {}),
        met: met === null || met === undefined ? null : met === true,
        basis: str(c['basis'], `criteria[${i}].basis`),
      };
    }),
    mustMet: num(s['mustMet'], 'summary.mustMet'),
    mustFailed: num(s['mustFailed'], 'summary.mustFailed'),
    mustNotMeasured: num(s['mustNotMeasured'], 'summary.mustNotMeasured'),
  };
}

export interface DashboardVersionView {
  readonly version: number;
  readonly title: string;
  readonly at: string;
  readonly by: string;
  readonly how: string;
}
export function parseDashboardVersions(v: unknown): DashboardVersionView[] {
  return arr(obj(v, 'body')['versions'], 'versions').map((x, i) => {
    const d = obj(x, `versions[${i}]`);
    return {
      version: num(d['version'], `versions[${i}].version`),
      title: str(d['title'] ?? '', `versions[${i}].title`),
      at: str(d['at'], `versions[${i}].at`),
      by: str(d['by'], `versions[${i}].by`),
      how: str(d['how'], `versions[${i}].how`),
    };
  });
}

/** One entry of a ledger's log, told in words (the ledger's own events are business records: what came in, what matched, why). */
export interface LedgerLogEntry {
  readonly at: string;
  readonly kind: string;
  readonly words: string;
}
const money = (n: unknown): string => (typeof n === 'number' ? formatNumber(n, { maximumFractionDigits: 2 }) : '?');
export function parseLedgerLog(v: unknown): LedgerLogEntry[] {
  return arr(obj(v, 'body')['events'], 'events').map((x, i) => {
    const e = obj(x, `events[${i}]`);
    const type = str(e['type'], `events[${i}].type`);
    const at = str(e['at'], `events[${i}].at`);
    const item = (e['item'] ?? {}) as Record<string, unknown>;
    const by = e['by'];
    const who =
      typeof by === 'string'
        ? by
        : typeof by === 'object' && by !== null
          ? (by as Record<string, unknown>)['kind'] === 'rule'
            ? `the rule “${String((by as Record<string, unknown>)['rule']).replace(/_/g, ' ')}”`
            : String((by as Record<string, unknown>)['id'] ?? 'a person')
          : 'XO';
    const note = optStr(e['note'], `events[${i}].note`);
    const words =
      type === 'expected.recorded'
        ? `Expected ${money(item['amount'])} from ${String(item['party'] ?? '?')} for ${String(item['reference'] ?? '?')}${typeof item['dueDate'] === 'string' ? `, due ${item['dueDate']}` : ''}.`
        : type === 'received.recorded'
          ? `Received ${money(item['amount'])}${typeof item['party'] === 'string' ? ` from ${item['party']}` : ''} on ${String(item['date'] ?? '?')}.`
          : type === 'match.made'
            ? `Matched by ${who}: ${optStr(e['explanation'], 'explanation') ?? ''}`.trim()
            : type === 'match.undone'
              ? `A match was undone by ${who}: ${optStr(e['reason'], 'reason') ?? ''}`.trim()
              : type === 'expected.marked' || type === 'received.marked'
                ? `Marked ${String(e['mark']).replace(/_/g, ' ')} by ${who}${note !== undefined ? `: ${note}` : '.'}`
                : type.replace(/[._]/g, ' ');
    return { at, kind: type, words };
  });
}
