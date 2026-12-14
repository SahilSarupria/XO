# Subscribing to XO's events (D4)

A workspace manager can point an HTTPS endpoint at XO's own events, so another system learns the moment a run ends, an
approval is waiting, a person decides, or a rule blocks something, without polling.

## Event types

| Type                                    | When                                                                                  | `data`                                                                                |
| --------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `run.started`                           | A workflow run starts (before its first step)                                         | `workflowId`, `runId`                                                                 |
| `run.finished`                          | A run reaches an end state                                                            | `workflowId`, `runId`, `state` (completed, failed, escalated, cancelled, compensated) |
| `approval.requested`                    | A run waits for a person to approve a step                                            | `workflowId`, `runId`, `approvalId`, `step`                                           |
| `approval.decided`                      | A person approved or rejected a step or task                                          | `target`, `result`                                                                    |
| `question.asked`                        | XO asked a person for information it needs                                            | `target`                                                                              |
| `rule.blocked`                          | A rule, an emergency stop or a daily limit refused to start a run or apply a decision | `target`, reason code                                                                 |
| `source.synced`                         | A source or connection finished syncing                                               | `target`, counts                                                                      |
| `message.bounced`                       | A message XO sent came back undelivered                                               | counts                                                                                |
| `case.opened`                           | Follow-up cases were opened on a ledger                                               | `target`, counts                                                                      |
| `workflows.paused`, `workflows.resumed` | Every workflow in the workspace was paused or resumed                                 |                                                                                       |

`GET /workspaces/{id}/event-types` lists them. Payloads are ids, states and counts only, never a name, an address, a value read
from a document or a model's answer: read those through the API with your own credentials.

## Delivery

Each event is a `POST` of `{ id, type, createdAt, workspaceId, data }`, signed the
[Standard Webhooks](https://www.standardwebhooks.com/) way, so any Standard Webhooks or Svix library verifies it:

```
webhook-id: evt_…
webhook-timestamp: <unix seconds>
webhook-signature: v1,<base64 HMAC-SHA256(key, "<webhook-id>.<webhook-timestamp>.<raw body>")>
```

The key is the base64 after `whsec_` in the secret XO answers once when you subscribe. Reject a timestamp more than 5 minutes
from now. After a rotation (`POST …/rotate-secret`) the header carries two signatures, separated by a space, for 24 hours:
accept either.

- A 2xx answer within 10 seconds is a delivery. Anything else, a redirect included, is retried after 30 s, 2 min, 10 min, 1 h,
  6 h and 24 h, then given up and recorded.
- Events reach one subscription in order: a failing event holds the ones after it until it is delivered or given up.
- Three events given up in a row, or a `410 Gone` answer, disable the subscription (`disabledReason`). Re-enable it with
  `PATCH … { "enabled": true }`.
- Delivery is at least once: dedupe by `id`. An event that can be produced twice (a run seen ending twice) keeps its id.
- `GET …/deliveries` shows each attempt (status, time, outcome, never a response body); `POST …/redeliver { eventId }` sends one
  again (events are kept 7 days); `POST …/test` sends a `ping`.

The address is resolved and checked against private networks on every delivery. Plain `http` is accepted only where the
instance sets `XO_ALLOW_PRIVATE_SYSTEMS=true` (development). Secrets are sealed with `XO_CREDENTIALS_KEY`.

## Where it lives

`apps/api/src/events/outbound.ts`: the outbox under `<data>/<workspace>/state/events/`, written only while the workspace has a
subscription. The scheduler's tick delivers what is due and sweeps the outbox; an event is also delivered moments after it is
produced by the process that produced it. One deliverer per subscription across processes (a lock file).
