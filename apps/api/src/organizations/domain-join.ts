/** ADR 0077: the session layer's view of verified company domains, over the instance's claims and organizations. */
import type { DomainJoin } from '../auth/session/service.js';
import { checkGauge, QuotaExceededError, type PlansContext } from '../plans/plans.js';
import { domainClaimsFor, joinFor } from './domains.js';
import { organizationStoreFor, orgRoleOf } from './organization.js';
import { linkProvisionedUser, provisionedUserFor } from './scim-store.js';

/**
 * V11: joining by company domain respects the plan's member limit, like an invitation does. A person past the limit is not added;
 * `join` says so, and a person who would have been created only to join is told why instead of being signed in to nothing.
 */
export function companyDomainJoin(dataRootDir: string, plans: Pick<PlansContext, 'plansFile'> = {}): DomainJoin {
  const ctx: PlansContext = { dataRootDir, ...plans };
  return {
    async orgFor(a) {
      const claim = joinFor(await domainClaimsFor(dataRootDir).list(), a);
      if (claim === undefined) return undefined;
      const org = await organizationStoreFor(dataRootDir).get(claim.orgId);
      // an organization being deleted takes no one in
      if (org === undefined || org.deletion !== undefined) return undefined;
      // S8: with provisioning on, the directory decides: only a provisioned, active user joins by the domain
      const provisioned = await provisionedUserFor(dataRootDir, claim.orgId, a.email!);
      if (provisioned === null) return undefined;
      return provisioned === undefined ? { orgId: claim.orgId } : { orgId: claim.orgId, scimUserId: provisioned.id };
    },
    async room(orgId) {
      const org = await organizationStoreFor(dataRootDir).get(orgId);
      if (org === undefined) return { ok: false, reason: 'the organization is not available' };
      try {
        await checkGauge(ctx, org, 'members', org.members.length, 1);
        return { ok: true };
      } catch (e) {
        if (e instanceof QuotaExceededError)
          return { ok: false, reason: `${org.name} has used every seat on its plan; ask an owner to add a seat or remove a member` };
        throw e;
      }
    },
    async join(identityId, orgId, via) {
      // S8: the provisioned user learns which identity they are, so the directory's later changes reach the right member
      if (via?.scimUserId !== undefined) await linkProvisionedUser(dataRootDir, orgId, via.scimUserId, identityId);
      let added = false;
      let full: string | undefined;
      await organizationStoreFor(dataRootDir).update(orgId, async (o) => {
        if (orgRoleOf(o, identityId) !== undefined) return o;
        try {
          await checkGauge(ctx, o, 'members', o.members.length, 1);
        } catch (e) {
          if (!(e instanceof QuotaExceededError)) throw e;
          full = `${o.name} has used every seat on its plan; ask an owner to add a seat or remove a member`;
          return o;
        }
        added = true;
        return {
          ...o,
          members: [
            ...o.members,
            {
              identityId,
              role: 'member',
              addedBy: via?.scimUserId !== undefined ? 'scim' : 'company-domain',
              addedAt: new Date().toISOString(),
            },
          ],
        };
      });
      return full !== undefined ? { joined: false, reason: full } : { joined: added };
    },
  };
}
