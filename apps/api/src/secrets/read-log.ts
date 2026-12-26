/**
 * S11 — every read of a connection secret is logged: which secret (its id and kind), when, and for what; never the secret itself.
 *
 * One line per read, in a day file per workspace (`<workspace>/audit/secret-reads/<YYYY-MM-DD>.jsonl`), appended before the secret
 * is used. `GET /workspaces/:id/audit/secret-reads` sums them per secret and day. A line that cannot be written does not stop the
 * read (a full disk is said on the process's error stream), so logging never takes a connection down.
 */
import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type SecretKind = 'credential' | 'integration' | 'app';
const dirOf = (dataRoot: string, workspaceId: string) => join(dataRoot, workspaceId, 'audit', 'secret-reads');
const made = new Set<string>();

export async function logSecretRead(
  dataRoot: string,
  workspaceId: string,
  read: { readonly kind: SecretKind; readonly id: string; readonly purpose: string },
  now = new Date(),
): Promise<void> {
  const dir = dirOf(dataRoot, workspaceId);
  try {
    if (!made.has(dir)) {
      await mkdir(dir, { recursive: true });
      made.add(dir);
    }
    const line = JSON.stringify({ at: now.toISOString(), kind: read.kind, id: read.id.slice(0, 64), purpose: read.purpose.slice(0, 40) });
    await appendFile(join(dir, `${now.toISOString().slice(0, 10)}.jsonl`), `${line}\n`);
  } catch (e) {
    process.stderr.write(`[xo-api] a secret read was not logged: ${e instanceof Error ? e.message : String(e)}\n`);
  }
}

export interface SecretReadSummary {
  readonly day: string;
  readonly kind: SecretKind;
  readonly id: string;
  readonly reads: number;
  readonly purposes: readonly string[];
  readonly first: string;
  readonly last: string;
}

export async function secretReads(dataRoot: string, workspaceId: string, days: number, now = new Date()): Promise<SecretReadSummary[]> {
  const dir = dirOf(dataRoot, workspaceId);
  const since = new Date(now.getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10);
  const files = (await readdir(dir).catch(() => [] as string[])).filter(
    (f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) >= since,
  );
  const by = new Map<
    string,
    { day: string; kind: SecretKind; id: string; reads: number; purposes: Set<string>; first: string; last: string }
  >();
  for (const f of files.sort()) {
    for (const l of (await readFile(join(dir, f), 'utf8').catch(() => '')).split('\n')) {
      if (l.trim() === '') continue;
      let r: { at: string; kind: SecretKind; id: string; purpose: string };
      try {
        r = JSON.parse(l) as typeof r;
      } catch {
        continue;
      }
      const key = `${f.slice(0, 10)} ${r.kind} ${r.id}`;
      const e = by.get(key) ?? {
        day: f.slice(0, 10),
        kind: r.kind,
        id: r.id,
        reads: 0,
        purposes: new Set<string>(),
        first: r.at,
        last: r.at,
      };
      e.reads++;
      e.purposes.add(r.purpose);
      if (r.at < e.first) e.first = r.at;
      if (r.at > e.last) e.last = r.at;
      by.set(key, e);
    }
  }
  return [...by.values()]
    .map((e) => ({ ...e, purposes: [...e.purposes].sort() }))
    .sort((a, b) => b.day.localeCompare(a.day) || b.reads - a.reads);
}
