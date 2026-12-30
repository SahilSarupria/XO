/**
 * L7 — an XO on each of the workspace's models, on screen, against the REAL API: two models of two families (scripted, in-process)
 * are the workspace's main and fallback models. The page says what the XO gives each, runs its tests on each from a button, and
 * then says whether they agree within the 3-point limit. An XO written for Claude only is shown as unusable with the local model,
 * with no button to test it there.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionProvider } from '../../src/ui/session';
import { ModelPortability } from '../../src/ui/ModelPortability';
import { startRealApi, type RealApi } from '../realApi';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

class DeskModel implements ModelProvider {
  constructor(readonly id: 'anthropic' | 'ollama') {}
  describeCapabilities() {
    return {
      providerId: this.id,
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const user = String(request.messages.find((m) => m.role === 'user')?.content ?? '');
    const task = /Record "task":\n(\{.*\})/.exec(user)?.[1] ?? '{}';
    const withXo = user.includes('Record "expertise"');
    const days = Number(/(\d+) days after delivery/.exec(task)?.[1] ?? 0);
    const decision = !withXo ? 'refund' : days > 30 ? 'refuse' : 'refund';
    return {
      text: JSON.stringify({ answer: { decision } }),
      usage: { inputTokens: 1, outputTokens: 1 },
      modelUsed: 'm',
      finishReason: 'stop',
    } as ProviderResponse;
  }
}

async function desk(
  name: string,
  families: readonly ('claude' | 'generic')[],
  rule = 'A return more than 30 days after delivery is refused.',
): Promise<Uint8Array> {
  const items = [
    ['R1', 'Order 1: returned 5 days after delivery.', 'refund'],
    ['R2', 'Order 2: returned 12 days after delivery.', 'refund'],
    ['L1', 'Order 3: returned 45 days after delivery.', 'refuse'],
    ['L2', 'Order 4: returned 50 days after delivery.', 'refuse'],
  ].map(([id, input, decision]) => ({ id, category: 'returns', input, expected: { decision } }));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: families.map((family) => ({
        family: family as 'generic',
        minCapability: ['chat' as const],
        consumes: ['knowledge_graph' as const, 'safety_rules' as const],
      })),
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'returns', description: 'Returns desk', scope: ['returns'], limitations: ['a test'] })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({ nodes: [{ id: 'K-late', label: 'Late', text: rule }], edges: [] }),
      required: true,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ suite: 'l7', items }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return packBundle(built.value);
}

let api: RealApi;
let key: string;
let ws: string;

async function call<T>(method: string, path: string, body?: unknown, raw?: Uint8Array): Promise<T> {
  const r = await fetch(`${api.base}${path}`, {
    method,
    headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(raw !== undefined ? { body: raw as BodyInit } : body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${text}`);
  return JSON.parse(text) as T;
}

beforeAll(async () => {
  api = await startRealApi({ models: [new DeskModel('anthropic'), new DeskModel('ollama')] });
  key = await api.issue('owner');
  ws = (await call<{ workspaceId: string }>('POST', '/workspaces', {})).workspaceId;
  const settings = await call<{ revision: number }>('GET', `/workspaces/${ws}/settings`);
  await call('PUT', `/workspaces/${ws}/settings`, {
    model: { primary: { provider: 'anthropic', model: 'm' }, fallback: { provider: 'ollama', model: 'm' } },
    expectedRevision: settings.revision,
  });
}, 60_000);
afterAll(async () => api.stop());

const view = (packageId: string, name: string) =>
  render(
    <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
      <ModelPortability
        workspaceId={ws}
        packageId={packageId}
        packageName={name}
        canRun
        cannotRunWhy={undefined}
        onTested={() => undefined}
      />
    </SessionProvider>,
  );

describe('L7: an XO on each of the workspace’s models', () => {
  it('says what each model is given, runs its tests on each, and says they agree within 3 points', async () => {
    const { id } = await call<{ id: string }>(
      'POST',
      `/workspaces/${ws}/registry/packages`,
      undefined,
      await desk('returns_desk', ['claude', 'generic']),
    );
    const user = userEvent.setup();
    view(id, 'returns_desk');
    const models = await screen.findByRole('list', { name: 'Models' }, { timeout: 8000 });
    const claude = within(models).getByLabelText('anthropic/m');
    const local = within(models).getByLabelText('ollama/m');
    expect(claude).toHaveTextContent(/your main model; a Claude model.*Given its knowledge\./);
    expect(local).toHaveTextContent(/your fallback model; another model \(a local or open model\).*Given its knowledge\./);
    expect(screen.getByText(/To compare models, run its tests on two of the workspace’s models/)).toBeInTheDocument();

    await user.click(within(claude).getByRole('button', { name: 'Run its tests on anthropic/m' }));
    expect(await within(claude).findByText(/Its tests with the XO:/, undefined, { timeout: 10_000 })).toHaveTextContent('100% of 4');
    await user.click(within(screen.getByRole('list', { name: 'Models' })).getByRole('button', { name: 'Run its tests on ollama/m' }));
    const status = await screen.findByRole('status', undefined, { timeout: 10_000 });
    expect(status).toHaveTextContent('Its answers are within 3 points on every pair of models (the largest gap is 0 points).');
  }, 60_000);

  it('an XO written for Claude only cannot be used with the local model, and offers no test there', async () => {
    const { id } = await call<{ id: string }>(
      'POST',
      `/workspaces/${ws}/registry/packages`,
      undefined,
      await desk('claude_desk', ['claude'], 'Late returns, past 30 days, are refused.'),
    );
    view(id, 'claude_desk');
    const models = await screen.findByRole('list', { name: 'Models' }, { timeout: 8000 });
    const local = within(models).getByLabelText('ollama/m');
    expect(within(local).getByRole('note')).toHaveTextContent(
      /It cannot be used with this model: it requires its knowledge, which it does not give generic models.*XO never asks this model for its answers\./,
    );
    expect(within(local).queryByRole('button')).toBeNull();
    expect(
      within(within(models).getByLabelText('anthropic/m')).getByRole('button', { name: 'Run its tests on anthropic/m' }),
    ).toBeInTheDocument();
  }, 30_000);
});
