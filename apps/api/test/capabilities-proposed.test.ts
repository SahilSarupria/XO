/**
 * ADR 0093 — a goal worded far from XO's own words ("find out from Ledgerly whether each member has settled up; thank the ones who
 * did"). The rules read no capability from it; the workspace's model proposes which contracts the clauses mean, from headers,
 * contracts and operation names only, and XO keeps only what the goal's own words, the catalogue and the rows support. A proposal
 * that would act on every row when the goal picked some, or name a capability XO does not have, is refused and said.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { ScriptableTestProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';

const MEMBERS =
  'Member ID,Full Name,Email,Fee\nM-1001,Asha Rao,asha@mail.example,1275\nM-1002,Ben Ortiz,ben@mail.example,1275\nM-1003,Chen Wei,chen@mail.example,915\n';
const GOAL = 'Find out from Ledgerly whether each member has settled up. Thank the ones who did by email';

const reply = (text: string) => ({
  kind: 'success' as const,
  response: { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'l', finishReason: 'stop' as const },
});

test('a goal worded unlike XO’s words: the model proposes, XO checks, and only what holds is kept', async () => {
  const ledgerly = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ paid: url.searchParams.get('ref') !== 'M-1002' }));
  });
  await new Promise<void>((r) => ledgerly.listen(0, '127.0.0.1', () => r()));
  const port = (ledgerly.address() as AddressInfo).port;
  try {
    await withTempDir('xo-capabilities-proposed-', async (dir) => {
      let script: ScriptableTestProvider | undefined;
      const server = await TestServer.start({
        workspaceDataDir: dir,
        chatProviderFactory: (id) => (id === 'ollama' ? script : undefined),
        credentials: {
          masterKey: randomBytes(32),
          clients: { google: undefined, microsoft: undefined },
          redirectUri: 'https://xo.example/cb',
        },
        emailEndpoints: { egress: { allowPrivateNetwork: true, allowedPorts: [port] } },
      });
      try {
        const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
        const base = `/workspaces/${ws}`;
        assert.equal((await server.request('POST', `${base}/sources?filename=members.csv`, Buffer.from(MEMBERS))).status, 201);
        const added = await server.request('POST', `${base}/integrations`, {
          name: 'Ledgerly',
          system: 'accounting',
          url: `http://127.0.0.1:${port}/api`,
          auth: { kind: 'header', header: 'X-Api-Key' },
          key: 'ledgerly-key-123',
        });
        const I = `${base}/integrations/${added.json<{ integration: { integrationId: string } }>().integration.integrationId}`;
        const op = (
          await server.request('PUT', `${I}/operations`, {
            capability: 'finance.payment.verify',
            label: 'Check payment',
            method: 'GET',
            path: '/payments',
            query: { ref: '{reference}' },
            outputs: { Paid: '/paid' },
          })
        ).json<{ operation: { operationId: string } }>().operation.operationId;
        assert.equal((await server.request('POST', `${I}/operations/${op}/verify`, { sample: { reference: 'M-1001' } })).status, 200);

        type Discovered = {
          needs: { need: { clause: string; proposed?: { capability: string } }; chosen?: { capability: string } }[];
          proposedByModel: { clause: string; capability: string }[];
          refused: { clause: string; why: string }[];
        };
        // with no model, nothing is proposed: the clauses stay what XO cannot do, said plainly
        const without = (await server.request('POST', `${base}/capabilities/discover`, { goal: GOAL })).json<Discovered>();
        assert.equal(without.proposedByModel.length, 0);
        assert.ok(without.needs.every((n) => n.chosen === undefined));

        script = new ScriptableTestProvider('ollama', [
          reply(
            JSON.stringify({
              needs: [
                { clause: 'c1', capability: 'finance.payment.verify', object: 'member', system: 'ledgerly' },
                // a change for every row, when the goal picked some: refused
                { clause: 'c2', capability: 'communication.email.send', object: 'ones' },
                { clause: 'c2', capability: 'communication.email.send', condition: { words: 'did', polarity: 'yes', means: 'paid' } },
                { clause: 'c1', capability: 'finance.payment.teleport' },
              ],
            }),
          ),
        ]);
        await server.request('PUT', `${base}/settings`, { model: { primary: { provider: 'ollama', model: 'l' }, fallback: null } });
        const found = await server.request('POST', `${base}/capabilities/discover`, { goal: GOAL });
        assert.equal(found.status, 200, found.bodyText);
        const d = found.json<Discovered>();
        assert.deepEqual(
          d.proposedByModel.map((p) => p.capability),
          ['finance.payment.verify', 'communication.email.send'],
        );
        assert.equal(d.needs[0]!.chosen?.capability, 'finance.payment.verify');
        assert.equal(d.needs[0]!.need.proposed?.capability, 'finance.payment.verify');
        assert.deepEqual(
          d.refused.map((r) => r.why).sort(),
          [
            'the goal says which rows this is for, and the model did not; XO will not do it for every row',
            'the model named a capability XO does not have',
          ].sort(),
        );
        // the model saw headers, roles, contracts and the operation's name: never a row's value, an address or a key
        const sent = JSON.stringify(script.callLog);
        assert.ok(sent.includes('Member ID') && sent.includes('Check payment'));
        for (const v of ['M-1001', 'Asha', 'asha@mail.example', '1275', 'ledgerly-key-123', String(port)])
          assert.ok(!sent.includes(v), `the model saw “${v}”`);

        // the design: the payment is read through Ledgerly; asked once, the answer is reused for the same question
        const made = await server.request('POST', `${base}/workflow-designs`, { goal: GOAL });
        assert.equal(made.status, 201, made.bodyText);
        const design = made.json<{
          designs: { trace: { evidence: string[]; capabilities?: { uses: { capability: string; means: { name: string } }[] } } }[];
        }>().designs[0]!;
        const verify = design.trace.capabilities?.uses.find((u) => u.capability === 'finance.payment.verify');
        assert.equal(verify?.means.name, 'Ledgerly', JSON.stringify(design.trace));
        assert.ok(design.trace.evidence.some((e) => /the workspace’s model read it/.test(e)));
        assert.ok(design.trace.evidence.some((e) => /did not keep/.test(e)));
        assert.ok(script.callLog.length <= 3, String(script.callLog.length));
      } finally {
        await server.stop();
      }
    });
  } finally {
    ledgerly.close();
  }
});
