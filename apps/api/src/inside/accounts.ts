/** ADR 0123 — whether a person's account is still on, for what they let in while it was: a sign-in ends with the account, so must this. */
import type { IdentityBindingStore } from '../auth/oidc/binding-store.interface.js';

const FOR_MS = 60_000;
/**
 * `off`: a sign-in name whose account an operator disabled. A person without any sign-in name here came another way (an access key),
 * and is judged by their place in the workspace alone. Asked at most once a minute; unreadable records let nobody in.
 */
export function accountsOn(
  bindings: Pick<IdentityBindingStore, 'list'>,
  off: (subject: string) => Promise<boolean> = async () => false,
  now: () => number = Date.now,
): (identityId: string) => Promise<boolean> {
  let read: { readonly at: number; readonly by: Promise<ReadonlyMap<string, readonly string[]> | undefined> } | undefined;
  const all = async () => {
    const r = await bindings.list();
    if (!r.ok) return undefined;
    const by = new Map<string, string[]>();
    for (const b of r.value) by.set(b.identityId, [...(by.get(b.identityId) ?? []), ...(b.revokedAt === undefined ? [b.subject] : [])]);
    return by;
  };
  return async (identityId) => {
    if (read === undefined || now() - read.at >= FOR_MS) read = { at: now(), by: all() };
    const by = await read.by;
    if (by === undefined) {
      read = undefined;
      return false;
    }
    const subjects = by.get(identityId);
    if (subjects === undefined) return true;
    for (const s of subjects) if (!(await off(s))) return true;
    return false;
  };
}
