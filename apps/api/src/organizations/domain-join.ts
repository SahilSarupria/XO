/** ADR 0077: the session layer's view of verified company domains, over the instance's claims and organizations. */
import type { DomainJoin } from '../auth/session/service.js';
import { domainClaimsFor, joinFor } from './domains.js';
import { organizationStoreFor, orgRoleOf } from './organization.js';

export function companyDomainJoin(dataRootDir: string): DomainJoin {
  return {
    async orgFor(a) {
      const claim = joinFor(await domainClaimsFor(dataRootDir).list(), a);
      if (claim === undefined) return undefined;
      const org = await organizationStoreFor(dataRootDir).get(claim.orgId);
      // an organization being deleted takes no one in
      return org === undefined || org.deletion !== undefined ? undefined : { orgId: claim.orgId };
    },
    async join(identityId, orgId) {
      await organizationStoreFor(dataRootDir).update(orgId, (o) =>
        orgRoleOf(o, identityId) !== undefined
          ? o
          : { ...o, members: [...o.members, { identityId, role: 'member', addedBy: 'company-domain', addedAt: new Date().toISOString() }] },
      );
    },
  };
}
