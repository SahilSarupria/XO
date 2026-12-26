/**
 * D1 — the routes the API served without being in its document: the package registry, package resolution, the runtime adapter,
 * the instance's own audit log, the desktop agent's pairing, the OAuth return, and Connect. With these, every served route is
 * documented (`apps/api/test/openapi-sync.test.ts` checks all of them, not only workspace routes).
 */

import { billingPaths } from './plans/domain/openapi-billing.js';

const r = (d: string) => ({ description: d });
const std = { '401': r('Not signed in'), '403': r('Not allowed'), '404': r('Not found') };
const op = (
  summary: string,
  description: string,
  responses: Record<string, { description: string }>,
  extra: Record<string, unknown> = {},
) => ({
  summary,
  description,
  responses: { ...responses, ...std },
  ...extra,
});
const pathParam = (...names: string[]) => ({
  parameters: names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
});

/** A route kept only to say where it moved (`routes/moved-stub.ts`): it answers 400 with the replacement. */
const moved = (method: string, to: string) => ({
  summary: `Moved: use ${method} ${to}`,
  description: `Kept only to say where it moved: it answers 400 (XO_INVALID_ARGUMENT) naming ${method} ${to}. It no longer takes a client-supplied store or registry path.`,
  deprecated: true,
  responses: { '400': r('Moved: the answer names the workspace route') },
});

export const platformPaths = {
  // ---- moved: the package, registry and runtime routes are per workspace (these answer 400 naming the new route) -----
  '/packages/resolve': { post: moved('POST', '/workspaces/{workspaceId}/packages/resolve') },
  '/packages/lock': { post: moved('POST', '/workspaces/{workspaceId}/packages/lock') },
  '/packages/{name}/{version}/manifest': { get: moved('GET', '/workspaces/{workspaceId}/packages/{name}/{version}/manifest') },
  '/registry/packages': {
    post: moved('POST', '/workspaces/{workspaceId}/registry/packages'),
    get: moved('GET', '/workspaces/{workspaceId}/registry/packages'),
  },
  '/registry/packages/{id}': { get: moved('GET', '/workspaces/{workspaceId}/registry/packages/{id}') },
  '/registry/packages/{id}/inspect': { get: moved('GET', '/workspaces/{workspaceId}/registry/packages/{id}/inspect') },
  '/registry/search': { get: moved('GET', '/workspaces/{workspaceId}/registry/search') },
  '/registry/packages/{id}/benchmarks': {
    post: moved('POST', '/workspaces/{workspaceId}/registry/packages/{id}/benchmarks'),
    get: moved('GET', '/workspaces/{workspaceId}/registry/packages/{id}/benchmarks'),
  },
  '/registry/benchmarks/{benchmarkId}': { get: moved('GET', '/workspaces/{workspaceId}/registry/benchmarks/{benchmarkId}') },
  '/registry/licenses': { post: moved('POST', '/workspaces/{workspaceId}/registry/licenses') },
  '/registry/licenses/{id}': { get: moved('GET', '/workspaces/{workspaceId}/registry/licenses/{id}') },
  '/registry/ledger/{entryHash}/verify': { get: moved('GET', '/workspaces/{workspaceId}/registry/ledger/{entryHash}/verify') },
  '/runtime/context': { get: moved('GET', '/workspaces/{workspaceId}/runtime/context') },
  '/runtime/execute': { post: moved('POST', '/workspaces/{workspaceId}/runtime/execute') },

  // ---- C5: inbound webhooks per system --------------------------------------------------------------------------------------
  '/workspaces/{workspaceId}/inbound-hooks': {
    post: {
      ...op(
        'Add an inbound webhook: which system sends it, its signing secret, and the workflow it starts (manage; recent sign-in)',
        'Body `{ name, scheme, secret?, workflowId }`. `scheme` is stripe, slack, github, shopify, razorpay, svix or xo. The secret is the one the system shows for the webhook; for `xo` XO makes one and answers it once. The secret is kept sealed and never shown again. `workflowId` is a workflow XO built from a goal. Answers `{ hook, path, secret? }`: give the system the instance address followed by `path`.',
        {
          '201': r('{ hook, path, secret? }'),
          '400': r('Invalid name, scheme, secret or workflow'),
          '412': r('XO_CREDENTIALS_KEY is not set'),
        },
        pathParam('workspaceId'),
      ),
      'x-xo-permission': 'manage',
    },
    get: {
      ...op('The inbound webhooks, never their secrets (read)', '', { '200': r('{ hooks }') }, pathParam('workspaceId')),
      'x-xo-permission': 'read',
    },
  },
  '/workspaces/{workspaceId}/inbound-hooks/{hookId}': {
    delete: {
      ...op('Remove an inbound webhook (manage)', '', { '200': r('{ removed }') }, pathParam('workspaceId', 'hookId')),
      'x-xo-permission': 'manage',
    },
  },
  '/hooks/{hookId}': {
    post: {
      summary: 'A system’s delivery to an inbound webhook (C5): proved by its signature only',
      description:
        'No credential: the signature of the hook’s scheme over the exact bytes received is checked first (Stripe-Signature, X-Slack-Signature, X-Hub-Signature-256, X-Shopify-Hmac-Sha256, X-Razorpay-Signature, svix-signature, x-xo-signature). A scheme with a timestamp refuses one older than 5 minutes; an event id seen before (the provider’s id, or the body’s SHA-256) is answered 200 `{ duplicate: true }` and starts nothing. Accepted: 202 with `started` (a run id) or `queued` (RT10) or `refused` (a stop or a full day of sending). Up to 1 MB. The body is not kept.',
      security: [],
      ...pathParam('hookId'),
      responses: {
        '202': r('{ accepted, started? | queued? | refused? }'),
        '200': r('{ accepted: false, duplicate: true }: a replay'),
        '401': r('Not signed by the system this webhook expects, or too old'),
        '404': r('No such webhook'),
      },
    },
  },

  // ---- ADR 0123: XO from the assistant a person already uses ---------------------------------------------------------------
  '/me/assistant': {
    post: op(
      'What an assistant asked for when it sent the caller to Studio, and in which of their workspaces they can say yes',
      'Body `{ request }`. `known` names the assistant when it returns to an address XO knows as its maker’s; `app` is only what it calls itself. `no` is where the browser goes when the person says no.',
      {
        '200': r('{ app, host, known, own, no, workspaces: [{ workspaceId, name, on, letsIn, manages, can }] }'),
        '412': r('The request is over'),
      },
    ),
  },
  // ---- ADR 0130: who XO is, for whoever signs people in to an app --------------------------------------------------------------------
  '/plugs/client': {
    get: {
      summary: 'Who XO is, for a server that signs people in to an app (an OAuth client ID metadata document)',
      description: 'Public by its nature: the server that signs people in reads it. It names this instance’s address and nothing else.',
      security: [],
      responses: {
        '200': r('{ client_id, client_name, client_uri, redirect_uris, grant_types, response_types, token_endpoint_auth_method }'),
        '404': r('This instance has no public address'),
      },
    },
  },
  '/inside': {
    get: {
      summary: 'A page saying what the address is for; an assistant asks with POST',
      description: '',
      security: [],
      responses: { '200': r('A page (text/html)'), '405': r('Ask with POST') },
    },
    post: {
      summary: 'Where an assistant asks, as the person who signed in from it (Model Context Protocol, streamable HTTP, no session)',
      description:
        'The credential is the one from `/inside/signin/token`; without one, 401 with where to sign in. One JSON-RPC message a request: `initialize`, `ping`, `tools/list`, `tools/call`. The tools listed are the ones the person may use at this moment: their place in the workspace, the instance’s policy, their account and the workspace’s switch are looked at in every call. No tool approves anything.',
      security: [],
      responses: {
        '200': r('The JSON-RPC answer'),
        '202': r('A notification: nothing to answer'),
        '400': r('Not JSON'),
        '401': r('Sign in first'),
        '404': r('Not switched on for this instance'),
      },
    },
  },
  '/inside/about': {
    get: {
      summary: 'Who signs people in for this address (RFC 9728)',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/.well-known/oauth-protected-resource': {
    get: {
      summary: 'The same, where an assistant may look first',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/.well-known/oauth-protected-resource/inside': {
    get: {
      summary: 'The same, where an assistant may look first',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/.well-known/oauth-protected-resource/api/inside': {
    get: {
      summary: 'The same, where an assistant may look first',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/.well-known/oauth-authorization-server/inside/signin': {
    get: {
      summary: 'How to sign a person in (RFC 8414)',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/.well-known/oauth-authorization-server/api/inside/signin': {
    get: {
      summary: 'How to sign a person in (RFC 8414)',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/inside/signin/.well-known/openid-configuration': {
    get: {
      summary: 'The same, for an assistant that looks only here; no identity token is given out',
      description: '',
      security: [],
      responses: { '200': r('The metadata'), '404': r('Not switched on for this instance') },
    },
  },
  '/inside/signin/keys': {
    get: {
      summary: 'No key: XO signs no identity token',
      description: '',
      security: [],
      responses: { '200': r('{ keys: [] }') },
    },
  },
  '/inside/signin/register': {
    post: {
      summary: 'An assistant names itself and the addresses it returns to (RFC 7591)',
      description: 'Nothing is stored: the `client_id` is what it said, sealed. The addresses are https, or on the person’s own computer.',
      security: [],
      responses: {
        '201': r('{ client_id, client_name, redirect_uris, … }'),
        '400': r('What is wrong, in the words of the RFC'),
        '404': r('Not switched on for this instance'),
      },
    },
  },
  '/inside/signin/authorize': {
    get: {
      summary: 'Where an assistant sends the person: on to Studio, where they sign in and say yes or no',
      description: 'PKCE with S256 is required. An address the assistant had not named gets a page instead of a redirect.',
      security: [],
      responses: { '302': r('To Studio, or back to the assistant with the problem'), '400': r('A page saying why nothing was let in') },
    },
  },
  '/inside/signin/token': {
    post: {
      summary: 'Gives an assistant its credentials for a code, and new ones for the old',
      description:
        '`authorization_code` or `refresh_token`, as a form. An access credential lasts an hour. A refresh credential works once; one that comes again later than a minute ends the assistant’s access, because two are holding it.',
      security: [],
      responses: {
        '200': r('{ access_token, token_type, expires_in, refresh_token, scope }'),
        '400': r('invalid_grant, or what is wrong'),
        '404': r('Not switched on for this instance'),
      },
    },
  },

  // ---- O5: billing details and tax invoices (XO's own commerce, `plans/domain/openapi-billing.ts`)
  ...billingPaths,

  // ---- D4: subscriptions to XO's own events ---------------------------------------------------------------------------------
  '/workspaces/{workspaceId}/event-types': {
    get: {
      ...op(
        'The event types a subscription can name, and what each carries (read)',
        '',
        { '200': r('{ types: [{ type, meaning }], signing }') },
        pathParam('workspaceId'),
      ),
      'x-xo-permission': 'read',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions': {
    post: {
      ...op(
        'Subscribe an endpoint to XO’s own events: runs started and finished, approvals requested and decided, questions, blocks (manage; recent sign-in)',
        'Body `{ url, events, description? }`. `url` is https; `events` names types from `GET …/event-types`, or `["*"]`. Answers the subscription and its secret (`whsec_…`), shown once. Each delivery is a POST of `{ id, type, createdAt, workspaceId, data }` signed the Standard Webhooks way: headers `webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64 HMAC-SHA256 of "id.timestamp.body">`, keyed with the base64 after `whsec_`. A 2xx answer is a delivery; anything else is retried after 30 s, 2 min, 10 min, 1 h, 6 h and 24 h, then given up. Three events given up in a row, or a 410 answer, disable the subscription. Delivery is at least once and in order: dedupe by `id`. Payloads hold ids, states and counts only. Events from before the subscription are not sent.',
        {
          '201': r('{ subscription, secret }'),
          '400': r('Invalid url or events'),
          '412': r('XO_CREDENTIALS_KEY is not set, or 20 subscriptions already'),
        },
        pathParam('workspaceId'),
      ),
      'x-xo-permission': 'manage',
    },
    get: {
      ...op(
        'The event subscriptions, never their secrets; a disabled one says why (read)',
        '',
        { '200': r('{ subscriptions }') },
        pathParam('workspaceId'),
      ),
      'x-xo-permission': 'read',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions/{subscriptionId}': {
    patch: {
      ...op(
        'Change an event subscription: its types, description, address (recent sign-in) or whether it is enabled (manage)',
        'Body `{ url?, events?, description?, enabled? }`. Enabling a subscription that was disabled for failing resumes from the event after the last one given up.',
        { '200': r('{ subscription }'), '400': r('Invalid field'), '404': r('No such subscription') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'manage',
    },
    delete: {
      ...op(
        'Remove an event subscription and its delivery log (manage)',
        '',
        { '200': r('{ removed }'), '404': r('No such subscription') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'manage',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions/{subscriptionId}/rotate-secret': {
    post: {
      ...op(
        'A new signing secret, answered once; the old one keeps signing beside it for 24 hours (manage; recent sign-in)',
        'During the overlap `webhook-signature` carries two signatures separated by a space; a verifier accepts either.',
        { '200': r('{ secret, previousValidForHours }'), '404': r('No such subscription') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'manage',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions/{subscriptionId}/test': {
    post: {
      ...op(
        'Send a `ping` event now and answer what the endpoint did (manage)',
        '',
        { '200': r('{ delivery }'), '404': r('No such subscription') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'manage',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions/{subscriptionId}/deliveries': {
    get: {
      ...op(
        'The latest deliveries to a subscription, newest first: event, attempt, outcome, HTTP status, time taken (read)',
        'Query `limit` (1 to 500, default 100). Never a response body.',
        { '200': r('{ deliveries }'), '404': r('No such subscription') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'read',
    },
  },
  '/workspaces/{workspaceId}/event-subscriptions/{subscriptionId}/redeliver': {
    post: {
      ...op(
        'Send one event again now, whatever happened to it before (manage)',
        'Body `{ eventId }`. Events are kept 7 days.',
        { '200': r('{ delivery }'), '400': r('Invalid eventId'), '404': r('No such subscription or event') },
        pathParam('workspaceId', 'subscriptionId'),
      ),
      'x-xo-permission': 'manage',
    },
  },

  // ---- O6: model use in tokens and money --------------------------------------------------------------------------------
  '/workspaces/{workspaceId}/model-usage': {
    get: {
      ...op(
        'This workspace’s model use in a month: calls, tokens and cost, by model, by purpose and by run (read)',
        'Query `month` (YYYY-MM, default this month). Cost uses the operator’s price table (`config/model-prices.json` or `XO_MODEL_PRICES_FILE`, per million tokens); a model with no price is counted in `unpricedCalls` and its cost is null, never guessed. Counts only: no prompt or answer is kept. `GET /organizations/{orgId}/usage` adds the organisation’s total as `modelUsage`.',
        { '200': r('{ month, currency, total, byModel, byPurpose, byRun }'), '400': r('Invalid month') },
        pathParam('workspaceId'),
      ),
      'x-xo-permission': 'read',
    },
  },

  // ---- the instance's own audit log ------------------------------------------------------------------------------------------
  '/audit/events': {
    get: op(
      'Read the platform audit log (needs the audit.read permission)',
      'Query `afterSeq`, `limit` (max 1000), `correlationId`, `executionId`. Reading is itself audited before anything is returned. Events carry ids and counts, never content.',
      { '200': r('{ events, corruptLines }') },
    ),
  },
  '/audit/verify': {
    get: op(
      'Check the platform audit log’s hash chain and its anchors (S7; needs audit.read)',
      'Walks every line: each line’s hash over its own bytes (HMAC with `XO_AUDIT_INTEGRITY_KEY` when set) and its link to the line before it, and the external anchors when the instance has an anchor folder. A one-byte edit, a removed or moved line and a full rewrite are each named.',
      { '200': r('{ ok, records, unchained, head?, problem?: { line, seq?, reason }, anchored }') },
    ),
  },
  '/audit/purge': {
    post: op(
      'Remove platform audit events past their retention (needs audit.purge)',
      'Only events whose retention has ended are removed; the log keeps a marker of the purge, and its chain stays verifiable (S7).',
      { '200': r('{ purged, retained }') },
    ),
  },
  '/audit/workspaces/{workspaceId}/purge': {
    post: op(
      'Remove a workspace’s audit events past their retention (needs audit.purge)',
      'Body `{ dryRun? }`. For one workspace’s chained log: entries before the retention cutoff are removed and the purge is recorded in the log.',
      { '200': r('{ dryRun, removed, purgedThroughSeq, cutoff, retentionDays, recordSeq? }') },
      pathParam('workspaceId'),
    ),
  },

  // ---- the desktop agent (protocol xo.agent/1; no person's sign-in: a pairing code, then the agent's own token) ---------------
  '/agent/v1/pair': {
    post: {
      summary: 'Pair a local agent with a workspace connection, with the one-time pairing code shown in Studio',
      description: 'Answers the agent’s token, which opens exactly that one connection. A code that is not a pairing code is 400.',
      security: [],
      responses: { '201': r('{ token, … }'), '400': r('Not a pairing code'), '401': r('Unknown or used code') },
    },
  },
  '/agent/v1/manifest': {
    get: {
      summary: 'What the agent should read: its folders, the file kinds and the limits',
      description: 'Takes the agent token. A retired connection answers 410 so the agent stops.',
      security: [],
      responses: { '200': r('The manifest'), '401': r('Not this agent’s token'), '410': r('The connection was retired') },
    },
  },
  '/agent/v1/blob': {
    put: {
      summary: 'Upload one file’s bytes from the agent',
      description:
        'Header `x-xo-digest` is the SHA-256 of the body (checked). Stored once: a file already here answers 200 `{ stored: false }`. Refused while the connection is paused (412).',
      security: [],
      responses: {
        '201': r('{ digest, stored: true }'),
        '200': r('{ digest, stored: false }'),
        '400': r('The digest does not match'),
        '401': r('Not this agent’s token'),
        '412': r('The connection is paused'),
      },
    },
  },
  '/agent/v1/snapshot': {
    post: {
      summary: 'Tell XO what the agent’s folders hold now (names, sizes, digests; no content)',
      description: 'The connection syncs from it: new and changed files are read from the staged bytes. Refused while paused (412).',
      security: [],
      responses: { '200': r('What was synced'), '401': r('Not this agent’s token'), '412': r('The connection is paused') },
    },
  },

  // ---- OAuth -----------------------------------------------------------------------------------------------------------------
  '/oauth/callback': {
    get: {
      summary: 'Where a provider returns after a person allows a connection (UW-9)',
      description:
        'Query `state`, `code` (or `error`). The state is single-use and bound to the person who started it; the tokens are sealed in the workspace’s credential store and never shown. Answers a small page that closes itself.',
      security: [],
      responses: { '200': r('Connected'), '400': r('Unknown, used or expired state, or the provider refused') },
    },
  },

  // ---- Connect (C7; packages/connect/docs/HTTP_CONTRACT.md). Errors are { error: { code, message, retryable } }. ------------
  '/connect/catalog': { get: op('The kinds of source XO can connect to', '', { '200': r('{ sources }') }) },
  '/connect/capabilities': { get: op('What the caller may do through Connect', '', { '200': r('The caller’s capabilities') }) },
  '/connect/knowledge': {
    get: op(
      'Search what XO knows from the connected sources',
      'Exactly one of `q` (keyword text) or `select` (entities | relationships | claims | conflicts | documents); `limit` (integer), `asOf`.',
      { '200': r('The matches'), '400': r('Neither or both of q and select, or a limit that is not an integer') },
    ),
  },
  '/connect/knowledge/review': {
    get: op('Knowledge waiting for a person to review', 'Query `asOf`.', { '200': r('The review queue') }),
  },
  '/connect/knowledge/review/decisions': {
    post: op(
      'Record a person’s review decision',
      'Body: a review request. Only a person with review authority, on knowledge they can see.',
      { '201': r('The decision'), '400': r('Invalid request'), '409': r('Already decided') },
    ),
    get: op('Review decisions made so far', '', { '200': r('{ decisions }') }),
  },
  '/connect/dashboard': { get: op('Every connected source, its health and what it last read', '', { '200': r('The dashboard') }) },
  '/connect/sources': { get: op('The connected sources', '', { '200': r('{ sources }') }) },
  '/connect/sources/{id}': { get: op('One connected source', '', { '200': r('The source') }, pathParam('id')) },
  '/connect/local-folders/preview': {
    post: op('What connecting a local folder would read; nothing is connected', 'Body `{ root, excludedNames? }`.', {
      '200': r('The preview'),
      '400': r('Invalid request'),
      '422': r('Over a limit'),
    }),
  },
  '/connect/local-folders': {
    post: op('Connect a local folder', 'Body `{ root, includeKeys, excludedNames? }`.', {
      '201': r('The source'),
      '400': r('Invalid request'),
      '409': r('Already connected'),
      '422': r('Over a limit'),
    }),
  },
  '/connect/sources/{id}/folder': {
    get: op('The folder a source reads, with what is selected', '', { '200': r('The preview') }, pathParam('id')),
  },
  '/connect/sources/{id}/selection': {
    post: op(
      'Change which files of a source XO reads',
      'Body `{ includeKeys, excludedNames? }`.',
      { '200': r('The source'), '400': r('Invalid request') },
      pathParam('id'),
    ),
  },
  '/connect/sources/{id}/removal': {
    get: op('What removing a source would remove; nothing is removed', '', { '200': r('The removal preview') }, pathParam('id')),
  },
  '/connect/sources/{id}/items/remove': {
    post: op('Remove what was learned from some items of a source', 'Body `{ keys }`.', { '200': r('What was removed') }, pathParam('id')),
  },
  '/connect/sources/{id}/remove': {
    post: op('Remove a source and what was learned from it', '', { '200': r('What was removed') }, pathParam('id')),
  },
  '/connect/sources/{id}/check': { post: op('Check that a source can still be reached', '', { '200': r('Its health') }, pathParam('id')) },
  '/connect/sources/{id}/read': {
    post: op('Read a source now', '', { '200': r('What was read'), '503': r('Unavailable') }, pathParam('id')),
  },
  '/connect/sources/{id}/disconnect': {
    post: op('Stop reading a source, keeping what was learned', '', { '200': r('The source') }, pathParam('id')),
  },
  '/connect/sources/{id}/reconnect': {
    post: op('Start reading a disconnected source again', '', { '200': r('The source') }, pathParam('id')),
  },
} as const;
