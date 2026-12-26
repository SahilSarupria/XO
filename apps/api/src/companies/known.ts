/** The companies this workspace deals with, as its records name them: who a paper, a row or a page is about. */
import { partyKey } from '@xo/agreements';
import { allTerms } from '../agreements/service.js';
import { connections, listAsked } from '../both-sides/service.js';
import { ledgerStore } from '../routes/ledger-routes.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Here {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
}
/** By the key two spellings of one name share; the value is the name as it was first written. */
export async function knownCompanies(c: Here): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const add = (name: string | undefined) => {
    const k = name === undefined ? '' : partyKey(name);
    if (k.length >= 3 && !out.has(k)) out.set(k, name!.trim());
  };
  const ledgers = ledgerStore(c.workspace, c.dataConfig);
  for (const d of await ledgers.list())
    for (const e of await ledgers.events(d.ledgerId)) if (e.type === 'expected.recorded') add(e.item.party);
  for (const t of await allTerms(c)) add(t.party);
  for (const a of await listAsked(c)) add(a.request.to);
  for (const x of await connections(c)) add(x.party);
  return out;
}
/** The company a row is about: the first column that holds a known one's name, and nothing else. */
export function companyIn(
  values: Readonly<Record<string, string>>,
  known: ReadonlyMap<string, string>,
): { readonly column: string; readonly name: string; readonly key: string } | undefined {
  for (const [column, v] of Object.entries(values)) {
    const key = v.length > 200 ? '' : partyKey(v);
    if (key !== '' && known.has(key)) return { column, name: v.trim(), key };
  }
  return undefined;
}
