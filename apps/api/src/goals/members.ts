/**
 * ADR 0090 — the people of a workspace a plan may tell what it found: its owner and members, each with an email address (their
 * own, or their identity when it is one). `me` is the person asking.
 */
import type { PlanMember } from '@xo/understanding';
import type { WorkspaceRecord } from '../workspace/workspace.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function planMembers(w: WorkspaceRecord, callerId: string): Promise<PlanMember[]> {
  const out: PlanMember[] = [];
  const add = (id: string, email: string | undefined, name?: string) => {
    const e = email !== undefined && EMAIL.test(email) ? email : EMAIL.test(id) ? id : undefined;
    if (e === undefined || out.some((m) => m.id === id)) return;
    out.push({ id, email: e, ...(name !== undefined ? { name } : {}), ...(id === callerId ? { me: true } : {}) });
  };
  add(w.identityId, undefined);
  for (const m of w.members ?? []) add(m.identityId, m.email, m.displayName);
  return out;
}
