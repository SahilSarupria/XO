/**
 * P-3 — plans, quotas and metering. A tiny plan (configuration, not code) makes each limit reachable: a refusal at each metered
 * and gauged point, in plain words with the way to a larger plan; the run meter reconciles with the audit trail; a paid plan
 * changes only on the billing provider's signed event.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NonProductionAuditSink } from '@xo/audit';
import type { ModelProvider } from '@xo/ai-core';
import { TestServer, withTempDir } from './test-helpers.js';
import { fakeGmail, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { certificateWorkspace, PROCEDURE, type Preview } from './v1-fixtures.js';
import { FakeBilling } from '../src/plans/billing.js';
import { validatePlans } from '../src/plans/plans.js';

const TINY = {
  schema: 'xo.plans.v1',
  default: 'tiny',
  plans: {
    tiny: {
      name: 'Tiny',
      price: null,
      limits: { runsPerMonth: 2, modelCallsPerMonth: 1, storageBytes: 4000, connectedSources: 1, members: 2 },
    },
    team: {
      name: 'Team',
      price: { amount: 1900, currency: 'USD', per: 'month' },
      limits: { runsPerMonth: 100, modelCallsPerMonth: 100, storageBytes: 10_000_000, connectedSources: 10, members: 10 },
    },
  },
};

async function plansFile(dir: string, only?: 'runsPerMonth' | 'modelCallsPerMonth'): Promise<string> {
  await mkdir(dir, { recursive: true });
  const f = join(dir, 'plans.json');
  const config =
    only === undefined
      ? TINY
      : {
          ...TINY,
          plans: {
            ...TINY.plans,
            // only one limit is tight, so the rest of the fixture fits
            tiny: {
              ...TINY.plans.tiny,
              limits: {
                runsPerMonth: null,
                modelCallsPerMonth: null,
                storageBytes: null,
                connectedSources: null,
                members: null,
                [only]: TINY.plans.tiny.limits[only],
              },
            },
          },
        };
  await writeFile(f, JSON.stringify(config));
  return f;
}

type Refusal = { error: { code: string; message: string; context?: { limit: string; allowed: number; used: number; upgrade: string } } };
const refusal = (r: { status: number; bodyText: string; json<T>(): T }, limit: string) => {
  assert.equal(r.status, 402, r.bodyText);
  const e = r.json<Refusal>().error;
  assert.equal(e.code, 'XO_QUOTA_EXCEEDED');
  assert.match(e.message, /plan allows .* and .* are used\. An owner can move to a larger plan/);
  assert.equal(e.context?.limit, limit);
  assert.match(e.context?.upgrade ?? '', /^\/organizations\/org_[0-9a-f]+\/plan$/);
};

test('P-3: the run meter refuses the run past the plan, and its total equals the audited run requests', async () => {
  await withTempDir('xo-p3-runs-', async (dataDir) =>
    withTempDir('xo-p3-runs-files-', async (folderRoot) => {
      const gm = await fakeGmail(newMailbox());
      const f = await plansFile(dataDir + '-plans', 'runsPerMonth');
      const w = await certificateWorkspace(dataDir, folderRoot, gm.baseUrl, { env: { XO_PLANS_FILE: f } }).catch(async (e: unknown) => {
        await gm.close();
        throw e;
      });
      try {
        const items = { connectionId: w.connectionId, proposalId: w.pairing.proposalId };
        const run = async () => {
          const p = (await w.server.request('POST', `${w.base}/previews`, { items, certificateId: w.cert.certificateId })).json<Preview>();
          const a = (
            await w.server.request('POST', `${w.base}/previews/${p.previewId}/approve`, { root: p.root }, w.reviewer)
          ).json<Preview>();
          return w.server.request('POST', `${w.base}/runs`, {
            certificateId: w.cert.certificateId,
            batchApprovalId: a.approval!.approvalId,
          });
        };
        assert.equal((await run()).status, 201);
        assert.equal((await run()).status, 201);
        refusal(await run(), 'runsPerMonth');
        const orgId = (await w.server.request('GET', `/workspaces/${w.ws}`)).json<{ orgId: string }>().orgId;
        const usage = (await w.server.request('GET', `/organizations/${orgId}/usage`)).json<{
          meters: { limit: string; used: number; allowed: number }[];
        }>();
        const runs = usage.meters.find((m) => m.limit === 'runsPerMonth')!;
        assert.deepEqual([runs.used, runs.allowed], [2, 2]);
        // reconciles: one audited run request per counted run, and the refusal is on record (counts only)
        const events = w.audit.events();
        assert.equal(events.filter((e) => e.type === 'generated-workflow.run.requested').length, runs.used);
        const q = events.filter((e) => e.type === 'quota.exceeded');
        assert.equal(q.length, 1);
        assert.equal((q[0]!.metadata as { limit: string }).limit, 'runsPerMonth');
      } finally {
        await w.server.stop();
        await gm.close();
      }
    }),
  );
});

test('P-3: storage, connected sources and members refuse past the plan, at each way in', async () => {
  await withTempDir('xo-p3-gauges-', async (dir) => {
    const f = await plansFile(dir);
    const { mkdir } = await import('node:fs/promises');
    await mkdir(join(dir, 'files', 'a'), { recursive: true });
    await mkdir(join(dir, 'files', 'b'), { recursive: true });
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      env: { XO_PLANS_FILE: f, XO_SOURCE_FOLDER_ROOTS: join(dir, 'files') },
    });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Small' })).json<{ orgId: string }>().orgId;
      const ws = (await server.request('POST', '/workspaces', { orgId: org })).json<{ workspaceId: string }>().workspaceId;
      // storage: 4000 bytes in all
      assert.equal((await server.request('POST', `/workspaces/${ws}/sources?filename=a.md`, Buffer.from('# A\n\nsmall\n'))).status, 201);
      refusal(
        await server.request('POST', `/workspaces/${ws}/sources?filename=b.md`, Buffer.from(`# B\n\n${'x'.repeat(5000)}\n`)),
        'storageBytes',
      );
      // connected sources: one
      assert.equal(
        (await server.request('POST', `/workspaces/${ws}/source-connections`, { kind: 'local_folder', root: join(dir, 'files', 'a') }))
          .status,
        201,
      );
      refusal(
        await server.request('POST', `/workspaces/${ws}/source-connections`, { kind: 'local_folder', root: join(dir, 'files', 'b') }),
        'connectedSources',
      );
      // members: two (the owner and one more), whichever way they would join
      assert.equal((await server.request('POST', `/organizations/${org}/members`, { identityId: 'm-1', role: 'member' })).status, 201);
      refusal(await server.request('POST', `/organizations/${org}/members`, { identityId: 'm-2', role: 'member' }), 'members');
      refusal(await server.request('POST', `/workspaces/${ws}/members`, { identityId: 'm-3', role: 'viewer' }), 'members');
      const inv = (await server.request('POST', `/organizations/${org}/invites`, { role: 'member' })).json<{ code: string }>();
      const m4 = TestServer.authHeader((await server.issueAdditionalIdentity('m-4')).apiKey);
      refusal(await server.request('POST', '/invites/accept', { code: inv.code }, m4), 'members');
    } finally {
      await server.stop();
    }
  });
});

test('P-3: the model-call meter refuses the call past the plan; the refused call never reaches the model', async () => {
  await withTempDir('xo-p3-model-', async (dir) => {
    const f = await plansFile(dir, 'modelCallsPerMonth');
    let asked = 0;
    const provider = (): ModelProvider => ({
      id: 'ollama',
      describeCapabilities: () => ({
        providerId: 'ollama',
        models: ['m'],
        supportsStreaming: false,
        supportsStructuredOutput: true,
        supportsVision: false,
        maxContextTokens: 10_000,
      }),
      complete: async () => {
        asked++;
        return { text: '{"capabilityId":null}', usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
      },
    });
    const sink = new NonProductionAuditSink();
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      auditSink: sink,
      extraction: { pageTiers: [], ocr: { mode: 'off' } },
      chatProviderFactory: (id: string) => (id === 'ollama' ? provider() : undefined),
      env: { XO_PLANS_FILE: f },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      await server.request('PUT', `/workspaces/${ws}/settings`, {
        model: { primary: { provider: 'ollama', model: 'llama3' } },
        modelSteps: { mode: 'local' },
      });
      const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=p.md`, Buffer.from(PROCEDURE))).json<{
        sourceId: string;
      }>();
      const cid = (await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>()
        .compilationId;
      const compose = () =>
        server.request('POST', `/workspaces/${ws}/compilations/${cid}/generated-workflows`, {
          goal: { text: 'send the certificates', needs: ['mail out the certs'] },
        });
      const first = await compose();
      assert.equal(first.status, 200, first.bodyText);
      assert.equal(asked, 1);
      await compose();
      assert.equal(asked, 1, 'the second call was refused before the model');
      const orgId = (await server.request('GET', `/workspaces/${ws}`)).json<{ orgId: string }>().orgId;
      const usage = (await server.request('GET', `/organizations/${orgId}/usage`)).json<{
        meters: { limit: string; used: number; allowed: number }[];
      }>();
      const calls = usage.meters.find((m) => m.limit === 'modelCallsPerMonth')!;
      assert.deepEqual([calls.used, calls.allowed], [1, 1]);
      // the compose route's audit counts the model calls it made: they agree with the meter
      const made = sink
        .events()
        .filter((e) => e.type === 'model-step.completed')
        .reduce((n, e) => n + Number((e.metadata as { calls?: number }).calls ?? 0), 0);
      assert.equal(made, calls.used);
    } finally {
      await server.stop();
    }
  });
});

test("P-3: a paid plan changes only on the provider's signed event; without billing it cannot be chosen", async () => {
  await withTempDir('xo-p3-billing-', async (dir) => {
    const f = await plansFile(dir);
    const billing = new FakeBilling('s3cret');
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env: { XO_PLANS_FILE: f }, billing });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Grow' })).json<{ orgId: string }>().orgId;
      const plans = (await server.request('GET', '/plans')).json<{ default: string; plans: Record<string, unknown> }>();
      assert.deepEqual([plans.default, Object.keys(plans.plans)], ['tiny', ['tiny', 'team']]);
      const ask = await server.request('POST', `/organizations/${org}/plan`, { plan: 'team' });
      assert.equal(ask.status, 202, ask.bodyText);
      assert.match(ask.json<{ checkoutUrl: string }>().checkoutUrl, /^https:\/\/billing\.invalid\/checkout\//);
      const usage = async () => (await server.request('GET', `/organizations/${org}/usage`)).json<{ plan: string }>().plan;
      assert.equal(await usage(), 'tiny', 'asking changes nothing');
      const event = JSON.stringify({ orgId: org, planId: 'team', status: 'active', reference: 'r1' });
      const unsigned = await server.request('POST', '/billing/webhook', Buffer.from(event), {
        authorization: '',
        'x-fake-billing-signature': '0'.repeat(64),
      });
      assert.equal(unsigned.status, 401);
      const signed = await server.request('POST', '/billing/webhook', Buffer.from(event), {
        authorization: '',
        'x-fake-billing-signature': billing.sign(event),
      });
      assert.equal(signed.status, 200, signed.bodyText);
      assert.equal(await usage(), 'team');
      // back to the free plan, by the owner, at once
      assert.equal((await server.request('POST', `/organizations/${org}/plan`, { plan: 'tiny' })).status, 200);
      assert.equal(await usage(), 'tiny');
    } finally {
      await server.stop();
    }
    const plain = await TestServer.start({ workspaceDataDir: join(dir, 'd2'), env: { XO_PLANS_FILE: f } });
    try {
      const org = (await plain.request('POST', '/organizations', { name: 'X' })).json<{ orgId: string }>().orgId;
      const r = await plain.request('POST', `/organizations/${org}/plan`, { plan: 'team' });
      assert.equal(r.status, 412);
      assert.match(r.bodyText, /billing is not set up/);
    } finally {
      await plain.stop();
    }
  });
});

test('P-3: plans are configuration: a malformed file is refused, naming the problem; the default plan must be free', () => {
  assert.throws(() => validatePlans({ ...TINY, default: 'team' }), /default plan must be free/);
  assert.throws(
    () => validatePlans({ ...TINY, plans: { tiny: { ...TINY.plans.tiny, limits: { ...TINY.plans.tiny.limits, members: -1 } } } }),
    /limits\.members/,
  );
  assert.doesNotThrow(() => validatePlans(TINY));
});
