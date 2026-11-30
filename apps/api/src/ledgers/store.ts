/**
 * Phase 1.3 (ADR 0070) — a workspace's ledgers: each one a small definition and an append-only event log (`events.jsonl`). The
 * state is always derived from the log, so it can be rebuilt for any past day and every number traced to its documents.
 */
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CaseEvent, FollowUpPolicy, LedgerEvent, LedgerPolicy } from '@xo/ledger';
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
