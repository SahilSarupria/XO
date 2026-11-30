# ADR 0063: plans, quotas and metering per organization (P-3)

- Status: accepted
- Date: 2026-11-30

## Decision

1. **Plans are configuration.** `apps/api/config/plans.json`, or the file `XO_PLANS_FILE` names (`xo.plans.v1`), lists each
   plan's name, price (`null` = free) and limits (`null` = unlimited):
   - runs a month;
   - model calls a month;
   - storage bytes;
   - connected sources;
   - members.

   The default plan must be free. A malformed file stops the instance, naming the problem. An organization holds a plan id;
   without one it has the default.

   Limits apply only on a hosted, metered instance, which names its plans file. Without `XO_PLANS_FILE`, an instance
   (self-hosted, or a dedicated one a customer pays for) has one plan without limits, and the meters still count.

2. **Meters are counted where the thing happens, before it happens,** per calendar month (UTC), in
   `_orgs/<orgId>/meter/<YYYY-MM>.json`:
   - **runs** are counted when a generated-workflow run is requested, next to its `generated-workflow.run.requested` audit event,
     so the two reconcile;
   - **model calls** are counted when a governed call (model steps, rule reading, need matching) is reserved, before the model
     is asked, so a refused call never reaches it.
3. **Gauges are measured when something would add to them:**
   - **storage:** the files of the organization's workspaces and its own directory, at every way bytes become a source (upload,
     import, attachment, connection sync). A sync counts a refused file as `over_plan_storage` and carries on.
   - **connected sources:** active connections, at a new connection;
   - **members:** at every way of joining (added, through a workspace, through an invite).
4. **A refusal is 402 `XO_QUOTA_EXCEEDED` in plain words.** It says what the plan allows, what is used, and that an owner can
   move to a larger plan (`context.upgrade` names the route). The instance audit records one `quota.exceeded` event with ids,
   the limit's name and its numbers.
5. **Billing is a port** (`BillingProvider`). `FakeBilling` (HMAC-signed webhooks) is for tests; the provider is chosen in wave
   T. Changing plans works like this:
   - an owner moving to a free plan takes effect at once;
   - moving to a paid plan returns a checkout URL, and the plan changes only when the provider's signed event arrives at
     `POST /billing/webhook`;
   - without a provider, paid plans cannot be chosen (412).

## Proof

`apps/api/test/plans-and-metering.test.ts`:

- **Runs:** a refusal at the third run of a two-run plan. The meter equals the number of audited run requests, and the refusal
  is audited.
- **Storage, sources, members:** refusals for storage, a second connection, and a third member by each way of joining.
- **Model calls:** the refused call never reaches the model, and the meter equals the calls the route's audit counts.
- **Billing:** a paid plan changes only on a genuinely signed event; unsigned events are refused; and without billing a paid
  plan cannot be chosen.
- **Configuration:** a malformed plans file is refused.

## Consequences

- Studio's usage and upgrade screens belong to Studio (S1). The API they need is here (`/organizations/{id}/usage`, `/plans`).
- Model use is metered in calls, not tokens. XO decides a call before it is made, while tokens are only known after.
- Workspaces from before organizations are not metered.
