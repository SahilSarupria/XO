import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { checkRecord } from './validate.js';
import type { LedgerRecord } from './types.js';

/**
 * An append-only file of ledger records, one JSON object per line. Every record is checked before it is written, so nothing but
 * ids and counts reaches the file. A line that does not parse or check on reading (a torn write) is skipped and counted.
 */
export class FileDecisionLedger {
  constructor(private readonly path: string) {}

  async append(records: readonly LedgerRecord[]): Promise<void> {
    if (records.length === 0) return;
    const lines = records.map((r) => JSON.stringify(checkRecord(r))).join('\n') + '\n';
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, lines, 'utf8');
  }

  async read(): Promise<{ records: LedgerRecord[]; skipped: number }> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { records: [], skipped: 0 };
      throw e;
    }
    const records: LedgerRecord[] = [];
    let skipped = 0;
    for (const line of text.split('\n')) {
      if (line.trim() === '') continue;
      try {
        records.push(checkRecord(JSON.parse(line)));
      } catch {
        skipped++;
      }
    }
    return { records, skipped };
  }
}
