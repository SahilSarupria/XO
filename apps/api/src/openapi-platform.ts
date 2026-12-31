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
  '/registry/v1/info': {
    get: {
      summary:
        'X4/X20: discovery (XO_PROTOCOL §8.2): the protocol and its versions, the public catalogues, their federation peers, conformance',
      security: [],
      responses: {
        '200': r(
          '{ protocol: "xo-registry/1", specVersions: ["1.0"], catalogues: [{ id, name, url }], peers, conformance: { suite, roles, report } }',
        ),
        '404': r('This instance does not host registries (XO_REGISTRY_HOSTING)'),
      },
    },
  },
  '/registry/v1/conformance': {
    get: {
      summary:
        "X20: this instance's conformance (XO_PROTOCOL §4): the Distribution, Loader and Benchmark Engine suites run against it, once per process",
      description:
        'The Registry role is checked from outside: run `xo conformance registry <catalogue address>`, or Check conformance from another instance.',
      security: [],
      responses: {
        '200': r('{ suite, protocol, checkedAt, roles: { registry, distribution, loader, benchmark } }'),
        '404': r('No hosting'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/index': {
    get: {
      summary: "X20: the catalogue's content-addressed index (XO_PROTOCOL §8.3): every package's Merkle root, which a mirror diffs against",
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '200': r('{ protocol, catalogue, roots: [{ id, name, version, publishedAt, signed, mirroredFrom? }], count }'),
        '401': r('No token, or not one in force'),
        '404': r('No such catalogue'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}': {
    get: {
      summary: "X4: an organisation's catalogue of XOs, for another XO instance",
      description:
        'No credential of a person: a private catalogue needs `Authorization: Bearer xoreg_…`, a read or publish token its owners and admins made (a public one is read by anyone). Every catalogue address answers 404 on an instance that does not host registries, and for an organisation that does not exist.',
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '200': r(
          '{ protocol, catalogue, name, visibility, licensing: { payments: none | test | razorpay, keys: [{ keyId, publicKeyPem }] } }',
        ),
        '401': r('No token, or not one in force'),
        '404': r('No such catalogue'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/packages': {
    get: {
      summary: 'X4: the XOs in a catalogue (each version), or with `q` ranked by what they can do (X19)',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'q', in: 'query', required: false, schema: { type: 'string' } },
      ],
      responses: {
        '200': r(
          '{ packages: [{ id, name, version, creatorDid, publishedAt, summary, capabilities, dependencies, signed, license: { licenseType, price, maxSeats, terms, royaltySplit, revision }, search? }] }',
        ),
        '401': r('No token, or not one in force'),
        '404': r('No such catalogue'),
      },
    },
    post: {
      summary: 'X4: publish an XO to the catalogue (a publish token); the body is the .xo archive',
      description:
        "Checked as a local publish is (schema, every component hash, the Merkle root, the instance trust policy) and kept with its archive, addressed by its Merkle root. The same bytes again: 200 `alreadyPublished`. The same name and version with other content: 409 (publish a new version). At most 32 MB. Recorded in the organisation's audit log.",
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '201': r('{ package, alreadyPublished: false }'),
        '200': r('{ package, alreadyPublished: true }'),
        '401': r('Not a publish token in force'),
        '403': r('M10: a partner outside its namespace (or its agreement ended), or anyone else in a partner’s namespace'),
        '409': r('This version is already there with other content'),
        '422': r('Not a valid package'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/packages/{name}': {
    get: {
      summary: 'X4: every version of one XO in the catalogue',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '200': r('{ name, versions, license }'), '401': r('No token, or not one in force'), '404': r('No such XO here') },
    },
  },
  '/registry/v1/catalogues/{orgId}/archives/{packageId}': {
    get: {
      summary: "X4: an XO's archive, by its id (its Merkle root); the reader checks it itself",
      description:
        'X5: a commercial XO needs `X-XO-License-Key` (the key its paid order gave) and, for a per-seat license, `X-XO-Seat` (a 64-hex hash of the workspace using it): a seat beyond the number bought, or a license refunded or revoked, is refused with 402.',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'packageId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('The .xo archive (application/vnd.xo.package)'),
        '401': r('No token, or not one in force'),
        '402': r('A commercial XO without a license in force for it, or every seat taken'),
        '404': r('No such package'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/orders': {
    post: {
      summary: 'X5: order a license for a commercial XO (a read token, or none for a public catalogue)',
      description:
        "Body `{ name, seats?, licensee }`. The price is the catalogue's (per seat, or for the organisation), never the buyer's. Answers the license key once (`xolic_…`; the catalogue keeps its hash), and either the signed license (test payments are paid at once) or `checkoutUrl`, where the buyer pays (Razorpay). Unpaid orders lapse after a day; a buyer has at most 20 waiting.",
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '201': r('{ order, licenseKey, checkoutUrl? , license? }'),
        '400': r('Bad seats or licensee'),
        '401': r('No token, or not one in force'),
        '404': r('No such XO here'),
        '412': r('The XO is free, or the instance takes no payments'),
        '429': r('Too many orders waiting for payment'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/orders/{orderId}': {
    get: {
      summary: 'X5: where an order stands, opened by its license key (`X-XO-License-Key`); once paid, with its signed license',
      description:
        'The license is a DSSE envelope (payload type `application/vnd.xo.license+json`) signed with a key the catalogue lists under `licensing.keys`. A pending Razorpay order whose webhook was missed is settled here when Razorpay says its link is paid.',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'orderId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '200': r('{ order, checkoutUrl?, license? }'), '401': r('That key does not open this order') },
    },
  },
  '/registry/v1/catalogues/{orgId}/packages/{packageId}/scores': {
    get: {
      summary: "X6: an XO's scores: what stands on each model, every report ever recorded (signed, checkable), and its challenges",
      description:
        'A claim is self-reported (the publisher published it). A score is certified only when a verified runner measured it in a challenge. Overturned claims and the re-runs that decided each challenge are kept.',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'packageId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ tolerancePoints, current, history, challenges }'),
        '401': r('No token, or not one in force'),
        '404': r('No such package'),
      },
    },
    post: {
      summary: 'X6: publish a score for an XO in the catalogue (a publish token). Body: a signed score report `{ envelope, publicKeyPem }`',
      description:
        "The report must be signed by the key it carries, be about this package, and be measured on the XO's own suite as the package holds it. A newer score on the same model supersedes the one standing, unless that one is being challenged or was revised by an independent re-run.",
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'packageId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '201': r('{ score }'),
        '400': r('Not about this package, or not on its own suite'),
        '401': r('Not a publish token in force'),
        '409': r('Already published'),
        '412': r('The score on this model is challenged, or was revised'),
        '422': r('The report does not check out'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/challenges': {
    get: {
      summary: 'X6: the challenges to scores in the catalogue, newest first (`?state=open` for a runner looking for work)',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        {
          name: 'state',
          in: 'query',
          required: false,
          schema: { type: 'string', enum: ['open', 'running', 'upheld', 'rejected', 'invalid'] },
        },
      ],
      responses: { '200': r('{ challenges }'), '401': r('No token, or not one in force') },
    },
    post: {
      summary:
        'X6: challenge a standing score with a task set of your own. Body `{ packageId, entryId, taskSet, methodology, challenger }`',
      description:
        'The task set is a test suite (`{ items: [{ id, category, input, expected }] }`) with at least 5 tasks that have an expected answer; it is shown only to verified runners. A challenger has at most 5 challenges open.',
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '201': r('{ challenge }'),
        '400': r('Too few tasks, or a bad methodology or name'),
        '401': r('No token, or not one in force'),
        '404': r('No such package or score'),
        '412': r('That score is not standing'),
        '429': r('Too many challenges open'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/challenges/{challengeId}': {
    get: {
      summary: 'X6: one challenge: who brought it, the claim, the runner re-running it, and its outcome',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'challengeId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '200': r('{ challenge }'), '404': r('No such challenge') },
    },
  },
  '/registry/v1/catalogues/{orgId}/challenges/{challengeId}/task-set': {
    get: {
      summary: "X6: the challenger's task set (a runner token only)",
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'challengeId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '200': r('{ taskSet }'), '401': r('Not a runner token in force') },
    },
  },
  '/registry/v1/catalogues/{orgId}/challenges/{challengeId}/claim': {
    post: {
      summary: 'X6: take a challenge to re-run (a runner token); never the runner whose key signed the disputed score',
      description: 'A claim with no results for a day lapses, and another runner may take the challenge.',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'challengeId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ challenge }'),
        '401': r('Not a runner token in force'),
        '412': r('Signed the disputed score, or already taken or decided'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/challenges/{challengeId}/results': {
    post: {
      summary: "X6: the runner's two signed reports, which decide the challenge. Body `{ original, challenger }`",
      description:
        "`original`: the XO's own suite on exactly the claim's tasks; `challenger`: the challenge's task set; both on the claim's host model, signed with the key the runner token was made with. Upheld when the claim and the first differ by more than the catalogue's tolerance, or the XO scores more than that below its claim on the second: the claim is overturned and a certified revision (the lower re-measured score) stands. Otherwise rejected, and the claim is marked reproduced.",
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'challengeId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ challenge }'),
        '400': r('Not the claimed package, model, tasks or set'),
        '401': r('Not a runner token in force'),
        '412': r('Not claimed by this runner'),
        '422': r('A report does not check out, or is signed with another key'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/challengers': {
    get: {
      summary: "X6: each challenger's public record: challenges brought, upheld, rejected, invalid, open",
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': r('{ challengers }'), '401': r('No token, or not one in force') },
    },
  },
  '/registry/v1/catalogues/{orgId}/trust': {
    get: {
      summary:
        "L6: the catalogue's trust list: the signers it vouches for (keys, when in force, revocations as retired or compromised), signed by this instance",
      description:
        'A DSSE envelope (payload type `application/vnd.xo.trust-list+json`) whose statement names the catalogue, a `sequence` that grows with every change, `maxAgeHours` (how long a reader may rely on it before reading it again) and `instanceKeys` (every key this instance has signed with, for a reader to pin). Read access as the catalogue.',
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': r('{ trustList }'), '401': r('No token, or not one in force'), '404': r('No such catalogue') },
    },
  },
  '/registry/v1/catalogues/{orgId}/partners/{agreementId}': {
    get: {
      summary:
        'M10: a partner agreement, with the keys it is signed with: opened by its code (`X-XO-Partner-Code`) before it is accepted, by the partner’s token after',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'agreementId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ agreement: { agreementId, partner, terms, envelope, state, … }, hostKeys }'),
        '401': r('That code or token does not open it'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/partners/{agreementId}/accept': {
    post: {
      summary: "M10: the partner's countersignature. Body `{ code, signature: { keyid, sig }, publicKeyPem, signedBy }`",
      description:
        "The signature is over the agreement's DSSE pre-authentication bytes (payload type `application/vnd.xo.partner-agreement+json`), made with the key given. The agreement is then in force, signed by both parties, and the partner's publish token is answered once.",
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'agreementId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ agreement, token }'),
        '400': r('A bad signature or key'),
        '401': r('That code does not open it'),
        '412': r('Already accepted or ended'),
        '422': r('The signature is not over this agreement'),
      },
    },
  },
  '/registry/v1/catalogues/{orgId}/partner': {
    get: {
      summary:
        "M10: the partner's own view (its token): its agreement, its XOs and their licences, their sales, and what its contributors are owed",
      security: [],
      parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': r('{ agreement, xos, orders, balances, ledger }'), '401': r('Not a partner’s token in force') },
    },
  },
  '/registry/v1/catalogues/{orgId}/partner/licenses/{name}': {
    put: {
      summary: 'M10: a partner sets the licence, price and royalty split of one of its XOs (its token; names in its namespace only)',
      description:
        'The same body as an owner’s licence (X5). Each sale credits the catalogue its commission under the agreement, then the split.',
      security: [],
      parameters: [
        { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('{ name, license }'),
        '400': r('A bad licence'),
        '401': r('Not a partner’s token in force'),
        '403': r('Outside its namespace, or its agreement ended'),
        '404': r('No such XO'),
        '422': r('A bad royalty split'),
      },
    },
  },
  '/registry/v1/payments/webhook': {
    post: {
      summary: 'X5: the payment provider reports a license payment or refund (Razorpay, signed with its webhook secret)',
      description:
        "Proved by `X-Razorpay-Signature` only. A payment pays its order, issues its license and records its sale in the catalogue's settlement ledger, once however often it is delivered; a refund reverses the sale and ends the license. A payment that does not match its order is refused (recorded) and answered 200 so it is not delivered again.",
      security: [],
      responses: {
        '200': r('{ order, status } or { ignored: true }'),
        '401': r('Not a genuine payment event'),
        '404': r('The instance takes no payments'),
      },
    },
  },
  '/notify/google/{workspaceId}/{channelId}': {
    post: {
      summary: 'Google Drive tells XO a source connection changed (C14): proved by the channel’s token only',
      description:
        'No credential: `X-Goog-Channel-ID` must be this channel and `X-Goog-Channel-Token` its secret (which only Google holds; XO keeps its hash). `X-Goog-Resource-State: sync` is the channel’s first message and syncs nothing; any other state syncs the connection soon after, once for a burst. Nothing of the notification is kept but its time and a count.',
      security: [],
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'channelId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: { '200': r('{}'), '401': r('Not the channel XO opened'), '404': r('No such channel') },
    },
  },
  '/notify/graph/{workspaceId}/{channelId}': {
    post: {
      summary: 'Microsoft Graph tells XO a source connection changed (C14): proved by the subscription’s clientState only',
      description:
        'No credential. With `?validationToken=…` (Graph proving the address while XO makes the subscription): answered 200 with the token as text/plain. Otherwise `{ value: [ { subscriptionId, clientState, … } ] }`: every notification must carry this subscription’s clientState; the connection syncs soon after, once for a burst.',
      security: [],
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'channelId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'validationToken', in: 'query', required: false, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('The validation token, as text'),
        '202': r('{}'),
        '401': r('Not the subscription XO made'),
        '404': r('No such channel'),
      },
    },
  },
  '/notify/graph/{workspaceId}/{channelId}/lifecycle': {
    post: {
      summary: 'Microsoft Graph’s lifecycle notices for a subscription (C14): renew, open again, or sync what was missed',
      description:
        'As the notification address: a validation, or `{ value: [ { subscriptionId, clientState, lifecycleEvent } ] }`. `reauthorizationRequired`: XO renews the subscription; `subscriptionRemoved`: XO opens a new one; `missed`: XO syncs the connection.',
      security: [],
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'channelId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'validationToken', in: 'query', required: false, schema: { type: 'string' } },
      ],
      responses: {
        '200': r('The validation token, as text'),
        '202': r('{}'),
        '401': r('Not the subscription XO made'),
        '404': r('No such channel'),
      },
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
