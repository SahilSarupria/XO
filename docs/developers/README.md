# Building on XO

XO turns an organisation's documents, lists and goals into workflows that run under people's approval. Everything Studio does is an
API call, so anything you build can do it too.

- [Quickstart](QUICKSTART.md): from nothing to a workflow that runs and waits for your approval, in about 30 minutes.
- [API reference](API_REFERENCE.md): every operation, with the method that calls it in each client (generated from the API).
- [Applications](APPLICATIONS.md): your own system asks XO for decisions, reports how they turned out, and starts workflows with its
  events.
- [XO packages](PACKAGES.md): write, sign, publish, install and upgrade an XO (decision trees and safety rules) for others to use.
- Clients: `sdks/typescript` (Node 20+, no dependencies) and `sdks/python` (Python 3.9+, standard library only), and the CLI's
  `xo api` and `xo ws` commands.
- Events: [subscriptions to XO's own events](../EVENT_SUBSCRIPTIONS.md), signed as Standard Webhooks.
- A sample: `sdks/samples/reminders`, the quickstart as a short Node program.

The rules every integration lives by:

- A key belongs to a person or a service, and acts with that one's role in each workspace: what a Viewer may not do, a Viewer's key
  may not do either.
- Nothing leaves XO (an email, a change in another system) without a person's approval, given on exactly what they were shown: an
  approval names the digest of what it covers, and a change since is refused with 412.
- Errors are `{ "error": { "code", "message" } }`; rate limits are in the `RateLimit` headers ([API_RATE_LIMITS](../API_RATE_LIMITS.md)).
- Version 1 is under `/v1` and only grows; see [API_VERSIONING](../API_VERSIONING.md).
