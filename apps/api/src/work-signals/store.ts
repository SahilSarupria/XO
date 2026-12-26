/**
 * K2 — the proposals from a workspace's mail and calendar, and what people decided about each. A scan replaces the proposals it
 * finds and keeps every decision: a proposal a person accepted or dismissed stays decided when the next scan finds it again, and an
 * accepted one is kept even when the messages behind it have left the window. One file per workspace, written atomically.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from '../auth/session/fs-util.js';
import type { WorkSignal } from './signals.js';

export type SignalStatus = 'proposed' | 'accepted' | 'dismissed';

export interface StoredSignal extends WorkSignal {
  readonly status: SignalStatus;
  readonly firstSeen: string;
  readonly decidedBy?: string;
  readonly decidedAt?: string;
  readonly note?: string;
}

export interface SignalsRecord {
  readonly scannedAt?: string;
  readonly window?: { readonly from: string; readonly to: string };
  readonly read?: { readonly messages: number; readonly events: number; readonly skipped: number };
  readonly ownDomains: readonly string[];
  readonly signals: readonly StoredSignal[];
}

const EMPTY: SignalsRecord = { ownDomains: [], signals: [] };
const queues = new Map<string, Promise<unknown>>();

export class WorkSignalStore {
  private readonly file: string;
  constructor(private readonly dir: string) {
    this.file = join(dir, 'work-signals.json');
  }

  async get(): Promise<SignalsRecord> {
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<SignalsRecord>;
      return { ...EMPTY, ...raw, signals: Array.isArray(raw.signals) ? raw.signals : [] };
    } catch {
      return EMPTY;
    }
  }

  change(f: (r: SignalsRecord) => SignalsRecord): Promise<SignalsRecord> {
    const run = (queues.get(this.file) ?? Promise.resolve()).then(async () => {
      const next = f(await this.get());
      await writeJsonAtomic(this.dir, 'work-signals.json', next);
      return next;
    });
    queues.set(
      this.file,
      run.catch(() => undefined),
    );
    return run;
  }
}

/** A scan's findings merged with what is stored: decisions kept, accepted proposals kept, proposals no longer found dropped. */
export function mergeScan(previous: readonly StoredSignal[], found: readonly WorkSignal[], now: string): StoredSignal[] {
  const before = new Map(previous.map((s) => [s.signalId, s]));
  const merged: StoredSignal[] = found.map((f) => {
    const p = before.get(f.signalId);
    return p === undefined
      ? { ...f, status: 'proposed', firstSeen: now }
      : {
          ...f,
          status: p.status,
          firstSeen: p.firstSeen,
          ...(p.decidedBy !== undefined ? { decidedBy: p.decidedBy } : {}),
          ...(p.decidedAt !== undefined ? { decidedAt: p.decidedAt } : {}),
          ...(p.note !== undefined ? { note: p.note } : {}),
        };
  });
  const seen = new Set(found.map((f) => f.signalId));
  // what a person accepted is the organisation's knowledge now, whatever the window shows; a dismissal is kept so it never returns
  for (const p of previous) if (!seen.has(p.signalId) && p.status !== 'proposed') merged.push(p);
  return merged;
}
