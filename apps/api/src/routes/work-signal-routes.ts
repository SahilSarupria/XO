/**
 * K2 — what the team's mail and calendar say about how its work runs, as proposals a person confirms or dismisses.
 *
 *   GET  /workspaces/:ws/work-signals                       the proposals and the decisions on them (read)
 *   POST /workspaces/:ws/work-signals/scan                  read the mail and calendar held for a window and propose (author)
 *   POST /workspaces/:ws/work-signals/:signalId/decision    accept or dismiss one proposal (author)
 *
 * Read-only towards the world: a scan reads messages (`.eml`, `.msg`) and calendar events (`.ics`) already in the workspace's
 * sources, from its connected mailboxes and calendars or uploaded, and changes nothing anywhere. Accepting a proposal records that
 * a person confirmed it, with its quoted evidence and who decided; it starts nothing. A workflow for a recurring task is made through
 * the ordinary design, preview and approval.
 */
import { join } from 'node:path';
import { msgToEml, parseEmail } from '@xo/compiler';
import { ErrorCode, NotFoundError, XoError } from '@xo/errors';
import type { Router } from '../http/router.js';
import { json, type ApiRequest } from '../http/types.js';
import { recordAudit } from '../audit/record.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { FsSourceConnectionStore } from '../source-connections/store.js';
import {
  callerIdentityId,
  requireOwnedWorkspace,
  requirePermission,
  workspaceSourcesStore,
  type WorkspaceDataConfig,
} from '../workspace/workspace-context.js';
import type { WorkspaceRecord, WorkspaceStore } from '../workspace/workspace.js';
import { parseIcs } from '../work-signals/ics.js';
import { addresses, workSignals, type CalendarItem, type MailMessage } from '../work-signals/signals.js';
import { WorkSignalStore, mergeScan, type SignalStatus } from '../work-signals/store.js';

const MAX_ITEMS = 5000;
const DAY = 86_400_000;
const bad = (m: string): never => {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, m);
};
const isDate = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

export function registerWorkSignalRoutes(router: Router, workspaceStore: WorkspaceStore, dataConfig: WorkspaceDataConfig): void {
  const storeOf = (w: WorkspaceRecord) => new WorkSignalStore(join(dataConfig.dataRootDir, w.workspaceId));

  router.get('/workspaces/:workspaceId/work-signals', async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'read', dataConfig, { action: 'see what XO noticed in mail and calendars' });
    const r = await storeOf(w).get();
    const status = req.query.get('status');
    if (status !== null && !['proposed', 'accepted', 'dismissed'].includes(status)) bad('"status" is proposed, accepted or dismissed');
    return json(200, { ...r, signals: status === null ? r.signals : r.signals.filter((s) => s.status === (status as SignalStatus)) });
  });

  router.post('/workspaces/:workspaceId/work-signals/scan', async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'read mail and calendars for recurring work' });
    const body = await req.json<Record<string, unknown>>();
    const b = body.ok && body.value !== null && typeof body.value === 'object' ? body.value : {};
    const to =
      b['to'] === undefined ? new Date().toISOString().slice(0, 10) : isDate(b['to']) ? b['to'] : bad('"to" is a date (YYYY-MM-DD)');
    const from =
      b['from'] === undefined
        ? new Date(Date.parse(`${to}T00:00:00Z`) - 31 * DAY).toISOString().slice(0, 10)
        : isDate(b['from'])
          ? b['from']
          : bad('"from" is a date (YYYY-MM-DD)');
    if (from > to) bad('"from" is on or before "to"');
    if ((Date.parse(to) - Date.parse(from)) / DAY > 400) bad('a scan covers at most 400 days');
    const start = Date.parse(`${from}T00:00:00Z`);
    const end = Date.parse(`${to}T00:00:00Z`) + DAY;

    // who "we" are: the addresses of the workspace's own connected mailboxes and calendars
    const connections = (await new FsSourceConnectionStore(w, dataConfig).list()).filter((c) => c.retiredAt === undefined);
    // and any the person names (mail that was uploaded rather than connected says nothing about whose it is)
    const named = b['ownAddresses'];
    if (
      named !== undefined &&
      (!Array.isArray(named) || named.length > 50 || !named.every((a) => typeof a === 'string' && /^[^\s@]{1,64}@[^\s@]{1,253}$/.test(a)))
    )
      bad('"ownAddresses" is a list of at most 50 email addresses');
    const ownAddresses = [
      ...new Set(
        [...connections.flatMap((c) => [c.mailbox?.address, c.calendar?.address]), ...((named as string[] | undefined) ?? [])]
          .filter((a): a is string => a !== undefined)
          .map((a) => a.toLowerCase()),
      ),
    ];
    const ownDomains = [...new Set(ownAddresses.map((a) => a.split('@')[1] ?? '').filter((d) => d !== ''))];

    const sources = new FsSourceStore(workspaceSourcesStore(w, dataConfig));
    const listed = await sources.list();
    if (!listed.ok) throw listed.error;
    const messages: MailMessage[] = [];
    const events: CalendarItem[] = [];
    let skipped = 0;
    const wanted = listed.value
      .filter((r) => r.retired === undefined && ['.eml', '.msg', '.ics'].includes(r.extension))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_ITEMS);
    for (const r of wanted) {
      const content = await sources.getContent(r.sourceId);
      if (!content.ok) {
        skipped++;
        continue;
      }
      try {
        if (r.extension === '.ics') {
          const raw = new TextDecoder().decode(content.value);
          for (const event of parseIcs(raw)) {
            const s = event.start !== undefined ? Date.parse(event.start) : NaN;
            const until = /UNTIL=(\d{8})/.exec(event.rrule ?? '')?.[1];
            const ended =
              until !== undefined && Date.parse(`${until.slice(0, 4)}-${until.slice(4, 6)}-${until.slice(6, 8)}T00:00:00Z`) < start;
            const inWindow = event.rrule !== undefined ? !Number.isNaN(s) && s < end && !ended : !Number.isNaN(s) && s >= start && s < end;
            if (inWindow)
              events.push({ sourceId: r.sourceId, filename: r.originalFilename, event, raw, at: event.modified ?? r.createdAt });
          }
          continue;
        }
        const m = parseEmail(r.extension === '.msg' ? new Uint8Array(msgToEml(content.value).eml) : content.value);
        const sent = m.date !== undefined ? Date.parse(m.date) : NaN;
        if (Number.isNaN(sent) || sent < start || sent >= end) continue;
        const from = addresses(m.from)[0];
        messages.push({
          sourceId: r.sourceId,
          filename: r.originalFilename,
          ...(from !== undefined ? { from } : {}),
          to: addresses(m.to),
          cc: addresses(m.cc),
          date: new Date(sent).toISOString(),
          subject: m.subject ?? '',
          body: m.body,
        });
      } catch {
        skipped++;
      }
    }
    const found = workSignals({ messages, events, ownDomains, ownAddresses });
    const now = new Date().toISOString();
    const r = await storeOf(w).change((x) => ({
      scannedAt: now,
      window: { from, to },
      read: { messages: messages.length, events: events.length, skipped },
      ownDomains,
      signals: mergeScan(x.signals, found, now),
    }));
    await recordAudit(req, w, dataConfig, {
      event: 'work_signals.scanned',
      result: 'succeeded',
      target: { kind: 'workspace', id: w.workspaceId },
      detail: { from, to, messages: messages.length, events: events.length, proposals: found.length },
    });
    return json(200, r);
  });

  router.post('/workspaces/:workspaceId/work-signals/:signalId/decision', async (req: ApiRequest) => {
    const w = await requireOwnedWorkspace(req, workspaceStore);
    await requirePermission(req, w, 'author', dataConfig, { action: 'confirm what XO noticed in mail and calendars' });
    const body = await req.json<Record<string, unknown>>();
    if (!body.ok) throw body.error;
    const b = body.value ?? {};
    const decision = b['decision'];
    if (decision !== 'accept' && decision !== 'dismiss' && decision !== 'reopen') bad('"decision" is accept, dismiss or reopen');
    const note = b['note'];
    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) bad('"note" is text of at most 500 characters');
    const signalId = req.params['signalId'] ?? '';
    const by = callerIdentityId(req);
    const at = new Date().toISOString();
    let found = false;
    const r = await storeOf(w).change((x) => ({
      ...x,
      signals: x.signals.map((s) => {
        if (s.signalId !== signalId) return s;
        found = true;
        const { decidedBy: _b, decidedAt: _a, note: _n, ...rest } = s;
        return decision === 'reopen'
          ? { ...rest, status: 'proposed' as const }
          : {
              ...rest,
              status: decision === 'accept' ? ('accepted' as const) : ('dismissed' as const),
              decidedBy: by,
              decidedAt: at,
              ...(typeof note === 'string' && note.trim() !== '' ? { note: note.trim() } : {}),
            };
      }),
    }));
    if (!found) throw new NotFoundError('no such proposal');
    const s = r.signals.find((x) => x.signalId === signalId)!;
    await recordAudit(req, w, dataConfig, {
      event: 'work_signals.decided',
      result: 'succeeded',
      target: { kind: 'work_signal', id: signalId, label: s.kind },
      detail: { decision, kind: s.kind },
    });
    return json(200, { signal: s });
  });
}
