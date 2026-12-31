/**
 * X6 — a workspace's part in independent verification, through its connections to hosted catalogues (`hosted-registries.ts`):
 *
 * - a **publisher** publishes the score its own suite run measured (a signed score report) for an XO it published there;
 * - anyone **challenges** a standing score with a task set of their own;
 * - a **verified runner** (a connection made with a runner token) re-runs a challenge: it brings the XO in, asks the disputed suite's
 *   exactly-claimed tasks and the challenger's set on the claim's host model (one of this workspace's selected models), signs both
 *   reports with this instance's key and sends them; the catalogue decides.
 *
 * A re-run goes on in the background and is kept here as a job, step by step; its suite runs are kept apart from the Library's own.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { AuditActor } from '../audit/audit-entry.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import type { GovernedDeps } from '../chat/governed.js';
import { approvalKeyring } from '../pre-execution/approval-keys.js';
import { publicNotifyBase } from '../source-connections/notifications.js';
import { workspaceArchivesStore, workspaceStateStore } from '../workspace/workspace-context.js';
import { connectionOf, fetchInto, registryJson, type Ctx } from './hosted-registries.js';
import { retainedBundle } from './package-meta.js';
import { signScoreReport, statementOf } from './score-reports.js';
import { getSuiteRun, listSuiteRuns, maxSuiteTasks, startSuiteRun, waitForRun, type SuiteRun } from './suite-runs.js';

export type JobState = 'fetching' | 'running_original' | 'running_challenger' | 'reporting' | 'decided' | 'failed';

export interface VerificationJob {
  readonly challengeId: string;
  readonly registryId: string;
  readonly registryName: string;
  readonly packageId: string;
  readonly name: string;
  readonly version: string;
  readonly model: string;
  readonly state: JobState;
  readonly runs: { readonly original?: string; readonly challenger?: string };
  readonly outcome?: {
    readonly state: string;
    readonly claimed: number;
    readonly original: number | null;
    readonly challenger: number | null;
    readonly revised: number | null;
    readonly why: string;
  };
  readonly error?: string;
  readonly by: string;
  readonly startedAt: string;
  readonly updatedAt: string;
}

const jobsFile = (c: Ctx) => join(c.dataConfig.dataRootDir, c.workspace.workspaceId, 'hosted-registries', 'verifications.json');
/** Jobs going on this server, by challenge. */
const ACTIVE = new Set<string>();
/** A step other than a suite run (bringing the XO in, sending results) not heard from for this long has stopped. */
const QUIET_MS = 10 * 60_000;

const chains = new Map<string, Promise<unknown>>();
function serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const run = (chains.get(key) ?? Promise.resolve()).catch(() => undefined).then(fn);
  chains.set(key, run);
  const forget = () => {
    if (chains.get(key) === run) chains.delete(key);
  };
  run.then(forget, forget);
  return run;
}
async function readJobs(c: Ctx): Promise<VerificationJob[]> {
  try {
    const v = JSON.parse(await readFile(jobsFile(c), 'utf8')) as unknown;
    return Array.isArray(v) ? (v as VerificationJob[]) : [];
  } catch {
    return [];
  }
}
function saveJob(c: Ctx, job: VerificationJob): Promise<void> {
  return serial(jobsFile(c), async () => {
    const all = (await readJobs(c)).filter((j) => j.challengeId !== job.challengeId);
    const next = [...all, job].slice(-100);
    await mkdir(join(jobsFile(c), '..'), { recursive: true });
    const tmp = `${jobsFile(c)}.${randomBytes(4).toString('hex')}`;
    await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
    await rename(tmp, jobsFile(c));
  });
}

/** This workspace's re-runs, newest first. One that no server is working on any more (the server restarted) is shown as failed. */
export async function listVerifications(c: Ctx): Promise<VerificationJob[]> {
  const state = workspaceStateStore(c.workspace, c.dataConfig);
  const out: VerificationJob[] = [];
  for (const j of await readJobs(c)) {
    if (j.state === 'decided' || j.state === 'failed' || ACTIVE.has(j.challengeId)) {
      out.push(j);
      continue;
    }
    const runId = j.state === 'running_original' ? j.runs.original : j.state === 'running_challenger' ? j.runs.challenger : undefined;
    const run = runId === undefined ? undefined : await getSuiteRun(state, j.packageId, runId, 'verification');
    const alive = run !== undefined ? run.status === 'running' : Date.now() - Date.parse(j.updatedAt) < QUIET_MS;
    out.push(
      alive ? j : { ...j, state: 'failed', error: 'XO stopped before this re-run finished (the server restarted); re-run it again' },
    );
  }
  return out.reverse();
}

/** This instance's signing key: what a catalogue's owners register a runner with. */
export async function signingKey(c: Ctx): Promise<{ readonly keyId: string; readonly publicKeyPem: string }> {
  const k = (await approvalKeyring(c.dataConfig.dataRootDir, c.env)).active;
  return { keyId: k.keyId, publicKeyPem: k.publicKeyPem };
}

/** A catalogue's refusal, as the person should read it. */
function refused(status: number, body: Record<string, unknown>, registry: string, what: string): never {
  const message = (body['error'] as { message?: unknown } | undefined)?.message;
  const why = typeof message === 'string' ? message : `it answered ${status}`;
  if (status === 401 || status === 403)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `${registry} refused this connection’s token for ${what}`);
  if (status === 404) throw new NotFoundError(`that, at ${registry}`);
  if (status === 409) throw new XoError(ErrorCode.ALREADY_EXISTS, why);
  if (status === 400 || status === 422) throw new XoError(ErrorCode.INVALID_ARGUMENT, `${registry}: ${why}`);
  if (status === 412 || status === 429)
    throw new XoError(status === 429 ? ErrorCode.QUOTA_EXCEEDED : ErrorCode.PRECONDITION_FAILED, `${registry}: ${why}`);
  throw new XoError(ErrorCode.IO_ERROR, `${registry} did not take it: ${why}`);
}

const signed = async (c: Ctx, run: SuiteRun, origin: 'xo' | 'challenger', challengeId?: string) => {
  const key = (await approvalKeyring(c.dataConfig.dataRootDir, c.env)).active;
  return signScoreReport(
    statementOf(run, {
      origin,
      ...(challengeId !== undefined ? { challengeId } : {}),
      keyId: key.keyId,
      instance: publicNotifyBase(c.env) ?? null,
    }),
    key,
  );
};

/** Publishes the score an XO's own suite measured here (its newest complete run, or the one named) to the catalogue. */
export async function publishScore(c: Ctx, registryId: string, packageId: string, runId?: string): Promise<Record<string, unknown>> {
  const state = workspaceStateStore(c.workspace, c.dataConfig);
  const run =
    runId !== undefined
      ? await getSuiteRun(state, packageId, runId)
      : (await listSuiteRuns(state, packageId)).find((r) => r.status === 'finished' && r.stoppedBecause === undefined);
  if (run === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'run this XO’s test suite to the end on your model first: its score is what is published',
    );
  const conn = await connectionOf(c, registryId, 'publish a score');
  if (conn.token === undefined)
    throw new XoError(ErrorCode.PRECONDITION_FAILED, `publishing to ${conn.registry.name} needs a publish token`);
  const r = await registryJson(c, `${conn.url}/packages/${encodeURIComponent(packageId)}/scores`, conn.token, await signed(c, run, 'xo'));
  if (r.status !== 201) refused(r.status, r.body, conn.registry.name, 'publishing a score');
  return (r.body['score'] as Record<string, unknown>) ?? {};
}

export async function remoteScores(c: Ctx, registryId: string, packageId: string): Promise<Record<string, unknown>> {
  const conn = await connectionOf(c, registryId, 'read scores');
  const r = await registryJson(c, `${conn.url}/packages/${encodeURIComponent(packageId)}/scores`, conn.token);
  if (r.status !== 200) refused(r.status, r.body, conn.registry.name, 'reading scores');
  return r.body;
}

export async function challengeScore(
  c: Ctx,
  registryId: string,
  input: {
    readonly packageId: string;
    readonly entryId: string;
    readonly taskSet: unknown;
    readonly methodology: string;
    readonly challenger: string;
  },
): Promise<Record<string, unknown>> {
  const conn = await connectionOf(c, registryId, 'challenge a score');
  const r = await registryJson(c, `${conn.url}/challenges`, conn.token, input);
  if (r.status !== 201) refused(r.status, r.body, conn.registry.name, 'challenging a score');
  return (r.body['challenge'] as Record<string, unknown>) ?? {};
}

export async function remoteChallenges(c: Ctx, registryId: string, state?: string): Promise<unknown[]> {
  const conn = await connectionOf(c, registryId, 'read challenges');
  const r = await registryJson(c, `${conn.url}/challenges${state !== undefined ? `?state=${encodeURIComponent(state)}` : ''}`, conn.token);
  if (r.status !== 200) refused(r.status, r.body, conn.registry.name, 'reading challenges');
  return Array.isArray(r.body['challenges']) ? (r.body['challenges'] as unknown[]) : [];
}

interface ChallengeView {
  readonly challengeId: string;
  readonly packageId: string;
  readonly name: string;
  readonly version: string;
  readonly hostModel: { readonly provider: string; readonly model: string };
  readonly disputedSuite: { readonly digest: string; readonly taskIds: readonly string[] };
  readonly claimed: number;
}
function challengeOf(v: unknown): ChallengeView {
  const o = v as Partial<ChallengeView> | undefined;
  if (
    typeof o?.challengeId !== 'string' ||
    typeof o.packageId !== 'string' ||
    typeof o.name !== 'string' ||
    typeof o.version !== 'string' ||
    typeof o.hostModel?.provider !== 'string' ||
    typeof o.hostModel.model !== 'string' ||
    !Array.isArray(o.disputedSuite?.taskIds)
  )
    throw new XoError(ErrorCode.IO_ERROR, 'the catalogue answered with something that is not a challenge');
  return o as ChallengeView;
}

/**
 * Takes a challenge as this workspace's verified runner and re-runs it in the background. Answers the job as it starts; refuses at
 * once what can be checked now (not a runner token, the claim's model not one of this workspace's, a re-run already going).
 */
export async function verifyChallenge(
  c: Ctx,
  deps: GovernedDeps,
  registryId: string,
  challengeId: string,
  actor: AuditActor,
): Promise<VerificationJob> {
  if (ACTIVE.has(challengeId)) throw new XoError(ErrorCode.ALREADY_EXISTS, 'a re-run of this challenge is already going here');
  const conn = await connectionOf(c, registryId, 're-run a challenge');
  const claimed = await registryJson(c, `${conn.url}/challenges/${encodeURIComponent(challengeId)}/claim`, conn.token, {});
  if (claimed.status === 401 || claimed.status === 403)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `${conn.registry.name} did not take this connection as a verified runner: connect it with a runner token`,
    );
  if (claimed.status !== 200) refused(claimed.status, claimed.body, conn.registry.name, 're-running a challenge');
  const ch = challengeOf(claimed.body['challenge']);
  const now = new Date().toISOString();
  const job: VerificationJob = {
    challengeId,
    registryId,
    registryName: conn.registry.name,
    packageId: ch.packageId,
    name: ch.name,
    version: ch.version,
    model: `${ch.hostModel.provider}/${ch.hostModel.model}`,
    state: 'fetching',
    runs: {},
    by: actor.identityId,
    startedAt: now,
    updatedAt: now,
  };
  await saveJob(c, job);
  ACTIVE.add(challengeId);
  void carryOut(c, deps, conn, ch, job, actor).finally(() => ACTIVE.delete(challengeId));
  return job;
}

async function carryOut(
  c: Ctx,
  deps: GovernedDeps,
  conn: Awaited<ReturnType<typeof connectionOf>>,
  ch: ChallengeView,
  start: VerificationJob,
  actor: AuditActor,
): Promise<void> {
  let job = start;
  const step = async (patch: Partial<VerificationJob>) => {
    job = { ...job, ...patch, updatedAt: new Date().toISOString() };
    await saveJob(c, job);
  };
  const state = workspaceStateStore(c.workspace, c.dataConfig);
  const audit = (event: 'xo.challenge_rerun_finished', result: 'succeeded' | 'failed', detail: Record<string, unknown>) =>
    openWorkspaceAuditLog(c.workspace, c.dataConfig)
      .append({
        event,
        result,
        actor,
        target: { kind: 'xo', id: ch.packageId, label: `${ch.name}@${ch.version}` },
        detail: { challengeId: ch.challengeId, ...detail },
      })
      .catch(() => undefined);
  try {
    // the XO, checked here as anything brought in is
    await fetchInto(c, job.registryId, { name: ch.name, version: ch.version }, { asRunner: true });
    const bundle = await retainedBundle(workspaceArchivesStore(c.workspace, c.dataConfig), ch.packageId);
    const set = await registryJson(c, `${conn.url}/challenges/${encodeURIComponent(ch.challengeId)}/task-set`, conn.token);
    if (set.status !== 200) refused(set.status, set.body, conn.registry.name, 'reading the challenger’s task set');
    const model = { provider: ch.hostModel.provider, model: ch.hostModel.model };
    const run = async (which: 'original' | 'challenger'): Promise<SuiteRun> => {
      const started = await startSuiteRun(deps, {
        packageId: ch.packageId,
        bundle,
        by: actor.identityId,
        model,
        maxTasks: maxSuiteTasks(c.env),
        verification: { challengeId: ch.challengeId, set: which },
        ...(which === 'original'
          ? { taskIds: ch.disputedSuite.taskIds }
          : { suite: new TextEncoder().encode(JSON.stringify(set.body['taskSet'])) }),
      });
      await step({
        state: which === 'original' ? 'running_original' : 'running_challenger',
        runs: { ...job.runs, [which]: started.runId },
      });
      const done = await waitForRun(state, ch.packageId, started.runId, 'verification');
      if (done === undefined || done.status !== 'finished' || done.stoppedBecause !== undefined)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `the re-run of ${which === 'original' ? 'the XO’s own suite' : 'the challenger’s set'} did not finish: ${done?.stoppedBecause ?? done?.failedBecause ?? 'it is gone'}`,
        );
      return done;
    };
    const original = await run('original');
    const challenger = await run('challenger');
    await step({ state: 'reporting' });
    const sent = await registryJson(c, `${conn.url}/challenges/${encodeURIComponent(ch.challengeId)}/results`, conn.token, {
      original: await signed(c, original, 'xo'),
      challenger: await signed(c, challenger, 'challenger', ch.challengeId),
    });
    if (sent.status !== 200) refused(sent.status, sent.body, conn.registry.name, 'sending the re-run’s results');
    const decided = sent.body['challenge'] as
      | {
          state?: string;
          claimed?: number;
          outcome?: { original?: { withXo?: number }; challenger?: { withXo?: number }; revised?: number; why?: string };
        }
      | undefined;
    await step({
      state: 'decided',
      outcome: {
        state: String(decided?.state ?? 'decided'),
        claimed: Number(decided?.claimed ?? ch.claimed),
        original: decided?.outcome?.original?.withXo ?? null,
        challenger: decided?.outcome?.challenger?.withXo ?? null,
        revised: decided?.outcome?.revised ?? null,
        why: String(decided?.outcome?.why ?? ''),
      },
    });
    await audit('xo.challenge_rerun_finished', 'succeeded', { outcome: decided?.state ?? null });
  } catch (cause) {
    const error = (cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
    await step({ state: 'failed', error }).catch(() => undefined);
    await audit('xo.challenge_rerun_finished', 'failed', { error });
  }
}
