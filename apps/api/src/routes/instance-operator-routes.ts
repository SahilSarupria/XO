/**
 * S8 — changing the instance's operators without restarting it (`apps/api/src/instance/operators.ts` says who they are).
 *
 *   GET    /instance/operators               every operator, with where each is named
 *   POST   /instance/operators               { identityId } adds one
 *   DELETE /instance/operators/{identityId}  removes one added through the API
 *
 * Only an operator reaches these; anyone else is told nothing is here (404), as on every `/instance` route. Adding and removing
 * need a recent sign-in (step-up), and each is recorded in the instance audit before it takes effect (an audit outage refuses it)
 * and again once done. Operators named in `XO_INSTANCE_OPERATORS` are changed by changing the setting, never here, and the last
 * operator cannot be removed.
 */
import { actorFromPrincipal } from '@xo/audit';
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { newCorrelationId, type AuditService } from '../audit/audit-service.js';
import { requireRecentSignIn } from '../auth/step-up.js';
import { errorToResponse } from '../http/error-mapping.js';
import type { Router } from '../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../http/types.js';
import {
  MAX_ADDED_OPERATORS,
  OPERATOR_ID,
  instanceOperatorStore,
  isInstanceOperator,
  listInstanceOperators,
  type OperatorEntry,
} from '../instance/operators.js';
import { instanceOperators } from '../organizations/organization.js';
import type { FailoverStatus } from '../instance/coordination.js';
import { hostname } from 'node:os';

export function registerInstanceOperatorRoutes(
  router: Router,
  deps: {
    readonly dataRootDir: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly audit: AuditService;
    /** O2: this instance's place in its failover group, when it is in one. */
    readonly failover?: () => FailoverStatus;
  },
): void {
  const { dataRootDir, env, audit } = deps;
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  const operator = async (req: ApiRequest): Promise<string> => {
    const id = req.identity?.identityId;
    if (id === undefined) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'sign in first');
    if (!(await isInstanceOperator(env, dataRootDir, id))) throw new NotFoundError('route');
    return id;
  };
  const record = async (
    req: ApiRequest,
    type: 'instance.operator.added' | 'instance.operator.removed',
    outcome: 'attempted' | 'completed',
    target: string,
    correlationId: string,
  ) => {
    const draft = {
      type,
      action: type === 'instance.operator.added' ? 'instance.operator.add' : 'instance.operator.remove',
      outcome,
      actor: actorFromPrincipal(req.principal!),
      correlationId,
      target: { kind: 'identity' as const, id: target },
    };
    if (outcome === 'attempted') await audit.requireDurable(draft);
    else await audit.finalize(draft, { correlationId });
  };

  // O2: whether this instance is alone or the active one of a failover group, and how quickly a standby takes over
  router.get(
    '/instance/availability',
    guarded(async (req) => {
      await operator(req);
      const f = deps.failover?.();
      const body =
        f === undefined
          ? { mode: 'single' as const, instance: hostname(), scheduler: env['XO_SCHEDULER'] === 'off' ? 'off' : 'on' }
          : {
              mode: 'failover' as const,
              ...f,
              takeoverWithinSeconds: Math.ceil(f.takeoverWithinMs / 1000),
              leaseSeconds: Math.round(f.leaseMs / 1000),
            };
      return json(200, body, { 'cache-control': 'no-store' });
    }),
  );

  router.get(
    '/instance/operators',
    guarded(async (req) => {
      await operator(req);
      return json(200, { operators: await listInstanceOperators(env, dataRootDir) }, { 'cache-control': 'no-store' });
    }),
  );

  router.post(
    '/instance/operators',
    guarded(async (req) => {
      const by = await operator(req);
      requireRecentSignIn(req, 'add an instance operator');
      const r = await req.json();
      if (!r.ok) throw r.error;
      const b = (r.value ?? {}) as Record<string, unknown>;
      const identityId = typeof b['identityId'] === 'string' ? b['identityId'].trim() : '';
      if (!OPERATOR_ID.test(identityId))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"identityId" must be an identity id (letters, digits and _ . : -, up to 128)');
      if (await isInstanceOperator(env, dataRootDir, identityId))
        throw new XoError(ErrorCode.ALREADY_EXISTS, 'this identity is already an instance operator');
      const correlationId = newCorrelationId();
      await record(req, 'instance.operator.added', 'attempted', identityId, correlationId);
      const added = await instanceOperatorStore(dataRootDir).change((current) => {
        if (current.some((o) => o.identityId === identityId)) return { next: current, result: undefined };
        if (current.length >= MAX_ADDED_OPERATORS)
          throw new XoError(
            ErrorCode.PRECONDITION_FAILED,
            `at most ${MAX_ADDED_OPERATORS} operators can be added here; name more in XO_INSTANCE_OPERATORS`,
          );
        const entry = { identityId, addedBy: by, addedAt: new Date().toISOString() };
        return { next: [...current, entry], result: entry };
      });
      if (added === undefined) throw new XoError(ErrorCode.ALREADY_EXISTS, 'this identity is already an instance operator');
      await record(req, 'instance.operator.added', 'completed', identityId, correlationId);
      const entry: OperatorEntry = { identityId, source: 'added', addedBy: added.addedBy, addedAt: added.addedAt };
      return json(201, { operator: entry }, { 'cache-control': 'no-store' });
    }),
  );

  router.delete(
    '/instance/operators/:identityId',
    guarded(async (req) => {
      await operator(req);
      requireRecentSignIn(req, 'remove an instance operator');
      const identityId = req.params['identityId'] ?? '';
      if (instanceOperators(env).has(identityId))
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'this operator is named in XO_INSTANCE_OPERATORS; remove them from that setting and restart the instance',
        );
      const listed = await listInstanceOperators(env, dataRootDir);
      if (!listed.some((o) => o.identityId === identityId)) throw new NotFoundError('operator');
      const correlationId = newCorrelationId();
      await record(req, 'instance.operator.removed', 'attempted', identityId, correlationId);
      const removed = await instanceOperatorStore(dataRootDir).change((current) => {
        if (!current.some((o) => o.identityId === identityId)) return { next: current, result: false };
        // the last operator stays: an instance nobody can run is refused (counted with the setting's, which only it removes)
        if (instanceOperators(env).size + current.length <= 1)
          throw new XoError(ErrorCode.PRECONDITION_FAILED, 'the last instance operator cannot be removed; add another first');
        return { next: current.filter((o) => o.identityId !== identityId), result: true };
      });
      if (!removed) throw new NotFoundError('operator');
      await record(req, 'instance.operator.removed', 'completed', identityId, correlationId);
      return json(200, { removed: identityId }, { 'cache-control': 'no-store' });
    }),
  );
}
