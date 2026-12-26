/** ADR 0124 — the comparisons that wait for somebody: ready to take over, or two results of which a person says who was right. */
import { constructedWorkflowsStore } from '../routes/constructed-workflow-routes.js';
import { flowNow, listSides, standingOf, type SideBySide, type Where } from './service.js';

export interface Waiting {
  readonly ready: readonly string[];
  readonly toSay: readonly string[];
}
export async function openSides(c: Where): Promise<{ side: SideBySide; name: string; ready: boolean; toSay: number }[]> {
  const open = (await listSides(c)).filter((s) => s.ended === undefined);
  if (open.length === 0) return [];
  const flows = await constructedWorkflowsStore(c.workspace, c.dataConfig).list();
  return open.flatMap((side) => {
    const wf = flowNow(side, flows);
    if (wf === undefined) return [];
    const st = standingOf(side, wf);
    return [{ side, name: wf.name, ready: st.ready, toSay: st.toSay }];
  });
}
export async function sidesFor(c: Where): Promise<Waiting> {
  const all = await openSides(c);
  return { ready: all.filter((x) => x.ready).map((x) => x.name), toSay: all.filter((x) => x.toSay > 0).map((x) => x.name) };
}
