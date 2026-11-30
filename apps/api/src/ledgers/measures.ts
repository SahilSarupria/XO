/**
 * Phase 1.5 (ADR 0072) — what a ledger costs and saves, measured from what it recorded. Generic: every number is counted from the
 * ledger's events, its cases, the field readings and the sources' own records; nothing is estimated except the minutes a person would
 * have spent, which come from the effort assumptions the pack or the person states (and are shown as assumptions).
 *
 * Each item knows its **channel**: how the document behind it arrived (a mailbox, a folder on a computer, a drive, an upload, an
 * attachment of an email from one of those). The improvement suggestions (Phase 2.3) read the channels: a document type that arrives
 * by hand into a folder on a schedule, while others of its kind arrive by mail, is evidence on its own.
 */
import type { CaseEvent, LedgerEvent } from '@xo/ledger';
import type { SourceRecord } from '../sources/source.js';

export type Channel = 'mailbox' | 'computer_folder' | 'server_folder' | 'cloud_drive' | 'upload' | 'web' | 'sample' | 'unknown';

/** Minutes a person spends on each step by hand: assumptions, stated, never measured. */
export interface EffortAssumptions {
  readonly minutesPerDocument: number;
  readonly minutesPerMatch: number;
  readonly minutesPerChaser: number;
  readonly minutesPerReply: number;
  /** Phase 2.3: fetching and filing one document by hand (logging in, downloading, saving it in the right place). */
  readonly minutesPerManualDocument?: number;
}
export const DEFAULT_EFFORT: EffortAssumptions = { minutesPerDocument: 4, minutesPerMatch: 3, minutesPerChaser: 6, minutesPerReply: 3 };

export interface SourceFacts {
  readonly record: SourceRecord;
  readonly channel: Channel;
  readonly connectionId?: string;
  /** When the document reached its channel: a message's receipt, a file's last change, an upload's time. */
  readonly arrivedAt: string;
}

export interface LedgerMeasures {
  readonly from: string;
  readonly to: string;
  readonly documents: { readonly total: number; readonly byChannel: Readonly<Partial<Record<Channel, number>>> };
  readonly items: { readonly expected: number; readonly received: number };
  readonly matching: {
    readonly byRule: number;
    readonly byPerson: number;
    readonly undone: number;
    /** Of the matches made, the share the rules made by themselves. */
    readonly automaticShare: number | null;
  };
  readonly followUp: {
    readonly chasersSent: number;
    readonly repliesLinked: number;
    readonly repliesLinkedByPerson: number;
    readonly resolvedByPerson: number;
  };
  readonly modelCalls: number;
  /** From a document's arrival to its item being in the ledger, in minutes (median and 95th percentile). */
  readonly arrivalToLedgerMinutes: { readonly median: number; readonly p95: number; readonly count: number } | null;
  readonly personDecisions: number;
  readonly effort: {
    readonly assumptions: EffortAssumptions;
    /** Minutes the recorded work would have taken by hand. */
    readonly manualMinutes: number;
    /** Minutes people actually spent deciding (each decision at the per-match assumption). */
    readonly personMinutes: number;
  };
  /** Per channel and connection: when documents arrived, for spotting a cadence. */
  readonly arrivals: readonly { readonly channel: Channel; readonly connectionId?: string; readonly dates: readonly string[] }[];
}

const quantile = (xs: readonly number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
};

export function measureLedger(
  events: readonly LedgerEvent[],
  cases: readonly CaseEvent[],
  sources: ReadonlyMap<string, SourceFacts>,
  modelCallsBySource: ReadonlyMap<string, number>,
  from: string,
  to: string,
  effort: EffortAssumptions = DEFAULT_EFFORT,
): LedgerMeasures {
  const inRange = <T extends { at: string }>(xs: readonly T[]) => xs.filter((e) => e.at.slice(0, 10) >= from && e.at.slice(0, 10) <= to);
  const ev = inRange(events);
  const cs = inRange(cases);
  const recorded = ev.filter(
    (e): e is Extract<LedgerEvent, { type: 'expected.recorded' | 'received.recorded' }> =>
      e.type === 'expected.recorded' || e.type === 'received.recorded',
  );
  const sourceIds = [...new Set(recorded.flatMap((e) => e.item.evidence.map((x) => x.sourceId)))];
  const byChannel: Partial<Record<Channel, number>> = {};
  for (const id of sourceIds) {
    const c = sources.get(id)?.channel ?? 'unknown';
    byChannel[c] = (byChannel[c] ?? 0) + 1;
  }
  // latency: the first time each source's item entered the ledger, against the source's arrival
  const firstRecorded = new Map<string, string>();
  for (const e of recorded) for (const x of e.item.evidence) if (!firstRecorded.has(x.sourceId)) firstRecorded.set(x.sourceId, e.at);
  const latencies = [...firstRecorded]
    .map(([id, at]) => {
      const f = sources.get(id);
      // a document that arrived before the period (a backlog taken in when a workflow was installed) is not a latency of the period
      return f === undefined || f.arrivedAt.slice(0, 10) < from ? undefined : (Date.parse(at) - Date.parse(f.arrivedAt)) / 60_000;
    })
    .filter((x): x is number => x !== undefined && Number.isFinite(x) && x >= 0);
  const made = ev.filter((e): e is Extract<LedgerEvent, { type: 'match.made' }> => e.type === 'match.made');
  const byRule = made.filter((m) => m.by.kind === 'rule').length;
  const byPerson = made.length - byRule;
  const undone = ev.filter((e) => e.type === 'match.undone').length;
  const marks = ev.filter((e) => e.type === 'expected.marked' || e.type === 'received.marked').length;
  const chasersSent = cs.filter((e) => e.type === 'chaser.sent').length;
  const replies = cs.filter((e): e is Extract<CaseEvent, { type: 'reply.linked' }> => e.type === 'reply.linked');
  const repliesByPerson = replies.filter((r) => r.linkedBy === 'person').length;
  const resolvedByPerson = cs.filter((e) => e.type === 'case.resolved').length;
  const personDecisions = byPerson + undone + marks + repliesByPerson + resolvedByPerson;
  const arrivals = new Map<string, { channel: Channel; connectionId?: string; dates: string[] }>();
  for (const id of sourceIds) {
    const f = sources.get(id);
    if (f === undefined) continue;
    const k = `${f.channel}|${f.connectionId ?? ''}`;
    const a = arrivals.get(k) ?? {
      channel: f.channel,
      ...(f.connectionId !== undefined ? { connectionId: f.connectionId } : {}),
      dates: [],
    };
    a.dates.push(f.arrivedAt.slice(0, 10));
    arrivals.set(k, a);
  }
  return {
    from,
    to,
    documents: { total: sourceIds.length, byChannel },
    items: {
      expected: recorded.filter((e) => e.type === 'expected.recorded').length,
      received: recorded.filter((e) => e.type === 'received.recorded').length,
    },
    matching: { byRule, byPerson, undone, automaticShare: made.length === 0 ? null : Math.round((byRule / made.length) * 1000) / 1000 },
    followUp: { chasersSent, repliesLinked: replies.length, repliesLinkedByPerson: repliesByPerson, resolvedByPerson },
    modelCalls: sourceIds.reduce((s, id) => s + (modelCallsBySource.get(id) ?? 0), 0),
    arrivalToLedgerMinutes:
      latencies.length === 0
        ? null
        : { median: Math.round(quantile(latencies, 0.5)), p95: Math.round(quantile(latencies, 0.95)), count: latencies.length },
    personDecisions,
    effort: {
      assumptions: effort,
      manualMinutes:
        sourceIds.length * effort.minutesPerDocument +
        made.length * effort.minutesPerMatch +
        chasersSent * effort.minutesPerChaser +
        replies.length * effort.minutesPerReply,
      personMinutes: personDecisions * effort.minutesPerMatch,
    },
    arrivals: [...arrivals.values()].map((a) => ({ ...a, dates: a.dates.sort() })),
  };
}

/** How a source arrived, following an email attachment back to its email. */
export function channelOf(
  record: SourceRecord,
  parent: (sourceId: string) => SourceRecord | undefined,
  connectionKind: (connectionId: string) => string | undefined,
  itemModifiedAt: (connectionId: string, itemKey: string) => string | undefined,
): SourceFacts {
  let r = record;
  for (let depth = 0; depth < 3 && r.origin?.kind === 'email-attachment'; depth++) {
    const p = parent(r.origin.emailSourceId);
    if (p === undefined) break;
    r = p;
  }
  const o = r.origin;
  if (o === undefined || o.kind === 'upload') return { record, channel: 'upload', arrivedAt: r.createdAt };
  if (o.kind === 'url') return { record, channel: 'web', arrivedAt: r.createdAt };
  if (o.kind === 'sample') return { record, channel: 'sample', arrivedAt: r.createdAt };
  if (o.kind === 'connection') {
    const kind = connectionKind(o.connectionId);
    const channel: Channel =
      kind === 'mailbox'
        ? 'mailbox'
        : kind === 'agent_folder'
          ? 'computer_folder'
          : kind === 'local_folder'
            ? 'server_folder'
            : kind === 'microsoft_drive' || kind === 'google_drive'
              ? 'cloud_drive'
              : 'unknown';
    return { record, channel, connectionId: o.connectionId, arrivedAt: itemModifiedAt(o.connectionId, o.itemKey) ?? r.createdAt };
  }
  return { record, channel: 'unknown', arrivedAt: r.createdAt };
}
