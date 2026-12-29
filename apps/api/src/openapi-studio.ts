/**
 * OpenAPI paths for the Studio backend routes (members/roles, audit, settings, runtime status, notifications, inbox,
 * library, chat, workflow definitions, URL import). Hand-written like the rest of `openapi.ts` and spread into it;
 * `test/openapi-sync.test.ts` fails if a registered `/workspaces/...` route is missing here or a documented
 * permission is not a real workspace permission, so the document cannot silently drift from what is served.
 *
 * `x-xo-permission` is the workspace permission the route requires (see `workspace/permissions.ts`):
 *   read (any member) · author · publish · review · audit · manage. A member without it gets 403 and the attempt is
 *   written to the audit log; a caller who is not a member at all gets 404 (existence is not revealed).
 */

const str = { type: 'string' } as const;
const num01 = { type: 'number', minimum: 0, maximum: 1 };
const int = { type: 'integer' } as const;
const bool = { type: 'boolean' } as const;
const ts = { type: 'string', format: 'date-time' } as const;
const obj = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: 'object',
  properties,
  ...(required.length > 0 ? { required } : {}),
});
const arr = (items: unknown) => ({ type: 'array', items });
const pathParam = (name: string) => ({ name, in: 'path', required: true, schema: str });
const query = (name: string, description: string, schema: unknown = str) => ({ name, in: 'query', required: false, description, schema });
const WS = pathParam('workspaceId');
const body = (schema: unknown) => ({ required: true, content: { 'application/json': { schema } } });
const ok = (description: string, schema?: unknown) => ({
  description,
  ...(schema !== undefined ? { content: { 'application/json': { schema } } } : {}),
});

const R_401 = ok('Missing or invalid credentials');
const R_403 = ok(
  'The caller is a member but their role lacks the required permission. The attempt is recorded in the audit log as access.denied.',
);
const R_404_WS = ok('Workspace not found, or the caller is neither its owner nor a member (the two are deliberately indistinguishable)');
const R_400 = ok('Malformed or invalid request (the error message names the field)');
const R_412 = ok('A precondition failed (stated in the error message)');

const standard = (...extra: Array<[string, unknown]>) => ({ '401': R_401, '404': R_404_WS, ...Object.fromEntries(extra) });

const role = obj({ role: { type: 'string', enum: ['admin', 'publisher', 'reviewer', 'viewer'] } });
const member = obj({ identityId: str, role: role.properties.role, isOwner: bool, displayName: str, email: str, addedAt: ts }, [
  'identityId',
  'role',
  'isOwner',
]);
const modelChoice = obj({ provider: { type: 'string', enum: ['anthropic', 'openai', 'azure-openai', 'gemini', 'ollama'] }, model: str }, [
  'provider',
  'model',
]);
const auditEntry = obj(
  {
    seq: int,
    eventId: str,
    at: ts,
    workspaceId: str,
    event: str,
    result: { type: 'string', enum: ['succeeded', 'failed', 'denied', 'escalated', 'approved', 'rejected'] },
    actor: obj({ identityId: str, kind: { type: 'string', enum: ['user', 'service', 'system'] }, role: str, displayName: str }, [
      'identityId',
      'kind',
    ]),
    target: obj({ kind: str, id: str, label: str }, ['kind', 'id']),
    detail: { type: 'object', additionalProperties: true },
    prevHash: str,
    hash: str,
  },
  ['seq', 'eventId', 'at', 'event', 'result', 'actor', 'prevHash', 'hash'],
);
const chatMessage = obj(
  {
    messageId: str,
    role: { type: 'string', enum: ['user', 'assistant'] },
    content: str,
    at: ts,
    model: obj({ provider: str, model: str }),
    attachedXos: arr(str),
  },
  ['messageId', 'role', 'content', 'at'],
);
const nodeSchema = obj(
  {
    id: str,
    kind: { type: 'string', enum: ['trigger', 'compile', 'validate', 'capability', 'branch', 'human_review', 'action'] },
    label: str,
    position: {
      type: 'object',
      description:
        'Optional. Where the editor draws the node, in whole pixels (0-100000). Presentation only: it never affects validation or runs.',
      properties: { x: { type: 'integer', minimum: 0, maximum: 100000 }, y: { type: 'integer', minimum: 0, maximum: 100000 } },
      required: ['x', 'y'],
      additionalProperties: false,
    },
    config: {
      type: 'object',
      additionalProperties: true,
      description:
        'Validated per kind: trigger{type}, capability{packageName,capabilityId,memoryScope,compilationId?}, branch{metric:"confidence",threshold:0..1}, action{type}; compile/validate/human_review take none.',
    },
  },
  ['id', 'kind'],
);
const definitionInput = obj(
  {
    name: str,
    expectedRevision: { ...int, description: 'PUT only. A stale revision is refused with 412 and the newer draft is kept.' },
    nodes: arr(nodeSchema),
    edges: arr(
      obj(
        { from: str, to: str, when: { type: 'string', enum: ['gte', 'lt'], description: 'Required on both edges leaving a branch node.' } },
        ['from', 'to'],
      ),
    ),
  },
  ['name', 'nodes', 'edges'],
);
const draftPlan = obj({
  compilationId: str,
  path: arr(str),
  steps: arr(
    obj({
      nodeId: str,
      capabilityId: str,
      name: str,
      executionClass: { type: 'string', enum: ['deterministic_rule', 'human_in_the_loop'] },
      approved: bool,
    }),
  ),
  branches: arr(
    obj({
      nodeId: str,
      metric: { type: 'string', enum: ['confidence'] },
      basis: {
        type: 'string',
        enum: ['declared_contract_confidence'],
        description: "The upstream capability's compile-time contract confidence. Static; not measured per run.",
      },
      capabilityId: str,
      value: { type: 'number' },
      threshold: { type: 'number' },
      taken: { type: 'string', enum: ['gte', 'lt'] },
    }),
  ),
});
const analysis = obj({
  wellFormed: bool,
  runnable: {
    type: 'boolean',
    description:
      'True only when the draft is well formed, has no blockers, and its plan resolved against stored compilations: one manual trigger, capability steps from one succeeded compilation that each bind to an executable binding, an optional confidence branch, and human review only directly after a human-in-the-loop capability. Approval is checked when a run starts, not here (plan.steps[].approved shows it).',
  },
  plan: draftPlan,
  errors: arr(obj({ severity: str, nodeId: str, message: str })),
  blockers: arr(obj({ severity: str, nodeId: str, message: str })),
});

const testCaseExpected = obj(
  {
    status: { type: 'string', enum: ['succeeded', 'waiting_for_human', 'failed'] },
    output: {
      type: 'object',
      additionalProperties: true,
      description: 'Optional subset: every listed key/value must appear (recursively) in the recorded output.',
    },
  },
  ['status'],
);
const testCaseRun = obj(
  {
    runId: str,
    caseId: str,
    caseRevision: int,
    executionId: str,
    at: ts,
    ranBy: str,
    pass: { type: 'boolean', description: 'Decided by the platform from the persisted execution record; never supplied by a client.' },
    actual: obj({ status: str, output: {}, errorCode: str, errorMessage: str }, ['status']),
    mismatches: arr(str),
  },
  ['runId', 'caseId', 'caseRevision', 'executionId', 'at', 'ranBy', 'pass', 'actual', 'mismatches'],
);
const testCase = obj(
  {
    caseId: str,
    workspaceId: str,
    compilationId: str,
    capabilityId: str,
    name: str,
    input: { type: 'object', additionalProperties: true },
    expected: testCaseExpected,
    revision: int,
    createdAt: ts,
    createdBy: str,
    updatedAt: ts,
    updatedBy: str,
    lastRun: testCaseRun,
  },
  [
    'caseId',
    'workspaceId',
    'compilationId',
    'capabilityId',
    'name',
    'input',
    'expected',
    'revision',
    'createdAt',
    'createdBy',
    'updatedAt',
    'updatedBy',
  ],
);
const testCaseBody = obj(
  {
    name: str,
    input: { type: 'object', additionalProperties: true },
    expected: testCaseExpected,
    expectedRevision: { ...int, description: 'PUT only. A stale revision is refused with 412 and the newer case is kept.' },
  },
  ['name', 'expected'],
);
const TC = '/workspaces/{workspaceId}/compilations/{compilationId}/capabilities/{capabilityId}';
const tcParams = [WS, pathParam('compilationId'), pathParam('capabilityId')];
const tcNotFound = ['404', ok('Unknown compilation, capability or test case, or workspace not accessible')] as [string, unknown];

export const studioPaths = {
  '/regions': {
    get: {
      summary: 'Data-residency regions a workspace may declare',
      description:
        'A declaration vocabulary. Choosing a region records a requirement; the server does not prove or control where bytes are physically stored.',
      responses: { '200': ok('{ regions: { id, label }[] }'), '401': R_401 },
    },
  },

  '/workspaces/{workspaceId}/members': {
    get: {
      summary: 'List members, role counts and the role/permission table',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          'Owner (always admin) plus members, roleCounts, and the caller role and permissions',
          obj({
            members: arr(member),
            total: int,
            roleCounts: { type: 'object', additionalProperties: int },
            callerRole: str,
            callerPermissions: arr(str),
          }),
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Grant an identity access to the workspace',
      description:
        'Adds by identity id (there is no email invitation). Not allowed on personal workspaces. The owner is implicit and cannot be added or changed.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ identityId: str, role: role.properties.role, displayName: str, email: str }, ['identityId', 'role'])),
      responses: {
        '201': ok('{ member }'),
        '400': R_400,
        '403': R_403,
        '409': ok('That identity already has access'),
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/members/{identityId}': {
    patch: {
      summary: "Change a member's role",
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('identityId')],
      requestBody: body(obj({ role: role.properties.role }, ['role'])),
      responses: { '200': ok('{ member }'), '400': R_400, '403': R_403, '412': ok('The owner cannot be changed'), ...standard() },
    },
    delete: {
      summary: 'Remove a member (access ends immediately)',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('identityId')],
      responses: { '200': ok('{ removed }'), '403': R_403, '412': ok('The owner cannot be removed'), ...standard() },
    },
  },

  '/workspaces/{workspaceId}/audit/events': {
    get: {
      summary: 'Read the audit log, newest first',
      description:
        'Append-only and hash-chained. Entries never contain document text or chat text, and import URLs are recorded without query strings.',
      'x-xo-permission': 'audit',
      parameters: [
        WS,
        query('event', 'Filter by event type, e.g. source.uploaded, access.denied'),
        query('result', 'Filter by result', {
          type: 'string',
          enum: ['succeeded', 'failed', 'denied', 'escalated', 'approved', 'rejected'],
        }),
        query('actor', 'Filter by actor identity id'),
        query('since', 'ISO-8601 lower bound', ts),
        query('until', 'ISO-8601 upper bound', ts),
        query('limit', '1-500, default 50', int),
        query('before', 'Page: only entries with seq below this (use nextBefore from the previous page)', int),
      ],
      responses: {
        '200': ok('{ events, nextBefore? }', obj({ events: arr(auditEntry), nextBefore: int })),
        '400': R_400,
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/audit/verify': {
    get: {
      summary: 'Re-verify the audit hash chain',
      description:
        'Recomputes every hash and link, and also checks for an entry beyond the head pointer. Detects edited, removed, reordered or forged entries. It cannot detect a complete, internally consistent rewrite of the whole chain unless the head hash was recorded elsewhere.',
      'x-xo-permission': 'audit',
      parameters: [WS],
      responses: {
        '200': ok(
          'ok, entries, headHash, brokenAt? and the retention declaration',
          obj({
            ok: bool,
            entries: int,
            headHash: str,
            brokenAt: obj({
              seq: int,
              reason: {
                type: 'string',
                enum: [
                  'missing_entry',
                  'bad_hash',
                  'bad_link',
                  'bad_sequence',
                  'unreadable',
                  'anchor_truncated',
                  'anchor_mismatch',
                  'anchor_unreadable',
                  'anchor_purge_too_recent',
                  'anchor_unattested_purge',
                  'bad_purge',
                ],
              },
            }),
            purgedThroughSeq: int,
            anchoring: obj({ checked: int, highestAnchoredSeq: int }),
            retention: obj({ minimumDays: { type: 'integer', nullable: true }, deletionSupported: bool }),
          }),
        ),
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/audit/export': {
    get: {
      summary: 'Export an audit evidence pack (JSON) or the entries as CSV',
      description:
        'Evidence, not a certification: the pack includes the full log, a fresh integrity check, the access-control snapshot, declared residency and retention (null unless the operator set XO_API_AUDIT_RETENTION_DAYS), and notices stating the limits. CSV cells that start with = + - @ are neutralized against spreadsheet formula injection. The export itself is audited.',
      'x-xo-permission': 'manage',
      parameters: [WS, query('format', 'json (default) or csv', { type: 'string', enum: ['json', 'csv'] })],
      responses: { '200': ok('Attachment: JSON evidence pack or CSV'), '400': R_400, '403': R_403, ...standard() },
    },
  },

  '/workspaces/{workspaceId}/settings': {
    get: {
      summary: 'Workspace settings, plus what the server enforces vs merely records',
      description:
        'The `effect` block states, per section, whether the setting is enforced by this server. No credential is ever returned.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ settings, effect }'), ...standard() },
    },
    put: {
      summary: 'Update settings (partial patch)',
      description:
        'Unknown fields are rejected. Settings the deployment cannot honor are refused, not stored: a runtime location the deployment does not offer is 412; air-gapped mode with an off-box model is 412 (checked on the merged result, so field order does not matter). Air-gapped mode blocks URL import and off-box chat providers. requireSignedPackages makes registry publish and install refuse a package whose manifest has no signature entries — a presence check only; signature validity is not verified by this server. requireReadinessCertificate (PX-7) makes every workflow start present a current readiness certificate. Region updates the workspace record.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(
        obj({
          expectedRevision: int,
          runtime: obj({ location: { type: 'string', enum: ['this_computer', 'private_server', 'cloud'] } }),
          model: obj({ primary: { ...modelChoice, nullable: true }, fallback: { ...modelChoice, nullable: true } }),
          airGapped: bool,
          region: str,
          trust: obj({ requireSignedPackages: bool, requireReadinessCertificate: bool, requireAuthorAndReviewer: bool }),
          notifications: obj({ onEscalation: bool, onRunFailure: bool, onWorkflowComplete: bool }),
        }),
      ),
      responses: {
        '200': ok('{ settings, effect }'),
        '400': R_400,
        '403': R_403,
        '412': ok('Stale expectedRevision, an unavailable location, or an air-gapped conflict'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/runtime/status': {
    get: {
      summary: 'Runtime health, from a real runtime bootstrap',
      description:
        '"online" means this process answered and the workspace runtime bootstrapped; "degraded" means it bootstrapped with warnings; "offline" means bootstrap threw. Nothing more is claimed.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('status, location, mountedPackages, capabilityCount, warnings, model usability, airGapped, auditHead'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/notifications': {
    get: {
      summary: 'In-app notifications derived from the audit log',
      description:
        'Filtered by the notification settings. delivery is in_app_and_mail when this XO sends mail (U9: the same notifications also go by mail to the people they are for, at most one of each kind every ten minutes), else in_app. There is no push or webhook delivery.',
      'x-xo-permission': 'read',
      parameters: [WS, query('limit', '1-200, default 50', int)],
      responses: { '200': ok('{ notifications, unread, readThroughSeq, delivery }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/notifications/read': {
    post: {
      summary: 'Mark notifications read through a sequence number (per caller; only moves forward)',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ throughSeq: int }, ['throughSeq'])),
      responses: { '200': ok('{ readThroughSeq }'), '400': R_400, ...standard() },
    },
  },

  '/workspaces/{workspaceId}/inbox': {
    get: {
      summary: 'Human tasks awaiting review, or completed',
      description:
        'A view over existing execution records joined with capability name, confidence, source file name and workflow run. Fields without a source are omitted.',
      'x-xo-permission': 'read',
      parameters: [WS, query('state', 'needs_review or done', { type: 'string', enum: ['needs_review', 'done'] })],
      responses: { '200': ok('{ items, counts: { needsReview, done } }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/inbox/{executionId}': {
    get: {
      summary: 'Review detail: input, the runtime escalation record, capability evidence, trace and information requests',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('executionId')],
      responses: { '200': ok('Inbox item detail'), ...standard(['404', ok('Unknown task, or workspace not accessible')]) },
    },
  },
  '/workspaces/{workspaceId}/inbox/{executionId}/info-requests': {
    post: {
      summary: 'Ask for more information on a pending task',
      description: 'Records a question. It never resolves, rejects or otherwise changes the task. At most 10 unanswered requests per task.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('executionId')],
      requestBody: body(obj({ question: { type: 'string', maxLength: 2000 } }, ['question'])),
      responses: {
        '201': ok('InfoRequest'),
        '400': R_400,
        '403': R_403,
        '412': ok('The task is already resolved, or too many requests are open'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/inbox/{executionId}/info-requests/{requestId}/answer': {
    post: {
      summary: 'Answer an information request (once; answers are never overwritten)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('executionId'), pathParam('requestId')],
      requestBody: body(obj({ answer: { type: 'string', maxLength: 2000 } }, ['answer'])),
      responses: { '200': ok('InfoRequest'), '400': R_400, '403': R_403, '409': ok('Already answered'), ...standard() },
    },
  },

  '/workspaces/{workspaceId}/library': {
    get: {
      summary: 'Packages in this workspace registry, with installed state and recorded trust facts',
      description:
        'The catalog is this workspace only: there is no cross-organization marketplace, price or rating data. `trust` reports only what records say — whether signature entries are present (`signed`), never whether they are valid (`signaturesVerified` is always false: this server resolves no signer keys), whether benchmark runs exist, and the mean of the latest score per category. `independentlyVerified` is always false because benchmark runs do not record who ran them.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        query('q', 'Search text'),
        query('scope', 'all (default), installed, or mine', { type: 'string', enum: ['all', 'installed', 'mine'] }),
      ],
      responses: { '200': ok('{ items, counts: { all, installed, mine }, catalog: "workspace" }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/library/packages/{packageId}': {
    get: {
      summary: 'Package inspector: manifest summary, components, signers, benchmark runs and per-category scores',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('packageId')],
      responses: {
        '200': ok('Library item plus components, signatures, benchmarks, runs, installable, onYourModel, suiteRunning'),
        ...standard(['404', ok('Unknown package, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/library/packages/{packageId}/suite-runs': {
    get: {
      summary: 'This XO’s test suite runs on this workspace’s model, newest first, without the answers (X3)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('packageId')],
      responses: {
        '200': ok(
          '{ runs: [{ runId, status, startedAt, finishedAt, model, progress, complete, scored, withXo, alone, reproduced, why }] }',
        ),
        ...standard(['404', ok('Unknown package')]),
      },
    },
    post: {
      summary: 'Run this XO’s own test suite on the workspace’s model, with the XO and without it, before installing it (X3)',
      description:
        'Body `{ model? }`: one of the workspace’s selected models (`{ provider, model }`); its first reachable one when left out. Each task (at most `XO_SUITE_MAX_TASKS`, default 40, chosen the same way every time) is asked twice at temperature 0 through the governed path: alone, and with what the XO gives a model for it (its safety rules before and after). Answers are scored against the suite’s expected answers without a model. A task whose own words are in what the XO gave the model, or whose model call failed, is not scored and is listed with the reason. The run goes on in the background (202); a rerun on the same model and tasks says which answers it reproduced. 412 when no model is reachable, the XO cannot be opened, or its suite has no runnable task; 409 while a run of it is going.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('packageId')],
      requestBody: body(obj({ model: obj({ provider: str, model: str }, ['provider', 'model']) })),
      responses: {
        '202': ok('{ run, note }'),
        '400': R_400,
        '403': R_403,
        '409': ok('A run of this XO’s suite is going'),
        '412': R_412,
        ...standard(['404', ok('Unknown package')]),
      },
    },
  },
  '/workspaces/{workspaceId}/library/packages/{packageId}/suite-runs/{runId}': {
    get: {
      summary: 'One test suite run: every task, both answers and whether each was right, the scores, and what a rerun reproduced (X3)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('packageId'), pathParam('runId')],
      responses: { '200': ok('{ run }'), ...standard(['404', ok('Unknown package or run')]) },
    },
  },
  '/workspaces/{workspaceId}/library/starters': {
    get: {
      summary: 'The starter XOs a workspace can add from the Library, with their review status (X14)',
      description:
        'Answers `{ collections: [{ id, title, description, starters: [{ id, collection, name, version, title, domain, description, scope, limitations, review: { status, by, signedOff }, sources: [{ title, url? }], checklist (what a reviewer checks), knowledge: { count }, decision: { id, description, inputs }, judgment?, benchmark: { cases, categories }, packageId, inRegistry, installedVersions, installed }] }], unavailable: [{ id, why }] }`. A starter is drafted from public rules and is not signed off until a practising professional signs it (`review.signedOff`); `unavailable` lists any starter folder that could not be read, and why.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ collections, unavailable }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/library/starters/{collection}/{name}': {
    post: {
      summary: 'Put a starter XO into this workspace registry, ready to install (X14)',
      description:
        'Builds the starter into an ordinary `.xo` package (the same files always give the same package id) and publishes it under the instance trust policy and the workspace signing settings, keeping its archive for install. Install it with `POST /workspaces/{workspaceId}/library/installs`, where an author-and-reviewer policy applies as to any package. Answers 201 `{ package, starter, alreadyInRegistry: false, trust }`, or 200 with `alreadyInRegistry: true` when it is already there. Refused (412) when the workspace or the server takes only signed packages and the starter carries no signature yet. Audited as xo.published.',
      'x-xo-permission': 'publish',
      parameters: [WS, pathParam('collection'), pathParam('name')],
      responses: {
        '201': ok('{ package, starter, alreadyInRegistry, trust }'),
        '200': ok('Already in the registry'),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such starter, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts': {
    get: {
      summary: 'XOs being written in Studio, with whether each is ready, how its examples fare and who has signed (X1)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ drafts: [{ draftId, revision, name, version, title, updatedAt, updatedBy, ready, problems, examples: { total, passing }, signed: { author, reviewer }, published? }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Start writing an XO: blank, or from a starter XO (X1)',
      description:
        'Body `{ title, name? }` for a blank draft (one fact, one check, two outcomes, so it runs at once), or `{ from: { starter: "<collection>/<name>" } }` to start from a starter: its knowledge, decision, safety rules and test cases, under your name. The author is the caller (`creatorDid`). Answers 201 `{ draft: { draftId, revision, createdAt, createdBy, updatedAt, updatedBy, identity: { name, version, title, domain, description, scope, limitations, creatorDid, sources }, knowledge: [{ id, label, text, source }], tree (the executable decision-tree form: id, description, inputs, start, nodes), safety: [{ id, when, action: block | warn, message }], examples: [{ id, input, expected, explanation? }], signatures (over the current content only), published? }, check: { problems: [{ where, message }], examples: [{ id, passed, got?, why?, blockedBy? }], words: { steps, safety }, packageId?, ready } }`. Audited as xo_draft.created.',
      'x-xo-permission': 'author',
      parameters: [WS],
      responses: { '201': ok('{ draft, check }'), '403': R_403, ...standard(['404', ok('No such starter')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}': {
    get: {
      summary: 'One draft, with what it still needs before it can be signed and published, its examples run, and each check in words (X1)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '200': ok(
          '{ draft: { draftId, revision, createdAt, createdBy, updatedAt, updatedBy, identity: { name, version, title, domain, description, scope, limitations, creatorDid, sources }, knowledge: [{ id, label, text, source }], tree (the executable decision-tree form: id, description, inputs, start, nodes), safety: [{ id, when, action: block | warn, message }], examples: [{ id, input, expected, explanation? }], signatures (over the current content only), published? }, check: { problems: [{ where, message }], examples: [{ id, passed, got?, why?, blockedBy? }], words: { steps, safety }, packageId?, ready } }',
        ),
        ...standard(['404', ok('No such draft')]),
      },
    },
    put: {
      summary: 'Save a draft (X1)',
      description:
        'Body `{ expectedRevision, identity, knowledge, tree, safety, examples }`. A stale `expectedRevision` is refused with 412 and the newer draft is kept. Every condition is the safe expression language of decision trees; an example expecting `not decided` passes when a fact it leaves out is one the decision needs. New content drops the signatures, which were over the old. Who wrote it does not change. Audited as xo_draft.saved.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ draft, check }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such draft')]) },
    },
    delete: {
      summary: 'Delete a draft (X1); what was published from it stays published',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ deleted }'), '403': R_403, ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/preview': {
    post: {
      summary: 'Run a draft on sample rows: each outcome, each check in words, and what its safety rules block or warn (X1)',
      description:
        'Body `{ rows: [{ <fact>: value }] }` or `{ csv: "header naming the facts\\nrows…" }`, and optionally `content` (the draft as it is on screen, unsaved; nothing is stored). Yes/no and amounts as people write them ("yes", "1,200"). At most 500 rows. Answers `{ rows: [{ row, facts, ok, outcome?, output?, steps: [{ words, held, rests? }], blocked?, warned?, problem? }], summary: { rows, decided, blocked, outcomes } }`.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ rows, summary }'), ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/signing': {
    get: {
      summary: 'What to sign, and who has signed (X1)',
      description:
        'When the draft is ready, answers `{ ready: true, packageId, signable (base64: the manifest without signatures, which a signer signs with Ed25519 in their own browser), author, signatures: [{ signerDid, role, packageId, by, at }], you: { signerDid, keys, inForce, canSignAs } }`; otherwise `{ ready: false, problems }`. The server never holds a private key.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ ready, … }'), ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/signatures': {
    post: {
      summary: 'Sign a draft as its author or as its reviewer (X1)',
      description:
        'Body `{ role: creator | reviewer, packageId, signature }`. The signature must verify, over the current content, under one of the caller’s keys registered here and in force now. Its author signs as `creator` (author role); a different person signs as `reviewer` (review permission). A signature for content since changed is refused (412). Audited as xo_draft.signed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '200': ok('{ draft, check }'),
        '400': ok('The signature does not verify'),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such draft')]),
      },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/publish': {
    post: {
      summary: 'Publish a draft to this workspace’s registry, with its signatures (X1)',
      description:
        'Builds the draft into an ordinary `.xo` package (the same reader and builder as a starter XO: the same content always gives the same package id) and publishes it under the instance trust policy and the workspace signing settings; install it with `POST /workspaces/{workspaceId}/library/installs`. Refused (412) when the draft is not ready or the workspace needs signatures it lacks; (409) when this name and version are already published with other content (raise the version). Answers 201, or 200 when that exact package is already there. Audited as xo.published.',
      'x-xo-permission': 'publish',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '201': ok('{ package, alreadyInRegistry, draft, check }'),
        '200': ok('Already in the registry'),
        '403': R_403,
        '409': ok('This name and version are published with other content'),
        '412': R_412,
        ...standard(['404', ok('No such draft')]),
      },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/interview': {
    get: {
      summary: 'Where an expert interview stands: the case waiting, the decision so far in words, and its check on fresh cases (K11)',
      description:
        'Answers `{ started: false }` before it starts, otherwise `{ started, state: { draftId, revision, question, outcomes, facts: [{ name, label, kind: number | boolean | choice, points?, values? }], cases: [{ caseId, facts, phase: learning | check, answer?, predicted? (only once answered), confirms? }], answeringSeconds }, next?: { caseId, facts, words, phase, confirming?: { said, usual } }, progress: { asked, answered, skipped, minutes }, tree?: { words: [{ text, depth }], checks, conflicting }, check?: { asked, answered, agreed, agreement, disagreements } }`. XO’s own answer to a check case is not in the answer until the expert has given theirs.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ started, … }'), ...standard(['404', ok('No such draft')]) },
    },
    put: {
      summary: 'Start an expert interview: what the decision answers, and what the expert looks at (K11)',
      description:
        'Body `{ question, outcomes: [2..12], facts: [{ name, label, kind: number | boolean | choice, points? (number: the values that make a difference), values? (choice) }], restart?, expectedRevision? }`. Asks the first case at once. Changing the outcomes or facts after cases are answered needs `restart: true` (412 otherwise). Audited as xo_interview.started.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('As GET'), '403': R_403, '412': R_412, ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/interview/answers': {
    post: {
      summary: 'The expert’s answer to the case in front of them (K11)',
      description:
        'Body `{ caseId, answer }`: one of the outcomes, or `skip`. Then the next case: the one least like any asked so far. A learning answer that goes against at least three agreeing answers about cases like it is asked once more (`next.confirming`); the second answer stands.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '200': ok('As GET'),
        '400': ok('Not one of the outcomes'),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such draft or question')]),
      },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/interview/check': {
    post: {
      summary: 'Fresh cases to check the decision on, answered by the expert without seeing XO’s answer (K11)',
      description:
        'Body `{ count? }` (1 to 100, default 50). Each fact is drawn over its whole range, never a case asked before. `check.agreement` is the share the decision matched.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('As GET'), '403': R_403, '412': R_412, ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/interview/apply': {
    post: {
      summary: 'Put the interview’s decision into the draft, with every answer as a worked example (K11)',
      description:
        'Body `{ expectedRevision }` (the draft’s). Replaces the draft’s decision with the simplest tree that agrees with the expert’s answers, its facts as the decision’s inputs; adds a piece of knowledge (INTERVIEW) saying where it came from; adds each answer as an example. Drops signatures. Audited as xo_interview.applied.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      responses: { '200': ok('{ draft, check }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such draft')]) },
    },
  },
  '/workspaces/{workspaceId}/work-signals': {
    get: {
      summary:
        'What XO noticed in the team’s mail and calendars: recurring work, parties, deadlines and commitments, each with its quoted source (K2)',
      description:
        'Query `status?` (proposed, accepted or dismissed). Answers `{ scannedAt?, window?: { from, to }, read?: { messages, events, skipped }, ownDomains, signals: [{ signalId, kind: recurring | party | deadline | commitment, statement, details, evidence: [{ sourceId, filename, quote, at? }], status, firstSeen, decidedBy?, decidedAt?, note? }] }`. Nothing here has been acted on: a proposal is only knowledge once a person accepts it.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        { name: 'status', in: 'query', required: false, schema: { type: 'string', enum: ['proposed', 'accepted', 'dismissed'] } },
      ],
      responses: { '200': ok('{ signals, … }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/work-signals/scan': {
    post: {
      summary: 'Read the mail and calendar events held as sources for a window and propose what they show about the work (K2)',
      description:
        'Body `{ from?, to?, ownAddresses? }` (dates YYYY-MM-DD; default the 31 days to today; at most 400 days). Reads messages (`.eml`, `.msg`) and calendar events (`.ics`) already in the workspace sources — from connected mailboxes and calendars, which read only, or uploaded — and proposes recurring tasks (repeating events and messages that arrive on a cadence), parties (organisations by mail domain), deadlines and the team’s own commitments, each quoted. Who the team is comes from its connected mailboxes and calendars plus `ownAddresses`. Sends nothing, starts nothing and changes no knowledge. A rescan keeps every decision already made; a dismissed proposal does not come back. Audited as work_signals.scanned (counts only).',
      'x-xo-permission': 'author',
      parameters: [WS],
      responses: { '200': ok('As GET'), '403': R_403, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/work-signals/{signalId}/decision': {
    post: {
      summary: 'Accept, dismiss or reopen one proposal (K2)',
      description:
        'Body `{ decision: accept | dismiss | reopen, note? }` (note at most 500 characters). Records who decided and when. Accepting starts nothing: a workflow for a recurring task is made through the ordinary design, preview and approval. Audited as work_signals.decided.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('signalId')],
      responses: { '200': ok('{ signal }'), '403': R_403, ...standard(['404', ok('No such proposal')]) },
    },
  },
  '/workspaces/{workspaceId}/library/installs': {
    get: {
      summary: 'Installed packages',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ installs }'), ...standard() },
    },
    post: {
      summary: 'Install a package from this workspace registry',
      description:
        'Uses the archive retained at publish time and re-checks its merkle root against the registry record. Refused (412) when requireSignedPackages is on and the manifest has no signature entries (presence only, not validity), or when the archive was not retained (published before archives were kept — re-publish).',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ packageId: str, force: bool }, ['packageId'])),
      responses: {
        '201': ok('Installed package record'),
        '400': R_400,
        '403': R_403,
        '409': ok('Already installed'),
        '412': R_412,
        ...standard(['404', ok('Unknown package, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/signing-keys': {
    get: {
      summary: 'The keys of the people who author and review XOs here, and whether each is in force (X12)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ delayHours, keys: [{ keyId, signerDid, notBefore, status, inForce, … }] }'), ...standard() },
    },
    post: {
      summary: 'Register an Ed25519 public key for signing XOs (X12)',
      description:
        'Body `{ publicKeyPem, signerDid?, comment? }`. Without `signerDid`, the key is the caller’s own: an author or a reviewer registers their own (X1: a reviewer signs what they review); a key for another signer needs the manage role. A signer’s first key is in force at once; a further key only after `XO_SIGNING_KEY_DELAY_HOURS` (default 72).',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ publicKeyPem: str, signerDid: str, comment: str }, ['publicKeyPem'])),
      responses: { '201': ok('{ key }'), '400': R_400, '403': R_403, '409': ok('Already registered'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/signing-keys/{keyId}': {
    delete: {
      summary: 'Revoke a signing key at once: every XO it signed stops being usable where author and reviewer are required (X12)',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('keyId')],
      responses: { '200': ok('{ key }'), '403': R_403, ...standard(['404', ok('No such key')]) },
    },
  },
  '/workspaces/{workspaceId}/library/packages/{packageId}/signing': {
    get: {
      summary: 'Whether a package carries its author’s and a different reviewer’s signatures under this workspace’s keys, now (X12)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('packageId')],
      responses: { '200': ok('{ acceptable, author?, reviewer?, reasons }'), ...standard(['404', ok('Unknown package')]) },
    },
  },
  '/workspaces/{workspaceId}/library/installs/preview': {
    post: {
      summary: 'Before installing a new version: what it changes for each workflow that decides with an earlier one (X10)',
      description:
        'For every workflow built from a goal that uses the package at another version: whether the new version can stand in (the decision is still there, asks for nothing the workflow does not give, still answers every column the workflow uses), and a dry run of up to 100 recent rows on both versions with every changed decision. Installing changes nothing for those workflows; each keeps its version until a person upgrades it.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ packageId: str }, ['packageId'])),
      responses: {
        '200': ok('{ package, installed, workflows, onYourModel, note }'),
        '400': R_400,
        ...standard(['404', ok('Unknown package')]),
      },
    },
  },
  '/workspaces/{workspaceId}/library/installs/{name}/{version}': {
    delete: {
      summary: 'Uninstall a package',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('name'), pathParam('version')],
      responses: { '200': ok('{ uninstalled }'), '403': R_403, ...standard(['404', ok('Not installed, or workspace not accessible')]) },
    },
  },

  '/workspaces/{workspaceId}/sources/import': {
    post: {
      summary: 'Import a source document from a link',
      description:
        'https only, default port, no credentials in the URL. The host is resolved by the server and every address must be public (loopback, private, link-local, metadata and IPv6-embedded private ranges are refused); the connection goes to the vetted address; redirects (max 3) are re-validated per hop; size is capped at 32 MB and time at 15 s idle / 30 s total. Disabled (412) in air-gapped mode. The stored origin and the audit entry keep host and path only — never the query string.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ url: str, filename: str }, ['url'])),
      responses: {
        '201': ok('SourceRecord (origin.kind = "url")'),
        '400': R_400,
        '403': R_403,
        '412': ok('Air-gapped mode is on'),
        '502': ok('The link could not be downloaded'),
        ...standard(),
      },
    },
  },

  '/workspaces/{workspaceId}/chats': {
    get: {
      deprecated: true,
      'x-xo-deprecation':
        'ADR 0013: cnv_ conversations (…/intelligence/conversations) are canonical; cht_ threads get no new features and no workflow may link to one.',
      summary: "List the caller's chats (chats are private to their creator)",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ threads }'), ...standard() },
    },
    post: {
      deprecated: true,
      'x-xo-deprecation':
        'ADR 0013: cnv_ conversations (…/intelligence/conversations) are canonical; cht_ threads get no new features and no workflow may link to one.',
      summary: 'Create a chat',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: { required: false, content: { 'application/json': { schema: obj({ title: { type: 'string', maxLength: 120 } }) } } },
      responses: { '201': ok('Thread summary'), '400': R_400, '412': ok('Chat limit reached'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/chats/{threadId}': {
    get: {
      deprecated: true,
      'x-xo-deprecation':
        'ADR 0013: cnv_ conversations (…/intelligence/conversations) are canonical; cht_ threads get no new features and no workflow may link to one.',
      summary: 'Get a chat with its messages',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('threadId')],
      responses: {
        '200': ok('Thread', obj({ threadId: str, title: str, messages: arr(chatMessage) })),
        ...standard(['404', ok("No such chat for this caller (another member's chat looks the same)")]),
      },
    },
    delete: {
      deprecated: true,
      'x-xo-deprecation':
        'ADR 0013: cnv_ conversations (…/intelligence/conversations) are canonical; cht_ threads get no new features and no workflow may link to one.',
      summary: 'Delete a chat',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('threadId')],
      responses: { '200': ok('{ deleted }'), ...standard(['404', ok('No such chat for this caller')]) },
    },
  },
  '/workspaces/{workspaceId}/chats/{threadId}/messages': {
    post: {
      deprecated: true,
      'x-xo-deprecation':
        'ADR 0013: cnv_ conversations (…/intelligence/conversations) are canonical; cht_ threads get no new features and no workflow may link to one.',
      summary: 'Send a message and receive the model reply',
      description:
        'The reply comes from the workspace model (Settings), falling back to the fallback model; credentials are server-side only and never accepted from the client. Chat is a conversation, not an agent: it cannot compile, run or approve anything. Attached installed XOs and documents are given to the model as reference data. ADR 0087: a hosted model is reached only as a typed request (residency masked_hosted, provider contracted), with every protected value replaced by a placeholder and restored in the reply. Nothing is saved if the model call fails. The audit entry records sizes and provider, never text.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('threadId')],
      requestBody: body(
        obj(
          {
            content: { type: 'string', maxLength: 8000 },
            attach: { ...arr(str), maxItems: 5, description: 'Names of installed XOs' },
            documents: {
              ...arr(str),
              maxItems: 3,
              description: 'ADR 0087: ids of uploaded sources whose text the model reads with this message',
            },
          },
          ['content'],
        ),
      ),
      responses: {
        '201': ok('{ threadId, title, userMessage, assistantMessage }'),
        '400': R_400,
        '412': ok('No model selected, no server-side credentials for it, or air-gapped mode forbids it'),
        '502': ok('Every configured model failed; nothing was saved'),
        ...standard(['404', ok('No such chat for this caller')]),
      },
    },
  },

  // ---- S1-3b: the Ask box. One request, one typed answer; it starts, approves and changes nothing.
  '/workspaces/{workspaceId}/ask/stream': {
    post: {
      summary:
        'Ask, answered as server-sent events: each step as it happens (`event: step`), then the answer (`event: answer`) or `event: error` (A1)',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ text: str, context: obj({}) }, ['text'])),
      responses: {
        '200': ok('text/event-stream: step events { kind, text, at }, then { answer, provenance } or { status, error }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/ask': {
    post: {
      summary:
        'Ask XO from any screen: one typed answer (answer, show, analyse, start, navigate, compose, clarify, mean, waiting, menu, plug, ways, going, did or cannot)',
      description:
        'The request is free text plus where the person is (place, and the workflow, run or document on screen). A model chooses the kind of request; the server checks every id and permission it names and builds the answer. A "start" answer is a prepared start for a person to confirm through the normal gated routes (readiness certificate, approvals, effect authorisation): nothing is started here. "analyse" reads one uploaded document (the same compilation as …/sources/{sourceId}/compile) and needs the author permission. The audit entry records the kind of answer and counts, never the text typed or the reply. A reviewer or viewer is never offered what they could not do. "clarify" (ADR 0087) asks one short question with two to four choices when the request could mean different things. ADR 0131: a question about the rows of the workspace’s files is answered with a picture XO works out itself ("show"), with no model needed; "mean" asks once what a word means here. ADR 0132: "waiting" holds what waits for the caller, "menu" everything XO does. ADR 0130: "plug" names the host of an app whose address was given; the address itself is not kept. ADR 0133: "ways" is what the caller wants, in parts they can change, with the ways to it tried on today’s rows, best first; it is given to a caller who may set work up. ADR 0135: "going" asks Studio to show what is kept going, "did" holds what XO finished in a month. ADR 0139: with a CSV or Excel file in `documents`, "job" is work on its rows, as steps the caller can switch off; without `text` the file is looked at, and what could be put right is shown; what follows in the same conversation goes on from there. ADR 0144: with PDFs, scans or photos alone in `documents`, up to 40 of them, "papers" is a table with a row for each, made on the server without a model; without `text` XO suggests the columns, and what follows in the conversation changes them. ADR 0146: "gather" is something wanted from people: who lacks it, their page and the letter, before anybody is asked; "gathering" is how far the people who were asked are. ADR 0148: "placing" is a plan of who goes where and when, worked out by a program, or what a sentence did to the plan the conversation is about.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            text: { type: 'string', maxLength: 2000 },
            conversationId: { type: 'string', description: "One of the caller's own saved conversations: an answer is saved in it." },
            attach: { ...arr(str), maxItems: 5, description: 'Names of installed XOs to focus an answer on' },
            documents: {
              ...arr(str),
              maxItems: 40,
              description:
                'ADR 0087: ids of uploaded sources the question is about, up to three; needs text, unless one is a list (ADR 0139). PDFs, scans and photos that become a table may be 40 (ADR 0144)',
            },
            view: { type: 'object', additionalProperties: true, description: 'ADR 0131: a picture that was pointed at; it is the answer' },
            meaning: { type: 'object', additionalProperties: true, description: 'ADR 0131: { word, means } for this question alone' },
            timezone: { type: 'string', description: 'ADR 0133: an IANA zone, for "every Monday"; UTC when absent' },
            before: {
              type: 'object',
              additionalProperties: true,
              description: 'ADR 0131: the view on the screen, which the words may change',
            },
            context: obj(
              {
                place: { type: 'string', enum: ['home', 'inbox', 'work', 'sources', 'knowledge', 'activity', 'settings'] },
                workflowId: str,
                runId: str,
                documentId: str,
              },
              ['place'],
            ),
          },
          ['context'],
        ),
      ),
      responses: {
        '200': ok(
          '{ answer, provenance } where answer.kind is answer, show, analyse, start, navigate, compose, clarify, mean, waiting, menu, plug, ways, going, did, draft, job, papers, gather, gathering, placing or cannot; provenance (A3): the models that answered and how each was reached, protected values masked, the knowledge cited (documents, XO packs, rules), installed XO versions and organisation rules in force',
        ),
        '400': R_400,
        ...standard(['404', ok('No such workspace, or no such document in this workspace')]),
      },
    },
  },

  // ---- S1-9: invitation links. A secret shown once, works once, grants at most the role it was made for (never admin).
  '/workspaces/{workspaceId}/invitations': {
    post: {
      summary: 'Make an invitation: a link for a role, or one addressed to an email',
      description:
        "Body { role } where role is publisher, reviewer or viewer (an admin is added by identity). Needs the manage permission and a recent sign-in. The answer carries the link's token ONCE; only a hash of its secret is kept, inside this workspace's own state. It expires after 7 days and works once. Without email, no address is stored or sent: delivery is the inviter handing the link over. With { email }, no token is returned; a person whose sign-in verified that address accepts or declines at /me/invitations, and the answer is { invitation, emailed } (emailed is false when this instance cannot send mail). Audit records the invitation id and the role, never the token.",
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ role: str, email: str }, ['role'])),
      responses: { '201': ok('{ invitation, token } or { invitation, emailed }'), '400': R_400, '403': R_403, '412': R_412, ...standard() },
    },
    get: {
      summary: 'List invitations (pending, used, taken back, expired). Never the token.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      responses: { '200': ok('{ invitations }'), '403': R_403, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/invitations/{invitationId}': {
    delete: {
      summary: 'Take back an open invitation',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('invitationId')],
      responses: { '200': ok('{ invitation }'), '403': R_403, '412': R_412, ...standard() },
    },
  },

  // ---- XO Customer Chat (intelligence): one conversation, no modes — ASK, DECIDE, DO and LEARN are inferred per message.
  '/workspaces/{workspaceId}/intelligence/conversations': {
    get: {
      summary: "List the caller's intelligence conversations (private to their creator)",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ conversations }'), ...standard() },
    },
    post: {
      summary: 'Start an intelligence conversation',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: { required: false, content: { 'application/json': { schema: obj({ title: { type: 'string', maxLength: 120 } }) } } },
      responses: { '201': ok('Conversation summary'), '400': R_400, '412': ok('Conversation limit reached'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/intelligence/conversations/{conversationId}': {
    get: {
      summary: 'Get a conversation with its messages (assistant messages carry the structured turn result)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('conversationId')],
      responses: { '200': ok('Conversation'), ...standard(['404', ok('No such conversation for this caller')]) },
    },
    delete: {
      summary: 'Delete a conversation',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('conversationId')],
      responses: { '200': ok('{ deleted }'), ...standard(['404', ok('No such conversation for this caller')]) },
    },
  },
  '/workspaces/{workspaceId}/intelligence/conversations/{conversationId}/turns': {
    post: {
      summary: 'Send a message; XO works out whether it is an ASK, DECIDE, DO or LEARN and responds',
      description:
        'ASK answers only from evidence the knowledge source returns for the caller (until C6 is connected: the knowledge graphs and capabilities of XOs installed in the workspace), with verified citations, stated contradictions and gaps, and a confidence level; with no evidence (or no knowledge source connected) the model is not asked to answer. DECIDE returns options, consequences, risks and an advisory recommendation, dropped if it cites nothing. DO proposes one capability the caller is authorized to use, with validated inputs, and NEVER runs it (status \"proposed\", requiresApproval true). LEARN files a correction, outcome or feedback for authorized review (status pending_review) and never edits knowledge. The model comes from workspace Settings (primary, then fallback); credentials are server-side only. Nothing is saved if every model fails. The audit entry records route, confidence, counts and cost — never text.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('conversationId')],
      requestBody: body(
        obj(
          {
            message: { type: 'string', maxLength: 8000 },
            attach: { ...arr(str), maxItems: 5, description: 'Names of installed XOs to restrict knowledge to' },
            documents: {
              ...arr(str),
              maxItems: 3,
              description: 'ADR 0087: ids of uploaded sources; the turn is answered from them (not grounded in approved knowledge)',
            },
          },
          ['message'],
        ),
      ),
      responses: {
        '201': ok('{ conversationId, title, userMessage, assistantMessage } — assistantMessage.result is the TurnResult'),
        '400': R_400,
        '412': ok('No model selected, no server-side credentials for it, or air-gapped mode forbids it'),
        '502': ok('Every configured model failed; nothing was saved'),
        ...standard(['404', ok('No such conversation for this caller')]),
      },
    },
  },
  '/workspaces/{workspaceId}/intelligence/conversations/{conversationId}/messages/{messageId}/feedback': {
    post: {
      summary: 'Rate an assistant message (LEARN)',
      description: 'Recorded as a feedback claim awaiting review (status pending_review). It does not change any answer.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('conversationId'), pathParam('messageId')],
      requestBody: body(
        obj({ rating: { type: 'string', enum: ['helpful', 'unhelpful'] }, comment: { type: 'string', maxLength: 2000 } }, ['rating']),
      ),
      responses: {
        '201': ok('{ eventId, status }'),
        '400': R_400,
        ...standard(['404', ok('No such conversation or message for this caller')]),
      },
    },
  },

  '/workspaces/{workspaceId}/compilations/{compilationId}/capabilities/{capabilityId}/preview': {
    post: {
      summary: 'Validate / Preview a capability (no execution)',
      description:
        'The no-effect half of the Create XO test policy. Rebuilds the contract and resolves the binding from the stored compiled graph, validates the supplied input against the declared schema, and describes what a real run would do. Never executes the capability, writes an execution record or opens a human task, and is allowed on an unapproved capability. `testRunAllowed` and `blockers` say whether a real Test Run would currently be permitted. A Test Run is the ordinary POST /workspaces/{workspaceId}/executions: same approval gate, same authorization, same audit entry — there is no second execution path. A passing preview does not prove the real run will succeed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('compilationId'), pathParam('capabilityId')],
      requestBody: {
        required: false,
        content: { 'application/json': { schema: obj({ input: { description: 'The input to check; defaults to {}' } }) } },
      },
      responses: {
        '200': ok(
          '{ previewOnly: true, approved, testRunAllowed, blockers, preview }',
          obj({ previewOnly: { type: 'boolean', enum: [true] }, approved: bool, testRunAllowed: bool, blockers: arr(str) }),
        ),
        '403': R_403,
        ...standard(['404', ok('Unknown compilation or capability, or workspace not accessible')]),
      },
    },
  },

  '/workspaces/{workspaceId}/workflow-definitions': {
    get: {
      summary: 'List saved workflow drafts',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ definitions }'), ...standard() },
    },
    post: {
      summary: 'Save a new workflow draft',
      description:
        'Stores what the editor drew. A draft with structural errors can be saved; it is reported in `analysis`. Saving does NOT imply the workflow can run — see the run route.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(definitionInput),
      responses: {
        '201': ok('Definition with analysis', obj({ definitionId: str, revision: int, analysis })),
        '400': R_400,
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-definitions/validate': {
    post: {
      summary: 'Validate a graph without saving it',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(definitionInput),
      responses: { '200': ok('Analysis', analysis), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/workflow-definitions/{definitionId}': {
    get: {
      summary: 'Load a workflow draft with its analysis',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('definitionId')],
      responses: { '200': ok('Definition with analysis'), ...standard(['404', ok('Unknown definition, or workspace not accessible')]) },
    },
    put: {
      summary: 'Replace a workflow draft (Save)',
      description: 'Guarded by expectedRevision: a stale editor receives 412 and the newer draft is preserved.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('definitionId')],
      requestBody: body(definitionInput),
      responses: {
        '200': ok('Definition with analysis'),
        '400': R_400,
        '403': R_403,
        '412': ok('Stale expectedRevision'),
        ...standard(['404', ok('Unknown definition, or workspace not accessible')]),
      },
    },
    delete: {
      summary: 'Delete a workflow draft',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('definitionId')],
      responses: { '200': ok('{ deleted }'), '403': R_403, ...standard(['404', ok('Unknown definition, or workspace not accessible')]) },
    },
  },
  '/workspaces/{workspaceId}/workflow-definitions/node-kinds': {
    get: {
      summary: 'Which workflow node kinds this server can run',
      description:
        "The platform's own statement of what has a real executor, per node kind and, where kinds have types (trigger, action) or memory scopes (capability), per variant, with the reason for each that cannot run. The editor offers only what this reports as supported.",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ kinds }',
          obj({
            kinds: arr(
              obj(
                {
                  kind: str,
                  supported: bool,
                  reason: str,
                  note: str,
                  variants: arr(obj({ value: str, supported: bool, reason: str }, ['value', 'supported'])),
                },
                ['kind', 'supported'],
              ),
            ),
          }),
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-definitions/{definitionId}/run': {
    post: {
      summary: 'Removed: run a saved workflow draft (composed runner)',
      deprecated: true,
      description:
        'ADR 0052: the composed-workflow runner was removed. Always 410 XO_COMPOSED_RUNNER_REMOVED, with context.replacement naming the Workflow entity routes. Nothing is started.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('definitionId')],
      responses: { '410': { description: 'XO_COMPOSED_RUNNER_REMOVED' }, ...standard(['403', R_403]) },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls': {
    get: {
      summary: "Read every workflow's controls and the workspace pause switch",
      description:
        "One call for the Workflows page. `paused` is the workspace-wide switch. Each deployment reports the workflow's mode (draft | live | paused), how it may start (manual always; webhook on/off; an optional every-N-minutes schedule), its daily limit and how many runs have started today (UTC), who signed off which version and whether that sign-off is still current, the readiness list (rules approved, runnable, signed off, a limit set) with a plain sentence each, and whether it may go live. A workflow stored in the removed practice mode reads as draft. Nothing secret is returned. A workflow never touched has the defaults (draft, no triggers, no limit).",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('Workspace pause state and one deployment per workflow'), ...standard(['403', R_403]) },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/pause': {
    post: {
      summary: 'Pause everything in the workspace (the kill switch)',
      description:
        'While paused, no workflow can start by any route (manual, webhook, schedule, or a saved draft); runs already waiting for a person can still be decided. Body (optional): { reason } up to 200 characters. Reversible with POST .../resume. Audited as workflows.paused.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ reason: str })),
      responses: { '200': ok('The new pause state'), '400': R_400, ...standard(['403', R_403]) },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/resume': {
    post: {
      summary: 'Resume after a workspace-wide pause',
      description: 'Lifts the workspace-wide pause. Workflows that were individually paused stay paused. Audited as workflows.resumed.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      responses: { '200': ok('The new pause state'), ...standard(['403', R_403]) },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/workflows/{workflowId}/mode': {
    post: {
      summary: 'Move a workflow between draft, live and paused',
      description:
        'Body: { compilationId, mode }. Moving to live needs every rule approved, a runnable workflow, the current version signed off and a daily limit set, and the caller must hold publish (author is enough for every other mode). Refused with 412 and the missing items in plain words otherwise. Pausing remembers the earlier mode. mode "shadow" (practice) was removed by ADR 0052 and is 400 naming the batch preview. Audited as workflow.mode_changed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('workflowId')],
      requestBody: body(
        obj({ compilationId: str, mode: { type: 'string', enum: ['draft', 'live', 'paused'] } }, ['compilationId', 'mode']),
      ),
      responses: {
        '200': ok("The workflow's controls"),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('Unknown workflow, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/workflows/{workflowId}/limits': {
    put: {
      summary: "Set or remove a workflow's daily run limit",
      description:
        'Body: { compilationId, dailyRunCap } where dailyRunCap is a whole number from 1 to 100000, or null to remove the limit. Counts every run started today (UTC), practice runs included, by any route. A start over the limit is refused with 412 (reason daily_cap_reached). Audited as workflow.limits_changed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('workflowId')],
      requestBody: body(
        obj({ compilationId: str, dailyRunCap: { type: ['integer', 'null'], minimum: 1, maximum: 100000 } }, [
          'compilationId',
          'dailyRunCap',
        ]),
      ),
      responses: {
        '200': ok("The workflow's controls"),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('Unknown workflow, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/workflows/{workflowId}/triggers': {
    put: {
      summary: "Switch a workflow's webhook and schedule triggers on or off",
      description:
        'Body: { compilationId, webhook?, schedule? } where schedule is null (off) or { everyMinutes, input? } with everyMinutes from 5 to 10080 and input a JSON object up to 8 KB that every scheduled run starts with (a workflow with required fields can only be scheduled if they are given here). Triggers only fire while the workflow is practising or live. The schedule runs inside one API process, does not catch up after downtime; see docs/WORKFLOW_CONTROLS.md. ADR 0035: schedule.certificateId names a readiness certificate for this workflow (it must allow a start now, and is verified again at every slot); each slot then runs the certified definition on the Workflow IR runtime as the caller, whose role is re-checked at every effect, keyed by the slot so one slot is one run. In a workspace that requires certificates, a schedule without one is refused (409 XO_WORKFLOW_REQUIRES_IR_RUNTIME). Audited as workflow.triggers_changed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('workflowId')],
      requestBody: body(
        obj(
          {
            compilationId: str,
            webhook: bool,
            schedule: {
              oneOf: [{ type: 'null' }, obj({ everyMinutes: int, input: { type: 'object' }, certificateId: str }, ['everyMinutes'])],
            },
          },
          ['compilationId'],
        ),
      ),
      responses: {
        '200': ok("The workflow's controls"),
        '400': R_400,
        '403': R_403,
        '409': ok('The certificate does not allow a start now, or the workspace requires one (ADR 0035)'),
        ...standard(['404', ok('Unknown workflow or certificate, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/workflows/{workflowId}/sign-off': {
    post: {
      summary: 'Sign off this version of a workflow',
      description:
        'Body: { compilationId }. Records that the caller reviewed this exact version (its compilation and ordered steps). It is a recorded sign-off by a named reviewer, not a cryptographic signature, and a workspace admin may hold both the author and reviewer roles. Needs every rule approved and a runnable workflow (412 otherwise). A later change to the workflow makes the sign-off stale (`current: false`). Audited as workflow.signed_off.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('workflowId')],
      requestBody: body(obj({ compilationId: str }, ['compilationId'])),
      responses: {
        '200': ok("The workflow's controls"),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('Unknown workflow, or workspace not accessible')]),
      },
    },
  },
  '/workspaces/{workspaceId}/workflow-controls/workflows/{workflowId}/shadow-reviews': {
    post: {
      summary: 'Removed: judge a practice run',
      deprecated: true,
      description:
        'ADR 0052: practice mode was removed. Always 410 XO_COMPOSED_RUNNER_REMOVED; use the batch preview instead. Nothing is recorded.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('workflowId')],
      responses: { '410': { description: 'XO_COMPOSED_RUNNER_REMOVED' }, ...standard(['403', R_403]) },
    },
  },
  '/workspaces/{workspaceId}/workflows/{workflowId}/webhook': {
    post: {
      summary: 'Start a workflow from outside (webhook)',
      description:
        "Body: { compilationId, certificateId, input? } (input is a JSON object up to 64 KB). Authenticated like every other call, with an API key of a workspace member who holds author; there is no second secret. certificateId (a readiness certificate for this workflow) is required: the certified definition runs on the Workflow IR runtime, the certificate is verified again now, the response is the generated-workflow run view (runId) and the same Idempotency-Key is the same run. Goes through the same gate as a manual start: refused with 412 when the webhook trigger is off, the workflow is not live, it is paused, everything is paused, or today's limit is reached. Without certificateId: 410 XO_COMPOSED_RUNNER_REMOVED (ADR 0052). Audited as workflow.triggered.",
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('workflowId')],
      requestBody: body(obj({ compilationId: str, input: { type: 'object' }, certificateId: str }, ['compilationId'])),
      responses: {
        '201': ok('The workflow-runtime run view'),
        '200': ok('Idempotent replay, or a run that failed its input check'),
        '400': R_400,
        '403': R_403,
        '409': ok('A certificate was refused, or the workspace requires one and the composed runner is retired (ADR 0035)'),
        '412': R_412,
        ...standard(['404', ok('Unknown workflow, or workspace not accessible')]),
      },
    },
  },
} as const;

/**
 * Password sign-in routes. They exist ONLY when the operator sets `XO_API_PASSWORD_AUTH=1`; with it unset they are 404
 * like any unknown path. There is deliberately no registration route and no "forgot password" route: accounts and
 * recovery codes are issued by an operator with `scripts/manage-password-accounts.ts`. See docs/studio/PASSWORD_AUTH_DESIGN.md.
 */
const sessionResponse = obj({ accessCredential: str, accessExpiresAt: ts, refreshCredential: str, refreshExpiresAt: ts }, [
  'accessCredential',
  'refreshCredential',
]);
const R_429_AUTH = ok('Too many attempts. The response is identical whether or not the login name exists.');

/** A choice, as every one of its routes gives it. */
const C_CHOICE =
  '{ choice: { choiceId, name, at, by, how, today, currency?, people?, need, for, taxed, rate?, aspects: [{ id, name, kind, unit?, better, counts, must?, same? }], options: [{ id, name, has, low, high, blocks: [{ aspect, has, most, open }], cost?: { words, low, high }, parts: [{ id, label, words, per, sum?, tax, rate?, off?, said?, at?, by? }], cells, from?, mail?, out?, aside?, unsure?, beaten? }], first?, says, level, room?, turns: [{ words, kind, option?, change? }], gaps: [{ option, aspect, words, matters }], duel?: { first, other, gains, gives, no }, asks, answered, other?, decided?: { at, by, option, name, why?, first?, cost? }, look?, due?, went?, handed?, undo, views: [{ who, at, counts, pick?, why?, first? }], waits, links?, sent? }, said, option?, aspect?, open?, quiet? }';
/** A sum, as every one of its routes gives it. */
const C_MEETING =
  '{ meeting: { meetingId, name, day, next?, kept, people: [{ name, open, done, late }], items: [{ id, kind, text, who, by?, stand, line, ask?, times }], asks, left, since?, maybe?, agenda, text }, said?, quiet? }';
const C_PILE =
  '{ pile: { pileId, name, kept, people, mark?, counts, groups: [{ id, name, people, good, bad, wish, ask, plain, mark?, dots, shift?, did? }], alone, serious, months, overall?, ideas, sum } }';
const C_PRINT =
  '{ print: { printId, name, kind, file?, ocr?, cut?, today, day?, kept, handed?, ended?, replaced?, sum, us: { name?, called? }, them: { name?, called }, guessed?, contact?, points: [{ id, kind, who, what, items?, cond?, day?, days?, away?, by?, clock?, rule?, counted?: { words, from, day }, money?, how?, at: { b, from, to }, quote, late?, done?, byModel? }], tiles: [{ topic, big, small?, silent?, points, places }], flags: [{ day, to?, words, away, kind, what, point?, how?, past?, done? }], ask?, start?, opens: [{ id, ask, why, at? }], left: [{ at, text }], blocks: [{ no?, head?, item?, text }], against?: { printId, name, same, changes: [{ id, kind, small?, no?, under?, parts, swaps, a?, b?, at? }], pairs, was, tiles, far? } } }';
const C_TRACK =
  '{ track: { trackId, name, one, many, today, kept, ended, guessed?, door, wantsDoor?, handed?, brought?: { from, lines, odd }, fields: [{ id, name, kind, unit?, choices?, due? }], stages: [{ id, name, end?, fell?, count, late? }], ideas: [{ id, name, kind }], left, lines: [{ id, no, title, sub?, facts: [{ field, name, shown, value }], stage?, stand, due?: { day, words }, since, long?: { days, usual }, still?: { days }, word?: { text, who?, day }, fresh?, from?, photos? }], counts: { open, late, today, still, over }, sum, undo, photo }, said, line?, opened?: { id, marks: [{ kind, at, day, by?, via?, from?, to?, field?, text? }], url? }, lit?, only?, show?, which?: { lines, turn }, where?: { line, said }, quiet? }';
const C_ROUTINE =
  '{ routine: { routineId, name, when, whenSays, often?, whenever?, who?, needs?, steps: [{ id, text, kind, asks, unit?, min?, max?, choices?, odd?, note?, otherwise?, part?, only?, ask?, count?, reads?, readsSays? }], asks, left, ideas, kept, since?, ended?, now?: { state, says, day?, run?, done, of, who }, wall: { how, cells: [{ day, slot?, stand, run?, late?, says }], times? }, sum?, runs: [{ id, day, when, for?, who, stand, done?, count, answers }], open: [{ run, for, done, of, since }], matters: [{ id, day, when, who?, about?, text, shown?, times?, answer?, settled? }], better: [{ key, kind, says, does, step? }], back, text }, said, step?, run?, show?, lit?, quiet? }';
const C_SUM =
  '{ sum: { sumId, name, at, by, how, handed?, byModel?, asked, currency?, says, big?: { words, name }, open, never?, tiles: [{ id, name, kind, words, value?, unit?, per?, whole?, off?, said?, guess?, from?: { asked, list, words, at, was? }, found?, side?, turns?, low, high, step }], lines: [{ id, name, words?, pieces, answer?, short? }], goal?: { name, value, words, op }, levers: [{ id, name, up, down, good?, size, far: { up, down } }], curves: [{ along, name, of, kind, points, now?, turn?, level? }], bars: [{ name, words, size, parts }], unused, unsure?, board?: { find, over?, chips, finds, comes?, missing? }, kept?, calculator?, undo, page?: { on, title, note?, asks, url? }, enquiries }, said, tile?, open?, quiet? }';
export const passwordAuthPaths = {
  '/auth/password/login': {
    post: {
      summary: 'Sign in with a login name and password',
      description:
        'Present only when password sign-in is enabled. Every failure is the same 401 with the same body: unknown login name, wrong password, disabled account, account with no password yet, no active binding, over-long password. An unknown name costs the same work as a wrong password. Repeated failures are throttled per login name and source, per login name overall (a delay, never a lockout), and globally against credential stuffing; the correct password is not even checked while a wait is in force. The principal comes only from the operator-written binding, never from this request. The password is never logged or stored; only an Argon2id hash is.',
      security: [],
      requestBody: body(
        obj({ loginName: str, password: { type: 'string', format: 'password', maxLength: 128 } }, ['loginName', 'password']),
      ),
      responses: {
        '201': ok('A session (same shape and lifetime as Google sign-in)', sessionResponse),
        '400': R_400,
        '401': ok('login name or password is not correct'),
        '429': R_429_AUTH,
        '503': ok('Sign-in is busy (hashing queue full) or its stores are unavailable; nothing was decided'),
      },
    },
  },
  '/auth/password/setup': {
    post: {
      summary: 'Set a password with a single-use setup or reset code',
      description:
        'Present only when password sign-in is enabled. The code comes from an operator out of band (there is no email delivery and no self-service recovery). It is single-use, expires (setup 24 h, reset 30 min), is superseded by a newer code for the same account, and is invalidated by any password change. Unknown, used, expired, superseded and mismatched codes are indistinguishable (401). A password that breaks the policy is refused (400) WITHOUT spending the code. Redeeming ends every existing session of the account. No session is issued: sign in afterwards.',
      security: [],
      requestBody: body(
        obj({ token: str, newPassword: { type: 'string', format: 'password', minLength: 12, maxLength: 128 } }, ['token', 'newPassword']),
      ),
      responses: {
        '200': ok('{ passwordSet: true }'),
        '400': ok('The password breaks the policy (the message names the rule, never the password)'),
        '401': ok('this code is not valid or has expired'),
        '429': R_429_AUTH,
      },
    },
  },
  '/auth/password/change': {
    post: {
      summary: 'Change your own password (from a password session)',
      description:
        "Present only when password sign-in is enabled. Requires the CURRENT password even though the caller holds a valid session. Every session of the account — including the caller's — ends, and a fresh session is returned so the caller stays signed in on this device. Not available to API keys, OIDC bearers or Google sessions (400).",
      requestBody: body(
        obj(
          {
            currentPassword: { type: 'string', format: 'password' },
            newPassword: { type: 'string', format: 'password', minLength: 12, maxLength: 128 },
          },
          ['currentPassword', 'newPassword'],
        ),
      ),
      responses: {
        '200': ok('A fresh session', sessionResponse),
        '400': ok('Policy violation, same as the current password, or not a password session'),
        '401': ok('Not signed in, or the current password is not correct'),
        '429': R_429_AUTH,
      },
    },
  },
  [`${TC}/test-cases`]: {
    get: {
      summary: 'List the saved test cases of a capability, each with its latest run',
      'x-xo-permission': 'read',
      parameters: tcParams,
      responses: { '200': ok('{ testCases }', obj({ testCases: arr(testCase) })), ...standard(tcNotFound) },
    },
    post: {
      summary: 'Save a test case',
      description:
        'A case is a name, an input object and what to expect: a status (succeeded, waiting_for_human or failed) and optionally a subset of the output. Strict body; at most 100 cases per capability.',
      'x-xo-permission': 'author',
      parameters: tcParams,
      requestBody: { required: true, content: { 'application/json': { schema: testCaseBody } } },
      responses: { '201': ok('The saved case', testCase), '400': R_400, '403': R_403, ...standard(tcNotFound) },
    },
  },
  [`${TC}/test-cases/{caseId}`]: {
    get: {
      summary: 'Read a test case',
      'x-xo-permission': 'read',
      parameters: [...tcParams, pathParam('caseId')],
      responses: { '200': ok('The case, with lastRun when it has run', testCase), ...standard(tcNotFound) },
    },
    put: {
      summary: 'Replace a test case',
      'x-xo-permission': 'author',
      parameters: [...tcParams, pathParam('caseId')],
      requestBody: { required: true, content: { 'application/json': { schema: testCaseBody } } },
      responses: { '200': ok('The updated case', testCase), '400': R_400, '403': R_403, '412': R_412, ...standard(tcNotFound) },
    },
    delete: {
      summary: 'Delete a test case and its run history',
      'x-xo-permission': 'author',
      parameters: [...tcParams, pathParam('caseId')],
      responses: { '200': ok('{ deleted }'), '403': R_403, ...standard(tcNotFound) },
    },
  },
  [`${TC}/test-cases/{caseId}/runs`]: {
    get: {
      summary: 'Run history of a test case, newest first (the last 50 are kept)',
      'x-xo-permission': 'read',
      parameters: [...tcParams, pathParam('caseId')],
      responses: { '200': ok('{ runs }', obj({ runs: arr(testCaseRun) })), ...standard(tcNotFound) },
    },
    post: {
      summary: 'Run one saved test case',
      description:
        'A real execution through the same approval gate, input validation and runtime as POST /executions (403 if the capability is not approved; a case expecting waiting_for_human really opens a human task). Allowed for the author and review permissions; the documented permission is the least privileged one that works. The verdict is computed by the platform from the persisted execution record. Takes no body.',
      'x-xo-permission': 'review',
      parameters: [...tcParams, pathParam('caseId')],
      responses: { '200': ok('The recorded run', testCaseRun), '400': R_400, '403': R_403, ...standard(tcNotFound) },
    },
  },
  [`${TC}/test-case-runs`]: {
    post: {
      summary: 'Run all saved test cases of a capability, or the ones named in caseIds',
      description:
        'Sequential real executions (see the single-case run). Body is optional: { "caseIds": string[] }. Returns every recorded run with passed/failed counts.',
      'x-xo-permission': 'review',
      parameters: tcParams,
      responses: {
        '200': ok('{ runs, passed, failed }', obj({ runs: arr(testCaseRun), passed: int, failed: int })),
        '400': R_400,
        '403': R_403,
        ...standard(tcNotFound),
      },
    },
  },
  // ---- ADR 0100: judgments that become the business's own, and the exam any model sits -----------------------------------------
  '/workspaces/{workspaceId}/judgments': {
    get: {
      summary:
        'What is remembered from judgments people approved, the rules learned from them, and how much still needs a model (ADR 0100)',
      description:
        '`months`: judgments a month, by a model and by what people settled, from the decision ledger. `steps`: each kind of question, how many answers are remembered and how many a person looked at one by one. `rules`: approved, declined, stopped (an answer it gave was corrected) or retired. `proposed`: patterns that held on answers they were not found in and are unlikely to be luck; they decide nothing until approved.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ months, steps, rules, proposed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/judgments/runs/{runId}': {
    get: {
      summary:
        'Each answer a run’s judgment steps gave: who gave it (a model, or an answer or rule of yours), and what a person made of it',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('runId')],
      responses: { '200': ok('{ runId, workflowId, at, steps, cases }'), ...standard(['404', ok('This run made no judgments XO kept')]) },
    },
  },
  '/workspaces/{workspaceId}/judgments/runs/{runId}/cases/{caseId}': {
    post: {
      summary: 'Settle one answer: it is right, or this is the right one',
      description:
        'Body `{}` (it is right) or `{ answers: { column: value } }`; for a classification each value is one of the labels. Used from the next run on, without a model; the run it came from is not changed. A rule that gave a corrected answer stops at once (`stoppedRule`). Audited as judgment.settled, ids only.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('runId'), pathParam('caseId')],
      requestBody: body(obj({ answers: { type: 'object', additionalProperties: str } })),
      responses: { '200': ok('{ case, stoppedRule, from }'), '400': R_400, '403': R_403, ...standard(['404', ok('No such answer')]) },
    },
  },
  '/workspaces/{workspaceId}/judgments/look-back': {
    get: {
      summary: 'Past answers that disagree with what people settled since (ADR 0107)',
      description:
        'Every answer in the runs XO still keeps, held against the answer a person settled for the very same question, or a rule a person approved. An answer a person looked at on its own is never listed. At most 300 are shown, newest first; `total` counts them all.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ looked: { runs, answers, since }, total, found: [{ caseId, runId, workflow, fields, then, now, why, was }] }'),
        ...standard(),
      },
    },
    post: {
      summary: 'Put past answers right, or leave them as they are',
      description:
        'Body `{ right?: caseIds, leave?: caseIds }`. Putting one right records that it was wrong and what is right; what its run already did is not changed. One that is left is not shown again.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(obj({ right: arr(str), leave: arr(str) })),
      responses: { '200': ok('{ putRight, left, looked, total, found }'), '400': R_400, '403': R_403, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/judgments/rules/{ruleId}': {
    post: {
      summary: 'Approve, decline or retire a learned rule',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('ruleId')],
      requestBody: body(obj({ action: { type: 'string', enum: ['approve', 'decline', 'retire'] } }, ['action'])),
      responses: { '200': ok('{ rule }'), '400': R_400, '403': R_403, ...standard(['404', ok('No such rule')]) },
    },
  },
  '/workspaces/{workspaceId}/model-exams': {
    get: {
      summary: 'The workspace’s own exam as its history makes it now, the rule about it, and how each model did',
      description:
        'Questions come from classifications and extractions people approved or corrected, at most 60, corrected ones first. `models`: each model’s latest paper, and whether it was the same exam. Answers approved with a whole run were given by the model of the day, so that model scores high on them by construction.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ exam, policy, models, runs, note }'), ...standard() },
    },
    post: {
      summary: 'Have one to four models sit the workspace’s own exam, whether or not they are chosen in Settings',
      description:
        'Body `{ models: [{ provider, model }] }`. Asked in the background (202) in the same words and batches as the work, through the governed path (residency, masking, metering). A failed call leaves its questions unmarked, and the model has not finished. 412 when there is nothing to ask yet or a model cannot be reached; 409 while an exam is going.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ models: arr(obj({ provider: str, model: str }, ['provider', 'model'])) }, ['models'])),
      responses: { '202': ok('{ run }'), '400': R_400, '403': R_403, '409': ok('An exam is going'), '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/model-exams/{examRunId}': {
    get: {
      summary: 'One exam run: each model’s paper, question by question (right or not, never the question)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('examRunId')],
      responses: { '200': ok('{ run }'), ...standard(['404', ok('No such exam run')]) },
    },
  },
  '/workspaces/{workspaceId}/model-exams/policy': {
    put: {
      summary: 'What a model must pass, and whether one that has not may be chosen',
      description:
        'Body `{ passMark?, minQuestions?, required? }`. With `required` and enough questions, PUT /settings refuses (412) a newly chosen model whose latest paper did not pass. The model already in use is not turned away.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ passMark: { type: 'number' }, minQuestions: int, required: bool })),
      responses: { '200': ok('{ policy }'), '400': R_400, '403': R_403, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/model-independence': {
    get: {
      summary: 'What each workflow in use would do if the model’s provider went away tomorrow',
      description:
        'From each workflow’s last run, what is remembered and ruled now, and the models of other providers that passed the exam. `standing`: no_model, decided_by_you, can_move or would_wait (for a person), each in words.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ headline, keepsRunning, of, workflows, standIns }'), ...standard() },
    },
  },

  // ---- ADR 0101: both sides of the same lines ----------------------------------------------------------------------------------
  '/workspaces/{workspaceId}/both-sides': {
    get: {
      summary:
        'What this workspace asked other companies to confirm, what it was asked, how each company answers, and connections (ADR 0101)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ asked, received, companies, connections }'), ...standard() },
    },
    post: {
      summary: 'Ask another company to confirm lines, through a private link that needs no account',
      description:
        'Body `{ ledgerId, party }` (that party’s open lines in the ledger) or `{ to, currency, lines: [{ reference, amount?, date?, note? }] }`, with `about?`, `message?`, `contact?`, `asOf?` and `expiresInDays?` (30). At most 200 lines. The link is returned once (only a digest of its secret is kept) with an email ready to send. When both companies keep a connection the request goes straight to the other workspace (`delivered`).',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj({
          ledgerId: str,
          party: str,
          to: str,
          currency: str,
          lines: arr(obj({ reference: str, amount: { type: 'number' }, date: str, note: str }, ['reference'])),
          about: str,
          message: str,
          contact: str,
          asOf: str,
          expiresInDays: int,
        }),
      ),
      responses: {
        '201': ok('{ request, link: { path, url }, message, delivered, note }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}': {
    get: {
      summary: 'One request, line by line, with the answer that stands on each',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('requestId')],
      responses: { '200': ok('{ request }'), ...standard(['404', ok('No such request')]) },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}/record': {
    get: {
      summary: 'The record both sides can keep: what was asked, every answer, digested and signed (Ed25519) by this XO',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('requestId')],
      responses: { '200': ok('{ record }'), ...standard(['404', ok('No such request')]) },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}/link': {
    post: {
      summary: 'A new link for the same request; the old one stops at once',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('requestId')],
      responses: { '200': ok('{ link, message }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such request')]) },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}/send': {
    post: {
      summary: 'Email the request through a connection of this workspace, exactly as the person was shown it',
      description:
        'Body `{ credentialId, to, subject, body }`. The text must carry the request’s current link (400 otherwise). The recipient must be allowed: the ledger’s contacts for that company, a confirmed contact, or the workspace’s rules. The same text to the same address is never sent twice (412), nor one whose send is in doubt.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('requestId')],
      requestBody: body(obj({ credentialId: str, to: str, subject: str, body: str }, ['credentialId', 'to', 'subject', 'body'])),
      responses: {
        '200': ok('{ outcome, why, request }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such request')]),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}/take': {
    post: {
      summary: 'Take the other company’s answers into this side’s records',
      description:
        'Body `{ lines? }`: line ids, or all that are answered and not yet taken. A line they do not accept is marked disputed in the ledger it came from, with their words. Nothing else in the ledger moves: “already paid” is something to look for, never money received.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('requestId')],
      requestBody: body(obj({ lines: arr(str) })),
      responses: {
        '200': ok('{ request, taken, markedDisputed }'),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such request')]),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/{requestId}/withdraw': {
    post: {
      summary: 'Withdraw a request: its link opens nothing any more; what was answered stays',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('requestId')],
      responses: { '200': ok('{ request }'), '403': R_403, ...standard(['404', ok('No such request')]) },
    },
  },
  '/workspaces/{workspaceId}/both-sides/received': {
    post: {
      summary: 'Open a link another company sent, to answer it from this workspace',
      description:
        'Body `{ link }`. The asker learns who opened it only when an answer is sent from here. 404 for a link that opens nothing on this XO.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ link: str }, ['link'])),
      responses: {
        '201': ok('{ requestId }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('The link opens nothing here')]),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/received/{requestId}': {
    get: {
      summary: 'What another company asked, with the answer XO prepared from this workspace’s own lists',
      description:
        '`prepared`: the list and columns it used, and for each line an answer with why, or no answer where a person must look. Nothing is sent.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('requestId')],
      responses: {
        '200': ok('{ request, digest, open, expiresAt, standing, prepared, connection }'),
        ...standard(['404', ok('No such request here')]),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/received/{requestId}/reply': {
    post: {
      summary: 'Send this side’s answers to the company that asked',
      description:
        'Body `{ by: { name, email?, role? }, answers: [{ line, says, amount?, date?, reference?, note? }], note?, keepConnection? }`; `says` is agree, different, paid, dispute or no_record. `keepConnection` offers to have their next requests come here by themselves; they decide.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('requestId')],
      requestBody: body(
        obj(
          {
            by: obj({ name: str, email: str, role: str }, ['name']),
            answers: arr(obj({ line: str, says: str, amount: { type: 'number' }, date: str, reference: str, note: str }, ['line', 'says'])),
            note: str,
            keepConnection: bool,
          },
          ['by', 'answers'],
        ),
      ),
      responses: {
        '200': ok('{ standing, connection }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such request here')]),
      },
    },
  },
  '/workspaces/{workspaceId}/both-sides/connections/{connectionId}': {
    put: {
      summary: 'Turn a connection with another company on (only the side it was offered to) or off (either side)',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('connectionId')],
      requestBody: body(obj({ state: { type: 'string', enum: ['on', 'off'] } }, ['state'])),
      responses: { '200': ok('{ connection }'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such connection')]) },
    },
  },
  '/both-sides/{token}': {
    get: {
      summary: 'The other company’s page: the lines it is asked about, with a form and no account (HTML; ADR 0101)',
      description:
        'No credential: the token in the address is the key, and only a digest of its secret is kept. Every token that opens nothing gets the same 404 page. `?record=1` downloads the signed record once something was answered.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html), or the record (application/json)'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'The page’s form: answers, line by line, with the name of who answers',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('What was sent (text/html)'),
        '400': ok('The page again, saying what to correct'),
        '404': ok('The link opens nothing'),
      },
    },
  },

  // ---- ADR 0106 and 0108: proofs, and leaving with everything --------------------------------------------------------------------
  '/workspaces/{workspaceId}/proofs': {
    get: {
      summary: 'The proofs made here, what has happened to each line since, and how often each link was opened (ADR 0106)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ proofs }'), ...standard() },
    },
    post: {
      summary: 'Make a sealed proof of what companies owe, for a bank, an auditor or a lawyer with no account here',
      description:
        'Body `{ ledgerId, madeFor, parties?, references?, days? }`. Each open line is taken whole, with everything on record about it and whose word it is; open lines of the same companies that are left out are counted in the file. At most 500 lines. The link (60 days unless `days` says otherwise) is returned once: only a digest of its secret is kept. `file.html` is a page that checks its own Ed25519 seal in the reader’s browser and loads nothing.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(obj({ ledgerId: str, madeFor: str, parties: arr(str), references: arr(str), days: int }, ['ledgerId', 'madeFor'])),
      responses: {
        '201': ok('{ proof, link: { path, url }, file: { name, html } }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/proofs/choices': {
    get: {
      summary: 'The open lines a proof could hold, and how strong what is on record about each is',
      'x-xo-permission': 'read',
      parameters: [WS, query('ledgerId', 'The ledger the lines are in')],
      responses: {
        '200': ok('{ currency, lines: [{ party, reference, outstanding, daysLate, standing }] }'),
        '400': R_400,
        ...standard(['404', ok('No such ledger')]),
      },
    },
  },
  '/workspaces/{workspaceId}/proofs/{proofId}/file': {
    get: {
      summary: 'The sealed file again, without its link',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('proofId')],
      responses: { '200': ok('The page (text/html)'), '403': R_403, '412': R_412, ...standard(['404', ok('No such proof')]) },
    },
  },
  '/workspaces/{workspaceId}/proofs/{proofId}/link': {
    post: {
      summary: 'A new link to a proof; the old one stops at once',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('proofId')],
      responses: { '200': ok('{ proof, link }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such proof')]) },
    },
  },
  '/workspaces/{workspaceId}/proofs/{proofId}/end': {
    post: {
      summary: 'Stop offering a proof: its link opens nothing from now on',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('proofId')],
      responses: { '200': ok('{ proof }'), '403': R_403, ...standard(['404', ok('No such proof')]) },
    },
  },
  '/workspaces/{workspaceId}/takeout': {
    get: {
      summary: 'What a takeout of this workspace would hold, by count (ADR 0108)',
      'x-xo-permission': 'manage',
      parameters: [WS],
      responses: { '200': ok('{ answers, rules, steps, tables }'), '403': R_403, ...standard() },
    },
    post: {
      summary: 'Everything the workspace settled, as one page that opens and still decides without XO',
      description:
        'Settled answers (by the digest of each question), approved rules, ledgers, promises, goals, what other companies confirmed, test results and workflow steps, sealed. It holds no password, key, connection or document. Needs a recent sign-in.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      responses: { '200': ok('{ inside, file: { name, html } }'), '403': R_403, ...standard() },
    },
  },
  '/proofs/{token}': {
    get: {
      summary: 'A proof’s page for whoever holds its link: the lines, and what has happened to each since (HTML; ADR 0106)',
      description:
        'No credential: the token in the address is the key, and only a digest of its secret is kept. Every token that opens nothing gets the same 404 page. `?file=1` downloads the sealed file.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html)'), '404': ok('The link opens nothing') },
    },
  },
  '/proofs/check': {
    post: {
      summary: 'Whether a file was sealed by this XO and is unchanged (HTML; the file is read and not kept)',
      security: [],
      requestBody: {
        required: true,
        content: { 'multipart/form-data': { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } } },
      },
      responses: {
        '200': ok('Sealed here and unchanged (text/html)'),
        '422': ok('Changed, not sealed here, or not a sealed file (text/html)'),
      },
    },
  },

  // ---- ADR 0103 to 0105: promises, fair tests and earned trust ---------------------------------------------------------------------
  '/workspaces/{workspaceId}/ledgers/{ledgerId}/promises': {
    get: {
      summary: 'Every promise to pay, what became of it, and what each company’s word has been worth (ADR 0103)',
      description:
        'A promise is a day somebody who owes money said they would pay by: in a reply, on a line they confirmed, or told to a person here. States: waiting, kept (paid by the day, with two days for the money to show), late, moved, broken. A company’s word is not judged before three promises are finished.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('ledgerId'), query('asOf', 'The day to show it for, YYYY-MM-DD (today when absent)')],
      responses: {
        '200': ok('{ asOf, currency, promises, companies, ahead: { total, keeps, oftenLate, tooNew } }'),
        ...standard(['404', ok('No such ledger')]),
      },
    },
    post: {
      summary: 'Record a day somebody promised to pay by, told to a person here',
      description:
        'Body `{ party, payBy, references?, who?, note? }`; every open line of the company when `references` is absent. The lines are not chased until the day has passed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('ledgerId')],
      requestBody: body(
        obj({ party: str, payBy: str, references: { type: 'array', items: str }, who: str, note: str }, ['party', 'payBy']),
      ),
      responses: {
        '201': ok('{ lines, currency, promises, companies, ahead }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such ledger')]),
      },
    },
  },
  '/workspaces/{workspaceId}/fair-tests': {
    get: {
      summary: 'Every fair test: running ones by how far they are, finished ones with what they showed (ADR 0104)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ tests: [{ testId, ledgerId, status, ways, of, windowDays, canSpot, progress?, result?, adopted? }] }'),
        ...standard(),
      },
    },
    post: {
      summary: 'Start a fair test of two ways to follow up on a ledger',
      description:
        'Body `{ ledgerId, pairs, windowDays, a, b }`. A way is `{ name, firstAfterDays?, rechaseAfterDays?, subject?, body? }`, or `{ name, nothing: true }` for no message while a case is measured. One of each pair of cases follows each way, by chance. The result is not shown before the last case is measured. 412 when the ledger has no follow-up or a test is running on it.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            ledgerId: str,
            pairs: { type: 'integer', minimum: 6, maximum: 200 },
            windowDays: { type: 'integer', minimum: 5, maximum: 60 },
            a: { type: 'object', additionalProperties: true },
            b: { type: 'object', additionalProperties: true },
          },
          ['ledgerId', 'pairs', 'windowDays', 'a', 'b'],
        ),
      ),
      responses: { '201': ok('The test'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such ledger')]) },
    },
  },
  '/workspaces/{workspaceId}/fair-tests/outlook': {
    get: {
      summary: 'What a test on a ledger could find at a few sizes, and about how long it would take to fill',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        query('ledgerId', 'The ledger to test on'),
        query('windowDays', 'Days each case is measured for, 5 to 60 (14 when absent)', int),
      ],
      responses: {
        '200': ok('{ ledgerId, name, ready, aMonth, sizes: [{ pairs, canSpot, monthsToFill }], usual, running? }'),
        '400': R_400,
        '412': R_412,
        ...standard(['404', ok('No such ledger')]),
      },
    },
  },
  '/workspaces/{workspaceId}/fair-tests/{testId}': {
    get: {
      summary: 'One fair test',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('testId')],
      responses: { '200': ok('The test'), ...standard(['404', ok('No such test')]) },
    },
  },
  '/workspaces/{workspaceId}/fair-tests/{testId}/stop': {
    post: {
      summary: 'Stop a fair test early; it then has no result',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('testId')],
      requestBody: body(obj({ why: str })),
      responses: { '200': ok('The test'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such test')]) },
    },
  },
  '/workspaces/{workspaceId}/fair-tests/{testId}/adopt': {
    post: {
      summary: 'Use the way that won for every case from now on',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('testId')],
      responses: { '200': ok('The test, with `adopted`'), '403': R_403, '412': R_412, ...standard(['404', ok('No such test')]) },
    },
  },
  '/workspaces/{workspaceId}/earned-trust': {
    get: {
      summary: 'The record of reminders people approved on each ledger, what XO may ask for on it, and the permissions given (ADR 0105)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ inARowNeeded, maxDays, ledgers: [{ ledgerId, name, done, inARow, toGo, mistakes, offer, permissionId }], permissions }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Let XO send reminders by itself, within what its record supports',
      description:
        'Body `{ ledgerId, parties?, maxAmount?, maxADay?, oneIn?, until? }`; what is left out is taken from the record. Never wider than what people approved before, for at most 90 days, and one in so many still waits for a person. Given by a person who signed in recently, never by a key (412 `trust_requires_person`). One reminder reported wrong, or bounced, ends it at once.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            ledgerId: str,
            parties: { type: 'array', items: str },
            maxAmount: { type: 'number' },
            maxADay: { type: 'integer' },
            oneIn: { type: 'integer' },
            until: str,
          },
          ['ledgerId'],
        ),
      ),
      responses: { '201': ok('{ permission }'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such ledger')]) },
    },
  },
  '/workspaces/{workspaceId}/earned-trust/{permissionId}/end': {
    post: {
      summary: 'Take the permission back, at once',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('permissionId')],
      requestBody: body(obj({ why: str })),
      responses: { '200': ok('{ permission }'), '400': R_400, '403': R_403, ...standard(['404', ok('No such permission')]) },
    },
  },

  // ---- ADR 0115 to 0117: exceptions with their reasons, where each company is paid, and one page for each company ----
  '/workspaces/{workspaceId}/precedents': {
    get: {
      summary:
        'Rows a rule left for a person, each with the nearest earlier decisions; every decision; the rules by what people did with them (ADR 0115)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ days, waiting: [{ rule, because, row, runId, at, label, workflowId, workflow, step, facts, missing, company, record, before }], decisions: [{ decisionId, said, why, at, by, facts, company, rule, label, workflow, step, until, takenBack }], rules: [{ policyId, name, inWords, record, better }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Say go ahead or no to one row, and why',
      description:
        'A go-ahead covers exactly this row with these values, for `days` (90 when left out). XO does it in the next run, under the approval of the workflow like everything else. Only a rule that asks for a person can be set aside; one that forbids cannot.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(
        obj({ rule: str, row: str, runId: str, say: { type: 'string', enum: ['go_ahead', 'no'] }, why: str, days: { type: 'integer' } }, [
          'rule',
          'row',
          'runId',
          'say',
          'why',
        ]),
      ),
      responses: {
        '201': ok(
          '{ days, waiting: [{ rule, because, row, runId, at, label, workflowId, workflow, step, facts, missing, company, record, before }], decisions: [{ decisionId, said, why, at, by, facts, company, rule, label, workflow, step, until, takenBack }], rules: [{ policyId, name, inWords, record, better }] }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('The row does not wait any more')]),
      },
    },
  },
  '/workspaces/{workspaceId}/precedents/{decisionId}/undo': {
    post: {
      summary: 'Take a decision back; the rule asks again from the next run on',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('decisionId')],
      responses: {
        '200': ok(
          '{ days, waiting: [{ rule, because, row, runId, at, label, workflowId, workflow, step, facts, missing, company, record, before }], decisions: [{ decisionId, said, why, at, by, facts, company, rule, label, workflow, step, until, takenBack }], rules: [{ policyId, name, inWords, record, better }] }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such decision')]),
      },
    },
  },
  '/workspaces/{workspaceId}/precedents/rules/{policyId}': {
    post: {
      summary: 'Take the better rule the decisions show',
      description: '`when` is the condition shown under `better`; 412 when the decisions no longer show it.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('policyId')],
      requestBody: body(obj({ when: str }, ['when'])),
      responses: {
        '200': ok(
          '{ days, waiting: [{ rule, because, row, runId, at, label, workflowId, workflow, step, facts, missing, company, record, before }], decisions: [{ decisionId, said, why, at, by, facts, company, rule, label, workflow, step, until, takenBack }], rules: [{ policyId, name, inWords, record, better }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such rule')]),
      },
    },
  },
  '/workspaces/{workspaceId}/companies': {
    get: {
      summary: 'Everyone this workspace deals with: what is overdue, and whether an account changed (ADR 0117)',
      description: '`unsure` counts papers that name an account and more than one company, or none XO knows.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ companies: [{ companyId, company, overdue: [{ currency, amount }], accountChanged }], unsure }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/companies/attention': {
    get: {
      summary: 'Accounts nobody has confirmed, and how many rows a rule left for a person',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ accounts: [{ companyId, company, shown, was, what }], rows, questions: [{ company, at }], words: { late, soon }, quiet, toRemember, inDoubt, sides: { ready, toSay } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/companies/{companyId}': {
    get: {
      summary: 'Everything settled with one company, and what to know before talking to them',
      description:
        '`know` is in a fixed order, the most important first. Nothing scores the company. An account is shown by its last characters; XO keeps no number.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('companyId')],
      responses: {
        '200': ok(
          '{ companyId, company, know, owes, word, rates, short, accounts: [{ accountId, shown, bank, state, firstSeen, again, papers, settled }], theirWord, exceptions, happened, who, note }',
        ),
        ...standard(['404', ok('No such company')]),
      },
    },
  },
  '/workspaces/{workspaceId}/companies/{companyId}/accounts': {
    post: {
      summary: 'An account a person knows another way',
      description: 'The number is read once and not kept. `with` says who confirmed it, for `rang` and `met`.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('companyId')],
      requestBody: body(
        obj({ number: str, bank: str, how: { type: 'string', enum: ['rang', 'met', 'paid_before'] }, with: str }, ['number', 'how']),
      ),
      responses: {
        '201': ok(
          '{ companyId, company, know, owes, word, rates, short, accounts: [{ accountId, shown, bank, state, firstSeen, again, papers, settled }], theirWord, exceptions, happened, who, note }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such company')]),
      },
    },
  },
  '/workspaces/{workspaceId}/companies/{companyId}/accounts/{accountId}': {
    post: {
      summary: 'Say whether an account a paper names is the company’s',
      description:
        'An answer to the message that brought the paper is not a way to confirm it, and there is none for it. With `keepOthers` false the earlier accounts are old from now on.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('companyId'), pathParam('accountId')],
      requestBody: body(
        obj(
          {
            say: { type: 'string', enum: ['theirs', 'not_theirs'] },
            how: { type: 'string', enum: ['rang', 'met', 'paid_before'] },
            with: str,
            keepOthers: { type: 'boolean' },
            note: str,
          },
          ['say'],
        ),
      ),
      responses: {
        '200': ok(
          '{ companyId, company, know, owes, word, rates, short, accounts: [{ accountId, shown, bank, state, firstSeen, again, papers, settled }], theirWord, exceptions, happened, who, note }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such account')]),
      },
    },
  },
  '/workspaces/{workspaceId}/paid-at': {
    get: {
      summary: 'Where this business says it is paid, and which connected companies are told (ADR 0116)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ accounts: [{ digest, shown, bank, at }], told: [string] }'), ...standard() },
    },
    post: {
      summary: 'Say where this business is paid',
      description: 'Told at once to every company with a connection both sides keep (ADR 0101). The number is read once and not kept.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ number: str, bank: str }, ['number'])),
      responses: {
        '201': ok('{ accounts: [{ digest, shown, bank, at }], told: [string] }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/paid-at/{digest}/drop': {
    post: {
      summary: 'This business is not paid there any more',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('digest')],
      responses: {
        '200': ok('{ accounts: [{ digest, shown, bank, at }], told: [string] }'),
        '403': R_403,
        ...standard(['404', ok('No such account')]),
      },
    },
  },

  // ---- ADR 0124 to 0126: two results side by side, what passes between memory and assistants, and lines in doubt ----
  '/workspaces/{workspaceId}/side-by-side': {
    get: {
      summary: 'What is being compared with the way it is done today, what ended, and what could be (ADR 0124)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ sides: [as below, without `all`], could: [{ workflowId, name, goal, used }] }'), ...standard() },
    },
    post: {
      summary: 'Begin comparing a workflow with the way it is done today',
      description:
        'Only a workflow built from a goal can be compared: XO works its result out without sending, changing or calling anything. `need` is how many times in a row XO has to be right (3). With `holds` (the default for a workflow that never ran) nothing starts it for real until somebody lets it take over.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            workflowId: str,
            today: { type: 'string', enum: ['claude', 'chatgpt', 'other', 'hand'] },
            need: { type: 'integer', minimum: 1, maximum: 10 },
            holds: { type: 'boolean' },
          },
          ['workflowId', 'today'],
        ),
      ),
      responses: {
        '201': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such workflow')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}': {
    get: {
      summary: 'One comparison, with every time and what differed',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('sideId')],
      responses: {
        '200': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        ...standard(['404', ok('No such comparison')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}/times': {
    post: {
      summary: 'Hold a result against XO’s own for the same work',
      description:
        'The result as text (a Markdown table, cells copied from a sheet, CSV or a list) or as a file of up to 5 MB. It is read, compared and not kept, and neither is XO’s: only what differs is. `runId` compares with what a run really did. 412 with a reason where there is nothing to compare: nothing, columns, rows, too_far_apart, xo_has_nothing.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sideId')],
      requestBody: body(obj({ text: str, file: obj({ name: str, base64: str }, ['name', 'base64']), asOf: str, since: str, runId: str })),
      responses: {
        '201': ok('as the comparison, with timeId'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such comparison')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}/times/{timeId}': {
    post: {
      summary: 'Say who was right in what differed: XO (ours), the other (theirs), or it makes no difference (either)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sideId'), pathParam('timeId')],
      requestBody: body(
        obj({ say: arr(obj({ id: str, kind: str, right: { type: 'string', enum: ['ours', 'theirs', 'either'] } }, ['right'])) }, ['say']),
      ),
      responses: {
        '200': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such time')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}/times/{timeId}/take-out': {
    post: {
      summary: 'Take a time out that should not count: the wrong file, the wrong day',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sideId'), pathParam('timeId')],
      responses: {
        '200': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such time')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}/take-over': {
    post: {
      summary: 'Let XO do this work from the next time on',
      description:
        '412 with reason not_ready until XO has been right as often in a row as was asked for, unless `anyway`, which is written down. Documents that came in until now count as dealt with. Approvals and sending stay as they are set for the workflow.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sideId')],
      requestBody: body(obj({ anyway: { type: 'boolean' } })),
      responses: {
        '200': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such comparison')]),
      },
    },
  },
  '/workspaces/{workspaceId}/side-by-side/{sideId}/stop': {
    post: {
      summary: 'Stop comparing; the workflow’s automatic starts stay off',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sideId')],
      responses: {
        '200': ok(
          '{ sideId, workflowId, name, today, need, holds, by, at, inARow, toSay, ready, times, changed, takenOut, lastAt, lastFor, ended, starts, startsOnNew, onlyNew, all: [{ timeId, at, asOf, by, app, state: right | wrong | waiting | again | before, found: { by, columns, notCompared, rows, cells, spelt, totals }, cannot, differences: [{ id, of, kind: cell | only_ours | only_theirs, row, column, ours, theirs, right }] }] }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such comparison')]),
      },
    },
  },
  // ---- ADR 0130: apps by the address of their connector for assistants ----
  '/workspaces/{workspaceId}/plugs': {
    get: {
      summary: 'The apps plugged in here, what is looked up in each and how current it is (ADR 0130)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ apps: [{ plugId, name, host, way: open | key | sign_in, state: ready | sign_in | needs_client, by, at, signedIn: { by, at }, offers, leftOut, every: hour | day | week, connectionId, asOf, freshness, lookUps: [{ lookUpId, name, as: rows | words, part, moves, by, at, sourceId, changedAt, problem }], problem }], room, canSignIn }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Plug in an app by the address of its connector for assistants',
      description:
        'The address that is given to Claude or ChatGPT. `key` for one that wants a key, in `header` where it is not Authorization. The address and the key are sealed. Needs a recent sign-in.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ address: str, name: str, key: str, header: str }, ['address'])),
      responses: {
        '201': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/signed-in': {
    post: {
      summary: 'Finish a sign-in to an app with what it sent back; only by the person who began it, once',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ state: str, code: str, iss: str }, ['state', 'code'])),
      responses: {
        '200': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}': {
    get: {
      summary: 'One app: what it offers to look up and what each asks for',
      description: 'What changes something in the app is counted in `leftOut` and never offered.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('plugId')],
      responses: {
        '200': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/sign-in': {
    post: {
      summary: 'Begin to sign in to an app: the address to go to',
      description: 'Needs a recent sign-in, and an instance with a public address.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      responses: { '200': ok('{ address }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such app')]) },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/client': {
    post: {
      summary: 'Give the client id an app handed out, for one that lets in only what it knows',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      requestBody: body(obj({ clientId: str, clientSecret: str }, ['clientId'])),
      responses: {
        '200': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/look-again': {
    post: {
      summary: 'Ask the app again what it offers',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      responses: {
        '200': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/try': {
    post: {
      summary: 'Look something up once, to see it; nothing is kept',
      description: '`onlyReads`: a person says that a tool the app says nothing of only reads.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      requestBody: body(obj({ tool: str, filled: { type: 'object', additionalProperties: str }, onlyReads: bool }, ['tool'])),
      responses: {
        '200': ok('{ kind: rows | words | nothing, more, columns, rows, count, text }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/look-ups': {
    post: {
      summary: 'Keep a look-up as a document of the workspace that stays up to date',
      description: 'Refused where the app holds more than it gives at once, unless `part` says that a part is enough.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      requestBody: body(
        obj(
          {
            name: str,
            tool: str,
            filled: { type: 'object', additionalProperties: str },
            every: { type: 'string', enum: ['hour', 'day', 'week'] },
            part: bool,
            onlyReads: bool,
          },
          ['name', 'tool'],
        ),
      ),
      responses: {
        '201': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/look-ups/{lookUpId}/end': {
    post: {
      summary: 'Stop a look-up; its document is no longer current',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId'), pathParam('lookUpId')],
      responses: {
        '200': ok(
          'the app, with tools: [{ tool, name, about, reads: app | person | unsaid, fields: [{ name, title, about, kind, needed, choices, usual }] }], toolsAt',
        ),
        '403': R_403,
        ...standard(['404', ok('No such app')]),
      },
    },
  },
  '/workspaces/{workspaceId}/plugs/{plugId}/end': {
    post: {
      summary: 'Take an app out, with all it brought; its sign-in is given back',
      description: 'Nothing changes in the app. Needs a recent sign-in.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('plugId')],
      responses: { '200': ok('{}'), '403': R_403, ...standard(['404', ok('No such app')]) },
    },
  },
  // ---- ADR 0133 to 0135: ways to a want, tell me when, and what XO did ----
  '/workspaces/{workspaceId}/ways': {
    post: {
      summary: 'What somebody wants, in words or part by part, with the ways to it tried on today’s rows, best first (ADR 0133)',
      description:
        'Body `{ text, about?, timezone? }`, or `{ want, asked? }` with `want` `{ about, where: [{ column, test, value | or | days | than }], act: reach | list | watch | aim | hand | write, when: { kind: now | new | every, schedule? }, say?, direction?, top?: { column, n, least?, day? } }`. `or` is any of several values (ADR 0141). What was said and not used is in `unused`; `lost` is a “not” that was not understood. Nothing is set up: a way that does something is sent to …/workflow-designs as `way`. No model takes part.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj({
          text: { type: 'string', maxLength: 2000 },
          about: str,
          want: { type: 'object', additionalProperties: true },
          asked: { type: 'string', maxLength: 2000 },
          timezone: str,
        }),
      ),
      responses: {
        '200': ok(
          '{ ways: { asked, want, list, lists, columns: [{ header, kind, values }], words: { where, when, top }, rows: { of, count, headers, sample }, ways: [{ id, act, destination, where, title, does, strip, reaches, first: { headers, row }, left: [{ count, why }], yours, byHand, needs, because, best }], message, unused, lost, gap, noAddress, channel, byModel } | null }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/ways/rows': {
    post: {
      summary: 'Today’s rows of a want, up to 2,000, to look at or take along',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ want: { type: 'object', additionalProperties: true } }, ['want'])),
      responses: { '200': ok('{ headers, count, rows }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0139, 0140: work on a file, and the same for the next one ----
  '/workspaces/{workspaceId}/list-jobs': {
    get: {
      summary: 'The caller’s own pieces of work on files, the newest first (ADR 0139)',
      description: 'One is begun by asking for it in the chat with a list attached: `POST /ask` with `documents`.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ jobs: [{ jobId, title, at, is, files, used? }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}': {
    get: {
      summary: 'One piece of work: its steps with what each changed, the file from above, and what XO asks',
      description:
        'Worked out from the file and the steps each time; the file is never changed. A step comes from a closed set, and no cell of the result comes from a model.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      responses: {
        '200': ok(
          '{ job: { jobId, title, asked, at, is, files, unread, byModel?, steps: [{ key, n, say, tidy, on, cells, out, in, open, why?, missing?, samples }], questions, notes, count: { came, added, gone, joined, are }, cells, above?, table, sheets?, compared?, used?, every?, after?, replaces, next } }',
        ),
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/rows': {
    get: {
      summary: 'Its rows, a hundred at a time',
      description:
        '`show` is all, changed or out; of two lists held against each other gone, new, same or changed. Each cell says what stood there before.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        pathParam('jobId'),
        { name: 'show', in: 'query', required: false, schema: { type: 'string', enum: ['all', 'changed', 'out', 'gone', 'new', 'same'] } },
        { name: 'from', in: 'query', required: false, schema: { type: 'integer', minimum: 0 } },
      ],
      responses: { '200': ok('{ table: { head, rows: [{ at?, cells: [{ now, was?, by? }] }], total } }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/file': {
    get: {
      summary: 'The result as an Excel or a CSV file',
      description:
        'Excel holds days as days and amounts as amounts, and a second sheet with every cell that was changed: its row, before, after and why.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        pathParam('jobId'),
        { name: 'as', in: 'query', required: false, schema: { type: 'string', enum: ['xlsx', 'csv'] } },
        { name: 'marked', in: 'query', required: false, schema: { type: 'string', enum: ['1'] } },
      ],
      responses: {
        '200': {
          description: 'The file',
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', format: 'binary' } },
          },
        },
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/switch': {
    post: {
      summary: 'Switch one kind of change on or off',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({ key: { type: 'string' }, on: { type: 'boolean' } }, ['key', 'on'])),
      responses: { '200': ok('{ job }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/answer': {
    post: {
      summary: 'Answer what XO is not sure of',
      description:
        'Body `{ answers }`, by the id of each question: dmy or mdy for a day that can be two; yes or no for two spellings; newest, last, first or keep for a row that is there twice with different things in it; one or keep for rows that are the same all through.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({ answers: { type: 'object', additionalProperties: { type: 'string' } } }, ['answers'])),
      responses: { '200': ok('{ job }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/right': {
    post: {
      summary: 'Do what was only shown',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ job }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/use': {
    post: {
      summary: 'Keep the result in the workspace',
      description:
        'Where nothing of the file is missing in it, it takes the place of the file that came, which stays here as it was; otherwise it is a list of its own. 412 while something is still to be answered.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '201': ok('{ job, sourceId, name }'), '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-jobs/{jobId}/every': {
    post: {
      summary: 'Do the same to every file of this shape from now on (ADR 0140)',
      description:
        'A file that comes later with the same headings is done with the same steps and written the same way. What no file before it had is asked once. 412 while something is still to be answered.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '201': ok('{ recipe: { recipeId, name, at, here, runs }, job }'), '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/list-recipes': {
    get: {
      summary: 'What the caller has done to every file of a shape, and what came of each',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ recipes: [{ recipeId, name, at, here, runs: [{ at, sourceId, file, jobId, rows, cells, asks }] }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/list-recipes/{recipeId}/end': {
    post: {
      summary: 'Stop doing that',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('recipeId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ ended: true }'), ...standard() },
    },
  },
  // ---- ADR 0144, 0145: papers as a table, every value with its place on the paper ----
  '/workspaces/{workspaceId}/papers': {
    get: {
      summary: 'The caller’s own tables of papers, the newest first (ADR 0144)',
      description: 'One is begun in the chat with PDFs, scans or photos attached: `POST /ask` with `documents`, up to 40 at once.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ tables: [{ tableId, name, at, papers, rows, fresh, asks, every, kept }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}': {
    get: {
      summary: 'One table: its columns, its rows, and where on the paper each value stands',
      description:
        'A place is a page and four numbers, in parts of the page from its top left. `doubt` says why XO wants a value looked at: two (another place could be meant), guess, blurred (a scan that is not clear), order (day or month first), sum (it does not add up) or odd; `others` holds what else it could be. A value no paper gives is null and is never filled in. While `state` is reading, more rows come.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      responses: {
        '200': ok(
          '{ table: { tableId, name, at, state, read, of, lines, sum, left, columns: [{ title, kind, sum?, currency? }], rows: [{ paper, line?, cells: [{ value, text, kind, spot?, label?, currency?, doubt?, others?, by? } | null] }], papers: [{ sourceId, name, who?, state, why?, pages?, cut?, from?, twice?, fresh? }], asks, empty, every, kept?, also, like?, shown } }',
        ),
        ...standard(),
      },
    },
    delete: {
      summary: 'Forget a table',
      description: 'The papers stay in the workspace, and so does the list if it was kept.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      responses: { '200': ok('{ forgotten: true }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/file': {
    get: {
      summary: 'The table as an Excel or a CSV file',
      description:
        'Excel holds days as days and amounts as amounts, marks what is still to be looked at, and lists it with every value no paper gives on a second sheet.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        pathParam('tableId'),
        { name: 'as', in: 'query', required: false, schema: { type: 'string', enum: ['xlsx', 'csv'] } },
      ],
      responses: {
        '200': {
          description: 'The file',
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', format: 'binary' } },
          },
        },
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/page/{sourceId}/{page}': {
    get: {
      summary: 'One page of one of its papers, as a picture',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId'), pathParam('sourceId'), pathParam('page')],
      responses: {
        '200': { description: 'The page', content: { 'image/png': { schema: { type: 'string', format: 'binary' } } } },
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/value': {
    post: {
      summary: 'Settle one value: right, another one, typed, shown on the paper, or not there',
      description:
        'Body: which value (`paper`, `column`, and `line` where a paper has several rows) and one of `right: true`, `other` (its place among `others`), `value` (typed), `spot` (a place on the page; a point is enough) or `nothing: true`. What a person settled holds, whatever is read again later. A place that was shown is looked at first on papers of the same make, here and later (ADR 0145): `also` is how many more papers it changed at once. 412 where nothing can be read at that place.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(
        obj(
          {
            paper: str,
            column: { type: 'integer', minimum: 0 },
            line: { type: 'integer', minimum: 0 },
            right: { type: 'boolean', enum: [true] },
            other: { type: 'integer', minimum: 0 },
            value: str,
            spot: obj({ page: { type: 'integer', minimum: 1 }, x0: num01, y0: num01, x1: num01, y1: num01 }, [
              'page',
              'x0',
              'y0',
              'x1',
              'y1',
            ]),
            nothing: { type: 'boolean', enum: [true] },
          },
          ['paper', 'column'],
        ),
      ),
      responses: { '200': ok('{ table, also }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/right': {
    post: {
      summary: 'Everything XO asks about is right as it stands',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ table }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/columns': {
    post: {
      summary: 'Which columns, in the caller’s words, and whether each line on a paper is a row',
      description: 'The papers are read again for them. No columns: XO suggests them from what the papers say.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({ columns: { ...arr(str), maxItems: 16 }, lines: { type: 'boolean' } }, [])),
      responses: { '200': ok('{ table }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/papers': {
    post: {
      summary: 'Add papers, take one out, or count one that is there twice',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({ add: { ...arr(str), maxItems: 40 }, out: str, count: str }, [])),
      responses: { '200': ok('{ table }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/into': {
    post: {
      summary: 'Put these papers into another table of the caller',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({ tableId: str }, ['tableId'])),
      responses: { '200': ok('{ table }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/name': {
    post: {
      summary: 'Call it something else',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({ name: str }, ['name'])),
      responses: { '200': ok('{ table }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/seen': {
    post: {
      summary: 'The papers that came by themselves have been looked at',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ table }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/papers/{tableId}/keep': {
    post: {
      summary: 'Keep it as a list of the workspace, and let the next paper add its own row (ADR 0145)',
      description:
        'The list is like any other here: it can be asked about, watched and worked on. With `every: true` a paper of the same make that is uploaded or arrives from a connected folder is read and added, and the caller is told; `every: false` ends that.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('tableId')],
      requestBody: body(obj({ every: { type: 'boolean' } }, [])),
      responses: { '200': ok('{ table }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0152 to 0155: steps that lead to a day ----
  '/workspaces/{workspaceId}/roads': {
    post: {
      summary: 'A plan from its words: pasted from an assistant or a sheet, or asked for in a sentence (ADR 0152, 0153)',
      description:
        'Body: `text`. Steps, who does them, days, lengths and what waits for what are read by a program: tables, headings with bullets, numbered steps, plain lines. The answer is `{ road: null }` where the words are no plan. What was guessed stands in `guessed`, what was left out in `skipped`, what a step waits for and is not in the plan in `unknown`. It is a proposal until it is used.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, timezone: str }, ['text'])),
      responses: {
        '201': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
    get: {
      summary: 'The plans that are under way',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ roads: [{ roadId, name, at, day?, start, today, spare, ready?, count, used, handed?, ended, next? }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}': {
    get: {
      summary: 'One plan as it stands today: each step with its days and what it has to spare, and what still makes the day',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        ...standard(),
      },
    },
    delete: {
      summary: 'Take a plan away; the links of its people open nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok('{ removed }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/file': {
    get: {
      summary: 'The plan as an Excel file: a row for each step, and how the day stands',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok('an .xlsx file'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/say': {
    post: {
      summary: 'What somebody says of a plan: “the permit is done”, “the paint needs two more days”, “can we still make it?”',
      description: 'What follows is worked out and said in `said`. A question changes nothing and comes with `quiet`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/do': {
    post: {
      summary: 'One change to a plan',
      description:
        'Body: `change`, one of `done`, `undone`, `begun`, `later`, `stuck`, `who`, `long`, `when`, `after`, `free`, `add`, `drop`, `back`, `day`, `closed`, `rename`, `undo`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/way': {
    post: {
      summary: 'Take one of the ways that still make the day',
      description: 'Body: `turns`, as they stand in `ways`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ turns: { type: 'array' } }, ['turns'])),
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/steps': {
    post: {
      summary: 'Steps for a plan that has none: from words, or those of an earlier plan',
      description: 'Body: `text`, one step on each line, or `from`, the plan whose steps are taken.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ text: str, from: str }, [])),
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/times': {
    post: {
      summary: 'Let every step take as long as it really took here before (ADR 0155)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/use': {
    post: {
      summary: 'Say that this is the plan, or is not after all',
      description:
        'Body: `on`, true unless said otherwise. From then on what moves is held against it, and everybody on it has a page of their own.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/seen': {
    post: {
      summary: 'What people said on their pages was read',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/end': {
    post: {
      summary: 'A plan is over: the links of its people close',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/again': {
    post: {
      summary: 'The same steps for another day, with nothing done yet',
      description: 'Body: `day`; without one, the same weekday a year on.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ day: str }, [])),
      responses: {
        '201': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/letter': {
    get: {
      summary: 'What each would be told, who would be, and everybody’s own link',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('roadId')],
      responses: {
        '200': ok(
          '{ letter: { message, like?, to: [{ id, label, name }], without, noAddress? }, links: [{ name, url }], page?: { who, html } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/roads/{roadId}/send': {
    post: {
      summary: 'Write to the people of a plan: their steps, and a page to say how far they are (ADR 0154)',
      description:
        'Body: `sendFrom` names the email connection, `message` replaces the text and `to` names only some of them. The letters wait for a person’s yes. A caller with an API key confirms with a recent sign-in.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('roadId')],
      requestBody: body(obj({ sendFrom: str, message: { type: 'object' }, to: { type: 'array', items: str } }, [])),
      responses: {
        '201': ok(
          '{ road: { roadId, name, at, by, how, today, start, day?, before?, used, ended, work, closed, spare, ready?, finish, limit, count: { of, done, due, late, stuck }, steps: [{ id, title, part?, who, from, to, latest, days, open?, spare, tight, state, moved?, after: [{ on, guess? }], event?, hard?, off?, until?, stuck?, heard?, notes?, took?, means? }], parts, people: [{ name, open, now, heard?, mail?, page? }], string, ways: [{ words, turns, spare }], asks: [{ kind, step? }], guessed, skipped, unknown, byModel?, handed?, undo, factor?, news: [{ at, who, step, title, did, until?, why?, fresh }], sent?, earlier? }, said, step?, who?, show?, ask?, quiet? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  // ---- ADR 0156 to 0159: choosing between options ----
  '/workspaces/{workspaceId}/choices': {
    post: {
      summary: 'Options from their words: a table, a list or a sentence, and what is said to count (ADR 0156, 0157)',
      description:
        'Body: `text`. Options, prices with how often they are paid and whether tax is in them, and what else is said are read by a program. The answer is `{ choice: null }` where the words name no two options. Which one comes first follows from what counts and is worked out each time; what an option does not say is open and never filled in.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, timezone: str }, ['text'])),
      responses: { '201': ok(C_CHOICE), '400': R_400, ...standard() },
    },
    get: {
      summary: 'Choices somebody works on, those to be looked at again, and what was decided last',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ choices: [{ choiceId, name, at, today, options, says, decided?: { name, at }, look?, due?, handed?, views, asked }] }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}': {
    get: {
      summary:
        'One choice as it stands: each option with what it costs in all, what comes first by what counts, and what would change that',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('choiceId')],
      responses: { '200': ok(C_CHOICE), ...standard() },
    },
    delete: {
      summary: 'Take a choice away; the links of its people open nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/file': {
    get: {
      summary: 'The choice as an Excel file: side by side, how each price came about, and what was decided',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('choiceId')],
      responses: { '200': ok('an .xlsx file'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/page/{sourceId}/{page}': {
    get: {
      summary: 'A page an offer stands on, as a picture',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('choiceId'), pathParam('sourceId'), pathParam('page')],
      responses: { '200': ok('a picture'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/say': {
    post: {
      summary: 'What somebody says of a choice: “parking is a must”, “we are 60”, “the Old Mill came down to £900”',
      description: 'What follows is worked out and said in `said`. A question changes nothing and comes with `quiet`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/do': {
    post: {
      summary: 'One change to a choice',
      description:
        'Body: `change`, one of `counts`, `must`, `may`, `drop`, `better`, `need`, `value`, `price`, `tax`, `part`, `aside`, `back`, `aspect`, `rather`, `rename`, `undo`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/decide': {
    post: {
      summary: 'This one, and why: kept with what counted and what the others were (ADR 0158)',
      description: 'Body: `option`, and `why` in a few words. Only a person decides.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ option: str, why: str }, ['option'])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/open': {
    post: {
      summary: 'It is not decided after all',

      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],

      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/look': {
    post: {
      summary: 'Bring it up again on a day, or not any more',
      description: 'Body: `on`, a day that is still to come; without one it is not brought up.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ on: str }, [])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/went': {
    post: {
      summary: 'How it went, as somebody here says',
      description: 'Body: `how` is well, so or badly; `note` in a few words.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ how: str, note: str }, ['how'])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/again': {
    post: {
      summary: 'The same question again, from what counted then',

      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],

      responses: { '201': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/write': {
    post: {
      summary:
        'A letter to who made an offer: what is not said, or the price that would do; to read, change and send by a person (ADR 0157)',
      description: 'Body: `option`; `about` names what to ask for first, and `price` asks whether they can come down.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ option: str, about: str, price: { type: 'boolean' } }, ['option'])),
      responses: { '201': ok('{ draft }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/people': {
    post: {
      summary: 'Who is asked what counts for them (ADR 0159)',
      description: 'Body: `names`. Each has a page of their own, whose link stands in `links`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ names: { type: 'array', items: str } }, ['names'])),
      responses: { '200': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/letter': {
    get: {
      summary: 'What each would be told, who could be asked, and what their page looks like',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('choiceId')],
      responses: {
        '200': ok(
          '{ letter: { message, like?, to: [{ id, label, name }], without, noAddress? }, here: [{ name, mail }], page: { who, html } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/choices/{choiceId}/send': {
    post: {
      summary: 'Write to people and ask what counts for them; the letters wait for a yes (ADR 0159)',
      description:
        'Body: `names`, `sendFrom` the email connection, `message` replaces the text. A caller with an API key confirms with a recent sign-in.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('choiceId')],
      requestBody: body(obj({ names: { type: 'array', items: str }, sendFrom: str, message: { type: 'object' } }, [])),
      responses: { '201': ok(C_CHOICE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0164 to 0167: what was agreed in a meeting ----
  '/workspaces/{workspaceId}/meetings': {
    post: {
      summary: 'Notes of a meeting, however they were written: what was decided, who does what by when, and what is open (ADR 0164)',
      description:
        'Body: `text`. A program reads the notes; each thing keeps the line it was read from. What nobody plainly agreed to stands in `asks` until a person says what it is, and lines nothing was read from stand in `left`. Where it may be the next of a meeting that is kept, `maybe` names that one.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, timezone: str }, ['text'])),
      responses: { '201': ok(C_MEETING), '400': R_400, ...standard() },
    },
    get: {
      summary: 'The meetings that are followed, with what is open and late in each',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ meetings: [{ meetingId, name, day, next?, kept, handed?, says, open, late, questions, done, first? }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/meetings/agreed': {
    get: {
      summary: 'What was decided, or is open, in all meetings that are kept, the newest first; with `about`, only what is about it',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        { name: 'about', in: 'query', required: false, schema: { type: 'string', maxLength: 120 } },
        { name: 'what', in: 'query', required: false, schema: { type: 'string', enum: ['decided', 'open'] } },
      ],
      responses: {
        '200': ok('{ found: [{ meetingId, name, day, id, kind, text, line, who, by?, done?, now? }] }'),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}': {
    get: {
      summary: 'One meeting, as it stands today',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('meetingId')],
      responses: { '200': ok(C_MEETING), ...standard() },
    },
    delete: {
      summary: 'Take a meeting away; the pages of its people open nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/say': {
    post: {
      summary: 'Something said about it: “the grinder is ordered”, “Anna needs until Friday”',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/do': {
    post: {
      summary: 'One change, or what a line is',
      description:
        '`change.kind`: settle (`item`, `as`: task, decision, open or off, `who`), settle_all, take (`line`, `as`), done, undone, drop, back (`items`), who (`items`, `who`), by (`item`, `by`), stuck, answer, text, meet (`day`), name, apart (`no`, `match`) or undo.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/next': {
    post: {
      summary: 'These are the next notes of the meeting named in `maybe`, or are not: laid against what was open there (ADR 0165)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({ yes: { type: 'boolean' } }, ['yes'])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/keep': {
    post: {
      summary: 'This is what was agreed, or is not after all: from now on it is followed',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/seen': {
    post: {
      summary: 'What people said on their pages was read',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/end': {
    post: {
      summary: 'It is over: the pages of its people close',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/letter': {
    get: {
      summary: 'What each would be told, who would be, everybody’s own link, and the page as one of them sees it (ADR 0166)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('meetingId')],
      responses: { '200': ok('{ letter: { message, like?, to, without, noAddress? }, links: [{ name, url }], page? }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/meetings/{meetingId}/send': {
    post: {
      summary: 'The letters are got ready and wait for a person’s yes',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('meetingId')],
      requestBody: body(obj({ to: { type: 'array', items: str }, sendFrom: str, message: { type: 'object' } }, [])),
      responses: { '201': ok(C_MEETING), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0176 to 0178: letters and contracts others wrote ----
  '/workspaces/{workspaceId}/prints': {
    post: {
      summary: 'What counts in a letter or a contract somebody else wrote (ADR 0176)',
      description:
        'A program reads what each side has to do, may and may not do, what it costs, when and how it ends, and works the days out. Every point carries the place it stands at; sentences nothing was read from are listed in `left`, and topics it is silent on are marked `silent`. With `against`, the older version, the two are compared word by word. It says nothing on whether it is a good one, and is no legal advice.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, documentId: str, against: str, timezone: str }, [])),
      responses: { '201': ok(C_PRINT), '400': R_400, '412': R_412, ...standard() },
    },
    get: {
      summary: 'The letters and contracts that are kept, the one with the next day first',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ prints: [{ printId, name, kind, kept, handed?, sum, next?: { day, words, away, what, near?, late? }, flags }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}': {
    get: {
      summary: 'One of them, as it stands today',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('printId')],
      responses: { '200': ok(C_PRINT), ...standard() },
    },
    delete: {
      summary: 'Take it away; a document it was read from stays among the sources',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/ask': {
    post: {
      summary: 'A question about it, answered with its own words, or that it says nothing on that (ADR 0177)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok('{ answer: { said, lit?, places?, topic?, none?, print } }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/keep': {
    post: {
      summary: 'Keep it, so that its days come up in time; a newer version takes the place of the older one',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_PRINT), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/turn': {
    post: {
      summary:
        'Put right who this business is in it, or the day it started, was signed or came; every day that hangs on it is worked out again',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ other: { type: 'boolean' }, start: str, signed: str, paper: str }, [])),
      responses: { '200': ok(C_PRINT), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/done': {
    post: {
      summary: 'Tick off one thing it asks for, or take the tick back',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ point: str, on: { type: 'boolean' } }, ['point'])),
      responses: { '200': ok(C_PRINT), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/name': {
    post: {
      summary: 'What it is called here',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ name: str }, ['name'])),
      responses: { '200': ok(C_PRINT), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/end': {
    post: {
      summary: 'It does not count any more: its days come up no longer, and it stays to be read',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_PRINT), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/letter': {
    post: {
      summary: 'A letter to whoever wrote it, for a person to read, change and send',
      description:
        '`kind`: ask (the open questions ticked in `asks`, by their ids or in own words, and the `changes` to talk about), notice (that it ends, on the day XO worked out) or yes. It becomes a draft; nothing is sent.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('printId')],
      requestBody: body(
        obj(
          {
            kind: { type: 'string', enum: ['ask', 'notice', 'yes'] },
            asks: { type: 'array', items: str },
            changes: { type: 'array', items: str },
          },
          ['kind'],
        ),
      ),
      responses: { '201': ok('{ draft }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/prints/{printId}/days': {
    get: {
      summary: 'Its days still to come, as a file any calendar opens',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('printId')],
      responses: { '200': ok('an .ics file'), '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0180, 0181: what people said in their own words ----
  '/workspaces/{workspaceId}/voices': {
    post: {
      summary: 'A pile of what people said, out of a text or a document: sorted by what it is about and how it was meant (ADR 0180)',
      description:
        'Every person keeps their own words. A program takes them apart into things said, each praise, a complaint, a wish, a question or a mention, and puts each into one group. `dots` holds a letter for each person of a group (g, b, w, a, p; a capital where it must not be overlooked). The groups stay as they are when more is added. No model counts anything.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, documentId: str, name: str, timezone: str }, [])),
      responses: { '201': ok(C_PILE), '400': R_400, '412': R_412, ...standard() },
    },
    get: {
      summary: 'The piles that are kept, those with something not to be overlooked first',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ piles: [{ pileId, name, people, sum, serious, counts, news }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}': {
    get: {
      summary: 'One of them, as it stands',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('pileId')],
      responses: { '200': ok(C_PILE), ...standard() },
    },
    delete: {
      summary: 'Take it away; a document it was read from stays among the sources',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/said': {
    get: {
      summary: 'The words behind a number: those of a group, of one way of meaning it, of a month or with a word in them; 24 at a time',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        pathParam('pileId'),
        ...['group', 'tone', 'month', 'word', 'ids', 'skip'].map((name) => ({ name, in: 'query', required: false, schema: str })),
      ],
      responses: {
        '200': ok('{ said: [{ id, voice, text, from, to, tone, group?, who?, day?, mark?, serious? }], all }'),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/file': {
    get: {
      summary: 'Everything said as a spreadsheet, a line for each thing, with what it is about and how it was meant',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('pileId')],
      responses: { '200': ok('a .csv file'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/ask': {
    post: {
      summary: 'A question about it, answered from what was counted, with the words behind the answer (ADR 0181)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: {
        '200': ok('{ answer: { said, groups?, tone?, lit?, only?, open?, none?, words?, pile } }'),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/add': {
    post: {
      summary: 'More of the same: what is new is sorted into the groups that are there',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ text: str, documentId: str }, [])),
      responses: { '200': ok('{ pile, added }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/sort': {
    post: {
      summary: 'What a person puts right in the groups, or did about one of them',
      description:
        'name: a group is called otherwise. join: `group` takes in `with`. add: a group of its own, by its `words`. teach: whatever speaks of `words` goes into `group` from now on. drop: the group is taken apart. put: one thing said (`said`) goes into `group`, or into none (null), or was meant otherwise (`tone`). did: something was done about it on `day`, so that before and after are held against each other. All of it holds for what is added later.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(
        obj(
          {
            do: { type: 'string', enum: ['name', 'join', 'add', 'teach', 'drop', 'put', 'did', 'undid'] },
            group: str,
            with: str,
            name: str,
            words: { type: 'array', items: str },
            said: str,
            tone: str,
            day: str,
            note: str,
          },
          ['do'],
        ),
      ),
      responses: { '200': ok(C_PILE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/keep': {
    post: {
      summary: 'Keep it, so that the next ones are added to it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_PILE), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/name': {
    post: {
      summary: 'What it is called here',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ name: str }, ['name'])),
      responses: { '200': ok(C_PILE), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/end': {
    post: {
      summary: 'It does not go on any more; it stays to be read',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_PILE), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/mark': {
    post: {
      summary: 'Somebody was read, or answered; or not after all',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ voice: str, as: { type: 'string', enum: ['seen', 'answered'] }, on: { type: 'boolean' } }, ['voice', 'as'])),
      responses: { '200': ok(C_PILE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/voices/{pileId}/letter': {
    post: {
      summary:
        'A letter to the one who said `said`, or, without it, a page for all of them: you said, we did. It becomes a draft; nothing is sent',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pileId')],
      requestBody: body(obj({ said: str }, [])),
      responses: { '201': ok('{ draft }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0172 to 0175: things that are kept track of, and where each stands ----
  '/workspaces/{workspaceId}/tracks': {
    post: {
      summary: 'A tracker out of a sentence, a pasted table or the code of a page an assistant made (ADR 0172)',
      description:
        'A program reads what is known of each line and what each goes through. Stages nobody named are proposed (`guessed`), and what such lists often have as well stands in `ideas` until it is tapped. Of a page’s code only its longest list of plain values is read, and nothing of it is run.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, name: str, timezone: str }, ['text'])),
      responses: { '201': ok(C_TRACK), '400': R_400, ...standard() },
    },
    get: {
      summary: 'What is kept track of, what needs somebody first',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ tracks: [{ trackId, name, kept, handed?, sum, open, late, today, fresh, stages: [{ name, count, late?, end?, fell? }] }] }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}': {
    get: {
      summary: 'One tracker, with its lines',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('trackId')],
      responses: { '200': ok(C_TRACK), ...standard() },
    },
    delete: {
      summary: 'Take a tracker away, with its lines',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/say': {
    post: {
      summary: 'Something said about it: “Mrs Kay, lamp, flickers”, “the lamp is ready”, “what is late?”, “we also need the phone number”',
      description:
        'What is understood is done and can be taken back. Where several lines fit, `which` names them and what would be done; where no stage is called by what was said, `where` asks.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ text: str, line: str }, ['text'])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/shape': {
    post: {
      summary: 'One change to the tracker itself',
      description:
        '`change.kind`: name (`name`), field (`name`, `as`, `choices`, `unit`, `due`), no_field (`field`), field_name (`field`, `name`), stage (`name`, `after` or `before`), no_stage (`stage`), stage_name (`stage`, `name`), stages (`names`) or ideas (`ids`). Lines keep their stage; those of a stage that is taken away go to the one that says as much.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/keep': {
    post: {
      summary: 'It is used from now on, or not after all',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/lines': {
    post: {
      summary: 'One line, filled in by hand',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ values: { type: 'object' }, stage: str }, ['values'])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/lines/{lineId}': {
    get: {
      summary: 'What was said of a line, and the link to the page of whoever it is for',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('trackId'), pathParam('lineId')],
      responses: { '200': ok('{ line: { id, marks, url? } }'), ...standard() },
    },
    post: {
      summary: 'It got somewhere (`stage`), a value changed (`values`), a `note`, it is `still` as it was, or `off` the list',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId'), pathParam('lineId')],
      requestBody: body(
        obj({ stage: str, values: { type: 'object' }, note: str, still: { type: 'boolean' }, off: { type: 'boolean' } }, []),
      ),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/lines/{lineId}/tell': {
    post: {
      summary: 'Something for whoever the line is for: it stands on their page',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId'), pathParam('lineId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/undo': {
    post: {
      summary: 'The last change is taken back',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok(C_TRACK), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/means': {
    post: {
      summary: 'What people here say for a stage: “sorted” is Done. With `line`, that line goes there',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ said: str, stage: str, line: str }, ['said', 'stage'])),
      responses: { '200': ok(C_TRACK), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/link': {
    get: {
      summary: 'The link on which people outside add one, and the pages as they are seen (ADR 0175)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      responses: { '200': ok('{ link: { open, url?, asks, pages } }'), ...standard() },
    },
    post: {
      summary: 'The page is opened or closed; with `fresh`, new links, and the old ones open nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({ open: { type: 'boolean' }, fresh: { type: 'boolean' } }, [])),
      responses: { '200': ok('{ link: { open, url?, asks, pages } }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/end': {
    post: {
      summary: 'It is over: its links open nothing any more, and its lines stay',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('trackId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok(C_TRACK), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/tracks/{trackId}/file': {
    get: {
      summary: 'Every line and what was said of each, as an Excel file',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('trackId')],
      responses: { '200': ok('an .xlsx file'), ...standard() },
    },
  },
  '/where/{token}': {
    get: {
      summary: 'The page to add one, or the page of one line that shows where it stands: no account and no script (HTML; ADR 0175)',
      description:
        'No credential: the token in the address is the key to one page. The page of a line shows what whoever wrote it gave, its stage, the day it is meant to be done by and what was said to them; no note, and nobody else. Every token that opens nothing gets the same 404 page.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html)'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'The page’s form: one more with up to four photos, or a word about one’s own',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'multipart/form-data': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '303': ok('Kept: on to the page that shows where it stands'),
        '404': ok('The link opens nothing'),
        '422': ok('The page again, saying what to correct'),
        '429': ok('Too many at once'),
      },
    },
  },
  // ---- ADR 0168 to 0171: the way something is done here, and whether it was ----
  '/workspaces/{workspaceId}/routines': {
    post: {
      summary: 'A checklist, instructions or a sentence, read into steps (ADR 0168)',
      description:
        'Body: `text`. A program reads the steps; each is answered with a tick, a number with its limits, a photo, a choice, yes or no, or words. A step whose words leave that open has `ask` until a person settles it, and lines nothing was made of stand in `left`. Where no step was named, `ideas` are offered and none of them is on the list.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, timezone: str }, ['text'])),
      responses: { '201': ok(C_ROUTINE), '400': R_400, ...standard() },
    },
    get: {
      summary: 'The lists people go through, what needs somebody first',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ routines: [{ routineId, name, whenSays, kept, handed?, says, state?, done, of, raised, under, cells }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}': {
    get: {
      summary: 'One list, with its days, its readings and what was raised',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('routineId')],
      responses: { '200': ok(C_ROUTINE), ...standard() },
    },
    delete: {
      summary: 'Take a list away, with everything that was gone through',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/say': {
    post: {
      summary: 'Something said about it: “the fridge below 4”, “windows only on Fridays”, “was it done yesterday?”',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/do': {
    post: {
      summary: 'One change',
      description:
        '`change.kind`: settle (`step`, `as`: a kind of answer or off), settle_all, take (`line`), ideas (`ids`), drop (`steps`), only (`step`, `days`), move (`step`, `to` first or last, or `before` or `after`), step (`step`, `as`, `min`, `max`, `unit`, `text`, `note`, `otherwise`, `choices`), when (`when`), name, improve (`key`, `yes`) or undo.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/keep': {
    post: {
      summary: 'People go through it from now on, and its link opens; or not after all',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/begin': {
    post: {
      summary: 'A run for somebody or something, with a link of its own',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({ for: str }, ['for'])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/answers': {
    post: {
      summary: 'Gone through here, by whoever is signed in: some steps, or all that are left with `all`',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({ answers: { type: 'array', items: { type: 'object' } }, all: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/raised/{matterId}': {
    post: {
      summary: 'What came of something that was raised: it stands on the page next time; without `text`, nothing has to come of it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId'), pathParam('matterId')],
      requestBody: body(obj({ text: str }, [])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/link': {
    get: {
      summary: 'The link, one for each run that is open, and the page as it is seen (ADR 0169)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      responses: { '200': ok('{ link: { open, url?, runs: [{ for, run, url }], pages } }'), ...standard() },
    },
    post: {
      summary: 'A new link; the old one opens nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ link: { open, url?, runs, pages } }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/end': {
    post: {
      summary: 'It is over: its link opens nothing any more, and its days stay',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('routineId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok(C_ROUTINE), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/routines/{routineId}/file': {
    get: {
      summary: 'Everything that was gone through as an Excel file: a row for each time, a column for each step',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('routineId')],
      responses: { '200': ok('an .xlsx file'), ...standard() },
    },
  },
  // ---- ADR 0160 to 0163: sums and the team’s calculators ----
  '/workspaces/{workspaceId}/sums': {
    post: {
      summary: 'A sum from its words, or from formulas as another assistant writes them (ADR 0160, 0161)',
      description:
        'Body: `text`. A program reads the numbers and works out what is asked: a total, how many cover the costs, a price, what is left, how long it lasts. The answer is `{ sum: null }` where it reads none. Numbers that were said and are not used stand in `unused`.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, timezone: str }, ['text'])),
      responses: { '201': ok(C_SUM), '400': R_400, ...standard() },
    },
    get: {
      summary: 'The team’s calculators, and how many asked for a price on their pages',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ sums: [{ sumId, name, at, says, kept?, page?, waiting, enquiries }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}': {
    get: {
      summary: 'One sum, worked out as it stands; numbers from the business’s own lists are looked up again',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('sumId')],
      responses: { '200': ok(C_SUM), ...standard() },
    },
    delete: {
      summary: 'Take a sum away; its page opens nothing any more',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/say': {
    post: {
      summary: 'What somebody says of a sum: “at £14”, “what price for 100 people?”, “£300 left over”',
      description: 'What follows is worked out and said in `said`. A question changes nothing and comes with `quiet`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: { '200': ok(C_SUM), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/do': {
    post: {
      summary: 'One change to a sum',
      description:
        'Body: `change`, one of `set`, `off`, `on`, `goal`, `turn`, `add`, `percent`, `name`, `call`, `keep`, `loose`, `sure`, `figure`, `own`, `board`, `undo`.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId')],
      requestBody: body(obj({ change: { type: 'object' } }, ['change'])),
      responses: { '200': ok(C_SUM), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/use': {
    post: {
      summary: 'Use a calculator: a sum of its own, and the calculator stays as it is (ADR 0162)',
      description: 'Body: `text` says what is different this time, like “8 hours, £120 materials”.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId')],
      requestBody: body(obj({ text: str, timezone: str }, [])),
      responses: { '201': ok(C_SUM), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/figures/{quantity}': {
    get: {
      summary: 'Figures of the business’s own lists that a number could be (ADR 0162)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('sumId'), pathParam('quantity')],
      responses: { '200': ok('{ figures: [{ ask, shown, list, value }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/file': {
    get: {
      summary: 'The sum as an Excel file whose lines are formulas',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('sumId')],
      responses: { '200': ok('an .xlsx file'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/page': {
    post: {
      summary: 'The page customers see: opened or closed, what they may set and how far (ADR 0163)',
      description:
        'Body: `on`, `title`, `note`, `asks` with `id`, `label`, `low`, `high`; `renew` gives a new link, and the old one opens nothing. How the price is worked out never stands on it.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('sumId')],
      requestBody: body(
        obj(
          {
            on: { type: 'boolean' },
            title: str,
            note: str,
            asks: { type: 'array', items: { type: 'object' } },
            renew: { type: 'boolean' },
          },
          ['on'],
        ),
      ),
      responses: { '200': ok(C_SUM), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/look': {
    get: {
      summary: 'What the page for customers looks like',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId')],
      responses: { '200': ok('{ html }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/sums/{sumId}/enquiries/{enquiryId}': {
    post: {
      summary: 'Somebody who asked for a price: looked at, or answered with a letter to read and send',
      description: 'Body: `write` true writes the letter; a person reads, changes and sends it.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('sumId'), pathParam('enquiryId')],
      requestBody: body(obj({ write: { type: 'boolean' } }, [])),
      responses: { '200': ok(C_SUM), '201': ok('{ sum, draft }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0148 to 0151: who goes where and when ----
  '/workspaces/{workspaceId}/placings': {
    post: {
      summary: 'A plan from its words: a rota, turns, times, seats, groups, or things shared out (ADR 0148, 0149)',
      description:
        'Body: `text`. What is to be planned, for whom and under which rules is read by a program and held against the lists of the workspace; the plan is worked out by a second one that never breaks a rule to fill a place, and looked at by a third. What was taken for granted stands in `guessed`, what was used for nothing in `doubts`, and why a place stays empty in `gaps`, with what each single change would do. It is kept as a proposal: nobody is told, and it counts as nothing until it is used.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ text: str, about: str, timezone: str }, ['text'])),
      responses: {
        '201': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
    get: {
      summary: 'The plans that are used',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ placings: [{ placingId, name, kind, at, by, from?, to?, people, missing, used, over }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}': {
    get: {
      summary: 'One plan as it stands: the board, everybody on it, the rules, and what stays empty',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('placingId')],
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? } }',
        ),
        ...standard(),
      },
    },
    delete: {
      summary: 'Take a plan away; letters that were sent stay sent',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      responses: { '200': ok('{ removed }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/could': {
    get: {
      summary: 'Who could take a place, and what stands in the way of everybody else',
      description: 'Query: `place`, and `leaving` for those who are to go.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        pathParam('placingId'),
        { name: 'place', in: 'query', required: true, schema: str },
        { name: 'leaving', in: 'query', required: false, schema: str },
      ],
      responses: { '200': ok('{ place, can: [{ unit, has, less }], cannot: [{ unit, why }], ways: [{ unit, words }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/file': {
    get: {
      summary: 'The plan as an Excel file: the board, each one’s own part, and a row for each place somebody has',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('placingId')],
      responses: { '200': ok('an .xlsx file'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/say': {
    post: {
      summary: 'What somebody says of a plan that stands: “Ben is ill on Thursday”, “one more on Friday”',
      description: 'A plan that is used is mended with as few changes as can be; one that is not is worked out again.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ text: str }, ['text'])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/change': {
    post: {
      summary: 'Another number, day or hour; a rule put in, switched off or taken out',
      description:
        'One of `set` (fields of the plan), `rule` (with `mend: true` when it is for once), `switch` ({ id, on }) and `remove` (an id).',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(
        obj(
          {
            set: { type: 'object' },
            rule: { type: 'object' },
            mend: { type: 'boolean' },
            switch: obj({ id: str, on: { type: 'boolean' } }, ['id', 'on']),
            remove: str,
          },
          [],
        ),
      ),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/move': {
    post: {
      summary: 'Somebody moved by a person here: nothing else moves, and what it breaks is shown, not forbidden',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ unit: str, to: str, from: str, instead: str }, ['unit'])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/mend': {
    post: {
      summary: 'What is empty or breaks a rule put right, with everybody else where they are',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/another': {
    post: {
      summary: 'Another plan that is as good; whoever was put somewhere by hand stays',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/undo': {
    post: {
      summary: 'As it was before the last change',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/use': {
    post: {
      summary: 'This is the plan; or it is not, after all',
      description: 'A plan that is used counts once as a finished piece of work, and from now on it is only mended.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, [])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/again': {
    post: {
      summary: 'The same for the days after it, or for days that are named',
      description: 'Rules for one day stay behind; late ones, weekends and turns go to whoever had fewer in the plans before.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ from: str, to: str }, [])),
      responses: {
        '201': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/letter': {
    get: {
      summary: 'What everybody would be told: the letter with its fields, the first one filled in, and who has no address',
      description: 'After a change, only those it changed for.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      responses: { '200': ok('{ letter: { message, like?, to: [{ id, label }], without, changed } }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/send': {
    post: {
      summary: 'Letters with each one’s own part, got ready and waiting for a yes (ADR 0150)',
      description:
        'They go as a whole job of the one engine: nothing leaves before a person’s yes. After a change only those get one for whom something is new. Needs the manage permission, a recent sign-in, and a mailbox (`sendFrom`) outside a sandbox.',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ sendFrom: str, message: { type: 'object' } }, [])),
      responses: {
        '201': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/ask': {
    post: {
      summary: 'Ask them when they can, on pages of their own (ADR 0151)',
      description:
        'Without a body: the question as it would be asked, to be started with POST …/gatherings. With `gatherId`: they were asked, and the plan goes by what they say, and by the list for whoever has not answered.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({ gatherId: str }, [])),
      responses: {
        '200': ok(
          '{ draft } or { placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/placings/{placingId}/hear': {
    post: {
      summary: 'What they said is taken into the plan',
      description: 'Only for this plan: the list is not changed.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('placingId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ placing: { placingId, name, kind, at, by, from?, to?, people, missing, used, over, asked, spec, cols: [{ id, label, sub?, sum? }], rows: [{ name, sub? }], folk: [{ id, label, short, mail, n, sorts, before?, most?, can?, unsaid?, odd?, gone?, tags, paint?, set? }], places: [{ id, col, row?, day?, words, min, max, here, pinned, missing, wrong?, sum? }], tiles: [{ id, kind, short, off, must, faults, now?, at, from?, eased? }], offers: [{ id, short, rule }], gaps: [{ place, words, missing, why, ways: [{ unit, words }] }], left, best, even?, met?, history?, paint?, guessed, unknown, twice, doubts, byModel?, hints: [{ words, tap?, set?, turn? }], lists, unsure?, list?, undo, cannot?, letters, sent?, asking? }, said?, place? }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  // ---- ADR 0146, 0147: getting what is missing from people ----
  '/workspaces/{workspaceId}/gatherings/look': {
    post: {
      summary: 'What is wanted from people, seen before anybody is asked (ADR 0146)',
      description:
        'Body: `text`, or a changed `plan`. The answer says who lacks what in the list, the page of the first of them as documents (one for each thing, and the end), the letter and the reminder filled in for them, and what else would be worth asking. What is not asked for through a link (passwords, bank and card details, identity numbers and papers) is named in `refused`. Nothing is sent and nothing is kept.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            text: str,
            plan: { type: 'object' },
            asked: str,
            about: str,
            timezone: str,
            refused: arr(str),
            doubts: arr(str),
            lists: arr(str),
          },
          [],
        ),
      ),
      responses: {
        '200': ok(
          '{ draft: { asked, plan, list?, lists, unsure?, columns, who, meant, people, count, more, lack, offers, refused, doubts, pages, letters?, remind?, canMail, noPlace?, cannot? } | null }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings': {
    get: {
      summary: 'Everybody who was asked for something, and how far they are',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ gatherings: [{ gatherId, name, at, by, mode, count, until?, closes, over, fresh, waits }] }'),
        ...standard(),
      },
    },
    post: {
      summary: 'Ask them: each on a page of their own, or anybody with one link (ADR 0146)',
      description:
        '`how: "mail"` gets a letter ready for each person who lacks something, as a whole job of the one engine: it waits for a yes, and reminders go only to whoever still owes something. It needs the manage permission, a mailbox (`sendFrom`) and the public address of the instance. `how: "links"` makes the links and writes to nobody. A plan with `mode: "open"` is one page that anybody with the link may fill in; each answer is a row of a list here.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            plan: { type: 'object' },
            asked: str,
            timezone: str,
            how: { type: 'string', enum: ['mail', 'links'] },
            letters: { type: 'object' },
            sendFrom: str,
          },
          ['plan', 'how'],
        ),
      ),
      responses: {
        '201': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}': {
    get: {
      summary: 'One of them: each person, each thing, and what is to be looked at',
      description:
        'The way to somebody’s page (`path`) is shown to whoever may author. `look` says what is odd about an answer: nothing of it is in the list before somebody says it is right.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('gatherId')],
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/file': {
    get: {
      summary: 'The answers as an Excel file, with what is still to be looked at marked',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('gatherId')],
      responses: { '200': ok('The file'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/right': {
    post: {
      summary: 'What was odd is right: it may go into the list',
      description: 'Without `piece`: all of theirs, and what they wrote when they said that it is not for them.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({ person: str, piece: str }, ['person'])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/again': {
    post: {
      summary: 'Ask somebody for one thing once more, with the reason',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({ person: str, piece: str, why: str }, ['person', 'piece'])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/type': {
    post: {
      summary: 'Type an answer in for somebody who said it on the phone',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({ person: str, piece: str, value: str }, ['person', 'piece', 'value'])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/off': {
    post: {
      summary: 'They need nothing more from us, or do after all',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({ person: str, off: { type: 'boolean' } }, ['person', 'off'])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/fill': {
    post: {
      summary: 'Whether answers go into the list by themselves',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({ on: { type: 'boolean' } }, ['on'])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/links': {
    post: {
      summary: 'New links for everybody; the old ones stop',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/seen': {
    post: {
      summary: 'The caller has looked; what came is put into the list now',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/gatherings/{gatherId}/end': {
    post: {
      summary: 'Close the pages; letters that wait for a yes are taken back',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('gatherId')],
      requestBody: body(obj({}, [])),
      responses: {
        '200': ok(
          '{ gathering: { gatherId, name, mode, at, by, asked, asks, until?, closes, over, fresh, waits, count: { people, done, some, opened, waiting, off, look, pieces, in, asks }, people: [{ id, label, mail, standing, pieces: [{ id, ask, of?, state, value?, files?, had?, look?, cannot?, check?, read?, at? }], later?, off?, path? }], more, tally: [{ ask, n, look?, sum?, mean?, bars?: [{ label, count }], rest? }], twice?, how, list?, fills, filled?, place, path?, job? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/steps/{token}': {
    get: {
      summary: 'Somebody’s own steps of a plan, where they say how far they are (ADR 0154)',
      description:
        'A web page. The link is the key; one that opens nothing answers 404 without saying why. It shows nothing of anybody else.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('an HTML page'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'Say of one step: done, on track, done by another day, or stuck (ADR 0154)',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('an HTML page that asks for the day or the reason'),
        '303': ok('Kept; the page again'),
        '404': ok('The link opens nothing'),
        '422': ok('The page with what was wrong'),
        '429': ok('Too many at once'),
      },
    },
  },
  '/weigh/{token}': {
    get: {
      summary: 'Somebody’s own page, where they say what counts for them before they see what the others said (ADR 0159)',
      description: 'A web page. The link is the key; one that opens nothing answers 404 without saying why.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('an HTML page'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'Say what counts, which one they would take, and why (ADR 0159)',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('an HTML page that says what was decided'),
        '303': ok('Kept; where that leads'),
        '404': ok('The link opens nothing'),
        '422': ok('The page with what was wrong'),
        '429': ok('Too many at once'),
      },
    },
  },
  '/agreed/{token}': {
    get: {
      summary: 'Somebody’s own page: what they said they would do in a meeting, and what was decided (ADR 0166)',
      description: 'A web page without a script. The link is the key; one that opens nothing answers 404 without saying why.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('an HTML page'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'Say that something is done, needs until another day, is stuck, or is not done after all (ADR 0166)',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('an HTML page that asks until when, or what is in the way'),
        '303': ok('Kept; the page again'),
        '404': ok('The link opens nothing'),
        '422': ok('The page with what was wrong'),
        '429': ok('Too many at once'),
      },
    },
  },
  '/do/{token}': {
    get: {
      summary: 'The page a list is gone through on: one step at a time, with no account and no script (HTML; ADR 0169)',
      description:
        'No credential: the token in the address is the key to one list, or to one run of it. It names nobody. `r` and `h` say which run and which hand; every token that opens nothing gets the same 404 page.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html)'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'The page’s form: begin with a name, one answer, a photo, not today and why, or something the others should know',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'multipart/form-data': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('Asked what was done about it, where it is not as it should be (text/html)'),
        '303': ok('Kept: on to the next step'),
        '404': ok('The link opens nothing'),
        '413': ok('Too large'),
        '422': ok('The page again, saying what to correct'),
        '429': ok('Too many at once'),
      },
    },
  },
  '/price/{token}': {
    get: {
      summary: 'A price page of the business: a few numbers to set, and what that would cost (ADR 0163)',
      description:
        'A web page. The link is the key; one that opens nothing answers 404 without saying why. The numbers are given as `v_<id>`.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('an HTML page'), '404': ok('The link opens nothing'), '422': ok('The page with what was wrong') },
    },
    post: {
      summary: 'Ask the business for it, with a name and a way to be reached (ADR 0163)',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '303': ok('Kept'),
        '404': ok('The link opens nothing'),
        '422': ok('The page with what was wrong'),
        '429': ok('Too many at once'),
      },
    },
  },
  '/asked/{token}': {
    get: {
      summary: 'Somebody’s own page: one thing at a time, with no account (HTML; ADR 0147)',
      description:
        'No credential: the token in the address is the key to one person’s page, or to the page anybody may open. It holds nothing about anybody else. Every token that opens nothing gets the same 404 page.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html)'), '404': ok('The link opens nothing') },
    },
    post: {
      summary: 'The page’s form: one answer, a file, a day to be reminded on, or that it is not for them',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'multipart/form-data': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('Asked whether it is right (text/html)'),
        '303': ok('Taken: on to the next thing'),
        '404': ok('The link opens nothing'),
        '413': ok('Too large'),
        '422': ok('The page again, saying what to correct'),
        '429': ok('Too many at once'),
      },
    },
  },
  // ---- ADR 0142, 0143: the whole job, said in one go and seen through ----
  '/workspaces/{workspaceId}/whole-jobs/look': {
    post: {
      summary: 'Several steps said in one go, as a line, tried on today’s rows (ADR 0142)',
      description:
        'Body `{ text, about?, timezone? }` for words, or `{ plan, asked?, timezone? }` for a plan that was changed; `through: true` adds what sees one email to its end (who is left is reminded, and the caller told). Nothing starts. `job` is null where the words are no job of several steps. Each step says how many it is for today; a letter comes with its wording as the first person would get it; `doubts` holds the words XO did not understand, on the step they were said for; `offers` are steps that seem to be missing, each as the plan with it.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            text: { type: 'string' },
            about: { type: 'string' },
            plan: { type: 'object', additionalProperties: true },
            asked: { type: 'string' },
            timezone: { type: 'string' },
            through: { type: 'boolean' },
          },
          [],
        ),
      ),
      responses: {
        '200': ok(
          '{ job: { asked, plan, name, list?, lists, unsure?, columns, where, who?, start, count, names, open?, done?, stops: [{ id, title, when, do, who, count, only?, letter?: { message, reaches, noAddress, first? }, again?, ask?, picture?, to?, note?, doubts, tidy? }], offers: [{ id, title, why, plan }], unknown, writes, noMail?, cannot?, byModel? } | null }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs': {
    get: {
      summary: 'Every whole job kept here, and where each stands',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ jobs: [{ jobId, name, by, byName, at, start, state: yes|asked|going|between|finished|blind|held, rounds, list?, open?, done?, stops: [{ id, title, when, do, who, here, waits: [{ workflowId, runId, count }], ask?, day?, draftId?, picture? }], account?: { all, done, left, through, gone, at, waiting, missed }, next?, held?, blind?, news }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Start a whole job (ADR 0143)',
      description:
        'Body `{ plan, asked?, timezone?, added?, sendFrom? }`. Whoever writes to people with it needs `manage` and, outside a sandbox, names the mailbox in `sendFrom` after a recent sign-in. Each step that writes becomes a workflow; its emails wait for a person’s yes each time. 412 when XO asks something about the list first (`context.jobId` is that piece of work), when no column tells one row from another, or when there is no mailbox. The same job already going is answered with that one. Audited with ids and counts.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            plan: { type: 'object', additionalProperties: true },
            asked: { type: 'string' },
            timezone: { type: 'string' },
            added: { type: 'array', items: { type: 'string', enum: ['remind', 'tell_left', 'call', 'thank', 'every_month'] } },
            sendFrom: { type: 'string' },
          },
          ['plan'],
        ),
      ),
      responses: { '201': ok('{ job }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}': {
    get: {
      summary: 'One job: who is where, what waits, and what came of everybody',
      description:
        'Everybody who ever came on is in exactly one place: at a step, done, still open at the end, to the end, or not on the list any more. The parts of `account` add up to `all`.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      responses: {
        '200': ok(
          '{ job: { …as in the list, asked, where, people: [{ key, label, at?, day?, waits?, end?, ended?, missed?, phone? }], more, old } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/file': {
    get: {
      summary: 'The Excel file of a step: the rows it was for as they are now, or the figures as they were then',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId'), { name: 'of', in: 'query', required: true, schema: { type: 'string' } }],
      responses: {
        '200': {
          description: 'The file',
          content: {
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': { schema: { type: 'string', format: 'binary' } },
          },
        },
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/again': {
    post: {
      summary: 'From the beginning, with whoever is on the list now',
      description: 'The time before is over with it: whoever was still on it is counted as left. Its letters wait for a yes as before.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ job }'), '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/go-on': {
    post: {
      summary: 'Look again now, and do what is due',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ job }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/time': {
    post: {
      summary: 'What a step waits for has come: it goes on',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({ stop: { type: 'string' } }, ['stop'])),
      responses: { '200': ok('{ job }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/off': {
    post: {
      summary: 'Somebody needs nothing more, whatever the list says',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({ who: { type: 'array', items: { type: 'string' } } }, ['who'])),
      responses: { '200': ok('{ job }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/name': {
    post: {
      summary: 'Give it another name; asked for by it in the chat, it is ready again',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({ name: { type: 'string', maxLength: 80 } }, ['name'])),
      responses: { '200': ok('{ job }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/seen': {
    post: {
      summary: 'The caller has seen what they were told',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ ok: true }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/whole-jobs/{jobId}/end': {
    post: {
      summary: 'End it: nobody is written to any more, and what waits for a yes is taken back',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('jobId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ ok: true }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/drafts': {
    get: {
      summary: 'The caller’s own pages, the newest first (ADR 0137)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ drafts: [{ draftId, title, what, called, at, open, begins, done? }] }'), ...standard() },
    },
    post: {
      summary: 'Write a page from words: a message, lines with a total, a summary, steps or a notice',
      description:
        'Body `{ text }`. Every figure, day and name comes from the records and is a fact with where it stands; what only a person knows is a blank with sentences to choose from. A model, where one is chosen, writes words with numbered facts and never their values. Nothing is sent. 412 where nothing here says anything for it.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ text: { type: 'string' } }, ['text'])),
      responses: {
        '201': ok(
          '{ draft: { draftId, asked, at, what, called, title, subject?, to?, text, spans, facts, blanks, pick?, leftOut?, against?, every?, byModel?, rules, open, sends, many, done? } }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}': {
    get: {
      summary: 'One page, with what each part of it comes from',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '200': ok(
          '{ draft: { draftId, asked, at, what, called, title, subject?, to?, text, spans, facts, blanks, pick?, leftOut?, against?, every?, byModel?, rules, open, sends, many, done? } }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/again': {
    post: {
      summary: 'Write it again about another row, for somebody by name, or with the rows that were left out',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({ row: { type: 'integer', minimum: 0 }, who: { type: 'string' }, all: { type: 'boolean' } }, [])),
      responses: {
        '200': ok(
          '{ draft: { draftId, asked, at, what, called, title, subject?, to?, text, spans, facts, blanks, pick?, leftOut?, against?, every?, byModel?, rules, open, sends, many, done? } }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/facts/{factId}': {
    get: {
      summary: 'Where a fact stands, looked up now: its row, how it was worked out with its picture, or its sentence',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId'), pathParam('factId')],
      responses: { '200': ok('{ fact: { kind: row | figure | text | day | name, … } }'), '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/fill': {
    post: {
      summary: 'Fill what was left open; the sums on the page are added up again',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({ label: { type: 'string' }, say: { type: 'string' } }, ['label', 'say'])),
      responses: {
        '200': ok(
          '{ draft: { draftId, asked, at, what, called, title, subject?, to?, text, spans, facts, blanks, pick?, leftOut?, against?, every?, byModel?, rules, open, sends, many, done? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/text': {
    post: {
      summary: 'The text as the person made it; the sums on it are added up again',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({ text: { type: 'string' }, subject: { type: 'string' } }, ['text'])),
      responses: {
        '200': ok(
          '{ draft: { draftId, asked, at, what, called, title, subject?, to?, text, spans, facts, blanks, pick?, leftOut?, against?, every?, byModel?, rules, open, sends, many, done? } }',
        ),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/word': {
    get: {
      summary: 'The page as a Word file',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      responses: {
        '200': {
          description: 'A .docx',
          content: {
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document': { schema: { type: 'string', format: 'binary' } },
          },
        },
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/done': {
    post: {
      summary: 'It was sent, copied, taken, kept or made for many: what was changed in it is learned from',
      description:
        'What the person changed is held against what XO wrote (ADR 0136). The same change in two pages comes back in `ask`, once: only a person makes it a rule.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({ how: { type: 'string', enum: ['sent', 'opened', 'copied', 'word', 'kept', 'many'] } }, ['how'])),
      responses: { '200': ok('{ draft, ask: [{ key, say, times }] }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/ways': {
    post: {
      summary: 'Send it to the one it is for, or make it for everybody like that one: a way, read and approved like any',
      description:
        'With `every` the facts of that row are fields again; a page that says something about one person alone is refused with 412. `same` names what everybody would get alike. Nothing is sent by this.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({ every: { type: 'boolean' } }, [])),
      responses: { '200': ok('{ ways, same: [string] }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/keep': {
    post: {
      summary: 'Keep it as a finished document, so that its figures stay right (ADR 0127)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({}, [])),
      responses: { '201': ok('{ docId, figures }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/drafts/{draftId}/end': {
    post: {
      summary: 'Throw it away',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('draftId')],
      requestBody: body(obj({}, [])),
      responses: { '200': ok('{ ended: true }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/writing': {
    get: {
      summary: 'The rules this business writes by, and what to ask about (ADR 0136)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ rules: [{ key, say, factId }], ask: [{ key, say, times }] }'), ...standard() },
    },
    post: {
      summary: 'Yes or no to a change people keep making: with a yes it is a line of the team’s memory',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ key: { type: 'string' }, yes: { type: 'boolean' } }, ['key', 'yes'])),
      responses: { '200': ok('{ rules, ask }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/scheduled-tasks': {
    post: {
      summary: 'Scheduled tasks of another assistant, and what each becomes here; nothing is switched on (ADR 0138)',
      description:
        'Body `{ tasks: [{ name, prompt, cron? | when? }], timezone }`, up to 40. Each is tried on what the workspace holds. `on` is what `POST /watches` takes to keep it; `ask` is work on a list, for the chat, whose approval belongs to a person.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(
        obj({ tasks: { type: 'array', items: { type: 'object', additionalProperties: true } }, timezone: { type: 'string' } }, ['tasks']),
      ),
      responses: {
        '200': ok('{ tasks: [{ name, schedule?, when?, whenWhy?, is: page | figure | work | nothing, line?, on?, ask?, without? }] }'),
        '400': R_400,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/watches': {
    get: {
      summary: 'What the caller asked to be told about, and what was said (ADR 0134)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ watches: [{ watchId, name, kind, want | view | ask, since, mail, now, looked, blind, told: [{ at, line, count, blind, seen, draftId? }] }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Ask to be told: another row like these, a figure past a number, or a figure or a page at a time of day or week',
      description:
        'Body `{ on, name?, mail? }` with `on` `{ kind: "rows", want }`, `{ kind: "figure", view, than: over | under, n }` `{ kind: "regular", view, schedule }` or `{ kind: "page", ask, schedule }`, a page written afresh at that time. What is there already is no news. The same again is the same watch. Said once, in XO and, with `mail`, by email without a row or a name in it.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ on: { type: 'object', additionalProperties: true }, name: str, mail: { type: 'boolean' } }, ['on'])),
      responses: { '201': ok('{ watch }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/watches/{watchId}/seen': {
    post: {
      summary: 'What was said has been seen',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('watchId')],
      responses: { '200': ok('{ watch }'), ...standard(['404', ok('No such watch of this caller')]) },
    },
  },
  '/workspaces/{workspaceId}/watches/{watchId}/mail': {
    post: {
      summary: 'By email as well, or not',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('watchId')],
      requestBody: body(obj({ mail: { type: 'boolean' } }, ['mail'])),
      responses: { '200': ok('{ watch }'), '400': R_400, ...standard(['404', ok('No such watch of this caller')]) },
    },
  },
  '/workspaces/{workspaceId}/watches/{watchId}/end': {
    post: {
      summary: 'Stop looking',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('watchId')],
      responses: { '200': ok('{ ended }'), ...standard(['404', ok('No such watch of this caller')]) },
    },
  },
  '/workspaces/{workspaceId}/work-done': {
    get: {
      summary:
        'What XO finished in a month, in pieces of work: emails, changes, rows, lists, reminders and what somebody was told (ADR 0135)',
      description: 'A run, a question, a model call, and what failed, bounced or was undone count for nothing. `minutes` is an estimate.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        { name: 'month', in: 'query', required: false, schema: { type: 'string' }, description: 'YYYY-MM; this month when absent' },
      ],
      responses: {
        '200': ok('{ month, total, by: [{ kind, count }], days: [{ day, count }], from: [{ name, count, workflowId }], minutes }'),
        '400': R_400,
        ...standard(),
      },
    },
  },
  // ---- ADR 0131: ask and see: pictures of the workspace's own rows, its words, and the board ----
  '/workspaces/{workspaceId}/pictures/draw': {
    post: {
      summary: 'The picture of a view, worked out from what the files say now (ADR 0131)',
      description: 'A view says what is added up, by what and for which rows. No model takes part.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ view: { type: 'object', additionalProperties: true } }, ['view'])),
      responses: {
        '200': ok(
          '{ view, picture: { as: number | bars | line | table, title, says, unit: { kind, sign, grouping, places }, value, each, was, now, then, points: [{ key, label, value, rows, was, share, mark, open }], others: { count, value, rows }, columns, rows, from: { table, name, source, rows, of, asOf }, read, leftOut: [{ why: no_number | no_day, rows }] }, next: [{ kind, what, view }] }',
        ),
        '400': R_400,
        '412': R_412,
        ...standard(['404', ok('The rows it was drawn from are not here any more')]),
      },
    },
  },
  '/workspaces/{workspaceId}/pictures/behind': {
    post: {
      summary: 'The rows behind a picture, or behind one bar or point of it',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ view: { type: 'object', additionalProperties: true }, key: str }, ['view'])),
      responses: {
        '200': ok('{ columns, rows, count, source, name }'),
        '400': R_400,
        '412': R_412,
        ...standard(['404', ok('The rows it was drawn from are not here any more')]),
      },
    },
  },
  '/workspaces/{workspaceId}/pictures/first-look': {
    get: {
      summary: 'A few pictures of what is here, for somebody who has not asked yet',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ pictures: [{ view, picture }], tables: [{ name, source, rows, columns: [{ name, kind }] }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/our-words': {
    get: {
      summary: 'The business’s own words, and what each means in which file',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ words: [{ wordId, word, means: { kind: column | rows | nothing, source, column, test }, by, at }] }'),
        ...standard(),
      },
    },
    post: {
      summary: 'Say what a word means in a file; what is said last holds',
      description: 'An empty word says what “how much” means in that file.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ word: str, means: { type: 'object', additionalProperties: true } }, ['word', 'means'])),
      responses: { '201': ok('{ wordId, word, means, by, at }'), '400': R_400, '403': R_403, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/our-words/{wordId}/end': {
    post: {
      summary: 'Take back what a word means',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('wordId')],
      responses: { '200': ok('{ wordId }'), '403': R_403, ...standard(['404', ok('No such word')]) },
    },
  },
  '/workspaces/{workspaceId}/board': {
    get: {
      summary: 'The pictures the caller keeps and those shared here, drawn afresh',
      description: 'One that cannot be drawn any more says why in `problem`.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ board: [{ pinId, title, named, view, picture, problem, by, mine, shared, at }], room }'), ...standard() },
    },
    post: {
      summary: 'Keep a picture on the board',
      description: 'Only for the caller, unless `shared`, which needs author.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ view: { type: 'object', additionalProperties: true }, title: str, shared: bool }, ['view'])),
      responses: { '201': ok('{ pinId, board, room }'), '400': R_400, '403': R_403, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/board/{pinId}': {
    post: {
      summary: 'Rename a picture, share it, or move it before another',
      description: 'Its keeper, or whoever manages the workspace.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('pinId')],
      requestBody: body(obj({ title: str, shared: bool, before: { type: ['string', 'null'] } })),
      responses: {
        '200': ok('{ board: [{ pinId, title, named, view, picture, problem, by, mine, shared, at }], room }'),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such picture')]),
      },
    },
  },
  '/workspaces/{workspaceId}/board/{pinId}/end': {
    post: {
      summary: 'Take a picture off the board',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('pinId')],
      responses: {
        '200': ok('{ board: [{ pinId, title, named, view, picture, problem, by, mine, shared, at }], room }'),
        '403': R_403,
        ...standard(['404', ok('No such picture')]),
      },
    },
  },
  // ---- ADR 0127 to 0129: finished documents that stay right, moving over, and XO by email ----
  '/workspaces/{workspaceId}/finished': {
    get: {
      summary: 'Finished documents that are kept, and how many figures of each are not true any more (ADR 0127)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ documents: [as below, without canChange, versions, pieces and places], room, kinds }'), ...standard() },
    },
    post: {
      summary: 'Keep a finished document, with what each figure in it came from',
      description:
        'Word, PowerPoint, Excel, PDF, web page, Markdown, text or CSV, up to 20 MB; `text` is kept as Markdown. Each figure is looked for in the documents here by its value and the words around it, with no model. `from` names files it was made from.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            title: str,
            madeWith: { type: 'string', enum: ['claude', 'chatgpt', 'other', 'person'] },
            text: str,
            file: obj({ name: str, base64: str }, ['name', 'base64']),
            madeOn: str,
            link: str,
            from: arr(str),
          },
          ['madeWith'],
        ),
      ),
      responses: {
        '201': ok('the document, with here: true where the same file is kept already'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}': {
    get: {
      summary: 'One finished document: its text, and each figure with where it came from and what that says now',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('docId')],
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        ...standard(['404', ok('No such document')]),
      },
    },
    post: {
      summary: 'Name it, or say that it is a record of its day and right as it stands',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      requestBody: body(obj({ title: str, ofItsDay: { type: 'boolean' } })),
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/file': {
    get: {
      summary: 'The file, as it is now or in an earlier version (?version=)',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('docId')],
      responses: { '200': ok('{ name, base64 }'), ...standard(['404', ok('No such document or version')]) },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/put-right': {
    post: {
      summary: 'Change the figures a person ticked, in the same file, as a new version',
      description:
        '`was` is what stands there: 412 where the document is another version by now, or the file cannot be changed (a PDF, a cell worked out by a formula).',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      requestBody: body(
        obj(
          {
            version: int,
            changes: arr(obj({ piece: int, from: int, to: int, was: str, now: str }, ['piece', 'from', 'to', 'was', 'now'])),
          },
          ['version', 'changes'],
        ),
      ),
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/leave': {
    post: {
      summary: 'Leave figures as they are, until their source says yet another thing',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      requestBody: body(
        obj({ places: arr(obj({ piece: int, from: int, n: { type: ['number', 'null'] } }, ['piece', 'from', 'n'])) }, ['places']),
      ),
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/replace': {
    post: {
      summary: 'Put a newer file in its place, made elsewhere; the one before is kept',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      requestBody: body(obj({ text: str, file: obj({ name: str, base64: str }, ['name', 'base64']) })),
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/look': {
    post: {
      summary: 'Look again for where its figures came from',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      requestBody: body(obj({ from: arr(str) })),
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/accept': {
    post: {
      summary: 'Keep a document an assistant handed over, which nobody else is given until then',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      responses: {
        '200': ok(
          '{ docId, title, extension, madeWith, app, madeOn, link, from, by, at, waiting, version, changedAt, figures, known, wrong, gone, ofItsDay, sources: [{ name, asOf }], canChange, versions: [{ n, at, by, how: kept | put_right | replaced, changed }], pieces: [{ id, text, where, cells }], more, places: [{ piece, from, to, raw, state: right | wrong | left | gone, n, now, or, place: { kind: table, of, column, sheet, where } | { kind: text, says }, source: { name, asOf }, was: { name, asOf } }] }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/finished/{docId}/end': {
    post: {
      summary: 'Take a finished document out, with every version of it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('docId')],
      responses: { '200': ok('{ docId, ended }'), '403': R_403, ...standard(['404', ok('No such document')]) },
    },
  },
  '/workspaces/{workspaceId}/moving': {
    get: {
      summary:
        'The work still done in an assistant or by hand, where each piece stands, what to move next, and the subscriptions (ADR 0128)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/pieces': {
    post: {
      summary: 'Put the caller’s own work on the moving list',
      description: 'What the caller has on it already is brought up to date instead. Where a piece stands is worked out from what XO does.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            pieces: arr(
              obj(
                {
                  words: str,
                  where: { type: 'string', enum: ['claude', 'chatgpt', 'other', 'hand'] },
                  app: str,
                  every: { type: 'string', enum: ['day', 'week', 'two_weeks', 'month', 'quarter', 'year', 'now_and_then'] },
                  minutes: int,
                  asked: obj({ last: str, seen: str }, ['last', 'seen']),
                },
                ['words', 'where'],
              ),
            ),
          },
          ['pieces'],
        ),
      ),
      responses: {
        '201': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/pieces/{pieceId}': {
    post: {
      summary: 'Say more about a piece of work: how often, how long, that it stays, that it is let go of, or which workflow does it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pieceId')],
      requestBody: body(
        obj({
          words: str,
          every: { type: ['string', 'null'] },
          minutes: { type: ['integer', 'null'] },
          stays: { type: ['object', 'null'], properties: { why: str } },
          letGo: { type: 'boolean' },
          workflowId: { type: ['string', 'null'] },
          not: str,
        }),
      ),
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such piece of work')]),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/pieces/{pieceId}/end': {
    post: {
      summary: 'Take a piece of work off the list',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('pieceId')],
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such piece of work')]),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/left': {
    post: {
      summary: 'Say how much is still in an assistant, as the caller’s own browser counted it in their download',
      description: 'Counts, and the last day each piece on the list was asked for there. What the download holds is never sent.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            where: { type: 'string', enum: ['claude', 'chatgpt', 'other'] },
            newest: str,
            links: int,
            documents: int,
            lines: int,
            howTos: int,
            asked: arr(obj({ pieceId: str, last: str }, ['pieceId', 'last'])),
          },
          ['where', 'newest', 'links', 'documents', 'lines', 'howTos'],
        ),
      ),
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/plans': {
    post: {
      summary: 'Keep a subscription this business pays for, with the day it renews',
      description: 'XO signs in nowhere and cancels nothing: it says what is still done there and by when to decide.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            where: { type: 'string', enum: ['claude', 'chatgpt', 'other'] },
            name: str,
            seats: int,
            price: obj({ amount: { type: 'number' }, currency: str }, ['amount', 'currency']),
            renews: str,
            every: { type: 'string', enum: ['month', 'year'] },
            notice: int,
          },
          ['where', 'name', 'renews', 'every'],
        ),
      ),
      responses: {
        '201': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/plans/{planId}': {
    post: {
      summary: 'Change a subscription',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('planId')],
      requestBody: body(
        obj(
          {
            where: { type: 'string', enum: ['claude', 'chatgpt', 'other'] },
            name: str,
            seats: int,
            price: obj({ amount: { type: 'number' }, currency: str }, ['amount', 'currency']),
            renews: str,
            every: { type: 'string', enum: ['month', 'year'] },
            notice: int,
          },
          ['where', 'name', 'renews', 'every'],
        ),
      ),
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such subscription')]),
      },
    },
  },
  '/workspaces/{workspaceId}/moving/plans/{planId}/end': {
    post: {
      summary: 'Take a subscription off the list',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('planId')],
      responses: {
        '200': ok(
          '{ pieces: [{ pieceId, words, where, app, person, mine, at, every, minutes, minutesAMonth, state: there | set_up | compared | here | let_go | stays, workflow: { workflowId, name, since, guessed }, right: { inARow, need }, stays, letGo, asked }], next, plans: [{ planId, where, name, seats, price, every, notice, renews, decideBy, days, still, stays, moved, left: { links, documents, lines, howTos }, counted, soon }], left, mayPlan }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such subscription')]),
      },
    },
  },
  '/workspaces/{workspaceId}/by-mail': {
    get: {
      summary: 'XO by email: whether it is on, its address, and the caller’s own messages (ADR 0129)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ cannotBe, state: none | first_message | on | off, address, start, code, refused, connectionId, credentialId, gone, looked, every, myAddress, by, mine: [{ key, at, kind, state: answered | held | not_sent | taken, why }], thisMonth, people, mailboxes, accounts, manages }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Choose the mailbox and the address people here write to XO at',
      description:
        'An address of the business’s own that lands in a connected mailbox, and an account that may send. A first message, with the code in its subject, shows how the mail provider marks a sender it checked; only then can it be on. 412 with reason own_address, no_address or stays_here.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(
        obj({ connectionId: str, address: str, credentialId: str, onlyForXo: { type: 'boolean' } }, [
          'connectionId',
          'address',
          'credentialId',
        ]),
      ),
      responses: {
        '201': ok(
          '{ cannotBe, state: none | first_message | on | off, address, start, code, refused, connectionId, credentialId, gone, looked, every, myAddress, by, mine: [{ key, at, kind, state: answered | held | not_sent | taken, why }], thisMonth, people, mailboxes, accounts, manages }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/by-mail/switch': {
    post: {
      summary: 'Switch answering by email on or off, and starting work by email',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ on: { type: 'boolean' }, start: { type: 'boolean' } }, ['on'])),
      responses: {
        '200': ok(
          '{ cannotBe, state: none | first_message | on | off, address, start, code, refused, connectionId, credentialId, gone, looked, every, myAddress, by, mine: [{ key, at, kind, state: answered | held | not_sent | taken, why }], thisMonth, people, mailboxes, accounts, manages }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No address is set up')]),
      },
    },
  },
  '/workspaces/{workspaceId}/by-mail/messages/{key}/it-was-me': {
    post: {
      summary: 'Say that a message was the caller’s own, whose sender the mail provider had not checked; it is answered then',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('key')],
      responses: {
        '200': ok(
          '{ cannotBe, state: none | first_message | on | off, address, start, code, refused, connectionId, credentialId, gone, looked, every, myAddress, by, mine: [{ key, at, kind, state: answered | held | not_sent | taken, why }], thisMonth, people, mailboxes, accounts, manages }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such message of the caller’s')]),
      },
    },
  },
  '/workspaces/{workspaceId}/by-mail/end': {
    post: {
      summary: 'Take the address away; nothing in the mailbox changes',
      'x-xo-permission': 'manage',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ cannotBe, state: none | first_message | on | off, address, start, code, refused, connectionId, credentialId, gone, looked, every, myAddress, by, mine: [{ key, at, kind, state: answered | held | not_sent | taken, why }], thisMonth, people, mailboxes, accounts, manages }',
        ),
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/doubts': {
    get: {
      summary: 'Lines a person should look at again, and why (ADR 0126)',
      description:
        'A newer document says otherwise (`newer`), another line does (`other`), its day has passed (`passed`), it was said for the time being (`for_now`), or nobody confirmed it for long (`long`). Those that press are all given; of the rest, five at a time.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ ask: [{ factId, text, topic, by, at, doubt: { why, source?, asOf?, says?, factId?, day?, since? } }], pressing, total }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/mine': {
    get: {
      summary: 'What the caller left out of a download, as marks, and the copies they took for assistants (ADR 0125)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ salt, left: [mark], last: { at, from, newest } | null, copies: [{ for, at, linesChanged, changed: [title], gone }] }'),
        ...standard(),
      },
    },
    post: {
      summary:
        'Remember what the caller left out of a download, as marks of eight characters, never the lines; or, with `again`, forget it',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj({
          salt: str,
          left: arr(str),
          from: { type: 'string', enum: ['claude', 'chatgpt', 'file'] },
          newest: str,
          again: { type: 'boolean' },
        }),
      ),
      responses: {
        '200': ok('{ salt, left: [mark], last: { at, from, newest } | null, copies: [{ for, at, linesChanged, changed: [title], gone }] }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/copy': {
    post: {
      summary: 'A copy for an assistant that cannot sign in: folders in the open Agent Skills format, without the lines in doubt',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ for: { type: 'string', enum: ['claude', 'chatgpt', 'other'] } }, ['for'])),
      responses: { '200': ok('{ files: [{ path, title, text }], held, copies }'), '400': R_400, '412': R_412, ...standard() },
    },
  },

  // ---- ADR 0121 to 0123: what the team knows, brought over or written here, and XO from the assistant a person already uses ----
  '/workspaces/{workspaceId}/team-memory': {
    get: {
      summary: 'What the team knows, line by line, the suggestions that wait, and how work is done here (ADR 0121)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ lines: [{ factId, text, topic, from, label, by, suggestedBy, at, holds, was: [{ text, at, by }] }], waiting: [{ …, differs: { factId, text } | null }], howTos: [{ howToId, title, when, from, label, by, at, before }], room }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Add lines and ways of doing things, written here or chosen from what an assistant kept',
      description:
        'Up to 500 at once. A line that is here already is not added again; one that says otherwise than a line here (another number, day or month in the same sentence) is returned as `differs` and not added, unless `anyway`. A line that gives away a password or a key is left out and named `secret`. A way of doing something with the title of one that is here becomes its new version. What a browser reads from a download is chosen there: the download and its chats are never sent.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj({
          from: { type: 'string', enum: ['claude', 'chatgpt', 'file', 'person'] },
          label: str,
          lines: arr(obj({ text: str, topic: str }, ['text'])),
          howTos: arr(obj({ title: str, when: str, body: str }, ['title', 'when', 'body'])),
          anyway: { type: 'boolean' },
        }),
      ),
      responses: {
        '201': ok(
          'the memory as it is now, with became: [{ text, state: added | here | differs | secret, factId?, from? }] and kept: [{ title, state }]',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/file': {
    get: {
      summary: 'All of it as one text any assistant takes in',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ filename, text }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/team-memory/lines/{factId}': {
    post: {
      summary: 'Say a line in other words, or, with nothing, say that it still holds',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('factId')],
      requestBody: body(obj({ text: str, source: str })),
      responses: {
        '200': ok(
          '{ lines: [{ factId, text, topic, from, label, by, suggestedBy, at, holds, was: [{ text, at, by }] }], waiting: [{ …, differs: { factId, text } | null }], howTos: [{ howToId, title, when, from, label, by, at, before }], room }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such line')]),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/lines/{factId}/accept': {
    post: {
      summary: 'Accept what an assistant suggested; until then nobody uses it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('factId')],
      requestBody: body(obj({ text: str, instead: str })),
      responses: {
        '200': ok(
          '{ lines: [{ factId, text, topic, from, label, by, suggestedBy, at, holds, was: [{ text, at, by }] }], waiting: [{ …, differs: { factId, text } | null }], howTos: [{ howToId, title, when, from, label, by, at, before }], room }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('No such suggestion')]),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/lines/{factId}/drop': {
    post: {
      summary: 'Take a line or a suggestion out',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('factId')],
      responses: {
        '200': ok(
          '{ lines: [{ factId, text, topic, from, label, by, suggestedBy, at, holds, was: [{ text, at, by }] }], waiting: [{ …, differs: { factId, text } | null }], howTos: [{ howToId, title, when, from, label, by, at, before }], room }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such line')]),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/how-to/{howToId}': {
    get: {
      summary: 'One way of doing something, whole, with the versions before it',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('howToId')],
      responses: {
        '200': ok('{ howToId, title, when, body, from, label, by, at, before, versions: [{ body, at, by }] }'),
        ...standard(['404', ok('Nothing like this is kept')]),
      },
    },
  },
  '/workspaces/{workspaceId}/team-memory/how-to/{howToId}/end': {
    post: {
      summary: 'Take out a way of doing something',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('howToId')],
      responses: {
        '200': ok(
          '{ lines: [{ factId, text, topic, from, label, by, suggestedBy, at, holds, was: [{ text, at, by }] }], waiting: [{ …, differs: { factId, text } | null }], howTos: [{ howToId, title, when, from, label, by, at, before }], room }',
        ),
        '403': R_403,
        ...standard(['404', ok('Nothing like this is kept')]),
      },
    },
  },
  '/workspaces/{workspaceId}/inside': {
    get: {
      summary: 'Using XO from an assistant: whether it is on, the address to give it, who uses which (ADR 0123)',
      description:
        'Everyone sees their own assistants; who manages the workspace sees them all. `cannotBe` says what stands in the way: `stays_here` (the instance keeps everything on its own machines) or `no_address`.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ on, start, hosts, known, cannotBe, address, manages, can: [{ name, title }], links: [{ linkId, person, app, host, madeAt, lastUsedAt, thisMonth }], assistants: [{ name, people }], stays: { lines, howTos, workflows }, idleDays }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Switch it on or off, say whether work may be started from an assistant, and whose assistants besides Claude and ChatGPT',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ on: { type: 'boolean' }, start: { type: 'boolean' }, hosts: arr(str) }, ['on'])),
      responses: {
        '200': ok(
          '{ on, start, hosts, known, cannotBe, address, manages, can: [{ name, title }], links: [{ linkId, person, app, host, madeAt, lastUsedAt, thisMonth }], assistants: [{ name, people }], stays: { lines, howTos, workflows }, idleDays }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/inside/links/{linkId}/end': {
    post: {
      summary: 'End one assistant’s access: one’s own, or anybody’s for who manages',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('linkId')],
      responses: {
        '200': ok(
          '{ on, start, hosts, known, cannotBe, address, manages, can: [{ name, title }], links: [{ linkId, person, app, host, madeAt, lastUsedAt, thisMonth }], assistants: [{ name, people }], stays: { lines, howTos, workflows }, idleDays }',
        ),
        ...standard(['404', ok('No such assistant')]),
      },
    },
  },
  '/workspaces/{workspaceId}/inside/allow': {
    post: {
      summary: 'Let an assistant use XO as the caller, after it sent them here',
      description:
        '`request` is what Studio received after the # in its address. The answer is where the browser goes back to, with a code that works once, for five minutes, and only together with the secret the assistant kept.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ request: str }, ['request'])),
      responses: { '201': ok('{ to }'), '400': R_400, '412': R_412, ...standard() },
    },
  },
  // ---- ADR 0118 to 0120: questions from outside, what we said we would do, and companies whose work stopped ----
  '/workspaces/{workspaceId}/desk': {
    get: {
      summary: 'What other companies may ask here and how often they did; what waits for a person; what was answered (ADR 0118)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/links': {
    post: {
      summary: 'Let one company ask, by a private address',
      description:
        'Returns `address: { path, url }` once: only a digest of its secret is kept. One live address a company, for a year. `account` needs this business to have said where it is paid (`POST /paid-at`). Whoever holds the address asks about that company only.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(
        obj({ company: str, kinds: arr({ type: 'string', enum: ['answers', 'open', 'received', 'account', 'letters', 'rate', 'word'] }) }, [
          'company',
          'kinds',
        ]),
      ),
      responses: {
        '201': ok(
          'the address, shown this once, with ' +
            '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/links/{linkId}': {
    post: {
      summary: 'Change what a company may ask',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('linkId')],
      requestBody: body(obj({ kinds: arr(str) }, ['kinds'])),
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such link')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/links/{linkId}/address': {
    post: {
      summary: 'Make a new address; the old one stops at once',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('linkId')],
      responses: {
        '200': ok(
          'the new address, shown this once, with ' +
            '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such link')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/links/{linkId}/end': {
    post: {
      summary: 'End a company’s address',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('linkId')],
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such link')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/questions/{questionId}/answer': {
    post: {
      summary: 'Answer a question left for a person',
      description:
        'The answer is read where it was asked. `word` also keeps what was said would be done, by which day (ADR 0119). `everybody` gives the same answer to everyone who may ask, under the question as anybody would put it.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('questionId')],
      requestBody: body(
        obj({ text: str, word: obj({ what: str, by: str }, ['what', 'by']), everybody: obj({ question: str }, ['question']) }, ['text']),
      ),
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such question')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/questions/{questionId}/close': {
    post: {
      summary: 'Put a question aside without an answer',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('questionId')],
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such question')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/answers': {
    post: {
      summary: 'Answer a question once, for everybody who may ask',
      description: 'With `answerId`, the answer is said again in other words, and holds from today.',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(obj({ question: str, answer: str, answerId: str }, ['question', 'answer'])),
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such answer')]),
      },
    },
  },
  '/workspaces/{workspaceId}/desk/answers/{answerId}/drop': {
    post: {
      summary: 'Take back an answer for everybody',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('answerId')],
      responses: {
        '200': ok(
          '{ canBeAsked: [{ kind, title }], answers: [{ answerId, question, answer, at, by }], links: [{ linkId, company, companyId, kinds, madeAt, endsAt, state, asked, recent }], waiting: [{ questionId, company, companyId, who, text, at, via, answer }], answered }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such answer')]),
      },
    },
  },
  '/ask/{token}': {
    get: {
      summary: 'Where another company asks: what it may ask, and what a person answered (HTML; ADR 0118)',
      description:
        'No credential: the token in the address is the key, and only a digest of its secret is kept. Every token that opens nothing gets the same 404 page.',
      security: [],
      parameters: [pathParam('token')],
      responses: { '200': ok('The page (text/html)'), '404': ok('The address opens nothing') },
    },
    post: {
      summary: 'The page’s form: one question, answered from the records at once or left for a person',
      security: [],
      parameters: [pathParam('token')],
      requestBody: {
        required: true,
        content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', additionalProperties: str } } },
      },
      responses: {
        '200': ok('The page with the answer (text/html)'),
        '400': ok('The page again, saying what to correct'),
        '404': ok('The address opens nothing'),
        '429': ok('Too many questions at once'),
      },
    },
  },
  '/ask/{token}/assistant': {
    get: {
      summary: 'Nothing is pushed to an assistant: it asks with POST',
      security: [],
      parameters: [pathParam('token')],
      responses: { '405': ok('Ask with POST') },
    },
    post: {
      summary: 'The same questions for the assistant the other company uses (Model Context Protocol, streamable HTTP, no session)',
      description:
        'One JSON-RPC message a request: `initialize`, `ping`, `tools/list`, `tools/call`. A notification gets 202 and no body. The tools are the questions switched on for the company, `ask_a_person` and `answers_from_a_person`. No model reads a question or writes an answer.',
      security: [],
      parameters: [pathParam('token')],
      requestBody: body({ type: 'object' }),
      responses: {
        '200': ok('The JSON-RPC answer'),
        '202': ok('A notification was taken'),
        '400': ok('Not JSON'),
        '404': ok('The address opens nothing'),
      },
    },
  },
  '/workspaces/{workspaceId}/own-word': {
    get: {
      summary: 'What this business said it would do for other companies, and how it keeps its word (ADR 0119)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ record: { times, kept }, words: [{ wordId, company, what, by, first, state, days, saidAt, saidBy, keptBy, fromQuestion, doneAt, note, dropped, moved }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Write down what was said',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ company: str, what: str, by: str, keptBy: str }, ['company', 'what', 'by'])),
      responses: {
        '201': ok(
          '{ record: { times, kept }, words: [{ wordId, company, what, by, first, state, days, saidAt, saidBy, keptBy, fromQuestion, doneAt, note, dropped, moved }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('Nobody with that id')]),
      },
    },
  },
  '/workspaces/{workspaceId}/own-word/{wordId}': {
    post: {
      summary: 'Say it is done, move its day, drop it, or keep it yourself',
      description:
        '`move` takes `to` and `why`, and the first day stays on record: kept means done by the day first given. `drop` takes `why`. `not_done` takes back a mark that was a mistake.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('wordId')],
      requestBody: body(
        obj({ say: { type: 'string', enum: ['done', 'not_done', 'move', 'drop', 'keep'] }, note: str, to: str, why: str }, ['say']),
      ),
      responses: {
        '200': ok(
          '{ record: { times, kept }, words: [{ wordId, company, what, by, first, state, days, saidAt, saidBy, keptBy, fromQuestion, doneAt, note, dropped, moved }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('Nothing like this was said here')]),
      },
    },
  },
  '/workspaces/{workspaceId}/quiet': {
    get: {
      summary: 'Companies whose work usually comes and has stopped; who came back; every reason given (ADR 0120)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ quiet: [{ companyId, company, ledgerId, ledger, currency, last, times, every, each, missed, lastYearToo }], back, watched, notWatched: { irregular, tooFew }, why: [{ companyId, company, why, text, at, by, until }] }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/quiet/{companyId}': {
    post: {
      summary: 'Say why a company went quiet',
      description:
        'XO stops naming it: for good when it left, else until `until` (90 days, or 180 for a season). New work brings it back by itself.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('companyId')],
      requestBody: body(
        obj({ ledgerId: str, why: { type: 'string', enum: ['left', 'paused', 'season', 'other'] }, text: str, until: str }, [
          'ledgerId',
          'why',
          'text',
        ]),
      ),
      responses: {
        '200': ok(
          '{ quiet: [{ companyId, company, ledgerId, ledger, currency, last, times, every, each, missed, lastYearToo }], back, watched, notWatched: { irregular, tooFew }, why: [{ companyId, company, why, text, at, by, until }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('Nothing is known of how work comes from it')]),
      },
    },
  },

  // ---- ADR 0112 to 0114: work that comes back, a firm's method across its clients, and lessons that travel without the data ----
  '/workspaces/{workspaceId}/duties': {
    get: {
      summary: 'Due dates: each with its last three years, what is due next, and how it was kept over a year (ADR 0112)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ duties: [{ dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Record work that comes back',
      description:
        '`due` is `{ day, monthsAfter }`: the day of the month, and how many months after the period ends (`{ day: 20, monthsAfter: 1 }` is the 20th of the month after). For `once`, give `on`. `document: true` means only a document shows it was done; `words` are what that document must say. `keptBy` is who keeps it; whoever records it when left out. XO fills in no date of its own: the days are the ones a person gives.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            title: str,
            every: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'once'] },
            due: { type: 'object', additionalProperties: true },
            on: str,
            yearStarts: { type: 'integer' },
            from: str,
            until: str,
            document: { type: 'boolean' },
            words: { type: 'array', items: str },
            note: str,
            keptBy: str,
          },
          ['title', 'every'],
        ),
      ),
      responses: {
        '201': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(['404', ok('Nobody with this id')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/mine': {
    get: {
      summary: 'What is late, and due in seven days, for the caller; for a firm, how much is late at its clients too',
      description:
        'What the caller keeps. Whoever manages the workspace also sees what is late with somebody else, and anything kept by nobody who is still here (`with` says whose it is).',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ late: [{ dutyId, title, period, due, days, with: { name, here } | null }], soon, clients: { late, soon, clients } | null }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}': {
    put: {
      summary: 'Change it from now on; what was kept stays as it was marked',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      requestBody: body(
        obj(
          {
            title: str,
            every: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'once'] },
            due: { type: 'object', additionalProperties: true },
            on: str,
            yearStarts: { type: 'integer' },
            from: str,
            until: str,
            document: { type: 'boolean' },
            words: { type: 'array', items: str },
            note: str,
          },
          ['title', 'every'],
        ),
      ),
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/done': {
    post: {
      summary: 'Say one was done, with what shows it',
      description:
        '412 when a document must show it and none was given, or the document does not hold the words it must hold. The day it was done counts against the day it was due.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      requestBody: body(obj({ period: str, on: str, sourceId: str, note: str }, ['period'])),
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/unmark': {
    post: {
      summary: 'Take back a mark that was a mistake',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      requestBody: body(obj({ period: str }, ['period'])),
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/move': {
    post: {
      summary: 'The day was moved, once, by whoever sets it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      requestBody: body(obj({ period: str, to: str, why: str }, ['period', 'to', 'why'])),
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/not-needed': {
    post: {
      summary: 'This one is not needed',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      requestBody: body(obj({ period: str, why: str }, ['period', 'why'])),
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/keep': {
    post: {
      summary: 'Whoever asks keeps it from now on',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/duties/{dutyId}/end': {
    post: {
      summary: 'It does not come back any more; its record stays',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('dutyId')],
      responses: {
        '200': ok(
          '{ duty: { dutyId, terms, keptBy, from, endedAt, kept: { times, onTime, doneLate, stillLate, inARow }, occurrences: [{ period, first, last, due, state, days, moved, notNeeded, done }] } }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such due date')]),
      },
    },
  },
  '/workspaces/{workspaceId}/practice': {
    get: {
      summary: 'A firm’s method, its clients, and what each client let it see (ADR 0113)',
      description:
        'A client that ended the firm’s access shows nothing. `workspaceId` is set only when the caller has a role in that client’s workspace.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        ...standard(),
      },
    },
    put: {
      summary: 'Say that this workspace looks after other businesses, under this name',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ name: str }, ['name'])),
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '400': R_400,
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/practice/here': {
    get: {
      summary: 'Whether this workspace is a firm, and which firms it let in, by name',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ firm: string | null, letIn: [{ linkId, firm }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/practice/clients': {
    post: {
      summary: 'A code for one client to let the firm in; shown once, good for 14 days',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ name: str }, ['name'])),
      responses: { '201': ok('{ linkId, name, code, expiresAt, practice }'), '400': R_400, '403': R_403, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/practice/clients/{linkId}/end': {
    post: {
      summary: 'Stop looking after a client, at once',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('linkId')],
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such client')]),
      },
    },
  },
  '/workspaces/{workspaceId}/practice/duties': {
    post: {
      summary: 'A due date every client is offered',
      'x-xo-permission': 'review',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            title: str,
            every: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'once'] },
            due: { type: 'object', additionalProperties: true },
            on: str,
            yearStarts: { type: 'integer' },
            from: str,
            until: str,
            document: { type: 'boolean' },
            words: { type: 'array', items: str },
            note: str,
          },
          ['title', 'every'],
        ),
      ),
      responses: {
        '201': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/practice/duties/{itemId}': {
    put: {
      summary: 'Change it; whoever took it is asked again, and nothing changes there until they say so',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('itemId')],
      requestBody: body(
        obj(
          {
            title: str,
            every: { type: 'string', enum: ['month', 'quarter', 'half_year', 'year', 'once'] },
            due: { type: 'object', additionalProperties: true },
            on: str,
            yearStarts: { type: 'integer' },
            from: str,
            until: str,
            document: { type: 'boolean' },
            words: { type: 'array', items: str },
            note: str,
          },
          ['title', 'every'],
        ),
      ),
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such part of the method')]),
      },
    },
  },
  '/workspaces/{workspaceId}/practice/items/{itemId}/drop': {
    post: {
      summary: 'Not offered any more; whoever took it keeps it',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('itemId')],
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such part of the method')]),
      },
    },
  },
  '/workspaces/{workspaceId}/practice/sent/{lessonId}': {
    post: {
      summary: 'Put a lesson a client sent into the method, or leave it',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('lessonId')],
      requestBody: body(obj({ act: { type: 'string', enum: ['add', 'leave'] } }, ['act'])),
      responses: {
        '200': ok(
          '{ practice: { name, items: [{ itemId, kind, rev, duty?, question?, inWords?, clients: { taken, left, waiting, stopped } }], sent: [{ lessonId, from, at, question, inWords, covers }], clients: [{ linkId, name, state, since, workspaceId, late, soon, kept, lessons, waiting }] } | null }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such lesson')]),
      },
    },
  },
  '/workspaces/{workspaceId}/advisers': {
    get: {
      summary: 'The firms let in, what they suggest, and lessons that could be sent to them (ADR 0113, 0114)',
      description: 'A suggested lesson is tried on this workspace’s own settled answers first; `trial` says how it did.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ sees, doesNotSee, advisers: [{ linkId, firm, letInAt, endedAt, taken, seesNow }], offers: [{ linkId, firm, itemId, kind, rev, changed, duty?, question?, inWords?, trial? }], couldSend: [{ ruleId, inWords, texts, keeps }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: 'Let a firm in with the code it gave',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ code: str }, ['code'])),
      responses: {
        '201': ok(
          '{ sees, doesNotSee, advisers: [{ linkId, firm, letInAt, endedAt, taken, seesNow }], offers: [{ linkId, firm, itemId, kind, rev, changed, duty?, question?, inWords?, trial? }], couldSend: [{ ruleId, inWords, texts, keeps }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/advisers/look': {
    post: {
      summary: 'Whose code it is and what they would see; nothing changes',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ code: str }, ['code'])),
      responses: {
        '200': ok('{ firm, callsYou, dueDates, lessons, sees, doesNotSee }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/advisers/{linkId}/end': {
    post: {
      summary: 'End a firm’s access, at once',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('linkId')],
      responses: {
        '200': ok(
          '{ sees, doesNotSee, advisers: [{ linkId, firm, letInAt, endedAt, taken, seesNow }], offers: [{ linkId, firm, itemId, kind, rev, changed, duty?, question?, inWords?, trial? }], couldSend: [{ ruleId, inWords, texts, keeps }] }',
        ),
        '403': R_403,
        ...standard(['404', ok('No such firm')]),
      },
    },
  },
  '/workspaces/{workspaceId}/advisers/{linkId}/offers/{itemId}': {
    post: {
      summary: 'Take or leave one suggestion',
      description: '412 (`does_not_hold`) when a lesson is wrong on answers settled here.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('linkId'), pathParam('itemId')],
      requestBody: body(obj({ act: { type: 'string', enum: ['take', 'leave'] } }, ['act'])),
      responses: {
        '200': ok(
          '{ sees, doesNotSee, advisers: [{ linkId, firm, letInAt, endedAt, taken, seesNow }], offers: [{ linkId, firm, itemId, kind, rev, changed, duty?, question?, inWords?, trial? }], couldSend: [{ ruleId, inWords, texts, keeps }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such suggestion')]),
      },
    },
  },
  '/workspaces/{workspaceId}/advisers/{linkId}/lessons': {
    post: {
      summary: 'Send one approved rule to the firm, with nothing of this business in it',
      description: '412 (`carries`) when its words hold a name, an address or a long number.',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('linkId')],
      requestBody: body(obj({ ruleId: str }, ['ruleId'])),
      responses: {
        '201': ok(
          '{ sees, doesNotSee, advisers: [{ linkId, firm, letInAt, endedAt, taken, seesNow }], offers: [{ linkId, firm, itemId, kind, rev, changed, duty?, question?, inWords?, trial? }], couldSend: [{ ruleId, inWords, texts, keeps }] }',
        ),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such rule')]),
      },
    },
  },

  // ---- ADR 0109 to 0111: what was agreed, what only one person knows, and what it brought in --------------------------------------
  '/workspaces/{workspaceId}/agreements': {
    get: {
      summary:
        'The rate agreed with each company, what is short of it line by line, and rates the ledgers’ own history suggests (ADR 0109)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ terms: [{ termId, party, rate, per, from, until?, startsWith?, basis, document?, withdrawn? }], ledgers: [{ ledgerId, name, currency, lines, checked, missing, tooMuch, parties: [{ party, missing, missingLines, tooMuch, cannotTell, doubts, canWrite, asked, held }] }], suggestions }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/agreements/terms': {
    post: {
      summary: 'Record rates agreed, each from a day on',
      description:
        'Body `{ terms: [{ party, rate, per?, from, until?, startsWith?, basis? }] }`, up to 500. `per` is `percent` (of a line’s base) or `each` (for a unit of it). `basis` is `{ kind: "document", sourceId, quote }` (the words must be in the document and say the rate), `{ kind: "history", lines, of }` or `{ kind: "said", note? }`. 412 when the same lines have a rate from that day already.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ terms: { type: 'array', items: { type: 'object', additionalProperties: true } } }, ['terms'])),
      responses: {
        '201': ok('{ added, terms, ledgers, suggestions }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such document')]),
      },
    },
  },
  '/workspaces/{workspaceId}/agreements/terms/{termId}/withdraw': {
    post: {
      summary: 'Withdraw a rate recorded by mistake; it stays on record as withdrawn',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('termId')],
      requestBody: body(obj({ why: str })),
      responses: { '200': ok('{ terms, ledgers, suggestions }'), '400': R_400, '403': R_403, ...standard(['404', ok('No such rate')]) },
    },
  },
  '/workspaces/{workspaceId}/agreements/rates-in': {
    get: {
      summary: 'Every per cent a document states, with the words around it, for a person to pick the rate from',
      'x-xo-permission': 'read',
      parameters: [WS, query('sourceId', 'The document')],
      responses: { '200': ok('{ rates: [{ rate, quote }] }'), '400': R_400, '412': R_412, ...standard(['404', ok('No such document')]) },
    },
  },
  '/workspaces/{workspaceId}/agreements/ask': {
    post: {
      summary: 'Ask a company for what is short of the rate agreed',
      description:
        'Body `{ ledgerId, party, how?: "letter" | "told", note?, to? }`. A letter is drafted and waits for approval like every other; it goes to the ledger’s own contacts (`to` is kept as this company’s when there is none) and is checked against the ledger as it goes. `told` records that a person asked themselves. 412 when nothing is short, nobody can be written to, or they were asked already.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj({ ledgerId: str, party: str, how: { type: 'string', enum: ['letter', 'told'] }, note: str, to: str }, ['ledgerId', 'party']),
      ),
      responses: {
        '201': ok('{ asked: { caseId, draftId?, lines, amount }, terms, ledgers, suggestions }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such ledger')]),
      },
    },
  },
  '/workspaces/{workspaceId}/know-how': {
    get: {
      summary: 'What people here settle by hand, and whether it rests on one person (ADR 0110)',
      description:
        'A subject is a company somebody deals with or a kind of question somebody judges, settled at least three times in a year. Names are shown only to who manages the workspace, and to a person about themselves.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ manages, minTimes, subjects: [{ id, kind, label, times, last, restsOn, onMe, who, note, noteIsOld, atRisk }], members }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/know-how/note': {
    get: {
      summary: 'What people here wrote down about one company, for whoever deals with it now',
      'x-xo-permission': 'read',
      parameters: [WS, query('company', 'The company’s name')],
      responses: { '200': ok('{ subjectId, company, restsOn, onMe, note }'), '400': R_400, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/know-how/notes': {
    post: {
      summary: 'Leave a note for whoever comes next; the ones before it are kept',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ subjectId: str, company: str, text: str }, ['text'])),
      responses: { '201': ok('{ subjectId, note }'), '400': R_400, '403': R_403, ...standard(['404', ok('No such subject')]) },
    },
  },
  '/workspaces/{workspaceId}/know-how/handovers': {
    get: {
      summary: 'Handovers: all of them for who manages the workspace, their own for everyone else',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ handovers: [{ handoverId, person, lastDay, startedAt, closedAt, left, items }] }'), ...standard() },
    },
    post: {
      summary: 'Start a handover: your own, or anybody’s if you manage the workspace',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ person: str, lastDay: str })),
      responses: { '201': ok('{ handover }'), '400': R_400, '403': R_403, ...standard(['404', ok('Nobody by that id here')]) },
    },
  },
  '/workspaces/{workspaceId}/know-how/handovers/{handoverId}': {
    get: {
      summary: 'One handover, brought up to date',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('handoverId')],
      responses: { '200': ok('{ handover }'), '403': R_403, ...standard(['404', ok('No such handover')]) },
    },
  },
  '/workspaces/{workspaceId}/know-how/handovers/{handoverId}/items/{itemId}': {
    post: {
      summary: 'Settle one item: take it over, end a permission, or say it is not needed',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('handoverId'), pathParam('itemId')],
      requestBody: body(obj({ act: { type: 'string', enum: ['take', 'end', 'not_needed'] } }, ['act'])),
      responses: { '200': ok('{ handover }'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such item')]) },
    },
  },
  '/workspaces/{workspaceId}/know-how/handovers/{handoverId}/close': {
    post: {
      summary: 'Close a handover',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('handoverId')],
      responses: { '200': ok('{ handover }'), '403': R_403, ...standard(['404', ok('No such handover')]) },
    },
  },
  '/workspaces/{workspaceId}/results': {
    get: {
      summary: 'What XO can show it brought in, month by month, what a person accepted, and what does not count (ADR 0111)',
      description:
        'Two kinds of money count: what was short of an agreed rate, was asked about and then came in; and what a finished fair test shows its better way brought in, at the low end of the range. `fee` is there only when the organization’s plan charges for accepted results.',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ months: [{ month, state, lines, totals, notCounted, fee, closed }], waiting: [{ currency, amount, lines }], fee }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/results/{month}/say': {
    post: {
      summary: 'Accept a line of a month, or strike it out with why; without a line, accept every line nobody has spoken on',
      description: 'Said by a person who signed in, never by a key or a service (412 `results_require_person`).',
      'x-xo-permission': 'review',
      parameters: [WS, pathParam('month')],
      requestBody: body(obj({ lineId: str, say: { type: 'string', enum: ['accepted', 'struck_out'] }, why: str }, ['say'])),
      responses: { '200': ok('{ month }'), '400': R_400, '403': R_403, '412': R_412, ...standard(['404', ok('No such line')]) },
    },
  },
  '/workspaces/{workspaceId}/results/{month}/close': {
    post: {
      summary: 'Close a month that is over, once every line is accepted or struck out: it is fixed and sealed',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('month')],
      responses: { '200': ok('{ month }'), '400': R_400, '403': R_403, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/results/{month}/file': {
    get: {
      summary: 'The sealed statement of a closed month',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('month')],
      responses: { '200': ok('{ body, seal }'), '400': R_400, ...standard(['404', ok('Not closed')]) },
    },
  },

  // ---- ADR 0102: goals XO keeps until they are reached -------------------------------------------------------------------------
  '/workspaces/{workspaceId}/kept-goals': {
    get: {
      summary: 'Every goal: where it started, where it stands, whether it is on course, and what was achieved (ADR 0102)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ goals: [{ goal, course, inWords, result }], reached, open }'), ...standard() },
    },
    post: {
      summary: 'Set a goal XO measures itself, every day, until it is reached',
      description:
        'Body `{ title, measure, direction, target, by?, startsAt? }`. `measure` is `{ kind: "ledger", ledgerId, what: open | overdue | disputed | settled_share, party? }`, `{ kind: "workflow", workflowId, what: reached_share | left_over }`, `{ kind: "agreed_share", ledgerId? }`, `{ kind: "model_share" }`, `{ kind: "agreed_short", ledgerId }`, `{ kind: "rows", want }` (ADR 0133: how many rows of a list are like that), or `{ kind: "person", unit }` with `startsAt` for a number only a person can read. It starts from the number as it is now. 412 when there is nothing to measure yet or it is there already.',
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            title: str,
            measure: { type: 'object', additionalProperties: true },
            direction: { type: 'string', enum: ['down_to', 'up_to'] },
            target: { type: 'number' },
            by: str,
            startsAt: { type: 'number' },
          },
          ['title', 'measure', 'direction', 'target'],
        ),
      ),
      responses: { '201': ok('{ goal, course, inWords, result, holdingBack }'), '400': R_400, '403': R_403, '412': R_412, ...standard() },
    },
  },
  '/workspaces/{workspaceId}/kept-goals/measures': {
    get: {
      summary: 'What XO can measure in this workspace now, each with its value',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ measures: [{ measure, from, unit, value, suggest }] }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/kept-goals/{goalId}': {
    get: {
      summary: 'One goal: its readings, its course, and who or what is holding it back with the one next step for each',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('goalId')],
      responses: { '200': ok('{ goal, course, inWords, result, holdingBack }'), ...standard(['404', ok('No such goal')]) },
    },
    put: {
      summary: 'Change a goal’s target or day; what it was before is kept with it',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('goalId')],
      requestBody: body(obj({ target: { type: 'number' }, by: { type: ['string', 'null'] } })),
      responses: {
        '200': ok('{ goal, course, inWords, result, holdingBack }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such goal')]),
      },
    },
  },
  '/workspaces/{workspaceId}/kept-goals/{goalId}/readings': {
    post: {
      summary: 'Measure a goal now, or give the number when only a person can read it',
      description:
        'Body `{}`, or `{ value }` for a goal a person measures (refused for any other: XO’s own numbers cannot be typed in). One reading a day is kept.',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('goalId')],
      requestBody: body(obj({ value: { type: 'number' } })),
      responses: {
        '200': ok('{ goal, course, inWords, result, holdingBack }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such goal')]),
      },
    },
  },
  '/workspaces/{workspaceId}/kept-goals/{goalId}/close': {
    post: {
      summary: 'Close a goal; whether it was reached is what its readings say',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('goalId')],
      requestBody: body(obj({ note: str })),
      responses: {
        '200': ok('{ goal, course, inWords, result, holdingBack }'),
        '403': R_403,
        '412': R_412,
        ...standard(['404', ok('No such goal')]),
      },
    },
  },
} as const;
