/**
 * ADR 0055 — governed model steps through the product: the workspace setting decides whether and where a step may use a model,
 * the residency guard and the typed egress boundary decide what leaves, the run's token vault decides what comes back, a daily
 * budget caps the calls, and the audit trail records ids and counts only. Every provider here is scripted; nothing reaches a
 * network or a real model, so nothing here says how well a live model classifies or drafts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NonProductionAuditSink, type AuditEventDraft } from '@xo/audit';
import { resolveResidency, type ModelProvider, type ProviderRequest, type ResidencyPolicy } from '@xo/ai-core';
import { PackageTrustPolicy } from '@xo/package-sdk';
import { LocalFsBlobStore } from '@xo/storage';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { AuditService } from '../src/audit/audit-service.js';
import { guardedFactory } from '../src/chat/model-provider.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';
import { fallbackWorkspaceManager } from '../src/workspace/authorizer.js';
import { RunStore } from '@xo/workflow-runtime';
import { runnerFor, type RunnerDeps } from '../src/routes/generated-run-routes.js';
import { workspaceDefinitionsStore, type WorkflowDefinitionRecord } from '../src/routes/pre-execution-routes.js';
import { TestServer, withTempDir } from './test-helpers.js';

const NO_OCR = { extraction: { pageTiers: [], ocr: { mode: 'off' as const } } };
const PROCEDURE =
  '# Release procedure\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Run the full test suite. | All tests pass. | Release engineer |\n';
const NOTE = 'Hello, this is ravi.kumar@acme.in, PAN ABCPK1234F. My parcel arrived broken; please call me back.';

/** A drafting workflow: classify the note, then draft a reply whose body may carry the sender back. */
const COMPONENT = {
  formatVersion: '1.0',
  semanticsVersion: '1.0',
  connectors: [],
  workflows: [
    {
      id: 'wf',
      version: '1.0.0',
      triggers: [{ id: 't', kind: 'api' }],
      inputs: { note: { type: 'string', required: true, maxBytes: 4000 } },
      steps: [
        {
          id: 'draft',
          type: 'model',
          determinism: 'model_assisted',
          task: 'draft',
          instruction: 'Say whether the note is a complaint, and draft a short acknowledgement addressed to its sender.',
          inputs: { note: { from: 'input.note' } },
          outputs: {
            kind: { type: 'enum', enum: ['complaint', 'other'] },
            body: { type: 'string', maxBytes: 2000 },
            reason: { type: 'string', maxBytes: 200 },
          },
          restore: ['body'],
          timeoutMs: 5000,
        },
      ],
      result: { kind: { from: 'steps.draft.kind' }, body: { from: 'steps.draft.body' } },
      maxConcurrency: 1,
      runTimeoutMs: 60_000,
      cancellation: { onCancel: 'abandon' },
      requiresFeatures: ['model_step'],
    },
  ],
} as unknown as WorkflowComponent;

/** A provider that answers through `answer`, recording what it was sent. */
function scripted(id: string, answer: (r: ProviderRequest) => unknown): ModelProvider & { seen: ProviderRequest[] } {
  const seen: ProviderRequest[] = [];
  return {
    id,
    seen,
    describeCapabilities: () => ({
      providerId: id,
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 10_000,
    }),
    complete: async (r) => {
      seen.push(r);
      return { text: JSON.stringify(answer(r)), usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' };
    },
  };
}

/** The placeholder standing for the sender's email address (the hosted model only ever sees these). */
const placeholderIn = (r: ProviderRequest): string => /\bEMAIL_\d{4,6}\b/.exec(JSON.stringify(r.messages))?.[0] ?? 'NONE';

class RecordingSink extends NonProductionAuditSink {
  readonly drafts: AuditEventDraft[] = [];
  override async append(d: AuditEventDraft) {
    this.drafts.push(d);
    return super.append(d);
  }
}

async function setup(
  dir: string,
  opts: { residency: ResidencyPolicy; providers: Record<string, ModelProvider>; credentials?: boolean },
): Promise<{
  server: TestServer;
  ws: string;
  run: (note?: string) => Promise<{ state: string; outputs?: Record<string, unknown>; escalation?: { code: string } }>;
  sink: RecordingSink;
  settings: (body: object) => Promise<number>;
}> {
  const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w'), ...NO_OCR });
  const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
  const src = (await server.request('POST', `/workspaces/${ws}/sources?filename=release.md`, Buffer.from(PROCEDURE))).json<{
    sourceId: string;
  }>();
  const cid = (await server.request('POST', `/workspaces/${ws}/sources/${src.sourceId}/compile`)).json<{ compilationId: string }>()
    .compilationId;
  const inv = (await server.request('GET', `/workspaces/${ws}/compilations/${cid}/capability-inventory`)).json<{
    inventory: { capabilities: { capabilityId: string }[] };
  }>().inventory;
  for (const c of inv.capabilities)
    await server.request('POST', `/workspaces/${ws}/compilations/${cid}/capabilities/${encodeURIComponent(c.capabilityId)}/approve`);
  const generated = (
    await server.request('POST', `/workspaces/${ws}/compilations/${cid}/generated-workflows`, {
      goal: { text: 'Ship a release', needs: ['Run the full test suite'] },
    })
  ).json<{ definition: { definitionId: string } }>().definition;

  const sink = new RecordingSink();
  const masterKey = randomBytes(32);
  const deps: RunnerDeps = {
    workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(join(dir, 'w'))),
    dataConfig: {
      dataRootDir: join(dir, 'd'),
      packageTrustPolicy: PackageTrustPolicy.development(),
      preExecution: { connectorAdapters: new Map(), certificatePolicy: 'workspace' },
      credentials: async () =>
        opts.credentials === false
          ? undefined
          : { masterKey, clients: { google: undefined, microsoft: undefined }, redirectUri: 'http://localhost/cb' },
      models: { providerFor: guardedFactory((id) => opts.providers[id], opts.residency) },
    },
    permissionManager: fallbackWorkspaceManager(),
    env: {},
    audit: new AuditService(sink),
  };
  const workspace = (await deps.workspaceStore.get(ws)) as { ok: true; value: Parameters<typeof runnerFor>[1] };
  const stored = await workspaceDefinitionsStore(workspace.value, deps.dataConfig).get(generated.definitionId);
  const definition: WorkflowDefinitionRecord = { ...stored, lowered: { ...stored.lowered, component: COMPONENT as never } };
  let n = 0;
  const run = async (note = NOTE) => {
    const runId = `run_ms${++n}`;
    const meta = {
      initiator: { kind: 'human' as const, id: server.identityId },
      certificateId: 'test',
      startedAt: new Date().toISOString(),
    };
    const runs = join(deps.dataConfig.dataRootDir, ws, 'generated-runs', definition.definitionId);
    await mkdir(join(runs, 'meta'), { recursive: true });
    await writeFile(join(runs, 'meta', `${runId}.json`), JSON.stringify(meta));
    const r = await (await runnerFor(deps, workspace.value, definition, { starting: { runId, meta } })).start({ inputs: { note }, runId });
    return r as never;
  };
  const settings = async (body: object) => (await server.request('PUT', `/workspaces/${ws}/settings`, body)).status;
  const journal = (runId: string) =>
    new RunStore(join(deps.dataConfig.dataRootDir, ws, 'generated-runs', definition.definitionId)).read(runId);
  return { server, ws, run, sink, settings, journal };
}

const modelEvents = (sink: RecordingSink) => sink.drafts.filter((d) => d.type.startsWith('model-step.'));

test('ADR 0055: model steps are off by default, and the step escalates without any model call', async () => {
  await withTempDir('xo-ms-off-', async (dir) => {
    const ollama = scripted('ollama', () => ({ values: { kind: 'other', body: 'x', reason: 'x' } }));
    const e = await setup(dir, { residency: resolveResidency({}), providers: { ollama } });
    try {
      assert.equal(await e.settings({ model: { primary: { provider: 'ollama', model: 'llama3' } } }), 200);
      const r = await e.run();
      assert.equal(r.state, 'escalated');
      assert.equal(r.escalation?.code, 'MODEL_STEPS_OFF');
      assert.equal(ollama.seen.length, 0);
      assert.equal(modelEvents(e.sink)[0]?.type, 'model-step.refused');
    } finally {
      await e.server.stop();
    }
  });
});

test('ADR 0055: local mode sends the real inputs to a model on this network only, and returns checked values', async () => {
  await withTempDir('xo-ms-local-', async (dir) => {
    const ollama = scripted('ollama', () => ({
      values: { kind: 'complaint', body: 'Dear sender, we are sorry your parcel arrived broken.', reason: 'it reports damage' },
    }));
    const anthropic = scripted('anthropic', () => ({ values: {} }));
    const e = await setup(dir, { residency: resolveResidency({}), providers: { ollama, anthropic } });
    try {
      // A hosted model is never used in local mode, even when it is the primary choice.
      assert.equal(
        await e.settings({
          model: { primary: { provider: 'anthropic', model: 'claude' }, fallback: { provider: 'ollama', model: 'llama3' } },
          modelSteps: { mode: 'local' },
        }),
        200,
      );
      const r = await e.run();
      assert.equal(r.state, 'completed', JSON.stringify(r));
      assert.equal(r.outputs?.['kind'], 'complaint');
      assert.equal(anthropic.seen.length, 0);
      assert.equal(ollama.seen.length, 1);
      assert.equal(ollama.seen[0]!.temperature, 0);
      assert.ok(JSON.stringify(ollama.seen[0]!.messages).includes('ravi.kumar@acme.in'), 'a local model sees the real record');
      // RT17 (R1): the step's journal entry names the model that answered (the id the provider reported)
      const done = (await e.journal((r as { runId: string }).runId)).find((x) => x.type === 'step_succeeded');
      assert.deepEqual((done?.data as { model?: unknown } | undefined)?.model, { provider: 'ollama', model: 'm' });
      // An answer outside the declared enum escalates, whatever the model said.
      const bad = scripted('ollama', () => ({ values: { kind: 'furious', body: 'x', reason: 'x' } }));
      ollama.complete = bad.complete;
      assert.equal((await e.run()).escalation?.code, 'MODEL_OUTPUT_INVALID');
    } finally {
      await e.server.stop();
    }
  });
});

test('ADR 0055: hosted_tokenised sends placeholders only, restores them only where declared, and refuses them anywhere else', async () => {
  await withTempDir('xo-ms-hosted-', async (dir) => {
    let leakIntoReason = false;
    const anthropic = scripted('anthropic', (r) => {
      const ph = placeholderIn(r);
      return { values: { kind: 'complaint', body: `Dear ${ph}, we are sorry.`, reason: leakIntoReason ? `sender ${ph}` : 'damage' } };
    });
    const residency = resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' });
    const e = await setup(dir, { residency, providers: { anthropic } });
    try {
      assert.equal(
        await e.settings({ model: { primary: { provider: 'anthropic', model: 'claude' } }, modelSteps: { mode: 'hosted_tokenised' } }),
        200,
      );
      const r = await e.run();
      assert.equal(r.state, 'completed', JSON.stringify(r));
      const sent = JSON.stringify(anthropic.seen[0]!.messages);
      assert.equal(sent.includes('ravi.kumar@acme.in'), false, 'a protected value reached the hosted model');
      assert.equal(sent.includes('ABCPK1234F'), false, 'a protected value reached the hosted model');
      assert.match(sent, /parcel arrived broken/, 'the rest of the record is sent');
      assert.equal(r.outputs?.['body'], 'Dear ravi.kumar@acme.in, we are sorry.', 'restored in the declared output');

      leakIntoReason = true;
      assert.equal((await e.run()).escalation?.code, 'MODEL_OUTPUT_PLACEHOLDER', 'a placeholder outside restore is refused');

      const events = modelEvents(e.sink);
      assert.deepEqual(
        events.map((d) => d.type),
        ['model-step.completed', 'model-step.refused'],
      );
      const audit = JSON.stringify(events);
      for (const secret of ['ravi', 'ABCPK1234F', 'parcel', 'Dear', 'acknowledgement'])
        assert.equal(audit.includes(secret), false, `the audit trail carries "${secret}"`);
      assert.ok((events[0]!.metadata as Record<string, number>)['placeholders']! >= 2);
    } finally {
      await e.server.stop();
    }
  });
});

test('ADR 0055: residency, vaults, budgets and air-gapped mode each refuse before a model is called', async () => {
  await withTempDir('xo-ms-refuse-', async (dir) => {
    const anthropic = scripted('anthropic', () => ({ values: { kind: 'other', body: 'b', reason: 'r' } }));
    // strict_local: no hosted model may receive anything, so hosted mode finds no model.
    const strict = await setup(join(dir, 'a'), { residency: resolveResidency({}), providers: { anthropic } });
    try {
      assert.equal(
        await strict.settings({ model: { primary: { provider: 'anthropic', model: 'c' } }, modelSteps: { mode: 'hosted_tokenised' } }),
        200,
      );
      assert.equal((await strict.run()).escalation?.code, 'MODEL_STEP_NO_MODEL');
      // Air-gapped mode forbids hosted model steps outright.
      assert.equal(await strict.settings({ model: { primary: null }, airGapped: true }), 412);
    } finally {
      await strict.server.stop();
    }
    const masked = resolveResidency({ XO_RESIDENCY: 'masked_hosted', XO_HOSTED_MODEL_PROVIDERS: 'anthropic' });
    const noKey = await setup(join(dir, 'b'), { residency: masked, providers: { anthropic }, credentials: false });
    try {
      await noKey.settings({ model: { primary: { provider: 'anthropic', model: 'c' } }, modelSteps: { mode: 'hosted_tokenised' } });
      assert.equal((await noKey.run()).escalation?.code, 'MODEL_STEP_NO_VAULT');
    } finally {
      await noKey.server.stop();
    }
    const budget = await setup(join(dir, 'c'), { residency: masked, providers: { anthropic } });
    try {
      await budget.settings({
        model: { primary: { provider: 'anthropic', model: 'c' } },
        modelSteps: { mode: 'hosted_tokenised', dailyCalls: 1 },
      });
      assert.equal((await budget.run()).state, 'completed');
      assert.equal((await budget.run()).escalation?.code, 'MODEL_STEP_BUDGET');
      assert.equal(anthropic.seen.length, 1, 'the call over budget was never made');
      assert.equal(await budget.settings({ modelSteps: { mode: 'sometimes' } }), 400);
      assert.equal(await budget.settings({ modelSteps: { dailyCalls: 0 } }), 400);
    } finally {
      await budget.server.stop();
    }
  });
});
