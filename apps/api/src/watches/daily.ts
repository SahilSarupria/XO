/** ADR 0134 — every watch of every workspace, looked at by the scheduler: every five minutes, and only where the files or the day changed. */
import { readdir } from 'node:fs/promises';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { noticeMailerFor } from '../notifications/personal-notices.js';
import { peopleStoreFor } from '../people/people-store.js';
import { FsControlsStore } from '../workflow-controls/fs-controls-store.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { allWatches, lookAgain, type Told, type Watch, type Where } from './service.js';

const last = new Map<string, number>();
const EVERY_MS = 5 * 60_000;

export async function watchesDue(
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
  let told = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = { workspace: ws.value, dataConfig: deps.dataConfig, env: deps.env ?? process.env };
    try {
      if ((await allWatches(c)).length === 0) continue;
      const controls = await new FsControlsStore(workspaceStateStore(ws.value, deps.dataConfig), id).getControls();
      if (controls.paused) continue;
      for (const x of await lookAgain(c, now)) {
        told++;
        await openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
          event: 'watch.told',
          actor: { identityId: 'watches', kind: 'system' },
          result: 'succeeded',
          target: { kind: 'watch', id: x.watch.watchId },
          detail: { count: x.told.count, blind: x.told.blind === true },
        });
        if (x.watch.mail) await byMail(c, x.watch, x.told).catch(() => undefined);
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: watches of a workspace not looked at: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return told;
}

/** To the person alone, at the address of their account: what it is about and that there is news, never a row or a name in it. */
async function byMail(c: Where, w: Watch, t: Told): Promise<void> {
  const m = noticeMailerFor(c.dataConfig.dataRootDir);
  if (m === undefined) return;
  const email = (await peopleStoreFor(c.dataConfig.dataRootDir).get(w.by))?.email;
  if (email === undefined) return;
  const one = (s: string) => s.replace(/[\r\n]+/g, ' ').slice(0, 140);
  const where = one(c.workspace.name ?? 'your workspace');
  const link = m.publicBaseUrl !== undefined ? `${m.publicBaseUrl.replace(/\/+$/, '')}/w/${c.workspace.workspaceId}/home` : undefined;
  await m.mail.send({
    to: email,
    subject: `${where}: ${one(w.name)}`.slice(0, 160),
    text: [
      t.blind === true
        ? `XO cannot look any more at what you asked to be told about: ${one(w.name)}.`
        : `There is news on what you asked to be told about: ${one(w.name)}.`,
      '',
      link !== undefined ? `Open XO to see it: ${link}` : 'Open XO to see it.',
      '',
      'You get this because you asked XO to tell you by email as well. Turn it off where it is listed, on Home.',
    ].join('\n'),
  });
}
