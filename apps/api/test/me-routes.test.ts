/**
 * The workspace screen's routes: who is signed in, invitations addressed to a verified email, last opened, and leaving.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeMailSink } from '../src/lifecycle/system-mail.js';
import { peopleStoreFor } from '../src/people/people-store.js';
import { TestServer } from './test-helpers.js';

async function withServer(fn: (s: { server: TestServer; mail: FakeMailSink; dir: string; ws: string }) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'xo-me-'));
  const mail = new FakeMailSink();
  const env = {
    XO_API_SIGNIN: '1',
    XO_API_SIGNIN_DIR: join(dir, 'signin'),
    XO_API_SELF_SIGNUP: '1',
    XO_PUBLIC_BASE_URL: 'https://studio.example.com',
  };
  // The session and binding stores then default to `.xo-data` under the working directory: make that this test's own.
  const cwd = process.cwd();
  process.chdir(dir);
  const server = await TestServer.start({
    workspacesDir: join(dir, 'ws'),
    workspaceDataDir: join(dir, 'data'),
    env,
    systemMail: mail,
  });
  try {
    const ws = (await server.request('POST', '/workspaces', { name: 'Finance Audit', kind: 'team', region: 'eu-frankfurt' })).json<{
      workspaceId: string;
    }>().workspaceId;
    await fn({ server, mail, dir: join(dir, 'data'), ws });
  } finally {
    await server.stop();
    process.chdir(cwd);
    await rm(dir, { recursive: true, force: true });
  }
}
const as = (k: { apiKey: string }) => TestServer.authHeader(k.apiKey);
type Invites = { invitations: { invitationId: string; workspaceName: string; role: string; inviterEmail?: string }[] };
type Listed = { workspaces: { workspaceId: string; isOwner: boolean; joinedAt?: string; lastOpenedAt?: string }[] };

test('an email-link sign-in records the verified address, and /me shows it', async () => {
  await withServer(async ({ server, mail }) => {
    await server.request('POST', '/auth/email-link', { email: 'Priya@LawFirm.com' }, { authorization: '' });
    const token = /#token=([A-Za-z0-9_-]{43})/.exec(mail.lastTo('priya@lawfirm.com')?.text ?? '')?.[1];
    const session = await server.request('POST', '/auth/email-link/verify', { token }, { authorization: '' });
    const { accessCredential } = session.json<{ accessCredential: string }>();
    const me = await server.request('GET', '/me', undefined, { authorization: `Bearer ${accessCredential}` });
    assert.equal(me.status, 200, me.bodyText);
    assert.equal(me.json<{ email: string }>().email, 'priya@lawfirm.com');
    assert.equal(me.json<{ emailsInvitations: boolean }>().emailsInvitations, true);
  });
});

test('an addressed invitation reaches only the person who verified that address, once', async () => {
  await withServer(async ({ server, mail, dir, ws }) => {
    const people = peopleStoreFor(dir);
    const invitee = await server.issueAdditionalIdentity('invitee');
    const other = await server.issueAdditionalIdentity('other');
    await people.setVerifiedEmail('test-identity', 'owner@firm.com');
    await people.setVerifiedEmail('invitee', 'ananya@firm.com');
    await people.setVerifiedEmail('other', 'someone@firm.com');

    const made = await server.request('POST', `/workspaces/${ws}/invitations`, { role: 'reviewer', email: 'Ananya@firm.com' });
    assert.equal(made.status, 201, made.bodyText);
    assert.equal(made.json<{ emailed: boolean }>().emailed, true);
    assert.ok(!('token' in made.json<object>()), 'no link is handed out for an addressed invitation');
    assert.ok(!mail.lastTo('ananya@firm.com')?.text.includes('#'), 'the notice carries no secret');

    assert.deepEqual((await server.request('GET', '/me/invitations', undefined, as(other))).json<Invites>().invitations, []);
    const mine = (await server.request('GET', '/me/invitations', undefined, as(invitee))).json<Invites>().invitations;
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.workspaceName, 'Finance Audit');
    assert.equal(mine[0]!.inviterEmail, 'owner@firm.com');
    const id = mine[0]!.invitationId;

    assert.equal((await server.request('POST', `/me/invitations/${id}/accept`, {}, as(other))).status, 404);
    const joined = await server.request('POST', `/me/invitations/${id}/accept`, {}, as(invitee));
    assert.deepEqual(joined.json(), { workspaceId: ws, role: 'reviewer' });
    assert.equal((await server.request('POST', `/me/invitations/${id}/accept`, {}, as(invitee))).status, 404);
    assert.deepEqual((await server.request('GET', '/me/invitations', undefined, as(invitee))).json<Invites>().invitations, []);
  });
});

test('an addressed invitation can be declined; never grants admin; no duplicates and not to yourself', async () => {
  await withServer(async ({ server, dir, ws }) => {
    const people = peopleStoreFor(dir);
    const invitee = await server.issueAdditionalIdentity('invitee');
    await people.setVerifiedEmail('test-identity', 'owner@firm.com');
    await people.setVerifiedEmail('invitee', 'a@firm.com');
    const invite = (body: object) => server.request('POST', `/workspaces/${ws}/invitations`, body);
    assert.equal((await invite({ role: 'admin', email: 'a@firm.com' })).status, 400);
    assert.equal((await invite({ role: 'viewer', email: 'owner@firm.com' })).status, 400);
    assert.equal((await invite({ role: 'viewer', email: 'not-an-email' })).status, 400);
    assert.equal((await invite({ role: 'viewer', email: 'a@firm.com' })).status, 201);
    assert.equal((await invite({ role: 'viewer', email: 'a@firm.com' })).status, 409);
    const [one] = (await server.request('GET', '/me/invitations', undefined, as(invitee))).json<Invites>().invitations;
    assert.equal((await server.request('POST', `/me/invitations/${one!.invitationId}/decline`, {}, as(invitee))).status, 200);
    assert.deepEqual((await server.request('GET', '/me/invitations', undefined, as(invitee))).json<Invites>().invitations, []);
    const listed = (await server.request('GET', `/workspaces/${ws}/invitations`)).json<{ invitations: { state: string }[] }>();
    assert.equal(listed.invitations[0]!.state, 'declined');
  });
});

test('opened is remembered per person; a member can leave, the owner cannot', async () => {
  await withServer(async ({ server, ws }) => {
    const member = await server.issueAdditionalIdentity('member');
    await server.request('POST', `/workspaces/${ws}/members`, { identityId: 'member', role: 'viewer' });
    assert.equal((await server.request('POST', `/workspaces/${ws}/opened`, {}, as(member))).status, 200);

    const theirs = (await server.request('GET', '/workspaces', undefined, as(member))).json<Listed>().workspaces[0]!;
    assert.equal(theirs.isOwner, false);
    assert.ok(theirs.joinedAt !== undefined && theirs.lastOpenedAt !== undefined);
    const owners = (await server.request('GET', '/workspaces')).json<Listed>().workspaces[0]!;
    assert.equal(owners.isOwner, true);
    assert.equal(owners.lastOpenedAt, undefined);

    assert.equal((await server.request('POST', `/workspaces/${ws}/leave`, {})).status, 412);
    assert.equal((await server.request('POST', `/workspaces/${ws}/leave`, {}, as(member))).status, 200);
    assert.deepEqual((await server.request('GET', '/workspaces', undefined, as(member))).json<Listed>().workspaces, []);
    assert.equal((await server.request('POST', `/workspaces/${ws}/opened`, {}, as(member))).status, 404);
  });
});
