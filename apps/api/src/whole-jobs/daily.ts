/** ADR 0143 — every job of every workspace goes on by itself: every two minutes, and only where something could have changed. */
import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { currentSources } from '../finished/service.js';
import { noticeMailerFor } from '../notifications/personal-notices.js';
import { peopleStoreFor } from '../people/people-store.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { sightOf } from '../gather/hook.js';
import { lettersOf } from './letters.js';
import { nowIn, print } from './rows.js';
import { allWhole, goOnWith, roundNow, slotDue, slotTaken, worldFor, type Did, type News, type WholeJob, type Where } from './service.js';

const last = new Map<string, number>();
const EVERY_MS = 2 * 60_000;

/** What the files are, the day, and whether the day's work has begun: with these the same, nothing is due that was not before. */
const markOf = async (c: Where, j: WholeJob, files0: string, now: Date): Promise<string> => {
  const x = nowIn(j.timezone, now);
  const files = j.plan.gather === undefined ? files0 : `${files0}|${(await sightOf(c, j.plan.gather)).mark}`;
  return print(`${x.day}|${x.hour >= 8 ? 1 : 0}|${files}|${j.rounds.map((r) => r.said.length).join(',')}`);
};
async function waitsStill(c: Where, j: WholeJob): Promise<boolean> {
  for (const r of j.rounds)
    for (const x of r.runs)
      if (x.over !== true && (await lettersOf(c, x.workflowId, x.runId, j.key ?? '')).state !== 'waiting') return false;
  return true;
}

export async function jobsDue(
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly log?: (message: string) => void;
  },
  now: Date,
  force = false,
): Promise<number> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (last.get(root) ?? 0) < EVERY_MS) return 0;
  last.set(root, now.getTime());
  let went = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = { workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env };
    try {
      const jobs = await allWhole(c);
      if (jobs.length === 0) continue;
      const controls = await new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id).getControls();
      if (controls.paused) continue;
      const files = [...(await currentSources(c)).values()]
        .map((x) => `${x.key}:${x.record.digestSha256}`)
        .sort()
        .join('|');
      const world = worldFor(c, ws.value.identityId);
      for (const j of jobs) {
        try {
          const slot = slotDue(j, now);
          let did: Did | undefined;
          if (slot !== undefined) {
            await slotTaken(c, j.jobId, slot);
            did = await roundNow(c, j.jobId, now, true);
          } else if (j.rounds.some((r) => r.ended === undefined)) {
            const mark = await markOf(c, j, files, now);
            // an answer comes as an email, which is a file like any other
            if (j.mark === mark && (await waitsStill(c, j))) continue;
            did = await goOnWith(c, j.jobId, { now, byItself: true, world, mark });
          }
          if (did === undefined) continue;
          went++;
          if (did.news.length > 0 || did.letters.length > 0)
            await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
              event: 'whole_job.went_on',
              actor: { identityId: 'whole-jobs', kind: 'system' },
              result: 'succeeded',
              target: { kind: 'whole_job', id: j.jobId },
              detail: { news: did.news.length, letters: did.letters.reduce((k, x) => k + x.count, 0), finished: did.finished.length },
            });
          for (const x of did.news) if (x.mail === true) await byMail(c, did.job, x);
        } catch (e) {
          deps.log?.(`scheduler: a whole job did not go on: ${e instanceof Error ? e.message.slice(0, 200) : 'error'}`);
        }
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: jobs of a workspace not looked at: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return went;
}

/** To people of the workspace alone, at the address of their account: that there is news, never a row or a name in it. */
export async function byMail(c: Where, j: WholeJob, x: News): Promise<void> {
  const m = noticeMailerFor(c.dataConfig.dataRootDir);
  if (m === undefined) return;
  const one = (s: string) => s.replace(/[\r\n]+/g, ' ').slice(0, 140);
  const where = one(c.workspace.name ?? 'your workspace');
  const link = m.publicBaseUrl !== undefined ? `${m.publicBaseUrl.replace(/\/+$/, '')}/w/${c.workspace.workspaceId}/home` : undefined;
  for (const who of x.to) {
    const email = (await peopleStoreFor(c.dataConfig.dataRootDir).get(who))?.email;
    if (email === undefined) continue;
    await m.mail
      .send({
        to: email,
        subject: `${where}: ${one(j.name)}`.slice(0, 160),
        text: [
          `There is something for you from a job that is going: ${one(j.name)}.`,
          '',
          link !== undefined ? `Open XO to see it: ${link}` : 'Open XO to see it.',
          '',
          'You get this because the job says to tell you by email as well.',
        ].join('\n'),
      })
      .catch(() => undefined);
  }
}
