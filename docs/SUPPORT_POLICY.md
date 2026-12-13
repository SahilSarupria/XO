# Support policy (M7)

## How to reach us

- **In XO**: `POST /support/requests` (Studio's Help menu uses it), with a severity, a subject and a description. You see your
  requests with `GET /support/requests`.
- **Email**: the support address on your order form (`XO_SUPPORT_EMAIL` on your instance receives every request).
- **Status**: `https://<your instance>/status` shows every component and any incident, updated as it changes.

## Severity and response times

| Severity | Meaning                                                                         | First response   | Updates                   | Hours                    |
| -------- | ------------------------------------------------------------------------------- | ---------------- | ------------------------- | ------------------------ |
| 1        | XO is down, or sends or data are at risk, for your organization                 | 30 minutes       | every hour until resolved | 24 × 7                   |
| 2        | A main feature fails and there is no workaround                                 | 2 hours          | every 4 hours             | 24 × 7                   |
| 3        | A feature fails and there is a workaround, or something is wrong but not urgent | 8 business hours | daily                     | Mon–Sat, 09:00–19:00 IST |
| 4        | A question, a request, or advice                                                | 1 business day   | as agreed                 | Mon–Sat, 09:00–19:00 IST |

The first-response target starts when the request is recorded and is shown on it (`respondBy`); operators see overdue requests
flagged. Plans may agree shorter times; this page is the floor.

## Escalation to engineering

- Severity 1 and 2 requests page engineering's on-call at once through `XO_ONCALL_WEBHOOK`. The page is signed
  (`XO_ONCALL_WEBHOOK_SECRET`) and carries the request id, severity and due time only, never your text.
- Every request is mailed to support with its severity and due time.
- If the first-response target passes, the request shows as overdue to every operator and support escalates to the engineering lead.
- A security or personal data incident follows `docs/runbooks/incident.md`, including telling your owner without delay.

## Access to your data

XO support does not see your data unless your organization's owner lets a named engineer in, for a ticket and a time of 1 to 72
hours, read-only by default; you can end it at any time, and every step is in your audit logs (`docs/runbooks/incident.md`).

Evidence: `apps/api/test/support-and-status.test.ts` (response times by severity, the signed page to on-call, mail to support,
consented support access and its end).
