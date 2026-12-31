/**
 * Hand-written, not generated — there's no schema-generation tooling
 * already in this repo to build on (no zod-to-openapi, no decorators),
 * and introducing one would be its own framework-choice decision on top
 * of the one this package already had to make (see README.md). Kept as
 * a plain object literal (not a separate YAML/JSON file) so it can't
 * drift silently out of sync with `routes/index.ts`'s registration
 * calls without a compile error the moment a field's TypeScript shape
 * changes; keeping it hand-in-hand with the route registration also
 * means updating a route and forgetting the doc is a one-file diff to
 * review, not two.
 */
import { passwordAuthPaths, studioPaths } from './openapi-studio.js';
import { platformPaths } from './openapi-platform.js';

/** ADR 0089 — plans XO built from a goal: their emails, tables, sending switch and wording. */
const GOAL_PLAN_PATHS: Record<string, Record<string, unknown>> = {
  '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/messages': {
    get: {
      summary: 'The emails of one run of a plan, and what happened to each (ADR 0089)',
      'x-xo-permission': 'read',
      parameters: ['workspaceId', 'workflowId', 'runId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: {
        '200': {
          description:
            '{ messages: { drafts, notDrafted, alreadySent, files, calls, alert?, filed?, filing? }, sending }. G2g: `filing` when the plan files into a person’s own drive: { drive, provider, alreadyFiled, notPrepared, summary?, files: [{ name, folder, size, status: prepared | filed | failed | unknown | in_doubt, filedAs?, checked?, link?, why? }] }',
        },
        '404': { description: 'No such run' },
      },
    },
  },
  '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/report': {
    get: {
      summary: 'The table one run of a plan kept, as CSV (ADR 0089)',
      'x-xo-permission': 'read',
      parameters: ['workspaceId', 'workflowId', 'runId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: 'text/csv' }, '404': { description: 'This run kept no table' } },
    },
  },
  '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/sending': {
    get: {
      summary: 'Whether a plan sends its approved emails, and through which connection (ADR 0089)',
      'x-xo-permission': 'read',
      parameters: ['workspaceId', 'workflowId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ sending }' } },
    },
    put: {
      summary: 'Switch a plan’s sending on (manage role, recent sign-in, an email connection) or off (author role) (ADR 0089)',
      'x-xo-permission': 'author',
      description: 'Body `{ state: on|off, credentialId? }`. Off until switched on; switching off stops a batch at its next email.',
      parameters: ['workspaceId', 'workflowId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: {
        '200': { description: '{ sending }' },
        '400': { description: 'Bad body' },
        '412': { description: 'This workflow sends nothing' },
      },
    },
  },
  '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/triggers': {
    get: {
      summary: 'When a plan runs on its own: its schedule, new documents, paused or not (ADR 0090)',
      description:
        'Also `missed` (G15): the slots that passed while XO was not running, which one ran late (`ran`) and which were skipped, with `missedSlotPolicy` (`run_latest` or `skip`, the instance setting XO_SCHEDULE_MISSED_SLOTS).',
      'x-xo-permission': 'read',
      parameters: ['workspaceId', 'workflowId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ triggers }' } },
    },
    put: {
      summary: 'Pause or resume a plan’s automatic runs (ADR 0090; author role)',
      'x-xo-permission': 'author',
      description: 'Body `{ paused: boolean }`. A person can always run it.',
      parameters: ['workspaceId', 'workflowId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ paused }' }, '400': { description: 'Bad body' } },
    },
  },
  '/workspaces/{workspaceId}/destinations': {
    get: {
      summary: 'Places outside XO a workflow may send rows to (ADR 0090)',
      'x-xo-permission': 'read',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': { description: '{ destinations: [{ destinationId, name, kind, host }] } (addresses are never shown)' } },
    },
    post: {
      summary: 'Name a destination: a webhook or a chat channel (ADR 0090; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ name, kind: webhook|chat, url }`. The https address is kept sealed; calls go through egress (public addresses only).',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '201': { description: '{ destination }' },
        '400': { description: 'Bad body' },
        '412': { description: 'XO_CREDENTIALS_KEY is not set' },
      },
    },
  },
  '/workspaces/{workspaceId}/destinations/{destinationId}': {
    delete: {
      summary: 'Remove a destination (ADR 0090; manage role)',
      'x-xo-permission': 'manage',
      parameters: ['workspaceId', 'destinationId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ removed }' }, '404': { description: 'No such destination' } },
    },
  },
  '/workspaces/{workspaceId}/workflow-designs/{designId}/wording': {
    post: {
      summary: 'Other wording for a plan’s emails: the same plan as a new design with its own digest (ADR 0089; author role)',
      'x-xo-permission': 'author',
      description:
        'Body `{ subject, body }`; a record’s value goes in as `{Column}`, with the list’s own column names. G7: `{Column:format}` (upper, lower, title, money, number, date), `{Column|fallback}`, and conditions `{#if Column}…{else}…{/if}`, `{#if Column = value}` (also !=, >, <, >=, <=, contains) and `{#unless Column}…{/unless}`. A template that cannot be read, or names a column the records do not have, is refused (400). At run time a field a message needs that its row leaves empty holds that message, listed with the reason.',
      parameters: ['workspaceId', 'designId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '201': { description: '{ design }' }, '400': { description: 'A column the records do not have' } },
    },
  },
};

/** ADR 0092 — what XO can do for a workspace (capability contracts and their states), and the systems a manager declares. */
const P = (name: string) => ({ name, in: 'path', required: true, schema: { type: 'string' } });
const CAPABILITY_PATHS: Record<string, Record<string, unknown>> = {
  '/workspaces/{workspaceId}/capabilities': {
    get: {
      summary:
        'Every capability contract, its state in this workspace (authorized, unverified, available, unavailable) and every way it could be done (ADR 0092; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ capabilities, providers, counts }' } },
    },
  },
  '/workspaces/{workspaceId}/capabilities/discover': {
    post: {
      summary: 'A goal’s needs, and the means this workspace has for each; nothing is built (ADR 0092; read role)',
      'x-xo-permission': 'read',
      description:
        'Body `{ goal }`. Each need: the chosen capability (authorized, every input filled), the candidates with their gaps and scores, an authorized alternative, or a proposed capability when nothing in the catalogue meets it.',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ rows, needs, unread }' } },
    },
  },
  '/workspaces/{workspaceId}/integrations': {
    get: {
      summary: 'Declared integrations: names, hosts, operations and their checks; never an address or a key (ADR 0092; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ integrations }' } },
    },
    post: {
      summary: 'Declare another system XO may use through the capability contracts (ADR 0092; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ name, system, url, auth: { kind: "bearer"|"header"|"oauth2"|"none", header?, tokenUrl?, clientId?, scope?, clientAuth? }, key?, refreshToken? }`. For `oauth2` (C13) the key is the client secret and `refreshToken` is required; XO refreshes the access token itself. The address, key and tokens are sealed and never shown again; every call goes through egress (https, public addresses, pinned, no redirects). An operation (PUT …/operations) may also declare `bodyFormat: "multipart"` with `files` (field → `{input}` naming a workspace document), `responseFormat` (`json`, `xml`, `text`; output pointer `/` is the whole text) and `pagination` (`cursorParam`, `nextCursor`, `items`, `maxPages`, `find: { field, equals }`). C11: a database of the business’s own instead is `{ name, system, database: { engine: "postgres" | "sqlite", connection } }`: a PostgreSQL connection string (sealed; its host checked like any egress) or an SQLite file in the instance’s `XO_DATABASE_DIR`; its operations are statements.',
      parameters: [P('workspaceId')],
      responses: { '201': { description: '{ integration }' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/{integrationId}': {
    delete: {
      summary: 'Remove a declared integration (ADR 0092; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('integrationId')],
      responses: { '200': { description: '{ removed }' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/{integrationId}/operations': {
    put: {
      summary:
        'Add or replace an operation: the contract it fulfils, method, path, fields and where its outputs are (ADR 0092; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ capability, label, method, path, query?, body?, bodyFormat? (json | form), outputs, maxAmount?, maxRunTotal? }`. Templates use the contract’s input names in braces; field names may use bracket notation (`metadata[ref]`). Checked against the contract; a replaced operation must be checked again. Money operations need maxAmount and maxRunTotal. C11: a database integration’s operation is `{ capability, label, statement: { sql, params, maxRows? }, outputs }`: one SELECT (a find), or one INSERT, UPDATE or DELETE (an UPDATE or DELETE with WHERE), with `?` (SQLite) or `$1…` (PostgreSQL) for each value and `params` naming, in order, the input (`{reference}`) or constant (`json:"active"`) bound to each; outputs are columns of the row it returns (`/id`, `exists:/id`) or `succeeded`. A change touching more rows than `maxRows` (default 1) is rolled back and refused.',
      parameters: [P('workspaceId'), P('integrationId')],
      responses: { '201': { description: '{ operation }' }, '400': { description: 'The operation does not keep its contract' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/{integrationId}/operations/{operationId}': {
    delete: {
      summary: 'Remove an operation (ADR 0092; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('integrationId'), P('operationId')],
      responses: { '200': { description: '{ removed }' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/{integrationId}/operations/{operationId}/verify': {
    post: {
      summary:
        'Check an operation before XO uses it: a read is called once with a sample; a change is confirmed by its exact request’s digest, never sent (ADR 0092; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ sample, confirm? }`. For a change without `confirm`, nothing is sent: the answer says verified false, with the request XO would send and its digest. C11: for a database’s change XO runs the statement with the sample and rolls it back, and the answer also carries `preview: { ok, words, rows?, returned? }` (what it would do; nothing changed).',
      parameters: [P('workspaceId'), P('integrationId'), P('operationId')],
      responses: {
        '200': {
          description:
            '{ verified: true, operation, result? }, or for an unconfirmed change { verified: false, request, digest, why, preview? }',
        },
      },
    },
  },
};

/** ADR 0091 — what XO understands about the organisation, and how the organisation corrects it. */
/** ADR 0093: attached applications (Application XOs), and the organisation as a private, versioned package. */
const APPLICATION_PATHS: Record<string, Record<string, unknown>> = {
  '/workspaces/{workspaceId}/applications': {
    get: {
      summary: 'Attached applications: what each keeps, offers and sends, and any upgrade waiting; never a key (ADR 0093; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ applications }' } },
    },
    post: {
      summary:
        'Attach an application by its API address and key; XO fetches and checks its manifest (ADR 0093; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ url, auth?: { kind: bearer | header | none, header? }, key? }`. XO reads `<url>/.well-known/xo-application.json` (format `xo.application/1`: name, version, system, entities, operations mapped to capability contracts, events), checks every operation against its contract, and declares them on the application’s integration, none checked. Answers 201 `{ application, appKey }`: the application’s own key for XO’s API (`/apps/v1/*`), shown once.',
      parameters: [P('workspaceId')],
      responses: {
        '201': { description: '{ application, appKey, note }' },
        '400': { description: 'The manifest is not valid' },
        '412': { description: 'The application could not be reached' },
      },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}': {
    get: {
      summary: 'One attached application, with any proposed upgrade and what it changes (ADR 0093; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ application }' } },
    },
    delete: {
      summary: 'Detach an application: its integration and operations are removed (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ detached }' } },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/sync': {
    post: {
      summary:
        'Fetch the application’s manifest again; a change is kept as a proposed upgrade, nothing else changes (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ application, changed }' } },
    },
    put: {
      summary: 'How often XO fetches the application’s manifest on its own: 15 minutes to a day, an hour by default (C9; manage role)',
      'x-xo-permission': 'manage',
      description: 'Body `{ syncEveryMinutes }`. XO also fetches it at once when the application says it changed.',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ application }' }, '400': { description: 'Not a whole number of minutes from 15 to 1440' } },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/contracts/{name}/review': {
    post: {
      summary:
        'Accept or reject a contract the application defined itself, confirmed by its digest; nothing uses it until it is accepted (C9; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ decision: "accept" | "reject", digest }`, the digest as the application shows it. Accepted, the operations that do it may be checked and then used by designs; rejected (or rejected after being accepted), nothing uses them and they are not checked any more. An upgrade that changes the contract makes it proposed again.',
      parameters: [P('workspaceId'), P('applicationId'), P('name')],
      responses: {
        '200': { description: '{ application }' },
        '404': { description: 'The application defines no such contract' },
        '412': { description: 'Not the contract XO has now' },
      },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/upgrade': {
    post: {
      summary:
        'Apply the proposed upgrade, confirmed by its digest; changed operations are no longer checked (ADR 0093; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description: 'Body `{ digest }`, as the sync showed it.',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ application }' }, '412': { description: 'No upgrade, or a different one' } },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/key': {
    post: {
      summary: 'A new key for the application’s use of XO; the old one stops working (ADR 0093; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ appKey }' } },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/subscriptions': {
    put: {
      summary: 'Start an approved workflow when the application sends one of its events (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      description: 'Body `{ event, workflowId }`. The run waits for every approval its workflow has.',
      parameters: [P('workspaceId'), P('applicationId')],
      responses: { '200': { description: '{ application }' } },
    },
  },
  '/workspaces/{workspaceId}/applications/{applicationId}/subscriptions/{event}/{workflowId}': {
    delete: {
      summary: 'Stop starting a workflow on an application’s event (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('applicationId'), P('event'), P('workflowId')],
      responses: { '200': { description: '{ application }' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/snapshots': {
    get: {
      summary: 'The organisation’s snapshots: versions, signer, what each holds (ADR 0093; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ snapshots }' } },
    },
    post: {
      summary: 'A new signed, versioned private package of the organisation (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      description:
        'Holds the approved organisation statements, approved workflows’ goals and capability kinds, the shapes of integrations and applications, and installed packages; never an address, a key, a row or a value. Signed with the workspace’s own key; its public key is in the answer.',
      parameters: [P('workspaceId')],
      responses: { '201': { description: '{ snapshot }' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/snapshots/{version}': {
    get: {
      summary: 'One snapshot as a .xo archive, base64 (ADR 0093; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('version')],
      responses: { '200': { description: '{ snapshot, archive }' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/snapshots/import': {
    post: {
      summary:
        'Import a snapshot: its statements are proposed as one change set for review, nothing approved (ADR 0093; manage role, recent sign-in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ archive (base64), publicKeyPem? }`. Every component is checked against the manifest; the signature is checked with the key given (or this workspace’s own); one that does not verify refuses the import.',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ import, note }' }, '412': { description: 'The signature does not verify' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/policies/simulate': {
    post: {
      summary: 'Try a rule on past work before stating it: what it would have stopped in each workflow’s runs (V6; read role)',
      'x-xo-permission': 'read',
      description:
        'Body: a rule as for stating one. Query `days` (default 30, at most 365). Each workflow built from a goal is checked, for the steps the rule applies to, on the rows of its runs in that time, as the rule would be at run time. Returns `{ rule (in plain words), since, workflows: [{ workflowId, name, runs, checked, wouldStop, wouldReview, couldNotCheck, examples }], totals }` (V10: wouldReview counts the rows a review rule would have named for a person). Nothing is changed.',
      parameters: [P('workspaceId'), { name: 'days', in: 'query', required: false, schema: { type: 'integer' } }],
      responses: { '200': { description: 'The simulation' }, '400': { description: 'Not a rule XO can read' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/policies': {
    get: {
      summary: 'The organisation’s own rules over what XO decides and does; they outrank every installed XO’s (ADR 0094; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: {
        '200': {
          description:
            '{ policies, overlaps } — the rules in the order they are applied in, each with `inWords` (V6); V10: `overlaps` lists every two rules in force on some of the same days, over some of the same work, whose conditions one row can meet: { policyIds, names, scope, from?, until?, conditions: same|may, decidedBy, inWords }. A prohibition is final over a review; otherwise the earlier rule gives the reason.',
        },
      },
    },
    post: {
      summary: 'State a rule (approved knowledge, replacing the rule of the same name) (ADR 0094; manage role)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ name, effect?: prohibit | review, order?, applies: { kind: capability | family | any, id? }, when, because, from?, until? }`. `when` is a closed condition over a row’s columns and its decisions’ answers, as `claims_last_year > 3`. V10: `prohibit` (the default) means XO does not do it, and a rule that cannot be checked for a row stops XO for that row; `review` means XO does not act on the row and names it for a person, with the reason (also when it cannot be checked). `order` (1–999, 1 first) is the order rules are applied in; unordered rules come after, by name; a prohibition is final over any review.',
      parameters: [P('workspaceId')],
      responses: {
        '201': { description: '{ policyId, inWords, policies, overlaps, overlapsWithIt }' },
        '400': { description: 'A rule XO cannot read, or about nothing XO has here' },
      },
    },
  },
  '/workspaces/{workspaceId}/integrations/recipes': {
    get: {
      summary: 'The named systems XO knows the API of (connector recipes), as a person chooses one (C4)',
      description:
        'Answers `{ recipes: [{ id, name, system, docs, connect: [steps], local?, auth, credentials: { username?, key?, clientId?, refreshToken? } (what each is called on the system’s side), options: [{ name, label, pattern, example, default?, choices?, optional?, help? }], operations: [{ label, capability, does, changes, movesMoney?, needs?, note? }], connected }], privateAddresses }`. Google Sheets, Zoho CRM and Books, Tally, WhatsApp Business, Razorpay, HubSpot, Salesforce, QuickBooks, Slack and Microsoft Teams. No secret is ever part of it.',
      parameters: [P('workspaceId')],
      responses: { '200': { description: 'The recipes' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/recipes/{recipeId}': {
    post: {
      summary:
        'Connect a named system from its recipe: an ordinary declared integration, each operation still checked before use (C4; manage role, recently signed in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ credentials: { … as the recipe names them }, options?: { name: value }, take?: [labels], limits?: { label: { maxAmount, maxRunTotal } }, name? }`. XO makes the integration (ADR 0092) with the recipe’s address, sign-in and operations. An operation whose `needs` options were not given, or that moves money without its limits, is not added and is listed in `skipped` with why. Answers 201 `{ integration (with recipe), operations, skipped }`; secrets are sealed and never shown. Audited as integration.added.',
      parameters: [P('workspaceId'), P('recipeId')],
      responses: {
        '201': { description: '{ integration, operations, skipped }' },
        '400': { description: 'A credential or option missing or not one XO can use, or nothing that can be added' },
        '404': { description: 'No recipe by that id' },
      },
    },
  },
  '/workspaces/{workspaceId}/integrations/openapi/proposals': {
    post: {
      summary: 'Read an OpenAPI document into proposals: each operation as one of XO’s contracts, or why none fits (C10; manage role)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ document }` (OpenAPI 3, JSON or YAML, at most 2 MB, at most 200 operations). Answers `{ proposals: { title, url, auth, header?, tokenUrl?, operations: [{ key, method, path, summary, proposed?, contract?, why, missing? }] } }`. An operation is proposed only for a contract XO already has, when its words name what the contract does and what it is about and its method agrees; its path, query, body and answer are mapped onto the contract’s inputs and outputs. Nothing is stored or called.',
      parameters: [P('workspaceId')],
      responses: { '200': { description: 'The proposals' }, '400': { description: 'Not an OpenAPI 3 document, or no https server' } },
    },
  },
  '/workspaces/{workspaceId}/integrations/openapi': {
    post: {
      summary: 'Declare an integration from an OpenAPI document, with the proposals a manager takes (C10; manage role, recently signed in)',
      'x-xo-permission': 'manage',
      description:
        'Body `{ document, take: ["GET /path", …], key?, name?, system?, clientId?, refreshToken? }`. The taken proposals become the integration’s operations (ADR 0092), each unused until the manager checks it (POST …/operations/:op/verify). An operation with no fitting contract, or one missing an input the contract needs, cannot be taken. Audited as integration.added.',
      parameters: [P('workspaceId')],
      responses: {
        '201': { description: '{ integration, operations }' },
        '400': { description: 'An operation that cannot be taken, or a bad document' },
      },
    },
  },
  '/workspaces/{workspaceId}/what-if': {
    post: {
      summary: 'Past runs’ decisions made again with what is known now, every one that would change listed (RT8; read role)',
      'x-xo-permission': 'read',
      description:
        'Body `{ packageId?, days? }` (days 1–365, default 30). Every row a workflow built from a goal decided with an installed XO in that time is decided again as it was then (the same facts, the run’s own date), under the organisation’s rules as they are today, and with the package `packageId` (from the Library, installed or not) or else the version each workflow uses. Answers `{ since, version?, totals: { runs, decisions, same, changed, newlyWithheld, noLongerWithheld }, workflows, changes: [{ workflowId, workflow, runId, at, row, step, before, after, because: version|rules|both }], more, notReplayed }`. A step judged by a model is not replayed and is listed in notReplayed. Nothing is re-run, sent or changed; audited as xo.replayed with counts.',
      parameters: [P('workspaceId')],
      responses: {
        '200': { description: 'The replay' },
        '400': { description: 'Not a number of days, or a package that decides nothing' },
      },
    },
  },
  '/workspaces/{workspaceId}/organisation/policies/{policyId}': {
    delete: {
      summary: 'Retire a rule (ADR 0094; manage role)',
      'x-xo-permission': 'manage',
      parameters: [P('workspaceId'), P('policyId')],
      responses: { '200': { description: '{ policies, overlaps }' } },
    },
  },
  '/workspaces/{workspaceId}/xos': {
    get: {
      summary:
        'Installed XOs that decide or judge something here, and the workflows using each with the version they were approved with (ADR 0094; read role)',
      'x-xo-permission': 'read',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ xos }' } },
    },
  },
  '/workspaces/{workspaceId}/xo-proposals': {
    get: {
      summary: 'Proposals for XOs no installed one covers, each with its stage and the goals it was seen in (ADR 0095; read role)',
      'x-xo-permission': 'read',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': { description: '{ proposals }' } },
    },
  },
  '/workspaces/{workspaceId}/xo-proposals/{proposalId}': {
    get: {
      summary: 'One XO proposal, with the approved knowledge it may rest on while that is to be chosen (ADR 0095; read role)',
      'x-xo-permission': 'read',
      parameters: ['workspaceId', 'proposalId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ proposal, knowledge: [{ claimId, text, recordedAt }] }' } },
    },
  },
  '/workspaces/{workspaceId}/xo-proposals/{proposalId}/advance': {
    post: {
      summary: 'One step on an XO proposal, by a person (ADR 0095; author role, manage to approve or install)',
      'x-xo-permission': 'author',
      description:
        'Body `{ to, … }`: proposed `{ name? }`; knowledge `{ claimIds, examples }` (approved claims still in force; worked cases with the expected answer); drafted; validated (package validator, examples covering more than one answer, benchmark run when a model is reachable); reviewed (provenance, judges-only, no protected value); approved `{ digest }`; installed (published to the workspace registry and installed). `rejected` `{ why }` ends it. A step that is not the next is refused.',
      parameters: ['workspaceId', 'proposalId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ proposal }' } },
    },
  },
  '/workspaces/{workspaceId}/xos/decide': {
    post: {
      summary: 'Try one or several installed XOs’ decisions over facts, with where they agree; nothing changes (ADR 0094; read role)',
      'x-xo-permission': 'read',
      description: 'Body `{ decision | decisions, facts }`. The organisation’s rules and each XO’s safety rules apply.',
      parameters: [P('workspaceId')],
      responses: { '200': { description: '{ results, agreement }' } },
    },
  },
  '/apps/v1/me': {
    get: {
      summary: 'An attached application: what XO knows of it, and the decisions it may ask for (ADR 0093; the application’s own key)',
      responses: { '200': { description: '{ application, decisions }' }, '401': { description: 'Not an application key' } },
    },
  },
  '/apps/v1/decide': {
    post: {
      summary: 'One decision of an installed XO over the facts sent, with the rules that applied and its safety outcome (ADR 0093)',
      description:
        'Body `{ decision, facts }` or `{ decisions, facts }` (ADR 0094: several XOs at once, with where they agree). The organisation’s rules apply first. Only ids and counts are kept.',
      responses: {
        '200': {
          description:
            '{ decision, package, version, decided, answer, withheld?, decisionId } (V4: report its outcome at /apps/v1/outcomes)',
        },
      },
    },
  },
  '/apps/v1/outcomes': {
    post: {
      summary: 'How decisions the application asked for turned out; they count in each XO’s quality (V4, X11; the application’s own key)',
      description:
        'Body `{ outcomes: [{ decisionId, outcome }] }` (1 to 500) or one `{ decisionId, outcome }`; `outcome` is `confirmed` or `corrected`. A decision another application asked for is refused by id. The latest outcome stands.',
      responses: {
        '200': { description: '{ recorded, unknown }' },
        '404': { description: 'None of the decisions is known to this application' },
      },
    },
  },
  '/apps/v1/events': {
    post: {
      summary: 'An event the application declared; subscribed workflows start a run, under every approval they have (ADR 0093)',
      description:
        'Body `{ event, id?, data? }`. The same id twice starts nothing more. ADR 0094: `data` carrying the event entity’s key runs the workflow on that record’s rows only.',
      responses: {
        '202': {
          description:
            '{ accepted, started, queued, skipped }. RT10: a subscribed workflow whose last run still waits gets the event queued (`queued: [{ workflowId, position }]`), started in order once that run finishes; past `XO_EVENT_QUEUE_MAX` (default 10) it is in `skipped` with the reason.',
        },
      },
    },
  },
  '/apps/v1/changed': {
    post: {
      summary: 'The application says its manifest changed; XO keeps any change as a proposed upgrade (ADR 0093)',
      responses: { '202': { description: '{ changed, note }' } },
    },
  },
};

const ORGANISATION_PATHS: Record<string, Record<string, unknown>> = {
  '/workspaces/{workspaceId}/organisation': {
    get: {
      summary:
        'The organisation model: things it keeps, how they relate, kinds of documents and whose, its words, open questions (ADR 0091; read role)',
      'x-xo-permission': 'read',
      description:
        'Derived from the structure of the workspace’s lists and files, with what the organisation said laid over it. Every element says where it came from (`derived`, `guessed`, `learned`, `confirmed`). `said` is the model in sentences; `statements` is everything the organisation said, as knowledge claims. K16: `processes` are the business map’s processes in the organisation’s terms (the lists and kinds of documents each one’s words name, and where a role a step states is among the organisation’s own people), and `said` ends with a sentence for each. K1: each column’s role is read from its values and header together (`headerSays` is what the header alone said; `basis` says when the two disagree); each kind of document says what tells it apart (`toldBy`: folder, file-names, content or file-type), and a kind told by content carries the words of its form (`signature.content`).',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': { description: '{ organisation, said, statements, processes }' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/answers': {
    post: {
      summary: 'Tell XO what a list’s rows are, what a kind of document is and whose, or whether two lists relate (ADR 0091; author role)',
      'x-xo-permission': 'author',
      description:
        'Body `{ about: "entity-type", entityTypeId, name?, aliases? }`, `{ about: "document-kind", documentKindId, name?, aliases?, owner?: { entityTypeId, columns? }, shared? }` `{ about: "relationship", relationshipId, status: "confirmed"|"rejected" }`, `{ about: "key", entityTypeId, column }` (K3: the column that tells one row from another, refused when its values repeat; `null`: no single column does) or `{ about: "same-things", entityTypeId, otherEntityTypeId, same }` (K3: two lists hold the same things; the model links them with `sameAs` and each list’s name becomes a word for the other). Recorded as approved knowledge (the answer is the review), replacing the earlier answer about the same thing. Audited.',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '201': { description: '{ claimId, organisation, said, statements }' },
        '400': { description: 'Not an answer XO can record' },
      },
    },
  },
  '/workspaces/{workspaceId}/organisation/statements/{claimId}': {
    delete: {
      summary: 'Forget something the organisation said (retired in a new change set; ADR 0091; author role)',
      'x-xo-permission': 'author',
      parameters: ['workspaceId', 'claimId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      responses: { '200': { description: '{ forgotten, organisation, said, statements }' } },
    },
  },
  '/workspaces/{workspaceId}/organisation/guesses': {
    post: {
      summary: 'Ask the workspace’s model what unnamed lists hold, from their headers only, once per layout (ADR 0091; author role)',
      'x-xo-permission': 'author',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: { '200': { description: '{ named, organisation, said, statements }' } },
    },
  },
};

/** ADR 0088 — the lifecycle of a workflow extension. */
const LIFECYCLE_PATHS: Record<string, Record<string, unknown>> = {
  '/workspaces/{workspaceId}/extensions/{extensionId}/lifecycle': {
    get: {
      summary: 'The lifecycle of a workflow (ADR 0088)',
      'x-xo-permission': 'read',
      description:
        'State (draft, validated, shadow, approved, live, paused, archived), owner and editors, live version, the draft and its checks, shadow report and approval, recent history, whether a run is in progress, and what the caller may do.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/versions': {
    get: {
      summary: 'Published versions (ADR 0088)',
      'x-xo-permission': 'read',
      description:
        'Every published version, immutable: number, name, digest, who published and approved it (and whether the editor approved their own change because no one else may review), and the version it was restored from.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/dependencies': {
    get: {
      summary: 'What a workflow depends on (ADR 0088)',
      'x-xo-permission': 'read',
      description:
        'The kinds of document it reads (installed or not, and which other workflows read the same), its ledger, whether chasers need a sending account, the reconciliation it does, the workflows and templates made from it, and what it was made from. Query `of=draft` for the draft.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'of', in: 'query', required: false, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/draft': {
    put: {
      summary: 'Start or change the draft (ADR 0088)',
      'x-xo-permission': 'author',
      description:
        'Body `{ name?, goal?, note?, blueprint? }`. Owner, editor or manager. The live version is untouched; any change sends the draft back to its first stage. A design that fails the fixed checks is refused (400).',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
    delete: {
      summary: 'Discard the draft (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'A workflow never published cannot discard its only design (412): archive it instead.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/draft/validate': {
    post: {
      summary: 'Validate the draft (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'The fixed checks and the design’s own dependencies. Answers `passed`; the problems are kept on the draft.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/draft/shadow': {
    post: {
      summary: 'Run the draft in shadow (ADR 0088)',
      'x-xo-permission': 'author',
      description:
        'The validated draft reads the workspace’s current documents beside the live version, writing nothing: how many it places the same, which differently, and what it places that the live version did not.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/draft/approve': {
    post: {
      summary: 'Approve the draft (ADR 0088)',
      'x-xo-permission': 'review',
      description:
        'Needs a shadow run. The person who edited the draft may approve it only when no one else in the workspace may review (recorded as self-approved).',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/draft/publish': {
    post: {
      summary: 'Publish the approved draft as the next version (ADR 0088)',
      'x-xo-permission': 'publish',
      description:
        'Installs the schemas it reads (a changed one as its next version) and its ledger policy, and makes it live. Waits for a run in progress, which finishes on the version it started with. Earlier versions are kept as they were.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/versions/{version}/restore': {
    post: {
      summary: 'Publish an earlier version again (ADR 0088)',
      'x-xo-permission': 'publish',
      description: 'A rollback: the earlier design becomes the next version.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'version', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/pause': {
    post: {
      summary: 'Pause a live workflow (ADR 0088)',
      'x-xo-permission': 'publish',
      description: 'Neither a person nor the schedule runs it until it is resumed. A run in progress finishes first.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/resume': {
    post: {
      summary: 'Resume a paused workflow (ADR 0088)',
      'x-xo-permission': 'publish',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/archive': {
    post: {
      summary: 'Archive a workflow (ADR 0088)',
      'x-xo-permission': 'publish',
      description: 'The owner with `publish`, or a manager. It does not run and is not edited; its versions, runs and ledger are kept.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/restore': {
    post: {
      summary: 'Restore an archived workflow (ADR 0088)',
      'x-xo-permission': 'publish',
      description: 'The owner with `publish`, or a manager. It comes back paused, so a person resumes it on purpose.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/people': {
    put: {
      summary: 'Change who owns and edits a workflow (ADR 0088)',
      'x-xo-permission': 'read',
      description: 'Body `{ owner?, editors? }`, members of the workspace. The owner or a manager.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/runs': {
    get: {
      summary: 'Run history (ADR 0088)',
      'x-xo-permission': 'read',
      description:
        'Newest first: who or what started each run (person, schedule, retry), the version it ran, its outcome (running, succeeded, failed, cancelled, interrupted) and counts. A run the server stopped in the middle of reads as interrupted.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/runs/{runId}/cancel': {
    post: {
      summary: 'Cancel a run in progress (ADR 0088)',
      'x-xo-permission': 'author',
      description:
        '202: the run stops before its next document; what it recorded stays recorded and the rest waits for the next run. 412 when the run is not in progress.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/runs/{runId}/retry': {
    post: {
      summary: 'Run again after a failed, cancelled or interrupted run (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'A run reads only documents not yet processed, so this continues where the earlier one stopped. Runs the live version.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/duplicate': {
    post: {
      summary: 'Duplicate a workflow (ADR 0088)',
      'x-xo-permission': 'author',
      description:
        'Body `{ name?, of? }` (`of: draft` copies the draft). A new, unpublished workflow with its own ledger; it runs only once published.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extensions/{extensionId}/template': {
    post: {
      summary: 'Save a workflow as a template (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'Body `{ name?, description? }`. The live design (or the draft of one never published).',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extension-templates': {
    get: {
      summary: 'Templates for new workflows (ADR 0088)',
      'x-xo-permission': 'read',
      description: 'The workspace’s own templates and the instance’s proven patterns (`builtIn`).',
      parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extension-templates/{templateId}/use': {
    post: {
      summary: 'Create a workflow from a template (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'Body `{ name? }`. A new, unpublished workflow; it goes through the same stages to its first version.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'templateId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
  '/workspaces/{workspaceId}/extension-templates/{templateId}': {
    delete: {
      summary: 'Delete a template (ADR 0088)',
      'x-xo-permission': 'author',
      description: 'Who saved it, or a manager.',
      parameters: [
        { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'templateId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        '200': { description: 'OK' },
        '403': { description: 'Not allowed for this caller' },
        '404': { description: 'No such workflow' },
        '412': { description: 'Not in a state that allows this' },
      },
    },
  },
};

/** S8: what every SCIM route can answer (SCIM's own shapes, application/scim+json). */
const SCIM_RESPONSES = {
  '200': { description: 'SCIM (application/scim+json)' },
  '401': { description: 'No valid provisioning token (SCIM error)' },
  '429': { description: 'Too many failed token checks from this address' },
};

export const openApiDocument = {
  openapi: '3.0.3',
  info: {
    title: 'XO Platform API',
    version: '0.1.0',
    description:
      'HTTP service over @xo/registry, @xo/package-sdk, and @xo/runtime, plus an isolated adapter over the compiler pipeline. See apps/api/README.md for the framework choice, the compiler-isolation boundary, and known limitations. AUTH (P1.0 M1): every route except /health and /openapi.json requires Authorization: Bearer <API key> or, only when the server is configured for OIDC, Bearer <OIDC access token> from the one configured issuer (the verified issuer+subject must have an operator-written binding; unbound subjects get 401). A key authenticates only if its server-side record is bound to a valid principal (kind human|service, stable id, optional orgId); keys issued before M1 have no binding and receive 401 until the operator re-issues them with an explicit --kind (scripts/manage-keys.ts). A principal identifies the initiator for attribution only — it grants NO permission, and capability-level authorization is NOT yet enforced on every execution path (planned P1.0 M2). WORKSPACE ROLES: a workspace has an owner (always admin) and members with a role — admin, publisher, reviewer or viewer. Each workspace route documents the permission it needs in x-xo-permission (read, author, publish, review, audit, manage). A caller who is not a member gets 404; a member lacking the permission gets 403 and the attempt is written to the audit log. Workspace roles are separate from, and checked before, capability-level runtime authorization. This document does not describe a production-ready security posture.',
  },
  security: [{ bearerAuth: [] }],
  // D1: every route is served at `/v1/…` (its versioned address) and, as the same route, without the prefix. See
  // docs/API_VERSIONING.md for what may change within a version and how a route is retired.
  servers: [
    { url: 'http://localhost:4000/v1', description: 'Version 1: the address integrations should use' },
    { url: 'http://localhost:4000', description: 'The same routes without the version prefix (Studio and older clients)' },
  ],
  paths: {
    ...studioPaths,
    ...platformPaths,
    ...passwordAuthPaths,
    '/health': {
      get: {
        summary: 'Liveness check',
        security: [],
        responses: {
          '200': {
            description: 'OK',
            content: { 'application/json': { schema: { type: 'object', properties: { status: { type: 'string' } } } } },
          },
        },
      },
    },
    '/ready': {
      get: {
        summary: 'Readiness with reasons: instance checks plus inference-provider CONFIGURATION status (never calls the provider)',
        responses: {
          '200': {
            description:
              'Every check passed (status "ok"). checks lists storage, schema, instance-lock, knowledge-store (when the knowledge base is in PostgreSQL) and scheduler with a reason each. inference.state is unconfigured|configured|invalid; "configured" does NOT mean the provider is reachable (providerReachable is always "not_checked") or that inference works (inferenceVerified is always false). Never includes credentials.',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { status: { type: 'string' }, checks: { type: 'array' }, inference: { type: 'object' } },
                },
              },
            },
          },
          '503': { description: 'A check failed (status "not-ready"); the failing check says why.' },
        },
      },
    },
    '/readyz': {
      get: {
        summary: 'Readiness for load balancers and orchestrators (UW-17): check names and results only, no credential needed',
        security: [],
        responses: {
          '200': { description: 'Ready: { status: "ready", checks: [{ name, ok }] }' },
          '503': { description: 'Not ready: { status: "not-ready", checks: [{ name, ok }] }; the reasons are on the authenticated /ready' },
        },
      },
    },
    '/metrics': {
      get: {
        summary: 'Prometheus metrics (UW-17), for a scraper sending Authorization: Bearer <XO_METRICS_TOKEN>',
        security: [],
        responses: {
          '200': {
            description:
              'text/plain; version=0.0.4. Requests by method, route template and status class; durations; build and process gauges.',
          },
          '401': { description: 'Missing or wrong metrics token (an API key is not one)' },
          '404': { description: 'XO_METRICS_TOKEN is not configured, so metrics are off' },
        },
      },
    },
    '/openapi.json': {
      get: { summary: 'This document', security: [], responses: { '200': { description: 'OK' } } },
    },

    // Present only when the server is configured for Google sign-in (XO_API_GOOGLE_CLIENT_ID); see docs/studio/AUTH_API_CONTRACT.md.
    '/auth/login-challenge': {
      post: {
        summary: 'Start a Google sign-in: issue a single-use, 5-minute challenge (server nonce)',
        security: [],
        responses: {
          '201': { description: 'challengeId, nonce, expiresAt' },
          '429': { description: 'Rate limited, or too many outstanding challenges' },
        },
      },
    },
    '/auth/session': {
      post: {
        summary: 'Exchange a Google ID token, or an authorization code, (for that challenge) for an XO session',
        description:
          'Send exactly one of idToken, or code + codeVerifier + redirectUri. With a code, the API redeems it at Google with the OAuth client secret (server configuration only; 501 when not configured) and then continues with the ID token it obtains. The ID token is verified independently (signature, issuer, audience, expiry, the nonce of THIS challenge) and used once; it is never an API credential. The verified identity must have an operator-written binding (401 XO_AUTH_IDENTITY_UNBOUND otherwise). The challenge is consumed whether or not the exchange succeeds.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['challengeId'],
                properties: {
                  challengeId: { type: 'string' },
                  idToken: { type: 'string' },
                  code: { type: 'string' },
                  codeVerifier: { type: 'string', description: 'RFC 7636 PKCE verifier (43-128 unreserved characters)' },
                  redirectUri: {
                    type: 'string',
                    description: 'Exactly http://127.0.0.1:<port>/callback, the loopback address Studio listened on',
                  },
                },
              },
            },
          },
        },
        responses: {
          '201': { description: 'accessCredential (xoas_, 15 min), refreshCredential (xoar_), expiry times' },
          '401': { description: 'Challenge invalid, ID token invalid or expired, or identity unbound' },
          '400': { description: 'Malformed request (both or neither of idToken/code, or an invalid code, verifier or redirect address)' },
          '429': { description: 'Rate limited' },
          '501': { description: 'A code was sent but server-side code exchange is not configured' },
          '503': { description: 'Signing keys or the identity provider unavailable (fail closed)' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        summary: 'Rotate a session refresh credential',
        description: 'Single use. Presenting a used credential revokes the whole session.',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['refreshCredential'], properties: { refreshCredential: { type: 'string' } } },
            },
          },
        },
        responses: {
          '200': { description: 'New credential pair' },
          '401': { description: 'Invalid, expired, reused or identity unbound' },
          '429': { description: 'Rate limited' },
        },
      },
    },
    '/auth/logout': {
      post: {
        summary: 'Revoke the calling XO session (authenticated with its access credential)',
        responses: {
          '204': { description: 'Session revoked' },
          '400': { description: 'Not an XO session credential' },
          '401': { description: 'Not authenticated' },
        },
      },
    },

    '/me': {
      get: {
        summary: 'Who is signed in, and whether this instance emails invitations',
        responses: { '200': { description: '{ identityId, email?, emailsInvitations }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/me/invitations': {
      get: {
        summary: "Open invitations addressed to the caller's verified email",
        responses: { '200': { description: '{ invitations }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/me/invitations/{invitationId}/accept': {
      post: {
        summary: 'Accept an invitation addressed to you',
        responses: {
          '200': { description: '{ workspaceId, role }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not found' },
        },
      },
    },
    '/me/invitations/{invitationId}/decline': {
      post: {
        summary: 'Decline an invitation addressed to you',
        responses: { '200': { description: '{ declined }' }, '401': { description: 'Not signed in' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/opened': {
      post: {
        summary: 'Remember that you opened this workspace',
        responses: {
          '200': { description: '{ lastOpenedAt }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not found' },
        },
      },
    },
    '/workspaces/{workspaceId}/leave': {
      post: {
        summary: 'Remove your own access (not for the owner)',
        responses: {
          '200': { description: '{ left }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not found' },
          '412': { description: 'The owner cannot leave' },
        },
      },
    },
    '/invitations/accept': {
      post: {
        summary: 'Join a workspace with an invitation link',
        description:
          'Body { token }. The caller must be signed in. Every way a link can fail (unknown, another workspace, expired, used, taken back) answers the same 404. A caller who already has access gets 409 and the link is not used up. Accepting never changes the role of an existing member. Single use is kept inside one API process.',
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { type: 'object', required: ['token'], properties: { token: { type: 'string' } } } } },
        },
        responses: {
          '200': { description: '{ workspaceId, role }' },
          '400': { description: 'Invalid request' },
          '404': { description: 'No such invitation' },
          '409': { description: 'You already have access' },
        },
      },
    },
    '/organizations': {
      post: {
        summary: 'Create an organization (P-1); the caller is its owner',
        description:
          'Body `{ name }` (1-120 characters). Organizations are the tenant above workspaces (ADR 0061): one database per organization, its own audit log, members with a role (owner, admin, member).',
        responses: {
          '201': { description: '{ orgId, name, role: "owner", personal, memberCount, createdAt }' },
          '400': { description: 'Bad name' },
          '401': { description: 'Not signed in' },
        },
      },
      get: {
        summary: "The caller's organizations, with the caller's role",
        responses: { '200': { description: '{ organizations: [...] }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/organizations/{orgId}': {
      get: {
        summary: 'An organization and its members (any member; anyone else gets 404)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Organization with members' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not a member, or no such organization' },
        },
      },
    },
    '/organizations/{orgId}/members': {
      post: {
        summary: 'Add a member (owner or admin; only an owner adds an owner; needs a recent sign-in)',
        description:
          'Body `{ identityId, role: "owner"|"admin"|"member" }`. Recorded in the organization audit log. An organization role alone opens no workspace.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ member }' },
          '400': { description: 'Bad body' },
          '401': { description: 'Not signed in or needs a recent sign-in' },
          '403': { description: "The caller's role cannot" },
          '404': { description: 'Not a member' },
          '409': { description: 'Already a member' },
        },
      },
    },
    '/organizations/{orgId}/members/{identityId}': {
      patch: {
        summary: "Change a member's role (owner or admin; owners only for owner changes; the last owner stays)",
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'identityId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ member }' },
          '401': { description: 'Not signed in' },
          '403': { description: "The caller's role cannot" },
          '404': { description: 'Not a member' },
          '412': { description: 'It would leave no owner' },
        },
      },
      delete: {
        summary: 'Remove a member, and from every workspace of the organization',
        description:
          'Refused (412) while they own a workspace of the organization, or when they are the last owner. Answers `{ removed, fromWorkspaces }`.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'identityId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ removed, fromWorkspaces }' },
          '401': { description: 'Not signed in' },
          '403': { description: "The caller's role cannot" },
          '404': { description: 'Not a member' },
          '412': { description: 'Owns a workspace, or the last owner' },
        },
      },
    },
    '/organizations/{orgId}/workspaces': {
      get: {
        summary: "The organization's workspaces: ids, names, owner, member counts (owner, admin). No content.",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ workspaces }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Members cannot' },
          '404': { description: 'Not a member' },
        },
      },
    },
    '/organizations/{orgId}/registry': {
      get: {
        summary: "X4: the organisation's hosted catalogue: its address, who can read it, its tokens (owner, admin)",
        description: 'On an instance that does not host registries: `{ hosting: false }`. Tokens are listed without their secrets.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ hosting, catalogue, url, visibility, tokens, packages }' },
          '403': { description: 'Not an owner or admin' },
          '404': { description: 'Not a member' },
        },
      },
      put: {
        summary:
          'X4: who can read the catalogue (owner, admin, recent sign-in). Body `{ visibility: private | public }`; publishing always needs a token',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'The catalogue' },
          '400': { description: 'Not a visibility' },
          '412': { description: 'This instance does not host registries' },
        },
      },
    },
    '/organizations/{orgId}/registry/tokens': {
      post: {
        summary:
          'X4: make a registry token (owner, admin, recent sign-in). Body `{ scope: read | publish | runner, label, publicKeyPem? }`; the secret is shown once. X6: a runner token is made with the runner server’s signing key (`publicKeyPem`), and its re-runs are certified',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ token, secret }' },
          '400': { description: 'Bad scope or label' },
          '412': { description: 'Too many tokens, or no hosting' },
        },
      },
    },
    '/organizations/{orgId}/registry/sales': {
      get: {
        summary: "X5: what the catalogue sells and what it owes: each XO's license, the orders, and the settlement ledger (owner, admin)",
        description:
          'The ledger is checked as it is read (`verified`; `problem` names the first entry that does not check out). `balances`: per recipient and currency, what was earned (net of refunds), paid out, and is owed. `?ledger=test|live` (default: test when the instance takes test payments).',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledger', in: 'query', required: false, schema: { type: 'string', enum: ['test', 'live'] } },
        ],
        responses: {
          '200': {
            description:
              '{ payments, platformBps, xos: [{ name, license }], orders, settlement: { ledger, verified, problem?, balances, entries, entryCount } }',
          },
          '403': { description: 'Not an owner or admin' },
          '412': { description: 'This instance does not host registries' },
        },
      },
    },
    '/organizations/{orgId}/registry/licenses/{name}': {
      put: {
        summary: "X5: set an XO's license and royalty split (owner, admin, recent sign-in)",
        description:
          'Body `{ licenseType: free | commercial_per_seat | commercial_org, price?: { amount (smallest unit), currency }, maxSeats?, terms: { redistribution, derivativeWorks, trainingOnOutputs, jurisdictionRestrictions }, royaltySplit: [{ role, recipient, bps }], expectedRevision? }`. The split sums to 10000 basis points. Orders keep the revision they were bought under.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ name, license }' },
          '400': { description: 'Bad license' },
          '404': { description: 'No such XO in the catalogue' },
          '412': { description: 'Changed since it was read' },
          '422': { description: 'The royalty split does not sum to 10000, or names a recipient twice' },
        },
      },
    },
    '/organizations/{orgId}/registry/orders/{orderId}/end': {
      post: {
        summary: 'X5: revoke or refund a license (owner, admin, recent sign-in). Body `{ how: revoked | refunded, reason }`',
        description:
          'Revoked: the license fetches nothing more. Refunded: also reverses its sale in the ledger (a contributor already paid then owes their share back). The money itself is refunded in the payment provider. An unpaid order is cancelled.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'orderId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ order, changed, note? }' },
          '400': { description: 'Bad how or reason' },
          '404': { description: 'No such order' },
        },
      },
    },
    '/organizations/{orgId}/registry/payouts': {
      post: {
        summary:
          'X5: record royalties paid to a contributor (owner, recent sign-in). Body `{ recipient, amount, currency, reference, ledger? }`',
        description: 'The money is sent outside XO (a bank transfer); this records it, never more than the recipient is owed.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ entry }' },
          '400': { description: 'Bad amount, currency or reference' },
          '403': { description: 'Not an owner' },
          '412': { description: 'More than they are owed' },
        },
      },
    },
    '/organizations/{orgId}/registry/mirrors': {
      get: {
        summary: 'X20: the catalogues this one mirrors, each with its last sync, and its federation peers (owner, admin)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ mirrors, peers }' }, '403': { description: 'Not an owner or admin' } },
      },
      post: {
        summary: 'X20: mirror another catalogue (owner, admin, recent sign-in). Body `{ url, token? }`',
        description:
          'The source is read once now (so a wrong address or token is said at once). Its token is kept sealed (XO_CREDENTIALS_KEY). A catalogue does not mirror itself; at most 10 sources.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ mirror }' },
          '400': { description: 'Not a catalogue address, or this catalogue itself' },
          '409': { description: 'Already a source' },
          '412': { description: 'The source refused the token, or no XO_CREDENTIALS_KEY' },
        },
      },
    },
    '/organizations/{orgId}/registry/mirrors/{mirrorId}': {
      delete: {
        summary: 'X20: stop mirroring a catalogue (what was brought in stays) (owner, admin)',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'mirrorId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ mirror }' }, '404': { description: 'No such mirror' } },
      },
    },
    '/organizations/{orgId}/registry/mirrors/{mirrorId}/sync': {
      post: {
        summary: 'X20: bring in what the source holds and this catalogue does not, by Merkle root (owner, admin)',
        description:
          'Each archive is checked as a publish is (schema, every hash, the Merkle root, which must be the id the source listed, the trust policy) and kept byte for byte. A version held here with other content is refused, never overwritten. At most 200 a sync.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'mirrorId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ report: { at, listed, fetched, already, refused, remaining } }' },
          '404': { description: 'No such mirror' },
          '412': { description: 'The source refused the token' },
        },
      },
    },
    '/organizations/{orgId}/registry/peers': {
      put: {
        summary: 'X20: the catalogues this one federates with, listed in discovery (owner, admin, recent sign-in). Body `{ peers: [url] }`',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ peers }' }, '400': { description: 'Not catalogue addresses, or more than 50' } },
      },
    },
    '/organizations/{orgId}/registry/signers': {
      get: {
        summary: 'L6: the signers the catalogue vouches for on its trust list, and whether each key is in force (owner, admin)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: '{ sequence, maxAgeHours, delayHours, signers: [{ keyId, signerDid, notBefore, status, inForce, revocation? }] }',
          },
          '403': { description: 'Not an owner or admin' },
        },
      },
      post: {
        summary: "L6: vouch for a signer's Ed25519 key (owner, admin, recent sign-in). Body `{ signerDid, publicKeyPem, comment? }`",
        description:
          "A signer's first key is in force at once; a further key (a rotation) only after XO_SIGNING_KEY_DELAY_HOURS (default 72), so a key added from a taken-over account cannot be used straight away.",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ signer }' },
          '400': { description: 'Not an identity or not an Ed25519 key' },
          '409': { description: 'Already on the list' },
        },
      },
    },
    '/organizations/{orgId}/registry/signers/{keyId}/revoke': {
      post: {
        summary:
          'L6: revoke a key on the trust list (owner, admin, recent sign-in). Body `{ reason: "retired" | "compromised", comment? }`',
        description:
          'Retired: what the key signed before stays valid where it was installed. Compromised: nothing it signed is trusted, wherever it was installed, once readers read the list again. A retired key can later be found compromised.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'keyId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ signer }' }, '400': { description: 'No reason' }, '404': { description: 'No such key' } },
      },
    },
    '/organizations/{orgId}/registry/signers/settings': {
      put: {
        summary: 'L6: how long readers may rely on the trust list before reading it again, 1 to 720 hours (owner, admin, recent sign-in)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ sequence, maxAgeHours }' }, '400': { description: 'Out of range' } },
      },
    },
    '/organizations/{orgId}/registry/partners': {
      get: {
        summary:
          "M10: the catalogue's partner agreements, each with its state, terms, who signed for the firm and the XOs it publishes (owner, admin)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ partners }' }, '403': { description: 'Not an owner or admin' } },
      },
      post: {
        summary:
          'M10: offer a firm a partner agreement (owner, admin, recent sign-in). Body `{ partner, commissionBps, namespace, months }`',
        description:
          'Signed by this instance. Answers the agreement and a one-time code: the firm’s XO server accepts it with both, countersigning with its own key. A namespace is a name prefix ending in "-", "." or "_"; namespaces never overlap.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ agreement, code }' },
          '400': { description: 'Bad terms' },
          '409': { description: 'The namespace overlaps another partner’s' },
        },
      },
    },
    '/organizations/{orgId}/registry/partners/{agreementId}/end': {
      post: {
        summary:
          "M10: end a partner agreement (owner, admin, recent sign-in). Body `{ reason }`: the partner's token stops and its XOs are no longer sold; licences sold stay in force",
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'agreementId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ agreement }' }, '404': { description: 'No such agreement' } },
      },
    },
    '/organizations/{orgId}/registry/verification': {
      get: {
        summary:
          "X6: the catalogue's score checks: its tolerance, its verified runners, every challenge and each challenger's record (owner, admin)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ tolerancePoints, runners, challenges, challengers }' },
          '403': { description: 'Not an owner or admin' },
          '412': { description: 'This instance does not host registries' },
        },
      },
      put: {
        summary:
          'X6: how far, in percentage points, a re-measured score may differ before the claim is revised (owner, admin, recent sign-in)',
        description: 'Body `{ tolerancePoints }`: 0.5 to 20, in tenths (3 unless set).',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ tolerancePoints }' }, '400': { description: 'Out of range' } },
      },
    },
    '/organizations/{orgId}/registry/challenges/{challengeId}/invalid': {
      post: {
        summary:
          'X6: end a challenge whose task set is invalid (mislabelled answers, out of domain); the score stands as it was (owner, admin, recent sign-in)',
        description: 'Body `{ reason }`. The challenge and its reason stay in the record.',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'challengeId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ challenge }' },
          '400': { description: 'No reason' },
          '404': { description: 'No such challenge' },
          '412': { description: 'Already decided' },
        },
      },
    },
    '/organizations/{orgId}/registry/tokens/{tokenId}': {
      delete: {
        summary: 'X4: revoke a registry token at once (owner, admin)',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'tokenId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ token }' }, '404': { description: 'No such token' } },
      },
    },
    '/organizations/{orgId}/domains': {
      get: {
        summary: "The organization's company domains, each with its state and the DNS TXT record it needs (owner, admin)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ domains }' }, '404': { description: 'Not a member' } },
      },
      post: {
        summary:
          'Claim a company domain (owner, recent sign-in). Body `{ domain }`. Never a public mail domain; one organization per domain (409). People with a verified address at a verified domain join as members when they sign in (ADR 0077).',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ domain }' },
          '400': { description: 'Not claimable' },
          '409': { description: 'Claimed by another organization' },
        },
      },
    },
    '/organizations/{orgId}/domains/{domain}/verify': {
      post: {
        summary: 'Look for the domain’s DNS TXT record now (owner, admin); a domain is checked again every day by itself',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'domain', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ domain, problem? }' }, '404': { description: 'No such claim' } },
      },
    },
    '/organizations/{orgId}/domains/{domain}': {
      delete: {
        summary: 'Release a company domain (owner)',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'domain', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ released }' }, '404': { description: 'No such claim' } },
      },
    },
    '/organizations/{orgId}/audit/events': {
      get: {
        summary: "The organization's own audit log (owner, admin): creation and membership changes",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ events }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Members cannot' },
          '404': { description: 'Not a member' },
        },
      },
    },
    '/organizations/{orgId}/invites': {
      post: {
        summary: 'Invite someone (owner, admin; only an owner invites an owner; needs a recent sign-in) (P-2)',
        description:
          'Body `{ role, email? }`. The code is returned once (only its digest is kept) and mailed when the instance has a mail service and an email is given. Valid 7 days, single use.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ inviteId, role, expiresAt, mailed, code }' },
          '400': { description: 'Bad body' },
          '401': { description: 'Not signed in' },
          '403': { description: "The caller's role cannot" },
          '404': { description: 'Not a member' },
        },
      },
      get: {
        summary: 'Pending invites, never their codes (owner, admin)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ invites }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Members cannot' },
          '404': { description: 'Not a member' },
        },
      },
    },
    '/organizations/{orgId}/invites/{inviteId}': {
      delete: {
        summary: 'Revoke an invite (owner, admin)',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'inviteId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '204': { description: 'Revoked' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Members cannot' },
          '404': { description: 'Not a member, or no such invite' },
        },
      },
    },
    '/organizations/import': {
      post: {
        summary: 'Restore an organization from its archive (an owner of it, or the instance operator; recent sign-in) (S15)',
        description:
          'The body is the tar archive from `POST /organizations/{orgId}/export?format=archive`, streamed (up to `XO_ORG_IMPORT_MAX_GB`, default 100). Each entry is staged and hashed as it arrives; then the manifest is checked (every entry present, sizes and SHA-256 equal, no path leaving its root). Refused, with nothing written, when the archive was cut short or altered (400), the person is not an owner of the exported organization nor the instance operator (403), or the organization or one of its workspaces already exists here (409). Answers `{ orgId, workspaces, files, bytes }`. Audited as organization.imported with counts.',
        responses: {
          '201': { description: '{ orgId, workspaces, files, bytes }' },
          '400': { description: 'Not a complete, unaltered archive' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not an owner of the exported organization' },
          '409': { description: 'Already here' },
        },
      },
    },
    '/organizations/{orgId}/export': {
      post: {
        summary: 'Export everything the organization holds, as one archive (owner; recent sign-in) (P-2)',
        description:
          "Archive `xo.organization-export.v1`: the organization record and audit log, each workspace's record and files, and its knowledge base copied (and verified) into a file store; each file with its SHA-256. The JSON form is refused over 512 MB. S15: with `?format=archive` the answer is a tar stream (`xo.organization-export.v2`, `application/x-tar`) produced while it downloads, at any size: an entry per file and, last, `manifest.json` with every file's path, size and SHA-256. Nothing is assembled in memory or left on disk. Restore it with `POST /organizations/import`.",
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['archive'] } },
        ],
        responses: {
          '200': { description: 'OrganizationArchive (attachment)' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Only an owner' },
          '404': { description: 'Not a member' },
          '412': { description: 'Too large to export' },
        },
      },
    },
    '/organizations/{orgId}/deletion': {
      post: {
        summary: 'Ask to delete the organization (owner; recent sign-in; body { confirmName }) (P-2)',
        description:
          "Starts a grace period of XO_ORG_DELETION_GRACE_DAYS (default 14). Meanwhile nothing is removed, every workspace of the organization is closed (404), and an owner may export or cancel. Afterwards the instance removes its workspaces' records and files and the organization's directory (record, audit log, invites, knowledge database); the instance audit keeps one organization.deleted event (ids and counts). S9: the purge erases every workspace completely (files, knowledge rows in SQLite or PostgreSQL, instance references, records), checks that nothing is left, and issues a signed certificate of deletion under the certificateId returned here (GET /deletion-certificates/{certificateId}).",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '202': { description: '{ deletion: { requestedAt, requestedBy, purgeAfter, certificateId }, graceDays }' },
          '400': { description: 'confirmName does not match' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Only an owner' },
          '404': { description: 'Not a member' },
        },
      },
      delete: {
        summary: 'Cancel a pending deletion (owner)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ cancelled: true }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Only an owner' },
          '404': { description: 'Not a member' },
          '412': { description: 'None pending' },
        },
      },
    },
    '/workspaces/{workspaceId}/retention': {
      get: {
        summary: "Retention in effect: instance defaults and maximum, this workspace's limits, and the last sweep (S12)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ instance, workspace, effective, kept, lastSweep }' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/retention/sweep': {
      post: {
        summary: 'Run the retention sweep now (manage; body { dryRun? }; a real sweep needs a recent sign-in) (S12)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ report: { at, dryRun, limits, removed, keptUnfinished } }' },
          '401': { description: 'The sign-in is not recent' },
          '403': { description: 'Needs the manage permission' },
        },
      },
    },
    '/organizations/{orgId}/encryption': {
      get: {
        summary: "Encryption at rest: whether data is sealed, whose key wraps it, each workspace's data keys (owner or admin) (S4)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ atRest, key: { mode, keyId?, installedAt?, revokedAt? }, workspaces }' },
          '404': { description: 'Not a member' },
        },
      },
    },
    '/organizations/{orgId}/encryption/key': {
      put: {
        summary:
          "Install, replace or restore the organization's own key (owner; recent sign-in; body { key }: 256 bits, base64 or hex) (S4)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ keyId, rewrapped, restored }' },
          '400': { description: 'Not a 256-bit random key' },
          '412': { description: 'Data is not sealed at rest on this instance' },
          '423': { description: 'Not the key that was revoked (nothing changed)' },
        },
      },
      delete: {
        summary:
          "Revoke the organization's key: every workspace of it is locked (423) until the same key is supplied (owner; recent sign-in; body { confirmName }) (S4)",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ revoked, revokedAt }' },
          '400': { description: 'confirmName does not match' },
          '412': { description: 'No key of its own' },
        },
      },
    },
    '/organizations/{orgId}/encryption/rotate': {
      post: {
        summary: 'Rotate every workspace data key and reseal what it holds (owner; recent sign-in) (S4)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ workspaces, resealed, retired }' }, '423': { description: 'The key was revoked' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests': {
      post: {
        summary:
          "Record a data principal's request: { kind: access | correction | erasure, subject, verification, reference?, dueDays? } (manage) (S3)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: '{ request }' }, '400': { description: 'Invalid' }, '403': { description: 'Needs manage' } },
      },
      get: {
        summary: 'Every data request: kind, status, due date, overdue (never the person) (manage) (S3)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ requests }' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}': {
      get: {
        summary: 'One data request, with where the person was found (manage) (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ request }' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}/search': {
      post: {
        summary: 'Find the person in documents, knowledge, chats, conversations, runs and ledgers (counts and ids only) (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '412': { description: 'Not this kind of request, or closed' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}/export': {
      post: {
        summary: 'Access: the person’s copy, as an attachment (recent sign-in) (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '412': { description: 'Not this kind of request, or closed' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}/correct': {
      post: {
        summary: 'Correction: { corrections: [{ from, to }] } (recent sign-in) (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '412': { description: 'Not this kind of request, or closed' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}/erase': {
      post: {
        summary:
          'Erasure: { deleteSources? } removes them from chats, deletes chosen documents, proposes retiring knowledge, adds them to do-not-contact (recent sign-in) (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '412': { description: 'Not this kind of request, or closed' } },
      },
    },
    '/workspaces/{workspaceId}/data-requests/{requestId}/close': {
      post: {
        summary: '{ outcome: completed | refused, note } (S3)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'requestId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '412': { description: 'Not this kind of request, or closed' } },
      },
    },
    '/system-mail/events': {
      post: {
        summary:
          "The mail provider's events (no sign-in; signed with XO_SYSTEM_MAIL_WEBHOOK_SECRET: XO HMAC x-xo-signature, Svix, or HTTP Basic) (O7)",
        description:
          'Postmark, Resend, SendGrid or XO shapes. A hard bounce or a complaint puts the address on the suppression list: XO sends it nothing more until an operator lifts it.',
        responses: {
          '200': { description: '{ received, suppressed }' },
          '401': { description: 'Not signed' },
          '404': { description: 'No webhook secret configured' },
        },
      },
    },
    '/instance/system-mail': {
      get: {
        summary: 'Whether system mail is configured, the provider and the sender (instance operators only) (O7)',
        responses: { '200': { description: '{ configured, provider?, from?, events? }' }, '404': { description: 'Not an operator' } },
      },
    },
    '/instance/system-mail/suppressions': {
      delete: {
        summary: 'Lift a bounce or complaint suppression: { address } (instance operators only) (O7)',
        responses: { '200': { description: '{ lifted }' }, '404': { description: 'Not an operator' } },
      },
    },
    '/status': {
      get: {
        summary: 'Public status: components and incidents of the last 14 days (no sign-in; HTML for a browser, JSON otherwise) (O9)',
        responses: { '200': { description: '{ overall, updatedAt, components, incidents }' } },
      },
    },
    '/instance/incidents': {
      post: {
        summary: 'Post an incident: { title, impact: minor | major | critical, message } (instance operators) (O9)',
        responses: { '201': { description: '{ incident }' }, '404': { description: 'Not an operator' } },
      },
    },
    '/instance/incidents/{incidentId}': {
      patch: {
        summary: 'Update an incident: { status, message } (instance operators) (O9)',
        parameters: [{ name: 'incidentId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ incident }' }, '404': { description: 'Not found' } },
      },
    },
    '/support/requests': {
      post: {
        summary: 'Open a support request: { severity: 1-4, subject, description, workspaceId? }; severity 1-2 pages on-call (M7)',
        responses: { '201': { description: '{ request: { requestId, respondBy, escalated } }' }, '400': { description: 'Invalid' } },
      },
      get: { summary: 'Your support requests (M7)', responses: { '200': { description: '{ requests }' } } },
    },
    '/instance/support/requests': {
      get: {
        summary: 'Every support request, with overdue first responses flagged (instance operators) (M7)',
        responses: { '200': { description: '{ requests }' } },
      },
    },
    '/instance/support/requests/{requestId}': {
      patch: {
        summary: 'Update a support request: { status, note } (instance operators) (M7)',
        parameters: [{ name: 'requestId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ request }' } },
      },
    },
    '/organizations/{orgId}/support-access': {
      post: {
        summary:
          'Let a named XO support engineer in, time-boxed: { supportIdentityId, role?, hours, reason, ticket } (owner; recent sign-in) (O9)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: '{ grant }' }, '400': { description: 'Not XO support, or invalid' } },
      },
      get: {
        summary: 'Support grants, live and past (owner or admin) (O9)',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ grants }' } },
      },
    },
    '/organizations/{orgId}/support-access/{grantId}': {
      delete: {
        summary: 'End a support grant now (owner) (O9)',
        parameters: [
          { name: 'orgId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'grantId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ grant }' } },
      },
    },
    '/deletion-certificates/{certificateId}': {
      get: {
        summary: 'A certificate of deletion (any signed-in person holding its id) (S9)',
        description:
          'What was erased (ids and counts only), every residue check and its result, whether erasure was complete, what is retained on purpose, and an Ed25519 signature by the instance key.',
        parameters: [{ name: 'certificateId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ certificate }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'No such certificate' },
        },
      },
    },
    '/deletion-certificates/verify': {
      post: {
        summary: 'Verify a certificate of deletion against this instance keyring (body { certificate }) (S9)',
        responses: { '200': { description: '{ valid, keyId?, reason? }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/instance/deletion-certificates': {
      get: {
        summary: 'Every certificate of deletion (instance operators only; 404 for anyone else) (S9)',
        responses: {
          '200': { description: '{ certificates: [{ certificateId, subject, erasedAt, complete, workspaces }] }' },
          '404': { description: 'Not an operator' },
        },
      },
    },
    '/organizations/{orgId}/scim-tokens': {
      get: {
        summary: 'Provisioning (SCIM) for the organization: on or off, its tokens (never the secrets) and the base URL (owners) (S8)',
        responses: {
          '200': { description: '{ enabled, scimBaseUrl, provisionedUsers, tokens: [{ tokenId, createdBy, createdAt, lastUsedAt? }] }' },
          '403': { description: 'Not an owner' },
          '404': { description: 'Not a member of the organization' },
        },
      },
      post: {
        summary: 'Create a provisioning token for the organization’s directory, shown once (owners, recent sign-in) (S8)',
        description:
          'Provisioning turns on with the first token: from then on, only users the directory provisioned and keeps active join by the organization’s verified domains, and deactivating or deleting one removes them from the organization and its workspaces. At most 5 tokens. Recorded in the organization’s audit log (organization.scim_token_created).',
        responses: {
          '201': { description: '{ tokenId, token: "xoscim_…", createdAt, scimBaseUrl }' },
          '401': { description: 'A recent sign-in is needed (XO_AUTH_STEP_UP_REQUIRED)' },
          '403': { description: 'Not an owner' },
          '404': { description: 'Not a member of the organization' },
          '412': { description: 'Five tokens already, or the organization is being deleted' },
        },
      },
    },
    '/organizations/{orgId}/scim-tokens/{tokenId}': {
      delete: {
        summary: 'Revoke a provisioning token; revoking the last turns provisioning off (owners, recent sign-in) (S8)',
        responses: {
          '200': { description: '{ revoked }' },
          '401': { description: 'A recent sign-in is needed (XO_AUTH_STEP_UP_REQUIRED)' },
          '403': { description: 'Not an owner' },
          '404': { description: 'Not a member, or no such token' },
        },
      },
    },
    '/scim/v2/ServiceProviderConfig': {
      get: { summary: 'SCIM 2.0: what this service provider supports (provisioning token) (S8)', responses: SCIM_RESPONSES },
    },
    '/scim/v2/ResourceTypes': { get: { summary: 'SCIM 2.0: the resource types (User only) (S8)', responses: SCIM_RESPONSES } },
    '/scim/v2/ResourceTypes/{id}': { get: { summary: 'SCIM 2.0: one resource type (S8)', responses: SCIM_RESPONSES } },
    '/scim/v2/Schemas': { get: { summary: 'SCIM 2.0: the User attributes XO keeps (S8)', responses: SCIM_RESPONSES } },
    '/scim/v2/Schemas/{id}': { get: { summary: 'SCIM 2.0: one schema (S8)', responses: SCIM_RESPONSES } },
    '/scim/v2/Users': {
      get: {
        summary:
          'SCIM 2.0: the provisioned users (filter attribute eq "value" on userName, externalId, id, emails.value; startIndex, count up to 200) (S8)',
        responses: { ...SCIM_RESPONSES, '400': { description: 'invalidFilter' } },
      },
      post: {
        summary: 'SCIM 2.0: provision a user (they join when they first sign in through a verified domain) (S8)',
        responses: {
          ...SCIM_RESPONSES,
          '201': { description: 'The User, with Location' },
          '400': { description: 'invalidValue / invalidSyntax' },
          '409': { description: 'uniqueness: that userName is provisioned already' },
        },
      },
    },
    '/scim/v2/Users/{id}': {
      get: { summary: 'SCIM 2.0: one provisioned user (S8)', responses: { ...SCIM_RESPONSES, '404': { description: 'No such user' } } },
      put: {
        summary: 'SCIM 2.0: replace a user; active false removes them from the organization and its workspaces (S8)',
        responses: {
          ...SCIM_RESPONSES,
          '404': { description: 'No such user' },
          '409': { description: 'uniqueness, the last owner, or no seat left to reactivate' },
        },
      },
      patch: {
        summary: 'SCIM 2.0: change a user (PatchOp; the forms Okta and Entra ID send) (S8)',
        responses: {
          ...SCIM_RESPONSES,
          '404': { description: 'No such user' },
          '409': { description: 'uniqueness, the last owner, or no seat left to reactivate' },
        },
      },
      delete: {
        summary: 'SCIM 2.0: delete a user; they leave the organization and its workspaces (S8)',
        responses: {
          '204': { description: 'Deleted' },
          '401': { description: 'No valid provisioning token' },
          '404': { description: 'No such user' },
          '409': { description: 'The organization’s last owner' },
        },
      },
    },
    '/instance/residency': {
      get: {
        summary: 'Where this instance runs, and where each outside service it uses processes what XO sends it (any signed-in person) (S5)',
        description:
          'Answers { mode: none|state|enforce, region, regionLabel, country, instance: { verified, cloud?, cloudRegion?, country?, reason?, attested }, services: [{ id, kind, name, receives, customerData, where, country?, basis: this_instance|endpoint|provider_statement|operator_statement|unknown, source?, inCountry }], outside: [ids] }. Only configured services are listed; nothing is sent to find out.',
        responses: { '200': { description: 'The residency report' }, '401': { description: 'Not signed in' } },
      },
    },
    '/instance/goal-releases': {
      get: {
        summary: 'Which kinds of goal this instance has released, and what each rests on (any signed-in person) (G2j)',
        description:
          'Answers { gate: off|warn|enforce, source: shipped|operator, minGoals, kinds: [{ kind, words, released, why, goals?, passed?, threshold?, set?: { id, version, contentHash, provenance, labelledWith }, at? }], problems }. A kind is released only by a blind set of at least minGoals real goals of it passing its threshold. With gate enforce, a design of a kind not released cannot be approved (POST …/workflow-designs/{designId}/approve answers 412); with warn, its design says so.',
        responses: { '200': { description: 'The release record of kinds of goal' }, '401': { description: 'Not signed in' } },
      },
    },
    '/instance/availability': {
      get: {
        summary:
          'Whether this instance is alone or the active one of a failover group, and how quickly a standby takes over (instance operators only; 404 for anyone else) (O2)',
        description:
          'Answers `{ mode: single, instance, scheduler }` or `{ mode: failover, role: active, group, instance, holder, since, fence, leaseMs, leaseSeconds, takeoverWithinMs, takeoverWithinSeconds, renewedAt }`. A standby answers no authenticated route: its `/readyz` is 503 with the check `failover`.',
        responses: {
          '200': { description: 'This instance’s availability' },
          '404': { description: 'Not an operator' },
        },
      },
    },
    '/instance/operators': {
      get: {
        summary: 'The instance operators, with where each is named (instance operators only; 404 for anyone else) (S8)',
        responses: {
          '200': { description: '{ operators: [{ identityId, source: "setting"|"added", addedBy?, addedAt? }] }' },
          '404': { description: 'Not an operator' },
        },
      },
      post: {
        summary: 'Add an instance operator (body { identityId }; an operator with a recent sign-in) (S8)',
        description:
          'Recorded in the instance audit (instance.operator.added) before it takes effect; an audit outage refuses it. Takes effect at once on every process sharing the data folder. At most 50 operators are added this way; XO_INSTANCE_OPERATORS names any number.',
        responses: {
          '201': { description: '{ operator: { identityId, source: "added", addedBy, addedAt } }' },
          '400': { description: 'identityId is not an identity id' },
          '401': { description: 'A recent sign-in is needed (XO_AUTH_STEP_UP_REQUIRED)' },
          '404': { description: 'Not an operator' },
          '409': { description: 'Already an operator' },
          '412': { description: '50 operators have been added already' },
          '503': { description: 'The instance audit could not record it; nothing changed' },
        },
      },
    },
    '/instance/operators/{identityId}': {
      delete: {
        summary: 'Remove an instance operator added through the API (an operator with a recent sign-in) (S8)',
        description:
          'Operators named in XO_INSTANCE_OPERATORS are removed by changing that setting, never here; the last operator cannot be removed. Recorded in the instance audit (instance.operator.removed).',
        responses: {
          '200': { description: '{ removed: identityId }' },
          '401': { description: 'A recent sign-in is needed (XO_AUTH_STEP_UP_REQUIRED)' },
          '404': { description: 'Not an operator, or no such added operator' },
          '412': { description: 'Named in XO_INSTANCE_OPERATORS, or the last operator' },
          '503': { description: 'The instance audit could not record it; nothing changed' },
        },
      },
    },
    '/invites/accept': {
      post: {
        summary: 'Accept an organization invite (any signed-in person; body { code }) (P-2)',
        responses: {
          '201': { description: '{ orgId, name, role }' },
          '401': { description: 'Not signed in, or the code is not valid or has expired' },
          '409': { description: 'Already a member' },
        },
      },
    },
    '/signup/email': {
      post: {
        summary: 'Self-serve sign-up by email: send a code (public; XO_API_SELF_SIGNUP=1 with password sign-in and a mail service) (P-2)',
        description:
          'Body `{ email }`. Answers 202 whether or not the address has an account. The code is six digits, valid 15 minutes, five tries, stored only as a digest.',
        security: [],
        responses: {
          '202': { description: '{ sent: true, expiresInMinutes }' },
          '400': { description: 'Not an email address' },
          '412': { description: 'No mail service on this instance' },
          '429': { description: 'Too many attempts' },
        },
      },
    },
    '/signup/email/verify': {
      post: {
        summary: "Finish email sign-up: the code, a password, and optionally the first organization's name (public) (P-2)",
        description:
          'Body `{ email, code, password, organizationName? }`. Makes a password account bound to a new personal identity (usr_…), counted against XO_API_SELF_SIGNUP_MAX_PER_DAY, signs in, and makes the organization when named (the person its owner).',
        security: [],
        responses: {
          '201': { description: 'A session { accessCredential, …, identityId, orgId? }' },
          '400': { description: 'Bad body or a password the policy refuses' },
          '401': { description: 'The code is not valid or has expired' },
          '409': { description: 'The address already has an account: sign in instead' },
          '429': { description: 'Too many attempts, or sign-ups paused' },
        },
      },
    },
    '/organizations/{orgId}/usage': {
      get: {
        summary: "The organization's plan, this month's meters, its gauges and the limits (any member) (P-3)",
        description:
          'meters: runsPerMonth and modelCallsPerMonth (counted when they happen, before they happen), storageBytes, connectedSources and members (measured now); each with used and allowed (null = unlimited).',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ plan, planName, month, meters }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not a member' },
        },
      },
    },
    '/organizations/{orgId}/plan': {
      post: {
        summary: 'Change the plan (owner) (P-3)',
        description:
          "Body `{ plan }`. A free plan applies at once. A paid plan answers 202 with `checkoutUrl`; it applies only when the billing provider's signed event arrives at /billing/webhook. Without a billing provider, paid plans answer 412.",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ plan }' },
          '202': { description: '{ checkoutUrl, reference, plan, current }' },
          '400': { description: 'Unknown plan' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Only an owner' },
          '404': { description: 'Not a member' },
          '412': { description: 'Billing is not set up' },
        },
      },
    },
    '/samples': {
      get: {
        summary: 'The sample workspaces a new organization can open (made-up documents) (P-6)',
        responses: {
          '200': { description: '{ samples: [{ id, name, industry, summary, files }] }' },
          '401': { description: 'Not signed in' },
        },
      },
    },
    '/organizations/{orgId}/sample-workspaces': {
      post: {
        summary: 'Open a sample as a new workspace of the organization, with its made-up documents as sources (any member) (P-6)',
        description:
          'Body { sample }. The workspace is named "Sample: …" and carries sample; its sources have origin { kind: "sample" }. The documents count against the plan\'s storage. Audited as workspace.created with detail.sample.',
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ workspace, sources: [{ sourceId, filename }] }' },
          '400': { description: 'Not a known sample' },
          '401': { description: 'Not signed in' },
          '402': { description: 'The plan has no room for the sample documents' },
          '404': { description: 'Not a member' },
          '412': { description: 'The organization is being deleted' },
        },
      },
    },
    '/organizations/{orgId}/sandboxes': {
      post: {
        summary: "A sandbox workspace in one call: a sample's made-up documents and fake connectors, nothing leaves it (any member) (D7)",
        description:
          "Body `{ sample?, days?, name? }` (sample: one of GET /samples, the first by default; days 1 to 30, 14 by default). Mail a workflow sends there is captured in the sandbox outbox and marked sent with a sandbox Message-ID; a call to an integration is captured and answered 200 with empty outputs; nothing is delivered or reaches the network. After `expiresAt` the sandbox is erased with a deletion certificate in the organization's log. Audited as workspace.created with detail.sandbox.",
        parameters: [{ name: 'orgId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ workspace, sources, sandbox: { expiresAt, fakeConnectors, outbox } }' },
          '400': { description: 'Not a known sample, days out of range, or an unknown field' },
          '401': { description: 'Not signed in' },
          '402': { description: 'The plan has no room for the sample documents' },
          '404': { description: 'Not a member' },
          '412': { description: 'The organization is being deleted' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/drafts': {
      get: {
        summary:
          'The answers a model drafted for a person to confirm, on each step that needs one, with the person’s changes so far (X9; read)',
        description:
          'A package capability declared `human_in_the_loop` is drafted by the workspace’s model and waits for a person (`confirm_<step>` in the run’s waitingFor). Until it is confirmed no column says an answer. After it, `settled` says who confirmed it and when, or that it was not confirmed.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description:
              '{ runId, drafts: [{ use, step, xo, waiting, settled?: { outcome: confirmed | not_confirmed, by?, at }, rows: [{ row, label, draft: { verdict: yes | no | unsure, answer, basis, by }, facts, change?: { verdict, note?, by, at } }] }] }',
          },
          '400': { description: 'Not a run id' },
          '401': { description: 'Not signed in' },
          '404': { description: 'No such run' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/drafts/{use}/rows/{row}': {
      put: {
        summary: 'Change one drafted answer before confirming the drafts, or put the draft back (X9; review)',
        description:
          'Body `{ verdict: yes | no | unsure, note? }`. The draft’s own verdict with no note puts the draft back. Only while the drafts wait for a person (412 otherwise). A change changes the confirmation’s digest: the run’s waitingFor gives the new one, and a confirmation of what was shown before is refused (412). Audited as constructed_workflow.draft_changed. Once confirmed, each changed draft counts as a correction of the XO (its quality); one it was not sure of is its abstention.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'use', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'row', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': { description: '{ runId, use, row, draft: { verdict }, change? }' },
          '400': { description: 'Not a verdict, or a note over 1,000 characters' },
          '401': { description: 'Not signed in' },
          '403': { description: 'The caller may not review decisions' },
          '404': { description: 'No drafted answer on that row' },
          '412': { description: 'The drafts are not waiting for a person' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/rows/{row}/override': {
      post: {
        summary: 'A person overrides what an XO decided on one row of a run; its quality counts the override (X11; review)',
        description:
          'Body (optional) `{ outcome?, note?, use? }` (X8): what the decision should have answered (one of the answers `explain` lists for its step), why, and which step when more than one decided the row. With an outcome, the facts the XO decided on, what it said and what it should have said are kept as a correction, which the XO’s next version is proposed from (`/xo-quality/{name}/next-version`). Only a decision the XO made can be corrected: a row its safety rules or the organisation’s rules withheld answers 412.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'row', in: 'path', required: true, schema: { type: 'integer' } },
        ],
        responses: {
          '200': { description: '{ overridden, runId, row, correction?: { correctionId, xo, was, shouldBe } }' },
          '400': { description: 'Not a run id or row number, not one of the decision’s answers, or what it already said' },
          '403': { description: 'The caller may not review decisions' },
          '404': { description: 'No XO decision on that row' },
          '412': { description: 'The XO did not decide the row, or is no longer installed' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/explain': {
      get: {
        summary:
          'Every decision and every row left out of a run, in plain words, with the facts, XO version, rules and organisation rule it went by (V3; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'row', in: 'query', required: false, schema: { type: 'integer' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'integer' } },
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description:
              '{ runId, rows: [{ row, label, decisions: [{ step, xo, decided, withheld?, answer, said? (the answer in words, X8), because, facts, rules, policy? }], leftOut?, evidence }], answers: { <step>: [the answers its decision gives] }, total, next? }',
          },
          '400': { description: 'Not a run id, or a row number out of range' },
          '404': { description: 'No such run' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/steps': {
      get: {
        summary: 'What every step of a run did, from its verified journal (RT17; read)',
        description:
          'Each step in the order it started: its type and determinism (the strategy its declaration fixed), state, attempts, outputs, rules fired, `method` (how a decide step decided), `model` (the model that answered a model step), connector call digests and idempotency key, `failure` (the code a step stopped or was held with) and provenance; the approvals with who decided them; model calls; escalation and result; the journal’s entry count (its hash chain is verified while reading; a chain that does not verify is refused with 422). A batch run lists its `items`, each a run read the same way.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ run: RunExplanation, items?: [{ index, runId, state }] }' },
          '404': { description: 'No such run' },
          '422': { description: 'The run’s journal does not verify' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/events': {
      get: {
        summary: 'A run’s progress as server-sent events: its state each time it changes, until it ends or for five minutes (A1; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'text/event-stream of `event: run` with the run as GET …/runs/:runId gives it' },
          '404': { description: 'No such run' },
        },
      },
    },
    '/workspaces/{workspaceId}/tasks': {
      get: {
        summary:
          'The caller’s tasks: every approval they may decide now, with who has it and when it is due, theirs and the soonest first (V9; read)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              '{ tasks: [{ kind, workflowId, workflow, runId, approvalId, summary, requestedAt, dueAt?, overdue?, assignedTo?, escalated?, byDirectory? (K9: assigned to the person the rule means), routing? (K9: why the directory could not name one), mine }] }',
          },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/directory': {
      get: {
        summary:
          'The workspace’s people directory: where it comes from, when it was read, its teams and their leads, who is away now (K9; review)',
        'x-xo-permission': 'review',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              '{ connection?: { provider, credentialId, connectedBy, connectedAt, lastSync? }, source: google|microsoft|scim|null, syncedAt?, people?, inactive?, awayChecked?, teams: [{ name, members, lead?: { name?, email }, noLead? }], away: [{ name?, email, until }] }',
          },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
        },
      },
      put: {
        summary: 'Connect Google Workspace or Microsoft Entra ID as the people directory, and read it now (K9; manage, recent sign-in)',
        description:
          'Body `{ provider: google | microsoft, credentialId }`: an account connected with the directory.read capability. A directory that cannot be read is not connected (412 with the reason). Recorded as directory.connected. Read again every six hours.',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ provider, people, teams, syncedAt }' },
          '400': { description: 'Not such an account' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
          '412': { description: 'The directory could not be read (reason: credential_unusable, not_permitted, unavailable, too_large)' },
        },
      },
      delete: {
        summary: 'Disconnect the people directory and forget its copy (K9; manage, recent sign-in)',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ disconnected: true }' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace, or no directory connected' },
        },
      },
    },
    '/workspaces/{workspaceId}/directory/sync': {
      post: {
        summary: 'Read the connected directory again now; a failure keeps the last copy (K9; manage)',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ people, teams, syncedAt }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
          '412': { description: 'No directory connected, or it could not be read' },
        },
      },
    },
    '/workspaces/{workspaceId}/directory/route': {
      post: {
        summary: 'Who a rule’s words mean for one request, by the directory (K9; review)',
        description:
          'Body `{ approver: "the team lead", team?, requester? }`. Answers `{ person: { name?, email }, how: team_lead|manager|title, passedOver: [people away now] }` or `{ unresolved: why }`. Changes nothing.',
        'x-xo-permission': 'review',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ person, how, passedOver } or { unresolved }' },
          '400': { description: 'No approver words' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
          '412': { description: 'The workspace has no directory' },
        },
      },
    },
    '/workspaces/{workspaceId}/xo-quality': {
      get: {
        summary: 'How each installed XO does in production: 30-day agreement, override and abstention rates, and drops (X11; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'days', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: { '200': { description: '{ days, xos: [{ xo, last, before, dropped }] }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/workspaces/{workspaceId}/xo-quality/{name}/corrections': {
      get: {
        summary:
          'The corrections people made to an installed XO’s decisions here: the facts, what it said, what it should have said (X8; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'days', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description:
              '{ name, days, corrections: [{ correctionId, package, version, treeId, workflowId, runId, row, facts, was, shouldBe, note?, by, at }] }',
          },
          '400': { description: 'Not an XO name, or days not 1 to 365' },
          '401': { description: 'Not signed in' },
          '403': { description: 'The caller may not see how XOs do' },
        },
      },
    },
    '/workspaces/{workspaceId}/xo-quality/{name}/next-version': {
      get: {
        summary:
          'The next version of an installed XO, proposed from the corrections: each change in words, and its tests and the corrections scored before and after (X8; read)',
        description:
          'For each decision of the newest installed version: the corrections of the last `days` (default 30) grouped by the end of the decision they went against; where at least two agree and no test of the XO’s own says otherwise, the check that tells them apart is proposed there, and the rest of the decision stays as its author wrote it. A change that would break one of the XO’s own tests, or that no check on the facts can make, is listed with why a person must decide. Nothing changes until the proposal becomes a draft, is signed and published, installed, and a workflow is moved to it.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'days', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: {
          '200': {
            description:
              '{ name, version, days, proposals: [{ package, fromVersion, toVersion, treeId, proposes, corrections: { total, used, alreadyRight }, changes: [{ at, when, answered, corrections, saidInstead, proposal?: [{ text, depth }], unresolved? }], tests: { before, after }, correctionsRight: { before, after } }] }',
          },
          '400': { description: 'Not an XO name, or days not 1 to 365' },
          '401': { description: 'Not signed in' },
          '403': { description: 'The caller may not see how XOs do' },
          '404': { description: 'No such XO installed here' },
        },
      },
    },
    '/workspaces/{workspaceId}/xo-quality/{name}/next-version/draft': {
      post: {
        summary:
          'The proposed next version as a draft (X1): the proposed decision, the XO’s own tests and the corrections as examples (X8; author)',
        description:
          'Body `{ days? }`. The draft is an ordinary XO draft at the next minor version: its author and a reviewer sign it before it is published (nothing installed changes). The new checks rest on a knowledge item that says what the corrections changed. Audited as xo_draft.created with the version it comes from.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ draftId, name, version, revision, proposal }' },
          '400': { description: 'Not an XO name, or days not 1 to 365' },
          '401': { description: 'Not signed in' },
          '403': { description: 'The caller may not write XOs' },
          '404': { description: 'No such XO installed here' },
          '412': { description: 'Nothing to propose yet, more than one decision, or a decision that does not answer with an outcome' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/upgrade': {
      get: {
        summary: 'What moving this workflow to the newest installed version of each XO it decides with changes (X10; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ workflowId, upgrades: [{ package, from, to, uses: [{ blockers, dryRun }], canUpgrade, digest }] }' },
          '404': { description: 'Unknown workflow' },
        },
      },
      post: {
        summary: 'Move the workflow to the new version, naming the report looked at (X10; manage)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ package, digest }`. Refused (412) when the report changed since it was looked at, or the new version cannot stand in.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ workflowId, package, from, to, digest }' },
          '404': { description: 'No upgrade waiting for that package' },
          '412': { description: 'Not the report looked at, or the new version cannot stand in' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/approval-policy': {
      get: {
        summary: 'Who approves this workflow’s runs, and how (V2; read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ policy }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workflow' },
        },
      },
      put: {
        summary: 'Set who approves this workflow’s runs, and how (V2; manage, recent sign-in)',
        description:
          'Body `{ quorum (1 to 5), approvers?: [identityId], notStarter?, dueHours?, escalateTo? }`. With a quorum, an approval counts only from that many different people who approved what they were shown (the same digest); any one of them may reject. `notStarter`: the person who started a run may not approve it. `dueHours` with `escalateTo`: an approval still waiting is handed to that member once, and they are told. Everyone named must be a member.',
        'x-xo-permission': 'manage',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ policy }' },
          '400': { description: 'Invalid policy' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workflow' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/approvals/{approvalId}/assign': {
      post: {
        summary: 'Hand a waiting approval to one member, who is told and alone decides it then (V2; review)',
        description:
          'Body `{ to }`. Once assigned, only that person or an admin may decide it or hand it on. Recorded as approval.delegated (ids only).',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ assignedTo, runId, approvalId }' },
          '400': { description: 'Not a member' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Assigned to someone else' },
          '404': { description: 'No such approval' },
        },
      },
    },
    '/workspaces/{workspaceId}/databases/plan': {
      post: {
        summary: 'Plan an XO-hosted database from the workspace’s lists (author)',
        description:
          'Body `{ sourceIds? }` (default every list). Answers the tables and typed columns XO would create, the notes it could not make exact, and a `digest` that creating requires.',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ plan, sources, digest }' },
          '400': { description: 'Invalid sourceIds' },
          '412': { description: 'No lists' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
    },
    '/workspaces/{workspaceId}/databases': {
      get: {
        summary: 'The workspace’s XO-hosted databases (read)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ databases }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
      post: {
        summary: 'Create an XO-hosted database exactly as planned (author)',
        description:
          'Body `{ name, digest, sourceIds? }`. Refused (412 plan_changed) if the lists changed since the plan; every cell is read back and the check is kept with the database. XO creates new files only. Audited as database.created (ids and counts).',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ database }' },
          '400': { description: 'Invalid field' },
          '412': { description: 'The plan changed, or no lists' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
    },
    '/workspaces/{workspaceId}/databases/{databaseId}': {
      get: {
        summary: 'One XO-hosted database, with its plan and check (read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'databaseId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ database }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
    },
    '/workspaces/{workspaceId}/databases/{databaseId}/tables/{table}': {
      get: {
        summary: 'Rows of a table of an XO-hosted database, read-only (read)',
        description: 'Query `limit` (1 to 1000, default 100) and `offset`.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'databaseId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'table', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ table, columns, rows, total, limit, offset }' },
          '400': { description: 'limit or offset out of range' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
    },
    '/workspaces/{workspaceId}/databases/{databaseId}/file': {
      get: {
        summary: 'The SQLite file of an XO-hosted database (read)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'databaseId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'application/vnd.sqlite3' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or database' },
        },
      },
    },
    '/workspaces/{workspaceId}/audit/secret-reads': {
      get: {
        summary: 'Every read of a connection secret, summed per secret and day: its id, kind, purposes, first and last read (S11; audit)',
        'x-xo-permission': 'audit',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'days', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: {
          '200': { description: '{ days, reads: [{ day, kind, id, reads, purposes, first, last }] }' },
          '400': { description: 'days out of range (1 to 90)' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/audit/auditor-bundle': {
      get: {
        summary: 'The bundle a customer hands an auditor: signed history, rules, approvals, model calls and masked fields (V5)',
        description:
          'Query `months` (1 to 36, default 12) of model use. Each section is digested (SHA-256 of canonical JSON) and the digests are signed with the instance’s Ed25519 approval key, whose public key and id are in the bundle. `scripts/verify-auditor-bundle.mjs` verifies it with Node alone, offline: the digests, the signature, the key id (compare it with the one the operator gives you), and the history’s hash chain. Masked fields are column names and counts, never values. Audited as audit.auditor_bundle_exported.',
        'x-xo-permission': 'audit',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ format, workspaceId, generatedAt, sections, digests, signature, howToVerify }' },
          '400': { description: 'months out of range' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/sandbox': {
      get: {
        summary: "What a sandbox's fake connectors captured, newest first (D7)",
        description:
          'Query `limit` (1 to 2000, default 200). `{ expiresAt, captured, total }`: each email as it would have gone (recipients, subject, body, attachment names, sandbox Message-ID, workflow and run), each integration call (method, path, query, body; never its key). 404 for a workspace that is not a sandbox.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ expiresAt, captured, total }' },
          '400': { description: 'limit out of range' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace, or not a sandbox' },
        },
      },
    },
    '/plans': {
      get: {
        summary: 'The plans, their prices and limits (configuration: XO_PLANS_FILE or config/plans.json) (P-3)',
        responses: { '200': { description: '{ default, plans, billing }' }, '401': { description: 'Not signed in' } },
      },
    },
    '/billing/webhook': {
      post: {
        summary: "The billing provider's signed event (public; only when a provider is configured) (P-3)",
        description:
          'Changes the plan when genuine (active: the paid plan; cancelled: the default plan); 401 otherwise. Recorded in the organization audit log as organization.plan_changed.',
        security: [],
        responses: {
          '200': { description: '{ plan } or { ignored: true }' },
          '401': { description: 'Not a genuine event' },
          '404': { description: 'No billing provider on this instance' },
        },
      },
    },
    '/instance/organizations': {
      get: {
        summary:
          "Instance operators only (XO_INSTANCE_OPERATORS): each organization's id, member and workspace counts. No names, no content.",
        responses: {
          '200': { description: '{ organizations: [{ orgId, members, workspaces, createdAt }] }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Not an instance operator' },
        },
      },
    },
    '/workspaces': {
      post: {
        summary: 'Create a workspace owned by the authenticated identity',
        description:
          'Ownership is always derived from the caller\'s API key identity, never from the request body — any "identityId" in the body is ignored.',
        requestBody: {
          required: false,
          content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' } } } } },
        },
        responses: { '201': { description: 'Created' } },
      },
      get: {
        summary: 'List workspaces owned by the authenticated identity',
        responses: { '200': { description: 'OK' } },
      },
    },
    '/workspaces/{workspaceId}': {
      get: {
        summary: 'Get a workspace — only if it belongs to the authenticated identity',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'OK' },
          '404': {
            description:
              "Not found, or not owned by the authenticated identity (deliberately indistinguishable from the caller's point of view)",
          },
        },
      },
      delete: {
        summary: 'Erase a workspace now (its owner, or an owner of its organization; recent sign-in; body { confirm: name or id }) (S9)',
        description:
          'Removes its files, its knowledge rows (SQLite or PostgreSQL, then compacted), every instance reference to it and its record, checks that nothing is left, and answers with a signed certificate of deletion. There is no grace period: export first if anything should be kept.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ deleted, certificate }' },
          '400': { description: 'confirm does not match' },
          '401': { description: 'Not signed in, or the sign-in is not recent' },
          '403': { description: 'Not the owner' },
          '404': { description: 'Not found' },
        },
      },
    },

    // P0.2: every registry route is workspace-bound — no more `?registry=`.
    // The legacy paths (`/registry/...`, no `:workspaceId`) still exist
    // and return a structured 400 pointing here; see `routes/moved-stub.ts`.
    '/workspaces/{workspaceId}/registry/packages': {
      post: {
        summary: "Publish a package into this workspace's registry (mirrors RegistryClient.publish / `xo publish`)",
        description:
          'Body is the raw bytes of a .xo archive (application/octet-stream). Validated, then unpacked, then published. Publishing is gated by the effective package trust policy (an enforcing policy, or the explicit development mode); the 201 body carries a `trust` verdict (`mode`, `status`) — in development mode the status is `unverified`, never `trusted`.',
        requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: 'Published' },
          '422': { description: 'Package failed validation' },
          '404': { description: 'Workspace not found or not owned by the caller' },
        },
      },
      get: {
        summary: 'List packages by creator within this workspace (mirrors RegistryClient.listByCreator)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'creator', in: 'query', required: true, schema: { type: 'string' }, description: 'CreatorDid' },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },
    '/workspaces/{workspaceId}/registry/packages/{id}': {
      get: {
        summary: 'Get a published package within this workspace (mirrors RegistryClient.get)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/registry/packages/{id}/inspect': {
      get: {
        summary: 'Package record plus its recorded benchmark runs (mirrors `xo registry inspect`)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/registry/search': {
      get: {
        summary: 'Semantic-ish package search within this workspace (mirrors RegistryClient.search / `xo search`)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },
    '/workspaces/{workspaceId}/registry/packages/{id}/benchmarks': {
      post: {
        summary: 'Record a benchmark run (mirrors RegistryClient.recordBenchmark)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['category', 'score'],
                properties: { category: { type: 'string' }, score: { type: 'number' }, challengeable: { type: 'boolean' } },
              },
            },
          },
        },
        responses: { '201': { description: 'Recorded' }, '409': { description: 'Already recorded' } },
      },
      get: {
        summary: 'List benchmark runs for a package (mirrors RegistryClient.listBenchmarksForPackage)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },
    '/workspaces/{workspaceId}/registry/benchmarks/{benchmarkId}': {
      get: {
        summary: 'Get one benchmark run (mirrors RegistryClient.getBenchmark)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'benchmarkId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/registry/licenses': {
      post: {
        summary: 'Create a license record (mirrors RegistryClient.createLicense)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['packageId', 'tier', 'royaltySplit'],
                properties: {
                  packageId: { type: 'string' },
                  tier: { type: 'string' },
                  royaltySplit: {
                    type: 'array',
                    items: { type: 'object', properties: { role: { type: 'string' }, basisPoints: { type: 'number' } } },
                  },
                },
              },
            },
          },
        },
        responses: { '201': { description: 'Created' }, '409': { description: 'Already exists' } },
      },
    },
    '/workspaces/{workspaceId}/registry/licenses/{id}': {
      get: {
        summary: 'Get a license record (mirrors RegistryClient.getLicense)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' }, '404': { description: 'Not found' } },
      },
    },
    '/workspaces/{workspaceId}/registry/ledger/{entryHash}/verify': {
      get: {
        summary: 'Verify a ledger entry (mirrors RegistryClient.verifyLedgerEntry)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'entryHash', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },

    '/packages/validate': {
      post: {
        summary: 'Validate an uploaded .xo archive (read-only; mirrors `xo verify`)',
        description:
          "Verifies against the server's effective package trust policy only: an enforcing operator policy (XO_PACKAGE_TRUST_POLICY) or, for local development only, the explicit XO_TRUST_MODE=development. The server refuses to start with neither (fail closed). Caller-supplied public keys are rejected with 400: a key supplied with the request cannot establish trust. The response includes a `trust` verdict whose `mode` is `enforce` or `development`; in development mode the status is `unverified` and a package is never reported `trusted`.",
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['archiveBase64'],
                properties: {
                  archiveBase64: { type: 'string', description: 'base64-encoded .xo archive bytes' },
                },
              },
            },
          },
        },
        responses: { '200': { description: 'Valid' }, '422': { description: 'Invalid — see ValidationReport.issues' } },
      },
    },
    // P0.6/P0.7: human-in-the-loop task listing and REAL resolution/resume.
    '/workspaces/{workspaceId}/human-tasks': {
      get: {
        summary: 'List every execution that has ever been (or still is) a human task in this workspace',
        description:
          'A "human task" is any execution whose status became waiting_for_human — this view reuses ExecutionRecord.humanTask directly (no separate store). Includes both pending and resolved tasks; filter client-side on humanTask.status if only pending is wanted.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ humanTasks: ExecutionRecord[] }' } },
      },
    },
    '/workspaces/{workspaceId}/human-tasks/{executionId}': {
      get: {
        summary: 'Get a specific human task',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'ExecutionRecord (with humanTask populated)' },
          '404': { description: 'Unknown execution, execution was never a human task, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/executions/{executionId}/resolve': {
      post: {
        summary: 'Record a human decision for a pending human task and REALLY resume execution (P0.7)',
        description:
          'Body: { "decision": "approve" | "reject", "data"?: {} } — decision required, limited to exactly these two values; data, if present, is validated against the resolved capability\'s own decision-data schema when one exists (rare today), otherwise bounded to a plain JSON object under 8KB. ' +
          'Resume mechanism: re-derives the exact SemanticCapabilityContract/CapabilityBinding from the PERSISTED compiled graph (never a fresh recompile, never a client-supplied declaration), re-registers into a FRESH RuntimeCapabilityRegistry/PermissionManager (RuleBasedPolicy([]) — fail-closed, never allowAllPermissionGate, so required permissions are genuinely re-checked at resume time, not only at original execution time), and genuinely re-invokes RuntimeCapabilityExecutor.execute with the human decision merged into the original input as an additive humanDecision field. ' +
          'reject: the runtime is never invoked; ExecutionRecord.status becomes "rejected" with a structured business-level rejection output — this is not an error. ' +
          'approve: ExecutionRecord.status becomes "succeeded" once the resumed runtime call completes. For every human_in_the_loop capability this codebase currently compiles (via ActionEscalationBindingResolver, deliberately pure/stateless — see execute-capability.ts), the re-invocation deterministically reproduces the identical original escalation; combined with the human\'s own recorded approval, that is treated as genuine completion of the human-in-the-loop task itself (output.status "human_confirmed", with the original escalation preserved verbatim as output.originalEscalation) — never claimed as an automated business action. A binding whose evaluate() branches on the merged humanDecision field (none exist in production today; proven via a test-only fixture) would instead return its own real, different computed result here. ' +
          "resume_unsupported (errorCode XO_HITL_RESUME_UNSUPPORTED) is now the narrow residual case only — reachable if the owning compilation's persisted graph is missing/corrupt; not reachable through normal use of this API. " +
          'Idempotency: a task can be resolved exactly once; a second POST (even with a different/conflicting decision) returns 409 with the ORIGINAL (unmodified) record — concurrent requests for the same execution are additionally serialized in-process (not distributed) via an internal lock, so duplicate/racing requests can never both resume. ' +
          'Authorization: the same workspace-ownership boundary as every other route (no separate reviewer/approver role exists yet — documented limitation, not full RBAC), re-checked at resolve time via requireOwnedWorkspace exactly as at every other route.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['decision'],
                properties: { decision: { type: 'string', enum: ['approve', 'reject'] }, data: { type: 'object' } },
              },
            },
          },
        },
        responses: {
          '200': {
            description:
              'ExecutionRecord — status now "succeeded" (approve, resumed) or "rejected" (reject), or "failed" if resume genuinely errored (bad decision data, binding no longer resolves, permission denied, or resume_unsupported); humanTask.status is "resolved" in every case. The record\'s `initiator` is unchanged; the authenticated resolving principal (taken from the API key, never from the body) is recorded as humanTask.resolver',
          },
          '400': { description: 'Invalid decision/data, or this execution was never waiting_for_human' },
          '404': { description: 'Unknown execution, or workspace not owned by the caller' },
          '409': { description: 'Already resolved — body is the ORIGINAL (unmodified) record' },
        },
      },
    },

    // P0.8: persistent, step-aware workflow execution.
    '/workspaces/{workspaceId}/procedures:validate': {
      post: {
        summary:
          "Validate a procedure definition against the strict schema and this workspace's compilation registry (pure: persists nothing)",
        description:
          'Requires permission `procedure.author` (default deny). Body = the ProcedureDefinition JSON, at most 262,144 UTF-8 bytes. Always 200 for a well-formed request: `{ valid, findings[], procedureHash?, registryStateDigest? }`. Findings are stable codes + JSON pointers only; no submitted value is echoed. A missing, failed, other-workspace or drifted compilation fails closed (PROC_COMPILATION_UNAVAILABLE / PROC_COMPILATION_DRIFT). Execution is not part of this API.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureDefinition' } } } },
        responses: {
          '200': {
            description: 'Validation report',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureValidationReport' } } },
          },
          '401': { description: 'Missing/invalid API key' },
          '403': { description: 'Principal lacks procedure.author' },
          '404': { description: 'Workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedures': {
      get: {
        summary: 'List procedures and their versions with computed lifecycle',
        description:
          'Requires `procedure.read`. `lifecycle` is computed from persisted facts and the CURRENT registry state: draft | approved | approval_stale | approval_invalid | approval_unverifiable. `executable` is always false in this milestone. P1.1 M5: the detail of an APPROVED version also carries `inputSchema` (closed object schema of the `input` that start accepts, derived server-side from the registry; absent for any other lifecycle). It is read-only metadata for the stdio MCP adapter and grants nothing.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ procedures: [{ procedureId, versions: [...] }] }' },
          '401': { description: 'Missing/invalid API key' },
          '403': { description: 'Principal lacks procedure.read' },
          '404': { description: 'Workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedures/{procedureId}': {
      get: {
        summary: 'Read one procedure version (latest unless ?version=n)',
        description:
          'Requires `procedure.read`. An unknown procedure, an unknown version, and a procedure in another workspace are indistinguishable (404).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'procedureId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'query', required: false, schema: { type: 'integer', minimum: 1 } },
        ],
        responses: {
          '200': {
            description: 'ProcedureView',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureView' } } },
          },
          '401': { description: 'Missing/invalid API key' },
          '403': { description: 'Principal lacks procedure.read' },
          '404': { description: 'Unknown procedure/version, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedures/{procedureId}/versions/{version}': {
      put: {
        summary: 'Create a draft procedure version (immutable once created)',
        description:
          'Requires `procedure.author`, checked BEFORE the body is read: an unauthorized caller leaves no file. Body = ProcedureDefinition (<= 262,144 UTF-8 bytes); its procedureId and version must equal the path. Created with an atomic put-if-absent: an existing version is never overwritten (409).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'procedureId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureDefinition' } } } },
        responses: {
          '201': {
            description: 'Draft created',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureView' } } },
          },
          '400': { description: 'Rejected: findings[] (stable codes + JSON pointers, never values)' },
          '401': { description: 'Missing/invalid API key' },
          '403': { description: 'Principal lacks procedure.author' },
          '404': { description: 'Workspace not owned by the caller' },
          '409': { description: 'Version already exists (published versions are immutable)' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedures/{procedureId}/versions/{version}/approve': {
      post: {
        summary: 'Approve a procedure version for its CURRENT validated registry state',
        description:
          'Requires `procedure.approve`. The approver is the authenticated principal; there is no body field, header or query parameter that can name one. The server re-validates against the registry at approval time and refuses with findings if anything blocks. A service principal cannot approve a procedure presumed to have side effects (advisory write intent or external tool). Body is optional and closed: only `acknowledgment` (string) is accepted, and is required when the procedure has author-asserted steps or unknowns. The approval binds procedureHash, the validation report hash, the registry state digest and per-step contract hash / permission fingerprint / binding id. Documented limits (not enforced here): there is no approval revocation in this milestone; the interval between a check and any later effect is not closed by approval; XO makes no claim that an approver is independent of the author (one principal may author and approve).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'procedureId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: { type: 'object', additionalProperties: false, properties: { acknowledgment: { type: 'string' } } },
            },
          },
        },
        responses: {
          '200': {
            description: 'ProcedureView with approval',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureView' } } },
          },
          '400': { description: 'Body rejected, validation failed against the registry, or acknowledgment missing' },
          '401': { description: 'Missing/invalid API key' },
          '403': { description: 'Principal lacks procedure.approve, or a service principal approving a possibly effectful procedure' },
          '404': { description: 'Unknown procedure/version, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedures/{procedureId}/versions/{version}/executions': {
      post: {
        summary: 'Start an APPROVED procedure version (effect-free); runs until it completes, fails, or pauses at a human gate',
        description:
          'Requires `procedure.execute` (default deny), checked before the body is read. Body (closed): `{ input?: object }`. At start the server recomputes the procedure lifecycle and registry state (anything but `approved` is 403), authorizes EVERY step, and validates `input` against the consumer contracts of the `{input: ...}` bindings; any failure leaves zero execution records. Optional `Idempotency-Key`: the same key and payload replays the same execution (header `idempotent-replayed: true`); a different payload with that key is 422. Effects, MCP, cancel-in-flight and step retries do not exist in this milestone.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'procedureId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } },
        ],
        requestBody: {
          required: false,
          content: {
            'application/json': { schema: { type: 'object', additionalProperties: false, properties: { input: { type: 'object' } } } },
          },
        },
        responses: {
          '201': {
            description: 'ProcedureExecution (running to completion, or waiting_for_human)',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureExecution' } } },
          },
          '200': { description: 'The execution ran and failed (see `failure.class`)' },
          '400': { description: 'Body or input rejected: findings[] (codes + JSON pointers only)' },
          '403': {
            description: 'Missing procedure.execute, procedure not approved for its current registry state, or a step is not authorized',
          },
          '404': { description: 'Unknown procedure/version or workspace not owned by the caller' },
          '422': { description: 'Idempotency-Key reused with a different request' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}': {
      get: {
        summary: 'Read a procedure execution',
        description: 'Requires `procedure.read`. Unknown and other-workspace executions are indistinguishable (404).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'ProcedureExecution',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureExecution' } } },
          },
          '403': { description: 'Principal lacks procedure.read' },
          '404': { description: 'Unknown execution, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}/resume': {
      post: {
        summary: 'Resolve the pending human task of a paused procedure execution and continue it',
        description:
          'Requires `procedure.execute`. Body (closed): `{ decision: "approve" | "reject", data?: object, expectedRevision?: integer, expectedStepExecutionId?: string }`. Authorization is re-checked before every later step. 409: already resolved / terminal / not waiting / stale revision / stale step execution (the decision is NOT applied).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                additionalProperties: false,
                required: ['decision'],
                properties: {
                  decision: { type: 'string', enum: ['approve', 'reject'] },
                  data: { type: 'object' },
                  expectedRevision: { type: 'integer' },
                  expectedStepExecutionId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': {
            description: 'ProcedureExecution after the decision',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ProcedureExecution' } } },
          },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing procedure.execute or the resolver is not authorized' },
          '404': { description: 'Unknown execution, or workspace not owned by the caller' },
          '409': { description: 'Conflict (see description)' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}/steps/{stepId}/external-effect': {
      get: {
        summary: 'Read the durable external-effect dispatch evidence of a procedure step',
        description:
          'Requires `procedure.read`. Reports whether the step dispatched a consequential external effect, its recorded state and any reconciliation need. Never returns a credential.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stepId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing procedure.read' },
          '404': { description: 'Unknown execution or step, or workspace not owned by the caller' },
          '409': { description: 'Conflict with the recorded state' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}/steps/{stepId}/external-effect/reconcile': {
      post: {
        summary: 'Record the operator-confirmed outcome of an external effect whose dispatch result is unknown',
        description:
          'Requires `effect.reconcile`. The only way an unknown-outcome effect is closed: the dispatcher never guesses and never retries a consequential effect on its own.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stepId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing effect.reconcile' },
          '404': { description: 'Unknown execution or step, or workspace not owned by the caller' },
          '409': { description: 'Conflict with the recorded state' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}/steps/{stepId}/payload-approval': {
      get: {
        summary: 'Read the payload-level approval requirement and state for a procedure step',
        description:
          'Requires `procedure.read`. Describes the exact payload a payload-approval would bind to, and whether it has been granted.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stepId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing procedure.read' },
          '404': { description: 'Unknown execution or step, or workspace not owned by the caller' },
          '409': { description: 'Conflict with the recorded state' },
        },
      },
      post: {
        summary: 'Grant payload-level approval for the exact payload of an external-effect step',
        description:
          'Requires `effect.payloadApprove`. The approval is bound to the exact payload digest; a changed payload needs a new approval.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stepId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing effect.payloadApprove' },
          '404': { description: 'Unknown execution or step, or workspace not owned by the caller' },
          '409': { description: 'Conflict with the recorded state' },
        },
      },
    },
    '/workspaces/{workspaceId}/procedure-executions/{executionId}/steps/{stepId}/payload-approval/continue': {
      post: {
        summary: 'Continue a procedure execution after payload-level approval was granted',
        description: 'Requires `procedure.execute`. Authorization and the payload approval are re-checked before the effect is dispatched.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stepId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'OK' },
          '400': { description: 'Body rejected' },
          '403': { description: 'Missing procedure.execute' },
          '404': { description: 'Unknown execution or step, or workspace not owned by the caller' },
          '409': { description: 'Conflict with the recorded state' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflows': {
      get: {
        summary: "Discover the workflows composed from this workspace's stored compilations",
        description:
          "Derived server-side, on every call, from each SUCCEEDED compilation's persisted compiled graph via the existing @xo/workflow-composer (composeWorkflows -> auditWorkflowExecutability / auditWorkflowDataFlow) and @xo/runtime (prepareCandidateWorkflowForExecution) — never from client input. " +
          '`status` is the audit\'s verdict VERBATIM: "executable_candidate" | "not_executable_yet" | "semantically_invalid"; it is never upgraded. `executable` is true only when status is executable_candidate AND every step binds to an executable capability (deterministic_rule or human_in_the_loop); `notExecutableReasons`/`blockers` explain a false. Only executable workflows can be started (POST .../workflows/{workflowId}/executions). ' +
          'Workflow ids are content-derived, so the same source compiled twice yields the same workflowId in two compilations — always address a workflow as (compilationId, workflowId). ' +
          "`steps[].approved` reflects P0.5 capability approval in THIS workspace (every step must be approved to start). `dataFlow.provenBindings[]` lists authoritative producer->consumer bindings; `wired: true` means the runtime bridge will actually transfer the producer's value at execution time. Suggestive/unbound data flow is only counted, never executed. " +
          'Optional query `compilationId` restricts to one compilation (404 if unknown). A compilation whose stored graph cannot be loaded is reported under `unavailableCompilations` rather than silently dropped.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: '{ workflows: WorkflowView[], unavailableCompilations?: [...] }',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { workflows: { type: 'array', items: { $ref: '#/components/schemas/WorkflowView' } } },
                },
              },
            },
          },
          '401': { description: 'Missing/invalid API key' },
          '404': { description: 'Workspace not owned by the caller, or unknown compilationId filter' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflows/{workflowId}/executions': {
      post: {
        summary: 'Removed: start a persistent workflow execution (composed runner)',
        deprecated: true,
        description:
          'ADR 0052: the composed-workflow runner was removed. Always 410 XO_COMPOSED_RUNNER_REMOVED, with context.replacement naming the Workflow entity routes. Nothing is started. Historic executions stay readable: GET /workspaces/{workspaceId}/workflow-executions.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '410': { description: 'XO_COMPOSED_RUNNER_REMOVED' },
          '401': { description: 'Missing or invalid credentials' },
          '403': { description: 'The caller lacks the author role' },
          '404': { description: 'Workspace not found, or the caller is neither its owner nor a member' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-executions': {
      get: {
        summary: 'List workflow executions in this workspace',
        description:
          'Oldest first. A record persisted as created/running that this process is not driving (its process disappeared) is reconciled to `interrupted` (or its completed step outcome adopted) on read — see the resume endpoint for the recovery semantics.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ workflowExecutions: WorkflowExecution[] }' },
          '404': { description: 'Workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-executions/{workflowExecutionId}': {
      get: {
        summary: 'Retrieve one workflow execution (workflow status, per-step state, pending human task, final result)',
        description:
          "Persisted at <WORKSPACE_DATA_DIR>/<workspaceId>/workflow-executions/<workflowExecutionId>/metadata.json (the existing BlobStore abstraction). `steps[].executionId` references the underlying P0.5 ExecutionRecord, which remains the source of truth for a step's input/output/human task. `revision` starts at 0 and increases with every persisted transition; updates are compare-and-swap on it. " +
          '`pendingHumanTask.humanTaskStatus` is read through from the step\'s execution record, so a task resolved directly via POST /executions/{id}/resolve is visible here as "resolved" while the workflow still waits for a `resume`. ' +
          'Workflow statuses: created, running, waiting_for_human, succeeded, failed, rejected (terminal: succeeded/failed/rejected), interrupted. Step statuses: pending, running, waiting_for_human, succeeded, failed, rejected, skipped, interrupted. "succeeded" is reported only when EVERY step succeeded. A failed or rejected workflow marks its never-executed later steps "skipped". ' +
          'Cross-workspace ids are 404.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowExecutionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: 'WorkflowExecution',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/WorkflowExecution' } } },
          },
          '404': {
            description:
              'Unknown workflow execution in this workspace (including ids belonging to another workspace), or workspace not owned by the caller',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-executions/{workflowExecutionId}/resume': {
      post: {
        summary: 'Removed: continue a composed workflow execution',
        deprecated: true,
        description:
          'ADR 0052: the composed-workflow runner was removed, so historic executions are read-only. Always 410 XO_COMPOSED_RUNNER_REMOVED; nothing is resumed or decided.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowExecutionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '410': { description: 'XO_COMPOSED_RUNNER_REMOVED' },
          '401': { description: 'Missing or invalid credentials' },
          '403': { description: 'The caller lacks the author role' },
          '404': { description: 'Workspace not found, or the caller is neither its owner nor a member' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/capabilities/{capabilityId}/approve': {
      post: {
        summary: 'Approve a discovered capability for execution',
        description:
          'Records that the authenticated principal (never a request field) approved this capability, from this compilation, in this workspace, IN ITS CURRENT MATERIAL STATE: the server derives and stores a binding over the capability contract content (including its rules), its permission declaration, its resolved binding and the compilation source digest (P1.0 M3). The request body is ignored. The approval is honoured only while that state is unchanged; a materially changed capability is refused (403 at execution, workflow start and human-task resume) until it is approved again. Approvals recorded before M3 carry no binding and are refused until re-approved. 400 if the capability has no derivable state. No review comments, multi-reviewer quorum, or un-approve endpoint.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'capabilityId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'ApprovalRecord' },
          '400': { description: 'The compilation did not succeed, or the capability has no derivable approvable state' },
          '422': {
            description:
              'XO_BINDING_UNRESOLVED or XO_BINDING_AMBIGUOUS — the capability is not resolved, so it cannot be carried out and no approval is recorded',
          },
          '403': { description: 'XO_BINDING_DENIED — the capability binding was denied; no approval is recorded' },
          '404': { description: 'Unknown compilation/capability, or workspace not owned by the caller' },
          '503': { description: 'Durable audit evidence for the approval could not be recorded; no approval was created' },
        },
      },
    },
    '/workspaces/{workspaceId}/executions': {
      post: {
        summary: 'Execute an approved capability synchronously through the real runtime capability-authority path',
        description:
          'Body: { compilationId, capabilityId, input }. No client-supplied runtime declaration, execution class, or identity is ever accepted — the declaration is always re-derived server-side from the stored, compiled graph. Execution is synchronous: the response always reports a finished outcome. status "succeeded": the real deterministic (or other resolved) result. status "waiting_for_human": an honest human-in-the-loop escalation — this milestone does not implement HITL resume; the execution record is terminal. status "failed": rejected before running (not approved, unresolved/ambiguous/denied binding, invalid input) or a genuine runtime failure — always a structured errorCode/errorMessage, never a fabricated success. Permission gate: RuleBasedPolicy([]) (deny-by-default for any capability that declares required permissions; today\'s compiled capabilities typically declare none) — never an unrestricted allow-all gate.',
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: false,
            description:
              'Optional (P1.0 M6). 8-128 chars of [A-Za-z0-9._:-], starting with a letter or digit. Scoped to workspace + authenticated principal + operation. Same key + equivalent request returns the original outcome (header `Idempotent-Replayed: true`) without running again; same key + different request is 422 XO_IDEMPOTENCY_KEY_REUSED; same key while the original is running is 409 XO_IDEMPOTENCY_IN_PROGRESS (Retry-After); an interrupted original whose end cannot be proven is 409 XO_IDEMPOTENCY_OUTCOME_UNKNOWN and is never re-run or reported as success; an unreadable key record is 500 XO_IDEMPOTENCY_RECORD_INVALID. Authentication, authorization (M2) and approval (M3) are re-checked on every request, replays included. Not an exactly-once guarantee.',
            schema: { type: 'string' },
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['compilationId', 'capabilityId'],
                properties: { compilationId: { type: 'string' }, capabilityId: { type: 'string' }, input: { type: 'object' } },
              },
            },
          },
        },
        responses: {
          '201': {
            description:
              'ExecutionRecord (includes `initiator`: the authenticated principal, never client-supplied), status succeeded or waiting_for_human',
          },
          '401': { description: 'Missing, invalid, revoked, or principal-unbound API key' },
          '200': {
            description:
              'ExecutionRecord, status failed (unapproved, unresolved, invalid input, or runtime failure — still a structured, persisted record)',
          },
          '404': { description: 'Unknown workspace/compilation/capability, or not owned by the caller' },
        },
      },
      get: {
        summary: 'List executions run in this workspace',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ executions: ExecutionRecord[] }' } },
      },
    },
    '/workspaces/{workspaceId}/executions/{executionId}': {
      get: {
        summary: "Get an execution's result/status",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'executionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'ExecutionRecord' },
          '404': { description: 'Unknown execution, or workspace not owned by the caller' },
        },
      },
    },

    // P0.4: source compilation (synchronous) and capability retrieval.
    '/workspaces/{workspaceId}/sources/{sourceId}/compile': {
      post: {
        summary: 'Compile a stored source synchronously and persist the result',
        description:
          "Runs @xo/compiler's compileSources + packageXoirGraph preview against the source's stored bytes. Every call creates a new compilation record (no dedup by digest — see the P0.4 completion report). The response always reflects a finished status (succeeded/failed), never running.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'CompilationRecord, status succeeded' },
          '200': { description: 'CompilationRecord, status failed' },
          '404': { description: 'Unknown/cross-workspace source, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/combined': {
      post: {
        summary: 'Compile several sources together into one compilation (G2i)',
        description:
          'Body `{ sourceIds: [2 to 20 source ids] }`, or `{ compilationIds }` whose sources to compile together. One graph over all of them, the compiler’s cross-document analysis included, so one workflow can be composed from the procedures of several documents: a goal whose needs match steps of different compiled workflows composes one workflow stitched from exactly those steps, in the order the goal gives its needs (`definition.stitched`, `intentTrace.selection.status: stitched`); its readiness certificate asks a person to confirm that order. The record carries `sourceIds`; its capabilities are approved for it like any compilation’s (approving a step in one document’s own compilation does not approve it here). Needs the author role; audited as compilation.started with the number of sources.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: 'The compilation, succeeded' },
          '200': { description: 'The compilation, failed (its error code and message)' },
          '400': { description: 'Fewer than two or more than 20 sources' },
          '404': { description: 'A source or compilation not found' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations': {
      get: {
        summary: 'List compilations run in this workspace',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ compilations: CompilationRecord[] }' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}': {
      get: {
        summary: "Get a compilation's status/metadata",
        description:
          'X21: `incremental` says, per extraction stage, how many units the compilation read and how many it took from earlier compilations of the same units (the workspace compile cache, `XO_COMPILE_CACHE_MB`), and how many cache entries (unit readings, recovered pages) it reused and kept. `attestation` is `{ status: signed, keyId, statementDigest }` (the envelope: `GET …/attestation`) or `{ status: not_signed, why }`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'CompilationRecord' },
          '404': { description: 'Unknown compilation, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/artifact': {
      get: {
        summary: 'Get the complete compilation artifact (PX-1)',
        description:
          'Everything the compiler returned — validation, diagnostics, review queue, unclassified sentences, cross-document conflicts, execution readiness, per-page coverage, pass history — bound to the source set (`sourceSet`, id `ss_…`) and the compile configuration (`configurationDigest`), content-addressed by `digest`. Verified against its digest and the compilation record before it is served; a stored artifact that fails the check is reported, never served. Compilations made before PX-1 have none.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'CompilationArtifact (@xo/pre-execution)' },
          '404': { description: 'Unknown compilation, no artifact, failed integrity check, or workspace not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/attestation': {
      get: {
        summary: "Get and check a compilation's signed attestation (X21)",
        description:
          "An in-toto Statement v1 (predicate `https://xo.dev/attestations/compilation/v1`) in a DSSE envelope, signed with the instance's Ed25519 key: the compilation's artifact (by its digest) and compiled graph (by its hash) were produced by this compiler build from exactly these sources (each by its SHA-256) under this configuration, with how much was read anew. Returned with `verification` — the signature under the instance's keyring, that it names this compilation, and that the artifact and graph stored now are the ones it attests — and `publicKeyPem`, so it can be checked without XO (DSSE PAE, Ed25519).",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description:
              '{ envelope: { payloadType, payload, signatures: [{ keyid, sig }] }, verification: { ok, keyId?, checks: [{ check, ok, detail }] }, publicKeyPem? }',
          },
          '404': {
            description:
              'Unknown compilation, one with no attestation (made before X21, or not signed: the message says why), or workspace not owned by the caller',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/source-quality': {
      get: {
        summary: 'Source quality gate for a compilation (PX-2)',
        description:
          'Per source: quality state (trusted | degraded | partial | blocked), findings (unread pages, pages read only by a hosted model, degraded or blocked text), which waivers cover them, and the gate status for `purpose` (approval | readiness): pass, pass-with-waivers, or blocked with the reasons. Degraded and partial sources need a waiver covering every finding; blocked sources cannot be waived.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'purpose', in: 'query', required: false, schema: { type: 'string', enum: ['approval', 'readiness'] } },
        ],
        responses: { '200': { description: '{ purpose, status, blockers, assessment? }' }, '404': { description: 'Unknown compilation' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/waivers': {
      post: {
        summary: 'Record a source-quality waiver (PX-2)',
        description:
          "Body `{ digestSha256, reason, findings?, scope? }`. Needs the review role and a recent sign-in. The findings are the server's reading of the compilation (a subset may be named, never new ones); the waiver binds to that source version and quality state, is attributed to the authenticated principal, audited (waiver.granted / waiver.denied), append-only, and content-addressed.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'SourceWaiver' },
          '400': { description: 'Nothing to waive, blocked source, unknown finding, or no reason' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/completeness': {
      get: {
        summary: 'Completeness of a compilation, apart from validity (PX-3)',
        description:
          'Dimensions: structure (graph validity), source-coverage (unread pages net of readiness waivers), unparsed-sentences, conflicts, review-items (priority 1-2). Each lists its open items; rulings and waivers close them. Stale rulings (another set, changed text, failed digest) are reported, never applied.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'CompletenessAssessment' }, '404': { description: 'Unknown compilation or no artifact' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/rulings': {
      post: {
        summary: 'Record a human ruling on a review item (PX-3)',
        description:
          'Body `{ reviewItemId, decision }`, decision one of `{kind:"not-operational", note?}`, `{kind:"confirm-rule", condition, outcome}`, `{kind:"resolve-conflict", prevails:"a"|"b", rationale}`, `{kind:"acknowledge", note}`. Needs the review role and a recent sign-in. Bound to the compilation\'s source set; attributed, audited (ruling.recorded / ruling.denied), append-only. A confirm-rule ruling is a confirmed rule in the next compilation of the same source set.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '201': { description: 'HumanRuling' }, '400': { description: 'Unknown item, or a decision that does not fit it' } },
      },
    },
    '/workspaces/{workspaceId}/rulings': {
      get: {
        summary: "List the workspace's human rulings (PX-3)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ rulings: HumanRuling[] }' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/knowledge-change-sets': {
      post: {
        summary: 'Propose the knowledge in a compilation as a Business Knowledge Base change set (PX-4)',
        description:
          'Maps the compiled graph through the XOIR→BKB adapter (mapping xoir-bkb.v1) against the current head state. Nothing is applied: the change set waits for a reviewer. The report lists accepted, unchanged, updated (proposed as supersessions), conflicting, unresolved (ambiguous entities, never merged), rejected (no evidence) and unsupported items. Recompiling the same sources proposes nothing (200, changeSet null). Needs the author role; audited as knowledge.change-set.proposed.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ changeSet: ChangeSet, report }' },
          '200': { description: '{ changeSet: null, report }: nothing new' },
          '404': { description: 'Unknown compilation or no artifact' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/change-sets': {
      get: {
        summary: 'List knowledge change sets with their decisions (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'status', in: 'query', required: false, schema: { type: 'string' }, description: 'proposed | approved | rejected' },
        ],
        responses: { '200': { description: '{ changeSets: ChangeSet[] }' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/change-sets/{changeSetId}': {
      get: {
        summary: 'One knowledge change set: operations, validation findings, reconciliation report, decision (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'changeSetId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'ChangeSet' }, '404': { description: 'Unknown change set' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/change-sets/{changeSetId}/preview': {
      get: {
        summary:
          'Preview a proposed knowledge change set: the state approval would create, and the certified workflows it affects (UW-11a)',
        description:
          'Computed and not stored; the head does not move. `stale` says the head moved since the proposal (propose again). `affected` counts certificates whose dependency root would change (at most 200 listed).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'changeSetId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ preview: ChangeSetPreview, affected: { count, certificates[] } }' },
          '404': { description: 'Unknown change set' },
          '409': { description: 'Already decided' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/rollbacks': {
      post: {
        summary: 'Propose a rollback to an ancestor knowledge state (UW-11a)',
        description:
          'Body `{ toStateId, reason }`. Needs the author role. Proposes a change set (origin rollback); nothing changes until a reviewer approves it, and when the instance requires separation of duties the proposer cannot approve it.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ changeSet }' },
          '409': { description: 'The target is not an ancestor, or nothing differs' },
          '403': { description: 'Needs the author role' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/states': {
      get: {
        summary: 'List knowledge states, newest first (UW-11a)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'page', in: 'query', required: false, schema: { type: 'integer' } },
          { name: 'size', in: 'query', required: false, schema: { type: 'integer' }, description: 'At most 200' },
        ],
        responses: { '200': { description: '{ states: { stateId, parentStateId, changeSetId, createdAt }[], total }' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/change-sets/{changeSetId}/approve': {
      post: {
        summary: 'Approve a knowledge change set, creating the next immutable knowledge state (PX-4)',
        description:
          'Body `{ reason, precedencePolicy? }`. Needs the review role and a recent sign-in. Refused (409 XO_KNOWLEDGE_CHANGE_SET_REFUSED, context.knowledgeError) when already decided, proposed against an older head (stale_base: propose again), or carrying error findings. Competing claims are both kept; the state records the conflict, resolved by the precedence policy when given or left for a ruling.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'changeSetId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ changeSet, state }' },
          '409': { description: 'Refused' },
          '404': { description: 'Unknown change set' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/change-sets/{changeSetId}/reject': {
      post: {
        summary: 'Reject a knowledge change set (PX-4)',
        description:
          'Body `{ reason }`. Needs the review role and a recent sign-in. Its records stay stored for audit but never enter a state through it.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'changeSetId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ changeSet }' }, '409': { description: 'Already decided' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/state': {
      get: {
        summary: 'The head knowledge state: the one created by the last approval (PX-4)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description: 'KnowledgeState (entries with record digests and lifecycle, conflicts, pack bindings, precedence policy, digest)',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/states/{stateId}': {
      get: {
        summary: 'A pinned knowledge state (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'KnowledgeState' }, '404': { description: 'Unknown state' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/states/{stateId}/verify': {
      get: {
        summary: 'Verify a knowledge state: its digest, every record digest, dangling references, authority and evidence (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description:
              '{ stateId, verified, findings, contentRoot }. For the head state, the findings include the head-pointer checks (UW-4b): the pointer names the state of the last state.created event and matches its content root.',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/source-connections': {
      get: {
        summary: 'The workspace source connections (UW-12a; read role)',
        'x-xo-permission': 'read',
        description:
          "Each connection: connectionId, kind (local_folder | agent_folder | microsoft_drive | google_drive | mailbox | calendar), displayName (the folder's last segment: the path is never returned), sync (manual or every N minutes), paused, freshness (never_synced | current | stale | needs_attention | paused | retired), files, lastSync (counts only) and how many role proposals it has. `?retired=true` includes retired connections. See docs/SOURCE_CONNECTIONS.md.",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ connections }' } },
      },
      post: {
        summary: 'Connect a folder as a source (UW-12a; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ kind: "local_folder", root, sync? }`, `{ kind: "microsoft_drive" | "google_drive", credentialId, folder, sync? }` (a workspace credential with the files.read capability; folder from …/drive-folders), `{ kind: "mailbox", mailbox: { protocol: imap | pop3 | microsoft_graph | gmail_api, credentialId, address, port?, folders: [], since }, sync? }` (Phase 1.1, ADR 0068: IMAP/POP3 with a password credential holding message.read, Microsoft/Google with a mail.read sign-in; each message becomes one `.eml` source; nothing in the mailbox is changed; POP3 has no folders; one connection per address and protocol), `{ kind: "calendar", calendar: { protocol: microsoft_graph | google_calendar, credentialId, address, calendars: [], since }, sync? }` (K2: a sign-in with the calendar.read capability; each event becomes one `.ics` source, a repeating event once with its rule; nothing in the calendar is changed; empty calendars means the main one) or `{ kind: "agent_folder", sync? }` (a folder on a person\'s own computer, sent by the XO agent: answers 201 with a one-time pairing code and the command to run there; nothing is synced until it pairs). sync is `{ mode: "manual" }` (default) or `{ mode: "interval", everyMinutes: 15…10080 }`. The folder\'s real path must be inside one of the instance\'s XO_SOURCE_FOLDER_ROOTS (412 otherwise, and always when none is set); links are judged by where they really go. Synced at once: every supported file is stored as a workspace source (origin `connection`) through the same checks as an upload; links, hidden files, secret-looking names and hard-linked files are counted, never read. One active connection per folder (409). Audited.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ connection } (detail)' },
          '409': { description: 'the folder is already connected' },
          '412': { description: 'the folder is not allowed' },
        },
      },
    },
    '/workspaces/{workspaceId}/source-connections/options': {
      get: {
        summary: 'What this instance can connect (UW-12a part 2; read role)',
        'x-xo-permission': 'read',
        description:
          "Answers `{ localFolder: { available, reason? }, drives: [{ provider, kind, displayName, available, reason? }], agent: { available, serverAddress? } }`. A local folder needs XO_SOURCE_FOLDER_ROOTS (reason `no_folders_allowed` without it; `npm run dev` allows the home folder on a local-only server); a drive needs XO_CREDENTIALS_KEY and that provider's OAuth client (reason `connections_not_configured` or `provider_not_configured`). `serverAddress` is XO_PUBLIC_BASE_URL, the address an agent on another computer uses. `mailboxes` (Phase 1.1): `[{ protocol, displayName, available, reason? }]` for imap, pop3, microsoft_graph and gmail_api. `calendars` (K2): the same for microsoft_graph and google_calendar. No path or secret is returned.",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ localFolder, drives, agent, mailboxes, calendars }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/local-folders': {
      get: {
        summary: 'Choose a folder on the computer XO runs on (manage role)',
        'x-xo-permission': 'manage',
        description:
          'Without `path`: the allowed folders (XO_SOURCE_FOLDER_ROOTS). With `path` (inside one of them, judged by its real path): `{ path, parent?, folders: [{ name, path }], readableFiles }` — its subfolders (hidden and excluded ones are not offered; links are not followed), how many files there XO could read, and its parent while that is still allowed. Never a file’s content. 412 when no folder is allowed or the path is outside them.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'path', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ path?, parent?, folders, readableFiles }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/drive-folders': {
      get: {
        summary: 'Browse the folders of a connected drive, to choose one (UW-12a part 2; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Query `provider` (microsoft | google), `credentialId` (a workspace credential with files.read) and `parent` (a ref from a previous answer; absent = the drives). Answers `{ folders: [{ ref, name, kind: drive | folder }] }`, folders only. Every call goes through the credential broker to the provider. 412 when the credential cannot be used.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'provider', in: 'query', required: true, schema: { type: 'string', enum: ['microsoft', 'google'] } },
          { name: 'credentialId', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'parent', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ folders }' }, '412': { description: 'the credential cannot be used' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers': {
      get: {
        summary: 'The workspace’s ledgers, with their summaries (Phase 1.3; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ asOf, ledgers: [{ ledgerId, name, summary }] }' } },
      },
      post: {
        summary: 'Create a standing reconciliation ledger (Phase 1.3; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ name, policy: { currency, tolerance?, deductions?: [{ id, label, rate }], dueSoonDays?, ageing? }, intake?: { <schemaId>: rule } }`. An intake rule says, in a document schema’s own names, which values are an expected item (`as: expected`: table, reference, amount, party, dueDate or dueFrom + dueAfterDays, period, base, rate) or a receipt (`as: received`: amount, date, party, paymentReference, references, lines, searchText). See docs/LEDGER.md. Audited with ids and counts.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'the ledger and its (empty) state' }, '400': { description: 'an invalid policy or rule' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}': {
      get: {
        summary: 'A ledger’s state on a day (Phase 1.3; read role)',
        'x-xo-permission': 'read',
        description:
          'Every expected item with its status (paid, part_paid, overpaid, unpaid_not_due, overdue, short_by_deduction, rate_difference, disputed, written_off, reversed) and `because`, its evidence, matches, days overdue or to due, ageing bucket; every receipt with its status (matched, part_allocated, unmatched, duplicate, reversed, not_ours); the summary and ageing; and the exceptions waiting for a person, with suggestions where exactly one exists. `asOf` (default today) shows any past day again.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ ledger, asOf, summary, expected, received, matches, exceptions }' },
          '404': { description: 'no such ledger' },
        },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/events': {
      get: {
        summary: 'A ledger’s event log (Phase 1.3; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ events }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/intake/{schemaId}': {
      put: {
        summary: 'Set how one kind of document feeds a ledger (Phase 1.3; author role)',
        'x-xo-permission': 'author',
        description: 'Body `{ rule }` (an intake rule). Audited.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'schemaId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ ledger }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/intake': {
      post: {
        summary: 'Record a source’s field reading in a ledger (Phase 1.3; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ sourceId, schemaId }`: the source’s latest reading for that schema becomes items, by the ledger’s rule for it. An item already recorded with the same values adds only new evidence. A row missing a value the rule needs is skipped and listed. Query `asOf` (YYYY-MM-DD, optional): a past day records as of that day (a backfill), today or later records now. Answers `{ expected, received, unchanged, skipped }`. 412 when there is no rule or no reading.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
        ],
        responses: {
          '200': { description: '{ expected, received, unchanged, skipped }' },
          '412': { description: 'no rule or no reading' },
        },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/match': {
      post: {
        summary: 'Apply the matches the rules make by themselves (Phase 1.3; author role)',
        'x-xo-permission': 'author',
        description:
          'Only by a quoted reference that names exactly one open item: per line, a single reference, or several whose amounts (or amounts net of a named deduction) add up to the receipt. Never by amount alone, never between equal candidates. Re-running adds nothing. Answers `{ matched, exceptions }` and the state.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ matched, exceptions, …state }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/decisions': {
      post: {
        summary: 'A person’s decision on a ledger (Phase 1.3; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ kind: match, receivedId, allocations: [{ expectedId, amount }], note? }`, `{ kind: undo, matchId, reason }`, `{ kind: mark_expected, expectedId, mark: disputed | written_off | reversed | open, note? }` or `{ kind: mark_received, receivedId, mark: reversed | not_ours | open, note? }`. Recorded as events with who decided. Audited.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ decision, …state }' }, '400': { description: 'an invalid decision' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/measures': {
      get: {
        summary: 'A ledger’s measures over a period (Phase 1.5; read role)',
        'x-xo-permission': 'read',
        description:
          'Query `from` and `asOf` (to). Documents by channel (mailbox, computer_folder, server_folder, cloud_drive, upload, web, sample), items recorded, matches by rule and by a person with the automatic share, undos, follow-up counts, model calls, arrival-to-ledger minutes (median and 95th percentile), people’s decisions, effort (manual minutes the recorded work would take and minutes people spent, from stated assumptions) and arrival dates per channel and connection. Counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ measures }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/follow-up': {
      put: {
        summary: 'Set how a ledger follows up overdue items (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ followUp: { contacts: { <party>: [addresses] }, subject, body, chaseAfterDaysOverdue?, rechaseAfterDays?, escalateAfterChasers?, escalateTo?, phrases?: { paid|will_pay|dispute|needs_document|acknowledged: [words] } } }`. Templates use {party}, {count}, {total}, {currency}, {items} and {case}. See docs/LEDGER.md.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ followUp }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases/open': {
      post: {
        summary: 'Open a follow-up case per party with overdue items (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description: 'New overdue items join their party’s open case. Idempotent. Answers the number of changes and every case.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ changes, cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases': {
      get: {
        summary: 'Follow-up cases and what should happen next (Phase 1.4; read role)',
        'x-xo-permission': 'read',
        description:
          'Each case: party, items, outstanding, status (needs_chaser, awaiting_approval, awaiting_reply, chase_again, promised, promise_broken, paid_claimed, disputed, needs_document, needs_person, escalated, resolved), `next` in words, chasers sent, drafts and the last reply with what it said. Also `sending` and `followUp` (the policy: contacts by party, templates, timings), or `followUp: null` with no cases when none is set yet. A case with `kind: query` (ADR 0083) asks a party about records a reconciliation found differ: its `lines` (reference, kind short | not_reported | over, both amounts, why) and `pattern`; its formal letter is drafted when the party has an address and is sent only once approved, checked against the latest lines first.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ asOf, cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases/{caseId}/chasers': {
      post: {
        summary: 'Draft a chaser for a case (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description:
          'From the follow-up templates, to the party’s addresses only, with the case token in the subject. Drafting never sends: the workspace’s email step sends it with the approval it requires. 412 when the party has no address or nothing is outstanding.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'caseId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ draft }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases/{caseId}/chasers/{draftId}/sent': {
      post: {
        summary: 'Record that a chaser was sent (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ messageId }`: the sent message’s Message-ID, so replies in its thread find the case. Recording twice changes nothing.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'caseId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'draftId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/replies': {
      post: {
        summary: 'Link email replies to their cases and read what they say (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ sourceIds }` (.eml sources, for example from a mailbox connection). A reply is linked by its thread (In-Reply-To or References names a chaser’s Message-ID) or the case token in its subject, never by the sender alone. What it says comes from the follow-up phrases (paid, will_pay with the promised date, dispute, needs_document, acknowledged), with the sentence as the quote; a reply that says several things or none known is `unclear`. Answers `{ linked, unlinked, byIntent, notEmail, cases }`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ linked, unlinked, byIntent, notEmail, cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases/{caseId}/decisions': {
      post: {
        summary: 'A person’s decision on a case (Phase 1.4; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ kind: resolve | reopen, why }`, `{ kind: escalate, to?, why? }` or `{ kind: link_reply, sourceId, intent, promisedDate? }`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'caseId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/suggestions': {
      get: {
        summary: 'Improvement suggestions found in a ledger’s work (Phase 2.3; read role)',
        'x-xo-permission': 'read',
        description:
          'Query `from` (default 90 days before) and `asOf`. Each suggestion comes from a generic pattern (manual_documents_hold_up_matching, manual_intake_could_arrive_by_mail, manual_intake_on_a_cadence, receipts_without_references, repeated_manual_matching, unanswered_chasers) fired by the facts of the work: id, kind, subject, title, action, evidence sentences, sourceIds, saving { minutesPerMonth, basis } on stated assumptions, measure, status (proposed, adopted, dismissed). Adopted ones carry `before` and `after` (measured again from 28 days after adoption).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ from, asOf, assumptions, suggestions }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/suggestions/{suggestionId}/decision': {
      post: {
        summary: 'Adopt, dismiss or reopen a suggestion (Phase 2.3; author role)',
        'x-xo-permission': 'author',
        description: 'Body `{ decision: adopt | dismiss | reopen }`. Audited with ids only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'suggestionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ suggestionId, decision }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/dashboard': {
      get: {
        summary: 'A ledger’s dashboard, resolved for a role (Phase 2.2; read role)',
        'x-xo-permission': 'read',
        description:
          'Query `role` and `asOf`. The first version is generated from the ledger. Every tile is resolved against the ledger’s data (items, receipts, exceptions, cases, suggestions); every number carries the ids of the items behind it.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'role', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ version, title, roles, asOf, currency, view }' } },
      },
      put: {
        summary: 'Write a new dashboard version (Phase 2.2; author role)',
        'x-xo-permission': 'author',
        description: 'Body `{ spec }`, checked against the catalogue of datasets and fields (400 lists the problems).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ version }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/dashboard/versions': {
      get: {
        summary: 'Every version of a ledger’s dashboard, and its catalogue (Phase 2.2; read role)',
        'x-xo-permission': 'read',
        description: 'Versions record how each was made (generated, written, asked, restored), when and by whom.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ versions, catalogue }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/dashboard/ask': {
      post: {
        summary: 'Change a dashboard by asking (Phase 2.2; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ request }`. The governed model (ADR 0055) receives the catalogue, the current specification and the request, never the data; its proposal is checked like any other. 412 when no model may be used or the proposal does not fit the data.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ version, spec }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/dashboard/restore': {
      post: {
        summary: 'Make an earlier dashboard version current again (Phase 2.2; author role)',
        'x-xo-permission': 'author',
        description: 'Body `{ version }`; saved as a new version.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ version }' } },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs': {
      post: {
        summary:
          'Design a workflow from a goal: an approval workflow, a procedure, or a plan of XO’s own steps (ADR 0082, 0089; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ goal }`. Any other goal (ADR 0089) is planned from the steps XO runs itself — read a list, bring columns in from a related list, keep the records the goal names, find each record’s own files (by name, folder or text), draft one email each, a person approves, send, keep a table — read from the goal’s words and, when the workspace’s model is reachable, proposed by it from the documents’ structure (never a value); every step is checked against the documents and measured (`trace.kind` `plan`, with `plan`, `preview`, `dropped`, `origin`). An approval goal gets a design from who-approves-what sentences in the goal or approved knowledge (never from data), applied to the workspace’s table of requests; with no such sentence, 412 says what to state. A goal of several steps (update, draft chasers, approve, send, escalate) gets a procedure over the installed workflow that fits; a send always follows an approval a person decides. Each design carries its steps, evidence, warnings and what was not built, and is checked against the Workflow IR rules.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: '{ designs }' } },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs/{designId}/dry-run': {
      post: {
        summary:
          'A dry run of a design before approval: every row, every email as drafted, every change and call, nothing done (G4; author role)',
        'x-xo-permission': 'author',
        description:
          'Runs the design in the runtime’s preview against the workspace as it is now: approvals count as given and waits as passed; every call that would change anything is recorded with its arguments and not made. Answers `{ dryRun: { dryRunId, state, asOf, rows: { headers, items, total }, messages: [{ to, subject, body, attachments }], notDrafted, alreadySent, alert?, changes: [{ use, label, inputs }], leftOut, wouldCall: [{ step, connector, operation, sideEffect }], cannotPreview } }`. Rows are capped at 5,000 (`total` says how many). `cannotPreview` names, in words, exactly what could not be shown (a step that needs a model the dry run could not reach, a wait for an outside event, rows an outside read failed for). A design that is not a plan answers `state: not_run` with the reason. Audited with counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'designId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ dryRun }' }, '404': { description: 'No such design' } },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs/{designId}': {
      get: {
        summary: 'One workflow design, with what it changed when it is a changed version (G6; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'designId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ design }' }, '404': { description: 'No such design' } },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs/{designId}/editor': {
      get: {
        summary: 'What can be changed in a plan design, field by field (G6; read role)',
        'x-xo-permission': 'read',
        description:
          'Answers `{ designId, steps: [{ at, op, words, removable, filter?, sort? }], columns: [{ column, holds: amount|date|text, values? }], email?: { to, subject, body, send, attach, canAttach }, schedule, wait, followUp, canWait, canFollowUp }`: every column a condition can be put on (with its values when it has at most 50). Plans only (412 for approval and procedure designs).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'designId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The editor' }, '412': { description: 'Not a plan' } },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs/{designId}/edits': {
      post: {
        summary: 'Change a design in plain words or field by field: a new design to approve, with what changed (G6; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ instruction, timezone? }` (the change in words, up to 1,000 characters: “skip the Pune branch”, “only those over 50,000”, “send on Mondays at 9”, “keep them as drafts”, “wait 2 working days”, “remind them after 3 days”, “change the subject to …”, “the top 10 by Amount”) or `{ changes: [...] }` from the editor: `add_filter { filter }`, `change_filter { at, filter }`, `remove_step { at }`, `sort { column, descending, limit? }`, `schedule { schedule | null }`, `sending { send }`, `attach { attach }`, `wording { subject?, body? }`, `wait { wait | null }`, `follow_up { followUp | null }`. Words XO reads itself are read from the rows (which column “Pune” is a value of); a request it does not fully understand goes to the workspace’s model, whose proposal is checked like any change (a value it names must be one a row has). A request is never half applied: what is not understood is refused (400) with each part and why. Answers 201 `{ design, edit: { from, read: words|model|editor, understood, changes: [{ kind, part, what, before?, after? }], rows: { before, after, left, added, leftExamples, addedExamples, emails? }, replaces? } }`; the new design has its own digest and needs approval. 412 for a version replaced since. Audited with counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'designId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ design, edit }' },
          '400': { description: 'Not understood, or a change that cannot be made' },
          '412': { description: 'Not a plan, or a version replaced since' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-designs/{designId}/approve': {
      post: {
        summary: 'Approve and install a constructed workflow (ADR 0082; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ digest, acknowledgeWarnings? }`. A design with warnings needs acknowledgeWarnings: true (412 otherwise, naming each). G6: a changed design (`edit`) of a workflow in use replaces it: the old workflow records `replacedBy` and starts no more runs (runs it started finish), its pause, sending connection, documents seen and waiting events carry over, and webhooks and application events go to the new one. Refused (412) when that workflow was replaced by another changed version since, or an emergency stop holds it. G2j: refused (412) when the instance enforces its release gate (XO_GOAL_RELEASE_GATE=enforce) and a kind of goal the design is has not been released (GET /instance/goal-releases); each design’s `trace.release` says its kinds and whether each is released. Audited.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'designId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '201': { description: '{ workflow }' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows': {
      get: {
        summary: 'The workspace’s constructed workflows (ADR 0082; read role)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ workflows }' } },
      },
    },
    '/workspaces/{workspaceId}/exceptions': {
      get: {
        summary: 'Every item a run set aside, grouped by why (V7)',
        description:
          'Answers { since, days, total, groups: [{ reason, kind: row|message|change, count, items: [{ workflowId, name, runId, at, label, kind }] }] }: rows a workflow built from a goal did not write to (no address, no file of theirs, a protected recipient), messages that bounced or failed or whose sending is in doubt, changes another system refused, over the last `days` (default 30, at most 90), up to 50 items per group, the largest groups first. Needs read access.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'days', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 90 } },
        ],
        responses: { '200': { description: 'The set-aside items, grouped' } },
      },
    },
    '/workspaces/{workspaceId}/daily-brief': {
      get: {
        summary: 'The caller’s daily brief: their choice and today’s brief as it would be sent (A9)',
        description:
          'Answers { preference: { on, hour, timeZone, todayDone, dueNow, lastSentAt? }, mail: on|off, address, brief: { since, until, needsYou, xoDid, atRisk, empty } }. The brief covers the approvals the caller may decide, what workflows built from goals did and sent, other runs, items set aside, stops and the plan’s limits, since the last brief (at most a week back). Names of workflows, counts and reasons only: no row, address or message body. Needs read access.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'The choice and the brief' } },
      },
      put: {
        summary: 'Turn the caller’s daily brief on or off, and choose its hour (A9)',
        description:
          'Body { on, hour (0–23), timeZone (an IANA zone such as Asia/Kolkata) }. Turned on, or moved, after today’s hour has passed, the first brief comes tomorrow. At most one a day; a day with nothing to say sends nothing. Audited as daily_brief.preference_set. Answers as GET. Needs read access; the choice is the caller’s own.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['on', 'hour', 'timeZone'],
                properties: { on: { type: 'boolean' }, hour: { type: 'integer', minimum: 0, maximum: 23 }, timeZone: { type: 'string' } },
              },
            },
          },
        },
        responses: { '200': { description: 'The choice, kept' }, '400': { description: 'Not a whole hour, or not a time zone' } },
      },
    },
    '/workspaces/{workspaceId}/daily-brief/send': {
      post: {
        summary: 'Mail the caller their brief now, even an empty one, to see what it is like (A9)',
        description:
          'Answers { sent: true }, audited as daily_brief.sent. 412 with the reason when this XO sends no mail or there is no address for the caller. Does not change when the next daily brief comes. Needs read access.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Sent' }, '412': { description: 'No mail on this XO, or no address for the caller' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-runs/recent': {
      get: {
        summary: 'The latest runs of every workflow built from a goal, newest first (G10)',
        description:
          'Answers { runs: [{ workflowId, name, runId, at, trigger, state, waiting }] }: up to 10 runs per workflow (a workflow replaced by a changed version included: its runs happened) and `limit` (default 50, at most 100) in all. One request for Home and Activity instead of one per workflow. Needs read access.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'limit', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 100 } },
        ],
        responses: { '200': { description: 'The runs' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-runs/waiting': {
      get: {
        summary: 'Every run of a workflow built from a goal that waits for a person, newest first (ADR 0095; read role)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ waiting: [{ workflowId, name, runId, approvalId, at, summary }] }' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs': {
      get: {
        summary: 'The recent runs of a plan, with what started each (ADR 0090)',
        'x-xo-permission': 'read',
        parameters: ['workspaceId', 'workflowId'].map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
        responses: { '200': { description: '{ runs: [{ runId, state, at, trigger, waitingFor, outputs }] }' } },
      },

      post: {
        summary: 'Start a run of a constructed workflow on the engine (ADR 0082; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ asOf? }`. An approval workflow runs over the requests in the documents of its layout that its register has not decided (200 with run: null when there are none). Answers the run: state, outputs, and the approvals waiting for a person with their summaries.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '201': { description: '{ run }' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}': {
      get: {
        summary:
          'Where a constructed workflow’s run stands (ADR 0082; read role): waitingFor with the digest of what each approval shows, and (ADR 0097) cancellation, interrupted, failure, items, delivery, retryOf, retries, retriable',
        description:
          'G13: a finished run of a plan built from a goal carries `outcome`: the goal, a `headline` ("3 of 5 members had their email; 1 bounced; 1 no address."), the `measure` (`kind` emails, changes, calls or report; `target`, `reached`, `noun`), the `gaps` by reason with the rows’ labels (at most 20 each), `complete`, and `next` steps (`retry`, `fix_and_run_again`, `check_other_side`, `schedule`, `none`) with what to do.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ run }' } },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/approvals/{approvalId}': {
      post: {
        summary: 'Decide an approval step (ADR 0082; review role, recent sign-in)',
        'x-xo-permission': 'review',
        description:
          'Body `{ action: approve | reject, digest, comment? }`. `digest` is the digest of what the person was shown, as the run’s waitingFor gives it (ADR 0097): if what the approval covers changed since (a draft, a recipient, a file, the sending account, a prepared change) the decision is refused with 412 and nothing moves. The decision, with the digest, is signed with the workspace’s approval key, journaled and verified by the engine; the send after it is refused if what it would send no longer has that digest. `runId` is the item’s run for an approval workflow (as listed in waitingFor).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ run }' },
          '400': { description: 'No action, or no digest of what was shown' },
          '404': { description: 'No such pending approval' },
          '412': { description: 'What the approval covers changed since it was shown, or it was decided already' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/cancel': {
      post: {
        summary: 'Cancel a run of a constructed workflow through the engine (ADR 0097; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ reason? }` (at most 500 characters). Recorded first; the run stops before its next step or call; completed steps stand; a call in flight becomes an unknown outcome for a person; a batch’s decided items stand. A run another request or process drives applies it at its next checkpoint (`cancellation.applied` false until then).',
        parameters: ['workspaceId', 'workflowId', 'runId'].map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
        responses: {
          '200': { description: '{ run, cancelRecorded }' },
          '400': { description: 'Reason too long' },
          '404': { description: 'No such run' },
          '412': { description: 'The run has already ended' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/runs/{runId}/retry': {
      post: {
        summary: 'Run again only what failed in a finished run, as a new run with its own approval (ADR 0097; author role)',
        'x-xo-permission': 'author',
        description:
          'A batch: its failed, cancelled or never-started items, less any decided since. A plan: its emails, rows and changes refused or not sent, as they were worded; never one that went or is in doubt. A procedure is run again as a whole (412). One open retry of a run at a time.',
        parameters: ['workspaceId', 'workflowId', 'runId'].map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' },
        })),
        responses: {
          '201': { description: '{ run } (with retryOf)' },
          '404': { description: 'No such run' },
          '412': { description: 'Not finished, nothing to retry, a retry still open, or a procedure' },
        },
      },
    },
    '/workspaces/{workspaceId}/constructed-workflows/{workflowId}/decisions': {
      get: {
        summary: 'An approval workflow’s decision register (ADR 0082; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ decisions }' } },
      },
    },
    '/workspaces/{workspaceId}/compositions': {
      post: {
        summary: 'Compose a workflow extension from a goal (Phase 2.1; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ goal, labelled?: { sourceIds, labels: { matches: [{ sourceId, references }] }, asOf? } }`. Candidates come from the installed packs’ patterns that fit the goal, a variant of each, and, when the workspace allows a model, a model’s adaptation (it sees the patterns and the documents’ names and headers, never values). Each is checked; with a labelled month each is run in shadow and scored (correct, falseMatches, missed, unrouted); one false match makes it ineligible. 412 when no pattern fits.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ composition }' } },
      },
    },
    '/workspaces/{workspaceId}/compositions/{compositionId}': {
      get: {
        summary: 'A composition and its candidates (Phase 2.1; read role)',
        'x-xo-permission': 'read',
        description:
          'Candidates with digest, origin (pattern, variant, model), blueprint, problems and shadow score; and the approval, once made.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compositionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ composition }' } },
      },
    },
    '/workspaces/{workspaceId}/compositions/{compositionId}/approve': {
      post: {
        summary: 'Approve and install a candidate (Phase 2.1; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ digest, acceptUnscored? }`. Installs the schemas, a ledger with the policy, intake and follow-up, and an extension pinned by the digest; a scored design is saved as a proven pattern. Refused for a candidate with problems or a false match; one with no shadow score needs acceptUnscored: true, which is recorded.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compositionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension }' } },
      },
    },
    '/workspaces/{workspaceId}/extensions': {
      get: {
        summary: 'The workspace’s workflow extensions (Phase 2.1; read role)',
        'x-xo-permission': 'read',
        description: 'Each with its digest, ledger, approval, processed and unrouted sources, and last run.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ extensions }' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/run': {
      post: {
        summary: 'Run an extension on the documents it has not processed (Phase 2.1; author role)',
        'x-xo-permission': 'author',
        description:
          'Routes each new source by the blueprint, reads it, records it in the ledger, matches, opens follow-up cases and brings replies into them. A document nothing fits is listed as unrouted, never guessed. Query `asOf`. ADR 0082: the run is a Workflow IR run on the canonical engine (journaled; `engine.runId` in the answer) and an emergency stop on the extension (`ext_…`) or on `xo.run_extension` holds it (412).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description:
              '{ read, recorded, replies, unrouted, notRecorded, matched, casesChanged, run } (ADR 0088: `run` is the journal entry)',
          },
          '412': { description: 'Paused, archived or never published (ADR 0088), or held by an emergency stop' },
        },
      },
    },
    ...LIFECYCLE_PATHS,
    ...GOAL_PLAN_PATHS,
    ...ORGANISATION_PATHS,
    ...CAPABILITY_PATHS,
    ...APPLICATION_PATHS,
    '/workspaces/{workspaceId}/extensions/{extensionId}/waiting/{sourceId}': {
      post: {
        summary: 'Decide on a document the extension could not record (author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ decision: accept_reading | not_relevant }`. A document routed and read whose reading failed a check or missed a value, or that could not be read, waits in `notRecorded`; one nothing fitted waits in `unrouted`. `accept_reading` records the reading as it is and matches; `not_relevant` sets it aside as not belonging to this work. Audited with ids only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension }' }, '404': { description: 'not waiting' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}': {
      get: {
        summary: 'One extension: what it understood, what it asks, and its reconciliation (read role; ADR 0079)',
        'x-xo-permission': 'read',
        description:
          'The extension with `coverage` (status complete | incomplete | empty, a headline, and every gap: unreadable, unplaced, awaiting_confirmation, not_recorded, awaiting_reference, each with why and what to do next), `questions` (documents XO could not place by itself, each with ranked role proposals, their evidence and proposed column mapping, and `documentTables`: the document’s tables by their headers, never a value, so a person can choose columns), `placedAs` (how each document was placed: person, layout or routing, and the layout claim and similarity when a remembered layout was applied), and `reconciliation` (relationship, counts, totals with their coverage label, missing-reference requests), and, for a workflow that reconciles more than one relationship (G16), `relationships` (each id, name and roles) and `alsoReconciliations`. Never a zero shown as a result while coverage is incomplete.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension }' }, '404': { description: 'no such extension' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/questions/{sourceId}': {
      post: {
        summary: 'Answer XO’s question about a document: confirm what it is, or set it aside (author role; ADR 0079)',
        'x-xo-permission': 'author',
        description:
          'Body `{ decision: confirm | set_aside, schemaId?, columnMaps?: { table: { column: header } }, fieldLabels?: { field: label }, remember?: boolean }`. `confirm` places the document as `schemaId`, read with the given mapping or, when none is given, XO’s proposal for that role taken as it is (every required column needs a header). Unless `remember: false`, the layout and mapping become an approved knowledge claim (`xo-understanding:layout`, evidence: the document’s header row), and every document still waiting is looked at again, so one with the same layout is placed by it, visibly. 400 when a header is not in the document or a required column has none. Audited with ids only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ extension, run? }' },
          '400': { description: 'not a valid answer' },
          '404': { description: 'XO is not asking about that document' },
        },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/relationship': {
      post: {
        summary: 'Confirm how the reference and the reported dataset relate (author role; ADR 0079)',
        'x-xo-permission': 'author',
        description:
          'Body `{ decision: confirm | clear, referenceColumn?, reportedColumn?, relationship? }`. XO proposes the join from the overlap of normalised identifiers, with counts (matched, only in the reference, only in the reported, ambiguous); nothing is reconciled until a person confirms it. Exact normalised identifiers only; duplicates are held as ambiguous; keys that differ slightly are offered as `nearMatches` for review, never matched. A workflow that reconciles more than one relationship (G16, `relationships` on the extension) names the one decided by `relationship` (its id; the first, `main`, when absent); each is confirmed on its own. 400 when `relationship` names none of them. Audited with counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension }' }, '412': { description: 'this workflow does not reconcile two datasets' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/tolerance': {
      post: {
        summary: 'Accept XO’s proposed amount tolerance, or go back to exact (author role; ADR 0079)',
        'x-xo-permission': 'author',
        description:
          'Body `{ decision: accept | exact, tolerance?, relationship? }`. Amounts agree exactly after rounding to the minor unit by default. XO may propose a tolerance from the data (most differences are rounding), with its evidence; only that proposed value can be accepted (`tolerance`, minor units), never a wider one. Each relationship of a workflow has its own tolerance (`relationship`, its id; the first when absent). Audited.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension }' }, '412': { description: 'not the proposed tolerance' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/documents/{sourceId}/reopen': {
      post: {
        summary: 'Say a document was placed wrongly: it is asked about again (author role; ADR 0084)',
        'x-xo-permission': 'author',
        description:
          'XO forgets how it placed the document and asks about it again, using no remembered layout, file name or earlier answer. The answer then judges the decision that placed it: a layout whose decision a person corrects is listed for review in the value report. Audited with ids only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ extension, run }' }, '404': { description: 'XO has not placed that document' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/questions/{sourceId}/replay': {
      get: {
        summary: 'Before confirming: what the layout would have decided for every document already placed (read role; ADR 0084)',
        'x-xo-permission': 'read',
        description:
          'The layout a confirmation would remember (XO\u2019s proposed columns for `schemaId`, or its first proposal) is matched against every past document of the workflow the way a run matches it. Each past document it applies to agrees, conflicts with an answer a person stood behind (then `safe` is false), or overrides one only a rule gave; `covers` lists those a person or a model had to answer. `alsoPlaces` lists documents still waiting that it would place. Changes nothing.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'schemaId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ replay } or { why } when there is no layout to check' },
          '404': { description: 'no such question' },
        },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/value': {
      get: {
        summary: 'What this workflow\u2019s decisions cost and saved, and how that changed (read role; ADR 0084)',
        'x-xo-permission': 'read',
        description:
          'How each decision was made (a rule, approved knowledge, a model proposal checked by rules, or a person), by month or week: decisions waiting for a person, what models cost and were sent (bytes, tokens, cost at the instance\u2019s configured prices, calls without a price counted apart), answers a person compiled into knowledge, decisions a person confirmed or corrected, and each piece of knowledge\u2019s uses and corrections (knowledge corrected even once is listed under `toReview`). Beside it, an ESTIMATE of a model reading every document whole, with its assumptions in words; no money without prices. Ids and counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
          { name: 'bucket', in: 'query', required: false, schema: { type: 'string', enum: ['month', 'week'] } },
        ],
        responses: { '200': { description: '{ value }' } },
      },
    },
    '/workspaces/{workspaceId}/value': {
      get: {
        summary: 'What every workflow\u2019s decisions in this workspace cost and saved (read role; ADR 0084)',
        'x-xo-permission': 'read',
        description:
          'How each decision was made (a rule, approved knowledge, a model proposal checked by rules, or a person), by month or week: decisions waiting for a person, what models cost and were sent (bytes, tokens, cost at the instance\u2019s configured prices, calls without a price counted apart), answers a person compiled into knowledge, decisions a person confirmed or corrected, and each piece of knowledge\u2019s uses and corrections (knowledge corrected even once is listed under `toReview`). Beside it, an ESTIMATE of a model reading every document whole, with its assumptions in words; no money without prices. Ids and counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
          { name: 'to', in: 'query', required: false, schema: { type: 'string', format: 'date' } },
          { name: 'bucket', in: 'query', required: false, schema: { type: 'string', enum: ['month', 'week'] } },
        ],
        responses: { '200': { description: '{ value }' } },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/disputes': {
      post: {
        summary: 'Mark a reconciled record disputed, or clear the dispute (author role; ADR 0083)',
        'x-xo-permission': 'author',
        description:
          "Body `{ decision: dispute | clear, key, why, relationship? }`. Only a record the latest reconciliation of that relationship (its id; the first when absent) found differs can be disputed. It stays a difference, marked with who disputed it and why, by sender and in the counts. A party's reply that disputes its letter marks that letter's records disputed too, from the case log. Audited with ids only.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ extension }' },
          '404': { description: 'clearing a record that is not disputed' },
          '412': { description: 'the record does not differ in the latest reconciliation' },
        },
      },
    },
    '/workspaces/{workspaceId}/extensions/{extensionId}/results': {
      get: {
        summary: 'The reconciliation, record by record, with its coverage (read role; ADR 0079)',
        'x-xo-permission': 'read',
        description:
          'Answers `{ coverage, reconciliation }`: every result (matched, underpaid, overpaid, missing_from_reported, unexpected_in_reported, ambiguous) with expected and reported amounts in minor units and the source rows and mapping behind it; totals labelled with their coverage ("Reconciled N of M reported records; K documents from J senders with nothing to check against yet, placed and totalled"); and the specific reference input still needed. `parties` (ADR 0083): every sender, reconciled (matched count, each difference with its explanation, short and over totals, the pattern most differences share) or placed with its record count and total; `held` rows and left-out totals per document; `duplicates` counted once. A disputed difference carries `disputed` (who, why, from a person or a reply). G16: `alsoReconciliations` holds the same for each further relationship the workflow reconciles (its `relationshipId` and `relationshipName`); `sinceLast` says how many documents were read and how many reused unread (unchanged since the last run), and which records are new, changed or gone. Query letters are drawn from the first relationship only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'extensionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ coverage, reconciliation, alsoReconciliations? }' } },
      },
    },
    '/workspaces/{workspaceId}/understanding/layouts': {
      get: {
        summary: 'The document layouts people confirmed (read role; ADR 0079)',
        'x-xo-permission': 'read',
        description:
          'Each remembered layout: its knowledge claim id, the header fingerprint, the schema and the column mapping, the scope (the workspace), who confirmed it and when. Only approved claims whose evidence still resolves are listed (the knowledge base’s executable-use gate).',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ layouts }' } },
      },
    },
    '/workspaces/{workspaceId}/understanding/layouts/{claimId}/forget': {
      post: {
        summary: 'Forget a remembered layout (manage role; ADR 0079)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ reason }`. Retires the layout claim in a new knowledge change set (a rollback with history); later documents with that layout are asked about again. Audited.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'claimId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ forgotten, changeSetId }' }, '404': { description: 'no such layout' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/sending': {
      put: {
        summary: 'Switch chaser sending on or off (on: manage role and a recent sign-in; off: author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ state: on | off, credentialId? }`. A ledger sends nothing until a manager switches sending on and names the email connection (`credentialId`); until then drafts stay drafts (shadow). Anyone who may work on the ledger can switch it off, and a batch being sent stops at the next draft. Audited with the state only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ sending }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/chasers/send': {
      post: {
        summary: 'Send a batch of drafted chasers a person approved (review role)',
        'x-xo-permission': 'review',
        description:
          'Body `{ drafts: [{ caseId, draftId }] }` (up to 100). Each draft is checked against the ledger just before it goes (the same items and amounts, still owed and overdue; recipients only the case’s contacts) and sent through the governed email adapter with a Message-ID fixed by the draft. A send is recorded as started before it happens; a draft whose send is in doubt is never sent again by XO. Answers `{ outcomes: [{ draftId, outcome: sent | skipped | failed | uncertain | stopped, messageId? | why }], cases }`. 412 while sending is off. Audited with counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ outcomes, cases }' }, '412': { description: 'sending is off' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/cases/{caseId}/chasers/{draftId}/not-sent': {
      post: {
        summary: 'Record that a chaser whose send was in doubt was not sent (author role)',
        'x-xo-permission': 'author',
        description: 'After a person checked the Sent folder. The draft can then be approved again.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'caseId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'draftId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ cases }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/evidence': {
      post: {
        summary: 'The evidence behind a dashboard number (read role)',
        'x-xo-permission': 'read',
        description:
          'Body `{ ids }`: the item ids a dashboard number carries. Answers `{ items: [{ id, side, reference, party, amount, outstanding, status, because, evidence: [{ sourceId, document, where?, quote? }] }] }`. Query `asOf`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ items }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/scorecard': {
      get: {
        summary: 'The pilot scorecard: the fourteen success criteria from what was recorded (read role)',
        'x-xo-permission': 'read',
        description:
          'Query `from` (default 28 days before `asOf`), `asOf` (default today), and the team’s baseline: `baselineMonthEndMinutes`, `baselineUnexplained`. Answers `{ from, to, criteria: [{ n, measure, target, gate: must | should, value?, met: true | false | null, basis }], summary }`. A criterion the records cannot measure says what would (met null).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'baselineMonthEndMinutes', in: 'query', required: false, schema: { type: 'number' } },
          { name: 'baselineUnexplained', in: 'query', required: false, schema: { type: 'number' } },
        ],
        responses: { '200': { description: '{ from, to, criteria, summary }' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot': {
      get: {
        summary: 'A ledger’s pilot: the team’s baseline from before XO and what people recorded during the pilot (E4; read role)',
        'x-xo-permission': 'read',
        description:
          'Answers `{ baseline (the latest) | null, baselines (every version, with by and at), entries, reports, satisfaction: { answers, mean, mine, each? }, consent (the customer’s consent to publish a case study, M8) | null }`. Each satisfaction answer is shown only to a manager; everyone sees the count, the mean and their own.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The pilot record' }, '404': { description: 'No such ledger' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/baseline': {
      put: {
        summary: 'Set the team’s baseline from before XO: a new version, the latest applies (E4; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ from, to, source, monthEndHours, daysToClose, errorsCaught, errorsMade, unexplainedBalance?, dsoDays?, hourlyCost? }`: the period the numbers come from, how they were measured, the hours a month-end took, calendar days from a month’s end to its close, differences the team found and mistakes it made in a month, and optionally the unexplained balance, days sales outstanding and the cost of an hour of the team’s time. Answers the record. Audited as ledger.pilot_baseline_set.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The record' }, '400': { description: 'A value missing or out of range' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/entries': {
      post: {
        summary: 'Record a pilot measure only people can give (E4; author role)',
        'x-xo-permission': 'author',
        description:
          'Body, by `kind`: `time` `{ period: YYYY-MM, hours, note? }` (hours the team spent on that month; several entries for a month add up); `month_closed` `{ period, closedOn }`; `running_cost` `{ period, amount, note? }`; `evaluation` `{ measure: field_accuracy, period, checked, right, missesReported }` or `{ measure: false_matches, period, matches, falseMatches }` (the labelled month); `core_check` `{ commit, passed, note? }` (the release check that the engine carries nothing made for this customer). Answers 201 `{ entry, pilot }`. Audited as ledger.pilot_recorded.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '201': { description: '{ entry, pilot }' }, '400': { description: 'A value missing or out of range' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/satisfaction': {
      post: {
        summary: 'Answer the pilot survey: the caller’s own score, 1 to 5; a later answer replaces it (E4; read role)',
        'x-xo-permission': 'read',
        description:
          'Body `{ score: 1..5, comment? }`. Answers the record. Audited as ledger.pilot_answered (no score or comment in the log).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The record' }, '400': { description: 'Not a whole number from 1 to 5' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/report': {
      get: {
        summary:
          'The pilot report: the outcome against the team’s baseline, every success criterion, and the exit it points to (E4; read role)',
        'x-xo-permission': 'read',
        description:
          'Query `from`, `asOf` (default the 28 days to today), `dsoLedgerId?` (the ledger of what customers owe, for days sales outstanding), `heldLedgerId?` (a ledger of money held for others, for paying it on in time). Answers `{ from, to, baseline | null, comparison: [{ measure, unit, baseline?, measured?, change?, better, basis }] (hours a month-end takes, errors caught, errors made, days to close a month, unexplained balance, days sales outstanding), criteria (as the scorecard), summary, exit: { decision: convert | extend | stop | not_decided, why, rule }, toRecord }`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'dsoLedgerId', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'heldLedgerId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The report' }, '404': { description: 'No such ledger' } },
      },
      post: {
        summary: 'Record the pilot report for a period, so a must-pass gate failing in two reports is counted (E4; author role)',
        'x-xo-permission': 'author',
        description: 'The same query as the report. Answers 201 with the report. Audited as ledger.pilot_report_recorded.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'dsoLedgerId', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'heldLedgerId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '201': { description: 'The recorded report' } },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/case-study': {
      get: {
        summary: 'The case study of a pilot, with the return on what XO costs, from the pilot’s measured numbers (M8; read role)',
        'x-xo-permission': 'read',
        description:
          'The report’s query (`from`, `asOf`, `dsoLedgerId?`, `heldLedgerId?`) and the assumptions of the return: `hourlyCost?` (overrides the baseline’s), `costPerError?` (not counted when absent), `priceMonthly` (XO’s price a month; the return is not worked out without it), `setupCost?` (a one-off cost, for the payback). Answers `{ format: xo-case-study/1, period, currency, customer: { named, displayName | description } | null, consent | null, quote?, baseline, results (the measures with both a baseline and a measured number; hours count only when the team logged them), notMeasured, satisfaction, gates, exit, return: { inputs: [{ key, label, value, unit, source: measured | baseline | assumed, basis }], missing, monthly: { hoursSaved, timeValue, errorsAvoided, errorValue, runningCost, price, net } | null, paybackMonths, annualReturnPercent }, publishable, blockers, reportDigest }`. `format=markdown` answers the case study as a Markdown download.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'from', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'asOf', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'dsoLedgerId', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'heldLedgerId', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'hourlyCost', in: 'query', required: false, schema: { type: 'number', minimum: 0 } },
          { name: 'costPerError', in: 'query', required: false, schema: { type: 'number', minimum: 0 } },
          { name: 'priceMonthly', in: 'query', required: false, schema: { type: 'number', minimum: 0 } },
          { name: 'setupCost', in: 'query', required: false, schema: { type: 'number', minimum: 0 } },
          { name: 'format', in: 'query', required: false, schema: { type: 'string', enum: ['json', 'markdown'] } },
        ],
        responses: {
          '200': { description: 'The case study (JSON), or the Markdown download' },
          '400': { description: 'An assumption or the format is not valid' },
          '404': { description: 'No such ledger' },
        },
      },
    },
    '/workspaces/{workspaceId}/ledgers/{ledgerId}/pilot/case-study/consent': {
      put: {
        summary: 'Record the customer’s consent to publish a case study of the pilot, named or described (M8; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ named: true, displayName, givenBy, givenOn, quote? }` or `{ named: false, description, givenBy, givenOn, quote? }`: whether the case study uses the customer’s name or a description they agreed to, who at the customer agreed and on what day, and a sentence they agreed to be quoted saying. A new version each time; the latest applies. Needs a recent sign-in. Answers the pilot record. Audited as ledger.case_study_consent_recorded.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'The record' },
          '400': { description: 'A value missing or not valid' },
          '403': { description: 'Not a manager, or the sign-in is not recent' },
          '404': { description: 'No such ledger' },
        },
      },
      delete: {
        summary: 'Withdraw the customer’s consent: the case study is no longer publishable (M8; manage role)',
        'x-xo-permission': 'manage',
        description: 'Answers the pilot record. Audited as ledger.case_study_consent_withdrawn.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'ledgerId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The record' }, '404': { description: 'No such ledger, or no consent in force' } },
      },
    },
    '/workspaces/{workspaceId}/document-schemas': {
      get: {
        summary: 'The workspace’s document schemas, latest version of each (Phase 1.2; read role)',
        'x-xo-permission': 'read',
        description:
          'A document schema says what to read out of a kind of document: typed fields (text, identifier, number, money, percent, date, enum), tables of typed columns, and checks (sum, row_product, row_sum, date_order). Domain packs supply them. See docs/DOCUMENT_FIELDS.md.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ schemas }' } },
      },
      post: {
        summary: 'Add a document schema, or its next version (Phase 1.2; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ schema }`. The version must be the next one (1 for a new id): past versions never change (409 otherwise). 400 names the first problem in the schema. Audited with ids and counts.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ schema }' },
          '400': { description: 'the schema does not hold together' },
          '409': { description: 'not the next version' },
        },
      },
    },
    '/workspaces/{workspaceId}/document-schemas/{schemaId}': {
      get: {
        summary: 'Every version of one document schema (Phase 1.2; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'schemaId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ versions }' }, '404': { description: 'no such schema' } },
      },
    },
    '/workspaces/{workspaceId}/sources/{sourceId}/field-readings': {
      get: {
        summary: 'The field readings of a source, the latest per schema (Phase 1.2; read role)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ readings }' } },
      },
      post: {
        summary: 'Read a source against a document schema (Phase 1.2; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ schemaId, schemaVersion? }`. Tables and `Label: value` lines are read without a model; what is left goes to the workspace’s governed model only when model steps allow it (ADR 0055: off, local, or hosted with every recognised value tokenised). Every model value is kept only if its quote is in the document and says it. Answers `{ reading: { fields, tables, notRead, checks, status: read | needs_review, modelCalls, sourceDigestSha256, modelUnavailable? } }`; every value carries its quote and how it was read. 412 when the source cannot be opened or its bytes no longer match its digest. Audited with ids and counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ reading }' },
          '404': { description: 'no such source or schema' },
          '412': { description: 'the source cannot be read' },
        },
      },
    },
    '/workspaces/{workspaceId}/source-connections/mail-folders': {
      get: {
        summary: 'List the folders of an IMAP mailbox, to choose which XO reads (Phase 1.1; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Query `credentialId` (an IMAP password credential) and `port` (default 993). Answers `{ folders: [name] }`, selectable folders only. Signs in through the credential broker; reads nothing else. 412 when the credential cannot be used.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'credentialId', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'port', in: 'query', required: false, schema: { type: 'integer' } },
        ],
        responses: { '200': { description: '{ folders }' }, '412': { description: 'the credential cannot be used' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/mail-provider': {
      get: {
        summary: 'How to connect a mailbox, from its address (read role)',
        'x-xo-permission': 'read',
        description:
          'Query `address`. Answers `{ suggestion: { provider, protocol, signIn, host?, port?, notes, basis } }`: known services by their domain (Outlook.com and Hotmail through Microsoft Graph, free Rediffmail through POP3), and a company domain by where its mail is delivered (MX records; Google Workspace, Microsoft 365, Zoho, Rediffmail Pro). `XO_MAIL_MX_LOOKUP=off` skips the lookup.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'address', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ suggestion }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/probe': {
      post: {
        summary: 'Test a mailbox connection against its server (author role)',
        'x-xo-permission': 'author',
        description:
          'Signs in and lists the last seven days of mail, reading no message and changing nothing. Answers `{ probe: { ok: true, messages, more, newest?, elapsedMs } }` or `{ probe: { ok: false, kind: sign_in | not_reachable | timeout | refused | other, problem, elapsedMs } }`. Audited with counts only.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ probe }' }, '412': { description: 'not a mailbox connection' } },
      },
    },
    '/workspaces/{workspaceId}/connect/directory': {
      get: {
        summary: 'The XO Connect directory: every outside system XO talks to (Phase 1.1; read role)',
        'x-xo-permission': 'read',
        description:
          "Answers `{ entries: [{ id, name, category: documents | mail_in | mail_out | actions, direction: reads | acts, connectWith, does, never, capability?, provider?, setup, requires, examples?, available, missing?, missingText?, connected? }] }`. Every connector XO uses is listed (a test enforces it). `available` says whether this instance can use it; `connected` counts this workspace's active connections or sending accounts of that kind. Counts only: no address, folder or account is returned.",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ entries }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/agent/pair': {
      post: {
        summary: 'Make a new pairing code for an agent folder (UW-12a part 2; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'Revokes the agent currently paired (its token stops working at once) and answers `{ connection, pairing: { code, expiresAt, command } }`. The code is single-use and expires after 15 minutes. The agent itself talks to the public /agent/v1/* endpoints with its own token (protocol xo.agent/1, docs/SOURCE_CONNECTIONS.md).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection, pairing }' }, '400': { description: 'not an agent folder' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}': {
      get: {
        summary: 'A source connection: its files, freshness, last sync, retired versions and proposed roles (UW-12a; read role)',
        'x-xo-permission': 'read',
        description:
          'Proposals (contact_list, record_table, document_collection, per_person_documents) carry a label, what they rest on (basis), a strength, and their status: proposed until a person confirms or rejects it; `changedSinceDecision` when the files changed since. C14: `notifications: { state: live | off | failing, why?, until?, lastNotifiedAt? }` says whether the provider tells XO of changes as they happen (Google Drive, Microsoft Graph mail and OneDrive, with a public https address).',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/sync': {
      post: {
        summary: 'Sync a source connection now (UW-12a; author role)',
        'x-xo-permission': 'author',
        description:
          'New and changed files become new source versions; the version a changed file replaces, and the version of a file that left the folder, are retired (kept, with `retired`; knowledge citing them resolves as source_retired and no longer feeds execution). A listing stopped at a limit retires nothing. A file the door refuses is counted (refused_at_door) and the version already held stays current. 412 when paused or retired. For an agent folder this asks the agent to sync at its next check (about a minute) and answers 202.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/schedule': {
      put: {
        summary: 'Sync manually or every N minutes (UW-12a; manage role)',
        'x-xo-permission': 'manage',
        description:
          'Body `{ sync, expectedRevision? }`. The scheduler syncs interval connections when due; one is stale after two missed slots.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/pause': {
      post: {
        summary: 'Stop syncing a source connection (UW-12a; manage role)',
        'x-xo-permission': 'manage',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/resume': {
      post: {
        summary: 'Restart syncing a paused source connection (UW-12a; manage role)',
        'x-xo-permission': 'manage',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/retire': {
      post: {
        summary: 'Retire a source connection (UW-12a; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'No more syncs; every version it holds is retired (kept for evidence). Nothing in the folder is touched. The folder can be connected again.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' } },
      },
    },
    '/workspaces/{workspaceId}/source-connections/{id}/proposals/{proposalId}/decision': {
      post: {
        summary: 'Confirm or reject what XO thinks a file or folder is (UW-12a; author role)',
        'x-xo-permission': 'author',
        description:
          'Body `{ decision: "confirmed" | "rejected", expectedRevision? }`. A confirmed role is an operational binding (this table is the client list), not business knowledge. The decision records the file versions it was made on. Audited as source_connection.role_decided.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'proposalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ connection }' }, '404': { description: 'not a current proposal of this connection' } },
      },
    },
    '/workspaces/{workspaceId}/discovery': {
      get: {
        summary:
          'What the active source connections hold, as proposals, and the message XO would open a conversation with (UW-12a; read role)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ connections, proposals, message }' } },
      },
    },
    '/workspaces/{workspaceId}/discovery/conversation': {
      post: {
        summary: "Start a conversation with what XO found (UW-12a; read role; the conversation is the caller's own)",
        'x-xo-permission': 'read',
        description:
          'Body `{ connectionIds? }`. Creates an intelligence conversation whose first message (no model is asked) says what was found, what each thing looks like, and asks "What would you like to do?". The message carries `discovery` (the proposals as they stood); confirming one goes through the source-connection API, never through the conversation. 412 when there is no active connection.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'the conversation' } },
      },
    },
    '/workspaces/{workspaceId}/data-protection': {
      get: {
        summary: 'What this workspace protects from hosted models (UW-14c; manage role)',
        'x-xo-permission': 'manage',
        description:
          "The data-protection settings (values an administrator added, columns always protected, columns never protected) and the known-value dictionary built from the workspace's own spreadsheets: which columns feed it (source, record set, header, kind, how many values) — never the values themselves. Every model request made while serving a /workspaces/{id}/… request is checked against this dictionary and the locale pattern packs before it can leave for a hosted provider; any hit refuses it (403 XO_AI_INFERENCE_DENIED, reason leak_guard_blocked) and audits model.egress.blocked with hashes only. See docs/RESIDENCY.md.",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ settings, dictionary: { knownValues, truncated, columns, unreadableSources } }' } },
      },
      put: {
        summary: "Change this workspace's data-protection settings (UW-14c; manage role, recent sign-in)",
        'x-xo-permission': 'manage',
        description:
          'Body `{ values?: { value, kind }[], protectColumns?: string[], ignoreColumns?: string[], expectedRevision? }`; kind is name | organization | email | phone | identifier | address | other. At most 5000 values (200 characters each) and 200 columns per list; unknown fields are a 400. A stale expectedRevision is a 412 XO_PRECONDITION_FAILED. Audited as data-protection.updated with counts only.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ settings }' } },
      },
    },
    '/workspaces/{workspaceId}/data-protection/scan': {
      post: {
        summary: 'What the leak guard would find in a text (UW-14e; read role)',
        'x-xo-permission': 'read',
        description:
          'Body `{ text }` (at most 100,000 characters). Returns `{ blocked, hits: { entity, detector, start, end, hash, encoded? }[], masked }`: where in the given text each protected value is and of what kind, and the text with each one replaced by its kind ([PERSON], [PAN]). Never says which dictionary entry matched. Nothing is sent anywhere.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ blocked, hits, masked }' } },
      },
    },
    '/workspaces/{workspaceId}/credentials': {
      get: {
        summary: 'List the connection credentials of a workspace (UW-9; author role)',
        'x-xo-permission': 'author',
        description:
          'Never returns a secret. Each entry: credentialId, kind (oauth2 | basic), provider, capabilities, the scopes the provider granted, the account label, state (active | revoked | expired), dates and why it ended. Tokens and passwords are sealed per workspace (AES-256-GCM under a key derived for the workspace) and only ever released, per call, to a connector the workspace bound to the credential.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ credentials }' },
          '503': { description: 'XO_CREDENTIALS_NOT_CONFIGURED: the instance has no credentials key' },
        },
      },
    },
    '/workspaces/{workspaceId}/credentials/providers': {
      get: {
        summary: 'What can be connected here, and exactly which scopes each capability asks for (UW-9)',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              '{ redirectUri, oauth: { provider, configured, capabilities: { capability, scopes }[], providerRevocation }[], basic }',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/credentials/oauth': {
      post: {
        summary: 'Start connecting an account with OAuth (authorization code + PKCE S256) (UW-9; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'Body { provider: google | microsoft, capabilities: ["message.send"], loginHint? }. XO asks for capabilities, never scope names: each maps to the narrowest scope (gmail.send; Mail.Send; G2g: files.write is drive.file, or Files.ReadWrite on the person\'s own OneDrive) plus identity. Returns the provider URL to open; the consent expires in 10 minutes and is completed by the provider redirecting the browser to GET /oauth/callback. A grant that lacks a needed scope or exceeds what was asked is refused and nothing is stored. Audited as credential.oauth.started, then credential.created or credential.oauth.failed.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ authorizationUrl, provider, scopes, expiresAt }' },
          '400': { description: 'Unknown provider or capability' },
          '503': { description: 'No credentials key, or no OAuth client for that provider' },
        },
      },
    },
    '/workspaces/{workspaceId}/credentials/basic': {
      post: {
        summary: 'Add a user name and app password for a server without OAuth (SMTP/IMAP) (UW-9; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'Body { provider: smtp | imap, capabilities, username, host, password, label? }. The password is sealed and never returned. Audited as credential.created.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: '{ credential }' }, '400': { description: 'Invalid field' } },
      },
    },
    '/workspaces/{workspaceId}/credentials/{credentialId}/rotate': {
      post: {
        summary: 'Replace the password of a basic credential (UW-9; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description: 'Body { password }. The old password is deleted from disk once the new one is written. Audited as credential.rotated.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'credentialId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ credential }' },
          '404': { description: 'Not a credential of this workspace' },
          '409': { description: 'Not active, or an OAuth credential (reconnect it instead)' },
        },
      },
    },
    '/workspaces/{workspaceId}/credentials/{credentialId}/revoke': {
      post: {
        summary: 'Revoke a connection: at the provider when it can be, and always here (UW-9; manage role, recent sign-in)',
        'x-xo-permission': 'manage',
        description:
          'Google grants are revoked at Google; Microsoft has no revocation endpoint for an app, so providerRevocation is not_available and consent must also be withdrawn in the account. Every stored version that held a secret is deleted either way, and nothing can use the credential again. Audited as credential.revoked.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'credentialId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ credential, providerRevocation: performed | not_available | failed | not_applicable }' },
          '404': { description: 'Not a credential of this workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/states/{stateId}/executable': {
      get: {
        summary: 'Which records of a knowledge state may feed execution, and why the others may not (UW-4a, UAC-12)',
        description:
          'The executable-use gate. A record may feed execution only when it is approved (active) in the state, interpreted by an installed pack, has authority (claims), is in no unresolved conflict and lost no resolved one, and every evidence entry resolves against the stored source: the source version still exists, its bytes re-hash to the cited digest, the cited pages, sheet and row are inside it, and a cited quote is found on the cited pages.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'stateId', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'records',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'Comma-separated record ids; every record of the state when absent',
          },
        ],
        responses: {
          '200': {
            description:
              '{ stateId, verdicts: { recordId, executable, reasons, lifecycle?, resolution? }[], executable: string[], refused }',
          },
          '404': { description: 'Unknown state' },
        },
      },
    },
    '/workspaces/{workspaceId}/sources/{sourceId}/knowledge-derivations': {
      post: {
        summary: "A model reads a stored source's text and proposes claims as a knowledge change set (UW-4c, K4)",
        description:
          "Uses the workspace's selected model through the residency guard. The page text reaches the model only as JSON data under a fixed system message (trust rule T2). Each claim must quote, verbatim, the page it names, and the quote must contain the claim's value; anything else is refused and reported by position and reason, never echoed. The surviving claims are proposed as a change set (origin model-derivation) for a reviewer: nothing is applied (T1). Needs the author role; audited as knowledge.change-set.proposed.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ changeSet, proposed, refused: { index, reason }[], model }' },
          '200': { description: '{ changeSet: null, proposed: 0, refused, model }: no claim survived' },
          '412': { description: 'No model is usable, the source has no text, its bytes changed, or the answer was refused as a whole' },
        },
      },
    },
    '/workspaces/{workspaceId}/email/recipient-rules': {
      get: {
        summary: 'The explicit email recipient rules (UW-10c)',
        description:
          '`{ revision, addresses, domains }`: who XO may email besides the people in confirmed contact lists. Default deny: empty allows nothing by itself.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'RecipientRules' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace' },
        },
      },
      put: {
        summary: 'Replace the explicit email recipient rules (UW-10c)',
        description:
          'Body `{ addresses?, domains?, expectedRevision? }`. Manage role, recent sign-in, revision-guarded; audited as email.recipient-rules.updated with counts only.',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'RecipientRules' },
          '400': { description: 'Invalid rules' },
          '401': { description: 'Not signed in or needs a recent sign-in' },
          '403': { description: 'Needs the manage role' },
          '412': { description: 'The rules changed; reload' },
        },
      },
    },
    '/workspaces/{workspaceId}/email/provider-guess': {
      get: {
        summary: 'Which email tier an address would get, in plain words (UW-10c)',
        description:
          'Query `address`. Known-provider table, then MX lookup, else manual. `{ provider, tier: native_api|smtp_imap|send_only, how, explanation }`.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'address', in: 'query', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'ProviderGuess' },
          '400': { description: 'Not an email address' },
          '401': { description: 'Not signed in' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/intent-proposals': {
      post: {
        summary: 'Propose a workflow from free text, through a model when the instance has one (UW-6)',
        description:
          "Body `{ text }`. Refused (501) unless the instance configures a proposer; the default `strict_local` has none: give a structured goal to the generated-workflows route instead. The proposer returns the text of a structured proposal; it is untrusted, parsed strictly and composed like a person's goal (a need the catalogue does not have is a gap). The definition records the proposal-to-validation trace. Needs the author role; audited as intent.proposed with counts only.",
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'A gap or a clarification: no definition' },
          '201': { description: 'The generated definition, proposal and findings' },
          '422': { description: 'The model did not return a usable proposal' },
          '501': { description: 'No model is configured' },
        },
      },
    },
    '/workspaces/{workspaceId}/rule-readings': {
      get: {
        summary: 'The rule readings kept for this workspace, newest first (G-3b)',
        description:
          'Optional `sourceId` keeps the readings of one source. Each carries how many decision sentences are still open (`null` when its source can no longer be read); one with none open is the reading compiling and the business map use. At most 50.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description: '{ readings: [{ readingId, sourceId, title, createdAt, updatedAt, mode, acceptedFromModel, open, ledger }] }',
          },
        },
      },
      post: {
        summary: "Read a manual's rules with the workspace's governed model, as proposals for a person (G-3b)",
        description:
          'Body `{ sourceId }` (a Markdown, text or Word source). The pattern extractor reads what it can; the workspace model proposes rules for the other decision sentences, only under the `modelSteps` setting (412 while it is off), through residency, and for a hosted model as tokenised text. Every proposal passes the compiler checks (verbatim quote, numbers in the quote, declared names, escalation target in the quote) or is listed with its reasons. Nothing is applied by the model: approvals stay held while a decision sentence is open. Needs the author role; audited as rule-reading.completed with counts only.',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': {
            description:
              'The reading: rules with their origin, open sentences with reasons, whether a tree was built and approvals are held',
          },
          '400': { description: 'No source, or a format rule reading does not take' },
          '412': { description: 'Model steps are off, no model is allowed, or a hosted reading has no vault key' },
        },
      },
    },
    '/workspaces/{workspaceId}/matching-runs': {
      get: {
        summary: "The workspace's shadow matching runs, newest first (G-8b)",
        description: 'Each with its summary, its score when labels were given, and how many exceptions are still open. At most 100.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ runs: [{ runId, mode, readingId, createdAt, createdBy, summary, score?, openExceptions }] }' },
        },
      },
      post: {
        summary: "A shadow matching run decided by a reviewed rule reading's tree (G-8)",
        description:
          'Body `{ readingId, expected: { sourceId, columns: { id, reference, party, amount, dueDate } }, received: { sourceId, columns: { id, date, amount, text } }, inputs, labels?, aliases? }` (CSV sources). Each received row is matched by the reference it quotes (never guessed; none or several is reported), the matcher computes facts with their evidence, and the tree decides; `inputs` maps every tree input to a matcher fact (`reference_found`, `counterpart_named`, `repeats_settled`, `days_after_due`, `amount_difference_pct`), or the run is refused. Refused (412) while the reading has an open sentence. Shadow only: nothing is settled or sent. With labels, false matches and missed matches are reported. Needs the author role; audited as matching-run.completed with counts only.',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: 'The run: each decision with its evidence, a summary, and the score when labels were given' },
          '400': { description: 'A table, column or input mapping is missing or unreadable' },
          '412': { description: 'The reading has no tree, or still has open sentences' },
        },
      },
    },
    '/workspaces/{workspaceId}/matching-runs/{runId}': {
      get: {
        summary: 'A stored shadow matching run, with the resolutions a person has made (G-8b)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'The run, its resolutions and the number of open exceptions' },
          '404': { description: 'No such run' },
        },
      },
    },
    '/workspaces/{workspaceId}/matching-runs/{runId}/exceptions/{receivedId}/resolution': {
      post: {
        summary: 'A person resolves one exception: settle it, return it, or leave it open (G-8b)',
        description:
          'Body `{ action: settle|return|leave, expectedId?, note? }`. `settle` needs one of the run’s expected rows (the candidate by default). Recorded with who decided; shadow mode settles and sends nothing elsewhere. A row the tree settled is not an exception (412). Audited as matching-run.resolved with counts only.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'receivedId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'The resolution and the open exceptions left' },
          '400': { description: 'Unknown action or expected row' },
          '404': { description: 'No such run or row' },
          '412': { description: 'The tree settled this row' },
        },
      },
    },
    '/workspaces/{workspaceId}/matching-runs/{runId}/exceptions/{receivedId}/return-draft': {
      post: {
        summary: 'A draft of the message returning an exception to its sender, for a person to send themselves (G-8b)',
        description:
          'Built from the run’s own record by a fixed template; no model, nothing sent. Sending through XO with payload approval is not built.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'receivedId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'The draft (to, subject, body, sent: false)' },
          '404': { description: 'No such run or row' },
          '412': { description: 'The tree settled this row' },
        },
      },
    },
    '/workspaces/{workspaceId}/rule-readings/{readingId}': {
      get: {
        summary: 'A stored rule reading, with the decisions made on it replayed (G-3b)',
        description: 'Recomputed from the source, the accepted model proposals and the decisions, without asking the model again.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'readingId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'The reading' }, '404': { description: 'No such reading' } },
      },
    },
    '/workspaces/{workspaceId}/rule-readings/{readingId}/decisions': {
      post: {
        summary: "Accept, edit or reject a reading's open sentences (G-3b)",
        description:
          'Body `{ decisions: [{ sentence, action: accept|edit|reject, proposal?, note? }] }`. An edit passes the same checks as a model proposal; a refused one is returned with its reasons. Audited as rule-reading.decided with counts only.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'readingId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'The reading after the decisions, and any refused decisions' },
          '404': { description: 'No such reading' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/data-drift': {
      get: {
        summary: 'Has the data this compilation read changed shape? (UW-15, UAC-34)',
        description:
          'Compares each table (.csv, .xlsx) the compilation was built from, as compiled, with the newest source of the same name: header names (trimmed, case-folded), the type of each column and the shape of its values. A renamed, removed or retyped column, or a changed format pattern, is blocking (a run start is refused 409 XO_DATA_SCHEMA_DRIFT before any effect, with this report in the error context); a new unused column is a warning. Reports headers and shapes, never cell values.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ drift: { status: none|warning|blocking, sources, checkedSources } }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or compilation' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/exceptions': {
      get: {
        summary: 'How often a workflow needed a person, and what is still waiting (UW-15, UAC-36)',
        description:
          'Over the last 30 days: runs, runs that asked for an approval or escalated, the share, and (for fan-out runs) items and the share that needed a person. `queue` lists only open items: approvals not yet decided and escalations, oldest first. Counts, ids and step names only.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ stats, queue }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow' },
        },
      },
    },
    '/workspaces/{workspaceId}/entity-resolutions': {
      post: {
        summary: 'Resolve entities across two sources: resolved, ambiguous or unmatched, with evidence (UW-5)',
        description:
          'Body { schema: { relationship, cardinality: one_to_one|one_to_many|many_to_one, strongSchemes: { scheme: email|alnum|exact }, minNameWords? }, subjects: [{ ref, name?, identifiers? }], candidates: [...] }. Deterministic, no model. Resolved needs a strong identifier match or a unique full-name match of at least two words; similarity (initials, nicknames, spelling variants) is at most ambiguous; conflicting identifiers exclude a match. The report lists unmatched subjects and candidates and cardinality violations. Needs the author role; audited as resolution.computed with counts and hashes only.',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ report }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Unauthenticated' },
          '403': { description: 'Needs the author role' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/entity-resolutions/proposals': {
      post: {
        summary: 'Propose RESOLVED matches as claims in a knowledge change set (UW-5)',
        description:
          'Same body as entity-resolutions plus evidence: { <ref>: { sourceDigestSha256, sourceName, locator } }. Only resolved results with evidence on both sides become claims (status proposed); nothing is applied. G-4b: optional confirmations [{ subject, candidate }] record a pick by a person for a subject left ambiguous, between the candidates offered (else 400 confirmation_not_offered). Once approved and with the xo.entity-resolution pack installed, reviewed identities settle later resolutions of the relationship (basis reviewed, reviewedBy), and a subject the evidence resolves elsewhere becomes ambiguous (review_disagrees). A reviewer with a recent sign-in approves or rejects through the knowledge change-set routes. Needs the author role; audited as knowledge.change-set.proposed.',
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ changeSet, report, proposed }' },
          '200': { description: '{ changeSet: null }: nothing resolved' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Unauthenticated' },
          '403': { description: 'Needs the author role' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/records': {
      get: {
        summary: 'Records of a knowledge state with their entries (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'state', in: 'query', required: false, schema: { type: 'string' }, description: 'Pinned state id; the head when absent' },
          { name: 'kind', in: 'query', required: false, schema: { type: 'string' }, description: 'entity | claim | relationship' },
          { name: 'type', in: 'query', required: false, schema: { type: 'string' }, description: 'Namespaced type or predicate' },
          {
            name: 'lifecycle',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'active (default) | superseded | retired | needs_review | any',
          },
        ],
        responses: { '200': { description: '{ stateId, records: { entry, record }[] }' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/search': {
      get: {
        summary: 'BM25 search over a pinned knowledge state, returning evidence and authority (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'q', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'state', in: 'query', required: false, schema: { type: 'string' }, description: 'Pinned state id; the head when absent' },
          { name: 'limit', in: 'query', required: false, schema: { type: 'string' }, description: '1-100, default 10' },
          {
            name: 'lifecycle',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description:
              'Comma-separated lifecycles to search, or any. Default: approved (active) records only (UW-4c). Statistics are computed over the filtered records.',
          },
        ],
        responses: {
          '200': { description: '{ stateId, hits: SearchHit[] }, through the state-keyed persisted index (UW-4c)' },
          '400': { description: 'q missing or an unknown lifecycle' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/resolve-entity': {
      get: {
        summary: 'Resolve a name to an entity: linked on a strong identifier or one exact name; otherwise candidates for review (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'query', required: true, schema: { type: 'string' } },
          { name: 'type', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'state', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ stateId, status: linked | unresolved, entityId?, method?, candidates }' } },
      },
    },
    '/workspaces/{workspaceId}/knowledge/conflicts': {
      get: {
        summary: 'Conflicts recorded in a knowledge state (PX-4)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'state', in: 'query', required: false, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ stateId, conflicts: Conflict[] }' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/insights': {
      get: {
        summary: "What corrections across this workflow's runs suggest (G-7)",
        description:
          'Each insight: "when field reads from, it should read to", with counts of corrections, runs, records and people, whether it is independent (at least 2 records in at least 2 runs, no disagreeing correction), and why not. A correction of a value an insight rewrote counts against it (`contradicted`): it then no longer applies. Read role.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ definitionId, minimum: { runs, records }, insights }' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/insights/{insightId}/propose': {
      post: {
        summary: 'Propose an independent insight for review (G-7)',
        description:
          "Proposes one claim (xo-run:rewrites-field) with each run it came from as evidence. It applies only after a reviewer other than the proposer approves it and XO's xo-run pack is installed. Author role.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'insightId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ changeSet, insight }' },
          '404': { description: 'No such insight' },
          '412': { description: 'not_independent (with why), or already_proposed' },
        },
      },
    },
    '/workspaces/{workspaceId}/business-map': {
      get: {
        summary: 'The process map of the workspace, with ranked automation candidates (G-5)',
        description:
          'Built on each read from compiled procedures and manuals and the active source connections. Each process lists its steps (understood or not, effect class, evidence), the roles its document states, the data sources that share its words (the shared words listed), how often it happens (rows per day from an ISO-dated column, else one batch, else not stated). K16: each process also has `lists` and `documentKinds`, the organisation model’s lists and kinds of documents its own words name (a word two of them share names neither; a table in the procedure itself is not one), with the words, how strongly each is known and the columns XO reads by role; a step’s `who.inOrganisation` says where the role it states is among the organisation’s own people (a team or title column’s value, or a list of them), never guessed; a touch’s `thing` is what the organisation calls its table’s records. Candidates are ranked composable first, then person actions, then risk, each with reasons. `unplaced` lists data no process uses; `notScanned` what was not looked at. Read role.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'BusinessMap (schema xo.business-map.v1)' } },
      },
    },
    '/workspaces/{workspaceId}/decision-runs/{decisionRunId}': {
      get: {
        summary: 'A decision run: each record of a table decided by reviewed rules, in shadow (G-5b)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'decisionRunId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'DecisionRun' }, '404': { description: 'No such run' } },
      },
    },
    '/workspaces/{workspaceId}/business-map/candidates/{candidateId}/compose': {
      post: {
        summary: 'Compose a business-map candidate into a workflow definition (G-5)',
        description:
          "Through the one compose path, with the candidate's goal (its understood steps, and the item noun of the source it touches). Readiness and a preview a person approves still come before any effect. Author role. Audited as business-map.composed with ids and counts.",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'candidateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': {
            description:
              'kind workflow: { candidate, definition, selection }. kind decisions (G-5b): { candidate, decisionRun }, a shadow decision run; optional body { columns: { <fact>: <header> | null } } overrides the suggested columns.',
          },
          '200': { description: '{ candidate, definition: null, selection }: the goal selected no workflow' },
          '404': { description: 'No such candidate' },
          '412': { description: 'Not composable yet; the blockers are named' },
        },
      },
    },
    '/workspaces/{workspaceId}/knowledge/packs': {
      get: {
        summary: "The workspace's installed Domain Knowledge Packs (PX-4)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ packs: PackBinding[] }' } },
      },
      post: {
        summary: 'Install a Domain Knowledge Pack (PX-4)',
        description:
          'Body: a pack artifact `{ manifest, digest }` (schema xo.domain-pack.v1), or `{ builtin: "xo.run-learning" | "xo.entity-resolution" }` for one of XO\'s own packs (G-4: the xo-run pack, which lets a reviewed correction from a run change the next run). The digest must match the manifest; one pack per namespace (a second is refused, never settled by install order). Needs the manage role and a recent sign-in. A pack adds semantics (types and their schemas), never authority.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ packs }' },
          '400': { description: 'Invalid or tampered pack' },
          '409': { description: 'Namespace already defined by another pack' },
        },
      },
    },
    '/workspaces/{workspaceId}/waivers': {
      get: {
        summary: "List the workspace's source-quality waivers (PX-2)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ waivers: SourceWaiver[] }' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/capability-inventory': {
      get: {
        summary: 'Capability inventory of a compilation (PX-5)',
        description:
          'One report per discovered capability: status (explicit | inferred | accepted | rejected | duplicate | unresolved | unsupported), four independent readiness answers (eligible, bound, runtimeSupported, authorized — runnable only when all four are yes), the human task contract (one rule for procedure steps and prose actions), parameter derivation (structured | declared | inferred; inferred required inputs need review), duplicate groups (fully equivalent only) and gaps for each `need` query parameter. UW-7 (ADR 0033): each report also has `effect` ({ class: none | human | read | write | irreversible | unknown, derivation, reason }; from the workspace binding for an external capability, and `unknown` is treated as a write) and `outputSchema` (the typed outputs; `typed: false` names the untyped ones). Authorized is the approval verdict the execution boundary reaches; permission is rechecked at start.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
          {
            name: 'need',
            in: 'query',
            required: false,
            schema: { type: 'string' },
            description: 'A capability a goal needs (repeatable); unmet needs are reported as gaps',
          },
        ],
        responses: {
          '200': { description: '{ compilationId, inventory: CapabilityInventory }' },
          '404': { description: 'Unknown compilation or no compiled graph' },
        },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/generated-workflows': {
      post: {
        summary: 'Generate Workflow IR from a goal (PX-6)',
        description:
          'Body `{ goal: { text, needs?, needChoices?, section?, intake?: "structured"|"text", forEach? }, workflowId?, reads? }`. G-2b: when a need is still a gap and the workspace has model steps on, the response also carries `needProposals` (a catalogue capability a governed model proposed, checked: membership, usable, a grounded why, sureness) and `needRefusals` (counts by reason); nothing is composed until a person chooses with `needChoices: { <need>: <capabilityId> }` (any other goal field is a 400). `reads` (UW-15, at most 20 `{ sourceId, recordSetId }`) names the tables the workflow reads besides its compilation\'s own sources; their schema is recorded on the definition and a renamed, removed, retyped or reformatted column there stops a start with 409 XO_DATA_SCHEMA_DRIFT. The goal selects the candidate workflow (scored on needed steps, section and words, with the reasons) unless `workflowId` names one; when two fit equally the response is `{ definition: null, selection: { status: "needs_clarification", question, options } }` and nothing is generated, and `no_match` likewise. The candidate is lowered by the one lowering function (ADR 0030: human-task steps → approve, with a timeout when the source states a deadline; rule-bound steps → decide with rules rendered from the stated conditions, plus a branch on its outcome when a later step names one; a stated delay → wait; a declared operation with a workspace connector binding → act with a server-derived idempotency key, and compensate when the binding names an undo; `intake: "text"` → a leading extract step; `forEach` → for_each over a bounded list input; anything without its evidence reported, never invented), validated with the package validator, and persisted with its digest. Distinct from the Studio\'s authored `workflow-definitions`.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ definition: GeneratedWorkflow, selection }' },
          '200': { description: '{ definition: null, selection }: the goal did not select one workflow' },
          '400': { description: 'Invalid goal' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows': {
      get: {
        summary: 'List generated workflows (PX-6)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ definitions: GeneratedWorkflow[] }' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}': {
      get: {
        summary: 'One generated workflow: goal, selection, Workflow IR, rationale, issues, digest (PX-6)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'GeneratedWorkflow' }, '404': { description: 'Unknown id' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/readiness': {
      post: {
        summary: 'Issue a Workflow Readiness Certificate for a generated workflow (PX-7)',
        description:
          'Body `{ acceptUnstatedStepOrder? }`. The server recomputes source quality, completeness, the knowledge state, the capability inventory, the goal scope and the lowering, and issues READY | READY_WITH_CONDITIONS | NEEDS_REVIEW | BLOCKED with one gate per concern and the digest of every input it depends on. Mandatory gates never degrade to conditions; the declared conditions are exactly two (ADR 0030): an unstated step order the owner accepts (`acceptUnstatedStepOrder: true` needs the review role and a recent sign-in), and a source-quality finding a reviewer waived. The connector bindings the steps use are bound by digest. Audited as readiness.certificate.issued. 409 XO_READINESS_CERTIFICATE_REFUSED when the generated workflow no longer matches what its compilation lowers to.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '201': { description: 'WorkflowReadinessCertificate' }, '404': { description: 'Unknown generated workflow' } },
      },
    },
    '/workspaces/{workspaceId}/emergency-stops': {
      get: {
        summary: 'The emergency stops that apply to this workspace (RX-1a)',
        description:
          'Read role. `{ instance, workspacePaused, stops }`: the instance-wide stop (set by an operator with `xo instance emergency-stop`; `null` when not engaged), the workspace pause, and the scoped stops `{ scope, target, by, at, reason?, definitionIds? }`.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'EmergencyStops' }, '403': { description: 'Not a member' } },
      },
      post: {
        summary: 'Engage a scoped emergency stop (RX-1a, ADR 0048)',
        description:
          'Manage role and a recent sign-in. Body `{ scope, target, reason? }` with scope `workflow` (a `wfl_` workflow, every version, or a `gwf_` generated workflow), `connector` (a connector bound in the workspace) `capability` (`<connector>.<operation>`, bound) or `pack` (RT9: an installed Domain Knowledge Pack revoked without uninstalling it, by namespace, `namespace@version` or its `sha256:` digest; it covers every run whose certificate pins it, and the pack list shows it as `revoked`). While engaged: a start or preview it covers is refused (412, reason `emergency_stop`, audited as emergency-stop.refused); a run in progress is held before its next step, a batch before its next item, and a covered call is not started (the effect gate refuses any that race it); a call already in flight finishes. The run view shows `held`. Released, held runs carry on at the next tick or read. An unknown target is 404. Audited as emergency-stop.engaged.',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: '{ stop, stops }' },
          '400': { description: 'Invalid scope or target' },
          '403': { description: 'Not a manager, or no recent sign-in' },
          '404': { description: 'The target does not exist in this workspace' },
          '412': { description: 'The stop record cannot be read; everything stays stopped until it is repaired' },
        },
      },
    },
    '/workspaces/{workspaceId}/emergency-stops/release': {
      post: {
        summary: 'Release a scoped emergency stop (RX-1a)',
        description:
          'Manage role and a recent sign-in. Body `{ scope, target }`. `{ released, stops }`; releasing restarts nothing by itself. Audited as emergency-stop.released.',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ released, stops }' }, '403': { description: 'Not a manager, or no recent sign-in' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/manifest': {
      get: {
        summary: 'What a run was bound to at admission (RX-1b)',
        description:
          'Read role. `{ manifest, digest, digestOk }`: definition and component digest, workflow and version, certificate and its digest, binding and sending-account digests per connector, input digest, batch approval, pinned packs, initiator and admission time. Digests and ids only, never the input. 404 for a run admitted before manifests existed, or an item of a batch (see its batch).',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'StoredManifest' }, '404': { description: 'No manifest' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/audit-bundle': {
      get: {
        summary: 'The signed audit bundle of a run (RX-1b)',
        description:
          "Audit role. The engine's AuditBundle (format 1) of the run and, for a batch, every item: each journal with its hash chain, a Merkle root over the heads, the component digest, the connector grants and the run manifest, signed (Ed25519) with the instance's approval key (`signer` is its key id). It holds the journals in full, arguments included. Audited as generated-workflow.audit-bundle.exported.",
        'x-xo-permission': 'audit',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'AuditBundle' },
          '403': { description: 'No audit role' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/replay': {
      get: {
        summary: 'Replay a run from its journal under what it was pinned to (RX-1e)',
        description:
          'Read role. Rebuilds the run (or an item of a batch) from its verified journal under the stored definition; nothing is executed or sent. `{ runId, reproducible, reasons, journalEntries, manifestDigest?, replayed: { state, steps, escalation? } }`. Not reproducible, with the reasons, when: the run has no manifest; the manifest does not match its digest; the stored definition is not the one admitted; the journal names another workflow version; or a Domain Knowledge Pack the run pinned was removed or changed.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'RunReplay' }, '404': { description: 'Unknown run' } },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/explain': {
      get: {
        summary: 'Why a run did what it did (RX-1e)',
        description:
          "Read role. The engine's explanation, from the verified journal and the definition: each step in the order it started with its state, attempts, outputs, rules fired, how a decision decided, the model that answered a model step, why a step stopped, provenance and call digests; approvals; model calls; escalation and result; plus `text`, the same in plain lines.",
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'RunExplanation' }, '404': { description: 'Unknown run' } },
      },
    },
    '/workspaces/{workspaceId}/audit-bundles/verify': {
      post: {
        summary: 'Verify an audit bundle against this instance (RX-1b)',
        description:
          "Read role. Body: the bundle. `{ ok, problems, signer, signerKnown, runs, manifest? }`: the signature under the instance's keyring (every key ever active here), the Merkle root, every run's hash chain, and the manifest's digest.",
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: 'Verification' } },
      },
    },
    '/workspaces/{workspaceId}/control/inbox': {
      get: {
        summary: 'Everything on the workflow runtime that waits for a person (UW-12b)',
        description:
          'Read role. `{ batches, steps, attention, truncated }`: `batches` are batch previews waiting for an approval (unexpired, every item shown exactly, not yet approved; `state` `awaiting_approval`) and approved batches not yet used (`ready_to_start`, with `approval`); `steps` are approval steps of runs waiting for a reviewer (an item of a batch carries `parentRunId` and `item`); `attention` lists external calls whose outcome is unknown, for a person to reconcile. Each list is newest first and holds at most 200 entries (`truncated` when there were more). `preparedByYou` marks a preview the caller prepared. Nothing here decides: the routes that act check role, recent sign-in and separation again.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'ControlInbox { batches, steps, attention, truncated }' },
          '403': { description: 'Not a member' },
          '404': { description: 'Unknown workspace' },
        },
      },
    },
    '/workspaces/{workspaceId}/connector-bindings': {
      get: {
        summary: 'The workspace connector bindings (ADR 0030)',
        description:
          'How each declared operation is carried out: `{ revision, bindings: [{ capability, connector, kind, operation, sideEffect, compensation?, adapter, adapterInstalled }] }`, where `adapterInstalled` says whether this server has the host adapter the binding names. An `email` binding with a connection also has `emailTier: { tier: native_api|smtp_imap|send_only, lookup, explanation }` (UW-10): the tier it sends in, whether it can look up a sent message, and what that means in plain words. Act and compensate steps are generated only from these.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'ConnectorBindings' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace' },
        },
      },
      put: {
        summary: 'Replace the workspace connector bindings (ADR 0030)',
        description:
          'Body `{ bindings, expectedRevision? }`. Needs the manage role and a recent sign-in. V1-1 (ADR 0049): a binding may carry `arguments` (`{ <name>: { field: <lower_snake_case> } | { const: <text, number or boolean> } }`, at most 32): the call’s arguments, each from a field of the item (or input) or a constant. A binding with arguments makes the step it names an act step whatever the source says, a person’s task included; which steps XO carries out is the operator’s decision. UW-9: a binding may name `credentialId`, an active connection credential of this workspace; the adapter is lent it per call through the credential broker (never the secret itself). Every entry is validated field by field (at most 500; connector id `^[a-z][a-z0-9_]{0,63}$`; kind http | webhook_out | file | smtp | slack_webhook | database | mcp; sideEffect read | write | irreversible; database connectors read-only; a read has no compensation); unknown fields are a 400. A stale `expectedRevision` is a 412 XO_PRECONDITION_FAILED. Audited as connector-bindings.updated. Changing a binding makes every certificate that bound it stale.',
        'x-xo-permission': 'manage',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'ConnectorBindings' },
          '400': { description: 'Invalid binding' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not a manager, or no recent sign-in' },
          '404': { description: 'Unknown workspace' },
          '412': { description: 'Stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews': {
      post: {
        summary: 'Prepare a batch preview: exactly what a run over this input would do, sending nothing (UW-8, ADR 0046)',
        description:
          'Body `{ input?, items?, certificateId }`. `items` `{ connectionId, proposalId }` (V1-1, ADR 0049) builds the items of a once-per-item workflow from a confirmed list or "each person’s document" pairing of a source connection: one item per row, its columns as fields (lower snake case), and for a pairing the row’s one document (`document_sha256`, `document_name`, `document_type`); rows without exactly one document are left out and listed in `itemsSource` with why (412 when the source is not confirmed or lacks a field the workflow reads; 400 with both `items` and that input). A start with the approval builds them again from the files and is refused (`source_changed`) if they differ. The same gates as a start (certificate, pause, drift). The definition runs in the engine\'s preview mode over the exact input: approval steps count as approved, timers as elapsed, and every would-be call is recorded with its exact arguments; nothing is sent. `senders` names who would send (connector, provider, the account its owner recognises) and, for email, the tier it sends in with its plain-words explanation (UAC-32). Each item (or the run, as a batch of one) gets a state (`sends`, `no_effect`, `stops` for a person, `not_exact` when what it sends depends on a model, an outside event or another call\'s result) and a leaf digest; one `root` covers them with the definition, certificate and input. Returns the first page, exceptions first. Kept 24 hours. Audited with ids and counts only.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': {
            description: 'BatchPreview { previewId, root, counts, senders, itemsSource?, approvable, items[page], page, pages, total }',
          },
          '400': { description: 'Invalid input' },
          '403': { description: 'Not an author' },
          '404': { description: 'Unknown generated workflow' },
          '409': { description: 'No certificate, the certificate does not allow it, or the data changed shape' },
          '412': { description: 'The workspace is paused' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/item-sources': {
      get: {
        summary: 'Where the items of a once-per-item workflow can come from (V1-1, ADR 0049)',
        description:
          'The confirmed lists and pairings of the workspace’s active source connections, each with the fields its items would have, how many items it gives now and how many rows it leaves out, the fields this workflow reads for an item that it lacks (`missingFields`), and whether it can be used (`usable`). `{ forEach: false }` for a workflow that does not run once per item.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ forEach, over?, fieldsUsed?, sources[] }' },
          '404': { description: 'Unknown generated workflow' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews/{previewId}': {
      get: {
        summary: 'Read a batch preview page by page, exceptions first (UW-8)',
        description:
          'Query `page`, `size` (1–200, default 50), `show=exceptions` (only items that stop or cannot be shown exactly). Includes the approval and the run that used it, if any.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'previewId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'BatchPreview' }, '404': { description: 'Unknown preview' } },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals': {
      post: {
        summary: 'Propose a standing approval (UW-16)',
        description:
          "Body `{ definitionId, certificateId, items? | input?, limits: { maxItemsPerRun, maxItemsPerPeriod, maxRunsPerPeriod, period: day|week|month, maxExcludedRows? }, mayVary?: [{ step, argument }], presignSteps?, triggers: [manual|schedule], expiresInDays? (1 to 90, default 30), startsAs?, note? }`. A person (not a key or a service) with the author role. Prepares a sample preview of today's items; every argument a write or irreversible step takes from an item is pinned to the values in it unless named in `mayVary` (an irreversible step keeps at least one pinned). Answers the policy with counts of pinned values, never the values, and its `policyDigest`. Someone else approves it.",
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '201': { description: 'StandingView' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
      get: {
        summary: 'List standing approvals (UW-16)',
        description: 'Each with its status, bounds, expiry, who approved it (and `selfApproved`) and use in the current period.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: '{ standingApprovals }' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}': {
      get: {
        summary: 'A standing approval, its uses and fall-backs (UW-16)',
        description: 'Never carries pinned values or argument values. Up to 50 uses and 50 fall-backs.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'StandingView with uses and fallbacks' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}/approve': {
      post: {
        summary: 'Approve a standing approval by the policy digest you were shown (UW-16)',
        description:
          'Body `{ policyDigest }`. Review role, a recent interactive sign-in, and a person: an API key or service principal is refused (`standing_requires_person`). Not the proposer and not the person runs start as (`separation_of_duties`), unless separation is off and nobody else may review; then `selfApproved` is true everywhere it is shown. Refused when the digest differs (`policy_mismatch`) or the sample expired (`sample_expired`). Signed with the platform approval key.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'StandingView' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}/request-changes': {
      post: {
        summary: 'Return a standing approval for changes (UW-16)',
        description:
          'Body `{ comment }` (1 to 1000 characters). Review role. The proposal can no longer be approved; the proposer proposes again.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'StandingView' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}/withdraw-changes': {
      post: {
        summary: 'Withdraw a request for changes to a standing approval (V12)',
        description:
          'By the person who asked, or an admin. The proposal waits for a decision again; the withdrawn request is kept with who withdrew it and when. 409 `no_changes_requested` when none is open, `not_requester` for anyone else.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ standingApprovalId, withdrawn: { by, at }, status }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}/revoke': {
      post: {
        summary: 'Revoke a standing approval (UW-16)',
        description:
          'Body `{ reason }` (1 to 500 characters). A reviewer, the proposer or the approver; no recent sign-in is needed, because revoking only removes authority. From then no run starts under it and every further call of a run started under it is refused before it is sent. A second revoke returns the first.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'StandingView' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/standing-approvals/{id}/runs': {
      post: {
        summary: 'Start a run under a standing approval (UW-16)',
        description:
          'Body `{ input? }`; an `Idempotency-Key` header makes a retry the same run. Author role, and the caller must be the person it names to start. Inside the bounds: 201/200 with the run (a batch approval is minted for its own preview and every UW-8 check applies). Outside them: 202 `{ fallback: true, reasons, previewId? }` and an ordinary batch preview waits in the Inbox; nothing is sent. Refusals that prepare nothing: `signature`, `starter_mismatch`, `trigger_not_allowed`, `starter_not_author`, `definition_changed`, `certificate_changed`, `source_unavailable`.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'The run (200 for a repeat), or 202 for a fall-back' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews/{previewId}/approval/revoke': {
      post: {
        summary: 'Revoke a batch approval that has not been used (UW-16)',
        description:
          'Body `{ reason }`. Review role. A used approval cannot be revoked (cancel its run instead). The start with it is then refused (`revoked`).',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'previewId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ previewId, approvalId, revokedAt }' },
          '401': { description: 'Not signed in, or a recent sign-in is needed' },
          '403': { description: 'Your role does not allow this' },
          '404': { description: 'Unknown workspace or standing approval' },
          '409': { description: 'XO_STANDING_APPROVAL_REFUSED (context.reason says why)' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews/{previewId}/approve': {
      post: {
        summary: 'Approve a batch preview by the root you were shown (UW-8)',
        description:
          "Body `{ root, presignSteps? }`. `presignSteps` (UW-16a, ADR 0051; default none) names the approval steps a person does that this approval also decides for every item; each must be a step some item reaches (listed as `stepsToApprove` on the preview), else 409 XO_BATCH_APPROVAL_REFUSED `presign_unknown_step`. Every other such step waits for a person in each item. Review role and a recent sign-in. Signed with the platform approval key as the reviewer's decision (the named steps are inside the signature); one approval per preview, used once. Refused (409 XO_BATCH_APPROVAL_REFUSED) when the root differs, the preview expired, any item cannot be shown exactly, or, with `XO_APPROVAL_SEPARATION` `required` (production default), the approver prepared the preview.",
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'previewId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'BatchPreview with its approval { approvalId, reviewerId, approvedAt, expiresAt }' },
          '403': { description: 'Not a reviewer, or no recent sign-in' },
          '404': { description: 'Unknown preview' },
          '409': { description: 'Refused (see description)' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs': {
      post: {
        summary: 'Run a generated workflow through the Workflow IR runtime (ADR 0030)',
        description:
          "Body `{ input?, certificateId, batchApprovalId? }`. UW-8 (ADR 0046): with `batchApprovalId` the run starts from a person's batch approval: it must verify under the approval keyring, be for this definition and certificate, be unexpired and unused, the input must be the approved one (omit it to use it), and the preview computed now must give the approved root (409 XO_BATCH_APPROVAL_REFUSED otherwise, with the changed items). The run id follows from the approval, so a repeat is the same run; each approval step the approver named (`presignSteps`; every step the preview showed for an approval signed before UW-16a) is decided by it as the approver, and each call must equal what was approved. When `XO_RUN_APPROVAL` is `required` (production default), a run that can write or do something irreversible without one is refused 409 XO_BATCH_APPROVAL_REQUIRED. The certificate is always required on this path and verified against the current state (409 XO_READINESS_CERTIFICATE_REQUIRED / XO_READINESS_CERTIFICATE_REFUSED otherwise). The stored Workflow IR runs in @xo/workflow-runtime: act and compensate steps go through the host adapter the binding names, approvals wait for a reviewer, waits and timeouts are advanced by the server. An `Idempotency-Key` header returns the original run for a retry. ADR 0031: a paused workspace refuses the start (412); every connector call is authorized again immediately before it is made (the person who started the run still holds `author`, the workspace is not paused, the binding is unchanged, the capability is still approved; an undo is checked for the binding only), and a refusal sends nothing and is audited as generated-workflow.effect.denied; a call whose outcome is unknown escalates to a person, never retried or compensated blindly; every write to a run holds its lease, so several API instances never drive one run. The run view carries `decisions` (each re-verified against the approval keyring: `signatureVerified`, `keyId`) and `startedBy`. Audited as generated-workflow.run.started.",
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'GeneratedWorkflowRun { runId, state, outputs?, pendingApprovals, certificateId }' },
          '400': { description: 'Invalid input' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not an author' },
          '404': { description: 'Unknown generated workflow' },
          '409': { description: 'No certificate, or the certificate does not allow this start' },
          '412': { description: 'The workspace is paused' },
        },
      },
      get: {
        summary: 'List the runs of a generated workflow (ADR 0030)',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runs: GeneratedWorkflowRun[] }' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown generated workflow' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}': {
      get: {
        summary: 'One run of a generated workflow (ADR 0030)',
        description:
          'UW-7 (ADR 0033, UAC-9): `effects` lists every external call of the run in one vocabulary (intent_recorded, dispatch_attempted, confirmed_success, confirmed_failure_no_effect, outcome_unknown, reconciliation_required; docs/EFFECTS.md), one row per step with its key and detail. `cancellation` is present once a cancel was requested (`applied` when the run has acted on it). An item of a batch (`fe_…`, listed in the batch result) is read here too.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'GeneratedWorkflowRun' },
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities': {
      post: {
        summary: 'Create a Workflow (UW-2, ADR 0032)',
        description:
          "Body `{ compilationId, goal?, workflowId?, name?, note?, conversationId?, messageId? }` or `{ definitionId, name?, note?, conversationId?, messageId? }`. Creates one durable Workflow entity (`wfl_…`), version 1, from the Workflow IR generated for the goal by the same function as POST …/compilations/{compilationId}/generated-workflows (or from an existing generated definition). `conversationId` links it to the caller's own `cnv_` conversation (ADR 0013; a `cht_` thread is a 400) and `messageId` to the message it was asked in; without `goal`, that message is the goal. With `workflowId` and `name` and no goal or message, the name is the goal (a suggested workflow made into a named one). A goal that fits no workflow or two equally is `200 { workflow: null, selection }` and creates nothing. Nothing is installed: the XO environment is unchanged. Unknown fields are a 400. Audited as workflow-entity.created.",
        'x-xo-permission': 'author',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '201': { description: '{ workflow: WorkflowDetail }' },
          '200': { description: '{ workflow: null, selection }: the goal asks a question instead' },
          '400': { description: 'Invalid body' },
          '403': { description: 'Not an author' },
        },
      },
      get: {
        summary: 'List Workflows: compact summaries, newest first, paginated (UW-2)',
        description:
          "Query `limit` (1-200, default 50), `cursor` (the `nextCursor` of the previous page), `lifecycle` (draft | ready | awaiting_approval | running | paused | needs_attention | completed | partially_completed | failed | cancelled | archived), `archived=true` (archived workflows are hidden otherwise), `conversationId` (the caller's own conversation only; 404 otherwise). Each summary: `{ workflowId, name, lifecycle, revision, currentVersion, pendingApprovals, latestRun?, conversationId? (only to the conversation's owner), paused, archived, updatedAt }`. `changesCursor` is where to start following GET …/workflow-entities/changes.",
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflows: WorkflowSummary[], nextCursor?, changesCursor }' },
          '400': { description: 'Invalid query' },
        },
      },
    },
    '/version': {
      get: {
        summary: "The API's version and which optional parts this instance offers (S1-3)",
        description:
          'No credential needed, like /health. `{ version, features: { connect, googleSignIn, oidc, passwordSignIn } }`: booleans only, nothing about configuration values. Studio reads it at start to say "Studio needs XO x.y" when the versions do not fit, and to leave out parts this instance does not offer.',
        responses: { '200': { description: '{ version, features }' } },
      },
    },
    '/client-errors': {
      post: {
        summary: 'Report an error in Studio, without content (S1-3)',
        description:
          'Body `{ kind: uncaught | render | unhandled-rejection, message, component?, route?, build?, count? }`; unknown fields are a 400. The server reduces the message to a template (quoted text, numbers, addresses, ids and links become placeholders; at most 160 characters) and the route to its shape, then writes the report to the instance log. It is not an audit event. Rate-limited per person (20 a minute, then 429). `XO_CLIENT_ERRORS=off` removes the route.',
        responses: {
          '202': { description: '{ recorded: true }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '429': { description: 'Too many reports' },
        },
      },
    },
    '/workspaces/{workspaceId}/runs': {
      get: {
        summary: 'List every run in the workspace, across workflows, newest first, paginated (S1-0, Activity)',
        description:
          "Query `limit` (1-200, default 50) and `cursor` (the `nextCursor` of the previous page). Each run: `{ runId, definitionId, compilationId, candidateWorkflowId (the compiled workflow the definition was generated from), workflowId? and version? (when started on a Workflow entity), name (the workflow's name, or the definition's for a run started on it directly), state, pendingApprovals, startedAt, startedBy?, cancelled?, batchOutcome? }`. Item runs of a batch are not listed; their batch is. Reading only; nothing is audited.",
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace (an outsider sees the same)' },
          '200': { description: '{ runs: WorkspaceRun[], nextCursor? }' },
          '400': { description: 'Invalid query' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/changes': {
      get: {
        summary: "Follow changes to the workspace's Workflows (UW-2)",
        description:
          'Query `cursor` (from a list or an earlier page; absent = now) and `wait` (0-25 seconds: return as soon as something changes). `{ changes: [{ at, workflowId, kind: "entity" | "run", revision?, event?, runId?, state? }], cursor }`, in order, across restarts and API instances. A change is a hint to re-read the workflow; it carries no content.',
        'x-xo-permission': 'read',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ changes, cursor }' },
          '400': { description: 'Invalid cursor or wait' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}': {
      get: {
        summary: 'One Workflow: lifecycle, versions, runs, pending approvals and history (UW-2)',
        description:
          'The lifecycle is derived, never stored twice: an archived workflow is archived; a run in progress (of any version) makes it awaiting_approval or running; then paused (the workflow or the workspace); then the latest run of the current version (completed, failed, needs_attention for an escalation, cancelled); otherwise ready when the current version has a READY or READY_WITH_CONDITIONS certificate, else draft. `origin.conversation` names the conversation and message only to the conversation\'s owner (with `available: false` once it is deleted); others see `{ store: "cnv", linked: true }`. Runs are read from the engine\'s journal (most recent 50; `runsTotal`); `history` is every revision.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: 'WorkflowDetail' },
        },
      },
      patch: {
        summary: 'Rename a Workflow (UW-2)',
        description:
          'Body `{ name, expectedRevision? }`. A stale `expectedRevision` is a 412 (stale_revision). Audited as workflow-entity.updated.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflow: WorkflowDetail }' },
          '400': { description: 'Invalid name' },
          '403': { description: 'Not an author' },
          '412': { description: 'Stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/versions': {
      post: {
        summary: 'Add a version to a Workflow (UW-2)',
        description:
          'Body `{ compilationId?, goal?, workflowId?, note?, expectedRevision? }` or `{ definitionId, note?, expectedRevision? }`. Unstated parts carry over from the current version (the same compilation and the same goal), so a version differs only in what is asked; one identical to the current version is a 412. Earlier versions and their runs are kept. Audited as workflow-entity.version.added.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '201': { description: '{ workflow: WorkflowDetail }' },
          '200': { description: '{ workflow: null, selection }' },
          '400': { description: 'Invalid body' },
          '403': { description: 'Not an author' },
          '412': { description: 'Nothing changed, archived, too many versions, or a stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/pause': {
      post: {
        summary: 'Pause a Workflow: new starts are refused (412 workflow_paused); runs already started continue (UW-2)',
        description: 'Body `{ expectedRevision? }`. Already in that state is a 412. Audited as workflow-entity.updated.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflow: WorkflowDetail }' },
          '403': { description: 'Not an author' },
          '412': { description: 'Already so, or a stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/resume': {
      post: {
        summary: 'Resume a paused Workflow (UW-2)',
        description: 'Body `{ expectedRevision? }`. Already in that state is a 412. Audited as workflow-entity.updated.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflow: WorkflowDetail }' },
          '403': { description: 'Not an author' },
          '412': { description: 'Already so, or a stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/archive': {
      post: {
        summary: 'Archive a Workflow: hidden from lists, cannot start; history and runs are kept (UW-2)',
        description: 'Body `{ expectedRevision? }`. Already in that state is a 412. Audited as workflow-entity.updated.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflow: WorkflowDetail }' },
          '403': { description: 'Not an author' },
          '412': { description: 'Already so, or a stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/restore': {
      post: {
        summary: 'Restore an archived Workflow (UW-2)',
        description: 'Body `{ expectedRevision? }`. Already in that state is a 412. Audited as workflow-entity.updated.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflow: WorkflowDetail }' },
          '403': { description: 'Not an author' },
          '412': { description: 'Already so, or a stale expectedRevision' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/readiness': {
      post: {
        summary: 'Issue a readiness certificate for the current version (UW-2)',
        description:
          "Body `{ acceptUnstatedStepOrder? }`. Exactly POST …/generated-workflows/{definitionId}/readiness for the current version's definition (accepting an unstated step order needs the review role and a recent sign-in). Audited as readiness.certificate.issued.",
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '201': { description: '{ certificate, version }' },
          '400': { description: 'Invalid body' },
          '403': { description: 'Not an author (or not a reviewer when accepting)' },
          '409': { description: 'The definition no longer matches its compilation' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs': {
      post: {
        summary: 'Start the current version (UW-2)',
        description:
          'Body `{ input?, certificateId? }`; an `Idempotency-Key` header returns the original run for a retry. Without `certificateId`, the latest certificate issued for the current version is presented. Then exactly the start of POST …/generated-workflows/{definitionId}/runs (ADR 0030, ADR 0031): the certificate is verified from scratch, a paused workspace refuses, every connector call is authorized again when it is made. A paused or archived workflow is a 412. The run records, before its first journal entry, which workflow and version it belongs to. Audited as generated-workflow.run.started with workflowEntityId.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'Idempotency-Key', in: 'header', required: false, schema: { type: 'string' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '201': { description: 'GeneratedWorkflowRun & { workflowId, version }' },
          '400': { description: 'Invalid input' },
          '403': { description: 'Not an author' },
          '409': { description: 'No certificate, or it does not allow this start' },
          '412': { description: 'Paused or archived (workflow or workspace)' },
        },
      },
      get: {
        summary: 'The runs of a Workflow, all versions, newest first (UW-2)',
        description:
          'Each run: `{ runId, version, definitionId, state, pendingApprovals, approvals, startedAt, startedBy, certificateId, outputs?, escalation? }`.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ runs }' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}': {
      get: {
        summary: 'One run of a Workflow, with its verified decisions (UW-2)',
        description:
          'The generated-workflow run view (`decisions` re-verified against the approval keyring) plus `definitionId` and `version`. 404 for a run of another workflow.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: 'GeneratedWorkflowRun' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/cancel': {
      post: {
        summary: 'Cancel a run of a Workflow (UW-7)',
        description:
          "Exactly POST …/generated-workflows/{definitionId}/runs/{runId}/cancel, for a run (or an item of a batch) of this workflow only (404 otherwise). The workflow's lifecycle becomes cancelled, or needs_attention when a call was in flight.",
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'GeneratedWorkflowRun & { cancelRecorded, workflowId }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not an author' },
          '404': { description: 'Unknown workflow, or not its run' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/observations': {
      get: {
        summary: 'What a run taught (UW-11b)',
        description:
          'Observations derived from the run record: reconciled calls, rejected steps, tasks not done, escalations, rows left out or matched loosely, and corrections. Plain words, no values.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, observations }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/corrections': {
      post: {
        summary: 'Record a correction to a run (UW-11b)',
        description:
          'Body `{ item?, field, value, reason }`. The field must be a field of the item (or run) input. Stored with the run; audited by ids only (run-learning.correction-recorded).',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ observation }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/learning-proposals': {
      post: {
        summary: 'Propose observations as knowledge for review (UW-11b)',
        description:
          'Body `{ observationIds, note? }`. Proposes `xo-run` claims as a change set of origin run-outcome; the knowledge head moves only when a reviewer other than the proposer approves it.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ changeSet, proposed }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/observations': {
      get: {
        summary: 'What a run taught (UW-11b)',
        description:
          'Observations derived from the run record: reconciled calls, rejected steps, tasks not done, escalations, rows left out or matched loosely, and corrections. Plain words, no values. Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, observations }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/corrections': {
      post: {
        summary: 'Record a correction to a run (UW-11b)',
        description:
          'Body `{ item?, field, value, reason }`. The field must be a field of the item (or run) input. Stored with the run; audited by ids only (run-learning.correction-recorded). Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ observation }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/learning-proposals': {
      post: {
        summary: 'Propose observations as knowledge for review (UW-11b)',
        description:
          'Body `{ observationIds, note? }`. Proposes `xo-run` claims as a change set of origin run-outcome; the knowledge head moves only when a reviewer other than the proposer approves it. Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ changeSet, proposed }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
          '404': { description: 'Unknown run' },
          '412': { description: 'Already proposed, or the run has no readable manifest' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/evidence': {
      get: {
        summary: 'The evidence of one item of a run (UW-12b)',
        description:
          'Query `item` (a batch needs one). Where the item came from (row, match, document), what was approved and by whom, each call and its outcome, whether the run record is intact, and how many observations the item has. Workspace members.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'RunEvidenceView' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/outputs': {
      get: {
        summary: 'The typed outputs of a run (UW-12b)',
        description:
          'Deliveries, documents and results, each with its type, who may see it (workspace members) and how long it is kept (until the workspace is deleted). Nothing new is stored.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, artefacts }' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/approvals/{approvalId}/delegate': {
      post: {
        summary: 'Delegate a waiting step to another reviewer (UW-12b)',
        description:
          'Body `{ to, reason, revision? }`. `to` must be able to review. Only the delegate may then decide the step; an admin takes it back by delegating it to themselves. A stale `revision` answers 409. Needs the review role and a recent sign-in. Audited by ids only.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, approvalId, assignedTo, revision }' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
          '409': { description: 'The step was delegated again since the caller looked' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/evidence': {
      get: {
        summary: 'The evidence of one item of a run (UW-12b)',
        description:
          'Query `item` (a batch needs one). Where the item came from (row, match, document), what was approved and by whom, each call and its outcome, whether the run record is intact, and how many observations the item has. Workspace members. Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'RunEvidenceView' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/outputs': {
      get: {
        summary: 'The typed outputs of a run (UW-12b)',
        description:
          'Deliveries, documents and results, each with its type, who may see it (workspace members) and how long it is kept (until the workspace is deleted). Nothing new is stored. Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, artefacts }' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/approvals/{approvalId}/delegate': {
      post: {
        summary: 'Delegate a waiting step to another reviewer (UW-12b)',
        description:
          'Body `{ to, reason, revision? }`. `to` must be able to review. Only the delegate may then decide the step; an admin takes it back by delegating it to themselves. A stale `revision` answers 409. Needs the review role and a recent sign-in. Audited by ids only. Exactly the same, for a run of this workflow only.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, approvalId, assignedTo, revision }' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
          '409': { description: 'The step was delegated again since the caller looked' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews/{previewId}/withdraw-changes': {
      post: {
        summary: 'Withdraw a request for changes to a batch preview (V12)',
        description:
          'By the person who asked, or an admin. The preview can be approved again while it has not expired (`approvable`); the withdrawn request is kept with who withdrew it and when.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'previewId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ previewId, withdrawn: { by, at }, approvable }' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not the person who asked, nor an admin' },
          '404': { description: 'Unknown preview' },
          '412': { description: 'No request for changes is open' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/previews/{previewId}/request-changes': {
      post: {
        summary: 'Ask for changes to a batch preview (UW-12b)',
        description:
          'Body `{ comment }`. The preview can no longer be approved (approve answers `changes_requested`); the preparer sees the comment in the preview and the Inbox.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'previewId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: '{ previewId, changesRequested }' },
          '400': { description: 'Invalid request' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role, or the step is delegated to someone else' },
          '404': { description: 'Unknown run' },
          '409': { description: 'Already approved, or expired' },
        },
      },
    },
    '/workspaces/{workspaceId}/control/inbox/changes': {
      get: {
        summary: 'Wait for the inbox to change (UW-12b)',
        description:
          'Query `etag` (the tag of the inbox the caller holds) and `wait` (0 to 25 seconds, default 0). Returns `{ etag, changed }` when the inbox differs from `etag`, or when the wait ends. Without `etag` it answers at once.',
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'etag', in: 'query', required: false, schema: { type: 'string' } },
          { name: 'wait', in: 'query', required: false, schema: { type: 'number', minimum: 0, maximum: 25 } },
        ],
        responses: {
          '200': { description: '{ etag, changed }' },
          '400': { description: 'wait is out of range' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not allowed for this role' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/effects/{step}/reconciliation': {
      post: {
        summary: 'Record what happened to an unknown call of a Workflow run (UW-7)',
        description:
          'Exactly POST …/generated-workflows/{definitionId}/runs/{runId}/effects/{step}/reconciliation, for a run of this workflow only.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'step', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, effect, workflowId }' },
          '400': { description: 'Invalid decision or missing reason' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not a reviewer, or no recent sign-in' },
          '404': { description: 'Unknown workflow, not its run, or no call' },
          '412': { description: 'The call is not in an unknown state' },
        },
      },
    },
    '/workspaces/{workspaceId}/workflow-entities/{workflowId}/runs/{runId}/approvals/{approvalId}': {
      post: {
        summary: 'Decide a pending approval of a Workflow run (UW-2)',
        description:
          'Body `{ action: "approve" | "reject", comment? }`. Needs the review role and a recent sign-in; exactly POST …/generated-workflows/{definitionId}/runs/{runId}/approvals/{approvalId}, and only for a run of this workflow. Audited as generated-workflow.approval.decided.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'workflowId', in: 'path', required: true, schema: { type: 'string', pattern: '^wfl_[0-9a-f]{32}$' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: 'GeneratedWorkflowRun & { workflowId }' },
          '400': { description: 'Invalid decision' },
          '403': { description: 'Not a reviewer, or no recent sign-in' },
        },
      },
    },
    '/workspaces/{workspaceId}/intelligence/conversations/{conversationId}/workflows': {
      get: {
        summary: "The Workflows created from one of the caller's conversations (UW-2)",
        description:
          "Same page shape and query as GET …/workflow-entities. Conversations are private: anyone else's, and a deleted one, is a 404. Deleting a conversation never deletes its workflows.",
        'x-xo-permission': 'read',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'conversationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '401': { description: 'Not signed in' },
          '404': { description: 'Unknown workspace or workflow (an outsider sees the same)' },
          '200': { description: '{ workflows: WorkflowSummary[], nextCursor?, changesCursor }' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/cancel': {
      post: {
        summary: 'Cancel a run, a whole batch, or one item of a batch (UW-7, ADR 0024)',
        description:
          "Body `{ reason? }` (at most 500 characters; any other field is a 400). The request is recorded durably BEFORE anything else (first request wins; a repeat changes nothing and returns `cancelRecorded: false`). From then on no dispatch starts: the run checks before every step and immediately before every call. Settled work stands (a run whose steps had all finished completes; batch items already completed stay completed). A call that was in flight becomes `outcome_unknown` and the run escalates for a person (CANCELLED_OUTCOME_UNKNOWN); it is never reported as cancelled, re-sent or undone. Otherwise the workflow's `cancellation.onCancel` decides: `abandon` ends `cancelled`; `compensate` undoes completed reversible writes and ends `compensated` with `outputs.cancelled: true`. When another instance is driving the run, the request is applied there before its next step or call (`cancellation.applied: false` here). A batch result lists completed, cancelledItems, notStarted, escalated and outcomeUnknown. Audited as generated-workflow.run.cancelled every time. The P1.1 procedure routes keep no cancel route (ADR 0024: procedures gain one when they move to this engine).",
        'x-xo-permission': 'author',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'GeneratedWorkflowRun & { cancelRecorded }' },
          '400': { description: 'Invalid body' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not an author' },
          '404': { description: 'Unknown run' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/effects/{step}/reconciliation': {
      post: {
        summary: 'Record what happened to a call whose outcome is unknown (UW-7, UAC-8)',
        description:
          'Body `{ decision: "confirmed_success" | "confirmed_failure_no_effect" | "unresolved", reason, evidenceExamined? }`. Needs the review role and a recent sign-in. Only a call in `outcome_unknown` or `reconciliation_required` can be reconciled (412 otherwise). NOTHING is sent, re-sent or undone, whatever the decision; `unresolved` records that someone looked and could not tell, and the call stays blocking. The decision is journalled with the reviewer and reason and audited as generated-workflow.effect.reconciled.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'step', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: '{ runId, effect }' },
          '400': { description: 'Invalid decision or missing reason' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not a reviewer, or no recent sign-in' },
          '404': { description: 'Unknown run, or the step made no external call' },
          '412': { description: 'The call is not in an unknown state' },
        },
      },
    },
    '/workspaces/{workspaceId}/generated-workflows/{definitionId}/runs/{runId}/approvals/{approvalId}': {
      post: {
        summary: 'Decide a pending approval of a generated-workflow run (ADR 0030)',
        description:
          'Body `{ action: "approve" | "reject", comment? }`. Needs the review role and a recent sign-in. The decision is signed for the authenticated reviewer with the instance approval key (ADR 0031: `XO_APPROVAL_SIGNING_KEY`, durable across restarts and shared by every instance; earlier keys stay in the keyring, so earlier decisions keep verifying) and the run continues. Audited as generated-workflow.approval.decided.',
        'x-xo-permission': 'review',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'definitionId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'runId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'approvalId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'GeneratedWorkflowRun' },
          '400': { description: 'Invalid decision' },
          '401': { description: 'Not signed in' },
          '403': { description: 'Not a reviewer, or no recent sign-in' },
          '404': { description: 'Unknown run, or no pending approval with that id (for example, already decided)' },
        },
      },
    },
    '/workspaces/{workspaceId}/readiness-certificates': {
      get: {
        summary: 'List readiness certificates (PX-7)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ certificates: WorkflowReadinessCertificate[] }' } },
      },
    },
    '/workspaces/{workspaceId}/readiness-certificates/{certificateId}': {
      get: {
        summary: 'One readiness certificate (PX-7)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'certificateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'WorkflowReadinessCertificate' }, '404': { description: 'Unknown certificate' } },
      },
    },
    '/workspaces/{workspaceId}/readiness-certificates/{certificateId}/verify': {
      get: {
        summary: 'Verify a readiness certificate against the current state (PX-7)',
        description: 'The same check the start gate makes: intact, a status that allows a start, and every bound digest current.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'certificateId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ certificateId, status, startAllowed, reasons? }' } },
      },
    },
    '/workspaces/{workspaceId}/compilations/{compilationId}/capabilities': {
      get: {
        summary: 'Get the capabilities discovered/resolved by a succeeded compilation',
        description:
          'Each capability carries its binding `status`, evidence, confidence, and `approved`. `inputContract` (optional, additive) is the capability\'s authoritative input schema — the same flat `CapabilityInputSchema` execution validates against: { type: \"object\", properties: { name: { type: \"string\" | \"number\" | \"boolean\" } }, required: string[] }. Properties not declared are rejected at execution. ABSENCE MEANS NO PUBLISHED CONTRACT, NOT \"NO INPUTS NEEDED\" (no structural validation happens without a schema); compilations stored before this field existed also omit it — recompile to obtain it. It is advisory for building forms: the server remains the sole validation authority.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'compilationId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': {
            description:
              '{ compilationId, capabilities: CapabilityProjection[] }. A capability may carry `understanding`: `manual_step` (a step of a procedure the document lays out, done by a person) or `possible_extraction_error` (the name may mix text from different places on the page). It is informational: it never changes `status`, approval or execution.',
          },
          '404': { description: 'Unknown compilation, compilation did not succeed, or workspace not owned by the caller' },
        },
      },
    },

    // P0.3: workspace-bound source upload/registration (storage only — no compilation).
    '/workspaces/{workspaceId}/source-versions': {
      get: {
        summary: 'List source versions (PX-1)',
        description:
          'A version is the exact bytes (their SHA-256). Every upload or import that delivered those bytes is listed as its own record, with origin and time; nothing is merged away.',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': {
            description:
              '{ versions: { digestSha256, byteSize, firstSeenAt, records: { sourceId, originalFilename, createdAt, origin }[] }[] }',
          },
        },
      },
    },
    '/workspaces/{workspaceId}/sources': {
      post: {
        summary: 'Upload a source document into this workspace',
        description:
          'Body is the raw file bytes (Content-Type header describes them); original filename is passed as ?filename=. Only formats @xo/compiler supports are accepted (pdf/docx/xlsx/xlsb/eml/msg/ics/html/htm/json/csv/txt/md/png/jpg/jpeg/gif/webp/heic/heif) — see sources/source.ts SUPPORTED_EXTENSIONS. .docx, .xlsx, .xlsb, .csv, .eml and .msg are read at the door: a broken or hostile file is a 400 with the reason, and a password-protected Office file says so. An Outlook .msg is read as an email, its attachments opened as sources like an .eml’s; a winmail.dat in an email is opened and its files are the attachments (K14). A calendar event (.ics, as a connected calendar keeps each one) is read as the event in words: title, when, how it repeats, who organises and who attends (K2). A HEIC photo is decoded for reading unless XO_HEIC=off. For large files on unreliable networks use the resumable /uploads routes.',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'filename', in: 'query', required: true, schema: { type: 'string' } },
        ],
        requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
        responses: {
          '201': { description: 'SourceRecord' },
          '400': { description: 'Missing/empty body, missing filename, or unsupported extension' },
          '404': { description: 'Workspace not found or not owned by the caller' },
        },
      },
      get: {
        summary: 'List sources uploaded to this workspace',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '200': { description: '{ sources: SourceRecord[] }' } },
      },
    },
    // UW-3: resumable uploads. Same door as POST .../sources once complete.
    '/workspaces/{workspaceId}/uploads': {
      post: {
        summary: 'Open a resumable upload',
        description:
          'Body { filename, size, sha256?, mediaType? }. Returns { uploadId, offset: 0, size, expiresAt, maxChunkBytes }. Sessions belong to the caller and expire after 24 hours; at most 10 open per identity (429 XO_UPLOAD_SESSION_LIMIT).',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '201': { description: 'Upload session' }, '400': { description: 'Bad filename, type, size or sha256' } },
      },
    },
    '/workspaces/{workspaceId}/uploads/{uploadId}': {
      get: {
        summary: 'Where a resumable upload got to (the offset to continue from)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'Upload session' }, '404': { description: 'Unknown, expired, or someone else’s upload' } },
      },
      put: {
        summary: 'Send the next chunk at ?offset= (must equal the session offset; at most maxChunkBytes)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'offset', in: 'query', required: true, schema: { type: 'integer' } },
        ],
        requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
        responses: {
          '200': { description: 'Upload session with the new offset' },
          '412': { description: 'The offset is not where the upload continues; GET the session for the right one' },
        },
      },
      delete: {
        summary: 'Cancel a resumable upload',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: '{ cancelled: true }' } },
      },
    },
    '/workspaces/{workspaceId}/uploads/{uploadId}/complete': {
      post: {
        summary: 'Finish a resumable upload: verify size and declared SHA-256, then store it as a source',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'uploadId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '201': { description: 'SourceRecord' },
          '412': { description: 'Bytes are still missing' },
          '422': { description: 'XO_UPLOAD_INTEGRITY_FAILED: the received file is not the declared one (the upload is discarded)' },
        },
      },
    },
    '/workspaces/{workspaceId}/sources/{sourceId}': {
      get: {
        summary: "Get a source's metadata (not its content — see .../content)",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'SourceRecord' },
          '404': { description: 'Unknown source, or workspace not owned by the caller' },
        },
      },
      delete: {
        summary: 'Delete a source (content and metadata)',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '204': { description: 'Deleted' }, '404': { description: 'Unknown source, or workspace not owned by the caller' } },
      },
    },
    '/workspaces/{workspaceId}/sources/{sourceId}/content': {
      get: {
        summary: 'Download the exact uploaded bytes',
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'sourceId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: {
          '200': { description: 'Raw file bytes, Content-Type set to the recorded mediaType' },
          '404': { description: 'Unknown source, or workspace not owned by the caller' },
        },
      },
    },

    // P0.2: resolve/lock/manifest are workspace-bound — no more `?store=`.
    '/workspaces/{workspaceId}/packages/resolve': {
      post: {
        summary: "Dry-run dependency resolution against this workspace's installed packages (nothing written)",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['nameAtVersion'],
                properties: { nameAtVersion: { type: 'string', example: 'corp-lawyer@1.4.0' } },
              },
            },
          },
        },
        responses: { '200': { description: 'DependencyResolution' }, '404': { description: 'Workspace or package not found' } },
      },
    },
    '/workspaces/{workspaceId}/packages/lock': {
      post: {
        summary: 'Resolve and write xo.lock into this workspace (mirrors `xo lock` exactly)',
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['nameAtVersion'], properties: { nameAtVersion: { type: 'string' } } },
            },
          },
        },
        responses: { '200': { description: 'XoLockfile' } },
      },
    },
    '/workspaces/{workspaceId}/packages/{name}/{version}/manifest': {
      get: {
        summary: "Read an installed package's manifest within this workspace",
        parameters: [
          { name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'name', in: 'path', required: true, schema: { type: 'string' } },
          { name: 'version', in: 'path', required: true, schema: { type: 'string' } },
        ],
        responses: { '200': { description: 'XoManifest' }, '404': { description: 'Not installed' } },
      },
    },

    // P0.2: runtime context/execute are workspace-bound — no more `?store=`.
    '/workspaces/{workspaceId}/runtime/context': {
      get: {
        summary: "Bootstrap the runtime against this workspace's installed packages and return its mounted state",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        responses: {
          '200': { description: 'Mounted packages + capability index + any bootstrap warnings' },
          '404': { description: 'Workspace not found or not owned by the caller' },
        },
      },
    },
    '/workspaces/{workspaceId}/runtime/execute': {
      post: {
        summary: 'DISABLED (P1.0 M1): AI-assisted execution — always responds 501 after the workspace-ownership check',
        description:
          "AI-assisted execution is disabled. This route would construct the execution engine with no permission gate and accept provider credentials/endpoint from request headers (the provider factory now rejects any x-xo-* provider header and uses server-configured inference only, but the missing authorization gate remains), so it stays unavailable until capability authorization is enforced on this path (planned P1.0 M2). The workspace-ownership check still runs first (foreign or unknown workspace => the same 404), then the route responds 501 before any provider is resolved or any x-xo-* header is read. The request body and the non-501 responses documented below describe the route's retained, currently UNREACHABLE behaviour; they have no effect today. If the route is re-enabled, the provider is chosen by server configuration only and any x-xo-provider/x-xo-api-key/x-xo-base-url/x-xo-endpoint/x-xo-api-version header is rejected with 400. Deterministic execution (POST /workspaces/{workspaceId}/executions) is unaffected. Re-enabling is a code change, not configuration.",
        parameters: [{ name: 'workspaceId', in: 'path', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['input'],
                properties: {
                  capabilityId: { type: 'string' },
                  query: { type: 'string' },
                  input: { type: 'string' },
                  model: { type: 'string' },
                  hostFamily: { type: 'string' },
                  hostCapabilities: { type: 'array', items: { type: 'string' } },
                  tokenBudget: { type: 'number' },
                  maxTokens: { type: 'number' },
                },
              },
            },
          },
        },
        responses: {
          '501': { description: 'AI-assisted execution is disabled (always returned today, for every body/header combination)' },
          '401': { description: 'Missing, invalid, revoked, or principal-unbound API key' },
          '200': { description: 'Execution completed (UNREACHABLE while disabled)' },
          '403': { description: 'Safety-blocked' },
          '404': { description: 'Workspace not found or not owned by the caller' },
          '429': { description: 'Budget exceeded' },
          '502': { description: 'Provider/execution failure' },
        },
      },
    },

    '/compiler/compile': {
      post: {
        summary: 'Compile a XoirGraph through the (currently xoir-only) compiler pipeline',
        description:
          'Only kind:"xoir" is supported today — "knowledge"/"capability"/"combined" return 501 until a safe JSON parser exists for those graph types. See routes/compiler/compile-adapter.ts, the single isolation boundary against the volatile compile.ts pipeline.',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['kind', 'graph'],
                properties: {
                  kind: { type: 'string', enum: ['xoir', 'knowledge', 'capability', 'combined'] },
                  graph: { type: 'object', description: 'XoirGraphJson' },
                  graphId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          '200': { description: 'Valid, normalized graph' },
          '422': { description: 'Graph failed validation' },
          '501': { description: '"knowledge"/"capability"/"combined" input not yet supported over HTTP' },
        },
      },
    },
  },

  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        description:
          'API key issued by an operator with scripts/manage-keys.ts issue <identityId> --kind human|service [--org <orgId>]. 401 when the key is missing, unrecognized, revoked, or its record has no valid principal binding (keys issued before P1.0 M1). The caller never supplies its own identity: headers, query parameters and body fields claiming an identity are ignored.',
      },
    },
    schemas: {
      ProcedureDefinition: {
        type: 'object',
        description:
          'Closed, strict schema (xo.procedure/1). Client input never defines permissions, effects, limits, human-gate status, approvers or binding state; unknown or authority-bearing fields are rejected. inputs/outputs blocks are not accepted in this milestone.',
        additionalProperties: false,
        required: ['schema', 'procedureId', 'version', 'steps'],
        properties: {
          schema: { type: 'string', enum: ['xo.procedure/1'] },
          procedureId: { type: 'string' },
          version: { type: 'integer', minimum: 1 },
          title: { type: 'string' },
          compilationRef: { type: 'object', properties: { compilationId: { type: 'string' }, graphHash: { type: 'string' } } },
          steps: { type: 'array', maxItems: 25, items: { type: 'object' } },
          unknowns: { type: 'array', items: { type: 'string' } },
        },
      },
      ProcedureExecution: {
        type: 'object',
        properties: {
          procedureExecutionId: { type: 'string' },
          procedureId: { type: 'string' },
          version: { type: 'integer' },
          procedureHash: { type: 'string' },
          status: { type: 'string', enum: ['running', 'waiting_for_human', 'completed', 'failed'] },
          revision: { type: 'integer' },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                stepId: { type: 'string' },
                capabilityId: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'running', 'succeeded', 'waiting_for_human', 'failed', 'skipped'] },
                executionId: { type: 'string' },
                failureClass: { type: 'string' },
              },
            },
          },
          outputs: { type: 'object' },
          waitingFor: { type: 'object' },
          failure: {
            type: 'object',
            properties: {
              class: {
                type: 'string',
                enum: [
                  'authorization',
                  'stale_binding',
                  'input_invalid',
                  'capability_error',
                  'timeout',
                  'failed_postcondition',
                  'human_rejected',
                  'internal',
                ],
              },
              code: { type: 'string' },
            },
          },
        },
      },
      ProcedureValidationReport: {
        type: 'object',
        properties: {
          valid: { type: 'boolean' },
          findings: { type: 'array', items: { type: 'object', properties: { code: { type: 'string' }, path: { type: 'string' } } } },
          procedureHash: { type: 'string' },
          registryStateDigest: { type: 'string' },
        },
      },
      ProcedureView: {
        type: 'object',
        properties: {
          procedureId: { type: 'string' },
          version: { type: 'integer' },
          procedureHash: { type: 'string' },
          lifecycle: { type: 'string', enum: ['draft', 'approved', 'approval_stale', 'approval_invalid', 'approval_unverifiable'] },
          executable: {
            type: 'boolean',
            description: 'Always false in this milestone: nothing executes, and executability is computed at start, never stored.',
          },
          unknowns: { type: 'array', items: { type: 'string' } },
          authorAssertedSteps: { type: 'array', items: { type: 'string' } },
          approval: { type: 'object' },
          definition: { $ref: '#/components/schemas/ProcedureDefinition' },
        },
      },
      Principal: {
        type: 'object',
        description:
          'P1.0 M1 attribution snapshot of the authenticated initiator, as persisted on execution and workflow-execution records (initiator) and on resolved human tasks (humanTask.resolver). Attribution only: it grants no permission, orgId is a label and not proof of membership, and records are mutable files with no integrity protection yet. Absent on records written before M1.',
        required: ['kind', 'id'],
        properties: {
          kind: { type: 'string', enum: ['human', 'service'] },
          id: {
            type: 'string',
            description:
              "Stable identity; equals the API key record's identityId. 1-128 chars of letters, digits and . _ : @ - ; starts alphanumeric.",
          },
          orgId: { type: 'string', description: 'Optional organizational scope label (same character rules as id).' },
        },
      },
      WorkflowView: {
        type: 'object',
        description: 'API-safe view of one CandidateWorkflow with its executability audit, ordered steps, and proven data-flow evidence.',
        required: ['workflowId', 'compilationId', 'name', 'status', 'executable', 'steps'],
        properties: {
          workflowId: { type: 'string' },
          compilationId: { type: 'string' },
          sourceId: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          status: { type: 'string', enum: ['executable_candidate', 'not_executable_yet', 'semantically_invalid'] },
          executable: { type: 'boolean' },
          notExecutableReasons: { type: 'array', items: { type: 'string' } },
          blockers: { type: 'array', items: { type: 'object' } },
          requiresHumanDecision: { type: 'boolean' },
          confidence: { type: 'number' },
          gaps: { type: 'array', items: { type: 'object' } },
          steps: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                order: { type: 'integer' },
                stepId: { type: 'string' },
                capabilityId: { type: 'string' },
                name: { type: 'string' },
                contractId: { type: 'string' },
                bindingId: { type: 'string' },
                executionClass: { type: 'string', enum: ['deterministic_rule', 'human_in_the_loop'] },
                bound: { type: 'boolean' },
                approved: { type: 'boolean' },
                inputs: { type: 'array', items: { type: 'object' } },
                outputs: { type: 'array', items: { type: 'object' } },
                evidence: { type: 'array', items: { type: 'object' } },
              },
            },
          },
          dataFlow: { type: 'object' },
        },
      },
      WorkflowStepState: {
        type: 'object',
        required: ['stepId', 'order', 'capabilityId', 'status'],
        properties: {
          stepId: { type: 'string' },
          order: { type: 'integer' },
          capabilityId: { type: 'string' },
          capabilityName: { type: 'string' },
          status: {
            type: 'string',
            enum: ['pending', 'running', 'waiting_for_human', 'succeeded', 'failed', 'rejected', 'skipped', 'interrupted'],
          },
          executionId: { type: 'string', description: "The underlying P0.5 ExecutionRecord id of this step's current attempt." },
          supersededExecutionIds: { type: 'array', items: { type: 'string' } },
          contractId: { type: 'string' },
          bindingId: { type: 'string' },
          executionClass: { type: 'string', enum: ['deterministic_rule', 'human_in_the_loop'] },
          startedAt: { type: 'string' },
          completedAt: { type: 'string' },
          result: { description: "The step's output when succeeded (copy of ExecutionRecord.output)." },
          error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } },
        },
      },
      WorkflowExecution: {
        type: 'object',
        required: [
          'workflowExecutionId',
          'workspaceId',
          'identityId',
          'compilationId',
          'workflowId',
          'status',
          'input',
          'steps',
          'revision',
        ],
        properties: {
          workflowExecutionId: { type: 'string', description: 'wfx_<32 hex>' },
          workspaceId: { type: 'string' },
          identityId: { type: 'string' },
          compilationId: { type: 'string' },
          workflowId: { type: 'string' },
          workflowName: { type: 'string' },
          revision: { type: 'integer', minimum: 0 },
          status: { type: 'string', enum: ['created', 'running', 'waiting_for_human', 'succeeded', 'failed', 'rejected', 'interrupted'] },
          input: { type: 'object' },
          steps: { type: 'array', items: { $ref: '#/components/schemas/WorkflowStepState' } },
          currentStepIndex: { type: 'integer', nullable: true },
          currentStepExecutionId: { type: 'string' },
          pendingHumanTask: {
            type: 'object',
            properties: {
              stepIndex: { type: 'integer' },
              executionId: { type: 'string' },
              humanTaskStatus: { type: 'string', enum: ['pending', 'resolved'] },
            },
          },
          completedStepExecutionIds: { type: 'array', items: { type: 'string' } },
          createdAt: { type: 'string' },
          startedAt: { type: 'string' },
          updatedAt: { type: 'string' },
          completedAt: { type: 'string' },
          finalResult: { type: 'object', description: 'Present only when status is succeeded.' },
          rejection: { type: 'object', description: 'Present only when status is rejected.' },
          errorCode: { type: 'string' },
          errorMessage: { type: 'string' },
          provenance: {
            type: 'object',
            description:
              'compilationId/sourceId/sourceDigestSha256/workflowId plus per-step capability -> contract -> binding -> execution references.',
          },
        },
      },
    },
  },
} as const;
