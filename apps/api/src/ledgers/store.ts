/**
 * Phase 1.3 (ADR 0070) — a workspace's ledgers: each one a small definition and an append-only event log (`events.jsonl`). The
 * state is always derived from the log, so it can be rebuilt for any past day and every number traced to its documents.
 */
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LedgerEvent, LedgerPolicy } from '@xo/ledger';
import type { IntakeRule } from './intake.js';

export interface LedgerDefinition {
  readonly ledgerId: string;
  readonly name: string;
  readonly policy: LedgerPolicy;
  /** How each kind of document feeds the ledger, by document schema id. */
  readonly intake: Readonly<Record<string, IntakeRule>>;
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
    const text = await readFile(join(this.dir(id), 'events.jsonl'), 'utf8').catch(() => '');
    return text
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map((l) => JSON.parse(l) as LedgerEvent);
  }

  /**
   * Appends events, one writer at a time per ledger in this process. `decide` sees the log as it is at the moment of writing and
   * returns what to append, so two requests never record the same match twice.
   */
  append<T>(id: string, decide: (current: readonly LedgerEvent[]) => { events: readonly LedgerEvent[]; result: T }): Promise<T> {
    const key = this.dir(id);
    const run = (chains.get(key) ?? Promise.resolve()).then(async () => {
      const { events, result } = decide(await this.events(id));
      if (events.length > 0) await appendFile(join(key, 'events.jsonl'), events.map((e) => `${JSON.stringify(e)}\n`).join(''));
      return result;
    });
    chains.set(
      key,
      run.catch(() => undefined),
    );
    return run;
  }
}
