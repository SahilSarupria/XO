/**
 * ADR 0104, 0105 and 0109 — once an hour, in every workspace, by the scheduler: fair tests whose cases are all measured are ended,
 * questions about a rate are kept to what is still short, new papers are read for accounts that changed (ADR 0116), and the reminders a permission covers are sent. The workspace's log says what ended and how many went; the daily brief takes it from there.
 */
import { readdir } from 'node:fs/promises';
import type { AuditService } from '../audit/audit-service.js';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { keepCasesTrue } from '../agreements/service.js';
import { checkPermissions, LEFT, useTrust, type Where } from '../earned-trust/service.js';
import { isValidWorkspaceId, type WorkspaceStore } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import { companySubject } from '../know-how/service.js';
import { readPapers, syncWord } from '../paid-at/service.js';
import { monthToAccept } from '../results/service.js';
import { settleTests } from './service.js';

const last = new Map<string, number>();
const HOUR = 3_600_000;

export async function followUpDue(
  deps: {
    readonly workspaceStore: WorkspaceStore;
    readonly dataConfig: WorkspaceDataConfig;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly audit?: AuditService;
    readonly endpoints?: Where['endpoints'];
    readonly log?: (message: string) => void;
  },
  now: Date,
  force = false,
): Promise<{ readonly ended: number; readonly sent: number }> {
  const root = deps.dataConfig.dataRootDir;
  if (!force && now.getTime() - (last.get(root) ?? 0) < HOUR) return { ended: 0, sent: 0 };
  last.set(root, now.getTime());
  let ended = 0;
  let sent = 0;
  for (const id of (await readdir(root).catch(() => [] as string[])).filter(isValidWorkspaceId)) {
    const ws = await deps.workspaceStore.get(id);
    if (!ws.ok) continue;
    const c: Where = {
      workspace: ws.value,
      dataConfig: deps.dataConfig,
      env: deps.env ?? process.env,
      ...(deps.audit !== undefined ? { audit: deps.audit } : {}),
      ...(deps.endpoints !== undefined ? { endpoints: deps.endpoints } : {}),
    };
    const say = (
      event: 'fair_test.finished' | 'fair_test.stopped' | 'earned_trust.ended' | 'earned_trust.used' | 'results.ready' | 'paid_at.changed',
      target: { kind: string; id: string },
      detail: Record<string, string | number | boolean>,
    ) =>
      openWorkspaceAuditLog(ws.value, deps.dataConfig).append({
        event,
        actor: {
          identityId: { 'fair-test': 'fair-tests', results: 'results', company: 'paid-at' }[target.kind] ?? 'earned-trust',
          kind: 'system',
        },
        result: 'succeeded',
        target,
        detail,
      });
    try {
      for (const t of await settleTests(c, now)) {
        ended++;
        if (t.status === 'finished')
          await say(
            'fair_test.finished',
            { kind: 'fair-test', id: t.testId },
            { verdict: t.result!.comparison.verdict, pairs: t.result!.comparison.pairs },
          );
        else await say('fair_test.stopped', { kind: 'fair-test', id: t.testId }, { early: true });
      }
      // ADR 0109: questions about a rate are kept to what is still short, before anything goes out
      await keepCasesTrue(c, now);
      for (const p of await checkPermissions(c, now))
        await say(
          'earned_trust.ended',
          { kind: 'earned-trust', id: p.given.permissionId },
          { byMistake: p.ended?.why !== LEFT, left: p.ended?.why === LEFT },
        );
      // ADR 0116: an account that changed is known within the hour, whoever looks
      await syncWord(c, deps.workspaceStore);
      for (const x of await readPapers(c))
        await say('paid_at.changed', { kind: 'company', id: companySubject(x.company).id }, { what: x.what });
      const ready = await monthToAccept(c, now);
      if (ready !== undefined) await say('results.ready', { kind: 'results', id: ready.month }, { lines: ready.lines });
      for (const r of await useTrust(c, now)) {
        sent += r.sent;
        if (r.sent + r.notSent > 0)
          await say(
            'earned_trust.used',
            { kind: 'earned-trust', id: r.permissionId },
            { sent: r.sent, notSent: r.notSent, forAPerson: r.forAPerson },
          );
      }
    } catch (e) {
      // one workspace that cannot be read does not stop the others
      deps.log?.(`scheduler: follow-up of a workspace not done: ${e instanceof Error ? e.name : 'error'}`);
    }
  }
  return { ended, sent };
}
