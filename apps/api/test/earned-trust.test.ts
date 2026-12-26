// ADR 0105: XO asks to send reminders by itself once enough of them were right in a row, sends only what the permission covers,
// shows a person one in so many, and loses the permission at the first mistake.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import { checkPermissions, give, inWorkingHours, LEFT, listPermissions, useTrust, type Where } from '../src/earned-trust/service.js';
import type { WorkspaceRecord } from '../src/workspace/workspace.js';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGraph, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims })}.sig`;
const DAY = 86_400_000;
const iso = (offset: number) => new Date(Date.now() + offset * DAY).toISOString();
const day = (offset: number) => iso(offset).slice(0, 10);
const always = () => true;

test('trust is earned from what people approved, holds within it, and one mistake ends it', async () => {
  const box = newMailbox();
  const graph = await fakeGraph(box);
  const oauth: EgressDeps = {
    resolve: async () => ['20.190.160.1'],
    transport: async (_req: VettedRequest): Promise<EgressResponse> => ({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        access_token: 'fake-token',
        refresh_token: 'r',
        expires_in: 3599,
        token_type: 'Bearer',
        scope: 'openid email profile offline_access https://graph.microsoft.com/Mail.Send',
        id_token: idToken({
          iss: `https://login.microsoftonline.com/${TID}/v2.0`,
          tid: TID,
          aud: 'ms-client',
          oid: 'o-1',
          sub: 's-1',
          email: 'accounts@broker.example',
        }),
      }),
    }),
  };
  const credentials = {
    masterKey: randomBytes(32),
    clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
    redirectUri: 'https://xo.broker.example/oauth/callback',
    oauth,
  };
  const endpoints = { graph: graph.baseUrl, egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] } };
  try {
    await withTempDir('xo-trust-', async (dir) => {
      const server = await TestServer.start({ workspaceDataDir: dir, credentials, emailEndpoints: endpoints });
      try {
        const ok = async <T = Record<string, any>>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
          const r = await server.request(method as 'GET', path, body as never);
          assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
          return r.json<T>();
        };
        const ws = (await ok('POST', '/workspaces', { name: 'Northside' }))['workspaceId'] as string;
        const base = `/workspaces/${ws}`;
        // ADR 0110: whoever gives it is somebody here, and it holds while they are
        await ok('POST', `${base}/members`, { identityId: 'dana', role: 'reviewer' });
        const ledgerId = (await ok('POST', `${base}/ledgers`, { name: 'Sales', policy: { currency: 'INR' }, intake: {} }))['ledger']
          .ledgerId as string;
        const L = `${base}/ledgers/${ledgerId}`;
        const log = (file: string, e: unknown) => appendFile(join(dir, ws, 'ledgers', ledgerId, file), `${JSON.stringify(e)}\n`);
        const owed = (reference: string, party: string, amount: number) =>
          log('events.jsonl', {
            type: 'expected.recorded',
            at: iso(-60),
            item: { id: `exp:${reference}`, reference, party, amount, dueDate: day(-12), evidence: [{ sourceId: 's' }] },
          });
        const contacts = { Alder: ['pay@alder.example'], Birch: ['pay@birch.example'], Cedar: ['pay@cedar.example'] };
        await ok('PUT', `${L}/follow-up`, {
          followUp: { contacts, subject: '{party}: {count} overdue', body: '{items}\n{case}', rechaseAfterDays: 7 },
        });

        // a record: reminders a person approved over the last two months, about cases since resolved
        const reminded = async (n: number, party: string, amount: number, ago: number, by = 'dana') => {
          const caseId = `case_old_${n}`;
          await log('cases.jsonl', { type: 'case.opened', at: iso(-ago), caseId, party, expectedIds: [`exp:old_${n}`], reason: 'overdue' });
          await log('cases.jsonl', {
            type: 'chaser.drafted',
            at: iso(-ago),
            caseId,
            draftId: `drf_old_${n}`,
            to: ['x@x.example'],
            subject: 's',
            body: 'b',
            items: [{ expectedId: `exp:old_${n}`, amount }],
          });
          await log('cases.jsonl', { type: 'chaser.sent', at: iso(-ago), caseId, draftId: `drf_old_${n}`, messageId: `<${n}@x>`, by });
          await log('cases.jsonl', { type: 'case.resolved', at: iso(-ago), caseId, by, why: 'paid' });
        };
        for (let i = 0; i < 19; i++) await reminded(i, i % 2 === 0 ? 'Alder' : 'Birch', 500 + i * 100, 50 - Math.floor(i / 2));
        const T = `${base}/earned-trust`;
        const [short] = (await ok('GET', T))['ledgers'];
        assert.deepEqual([short.inARow, short.toGo, short.offer], [19, 1, null]);
        await reminded(19, 'Birch', 700, 20);
        const [full] = (await ok('GET', T))['ledgers'];
        assert.deepEqual(full.offer, { parties: ['Alder', 'Birch'], maxAmount: 2300, maxADay: 2, oneIn: 10 });

        // a key cannot give it, and it needs sending to be on
        const byKey = await server.request('POST', T, { ledgerId } as never);
        assert.equal(byKey.status, 412);
        assert.match(byKey.bodyText, /trust_requires_person|given by a person who signed in/);
        const c: Where = {
          workspace: { workspaceId: ws, identityId: 'dana' } as WorkspaceRecord,
          dataConfig: { dataRootDir: dir, credentials: async () => credentials } as unknown as Where['dataConfig'],
          env: {},
          endpoints,
        };
        await assert.rejects(give(c, { ledgerId, terms: {} }, 'dana'), /sending is switched off/);
        const start = await ok('POST', `${base}/credentials/oauth`, { provider: 'microsoft', capabilities: ['message.send'] });
        const state = new URL(start['authorizationUrl']).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const credentialId = (await ok('GET', `${base}/credentials`))['credentials'][0].credentialId;
        await ok('PUT', `${L}/sending`, { state: 'on', credentialId });
        await assert.rejects(give(c, { ledgerId, terms: { maxAmount: 5000 } }, 'dana'), /the largest a person approved is 2300/);
        await assert.rejects(give(c, { ledgerId, terms: { parties: ['Cedar'] } }, 'dana'), /nobody has approved one to Cedar yet/);
        const p = await give(c, { ledgerId, terms: { maxADay: 1 } }, 'dana');
        await assert.rejects(give(c, { ledgerId, terms: {} }, 'dana'), /has this permission already/);

        // one round: nothing out of hours; then one a day, only what it covers, through the same governed path
        await owed('S-1', 'Alder', 900);
        await owed('S-2', 'Birch', 9000);
        await owed('S-3', 'Cedar', 100);
        assert.equal((await useTrust(c, new Date(), () => false))[0]!.why, 'outside working hours');
        assert.equal(box.messages.length, 0);
        const round = async () => (await useTrust(c, new Date(), always))[0]!;
        // the one in ten a person must see is drawn from the draft's id; draw again until this one is not it
        let r = await round();
        for (let i = 0; i < 40 && r.sent === 0; i++) {
          const file = join(dir, ws, 'ledgers', ledgerId, 'cases.jsonl');
          const kept = (await readFile(file, 'utf8'))
            .split('\n')
            .filter((l) => l !== '' && !(l.includes('"chaser.drafted"') && !l.includes('drf_old_')));
          await writeFile(file, `${kept.join('\n')}\n`);
          r = await round();
        }
        assert.deepEqual([r.sent, r.forAPerson], [1, 2], 'Birch owes more than it covers, and nobody has approved one to Cedar');
        assert.equal(box.messages.length, 1);
        assert.equal((await round()).sent, 0, 'one went today already, and nothing is sent twice');
        const cases = (await ok('GET', `${L}/cases`))['cases'] as any[];
        const by = (party: string) => cases.find((x) => x.party === party && x.status !== 'resolved').status;
        assert.deepEqual([by('Alder'), by('Birch'), by('Cedar')], ['awaiting_reply', 'awaiting_approval', 'awaiting_approval']);
        const shown = (await ok('GET', T))['permissions'][0];
        assert.deepEqual([shown.state, shown.used, shown.record.inARow], ['on', 1, 20]);

        // one reported wrong: it has ended before the next round, and the count starts from nothing
        const alder = cases.find((x) => x.party === 'Alder' && x.status === 'awaiting_reply');
        await new Promise((done) => setTimeout(done, 5));
        await ok('POST', `${L}/cases/${alder.caseId}/decisions`, {
          kind: 'report_wrong_email',
          draftId: alder.drafts[0].draftId,
          why: 'they had paid in cash',
        });
        const after = await ok('GET', T);
        assert.deepEqual(
          [after['permissions'][0].state, after['permissions'][0].ended.why],
          ['ended', 'a person reported one wrong: they had paid in cash'],
        );
        assert.deepEqual([after['ledgers'][0].inARow, after['ledgers'][0].toGo, after['ledgers'][0].offer], [0, 20, null]);
        assert.deepEqual(await useTrust(c, new Date(), always), [], 'nothing holds any more');
        await assert.rejects(give(c, { ledgerId, terms: {} }, 'dana'), /the record is too short: 0 right in a row, and it takes 20/);

        // a permission changed on disk is not as it was signed
        const file = join(dir, ws, 'state', 'earned-trust', (await readdir(join(dir, ws, 'state', 'earned-trust')))[0]!);
        const doc = JSON.parse(await readFile(file, 'utf8'));
        const { ended: _e, ...open } = doc;
        // ADR 0110: it is a person's word, and ends when they leave or may no longer give it, whatever the record says
        for (const members of [[], [{ identityId: 'dana', role: 'viewer', addedBy: 'x', addedAt: iso(-1) }]]) {
          await writeFile(file, JSON.stringify(open));
          const gone = { ...c, workspace: { workspaceId: ws, identityId: 'owner', members } as unknown as WorkspaceRecord };
          assert.equal((await checkPermissions(gone))[0]!.ended!.why, LEFT);
        }
        await writeFile(
          file,
          JSON.stringify({ ...open, given: { ...open.given, at: iso(1), terms: { ...open.given.terms, maxAmount: 1e9 } } }),
        );
        assert.deepEqual(await useTrust(c, new Date(), always), []);
        assert.equal((await listPermissions(c))[0]!.ended!.why, 'the permission is not as it was signed');
        assert.equal(p.given.terms.maxADay, 1);
      } finally {
        await server.stop();
      }
    });
  } finally {
    await graph.close();
  }
});

test('working hours are those of whoever gave it, Monday to Saturday', () => {
  assert.equal(inWorkingHours(new Date('2026-12-25T06:30:00Z'), 'Asia/Kolkata'), true, 'noon on a Friday');
  assert.equal(inWorkingHours(new Date('2026-12-25T13:00:00Z'), 'Asia/Kolkata'), false, 'half past six in the evening');
  assert.equal(inWorkingHours(new Date('2026-12-27T06:30:00Z'), 'Asia/Kolkata'), false, 'a Sunday');
});
