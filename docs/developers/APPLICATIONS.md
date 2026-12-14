# Applications: your system and XO

An application is your own system attached to a workspace. XO reads its manifest (what it keeps, offers and sends), may call the
operations it offers (each checked once before use), and gives it a key of its own for `/apps/v1`.

## Attaching

A manager attaches it: `POST /workspaces/{id}/applications` with its API address and key. XO fetches and checks the manifest. A
changed manifest later (`POST /apps/v1/changed`) is kept as a proposed upgrade; a manager applies it by its digest, and any operation
it changes is checked again before XO uses it. `POST …/applications/{applicationId}/key` gives the application its key (the old one
stops working).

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
