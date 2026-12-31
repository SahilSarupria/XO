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
        'The catalog is this workspace only: there is no cross-organization marketplace, price or rating data. `trust` reports only what records say — whether signature entries are present (`signed`), never whether they are valid (`signaturesVerified` is always false: this server resolves no signer keys), whether benchmark runs exist, and the mean of the latest score per category. `independentlyVerified` is always false because benchmark runs do not record who ran them.\n\nX19: with `q`, a search by what the XOs can do (SPECIFICATION §9): the query\'s words (stemmed; words like "expert" or "need" left out) are matched against what each XO is built from — capabilities, domain, scope, tags, decisions, knowledge, test categories, workflows — with its own description carrying at most a fifth of the relevance, and the results ranked by relevance × trust × fit. Trust (0.4 to 1) counts only what this workspace can check: author and reviewer signatures under its keys, its own tests on this workspace\'s model, publisher benchmark runs. Fit (0.2 to 1) is how much of the XO\'s model-facing expertise the workspace\'s primary model is given. Each item then carries `search: { score, relevance, trust: { score, because }, fit: { score, because }, matched: [{ term, field, in }], byName }`, items come in rank order, and the response adds `search: { terms, host }`. A name or author DID still finds its XO.',
      'x-xo-permission': 'read',
      parameters: [
        WS,
        query('q', "What you need done, or an XO's name (X19: ranked by relevance × trust × fit)"),
        query('scope', 'all (default), installed, or mine', { type: 'string', enum: ['all', 'installed', 'mine'] }),
      ],
      responses: { '200': ok('{ items, counts: { all, installed, mine }, catalog: "workspace", search? }'), '400': R_400, ...standard() },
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
  '/workspaces/{workspaceId}/library/packages/{packageId}/portability': {
    get: {
      summary: 'Whether an XO works the same on each model: what it gives each, its tests compared across them, its decisions (L7; read)',
      description:
        'For each of the workspace’s selected models, and any other model its tests were run on here: the family declaration it is served from, the level it reaches, what the model is given and what is left out, and `refused` when the XO cannot be used with it (a component it requires that the model would not be given: XO_PROTOCOL §10.3; such a model is never asked for its judgments or its tests). `tests` compares the latest finished run of its current tests on each pair of models, on the tasks both answered with the XO, against a 3-point limit (ACCEPTANCE_CRITERIA row 12). `decisions` checks its decisions on its own cases with no model: they are the same on every model. Nothing here asks a model.',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('packageId')],
      responses: {
        '200': ok(
          '{ package: { name, version }, models: [{ provider, model, family, servedAs, level, given, skipped, degradedBecause?, refused?, selected?, reachable, tests?: { runId, finishedAt, scored, withXo, alone } }], tests: { limit, compared, pairs: [{ a, b, common, aRight, bRight, gap, within, differing }], largestGap, within, note? }, decisions: { count, cases, agreed, differing } }',
        ),
        '403': R_403,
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
  '/workspaces/{workspaceId}/xo-drafts/{draftId}/adapters/{adapterId}': {
    put: {
      summary: 'X13: add (or replace) a LoRA weight adapter for one local base model; the adapter file is the request body (author)',
      description:
        'The body is a safetensors or GGUF adapter file (at most 64 MiB); a pickled or zipped PyTorch file, which can run code when loaded, is refused. It is checked before it is kept: a LoRA adapter (both halves of each pair, or a GGUF that says it is one), every tensor’s type, shape and bytes, every value finite, a GGUF of the stated architecture. Query: `expectedRevision` (required), `baseModel` (the model it was trained on, as the local model server names it, e.g. `llama3.2:3b`), `architecture` (e.g. `llama`), optional `rank`, `alpha`, `description`. At most 8 adapters, one per base model. The draft’s package then carries them, so its package id changes and its signatures go. Audited as xo_draft.adapter_added.',
      'x-xo-permission': 'author',
      parameters: [
        WS,
        pathParam('draftId'),
        pathParam('adapterId'),
        query('expectedRevision', 'The revision you opened', { type: 'integer' }),
        query('baseModel', 'The base model it was trained on (e.g. llama3.2:3b)'),
        query('architecture', 'The base model’s architecture (e.g. llama, qwen2)'),
        query('rank', 'Its LoRA rank (safetensors: Ollama reads it from here)', { type: 'integer' }),
        query('alpha', 'Its LoRA alpha', { type: 'number' }),
        query('description', 'What it was trained for'),
      ],
      requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
      responses: {
        '200': ok('{ draft, check }'),
        '400': R_400,
        '403': R_403,
        '412': R_412,
        '413': ok('Larger than 64 MiB'),
        ...standard(['404', ok('No such draft')]),
      },
    },
    delete: {
      summary: 'X13: remove a weight adapter from a draft (author). Query `expectedRevision`',
      'x-xo-permission': 'author',
      parameters: [
        WS,
        pathParam('draftId'),
        pathParam('adapterId'),
        query('expectedRevision', 'The revision you opened', { type: 'integer' }),
      ],
      responses: { '200': ok('{ draft, check }'), '403': R_403, '412': R_412, ...standard(['404', ok('No such draft or adapter')]) },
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
        "Uses the archive retained at publish time and re-checks its merkle root against the registry record. Refused (412) when requireSignedPackages is on and the manifest has no signature entries (presence only, not validity), or when the archive was not retained (published before archives were kept — re-publish).\n\nX23: the XOs it depends on are installed with it, dependencies first: one version of each, chosen from this registry so every range holds at once (required; optional when one fits; peer ranges checked), searching back when the newest version of one rules out another, and keeping every range the installed XOs state (installing one never breaks another). The choice is written to a lock file (`<name>/<version>/xo.lock`); a later install of the same version takes exactly the locked versions, each checked against the lock's content hash, whatever has been published since — `relock: true` resolves afresh. Every dependency is held to the same trust settings. If any step fails, what the install added is removed again. The response adds `dependencies: [{ name, version, packageId, state: installed_now | already_installed }]`, `skippedOptional`, and `lock: { state: written | followed | renewed, dependencies }`. A cycle (409 XO_PACKAGE_DEPENDENCY_CYCLE, naming it), conflicting ranges (409), an unknown dependency (422) or a lock that no longer installs (409 XO_PACKAGE_LOCKFILE_STALE) installs nothing.",
      'x-xo-permission': 'author',
      parameters: [WS],
      requestBody: body(obj({ packageId: str, force: bool, relock: bool }, ['packageId'])),
      responses: {
        '201': ok('Installed package record, with dependencies, skippedOptional and lock (X23)'),
        '400': R_400,
        '403': R_403,
        '409': ok('Already installed; or a dependency cycle, conflict, or a lock file that no longer installs (X23)'),
        '412': R_412,
        '422': ok('A dependency that no registry package provides (X23)'),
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
      responses: {
        '200': ok('{ acceptable, author?, reviewer?, reasons, verifiedUnder: [{ role, signerDid, keyId, under }] }'),
        ...standard(['404', ok('Unknown package')]),
      },
    },
  },
  '/workspaces/{workspaceId}/trust-anchors': {
    get: {
      summary:
        "L6: the catalogues' trust lists this workspace relies on: whose, which list (sequence), when read, whether still fresh, the signers each vouches for",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ anchors: [{ anchorId, registryId, catalogue, sequence, fetchedAt, maxAgeHours, stale, signers, pinnedKeyIds, lastError? }] }',
        ),
        ...standard(),
      },
    },
    post: {
      summary: "L6: rely on a connected catalogue's trust list (manage, recent sign-in). Body `{ registryId }`",
      description:
        'The list is read now and checked against the instance keys it names, which are pinned: a later list is accepted only when one of them signed it and it is not older. The keys it vouches for then verify XOs here as this workspace’s own keys do, while the list is fresh (read within its `maxAgeHours`); a list that cannot be read again in time stops counting.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ registryId: str }, ['registryId'])),
      responses: {
        '201': ok('{ anchor }'),
        '400': R_400,
        '403': R_403,
        '409': ok('Already relied on'),
        '412': ok('The connection’s token was refused, or 20 lists are relied on already'),
        '422': ok('The list does not check out'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/trust-anchors/{anchorId}/refresh': {
    post: {
      summary:
        'L6: read a trust list again now (the scheduler does at half its interval): refused when not signed by a pinned key or older than the one held',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('anchorId')],
      responses: {
        '200': ok('{ anchor, revoked: [{ keyId, signerDid, reason }], added }'),
        '403': R_403,
        '422': ok('The list does not check out, or is older than the one held'),
        '502': ok('Not reachable'),
        ...standard(['404', ok('No such anchor')]),
      },
    },
  },
  '/workspaces/{workspaceId}/trust-anchors/{anchorId}': {
    delete: {
      summary: "L6: stop relying on a catalogue's trust list (manage, recent sign-in): the keys it vouched for stop verifying XOs here",
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('anchorId')],
      responses: { '200': ok('{ anchor }'), '403': R_403, ...standard(['404', ok('No such anchor')]) },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries': {
    get: {
      summary: 'X4: the hosted XO registries this workspace is connected to',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ registries: [{ registryId, url, name, visibility, withToken, addedBy, addedAt }] }'), ...standard() },
    },
    post: {
      summary: "X4: connect another instance's XO catalogue (manage, recent sign-in)",
      description:
        'Body `{ url, token? }`: `url` is the catalogue address (`https://<host>/registry/v1/catalogues/<organisation>`; plain HTTP and private addresses only where XO_ALLOW_PRIVATE_SYSTEMS allows, for development); `token` a read or publish token its organisation made (kept sealed; needs XO_CREDENTIALS_KEY). The catalogue is read once now, so a wrong address or token is said at once. Redirects are refused.',
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ url: str, token: str }, ['url'])),
      responses: {
        '201': ok('{ registry }'),
        '400': R_400,
        '403': R_403,
        '409': ok('Already connected'),
        '412': ok('The registry refused the token; or too many registries; or no XO_CREDENTIALS_KEY for a token'),
        '502': ok('Not reachable, or not an XO registry'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}': {
    delete: {
      summary: 'X4: disconnect a hosted registry (manage); what was brought in from it stays',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('registryId')],
      responses: { '200': ok('{ registry }'), '403': R_403, ...standard(['404', ok('No such registry')]) },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/packages': {
    get: {
      summary:
        "X4: what a connected catalogue holds, or with `q` ranked by what each can do; each marked `here` when this workspace's registry has it",
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('registryId'), query('q', 'What you need done, or a name')],
      responses: {
        '200': ok('{ registry, packages }'),
        '412': ok('The registry refused the token'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/fetch': {
    post: {
      summary: "X4: bring an XO (and every XO it needs) from the catalogue into this workspace's registry (author)",
      description:
        "Body `{ name, version }`. Its dependencies are resolved against the catalogue (X23). Every archive is checked here before it is added — its schema, every component hash, its Merkle root (which must be the id the catalogue listed), the instance trust policy and this workspace's signature requirement — and anything else is refused with nothing added. Nothing is installed: install it with `POST …/library/installs` (resolved and locked, X23). Returns `{ root, dependencies: [{ name, version, packageId, state: fetched | already_here }] }`.",
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('registryId')],
      requestBody: body(obj({ name: str, version: str }, ['name', 'version'])),
      responses: {
        '201': ok('{ root, dependencies }'),
        '400': R_400,
        '403': R_403,
        '409': ok('Its dependencies cannot be resolved from the catalogue'),
        '402': ok('X5: a commercial XO it brings in has no paid license here (order one), or the catalogue refused it'),
        '412': ok('Unsigned where this workspace requires signatures; or the token was refused'),
        '422': ok('Not a valid package, or not the package the catalogue listed'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/publish': {
    post: {
      summary: "X4: publish one of this workspace's XOs (its kept archive) to the catalogue (manage, recent sign-in; a publish token)",
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('registryId')],
      requestBody: body(obj({ packageId: str }, ['packageId'])),
      responses: {
        '201': ok('{ name, version, alreadyPublished: false }'),
        '200': ok('{ name, version, alreadyPublished: true }'),
        '400': R_400,
        '403': R_403,
        '409': ok('That version is in the catalogue with other content'),
        '412': ok('No publish token, or it was refused; or the archive was not kept'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/licenses': {
    get: {
      summary: 'X5: the licenses this workspace ordered from other registries, newest first (their keys are never shown)',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok(
          '{ licenses: [{ orderId, registryId, registryName, name, licenseType, seats, amount, currency, licensee, status, checkoutUrl?, licenseId?, terms?, test?, issuedAt? }] }',
        ),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/licenses': {
    post: {
      summary: 'X5: order a license for a commercial XO in the catalogue (manage, recent sign-in)',
      description:
        "Body `{ name, seats?, licensee? }` (licensee: who the license is for; default the workspace's name). The license key is kept sealed. Paid at once when the catalogue takes test payments; otherwise pay at `checkoutUrl` and check the order. An issued license is checked against the keys the catalogue publishes before it is kept.",
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('registryId')],
      requestBody: body(obj({ name: str, seats: { type: 'integer' }, licensee: str }, ['name'])),
      responses: {
        '201': ok('{ license }'),
        '400': R_400,
        '403': R_403,
        '412': ok('The XO is free, the catalogue takes no payments, or no XO_CREDENTIALS_KEY here'),
        '422': ok('The license the catalogue gave does not check out'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/licenses/{orderId}/check': {
    post: {
      summary: 'X5: ask the catalogue where a license order stands; a license issued since is checked and kept (author)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('orderId')],
      responses: {
        '200': ok('{ license, changed }'),
        '403': R_403,
        '422': ok('The license does not check out'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/signing-key': {
    get: {
      summary: "X6: this server's signing key, which a catalogue's owners register this server as a verified runner with",
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: { '200': ok('{ keyId, publicKeyPem }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/verifications': {
    get: {
      summary: 'X6: the challenges this workspace re-ran as a verified runner, newest first, each step by step with its outcome',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ verifications: [{ challengeId, registryName, name, version, model, state, runs, outcome?, error? }] }'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/scores': {
    post: {
      summary:
        "X6: publish the score an XO's own suite measured here (its newest complete run, or `runId`) to the catalogue (manage, recent sign-in; a publish token)",
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('registryId')],
      requestBody: body(obj({ packageId: str, runId: str }, ['packageId'])),
      responses: {
        '201': ok('{ score }'),
        '400': R_400,
        '403': R_403,
        '412': ok('No complete run, no publish token, or the score is challenged or revised (404: the catalogue does not hold this XO)'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/packages/{packageId}/scores': {
    get: {
      summary: "X6: an XO's scores in the catalogue: what stands, every report, its challenges",
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('registryId'), pathParam('packageId')],
      responses: { '200': ok('{ tolerancePoints, current, history, challenges }'), '502': ok('Not reachable'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/challenges': {
    get: {
      summary: "X6: the catalogue's challenges (`?state=open`: those waiting for a runner)",
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('registryId')],
      responses: { '200': ok('{ challenges }'), '502': ok('Not reachable'), ...standard() },
    },
    post: {
      summary: 'X6: challenge a standing score with your own task set (author)',
      description:
        'Body `{ packageId, entryId, taskSet, methodology, challenger? }` (challenger: who is challenging; default the workspace name).',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('registryId')],
      requestBody: body(
        obj({ packageId: str, entryId: str, taskSet: { type: 'object' }, methodology: str, challenger: str }, [
          'packageId',
          'entryId',
          'taskSet',
          'methodology',
        ]),
      ),
      responses: {
        '201': ok('{ challenge }'),
        '400': R_400,
        '403': R_403,
        '412': ok('Not a standing score'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/challenges/{challengeId}/verify': {
    post: {
      summary: 'X6: re-run a challenge as a verified runner (author; a runner token): goes on in the background',
      description:
        "Takes the challenge, brings the XO in, asks its own suite's claimed tasks and then the challenger's set on the claim's host model (one of this workspace's selected models), signs both reports with this server's key and sends them. Follow it in `…/hosted-registries/verifications`.",
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('registryId'), pathParam('challengeId')],
      responses: {
        '202': ok('{ verification }'),
        '403': R_403,
        '409': ok('A re-run of it is already going here'),
        '412': ok('Not a runner token, signed the disputed score, or already taken'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/conformance': {
    post: {
      summary: 'X20: run the Registry conformance suite (XO_PROTOCOL §8) against the connected catalogue (author)',
      'x-xo-permission': 'author',
      parameters: [WS, pathParam('registryId')],
      responses: {
        '200': ok('{ report: { role, suite, protocol, target, checkedAt, checks: [{ id, requirement, ok, detail, skipped? }], passed } }'),
        '403': R_403,
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/partner-agreements': {
    get: {
      summary: 'M10: the partner agreements this workspace signed with catalogues',
      'x-xo-permission': 'read',
      parameters: [WS],
      responses: {
        '200': ok('{ agreements: [{ agreementId, registryId, catalogue, terms, grants, signedBy, acceptedAt, envelope }] }'),
        ...standard(),
      },
    },
    post: {
      summary:
        "M10: accept a catalogue's partner agreement (manage, recent sign-in): checked, countersigned with this server's key, and the catalogue connected with the partner token",
      'x-xo-permission': 'manage',
      parameters: [WS],
      requestBody: body(obj({ url: str, agreementId: str, code: str, signedBy: str }, ['url', 'agreementId', 'code'])),
      responses: {
        '201': ok('{ agreement, registry }'),
        '400': R_400,
        '403': R_403,
        '412': ok('A wrong code, or the agreement is already accepted or ended'),
        '422': ok('The catalogue’s signature does not check out'),
        '502': ok('Not reachable'),
        ...standard(),
      },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/partner': {
    get: {
      summary: 'M10: as a partner of the catalogue: the agreement, your XOs and their licences, their sales, and what your people are owed',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('registryId')],
      description: 'Answers 404 when this connection is not a partner’s there, or the agreement ended.',
      responses: { '200': ok('{ agreement, xos, orders, balances, ledger }'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/partner/licenses/{name}': {
    put: {
      summary: 'M10: price one of the XOs you resell through the catalogue (manage, recent sign-in)',
      'x-xo-permission': 'manage',
      parameters: [WS, pathParam('registryId'), pathParam('name')],
      requestBody: body({ type: 'object' }),
      responses: { '200': ok('{ name, license }'), '400': R_400, '403': R_403, '412': ok('Changed meanwhile'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/hosted-registries/{registryId}/updates': {
    get: {
      summary: 'X4: for each XO installed here that the catalogue holds a newer version of, the newest',
      'x-xo-permission': 'read',
      parameters: [WS, pathParam('registryId')],
      responses: { '200': ok('{ updates: [{ name, installed, available, packageId }] }'), '502': ok('Not reachable'), ...standard() },
    },
  },
  '/workspaces/{workspaceId}/library/installs/preview': {
    post: {
      summary: 'Before installing a new version: what it changes for each workflow that decides with an earlier one (X10)',
      description:
        'For every workflow built from a goal that uses the package at another version: whether the new version can stand in (the decision is still there, asks for nothing the workflow does not give, still answers every column the workflow uses), and a dry run of up to 100 recent rows on both versions with every changed decision. Installing changes nothing for those workflows; each keeps its version until a person upgrades it. X23: also what installing it brings with it — `dependencies` (state `to_install` or `already_installed`), `skippedOptional`, `lock` — or `dependencyProblem` with the reason it cannot be installed as things are. `relock: true` shows the afresh resolution.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(obj({ packageId: str, relock: bool }, ['packageId'])),
      responses: {
        '200': ok('{ package, installed, workflows, onYourModel, dependencies, skippedOptional, lock | dependencyProblem, note }'),
        '400': R_400,
        ...standard(['404', ok('Unknown package')]),
      },
    },
  },
  '/workspaces/{workspaceId}/library/installs/{name}/{version}': {
    delete: {
      summary: 'Uninstall a package',
      description:
        'X23: refused (412) while another installed XO requires it, naming those XOs; `force=true` removes it anyway. Its lock file stays, so installing the same version again takes the same dependencies.',
      'x-xo-permission': 'author',
      parameters: [
        WS,
        pathParam('name'),
        pathParam('version'),
        { name: 'force', in: 'query', required: false, schema: { type: 'string', enum: ['true'] } },
      ],
      responses: {
        '200': ok('{ uninstalled }'),
        '403': R_403,
        '412': ok('Another installed XO requires it (X23)'),
        ...standard(['404', ok('Not installed, or workspace not accessible')]),
      },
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
      summary: 'Ask XO from any screen: one typed answer (answer, analyse, start, navigate, compose, clarify or cannot)',
      description:
        'The request is free text plus where the person is (place, and the workflow, run or document on screen). A model chooses the kind of request; the server checks every id and permission it names and builds the answer. A "start" answer is a prepared start for a person to confirm through the normal gated routes (readiness certificate, approvals, effect authorisation): nothing is started here. "analyse" reads one uploaded document (the same compilation as …/sources/{sourceId}/compile) and needs the author permission. The audit entry records the kind of answer and counts, never the text typed or the reply. A reviewer or viewer is never offered what they could not do. "clarify" (ADR 0087) asks one short question with two to four choices when the request could mean different things.',
      'x-xo-permission': 'read',
      parameters: [WS],
      requestBody: body(
        obj(
          {
            text: { type: 'string', maxLength: 2000 },
            conversationId: { type: 'string', description: "One of the caller's own saved conversations: an answer is saved in it." },
            attach: { ...arr(str), maxItems: 5, description: 'Names of installed XOs to focus an answer on' },
            documents: { ...arr(str), maxItems: 3, description: 'ADR 0087: ids of uploaded sources the question is about; needs text' },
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
          '{ answer, provenance } where answer.kind is answer, analyse, start, navigate, compose, clarify or cannot; provenance (A3): the models that answered and how each was reached, protected values masked, the knowledge cited (documents, XO packs, rules), installed XO versions and organisation rules in force',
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
} as const;
