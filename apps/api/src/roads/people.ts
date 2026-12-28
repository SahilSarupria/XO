/** ADR 0154 — who the people of a plan are on the lists of the workspace: their address, and what they are called in full. */
import { print } from '../whole-jobs/rows.js';
import { columnFacts, emailColumn, type PlanWorkspace } from '@xo/understanding';
import { personColumn } from '@xo/ways';
import { seeList } from '@xo/placing';
import { isBlind, rowsFor } from '../placings/work.js';

export interface Listed {
  /** The list most of them are on. */
  readonly about?: string;
  /** Each by the name the plan has for them: their row there. */
  readonly rows: ReadonlyMap<string, { readonly id: string; readonly label: string; readonly mail?: string }>;
}
/** Everybody who stands on a list of people here, by name. */
export function peopleHere(ws: PlanWorkspace, today: string): string[] {
  const out = new Set<string>();
  for (const d of ws.datasets) {
    const facts = columnFacts(d);
    if (personColumn(facts) === undefined) continue;
    if (emailColumn(facts) === undefined && !/\b(?:team|staff|people|crew|members?|employees?|volunteers?|contacts?)\b/i.test(d.label))
      continue;
    const { names } = seeList(d, today);
    if (names.length > 500) continue;
    for (const { label } of names) if (/^\p{Lu}[\p{L}'’.-]+(?:\s+[\p{L}'’.-]+){0,3}$/u.test(label.trim())) out.add(label.trim());
  }
  return [...out].slice(0, 600);
}
export async function listedFor(names: readonly string[], ws: PlanWorkspace, day: string): Promise<Listed> {
  let best: Listed = { rows: new Map() };
  for (const d of ws.datasets) {
    const facts = columnFacts(d);
    if (personColumn(facts) === undefined || emailColumn(facts) === undefined) continue;
    const rows = await rowsFor({ about: d.id, where: [] }, ws, day);
    if (isBlind(rows)) continue;
    const hit = new Map(
      names.flatMap((n) => {
        const low = n.trim().toLowerCase();
        const whole = rows.filter((r) => r.label.trim().toLowerCase() === low);
        // a first name counts where only one of them has it
        const like = whole.length > 0 ? whole : rows.filter((r) => r.label.trim().toLowerCase().split(/\s+/)[0] === low);
        const r = like.length === 1 ? like[0]! : undefined;
        return r === undefined ? [] : [[n, { id: r.id, label: r.label, ...(r.mail !== undefined ? { mail: r.mail } : {}) }] as const];
      }),
    );
    if (hit.size > best.rows.size) best = { about: d.id, rows: hit };
  }
  return best;
}
/** Those one works with: whoever stands on a list of the team, and where there is none, on the shortest list of people; each with whether they have an address. */
export async function colleagues(
  ws: PlanWorkspace,
  day: string,
  most = 60,
): Promise<readonly { readonly name: string; readonly mail: boolean }[]> {
  const lists: { readonly team: boolean; readonly all: { name: string; mail: boolean }[] }[] = [];
  for (const d of ws.datasets) {
    const facts = columnFacts(d);
    if (personColumn(facts) === undefined) continue;
    const names = peopleHere({ ...ws, datasets: [d] }, day);
    if (names.length === 0 || names.length > 200) continue;
    const listed = emailColumn(facts) === undefined ? undefined : await listedFor(names, { ...ws, datasets: [d] }, day);
    lists.push({
      team: /\b(?:team|staff|crew|colleagues?|employees?|board|committee|partners?|us)\b/i.test(d.label),
      all: names.map((name) => ({ name, mail: listed?.rows.get(name)?.mail !== undefined })),
    });
  }
  const team = lists.filter((l) => l.team);
  const from = team.length > 0 ? team : lists.sort((a, b) => a.all.length - b.all.length).slice(0, 1);
  const out = new Map<string, boolean>();
  for (const l of from) for (const p of l.all) out.set(p.name, (out.get(p.name) ?? false) || p.mail);
  return [...out].slice(0, most).map(([name, mail]) => ({ name, mail }));
}
export { print };
