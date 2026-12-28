// Sending chasers for real: off until switched on, a batch a person approves, each draft checked against the ledger at send time,
// never twice, and stopped at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { EgressDeps, EgressResponse, VettedRequest } from '@xo/connectors';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGraph, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';

const TID = '9188040d-6c67-4c5b-b112-36a304b66dad';
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims: Record<string, unknown>) =>
  `${b64({ alg: 'none' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, iat: Math.floor(Date.now() / 1000), ...claims })}.sig`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

test('chasers: shadow until switched on; an approved batch is sent once, a stale draft is not, and the switch stops it at once', async () => {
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
  try {
    await withTempDir('xo-sending-', async (dir) => {
      const server = await TestServer.start({
        workspaceDataDir: dir,
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: { clientId: 'ms-client', clientSecret: 's' } },
          redirectUri: 'https://xo.broker.example/oauth/callback',
          oauth,
        },
        emailEndpoints: {
          graph: graph.baseUrl,
          egress: { allowPrivateNetwork: true, allowedPorts: [Number(new URL(graph.baseUrl).port)] },
        },
      });
      try {
        const ok = async <T>(method: string, path: string, body?: unknown, status = [200, 201]): Promise<T> => {
          const r = await server.request(method, path, body);
          assert.ok(status.includes(r.status), `${method} ${path} → ${r.status}: ${r.bodyText}`);
          return r.json<T>();
        };
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        const { ledger } = await ok<{ ledger: { ledgerId: string } }>('POST', `${base}/ledgers`, {
          name: 'Receivable',
          policy: { currency: 'INR' },
          intake: {},
        });
        const L = `${base}/ledgers/${ledger.ledgerId}`;
        const log = join(dir, ws, 'ledgers', ledger.ledgerId, 'events.jsonl');
        const event = (e: unknown) => appendFile(log, `${JSON.stringify(e)}\n`);
        const at = new Date(Date.now() - 40 * 86_400_000).toISOString();
        for (const [reference, amount] of [
          ['P-1', 750],
          ['P-2', 600],
        ] as const)
          await event({
            type: 'expected.recorded',
            at,
            item: { id: `exp:${reference}`, reference, party: 'Alpha Assurance', amount, dueDate: day(-10), evidence: [{ sourceId: 's' }] },
          });
        await ok('PUT', `${L}/follow-up`, {
          followUp: {
            contacts: { 'Alpha Assurance': ['payments@alpha.example'] },
            subject: '{party}: {count} amounts outstanding',
            body: 'Dear {party},\n{items}\nTotal {currency} {total}. Please quote {case}.',
          },
        });
        await ok('POST', `${L}/cases/open`, {});
        const caseId = (await ok<{ cases: { caseId: string }[] }>('GET', `${L}/cases`)).cases[0]!.caseId;
        const draft = async () => (await ok<{ draft: { draftId: string } }>('POST', `${L}/cases/${caseId}/chasers`, {})).draft.draftId;
        const d1 = await draft();

        // shadow: nothing is sent while sending is off
        await ok('POST', `${L}/chasers/send`, { drafts: [{ caseId, draftId: d1 }] }, [412]);
        assert.equal(box.messages.length, 0);

        // a sending connection, switched on by a manager
        const start = await ok<{ authorizationUrl: string }>('POST', `${base}/credentials/oauth`, {
          provider: 'microsoft',
          capabilities: ['message.send'],
        });
        const state = new URL(start.authorizationUrl).searchParams.get('state')!;
        assert.equal((await server.request('GET', `/oauth/callback?state=${state}&code=c`, undefined, { authorization: '' })).status, 200);
        const credentialId = (await ok<{ credentials: { credentialId: string }[] }>('GET', `${base}/credentials`)).credentials[0]!
          .credentialId;
        await ok('PUT', `${L}/sending`, { state: 'on', credentialId });

        // the approved batch goes out once
        const sent = await ok<{ outcomes: { outcome: string; why?: string }[]; cases: { status: string }[] }>('POST', `${L}/chasers/send`, {
          drafts: [{ caseId, draftId: d1 }],
        });
        assert.equal(sent.outcomes[0]!.outcome, 'sent', sent.outcomes[0]!.why);
        assert.equal(box.messages.length, 1);
        assert.match(box.messages[0]!.data, /payments@alpha\.example/);
        assert.equal(sent.cases[0]!.status, 'awaiting_reply');
        const again = await ok<{ outcomes: { outcome: string; why: string }[] }>('POST', `${L}/chasers/send`, {
          drafts: [{ caseId, draftId: d1 }],
        });
        assert.deepEqual([again.outcomes[0]!.outcome, again.outcomes[0]!.why], ['skipped', 'this draft was already sent']);
        assert.equal(box.messages.length, 1, 'never twice');

        // a draft overtaken by a payment is not sent
        const d2 = await draft();
        await event({
          type: 'received.recorded',
          at: new Date().toISOString(),
          item: { id: 'rcv:1', date: day(0), amount: 750, references: ['P-1'], evidence: [] },
        });
        await ok('POST', `${L}/match`, {});
        const stale = await ok<{ outcomes: { outcome: string; why: string }[] }>('POST', `${L}/chasers/send`, {
          drafts: [{ caseId, draftId: d2 }],
        });
        assert.equal(stale.outcomes[0]!.outcome, 'skipped');
        assert.match(stale.outcomes[0]!.why, /out of date/);
        assert.equal(box.messages.length, 1);

        // stopped at once
        const d3 = await draft();
        await ok('PUT', `${L}/sending`, { state: 'off' });
        await ok('POST', `${L}/chasers/send`, { drafts: [{ caseId, draftId: d3 }] }, [412]);
        assert.equal(box.messages.length, 1);

        // the scorecard counts what was sent and what a person said was wrong
        type Card = { criteria: { n: number; value?: number; met: boolean | null; basis: string }[]; summary: { mustFailed: number } };
        const card = await ok<Card>('GET', `${L}/scorecard`);
        assert.equal(card.criteria.length, 14);
        assert.deepEqual([card.criteria[0]!.value, card.criteria[0]!.met], [0, true]);
        assert.match(card.criteria[0]!.basis, /1 chasers sent/);
        assert.equal(card.criteria[5]!.met, null, 'month-end time needs a baseline');
        await ok('POST', `${L}/cases/${caseId}/decisions`, { kind: 'report_wrong_email', draftId: d1, why: 'wrong amount' });
        const after = await ok<Card>('GET', `${L}/scorecard?baselineMonthEndMinutes=600`);
        assert.deepEqual([after.criteria[0]!.value, after.criteria[0]!.met], [1, false]);
        assert.notEqual(after.criteria[5]!.met, null);
        assert.ok(after.summary.mustFailed >= 1);

        const audit = await server.request('GET', `${base}/audit/events?limit=200`);
        assert.equal(audit.status, 200, audit.bodyText);
        assert.ok(!audit.bodyText.includes('payments@alpha'), 'no addresses in the audit');
      } finally {
        await server.stop();
      }
    });
  } finally {
    await graph.close();
  }
});
