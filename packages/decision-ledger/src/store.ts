import { appendFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { checkRecord } from './validate.js';
import type { LedgerRecord } from './types.js';

/**
 * An append-only file of ledger records, one JSON object per line. Every record is checked before it is written, so nothing but
 * ids and counts reaches the file. A line that does not parse or check on reading (a torn write) is skipped and counted.
 *
 * RT14 — compaction keeps it small over years without losing a record or changing what reading gives. Records older than a day
 * move into one compressed segment per year (`<file>.<year>.gz`); the rest move into a "recent" segment. Reading gives the year
 * segments in order, then the recent ones, then the live file: the order records were appended in. Compaction first renames the
 * live file out of the way, so a record appended meanwhile (from this process or another) lands in a fresh live file and is
 * never lost. A compaction cut short leaves what it took behind, which reading still includes and the next compaction takes up;
 * a line it had already copied is read once (every record has its own id and time, so an exact copy is the same record).
 */
export class FileDecisionLedger {
  constructor(private readonly path: string) {}

  async append(records: readonly LedgerRecord[]): Promise<void> {
    if (records.length === 0) return;
    const lines = records.map((r) => JSON.stringify(checkRecord(r))).join('\n') + '\n';
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, lines, 'utf8');
  }

  private get dir(): string {
    return dirname(this.path);
  }
  private get base(): string {
    return basename(this.path);
  }

  /** The files that hold records, in the order they were appended: years, then recent segments, then compactions cut short, then live. */
  private async files(): Promise<{ years: string[]; recent: string[]; compacting: string[] }> {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    const year = new RegExp(`^${escape(this.base)}\\.(\\d{4})\\.gz$`);
    const recent = new RegExp(`^${escape(this.base)}\\.recent-(\\d{13})\\.gz$`);
    const compacting = new RegExp(`^${escape(this.base)}\\.compacting-(\\d{13})$`);
    return {
      years: names.filter((n) => year.test(n)).sort(),
      recent: names.filter((n) => recent.test(n)).sort(),
      compacting: names.filter((n) => compacting.test(n)).sort(),
    };
  }

  async read(): Promise<{ records: LedgerRecord[]; skipped: number }> {
    const { years, recent, compacting } = await this.files();
    const texts: string[] = [];
    for (const n of [...years, ...recent]) texts.push(gunzipSync(await readFile(join(this.dir, n))).toString('utf8'));
    for (const n of compacting) texts.push(await readFile(join(this.dir, n), 'utf8'));
    try {
      texts.push(await readFile(this.path, 'utf8'));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    const records: LedgerRecord[] = [];
    let skipped = 0;
    // a compaction cut short can leave a line in two files; every record carries its own id and time, so an exact copy is one
    const seen = new Set<string>();
    for (const text of texts)
      for (const line of text.split('\n')) {
        if (line.trim() === '' || seen.has(line)) continue;
        seen.add(line);
        try {
          records.push(checkRecord(JSON.parse(line)));
        } catch {
          skipped++;
        }
      }
    return { records, skipped };
  }

  /**
   * Moves records from before `before` (an ISO time) into the year segments, and the rest into a recent segment, so the live
   * file starts again empty. Returns how many records moved into years and how many are kept recent.
   */
  async compact(before: string, now: number = Date.now()): Promise<{ readonly archived: number; readonly recent: number }> {
    const stamp = String(now).padStart(13, '0');
    const { recent, compacting } = await this.files();
    const taking = join(this.dir, `${this.base}.compacting-${stamp}`);
    try {
      await rename(this.path, taking);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      if (recent.length === 0 && compacting.length === 0) return { archived: 0, recent: 0 };
    }
    // what this compaction takes: earlier recent segments and compactions cut short, then what was live
    const lines: string[] = [];
    const seen = new Set<string>();
    const add = (text: string) => {
      for (const l of text.split('\n'))
        if (l.trim() !== '' && !seen.has(l)) {
          seen.add(l);
          lines.push(l);
        }
    };
    for (const n of recent) add(gunzipSync(await readFile(join(this.dir, n))).toString('utf8'));
    for (const n of compacting) add(await readFile(join(this.dir, n), 'utf8'));
    add(await readFile(taking, 'utf8').catch(() => ''));

    const byYear = new Map<string, string[]>();
    const keep: string[] = [];
    for (const l of lines) {
      let at: string | undefined;
      try {
        at = (JSON.parse(l) as { at?: unknown }).at as string | undefined;
      } catch {
        at = undefined;
      }
      if (typeof at === 'string' && at < before) {
        const y = at.slice(0, 4);
        byYear.set(y, [...(byYear.get(y) ?? []), l]);
      } else keep.push(l);
    }
    // each year's segment is written whole and moved into place: a reader sees the old one or the new one
    let archived = 0;
    for (const [y, add] of byYear) {
      const file = join(this.dir, `${this.base}.${y}.gz`);
      const had = await readFile(file)
        .then((b) => gunzipSync(b).toString('utf8'))
        .catch(() => '');
      await writeFile(`${file}.tmp`, gzipSync(had + add.join('\n') + '\n'));
      await rename(`${file}.tmp`, file);
      archived += add.length;
    }
    if (keep.length > 0) {
      const file = join(this.dir, `${this.base}.recent-${stamp}.gz`);
      await writeFile(`${file}.tmp`, gzipSync(keep.join('\n') + '\n'));
      await rename(`${file}.tmp`, file);
    }
    // only now is what was taken let go of (a cut here leaves copies, which reading gives once)
    for (const n of recent) if (n !== `${this.base}.recent-${stamp}.gz`) await rm(join(this.dir, n), { force: true });
    for (const n of compacting) await rm(join(this.dir, n), { force: true });
    await rm(taking, { force: true });
    return { archived, recent: keep.length };
  }
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
