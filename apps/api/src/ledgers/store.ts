/**
 * Phase 1.3 (ADR 0070) — a workspace's ledgers: each one a small definition and an append-only event log (`events.jsonl`). The
 * state is always derived from the log, so it can be rebuilt for any past day and every number traced to its documents.
 */
import { createHash, randomBytes } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ledgerState,
  snapshotOf,
  type CaseEvent,
  type FollowUpPolicy,
  type LedgerEvent,
  type LedgerPolicy,
  type LedgerSnapshot,
  type LedgerState,
} from '@xo/ledger';
import type { IntakeRule } from '@xo/ledger';
import type { EffortAssumptions } from './measures.js';
import type { SendingSetting } from './sending.js';

export interface LedgerDefinition {
  readonly ledgerId: string;
  readonly name: string;
  readonly policy: LedgerPolicy;
  /** How each kind of document feeds the ledger, by document schema id. */
  readonly intake: Readonly<Record<string, IntakeRule>>;
  /** Phase 1.4: how overdue items are followed up (who to write to, the chaser's words, when to chase again and escalate). */
  readonly followUp?: FollowUpPolicy;
  /** Phase 1.5: minutes a person would spend on each step by hand (assumptions the pack or a person states). */
  readonly effort?: EffortAssumptions;
  /** Whether approved chasers are sent, and through which connection. Absent means off: a ledger starts in shadow. */
  readonly sending?: SendingSetting;
  readonly createdAt: string;
  readonly createdBy: string;
}

export const LEDGER_ID = /^ldg_[0-9a-f]{20}$/;
export const newLedgerId = (): string => `ldg_${randomBytes(10).toString('hex')}`;

const chains = new Map<string, Promise<unknown>>();

export class FsLedgerStore {
  constructor(private readonly root: string) {}

  private dir(id: string): string {
    if (!LEDGER_ID.test(id)) throw new Error('not a ledger id');
    return join(this.root, id);
  }

  async create(d: LedgerDefinition): Promise<void> {
    await mkdir(this.dir(d.ledgerId), { recursive: true });
    await writeFile(join(this.dir(d.ledgerId), 'ledger.json'), JSON.stringify(d));
    await writeFile(join(this.dir(d.ledgerId), 'events.jsonl'), '');
  }

  async update(d: LedgerDefinition): Promise<void> {
    await writeFile(join(this.dir(d.ledgerId), 'ledger.json'), JSON.stringify(d));
  }

  async get(id: string): Promise<LedgerDefinition | undefined> {
    if (!LEDGER_ID.test(id)) return undefined;
    try {
      return JSON.parse(await readFile(join(this.dir(id), 'ledger.json'), 'utf8')) as LedgerDefinition;
    } catch {
      return undefined;
    }
  }

  async list(): Promise<LedgerDefinition[]> {
    const ids = await readdir(this.root).catch(() => [] as string[]);
    const out: LedgerDefinition[] = [];
    for (const id of ids.filter((x) => LEDGER_ID.test(x)).sort()) {
      const d = await this.get(id);
      if (d !== undefined) out.push(d);
    }
    return out;
  }

  async events(id: string): Promise<LedgerEvent[]> {
    return this.log<LedgerEvent>(id, 'events.jsonl');
  }

  /** Phase 1.4: the ledger's follow-up cases, a log of their own. */
  async caseEvents(id: string): Promise<CaseEvent[]> {
    return this.log<CaseEvent>(id, 'cases.jsonl');
  }

  /**
   * RT14: the state on `asOf`, from the kept snapshot when there is one that holds (the log's first events, unchanged since) and
   * the day is on or after it; otherwise from the whole log. The same state either way.
   */
  async stateAt(id: string, policy: LedgerPolicy, asOf: string): Promise<LedgerState> {
    const events = await this.events(id);
    return ledgerState(events, policy, asOf, await this.snapshot(id, events));
  }

  /** The kept snapshot, when it still describes this log: as many events at least, and the last one it covers unchanged. */
  async snapshot(id: string, events?: readonly LedgerEvent[]): Promise<LedgerSnapshot | undefined> {
    let kept: (LedgerSnapshot & { readonly lastDigest?: string }) | undefined;
    try {
      kept = JSON.parse(await readFile(join(this.dir(id), 'snapshot.json'), 'utf8')) as LedgerSnapshot & { lastDigest?: string };
    } catch {
      return undefined;
    }
    if (kept?.schema !== 'xo.ledger-snapshot.v1' || !Number.isInteger(kept.count) || kept.count < 1) return undefined;
    const log = events ?? (await this.events(id));
    if (log.length < kept.count || kept.lastDigest !== digestOf(log[kept.count - 1]!)) return undefined;
    return kept;
  }

  /**
   * RT14: keeps a snapshot of the log up to the day before `today` (events still coming in today are never in it), when at least
   * `minNew` events have come since the last one. Written whole, then moved into place, so a reader never sees half of one.
   */
  async compact(id: string, today: string, minNew = 1000): Promise<LedgerSnapshot | undefined> {
    const events = await this.events(id);
    const had = await this.snapshot(id, events);
    if (events.length - (had?.count ?? 0) < minNew) return undefined;
    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    const snap = snapshotOf(events, yesterday);
    if (snap === undefined || snap.count <= (had?.count ?? 0)) return undefined;
    const file = join(this.dir(id), 'snapshot.json');
    await writeFile(`${file}.tmp`, JSON.stringify({ ...snap, lastDigest: digestOf(events[snap.count - 1]!) }));
    await rename(`${file}.tmp`, file);
    return snap;
  }

  private async log<T>(id: string, file: string): Promise<T[]> {
    const text = await readFile(join(this.dir(id), file), 'utf8').catch(() => '');
    return text
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as T);
  }

  /**
   * Appends events, one writer at a time per ledger in this process. `decide` sees the log as it is at the moment of writing and
   * returns what to append, so two requests never record the same match twice.
   */
  append<T>(id: string, decide: (current: readonly LedgerEvent[]) => { events: readonly LedgerEvent[]; result: T }): Promise<T> {
    return this.appendTo(id, 'events.jsonl', decide);
  }

  /** Appends case events: `decide` sees the ledger and the cases as they are at the moment of writing. */
  appendCases<T>(
    id: string,
    decide: (ledger: readonly LedgerEvent[], cases: readonly CaseEvent[]) => { events: readonly CaseEvent[]; result: T },
  ): Promise<T> {
    return this.appendTo<CaseEvent, T>(id, 'cases.jsonl', async () => decide(await this.events(id), await this.caseEvents(id)));
  }

  private appendTo<E, T>(
    id: string,
    file: string,
    decide: ((current: readonly E[]) => { events: readonly E[]; result: T }) | (() => Promise<{ events: readonly E[]; result: T }>),
  ): Promise<T> {
    const key = this.dir(id);
    // One writer at a time per ledger, for both logs: a case decision reads the ledger as it is.
    const run = (chains.get(key) ?? Promise.resolve()).then(async () => {
      const { events, result } = await (
        decide as (c: readonly E[]) => { events: readonly E[]; result: T } | Promise<{ events: readonly E[]; result: T }>
      )(await this.log<E>(id, file));
      if (events.length > 0) await appendFile(join(key, file), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
      return result;
    });
    chains.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }
}

const digestOf = (e: LedgerEvent): string => createHash('sha256').update(JSON.stringify(e)).digest('hex');
