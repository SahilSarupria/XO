/**
 * K9 — acceptance: with Microsoft Entra ID connected, "needs approval from the team lead" reaches the right person for three teams,
 * with no sentence saying who that is. The directory comes through the workspace's credential broker from a fake Microsoft Graph
 * (users, managers, and out-of-office from free/busy); one lead is away, so their request goes to whom they report to.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import { xlsx } from '../../../packages/evaluation/sets/broker/xlsx.js';
import { Directory, routeApprover, type DirectorySnapshot } from '../src/people/directory.js';
import { peopleStoreFor } from '../src/people/people-store.js';
import { TestServer, withTempDir } from './test-helpers.js';

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims })}.sig`;

interface GraphUser {
  id: string;
  displayName: string;
  mail: string;
  jobTitle?: string;
  department?: string;
  accountEnabled: boolean;
  manager?: string;
}

const USERS: GraphUser[] = [
  {
    id: 'u-coo',
    displayName: 'Meera Coo',
    mail: 'meera@acme.example',
    jobTitle: 'Chief Operating Officer',
    department: 'Leadership',
    accountEnabled: true,
  },
  {
    id: 'u-cl',
    displayName: 'Priya Shah',
    mail: 'priya@acme.example',
    jobTitle: 'Claims Lead',
    department: 'Claims',
    accountEnabled: true,
    manager: 'u-coo',
  },
  { id: 'u-c1', displayName: 'Asha Rao', mail: 'asha@acme.example', department: 'Claims', accountEnabled: true, manager: 'u-cl' },
  { id: 'u-c2', displayName: 'Ravi Iyer', mail: 'ravi@acme.example', department: 'Claims', accountEnabled: true, manager: 'u-cl' },
  {
    id: 'u-bl',
    displayName: 'Tom Brandt',
    mail: 'tom@acme.example',
    jobTitle: 'Billing Lead',
    department: 'Billing',
    accountEnabled: true,
    manager: 'u-coo',
  },
  { id: 'u-b1', displayName: 'Lin Wu', mail: 'lin@acme.example', department: 'Billing', accountEnabled: true, manager: 'u-bl' },
  {
    id: 'u-ol',
    displayName: 'Omar Haddad',
    mail: 'omar@acme.example',
    jobTitle: 'Operations Lead',
    department: 'Operations',
    accountEnabled: true,
    manager: 'u-coo',
  },
  { id: 'u-o1', displayName: 'Sara Kim', mail: 'sara@acme.example', department: 'Operations', accountEnabled: true, manager: 'u-ol' },
  { id: 'u-o2', displayName: 'Dev Patel', mail: 'dev@acme.example', department: 'Operations', accountEnabled: true, manager: 'u-ol' },
  { id: 'u-gone', displayName: 'Former Person', mail: 'former@acme.example', department: 'Claims', accountEnabled: false, manager: 'u-cl' },
];

/** A fake Microsoft: sign-in with User.Read.All and Calendars.ReadBasic, and a Graph with users (two pages) and free/busy. */
function fakeMicrosoft(seen: string[]): EgressDeps {
  const j = (status: number, body: unknown): EgressResponse => ({
    status,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    resolve: async () => ['20.190.160.1'],
    transport: async (req: VettedRequest): Promise<EgressResponse> => {
      seen.push(`${req.method} ${req.url.toString()}`);
      if (req.url.hostname === 'login.microsoftonline.com')
        return j(200, {
          access_token: 'GRAPH-ACCESS-SECRET',
          refresh_token: 'r',
          expires_in: 3599,
          token_type: 'Bearer',
          scope:
            'openid email profile offline_access https://graph.microsoft.com/User.Read.All https://graph.microsoft.com/Calendars.ReadBasic',
          id_token: idToken({
            iss: `https://login.microsoftonline.com/${TID}/v2.0`,
            tid: TID,
            aud: 'ms-client',
            oid: 'o-1',
            sub: 's-1',
            email: 'it@acme.example',
          }),
        });
      if (req.headers['authorization'] !== 'Bearer GRAPH-ACCESS-SECRET') return j(401, {});
      const path = req.url.pathname;
      if (req.method === 'GET' && path === '/v1.0/users') {
        assert.match(req.url.searchParams.get('$expand') ?? '', /^manager/);
        const page = req.url.searchParams.get('$skiptoken') === 'p2' ? 2 : 1;
        const rows = page === 1 ? USERS.slice(0, 5) : USERS.slice(5);
        return j(200, {
          value: rows.map(({ manager, ...u }) => ({
            ...u,
            userPrincipalName: u.mail,
            ...(manager !== undefined ? { manager: { id: manager } } : {}),
          })),
          ...(page === 1
            ? {
                '@odata.nextLink': `https://graph.microsoft.com/v1.0/users?$select=id,displayName,mail&$expand=manager($select=id)&$top=100&$skiptoken=p2`,
              }
            : {}),
        });
      }
      if (req.method === 'POST' && path === '/v1.0/me/calendar/getSchedule') {
        const asked = JSON.parse(String(req.body)) as { schedules: string[]; startTime: { dateTime: string } };
        const start = Date.parse(`${asked.startTime.dateTime}Z`);
        const t = (ms: number) => ({ dateTime: new Date(ms).toISOString().replace('Z', '0000'), timeZone: 'UTC' });
        return j(200, {
          value: asked.schedules.map((s) => ({
            scheduleId: s,
            availabilityView: '',
            // Omar is out of office for the next three days; Tom has an ordinary meeting
            scheduleItems:
              s === 'omar@acme.example'
                ? [{ status: 'oof', start: t(start - 3_600_000), end: t(start + 3 * 86_400_000) }]
                : s === 'tom@acme.example'
                  ? [{ status: 'busy', start: t(start), end: t(start + 3_600_000) }]
                  : [],
          })),
        });
      }
      return j(404, {});
    },
  };
}

const REQUESTS = xlsx('Requests', [
  ['Request No', 'Team', 'Item', 'Amount'],
  ['PR-301', 'Claims', 'Adjuster laptops', 4200],
  ['PR-302', 'Billing', 'Invoice printer', 900],
  ['PR-303', 'Operations', 'Forklift service', 2600],
  ['PR-304', 'Claims', 'Training course', 1500],
]);
const GOAL = 'Route our purchase requests for approval. Every request needs approval from the team lead.';

test('K9: “the team lead” reaches each team’s own lead, and an away lead’s request goes to whom they report to', async () => {
  await withTempDir('xo-k9-', async (dir) => {
    const seen: string[] = [];
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
        redirectUri: 'https://xo.acme.example/oauth/callback',
        oauth: fakeMicrosoft(seen),
      },
    });
    try {
      const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
        const r = await server.request(method, path, body);
        assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
        return r.json<T>();
      };
      const ws = (await ok<{ workspaceId: string }>('POST', '/workspaces', {})).workspaceId;
      const base = `/workspaces/${ws}`;

      // the people who approve are members, each signed in with their work address
      const people = peopleStoreFor(dir);
      const keys: Record<string, { apiKey: string }> = {};
      for (const [id, email] of [
        ['usr_priya', 'priya@acme.example'],
        ['usr_tom', 'tom@acme.example'],
        ['usr_omar', 'omar@acme.example'],
        ['usr_meera', 'meera@acme.example'],
      ] as const) {
        keys[id] = await server.issueAdditionalIdentity(id);
        await ok('POST', `${base}/members`, { identityId: id, role: 'reviewer' });
        await people.setVerifiedEmail(id, email);
      }

      // Entra connected with the directory permission, then the directory read through it
      const start = await ok<{ authorizationUrl: string; scopes: string[] }>('POST', `${base}/credentials/oauth`, {
        provider: 'microsoft',
        capabilities: ['directory.read'],
      });
      assert.ok(start.scopes.includes('User.Read.All') && start.scopes.includes('Calendars.ReadBasic'), start.scopes.join(' '));
      const state = new URL(start.authorizationUrl).searchParams.get('state')!;
      const cb = await server.request('GET', `/oauth/callback?state=${state}&code=abc`, undefined, { authorization: '' });
      assert.equal(cb.status, 200, cb.bodyText);
      const credentialId = (await ok<{ credentials: { credentialId: string }[] }>('GET', `${base}/credentials`)).credentials[0]!
        .credentialId;
      const connected = await ok<{ people: number; teams: number }>('PUT', `${base}/directory`, { provider: 'microsoft', credentialId });
      assert.deepEqual(connected.people, 9, 'the disabled account is left out');
      assert.equal(connected.teams, 4);
      const d = await ok<{ teams: { name: string; lead?: { email: string } }[]; away: { email: string }[] }>('GET', `${base}/directory`);
      assert.deepEqual(Object.fromEntries(d.teams.map((t) => [t.name, t.lead?.email])), {
        Billing: 'tom@acme.example',
        Claims: 'priya@acme.example',
        Leadership: undefined,
        Operations: 'omar@acme.example',
      });
      assert.deepEqual(
        d.away.map((a) => a.email),
        ['omar@acme.example'],
      );
      assert.ok(
        seen.every((s) => !s.includes('GRAPH-ACCESS-SECRET')),
        'the token is never in a URL',
      );

      // the goal names no one; the rule's words are "the team lead"
      assert.equal((await server.request('POST', `${base}/sources?filename=purchase_requests.xlsx`, Buffer.from(REQUESTS))).status, 201);
      const design = (await ok<{ designs: { designId: string; digest: string }[] }>('POST', `${base}/workflow-designs`, { goal: GOAL }))
        .designs[0]!;
      const wf = await ok<{ workflow: { workflowId: string } }>('POST', `${base}/workflow-designs/${design.designId}/approve`, {
        digest: design.digest,
        acknowledgeWarnings: true,
      });
      const A = `${base}/constructed-workflows/${wf.workflow.workflowId}`;
      await ok('POST', `${A}/runs`, {});

      const tasksOf = async (id: string) =>
        (await server.request('GET', `${base}/tasks`, undefined, TestServer.authHeader(keys[id]!.apiKey))).json<{
          tasks: { summary: string; mine: boolean; byDirectory?: boolean; assignedTo?: string }[];
        }>().tasks;
      const mine = async (id: string) =>
        (await tasksOf(id))
          .filter((t) => t.mine)
          .map((t) => /request (PR-\d+)/.exec(t.summary)?.[1])
          .sort();
      assert.deepEqual(await mine('usr_priya'), ['PR-301', 'PR-304'], 'Claims → Priya');
      assert.deepEqual(await mine('usr_tom'), ['PR-302'], 'Billing → Tom (a meeting is not being away)');
      assert.deepEqual(await mine('usr_omar'), [], 'Omar is away');
      assert.deepEqual(await mine('usr_meera'), ['PR-303'], 'Operations → Omar is away → Meera, whom he reports to');
      assert.ok((await tasksOf('usr_priya')).filter((t) => t.mine).every((t) => t.byDirectory === true));
      // someone else's assigned approval is not theirs to decide
      assert.equal(
        (await tasksOf('usr_tom')).some((t) => /PR-301/.test(t.summary)),
        false,
      );

      // the audit names identities and how, never a name or an address
      const audit = await server.request('GET', `${base}/audit/events?event=approval.delegated`);
      assert.equal(audit.status, 200, audit.bodyText);
      assert.equal((audit.bodyText.match(/"by":"directory"/g) ?? []).length, 4);
      assert.ok(!/acme\.example|Priya|Omar/.test(audit.bodyText));

      // a preview: who the words mean for one request
      const preview = await ok<{ person: { email: string }; how: string; passedOver: { email: string }[] }>(
        'POST',
        `${base}/directory/route`,
        {
          approver: 'the team lead',
          team: 'Operations',
        },
      );
      assert.deepEqual(
        [preview.person.email, preview.how, preview.passedOver.map((p) => p.email)],
        ['meera@acme.example', 'team_lead', ['omar@acme.example']],
      );
      assert.deepEqual(
        (
          await ok<{ person: { email: string } }>('POST', `${base}/directory/route`, {
            approver: 'their manager',
            requester: 'lin@acme.example',
          })
        ).person.email,
        'tom@acme.example',
      );
      assert.match(
        (await ok<{ unresolved: string }>('POST', `${base}/directory/route`, { approver: 'the team lead', team: 'Marketing' })).unresolved,
        /no team “Marketing”/,
      );

      // disconnecting forgets the copy
      await ok('DELETE', `${base}/directory`);
      assert.equal((await ok<{ source: string | null }>('GET', `${base}/directory`)).source, null);
    } finally {
      await server.stop();
    }
  });
});

test('K9: what an approver’s words mean, by the directory alone', () => {
  const at = new Date('2026-12-18T10:00:00Z');
  const snap: DirectorySnapshot = {
    source: 'google',
    syncedAt: at.toISOString(),
    inactive: 0,
    people: [
      { key: 'g:ceo', email: 'ceo@x.example', name: 'Chief', title: 'Director' },
      { key: 'g:fl', email: 'fl@x.example', name: 'Fin Lead', title: 'Finance Manager', team: 'Finance', managerKey: 'g:ceo' },
      { key: 'g:f1', email: 'f1@x.example', team: 'Finance', managerKey: 'g:fl' },
      { key: 'g:f2', email: 'f2@x.example', team: 'Finance', managerKey: 'g:fl' },
      { key: 'g:s1', email: 's1@x.example', team: 'Sales', managerKey: 'g:a' },
      { key: 'g:s2', email: 's2@x.example', team: 'Sales', managerKey: 'g:b' },
      {
        key: 'g:a',
        email: 'a@x.example',
        team: 'Sales',
        managerKey: 'g:ceo',
        away: [{ from: '2026-12-17T00:00:00Z', until: '2026-12-19T00:00:00Z' }],
      },
      { key: 'g:b', email: 'b@x.example', team: 'Sales', managerKey: 'g:ceo' },
    ],
  };
  const dir = new Directory(snap);
  const who = (phrase: string, r: { team?: string; requester?: string } = {}) => {
    const x = routeApprover(dir, phrase, r, at);
    return 'unresolved' in x
      ? `? ${x.unresolved}`
      : `${x.person.email} (${x.how}${x.passedOver.length > 0 ? `, past ${x.passedOver.map((p) => p.email).join(',')}` : ''})`;
  };
  assert.equal(who('the team lead', { team: 'finance' }), 'fl@x.example (team_lead)');
  assert.equal(who('their manager', { requester: 'f1@x.example' }), 'fl@x.example (manager)');
  assert.equal(who('the team lead', { requester: 'f2@x.example' }), 'fl@x.example (team_lead)', 'the requester’s team');
  assert.equal(
    who('the team lead', { team: 'Finance', requester: 'fl@x.example' }),
    'ceo@x.example (manager)',
    'the lead’s own request goes up',
  );
  assert.equal(who('the finance manager'), 'fl@x.example (title)');
  assert.equal(who('the head of Finance'), 'fl@x.example (team_lead)');
  assert.equal(who('the director'), 'ceo@x.example (title)');
  assert.match(who('the team lead', { team: 'Sales' }), /^\? Sales has no single lead/, 'two people share its reports: no guess');
  assert.match(who('their manager', { requester: 's1@x.example' }), /^ceo@x\.example \(manager, past a@x\.example\)$/);
  assert.match(who('the team lead'), /^\? the request has no team/);
  assert.match(who('the procurement officer'), /^\? the directory has nobody/);
  assert.match(who('their manager', { requester: 'nobody@x.example' }), /does not know/);
});

test('K9: without a connected directory, a workspace reads its organization’s SCIM provisioning (department and manager)', async () => {
  await withTempDir('xo-k9-scim-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', '/workspaces', { name: 'Purchasing', orgId: org })).json<{ workspaceId: string }>()
        .workspaceId;
      assert.equal((await server.request('GET', `/workspaces/${ws}/directory`)).json<{ source: unknown }>().source, null);
      const token = (await server.request('POST', `/organizations/${org}/scim-tokens`, {})).json<{ token: string }>().token;
      const scim = async (body: unknown) => {
        const r = await fetch(`${server.baseUrl}/scim/v2/Users`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' },
          body: JSON.stringify(body),
        });
        assert.equal(r.status, 201, await r.clone().text());
        return ((await r.json()) as { id: string }).id;
      };
      const ENT = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';
      const lead = await scim({
        userName: 'kiran@acme.example',
        displayName: 'Kiran Lead',
        title: 'Claims Lead',
        [ENT]: { department: 'Claims' },
      });
      await scim({ userName: 'a@acme.example', [ENT]: { department: 'Claims', manager: { value: lead } } });
      const b = await scim({ userName: 'b@acme.example', [ENT]: { department: 'Claims' } });
      // Entra sets the manager afterwards, by PATCH
      const patched = await fetch(`${server.baseUrl}/scim/v2/Users/${b}`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/scim+json' },
        body: JSON.stringify({ Operations: [{ op: 'Add', path: `${ENT}:manager`, value: lead }] }),
      });
      assert.equal(patched.status, 200);
      assert.equal(((await patched.json()) as Record<string, { manager?: { value: string } }>)[ENT]?.manager?.value, lead);
      const d = (await server.request('GET', `/workspaces/${ws}/directory`)).json<{
        source: string;
        teams: { name: string; lead?: { email: string } }[];
      }>();
      assert.equal(d.source, 'scim');
      assert.deepEqual(d.teams, [{ name: 'Claims', members: 3, lead: { name: 'Kiran Lead', email: 'kiran@acme.example' } }]);
      const r = (
        await server.request('POST', `/workspaces/${ws}/directory/route`, { approver: 'the team lead', requester: 'b@acme.example' })
      ).json<{
        person: { email: string };
      }>();
      assert.equal(r.person.email, 'kiran@acme.example');
    } finally {
      await server.stop();
    }
  });
});
