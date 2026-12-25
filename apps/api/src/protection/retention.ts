/**
 * S12 — retention the instance enforces. The written procedure is `docs/operations/RETENTION.md`.
 *
 * What is kept, and for how long, by category (instance defaults, each overridable by the operator, and per workspace within the
 * instance's maximum):
 *
 *   runs           365 days after a run last changed, and only once it has FINISHED (a run still waiting on a person or a
 *                  provider is never removed): its journal, manifest, meta, batch and retry records, lease, and its lines in
 *                  the workflow's shared logs (messages, decisions, runs). Generated, constructed, matching and decision runs.
 *   previews        30 days: batch previews and the approvals made on them (a start after that needs a fresh preview).
 *   conversations  180 days after a chat or an Ask conversation was last used.
 *
 * Sources (the customer's documents) and the knowledge approved from them are kept until the customer deletes them or the
 * workspace; audit logs follow their own declared retention (`XO_API_AUDIT_RETENTION_DAYS`) and are never swept here; token
 * vaults follow `XO_TOKEN_VAULT_RETENTION_DAYS`.
 *
 * The sweep runs from the scheduler at most once a day per workspace (and on request, with a dry run). It removes what is past
 * its limit, records ids and counts in the workspace audit log (`retention.swept`), and never reads content into the log.
 */
import { readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, XoError } from '@xo/errors';

export const RETENTION_CATEGORIES = ['runs', 'previews', 'conversations'] as const;
export type RetentionCategory = (typeof RETENTION_CATEGORIES)[number];

export const DEFAULT_RETENTION_DAYS: Readonly<Record<RetentionCategory, number>> = { runs: 365, previews: 30, conversations: 180 };
const ENV_KEY: Readonly<Record<RetentionCategory, string>> = {
  runs: 'XO_RETENTION_RUNS_DAYS',
  previews: 'XO_RETENTION_PREVIEWS_DAYS',
  conversations: 'XO_RETENTION_CONVERSATIONS_DAYS',
};

export interface InstanceRetention {
  readonly defaults: Readonly<Record<RetentionCategory, number>>;
  /** No workspace may keep anything longer than this (days). */
  readonly maxDays: number;
}

function days(raw: string | undefined, name: string, fallback: number, max = 36_500): number {
  const v = (raw ?? '').trim();
  if (v === '') return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name} must be a whole number of days, 1 to ${max} (got "${v}")`);
  return n;
}

/** Instance retention from the environment. Invalid values fail start-up (the caller reads this at boot). */
export function instanceRetention(env: Readonly<Record<string, string | undefined>>): InstanceRetention {
  const maxDays = days(env['XO_RETENTION_MAX_DAYS'], 'XO_RETENTION_MAX_DAYS', 3650);
  const defaults = Object.fromEntries(
    RETENTION_CATEGORIES.map((c) => [c, days(env[ENV_KEY[c]], ENV_KEY[c], Math.min(DEFAULT_RETENTION_DAYS[c], maxDays), maxDays)]),
  ) as Record<RetentionCategory, number>;
  return { defaults, maxDays };
}

/** A workspace's own choice, per category (absent: the instance default). */
export type WorkspaceRetention = Partial<Record<RetentionCategory, number>>;

export function parseWorkspaceRetention(v: unknown, inst: InstanceRetention): WorkspaceRetention {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    throw new XoError(ErrorCode.INVALID_ARGUMENT, '"retention" must be an object');
  const out: Partial<Record<RetentionCategory, number>> = {};
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    if (!(RETENTION_CATEGORIES as readonly string[]).includes(k))
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `unknown field "${k}" in retention (known: ${RETENTION_CATEGORIES.join(', ')})`);
    if (n === null) continue; // back to the instance default
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > inst.maxDays)
      throw new XoError(ErrorCode.INVALID_ARGUMENT, `"retention.${k}" must be a whole number of days, 1 to ${inst.maxDays}`);
    out[k as RetentionCategory] = n;
  }
  return out;
}

export function effectiveRetention(inst: InstanceRetention, ws: WorkspaceRetention | undefined): Record<RetentionCategory, number> {
  return Object.fromEntries(RETENTION_CATEGORIES.map((c) => [c, Math.min(ws?.[c] ?? inst.defaults[c], inst.maxDays)])) as Record<
    RetentionCategory,
    number
  >;
}

export interface SweepReport {
  readonly at: string;
  readonly dryRun: boolean;
  readonly limits: Readonly<Record<RetentionCategory, number>>;
  /** What went (or would go), by category: item counts and files. */
  readonly removed: Readonly<Record<RetentionCategory, { readonly items: number; readonly files: number }>>;
  /** Runs past their limit that were kept because they have not finished. */
  readonly keptUnfinished: number;
}

const RUN_ID = /^(?:run|fe|mrun|drun|crun)_[0-9a-f]{8,64}$/;
const ITEM_FILE = /^[A-Za-z0-9_.-]{1,200}\.json$/;

async function newestMtime(path: string): Promise<number | undefined> {
  const s = await stat(path).catch(() => undefined);
  if (s === undefined) return undefined;
  if (!s.isDirectory()) return s.mtimeMs;
  let newest = s.mtimeMs;
  for (const e of await readdir(path, { withFileTypes: true }).catch(() => [])) {
    const t = await newestMtime(join(path, e.name));
    if (t !== undefined && t > newest) newest = t;
  }
  return newest;
}

async function countFiles(path: string): Promise<number> {
  const s = await stat(path).catch(() => undefined);
  if (s === undefined) return 0;
  if (!s.isDirectory()) return 1;
  let n = 0;
  for (const e of await readdir(path).catch(() => [] as string[])) n += await countFiles(join(path, e));
  return n;
}

/** A run has finished when its journal's last state is terminal; a run with no journal at all is treated as unfinished (kept). */
async function runFinished(runDir: string): Promise<boolean> {
  const text = await readFile(join(runDir, 'journal.jsonl'), 'utf8').catch(() => undefined);
  if (text === undefined) return false;
  const lines = text.trimEnd().split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const e = JSON.parse(lines[i]!) as { type?: string; data?: { state?: string } };
      if (e.type === 'run_finished') return true;
      if (e.type === 'run_state')
        return ['completed', 'failed', 'cancelled', 'compensated', 'partially_completed'].includes(String(e.data?.state));
    } catch {
      /* a torn last line: look further back */
    }
  }
  return false;
}

/** Drops every line of a shared JSONL log that belongs to one of `runIds`. */
async function dropLines(file: string, runIds: ReadonlySet<string>): Promise<void> {
  const text = await readFile(file, 'utf8').catch(() => undefined);
  if (text === undefined) return;
  const kept = text.split('\n').filter((l) => {
    const m = /"runId":"([^"]+)"/.exec(l);
    return m === null || !runIds.has(m[1]!);
  });
  await writeFile(file, kept.join('\n'), { mode: 0o600 });
}

/** One workflow's run directory: `<wf>/<runId>/` or `<wf>/runs/<runId>/`, plus per-run side files. */
async function sweepWorkflowRuns(
  wfDir: string,
  cutoffMs: number,
  dryRun: boolean,
): Promise<{ items: number; files: number; keptUnfinished: number }> {
  let items = 0;
  let files = 0;
  let keptUnfinished = 0;
  const candidates: { id: string; dir: string }[] = [];
  for (const base of [wfDir, join(wfDir, 'runs')])
    for (const e of await readdir(base, { withFileTypes: true }).catch(() => []))
      if (e.isDirectory() && RUN_ID.test(e.name)) candidates.push({ id: e.name, dir: join(base, e.name) });
  const gone = new Set<string>();
  for (const c of candidates) {
    const side = ['meta', 'manifests', 'batches', 'retries', 'cancels'].map((d) => join(wfDir, d, `${c.id}.json`));
    side.push(join(wfDir, 'leases', `${c.id}.lease.json`));
    let newest = (await newestMtime(c.dir)) ?? 0;
    for (const f of side) newest = Math.max(newest, (await newestMtime(f)) ?? 0);
    if (newest >= cutoffMs) continue;
    if (!(await runFinished(c.dir))) {
      keptUnfinished++;
      continue;
    }
    items++;
    files += await countFiles(c.dir);
    for (const f of side) files += await countFiles(f);
    if (!dryRun) {
      await rm(c.dir, { recursive: true, force: true });
      for (const f of side) await rm(f, { force: true });
    }
    gone.add(c.id);
  }
  if (!dryRun && gone.size > 0)
    for (const log of ['messages.jsonl', 'decisions.jsonl', 'runs.jsonl']) await dropLines(join(wfDir, log), gone);
  return { items, files, keptUnfinished };
}

/** Flat item directories (one file or one directory per item), removed when idle past the cutoff. */
async function sweepIdleItems(dir: string, cutoffMs: number, dryRun: boolean, keep: (name: string) => boolean = () => false) {
  let items = 0;
  let files = 0;
  for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (keep(e.name) || (!e.isDirectory() && !ITEM_FILE.test(e.name))) continue;
    const p = join(dir, e.name);
    const t = await newestMtime(p);
    if (t === undefined || t >= cutoffMs) continue;
    items++;
    files += await countFiles(p);
    if (!dryRun) await rm(p, { recursive: true, force: true });
  }
  return { items, files };
}

/** Sweeps one workspace. Nothing here throws on a missing directory: a workspace that never ran anything has nothing to sweep. */
export async function sweepWorkspaceRetention(
  dataRootDir: string,
  workspaceId: string,
  limits: Readonly<Record<RetentionCategory, number>>,
  now: Date,
  dryRun = false,
): Promise<SweepReport> {
  const ws = join(dataRootDir, workspaceId);
  const cutoff = (c: RetentionCategory) => now.getTime() - limits[c] * 86_400_000;
  const runs = { items: 0, files: 0 };
  const previews = { items: 0, files: 0 };
  const conversations = { items: 0, files: 0 };
  let keptUnfinished = 0;

  const workflowDirs: string[] = [];
  for (const root of [join(ws, 'generated-runs'), join(ws, 'engine', 'constructed')])
    for (const e of await readdir(root, { withFileTypes: true }).catch(() => []))
      if (e.isDirectory()) workflowDirs.push(join(root, e.name));
  for (const wf of workflowDirs) {
    const r = await sweepWorkflowRuns(wf, cutoff('runs'), dryRun);
    runs.items += r.items;
    runs.files += r.files;
    keptUnfinished += r.keptUnfinished;
    for (const sub of ['previews', 'approvals', 'approval-ids', 'consumed']) {
      const p = await sweepIdleItems(join(wf, 'batch', sub), cutoff('previews'), dryRun);
      previews.items += p.items;
      previews.files += p.files;
    }
  }
  // shadow runs are finished when written: idle past the limit is enough
  // (ADR 0100: a run's judgments hold its rows' values, so they go with it; the answers people stand behind stay, by digest)
  for (const flat of ['matching-runs', 'decision-runs', join('state', 'judgments', 'runs')]) {
    const r = await sweepIdleItems(join(ws, flat), cutoff('runs'), dryRun);
    runs.items += r.items;
    runs.files += r.files;
  }
  for (const flat of [join('state', 'chats'), join('state', 'conversations')]) {
    const r = await sweepIdleItems(join(ws, flat), cutoff('conversations'), dryRun);
    conversations.items += r.items;
    conversations.files += r.files;
  }
  return { at: now.toISOString(), dryRun, limits, removed: { runs, previews, conversations }, keptUnfinished };
}

const LAST = 'retention-last.json';

/** True when this workspace was swept less than a day ago (the scheduler sweeps at most daily). */
export async function sweptRecently(dataRootDir: string, workspaceId: string, now: Date): Promise<boolean> {
  try {
    const doc = JSON.parse(await readFile(join(dataRootDir, workspaceId, 'state', LAST), 'utf8')) as { at?: string };
    return doc.at !== undefined && now.getTime() - Date.parse(doc.at) < 86_400_000;
  } catch {
    return false;
  }
}

export async function recordSweep(dataRootDir: string, workspaceId: string, report: SweepReport): Promise<void> {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(join(dataRootDir, workspaceId, 'state'), { recursive: true, mode: 0o700 });
  await writeFile(join(dataRootDir, workspaceId, 'state', LAST), JSON.stringify(report), { mode: 0o600 });
}

export async function lastSweep(dataRootDir: string, workspaceId: string): Promise<SweepReport | undefined> {
  try {
    return JSON.parse(await readFile(join(dataRootDir, workspaceId, 'state', LAST), 'utf8')) as SweepReport;
  } catch {
    return undefined;
  }
}
