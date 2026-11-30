/**
 * P-4 — a tamper-evident refusal log for `xo serve --audit-log`.
 *
 * Every line is `{ seq, prev, event, mac }`: `seq` counts up across files, `prev` is the SHA-256 of the previous line as written,
 * and `mac` is an HMAC-SHA256 over `seq|prev|event` with a key the operator holds. Editing, deleting, reordering or inserting a
 * line breaks the chain; forging a line needs the key. When the file passes `maxBytes` it is renamed `<path>.<n>` and a new file
 * continues the same chain, so rotation loses nothing and `verifyAuditLog` checks the files in order as one log.
 *
 * What it cannot do: stop someone with the key (or root on the host) rewriting the whole chain, or prove the newest lines were not
 * cut off the end. Ship the log off the host to keep it; compare the last `seq` you shipped.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { appendFileSync, chmodSync, closeSync, existsSync, openSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { AuditEvent, AuditSink } from './audit.js';

export interface SignedAuditOptions {
  /** The HMAC key, at least 32 bytes. Keep it off the host that writes the log if you can. */
  readonly key: Buffer;
  /** Rotate once the current file is at least this big. Default 10 MiB. */
  readonly maxBytes?: number;
}

interface Line {
  readonly seq: number;
  readonly prev: string;
  readonly event: unknown;
  readonly mac: string;
}

const GENESIS = '0'.repeat(64);
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const macOf = (key: Buffer, seq: number, prev: string, event: unknown) =>
  createHmac('sha256', key)
    .update(`${seq}|${prev}|${JSON.stringify(event)}`)
    .digest('hex');

/** `<path>`, then rotated files `<path>.1`, `<path>.2`, … ; in writing order (oldest first). */
export function auditLogFiles(path: string): string[] {
  const dir = dirname(path);
  const base = basename(path);
  const rotated = existsSync(dir)
    ? readdirSync(dir)
        .map((f) => /^(.*)\.(\d+)$/.exec(f))
        .filter((m): m is RegExpExecArray => m !== null && m[1] === base)
        .map((m) => Number(m[2]))
        .sort((a, b) => a - b)
        .map((n) => join(dir, `${base}.${n}`))
    : [];
  return [...rotated, ...(existsSync(path) ? [path] : [])];
}

function lastLine(files: readonly string[]): { seq: number; hash: string } {
  for (let i = files.length - 1; i >= 0; i--) {
    const lines = readFileSync(files[i]!, 'utf8')
      .split('\n')
      .filter((l) => l !== '');
    const l = lines.at(-1);
    if (l !== undefined) return { seq: (JSON.parse(l) as Line).seq, hash: sha(l) };
  }
  return { seq: 0, hash: GENESIS };
}

export function signedAuditSink(path: string, o: SignedAuditOptions): AuditSink {
  if (o.key.length < 32) throw new Error('the audit log key must be at least 32 bytes');
  const maxBytes = o.maxBytes ?? 10 * 1024 * 1024;
  if (!existsSync(path)) closeSync(openSync(path, 'a', 0o600));
  chmodSync(path, 0o600);
  let { seq, hash } = lastLine(auditLogFiles(path)); // resumes the chain after a restart
  let warned = false;
  return (event: AuditEvent) => {
    try {
      if (existsSync(path) && statSync(path).size >= maxBytes) {
        const rotated = auditLogFiles(path).length; // existing rotated files + the current one
        renameSync(path, `${path}.${rotated}`);
        closeSync(openSync(path, 'a', 0o600));
      }
      const next = seq + 1;
      const line = JSON.stringify({ seq: next, prev: hash, event, mac: macOf(o.key, next, hash, event) } satisfies Line);
      appendFileSync(path, `${line}\n`, { mode: 0o600 });
      seq = next;
      hash = sha(line);
    } catch (err) {
      if (!warned) {
        warned = true;
        process.stderr.write(`xo: audit log ${path} is not writable (${(err as Error).message}); refusals are no longer being recorded\n`);
      }
    }
  };
}

export type AuditVerification =
  | { readonly ok: true; readonly lines: number; readonly lastSeq: number }
  | { readonly ok: false; readonly lines: number; readonly file: string; readonly line: number; readonly problem: string };

/** Checks the files as one chain, oldest first (use `auditLogFiles(path)`). */
export function verifyAuditLog(files: readonly string[], key: Buffer): AuditVerification {
  let prev = GENESIS;
  let expectSeq: number | undefined;
  let count = 0;
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    for (let i = 0; i < lines.length; i++) {
      const bad = (problem: string): AuditVerification => ({ ok: false, lines: count, file, line: i + 1, problem });
      let l: Line;
      try {
        l = JSON.parse(lines[i]!) as Line;
      } catch {
        return bad('not a log line');
      }
      if (typeof l.seq !== 'number' || typeof l.prev !== 'string' || typeof l.mac !== 'string') return bad('not a log line');
      if (expectSeq !== undefined && l.seq !== expectSeq)
        return bad(`expected line ${expectSeq}, found ${l.seq}: a line is missing or out of order`);
      if (expectSeq === undefined && l.prev !== GENESIS && count === 0) {
        // the oldest files were removed: the chain can still be checked from here on
      } else if (l.prev !== prev) return bad('the line before it was changed, removed or reordered');
      const want = Buffer.from(macOf(key, l.seq, l.prev, l.event), 'hex');
      const got = Buffer.from(l.mac, 'hex');
      if (got.length !== want.length || !timingSafeEqual(got, want))
        return bad('the signature does not match: the line was changed or not written with this key');
      prev = sha(lines[i]!);
      expectSeq = l.seq + 1;
      count++;
    }
  }
  return { ok: true, lines: count, lastSeq: (expectSeq ?? 1) - 1 };
}
