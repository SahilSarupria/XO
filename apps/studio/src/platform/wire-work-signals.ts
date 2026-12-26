/**
 * K2 — what XO noticed in the team's mail and calendars (`/workspaces/{ws}/work-signals`): recurring work, the parties the work is
 * done with, deadlines and the team's own commitments, each with the words it came from. Proposals only: a person accepts or
 * dismisses each, and accepting starts nothing.
 */
import { WireParseError, arr, num, obj, optStr, str, strArr } from './wire';

export type WorkSignalKind = 'recurring' | 'party' | 'deadline' | 'commitment';
export const WORK_SIGNAL_KINDS: readonly WorkSignalKind[] = ['recurring', 'deadline', 'commitment', 'party'];
export type WorkSignalStatus = 'proposed' | 'accepted' | 'dismissed';

export interface WorkSignalEvidence {
  readonly sourceId: string;
  readonly filename: string;
  readonly quote: string;
  readonly at?: string;
}

export interface WorkSignal {
  readonly signalId: string;
  readonly kind: WorkSignalKind;
  readonly statement: string;
  /** Only the plain fields Studio shows: when it is due, how often it repeats, who. */
  readonly due?: string;
  readonly every?: string;
  readonly party?: string;
  readonly evidence: readonly WorkSignalEvidence[];
  readonly status: WorkSignalStatus;
  readonly firstSeen: string;
  readonly decidedBy?: string;
  readonly decidedAt?: string;
  readonly note?: string;
}

export interface WorkSignals {
  readonly scannedAt?: string;
  readonly window?: { readonly from: string; readonly to: string };
  readonly read?: { readonly messages: number; readonly events: number; readonly skipped: number };
  readonly ownDomains: readonly string[];
  readonly signals: readonly WorkSignal[];
}

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], path: string): T => {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) throw new WireParseError(path, allowed.join(' | '));
  return v as T;
};

export function parseWorkSignal(v: unknown, path = 'signal'): WorkSignal {
  const o = obj(v, path);
  const d = o['details'] === undefined ? {} : obj(o['details'], `${path}.details`);
  const text = (k: string): string | undefined => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
  const due = text('due');
  const every = text('every');
  const party = text('party');
  const opt = (k: string) => optStr(o[k], `${path}.${k}`);
  const decidedBy = opt('decidedBy');
  const decidedAt = opt('decidedAt');
  const note = opt('note');
  return {
    signalId: str(o['signalId'], `${path}.signalId`),
    kind: oneOf(o['kind'], WORK_SIGNAL_KINDS, `${path}.kind`),
    statement: str(o['statement'], `${path}.statement`),
    ...(due !== undefined ? { due } : {}),
    ...(every !== undefined ? { every } : {}),
    ...(party !== undefined ? { party } : {}),
    evidence: arr(o['evidence'], `${path}.evidence`).map((x, i) => {
      const e = obj(x, `${path}.evidence[${i}]`);
      const at = optStr(e['at'], `${path}.evidence[${i}].at`);
      return {
        sourceId: str(e['sourceId'], `${path}.evidence[${i}].sourceId`),
        filename: str(e['filename'], `${path}.evidence[${i}].filename`),
        quote: str(e['quote'], `${path}.evidence[${i}].quote`),
        ...(at !== undefined ? { at } : {}),
      };
    }),
    status: oneOf(o['status'], ['proposed', 'accepted', 'dismissed'] as const, `${path}.status`),
    firstSeen: str(o['firstSeen'], `${path}.firstSeen`),
    ...(decidedBy !== undefined ? { decidedBy } : {}),
    ...(decidedAt !== undefined ? { decidedAt } : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

export function parseWorkSignals(v: unknown): WorkSignals {
  const o = obj(v, 'body');
  const scannedAt = optStr(o['scannedAt'], 'scannedAt');
  const w = o['window'] === undefined ? undefined : obj(o['window'], 'window');
  const r = o['read'] === undefined ? undefined : obj(o['read'], 'read');
  return {
    ...(scannedAt !== undefined ? { scannedAt } : {}),
    ...(w !== undefined ? { window: { from: str(w['from'], 'window.from'), to: str(w['to'], 'window.to') } } : {}),
    ...(r !== undefined
      ? {
          read: {
            messages: num(r['messages'], 'read.messages'),
            events: num(r['events'], 'read.events'),
            skipped: num(r['skipped'], 'read.skipped'),
          },
        }
      : {}),
    ownDomains: o['ownDomains'] === undefined ? [] : strArr(o['ownDomains'], 'ownDomains'),
    signals: arr(o['signals'], 'signals').map((x, i) => parseWorkSignal(x, `signals[${i}]`)),
  };
}

export function parseWorkSignalAnswer(v: unknown): WorkSignal {
  return parseWorkSignal(obj(v, 'body')['signal']);
}
