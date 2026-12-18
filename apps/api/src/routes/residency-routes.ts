/**
 * S5 — `GET /instance/residency`: where this instance runs (declared, and verified against its cloud or attested), and every outside
 * service it is configured to use, with what it sends there, where that service processes it and how XO knows. Any signed-in person
 * may read it (a customer's compliance review needs it); it holds no secret and no address beyond a service's host name.
 */
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json } from '../http/types.js';
import { instanceLocation, residencyReport } from '../residency/residency.js';

export function registerResidencyRoutes(router: Router, env: Readonly<Record<string, string | undefined>>): void {
  router.get('/instance/residency', async () => {
    try {
      return json(200, residencyReport(env, await instanceLocation()), { 'cache-control': 'no-store' });
    } catch (e) {
      return errorToResponse(e);
    }
  });
}
