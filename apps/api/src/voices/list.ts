/**
 * ADR 0181 — what people said, as a list like any other for the rest of XO: a line for each thing said, with what it is about and how it was meant. So pictures,
 * watches, letters and jobs work on it ("tell me when five in a week complain about the wait"). Written when somebody is about to look, and only after a change.
 */
import { csv } from '@xo/list-work';
import { dayOf } from '@xo/voices';
import { openWorkspaceAuditLog } from '../audit/workspace-audit-log.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import { storeSourceBytes } from '../sources/ingest.js';
import { inferMediaType } from '../sources/source.js';
import { plain } from '../tracks/list.js';
import type { Where } from '../ways/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import { allPiles, changePile, inUse, type KeptPile } from './store.js';
import { readPile, voicesBy } from './view.js';

type Place = Pick<Where, 'workspace' | 'dataConfig'>;
export const LISTED = ' by what it is about.csv';
const MEANT = { good: 'Praise', bad: 'Complaint', wish: 'Wish', ask: 'Question', plain: 'Mention' } as const;
export function rowsOfPile(r: KeptPile): { readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] } {
  const by = voicesBy(r);
  const w = readPile(r);
  const name = new Map(w.groups.map((g) => [g.id, g.name]));
  const extra = [...new Set(r.voices.flatMap((v) => Object.keys(v.rest ?? {})))].slice(0, 8);
  const [who, mail, mark] = [r.voices.some((v) => v.who !== undefined), r.voices.some((v) => v.mail !== undefined), r.voices.some((v) => v.mark !== undefined)];
  const own = new Set(['Day', 'Who', 'Email', 'Mark', 'Words', 'About', 'Meant as'].map((x) => x.toLowerCase()));
  return {
    head: ['Day', ...(who ? ['Who'] : []), ...(mail ? ['Email'] : []), ...(mark ? ['Mark'] : []), 'Words', 'About', 'Meant as', ...extra.map((x) => (own.has(x.toLowerCase()) ? `${x} (list)` : x))],
    rows: w.said.map((s) => {
      const v = by.get(s.voice)!;
      return [dayOf(v) ?? '', ...(who ? [v.who ?? ''] : []), ...(mail ? [v.mail ?? ''] : []), ...(mark ? [v.mark === undefined ? '' : String(Math.round((v.mark.value / v.mark.of) * 50) / 10)] : []),
        v.text.slice(s.from, s.to).replace(/\s+/g, ' '), s.group === undefined ? 'Not sorted' : name.get(s.group)!, MEANT[s.tone], ...extra.map((x) => v.rest?.[x] ?? '')];
    }),
  };
} // prettier-ignore
const busy = new Map<string, Promise<unknown>>();
async function write(c: Place, r: KeptPile): Promise<void> {
  const t = rowsOfPile(r);
  if (t.rows.length === 0) return;
  const s = await storeSourceBytes(
    {
      workspace: c.workspace,
      dataConfig: c.dataConfig,
      identityId: r.by,
      audit: async (entry) => {
        await openWorkspaceAuditLog(c.workspace, c.dataConfig).append({ ...entry, actor: { identityId: `voices:${r.pileId}`, kind: 'system' } });
      },
    },
    `${plain(r.name)}${LISTED}`,
    '.csv',
    inferMediaType('.csv', undefined),
    new TextEncoder().encode(csv(t.head, t.rows)),
    { kind: 'list-work', jobId: r.pileId, sourceId: r.listed?.sourceId ?? r.pileId, series: `v:${r.pileId}`, as: `ds_${r.pileId.slice(3, 15)}` },
  );
  const before = r.listed?.sourceId;
  await changePile(c, r.pileId, (x) => ({ ...x, listed: { at: r.changed, sourceId: s.sourceId } }));
  if (before !== undefined && before !== s.sourceId) await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).delete(before);
} // prettier-ignore
export async function pileListsUpToDate(c: Place): Promise<boolean> {
  const stale = (await allPiles(c)).filter((r) => inUse(r) && r.listed?.at !== r.changed);
  for (const r of stale) {
    const key = `${c.workspace.workspaceId}:${r.pileId}`;
    const p = (busy.get(key) ?? Promise.resolve()).then(
      () => write(c, r),
      () => write(c, r),
    );
    const mine = p.catch(() => undefined).finally(() => (busy.get(key) === mine ? busy.delete(key) : undefined));
    busy.set(key, mine);
    await p;
  }
  return stale.length > 0;
}
/** The list goes with the pile. */
export async function dropPileList(c: Place, r: KeptPile): Promise<void> {
  if (r.listed !== undefined) await new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig)).delete(r.listed.sourceId);
}
