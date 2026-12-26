/**
 * P-3 —
 *   GET  /plans                              the plans, their prices and limits (any signed-in person; the website reads the same file)
 *   GET  /organizations/:orgId/usage         the plan, this month's meters, the gauges and the limits (any member)
 *   POST /organizations/:orgId/plan          { plan } owner: a free plan now; a paid one returns where to pay (202)
 *   POST /billing/webhook                    the provider's signed event changes the plan (public; refused unless genuine); a payment
 *                                            is invoiced (O5: a GST tax invoice, once per payment)
 *   GET|PUT /organizations/:orgId/billing-details   who invoices are made out to (any member reads; an owner sets)
 *   GET  /organizations/:orgId/invoices      the organisation's invoices (owner or admin)
 *   GET  /organizations/:orgId/invoices/:invoiceId  one invoice (`?format=html` for the printable page)
 */
import { AuthError, ErrorCode, NotFoundError, XoError } from '@xo/errors';
import { errorToResponse } from '../../http/error-mapping.js';
import type { Router } from '../../http/router.js';
import { json, type ApiRequest, type ApiResponse } from '../../http/types.js';
import { isValidOrgId, organizationStoreFor, orgRoleOf } from '../../organizations/organization.js';
import { organizationAuditLog } from '../../routes/organization-routes.js';
import type { WorkspaceDataConfig } from '../../workspace/workspace-context.js';
import type { WorkspaceStore } from '../../workspace/workspace.js';
import type { BillingProvider } from '../billing.js';
import { organizationGauges } from '../enforce.js';
import { loadPlans, METERS, monthlyUsage, planIdOf } from '../plans.js';
import { comesTo, workDone } from '../../work-done/service.js';
import { loadPrices, money, sumUsage, workspaceModelUsage, type UsageLine } from '../model-usage.js';
import { chargeFor, getInvoice, GST_STATES, invoiceHtml, issueInvoice, listInvoices, supplierFromEnv, validGstin } from './invoices.js';

export const BILLING_PUBLIC_PATHS: readonly string[] = ['/billing/webhook'];

export function registerPlanRoutes(
  router: Router,
  dataConfig: WorkspaceDataConfig,
  billing: BillingProvider | undefined,
  workspaceStore?: WorkspaceStore,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const orgs = organizationStoreFor(dataConfig.dataRootDir);
  const guarded =
    (h: (req: ApiRequest) => Promise<ApiResponse>) =>
    async (req: ApiRequest): Promise<ApiResponse> => {
      try {
        return await h(req);
      } catch (e) {
        return errorToResponse(e);
      }
    };
  async function memberOf(req: ApiRequest) {
    const id = req.params['orgId'] ?? '';
    const org = isValidOrgId(id) ? await orgs.get(id) : undefined;
    const role = org === undefined || req.identity === undefined ? undefined : orgRoleOf(org, req.identity.identityId);
    if (org === undefined || role === undefined) throw new NotFoundError(`organization "${id}"`);
    return { org, role };
  }

  router.get(
    '/plans',
    guarded(async () => {
      const plans = await loadPlans(dataConfig);
      return json(200, { default: plans.default, plans: plans.plans, billing: billing === undefined ? 'not configured' : billing.name });
    }),
  );

  router.get(
    '/organizations/:orgId/usage',
    guarded(async (req) => {
      const { org } = await memberOf(req);
      const plans = await loadPlans(dataConfig);
      const planId = planIdOf(org, plans);
      const m = await monthlyUsage(dataConfig.dataRootDir, org.orgId);
      const g = await organizationGauges(dataConfig, org);
      const used = { runsPerMonth: m.runsPerMonth, modelCallsPerMonth: m.modelCallsPerMonth, ...g };
      const limits = plans.plans[planId]!.limits;
      // O6: what model use cost this month, in tokens and money, across the organisation's workspaces
      const records = (await dataConfig.listOrgWorkspaces?.(org.orgId)) ?? [];
      const months = await Promise.all(records.map((w) => workspaceModelUsage(dataConfig, w.workspaceId, m.month)));
      const prices = await loadPrices();
      const models = sumUsage(months, m.month, prices.currency);
      // ADR 0135: finished pieces of work across the organisation, and what they come to where the plan charges by them
      const done = await Promise.all(
        records.map(async (w) => ({
          workspaceId: w.workspaceId,
          pieces: (await workDone({ workspace: w, dataConfig, env }, m.month)).total,
        })),
      );
      const pieces = done.reduce((n, x) => n + x.pieces, 0);
      const terms = plans.plans[planId]!.work;
      return json(200, {
        workDone: {
          pieces,
          byWorkspace: done,
          ...(terms !== undefined ? { terms, comesTo: comesTo(pieces, terms), currency: terms.currency } : {}),
        },
        plan: planId,
        planName: plans.plans[planId]!.name,
        month: m.month,
        meters: METERS.map((k) => ({ limit: k, used: used[k], allowed: limits[k] })),
        modelUsage: {
          currency: models.currency,
          calls: models.total.calls,
          inputTokens: models.total.inputTokens,
          outputTokens: models.total.outputTokens,
          cost: money(models.total.costMicros),
          ...(models.total.unpriced !== undefined ? { unpricedCalls: models.total.unpriced } : {}),
          byWorkspace: records.map((w, i) => ({
            workspaceId: w.workspaceId,
            calls: months[i]!.total.calls,
            cost: money(months[i]!.total.costMicros),
          })),
        },
      });
    }),
  );

  // O6: one workspace's model use this month (or `?month=YYYY-MM`): by model, by purpose and by run, in tokens and money
  router.get(
    '/workspaces/:workspaceId/model-usage',
    guarded(async (req) => {
      const { requireOwnedWorkspace, requirePermission } = await import('../../workspace/workspace-context.js');
      if (workspaceStore === undefined) throw new NotFoundError('route');
      const w = await requireOwnedWorkspace(req, workspaceStore);
      await requirePermission(req, w, 'read', dataConfig);
      const month = req.query.get('month') ?? new Date().toISOString().slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"month" is YYYY-MM');
      const u = await workspaceModelUsage(dataConfig, w.workspaceId, month);
      const view = (l: UsageLine) => ({
        calls: l.calls,
        inputTokens: l.inputTokens,
        outputTokens: l.outputTokens,
        cost: money(l.costMicros),
        ...(l.unpriced !== undefined ? { unpricedCalls: l.unpriced } : {}),
      });
      const map = (r: Readonly<Record<string, UsageLine>>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, view(v)]));
      return json(200, {
        month,
        currency: u.currency,
        total: view(u.total),
        byModel: map(u.byModel),
        byPurpose: map(u.byPurpose),
        byRun: map(u.byRun),
      });
    }),
  );

  router.post(
    '/organizations/:orgId/plan',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      if (role !== 'owner') throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only an owner can change the plan');
      const b = await req.json<{ plan?: unknown }>();
      if (!b.ok) throw b.error;
      const plans = await loadPlans(dataConfig);
      const planId = b.value.plan;
      if (typeof planId !== 'string' || plans.plans[planId] === undefined)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, `"plan" must be one of: ${Object.keys(plans.plans).join(', ')}`);
      const plan = plans.plans[planId]!;
      if (plan.price === null) {
        await orgs.update(org.orgId, (o) => ({ ...o, plan: planId }));
        await organizationAuditLog(dataConfig, org.orgId).append({
          event: 'organization.plan_changed',
          result: 'succeeded',
          actor: { identityId: req.identity!.identityId, kind: 'user', role },
          target: { kind: 'organization', id: org.orgId },
          detail: { plan: planId, through: 'owner' },
        });
        return json(200, { plan: planId });
      }
      if (billing === undefined)
        throw new XoError(ErrorCode.PRECONDITION_FAILED, 'paid plans are not available on this instance: billing is not set up');
      // O5: the price for one month, with GST in rupees (an export in another currency is zero-rated)
      const c = await billing.checkout({
        orgId: org.orgId,
        planId,
        amount: chargeFor(plan.price),
        currency: plan.price.currency,
        description: `XO ${plan.name} plan, one month`,
        ...(org.billing?.email !== undefined ? { email: org.billing.email } : {}),
      });
      // nothing changes until the provider confirms the payment
      return json(202, { checkoutUrl: c.url, reference: c.reference, plan: planId, current: planIdOf(org, plans) });
    }),
  );

  router.post(
    '/billing/webhook',
    guarded(async (req) => {
      if (billing === undefined) throw new NotFoundError('route');
      const raw = await req.rawBody();
      const e = await billing.verify(new Uint8Array(raw), req.headers as Readonly<Record<string, string | undefined>>);
      if (e === undefined) throw new AuthError(ErrorCode.AUTH_TOKEN_INVALID, 'not a genuine billing event');
      const plans = await loadPlans(dataConfig);
      const org = isValidOrgId(e.orgId) ? await orgs.get(e.orgId) : undefined;
      if (org === undefined || plans.plans[e.planId] === undefined) return json(200, { ignored: true });
      const next = e.status === 'active' ? e.planId : plans.default;
      await orgs.update(org.orgId, (o) => ({ ...o, plan: next }));
      await organizationAuditLog(dataConfig, org.orgId).append({
        event: 'organization.plan_changed',
        result: 'succeeded',
        actor: { identityId: `billing:${billing.name}`, kind: 'system' },
        target: { kind: 'organization', id: org.orgId },
        detail: { plan: next, through: 'billing', status: e.status },
      });
      // O5: a payment is invoiced, once (a repeated delivery finds the invoice already issued)
      let invoice: string | undefined;
      if (e.status === 'active' && e.paid !== undefined) {
        const supplier = supplierFromEnv(env);
        if (supplier === undefined) {
          await organizationAuditLog(dataConfig, org.orgId).append({
            event: 'organization.invoice_not_issued',
            result: 'failed',
            actor: { identityId: `billing:${billing.name}`, kind: 'system' },
            target: { kind: 'organization', id: org.orgId },
            detail: { reason: 'supplier_not_configured' },
          });
        } else {
          const r = await issueInvoice(dataConfig.dataRootDir, supplier, {
            orgId: org.orgId,
            planId: e.planId,
            planName: plans.plans[e.planId]!.name,
            paymentId: e.paid.paymentId,
            reference: e.reference,
            amount: e.paid.amount,
            currency: e.paid.currency,
            recipient: org.billing ?? { legalName: org.name },
          });
          invoice = r.invoice.invoiceId;
          if (r.issued)
            await organizationAuditLog(dataConfig, org.orgId).append({
              event: 'organization.invoice_issued',
              result: 'succeeded',
              actor: { identityId: `billing:${billing.name}`, kind: 'system' },
              target: { kind: 'organization', id: org.orgId },
              detail: { invoiceId: r.invoice.invoiceId, total: r.invoice.total },
            });
        }
      }
      return json(200, { plan: next, ...(invoice !== undefined ? { invoice } : {}) });
    }),
  );

  router.get(
    '/organizations/:orgId/billing-details',
    guarded(async (req) => {
      const { org } = await memberOf(req);
      return json(200, { billing: org.billing ?? null });
    }),
  );

  router.put(
    '/organizations/:orgId/billing-details',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      if (role !== 'owner') throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'only an owner can change the billing details');
      const b = await req.json<Record<string, unknown>>();
      if (!b.ok) throw b.error;
      const v = b.value ?? {};
      const str = (k: string, max: number, required: boolean): string | undefined => {
        const x = v[k];
        if (x === undefined || x === null || x === '') {
          if (required) throw new XoError(ErrorCode.INVALID_ARGUMENT, `"${k}" is required`);
          return undefined;
        }
        if (typeof x !== 'string' || x.trim().length > max)
          throw new XoError(ErrorCode.INVALID_ARGUMENT, `"${k}" is at most ${max} characters`);
        return x.trim();
      };
      const legalName = str('legalName', 200, true)!;
      const address = str('address', 500, true)!;
      const gstin = str('gstin', 15, false)?.toUpperCase();
      const email = str('email', 254, false);
      if (gstin !== undefined && !validGstin(gstin)) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"gstin" is not a valid GSTIN');
      const stateCode = str('stateCode', 2, gstin === undefined) ?? gstin!.slice(0, 2);
      if (GST_STATES[stateCode] === undefined) throw new XoError(ErrorCode.INVALID_ARGUMENT, '"stateCode" is a two-digit GST state code');
      if (gstin !== undefined && gstin.slice(0, 2) !== stateCode)
        throw new XoError(ErrorCode.INVALID_ARGUMENT, 'the GSTIN is registered in another state than "stateCode"');
      if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        throw new XoError(ErrorCode.INVALID_ARGUMENT, '"email" is not an address');
      const billing = {
        legalName,
        address,
        stateCode,
        ...(gstin !== undefined ? { gstin } : {}),
        ...(email !== undefined ? { email } : {}),
      };
      await orgs.update(org.orgId, (o) => ({ ...o, billing }));
      await organizationAuditLog(dataConfig, org.orgId).append({
        event: 'organization.billing_details_changed',
        result: 'succeeded',
        actor: { identityId: req.identity!.identityId, kind: 'user', role },
        target: { kind: 'organization', id: org.orgId },
        detail: { registered: gstin !== undefined, stateCode },
      });
      return json(200, { billing });
    }),
  );

  router.get(
    '/organizations/:orgId/invoices',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      if (role !== 'owner' && role !== 'admin')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'invoices are for owners and admins');
      return json(200, { invoices: await listInvoices(dataConfig.dataRootDir, org.orgId) });
    }),
  );

  router.get(
    '/organizations/:orgId/invoices/:invoiceId',
    guarded(async (req) => {
      const { org, role } = await memberOf(req);
      if (role !== 'owner' && role !== 'admin')
        throw new XoError(ErrorCode.RUNTIME_PERMISSION_DENIED, 'invoices are for owners and admins');
      const inv = await getInvoice(dataConfig.dataRootDir, org.orgId, req.params['invoiceId'] ?? '');
      if (inv === undefined) throw new NotFoundError(`invoice "${req.params['invoiceId'] ?? ''}"`);
      if (req.query.get('format') === 'html')
        return {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
          body: invoiceHtml(inv),
        };
      return json(200, { invoice: inv });
    }),
  );
}
