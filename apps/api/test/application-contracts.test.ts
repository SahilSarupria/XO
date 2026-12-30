/**
 * C9 — an application defines a contract of its own; once a manager reviewed it, a design uses it.
 *
 * Loyalty Hub awards loyalty points, which none of XO's contracts says. Its manifest defines three contracts (award, find an award,
 * take one back) and maps its operations to them. XO builds them with its own rules, under ids that carry the application's name,
 * and keeps them proposed: nothing uses them, nor may a manager check an operation doing one, until a manager accepted it by its
 * digest. Accepted and checked, a goal in plain words is designed from it, approved and run: the points are awarded once per row
 * and read back. When the application changes a contract, it is proposed again and its operation is checked again before
 * anything uses it. XO checks the manifest as often as a manager sets (an hour by default), not once a day.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';

const KEY = 'loyalty-hub-key-41c9';
const MEMBERS = 'Member ID,Name,Email,Points\nM-1,Asha Rao,asha@mail.example,120\nM-2,Ben Ortiz,ben@mail.example,80\n';

type Version = '1.0.0' | '2.0.0' | 'money';
function manifest(version: Version) {
  const award = {
    name: 'award_points',
    family: 'records',
    object: 'points',
    verb: 'award',
    title: version === '2.0.0' ? 'Award loyalty points to a member, with a note' : 'Award loyalty points to a member',
    verbs: ['award', 'give'],
    objects: ['loyalty points', 'points'],
    changes: 'write',
    inputs: [
      { name: 'Member', type: 'string', role: 'identifier', description: 'the member who gets them' },
      version === 'money'
        ? { name: 'Points', type: 'number', role: 'money', description: 'what they are worth' }
        : { name: 'Points', type: 'number', role: 'quantity', description: 'how many' },
    ],
    outputs: [{ name: 'Award', type: 'string', role: 'identifier', description: 'the award Loyalty Hub made' }],
    verification: { kind: 'read_back', using: 'own:find_award', compare: ['Points'], receipt: 'Award' },
    undo: 'own:revoke_award',
    postcondition: 'the member has the points in Loyalty Hub',
  };
  return {
    format: 'xo.application/1',
    name: 'Loyalty Hub',
    version: version === 'money' ? '1.0.0' : version,
    system: 'crm',
    description: 'Where the club keeps its members’ loyalty points',
    entities: [],
    contracts: [
      award,
      {
        name: 'find_award',
        family: 'records',
        object: 'points',
        verb: 'find',
        title: 'Find an award of loyalty points',
        verbs: ['find', 'look up'],
        objects: ['award'],
        changes: false,
        inputs: [{ name: 'Award', type: 'string', role: 'identifier', description: 'the award' }],
        outputs: [
          { name: 'Found', type: 'boolean', role: 'flag', description: 'whether it exists' },
          { name: 'Points', type: 'number', role: 'quantity', description: 'how many it gave' },
        ],
      },
      {
        name: 'revoke_award',
        family: 'records',
        object: 'points',
        verb: 'revoke',
        title: 'Take back an award of loyalty points',
        verbs: ['revoke', 'take back'],
        objects: ['award'],
        changes: 'write',
        inputs: [{ name: 'Award', type: 'string', role: 'identifier', description: 'the award' }],
        outputs: [{ name: 'Revoked', type: 'boolean', role: 'flag', description: 'whether it was taken back' }],
        verification: { kind: 'receipt', field: 'Revoked' },
      },
    ],
    operations: [
      {
        id: 'award',
        capability: 'own:award_points',
        label: 'Award points',
        method: 'POST',
        path: '/awards',
        body: { member: '{Member}', points: '{Points}' },
        outputs: { Award: '/id' },
      },
      {
        id: 'find',
        capability: 'own:find_award',
        label: 'Find an award',
        method: 'GET',
        path: '/awards/{Award}',
        outputs: { Found: 'exists:/id', Points: '/points' },
      },
      {
        id: 'revoke',
        capability: 'own:revoke_award',
        label: 'Take back an award',
        method: 'DELETE',
        path: '/awards/{Award}',
        outputs: { Revoked: 'succeeded' },
      },
    ],
    events: [],
  };
}

function loyaltyHub() {
  const state = {
    version: '1.0.0' as Version,
    awards: new Map<string, { member: string; points: number }>(),
    posts: [] as string[],
    lookups: [] as string[],
    manifestReads: 0,
  };
  const server = createServer((req: IncomingMessage, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://x');
      const send = (status: number, v: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers['x-loyalty-key'] !== KEY) return send(401, { error: 'no key' });
      if (req.method === 'GET' && url.pathname === '/api/.well-known/xo-application.json') {
        state.manifestReads++;
        return send(200, manifest(state.version));
      }
      if (req.method === 'POST' && url.pathname === '/api/awards') {
        const b = JSON.parse(raw) as { member: string; points: number };
        state.posts.push(b.member);
        const id = `A-${state.awards.size + 1}`;
        state.awards.set(id, { member: b.member, points: Number(b.points) });
        return send(201, { id });
      }
      const m = /^\/api\/awards\/([^/]+)$/.exec(url.pathname);
      if (m !== null) {
        const a = state.awards.get(decodeURIComponent(m[1]!));
        if (req.method === 'GET') {
          state.lookups.push(decodeURIComponent(m[1]!));
          return send(200, a === undefined ? {} : { id: m[1], points: a.points });
        }
        if (req.method === 'DELETE') {
          state.awards.delete(decodeURIComponent(m[1]!));
          return send(200, { revoked: true });
        }
      }
      send(404, { error: 'not here' });
    });
  });
  return { server, state };
}

type Own = {
  name: string;
  capability: string;
  title: string;
  digest: string;
  review: string;
  operations?: string[];
  inputs?: { name: string }[];
  verification?: { kind: string };
};
type App = {
  applicationId: string;
  integrationId: string;
  contracts: Own[];
  syncEveryMinutes: number;
  operations: { id: string; capability: string; operationId: string; checked?: boolean }[];
  pending?: { digest: string; version: string; diff: { changed: string[]; contracts?: { changed: string[] } } };
};
type Run = { runId: string; state: string; waitingFor: { runId: string; approvalId: string; summary: string; digest: string }[] };

test('C9: an application’s own contract, reviewed by a manager, is what a design uses; a changed one is reviewed again', async () => {
  const hub = loyaltyHub();
  await new Promise<void>((r) => hub.server.listen(0, '127.0.0.1', () => r()));
  const port = (hub.server.address() as AddressInfo).port;
  try {
    await withTempDir('xo-c9-', async (dir) => {
      const { FsWorkspaceStore } = await import('../src/workspace/fs-workspace-store.js');
      const { LocalFsBlobStore } = await import('@xo/storage');
      const { PackageTrustPolicy } = await import('@xo/package-sdk');
      const { syncDueApplications } = await import('../src/workflow-controls/scheduler.js');
      const workspaceStore = new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'workspaces')));
      const credentials = {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      };
      const egress = { allowPrivateNetwork: true, allowedPorts: [port] };
      const server = await TestServer.start({
        workspaceDataDir: join(dir, 'data'),
        workspaceStore,
        credentials,
        emailEndpoints: { egress },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const attach = () =>
          server.request('POST', `${base}/applications`, {
            url: `http://127.0.0.1:${port}/api`,
            auth: { kind: 'header', header: 'X-Loyalty-Key' },
            key: KEY,
          });

        // an application's own contract never moves money: the manifest is refused, and says why
        hub.state.version = 'money';
        const refused = await attach();
        assert.equal(refused.status, 400, refused.bodyText);
        assert.match(refused.bodyText, /contract “award_points”: an application's own contract does not move money/);
        hub.state.version = '1.0.0';

        const attached = await attach();
        assert.equal(attached.status, 201, attached.bodyText);
        const { application, appKey } = attached.json<{ application: App; appKey: string }>();
        assert.match(attached.json<{ note: string }>().note, /defines contracts of its own/);
        assert.deepEqual(
          application.contracts.map((c) => [c.name, c.capability, c.review]),
          [
            ['award_points', 'records.loyalty_hub_points.award', 'proposed'],
            ['find_award', 'records.loyalty_hub_points.find', 'proposed'],
            ['revoke_award', 'records.loyalty_hub_points.revoke', 'proposed'],
          ],
        );
        const award = application.contracts[0]!;
        assert.deepEqual(award.operations, ['Award points']);
        assert.deepEqual(
          award.inputs?.map((i) => i.name),
          ['Member', 'Points'],
        );
        assert.equal(award.verification?.kind, 'read_back');
        assert.equal(application.syncEveryMinutes, 60, 'checked every hour by default');
        const op = (id: string) => application.operations.find((o) => o.id === id)!.operationId;
        assert.equal(application.operations.find((o) => o.id === 'award')?.capability, 'records.loyalty_hub_points.award');
        const A = `${base}/applications/${application.applicationId}`;
        const I = `${base}/integrations/${application.integrationId}`;
        const capabilityState = async (id: string) =>
          (await server.request('GET', `${base}/capabilities`))
            .json<{ capabilities: { id: string; state: string }[] }>()
            .capabilities.find((c) => c.id === id)?.state;

        // proposed is not permitted: nothing lists it, and no operation doing it may be checked
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), undefined);
        const early = await server.request('POST', `${I}/operations/${op('find')}/verify`, { sample: { Award: 'A-0' } });
        assert.equal(early.status, 412, early.bodyText);
        assert.match(early.bodyText, /a manager reviews that before XO uses it/);

        // the app sees its contracts are waiting
        const me = (await server.request('GET', '/apps/v1/me', undefined, { authorization: `Bearer ${appKey}` })).json<{
          application: { contracts: { name: string; review: string }[] };
        }>();
        assert.deepEqual(
          me.application.contracts.map((c) => c.review),
          ['proposed', 'proposed', 'proposed'],
        );

        // a review names the contract the manager saw: another digest is refused
        const review = (name: string, decision: string, digest: string) =>
          server.request('POST', `${A}/contracts/${name}/review`, { decision, digest });
        assert.equal((await review('award_points', 'accept', 'sha256:0')).status, 412);
        assert.equal((await review('nope', 'accept', award.digest)).status, 404);
        assert.equal((await review('award_points', 'maybe', award.digest)).status, 400);
        for (const c of application.contracts) assert.equal((await review(c.name, 'accept', c.digest)).status, 200);
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), 'unverified', 'accepted, and not checked yet');

        // a manager checks the operations, as for any integration
        const check = async (id: string, sample: Record<string, string>) => {
          const first = await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample });
          assert.equal(first.status, 200, first.bodyText);
          const r = first.json<{ verified: boolean; digest?: string }>();
          if (r.verified) return;
          const ok = await server.request('POST', `${I}/operations/${op(id)}/verify`, { sample, confirm: r.digest });
          assert.equal(ok.json<{ verified: boolean }>().verified, true, ok.bodyText);
        };
        await check('find', { Award: 'A-0' });
        await check('award', { Member: 'M-TEST', Points: '1' });
        await check('revoke', { Award: 'A-0' });
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), 'authorized');

        // rejected after being accepted: nothing uses it and its operation is no longer checked; accepted again, checked again
        assert.equal((await review('award_points', 'reject', award.digest)).status, 200);
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), undefined);
        assert.equal((await review('award_points', 'accept', award.digest)).status, 200);
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), 'unverified');
        await check('award', { Member: 'M-TEST', Points: '1' });

        // a goal in plain words is designed from it, approved, and run: once per row, read back
        assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
        const made = await server.request('POST', `${base}/workflow-designs`, {
          goal: 'Award loyalty points to each member in Loyalty Hub',
        });
        assert.equal(made.status, 201, made.bodyText);
        const d = made.json<{
          designs: {
            designId: string;
            digest: string;
            trace: { capabilities?: { uses: { capability: string; means: { name: string }; inputs: Record<string, unknown> }[] } };
          }[];
        }>().designs[0]!;
        const uses = d.trace.capabilities?.uses ?? [];
        assert.deepEqual(
          uses.map((u) => [u.capability, u.means.name]),
          [['records.loyalty_hub_points.award', 'Loyalty Hub']],
          JSON.stringify(d.trace),
        );
        const wf = (
          await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
        ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
        const W = `${base}/constructed-workflows/${wf}`;
        const run = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        assert.equal(run.state, 'waiting', JSON.stringify(run));
        const a = run.waitingFor[0]!;
        assert.match(a.summary, /Asha Rao/);
        hub.state.posts.length = 0;
        const done = (
          await server.request('POST', `${W}/runs/${a.runId}/approvals/${a.approvalId}`, { action: 'approve', digest: a.digest })
        ).json<{ run: Run }>().run;
        assert.equal(done.state, 'completed', JSON.stringify(done));
        assert.deepEqual(hub.state.posts.sort(), ['M-1', 'M-2']);
        // each award was read back with the application's own find
        const made2 = [...hub.state.awards.entries()].filter(([, v]) => v.member === 'M-1' || v.member === 'M-2').map(([k]) => k);
        assert.equal(made2.length, 2);
        for (const id of made2) assert.ok(hub.state.lookups.includes(id), `${id} read back: ${JSON.stringify(hub.state.lookups)}`);

        // the application changes the contract: proposed again, its operation declared again and not checked
        hub.state.version = '2.0.0';
        const synced = (await server.request('POST', `${A}/sync`)).json<{ application: App; changed: boolean }>();
        assert.equal(synced.changed, true);
        assert.deepEqual(synced.application.pending?.diff.contracts?.changed, ['award_points']);
        assert.deepEqual(synced.application.pending?.diff.changed, ['award'], 'the operation doing it changed in meaning');
        const up = await server.request('POST', `${A}/upgrade`, { digest: synced.application.pending!.digest });
        assert.equal(up.status, 200, up.bodyText);
        const after = up.json<{ application: App }>().application;
        assert.deepEqual(
          after.contracts.map((c) => [c.name, c.review]),
          [
            ['award_points', 'proposed'],
            ['find_award', 'accepted'],
            ['revoke_award', 'accepted'],
          ],
          'only the changed contract is reviewed again',
        );
        assert.equal(after.operations.find((o) => o.id === 'award')?.checked, false);
        assert.equal(after.operations.find((o) => o.id === 'find')?.checked, true, 'what did not change stays checked');
        assert.equal(await capabilityState('records.loyalty_hub_points.award'), undefined);
        // the approved workflow awards nothing through a contract no one has accepted again
        hub.state.posts.length = 0;
        const more = 'Member ID,Name,Email,Points\nM-3,Chen Wei,chen@mail.example,40\n';
        assert.equal((await server.request('POST', `${base}/sources?filename=members-new.csv`, Buffer.from(more))).status, 201);
        const held = (await server.request('POST', `${W}/runs`, {})).json<{ run: Run }>().run;
        const hw = held.waitingFor[0];
        if (hw !== undefined)
          await server.request('POST', `${W}/runs/${hw.runId}/approvals/${hw.approvalId}`, { action: 'approve', digest: hw.digest });
        assert.deepEqual(hub.state.posts, [], `nothing was awarded through the changed contract (${held.state})`);

        // how often XO checks it: 15 minutes to a day
        assert.equal((await server.request('PUT', `${A}/sync`, { syncEveryMinutes: 5 })).status, 400);
        assert.equal((await server.request('PUT', `${A}/sync`, { syncEveryMinutes: 2000 })).status, 400);
        const set = await server.request('PUT', `${A}/sync`, { syncEveryMinutes: 30 });
        assert.equal(set.status, 200, set.bodyText);
        assert.equal(set.json<{ application: App }>().application.syncEveryMinutes, 30);
        const deps = {
          workspaceStore,
          dataConfig: {
            dataRootDir: join(dir, 'data'),
            packageTrustPolicy: PackageTrustPolicy.development(),
            credentials: async () => credentials,
          },
          egress,
        } as unknown as Parameters<typeof syncDueApplications>[0];
        const reads = hub.state.manifestReads;
        assert.equal(await syncDueApplications(deps, new Date(Date.now() + 10 * 60_000)), 0, 'not yet');
        assert.equal(await syncDueApplications(deps, new Date(Date.now() + 31 * 60_000)), 1, 'after its 30 minutes');
        assert.equal(hub.state.manifestReads, reads + 1);
        // unchanged checks are not written to the audit log; an application that stops answering is, once
        const audit = async () =>
          (await server.request('GET', `${base}/audit/events?event=application.synced`))
            .json<{ events: { detail?: Record<string, unknown> }[] }>()
            .events.filter((e) => e.detail?.['outcome'] !== undefined);
        const quiet = (await audit()).length;
        hub.server.closeAllConnections();
        await new Promise<void>((r) => hub.server.close(() => r()));
        assert.equal(await syncDueApplications(deps, new Date(Date.now() + 62 * 60_000)), 0);
        assert.equal(await syncDueApplications(deps, new Date(Date.now() + 93 * 60_000)), 0);
        const said = await audit();
        assert.equal(said.length, quiet + 1, JSON.stringify(said));
        assert.match(String(said.at(-1)!.detail!['outcome']), /^not reached/);
        const gone = (await server.request('GET', A)).json<{ application: { reachable?: boolean } }>().application;
        assert.equal(gone.reachable, false);
      } finally {
        await server.stop();
      }
    });
  } finally {
    if (hub.server.listening) hub.server.close();
  }
});

test('C9: XO accepts the manifests its SDKs accept, and refuses the ones they refuse (sdks/app/conformance)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { checkManifest } = await import('../src/capabilities/applications.js');
  const doc = JSON.parse(
    await readFile(join(import.meta.dirname, '..', '..', '..', 'sdks', 'app', 'conformance', 'cases.json'), 'utf8'),
  ) as {
    cases: { name: string; manifest: unknown; problems: string[] }[];
  };
  assert.ok(doc.cases.length >= 20);
  for (const c of doc.cases) {
    let refused: string | undefined;
    try {
      checkManifest(c.manifest);
    } catch (e) {
      refused = (e as Error).message;
    }
    if (c.problems.length === 0) assert.equal(refused, undefined, `${c.name}: ${refused}`);
    else assert.notEqual(refused, undefined, `${c.name}: XO accepted it`);
  }
});
