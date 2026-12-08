/**
 * ADR 0088 — the lifecycle of a workflow extension, end to end on synthetic data in a domain no pack describes (a club's dues).
 *
 *   - An extension approved through composition is live at version 1, owned by who approved it; every run is journaled.
 *   - A change is a draft: validated, run in shadow beside the live version (writing nothing), approved by a reviewer (the editor
 *     only when no one else may review), then published as version N+1. Earlier versions and earlier runs are unchanged.
 *   - Paused, archived and unpublished workflows do not run. Restoring brings a workflow back paused.
 *   - Duplicates and templates make new, unpublished workflows; dependencies name what a workflow reads and who shares it.
 *   - A run the server lost is shown as interrupted and can be run again; a run not in progress cannot be cancelled.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { TestServer, withTempDir } from './test-helpers.js';

const FEES = xlsx('Fees', [
  ['Fee Ref', 'Member', 'Amount', 'Billed On', 'Due Date'],
  ['FR-1001', 'Avery Club', 120, '01/04/2026', '15/04/2026'],
  ['FR-1002', 'Avery Club', 80, '02/04/2026', '16/04/2026'],
  ['FR-1003', 'Birch Hall', 200, '03/04/2026', '17/04/2026'],
]);
const MONEY_IN = xlsx('In', [
  ['Date Paid', 'Paid For', 'Received', 'From'],
  ['14/04/2026', 'FR-1001', 120, 'Avery Club'],
  ['20/04/2026', 'FR-1003', 200, 'Birch Hall'],
]);

interface View {
  extensionId: string;
  name: string;
  lifecycle: {
    state: string;
    published: string;
    owner: string;
    liveVersion?: number;
    versionCount: number;
    draft?: {
      stage: string;
      checks?: { problems: string[]; missing: string[] };
      shadow?: { documents: number; same: number };
      approval?: { by: string; self: boolean };
    };
    origin?: { kind: string; from: string };
  };
}
interface Run {
  runId: string;
  version: number;
  trigger: string;
  status: string;
  retryOf?: string;
  counts?: Record<string, number>;
}

async function setUp(dir: string) {
  const server = await TestServer.start({ workspaceDataDir: dir });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const base = `/workspaces/${ws}`;
  for (const [name, bytes] of [
    ['member_fees_2026.xlsx', FEES],
    ['money_in_april.xlsx', MONEY_IN],
  ] as const)
    assert.equal((await server.request('POST', `${base}/sources?filename=${name}`, Buffer.from(bytes))).status, 201);
  const c = (
    await server.request('POST', `${base}/compositions`, { goal: 'Keep track of what our members owe and chase what is overdue' })
  ).json<{ composition: { compositionId: string; candidates: { digest: string; from: string }[] } }>().composition;
  const built = c.candidates.find((x) => x.from === 'constructed')!;
  const ap = await server.request('POST', `${base}/compositions/${c.compositionId}/approve`, {
    digest: built.digest,
    acceptUnscored: true,
    acknowledgeWarnings: true,
  });
  assert.equal(ap.status, 201, ap.bodyText);
  const ext = ap.json<{ extension: { extensionId: string; name: string } }>().extension;
  return { server, ws, base, ext, e: `${base}/extensions/${ext.extensionId}` };
}

const life = async (server: TestServer, e: string, h: Record<string, string> = {}) =>
  (await server.request('GET', `${e}/lifecycle`, undefined, h)).json<
    View & { can: Record<string, boolean>; history: { action: string }[] }
  >();
const runs = async (server: TestServer, e: string) => (await server.request('GET', `${e}/runs`)).json<{ runs: Run[] }>().runs;

test('lifecycle: live at version 1; a draft is validated, shadowed, approved and published as version 2; earlier runs keep their version', async () => {
  await withTempDir('xo-life-', async (dir) => {
    const { server, base, ext, e } = await setUp(dir);
    try {
      const first = await life(server, e);
      assert.equal(first.lifecycle.state, 'live');
      assert.equal(first.lifecycle.liveVersion, 1);
      assert.ok(first.can['edit'] && first.can['publish'] && first.can['review']);

      const ran = await server.request('POST', `${e}/run?asOf=2026-04-30`, {});
      assert.equal(ran.status, 200, ran.bodyText);
      assert.equal(ran.json<{ run: Run }>().run.version, 1);
      const [r1] = await runs(server, e);
      assert.equal(r1!.status, 'succeeded');
      assert.equal(r1!.trigger, 'person');
      assert.ok((r1!.counts?.['recorded'] ?? 0) > 0);

      // the draft: nothing can be skipped
      const edited = await server.request('PUT', `${e}/draft`, { name: 'Club dues', note: 'clearer name' });
      assert.equal(edited.status, 200, edited.bodyText);
      assert.equal(edited.json<View>().lifecycle.draft?.stage, 'draft');
      assert.equal(edited.json<View>().lifecycle.state, 'live', 'the live version is untouched by a draft');
      assert.equal((await server.request('POST', `${e}/draft/shadow`, {})).status, 412, 'shadow needs a validated draft');
      assert.equal((await server.request('POST', `${e}/draft/approve`, {})).status, 412, 'approval needs a shadow run');
      assert.equal((await server.request('POST', `${e}/draft/publish`, {})).status, 412, 'publishing needs an approval');
      const bad = await server.request('PUT', `${e}/draft`, { blueprint: { id: 'X' } });
      assert.equal(bad.status, 400, 'a design that fails the checks is never saved');

      const v = await server.request('POST', `${e}/draft/validate`, {});
      assert.equal(v.json<{ passed: boolean }>().passed, true, v.bodyText);
      const sh = (await server.request('POST', `${e}/draft/shadow`, {})).json<View>();
      assert.equal(sh.lifecycle.draft?.stage, 'shadow');
      assert.ok((sh.lifecycle.draft?.shadow?.documents ?? 0) >= 2);
      assert.equal(sh.lifecycle.draft?.shadow?.same, sh.lifecycle.draft?.shadow?.documents, 'a rename places every document the same');
      // the only person who may review here edited the draft: they may approve it, and it is recorded as self-approved
      const apv = (await server.request('POST', `${e}/draft/approve`, {})).json<View>();
      assert.deepEqual(apv.lifecycle.draft?.approval?.self, true);
      const pub = await server.request('POST', `${e}/draft/publish`, {});
      assert.equal(pub.status, 200, pub.bodyText);
      assert.equal(pub.json<{ version: number }>().version, 2);

      const versions = (await server.request('GET', `${e}/versions`)).json<{
        liveVersion: number;
        versions: { version: number; name: string; selfApproved: boolean }[];
      }>();
      assert.equal(versions.liveVersion, 2);
      assert.deepEqual(
        versions.versions.map((x) => [x.version, x.name]),
        [
          [1, ext.name],
          [2, 'Club dues'],
        ],
        'version 1 is kept as it was',
      );
      const listed = (await server.request('GET', `${base}/extensions`)).json<{ extensions: View[] }>().extensions;
      assert.equal(listed[0]!.name, 'Club dues');
      assert.equal(listed[0]!.lifecycle.liveVersion, 2);

      await server.request('POST', `${e}/run?asOf=2026-04-30`, {});
      const after = await runs(server, e);
      assert.deepEqual(
        after.map((x) => x.version),
        [2, 1],
        'each run keeps the version it ran',
      );

      // a rollback publishes version 1's design again, as version 3
      const back = await server.request('POST', `${e}/versions/1/restore`, {});
      assert.equal(back.status, 200, back.bodyText);
      assert.equal(back.json<{ version: number; name: string }>().version, 3);
      assert.equal(back.json<{ name: string }>().name, ext.name);
    } finally {
      await server.stop();
    }
  });
});

test('lifecycle: someone else reviews when someone else may; a viewer changes nothing; a reviewer cannot publish', async () => {
  await withTempDir('xo-life-', async (dir) => {
    const { server, base, e } = await setUp(dir);
    try {
      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'rev', role: 'reviewer' })).status, 201);
      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'see', role: 'viewer' })).status, 201);
      const rev = TestServer.authHeader((await server.issueAdditionalIdentity('rev')).apiKey);
      const see = TestServer.authHeader((await server.issueAdditionalIdentity('see')).apiKey);

      assert.equal((await server.request('PUT', `${e}/draft`, { name: 'Renamed' }, see)).status, 403);
      assert.equal((await server.request('POST', `${e}/pause`, {}, see)).status, 403);
      await server.request('PUT', `${e}/draft`, { goal: 'Keep track of member dues and chase what is late' });
      await server.request('POST', `${e}/draft/validate`, {});
      await server.request('POST', `${e}/draft/shadow`, {});
      const own = await server.request('POST', `${e}/draft/approve`, {});
      assert.equal(own.status, 412);
      assert.match(own.bodyText, /someone else who may review/);
      const ok = await server.request('POST', `${e}/draft/approve`, {}, rev);
      assert.equal(ok.status, 200, ok.bodyText);
      assert.equal(ok.json<View>().lifecycle.draft?.approval?.self, false);
      assert.equal((await server.request('POST', `${e}/draft/publish`, {}, rev)).status, 403, 'reviewing is not publishing');
      assert.equal((await server.request('POST', `${e}/draft/publish`, {})).status, 200);

      // who owns and edits it: the owner or a manager decides
      assert.equal((await server.request('PUT', `${e}/people`, { editors: ['rev'] }, rev)).status, 403);
      const people = await server.request('PUT', `${e}/people`, { editors: ['rev', 'see'] });
      assert.equal(people.status, 200, people.bodyText);
      assert.equal((await server.request('PUT', `${e}/people`, { editors: ['nobody'] })).status, 400);
      const audit = (await server.request('GET', `${base}/audit/events?limit=500`)).bodyText;
      assert.match(audit, /extension\.version\.published/);
      assert.doesNotMatch(audit, /Avery Club|Birch Hall/, 'the audit trail holds ids and counts, never what the documents say');
    } finally {
      await server.stop();
    }
  });
});

test('lifecycle: paused, archived and unpublished workflows do not run; restoring brings one back paused', async () => {
  await withTempDir('xo-life-', async (dir) => {
    const { server, e } = await setUp(dir);
    try {
      assert.equal((await server.request('POST', `${e}/resume`, {})).status, 412, 'only a paused workflow resumes');
      assert.equal((await server.request('POST', `${e}/pause`, {})).json<View>().lifecycle.state, 'paused');
      const held = await server.request('POST', `${e}/run`, {});
      assert.equal(held.status, 412);
      assert.match(held.bodyText, /paused; resume it/);
      assert.equal((await server.request('POST', `${e}/resume`, {})).json<View>().lifecycle.state, 'live');
      assert.equal((await server.request('POST', `${e}/run?asOf=2026-04-30`, {})).status, 200);

      assert.equal((await server.request('POST', `${e}/archive`, {})).json<View>().lifecycle.state, 'archived');
      assert.equal((await server.request('POST', `${e}/run`, {})).status, 412);
      assert.equal((await server.request('PUT', `${e}/draft`, { name: 'x' })).status, 412, 'an archived workflow is not edited');
      assert.equal((await server.request('POST', `${e}/restore`, {})).json<View>().lifecycle.state, 'paused');
      const h = await life(server, e);
      assert.deepEqual(
        h.history.map((x) => x.action),
        ['paused', 'resumed', 'archived', 'restored'],
      );
    } finally {
      await server.stop();
    }
  });
});

test('lifecycle: duplicates and templates are new unpublished workflows; dependencies show what is read and shared', async () => {
  await withTempDir('xo-life-', async (dir) => {
    const { server, base, ext, e } = await setUp(dir);
    try {
      const dup = await server.request('POST', `${e}/duplicate`, { name: 'Dues, second club' });
      assert.equal(dup.status, 201, dup.bodyText);
      const copy = dup.json<View>();
      assert.equal(copy.lifecycle.state, 'draft');
      assert.equal(copy.lifecycle.published, 'unpublished');
      assert.deepEqual(copy.lifecycle.origin, { kind: 'duplicate', from: ext.extensionId, version: 1 });
      const ce = `${base}/extensions/${copy.extensionId}`;
      const notYet = await server.request('POST', `${ce}/run`, {});
      assert.equal(notYet.status, 412);
      assert.match(notYet.bodyText, /no published version yet/);
      assert.equal((await server.request('DELETE', `${ce}/draft`)).status, 412, 'its only design cannot be discarded');

      const deps = (await server.request('GET', `${e}/dependencies`)).json<{
        dependencies: {
          schemas: { id: string; installed: boolean; sharedWith: { extensionId: string }[] }[];
          ledger: { exists: boolean };
          derived: { kind: string; id: string }[];
        };
      }>().dependencies;
      assert.ok(deps.schemas.length > 0 && deps.schemas.every((s) => s.installed));
      assert.ok(
        deps.schemas.some((s) => s.sharedWith.some((x) => x.extensionId === copy.extensionId)),
        'the copy reads the same documents',
      );
      assert.ok(deps.ledger.exists);
      assert.deepEqual(deps.derived, [{ kind: 'workflow', id: copy.extensionId, name: 'Dues, second club' }]);

      const t = await server.request('POST', `${e}/template`, { name: 'Member dues', description: 'Owed, paid, chased' });
      assert.equal(t.status, 201, t.bodyText);
      const templateId = t.json<{ template: { templateId: string } }>().template.templateId;
      const list = (await server.request('GET', `${base}/extension-templates`)).json<{
        templates: { templateId: string; builtIn: boolean }[];
      }>().templates;
      assert.ok(list.some((x) => x.templateId === templateId && !x.builtIn));
      assert.ok(
        list.some((x) => x.builtIn),
        'the instance’s proven patterns are offered as templates too',
      );
      const used = await server.request('POST', `${base}/extension-templates/${templateId}/use`, { name: 'Dues, third club' });
      assert.equal(used.status, 201, used.bodyText);
      assert.equal(used.json<View>().lifecycle.origin?.kind, 'template');

      // a new workflow goes through the same stages to its first version
      const ue = `${base}/extensions/${used.json<View>().extensionId}`;
      await server.request('POST', `${ue}/draft/validate`, {});
      await server.request('POST', `${ue}/draft/shadow`, {});
      await server.request('POST', `${ue}/draft/approve`, {});
      const first = await server.request('POST', `${ue}/draft/publish`, {});
      assert.equal(first.json<{ version: number }>().version, 1);
      assert.equal((await life(server, ue)).lifecycle.state, 'live');
      assert.equal((await server.request('POST', `${ue}/run?asOf=2026-04-30`, {})).status, 200);
      assert.equal((await server.request('DELETE', `${base}/extension-templates/${templateId}`)).status, 200);
    } finally {
      await server.stop();
    }
  });
});

test('lifecycle: a run the server lost is shown as interrupted and can be run again; only a run in progress can be cancelled', async () => {
  await withTempDir('xo-life-', async (dir) => {
    const { server, ws, ext, e } = await setUp(dir);
    try {
      const lost = {
        runId: 'xrn_00000000000000000000',
        version: 1,
        trigger: 'schedule',
        by: 'extension-runner',
        asOf: '2026-04-30',
        startedAt: '2026-04-30T01:00:00.000Z',
        status: 'running',
      };
      await mkdir(join(dir, ws, 'extensions', 'runs'), { recursive: true });
      await writeFile(join(dir, ws, 'extensions', 'runs', `${ext.extensionId}.json`), JSON.stringify([lost]));
      const [shown] = await runs(server, e);
      assert.equal(shown!.status, 'interrupted');
      assert.equal((await server.request('POST', `${e}/runs/${lost.runId}/cancel`, {})).status, 412, 'it is not in progress');
      const again = await server.request('POST', `${e}/runs/${lost.runId}/retry`, {});
      assert.equal(again.status, 200, again.bodyText);
      const r = again.json<{ run: Run }>().run;
      assert.equal(r.trigger, 'retry');
      assert.equal(r.retryOf, lost.runId);
      assert.equal(r.status, 'succeeded');
      assert.ok((r.counts?.['recorded'] ?? 0) > 0, 'running again picks up the documents the lost run never recorded');
      assert.equal((await server.request('POST', `${e}/runs/${r.runId}/retry`, {})).status, 412, 'a run that succeeded is not run again');
    } finally {
      await server.stop();
    }
  });
});
