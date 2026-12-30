# Applications: your system and XO

An application is your own system attached to a workspace. XO reads its manifest (what it keeps, offers and sends), may call the
operations it offers (each checked once before use), and gives it a key of its own for `/apps/v1`.

## Attaching

A manager attaches it: `POST /workspaces/{id}/applications` with its API address and key. XO fetches and checks the manifest. A
changed manifest later (`POST /apps/v1/changed`) is kept as a proposed upgrade; a manager applies it by its digest, and any operation
it changes is checked again before XO uses it. `POST …/applications/{applicationId}/key` gives the application its key (the old one
stops working).

XO fetches the manifest by itself every hour, or as often as a manager sets (`PUT …/applications/{applicationId}/sync` with
`{ syncEveryMinutes }`, 15 to 1440), and at once when the application says it changed.

## Contracts of your own

Map each operation to one of XO's capability contracts where one says what it does (`GET /workspaces/{id}/capabilities` lists
them). For what none says, define a contract of your own in the manifest's `contracts` (at most 20) and name it on the operation as
`"capability": "own:<name>"`:

```json
{
  "name": "award_points",
  "family": "records",
  "object": "points",
  "verb": "award",
  "title": "Award loyalty points to a member",
  "verbs": ["award", "give"],
  "objects": ["loyalty points"],
  "changes": "write",
  "inputs": [
    { "name": "Member", "type": "string", "role": "identifier", "description": "the member who gets them" },
    { "name": "Points", "type": "number", "role": "quantity", "description": "how many" }
  ],
  "outputs": [{ "name": "Award", "type": "string", "role": "identifier", "description": "the award made" }],
  "verification": { "kind": "read_back", "using": "own:find_award", "compare": ["Points"], "receipt": "Award" },
  "undo": "own:revoke_award"
}
```

`changes` is `false` for a read, `"write"` for a change that can be changed again, `"irreversible"` for one that cannot. A change
says how XO checks it happened: a `receipt` (an output that says it did) or a `read_back` with a read (one of yours, or one of XO's)
comparing inputs. XO adds its own rules: a person approves every run, it is done once per row, and an unknown outcome goes to a
person. An own contract never moves money; map payments onto XO's payment contracts, which have limits.

XO gives each an id carrying your application's name (`records.loyalty_hub_points.award`). A manager reads it in Studio (what it
takes, gives, how it is checked and undone) and accepts it; until then nothing uses it, and its operations cannot be checked. If a
later version changes it, it waits for review again and its operations are checked again. `GET /apps/v1/me` shows each one's review.

Check a manifest before you publish it with an SDK: TypeScript (`@xo/app-sdk`), Python (`xo_app`), Java (`dev.xo.app`) or Go
(`xoapp`), all in [sdks/app](../../sdks/app/README.md). Each also has a client for `/apps/v1`.

## Asking for decisions

`POST /apps/v1/decide` with the facts, and either one `decision` by name or several. The answer carries the decision's fields, the
rules that applied, whether it was given or withheld (a fact missing, a safety rule, an organisation rule) and why, and a
`decisionId`. `GET /apps/v1/me` lists the decisions the application may ask for.

## Saying how they turned out

`POST /apps/v1/outcomes` with `{ outcomes: [{ decisionId, outcome }] }`, `outcome` being `confirmed` (a person or your system went
with it) or `corrected` (it was changed). The latest outcome stands. These, with people's approvals and overrides in XO, are each
XO's track record: `GET /workspaces/{id}/xo-quality` shows its 30-day agreement, override and abstention rates, and a 10-point drop
raises an alert.

## Starting workflows with your events

Declare an event in the manifest, subscribe an approved workflow to it (`PUT …/applications/{applicationId}/subscriptions`), and send
it with `POST /apps/v1/events`. Its fields are the run's inputs (`{event.<field>}` in wordings) and are shown in the run's record.
Every approval the workflow has still applies.

## Hearing from XO

Subscribe to XO's own events (a run finished, waiting for approval, an XO's quality dropped and more): see
[EVENT_SUBSCRIPTIONS](../EVENT_SUBSCRIPTIONS.md). Deliveries are signed (Standard Webhooks), in order, and retried for a day.
