/**
 * X9 — confirming answers a model drafted, on screen, against the REAL API: an installed XO's judgment is drafted on the
 * workspace's model (a fake one, in-process) and the run waits for a person. The reviewer reads each draft, changes one with a
 * reason, and confirms; the run finishes with the confirmed answers, and the run's decisions show what the model drafted and who
 * confirmed it.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ModelProvider, ProviderRequest, ProviderResponse } from '@xo/ai-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionProvider } from '../../src/ui/session';
import { PlanWorkflow } from '../../src/ui/PlanDesigns';
import { XoClient } from '../../src/platform/client';
import type { ConstructedWorkflowView } from '../../src/platform/wire-constructed';
import { claimsReviewPackage } from '../../../api/test/xo-fixtures';
import { startRealApi, type RealApi } from '../realApi';

class JudgingModel implements ModelProvider {
  readonly id = 'ollama' as const;
  describeCapabilities() {
    return {
      providerId: 'ollama',
      models: ['m'],
      supportsStreaming: false,
      supportsStructuredOutput: true,
      supportsVision: false,
      maxContextTokens: 100_000,
    };
  }
  async complete(request: ProviderRequest): Promise<ProviderResponse> {
    const all = JSON.stringify(request.messages);
    const judging = all.includes('professional expert package');
    const facts = /damage_description\\+":\\+"([^"\\]*)/.exec(all)?.[1] ?? '';
    const verdict = !judging ? undefined : facts.includes('55 knots') ? 'yes' : facts.includes('flooded') ? 'no' : 'unsure';
    const text = judging
      ? JSON.stringify({
          verdict,
          answer: verdict === 'yes' ? 'Storm damage is covered.' : verdict === 'no' ? 'Flood is excluded.' : 'Not enough to tell.',
          basis: verdict === 'yes' ? '[K-storm] wind over 48 knots' : verdict === 'no' ? '[K-flood]' : 'nothing settles it',
        })
      : '{}';
    return { text, usage: { inputTokens: 1, outputTokens: 1 }, modelUsed: 'm', finishReason: 'stop' } as ProviderResponse;
  }
}

const CLAIMS =
  'Claim Ref,Claimant,Email,Damage Description\n' +
  'C-1,Asha Rao,asha@mail.example,roof tiles blown off; wind 55 knots\n' +
  'C-2,Ben Ortiz,ben@mail.example,kitchen flooded by river\n' +
  'C-3,Chen Wei,chen@mail.example,fence leaning\n';

let api: RealApi;
let key: string;
let ws: string;
let workflow: ConstructedWorkflowView;
let runId: string;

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
  api = await startRealApi({ model: new JudgingModel() });
  key = await api.issue('owner');
  ws = (await call<{ workspaceId: string }>('POST', '/workspaces', {})).workspaceId;
  const base = `/workspaces/${ws}`;
  await call('POST', `${base}/sources?filename=claims.csv`, undefined, new TextEncoder().encode(CLAIMS));
  const pkg = await call<{ id: string }>('POST', `${base}/registry/packages`, undefined, await claimsReviewPackage({ confirmed: true }));
  await call('POST', `${base}/library/installs`, { packageId: pkg.id });
  const settings = await call<{ revision: number }>('GET', `${base}/settings`);
  await call('PUT', `${base}/settings`, {
    model: { primary: { provider: 'ollama', model: 'm' }, fallback: null },
    expectedRevision: settings.revision,
  });
  const d = (
    await call<{ designs: { designId: string; digest: string }[] }>('POST', `${base}/workflow-designs`, {
      goal: 'For each claim, judge whether the damage described is covered',
    })
  ).designs[0]!;
  const wfId = (
    await call<{ workflow: { workflowId: string } }>('POST', `${base}/workflow-designs/${d.designId}/approve`, {
      digest: d.digest,
      acknowledgeWarnings: true,
    })
  ).workflow.workflowId;
  runId = (await call<{ run: { runId: string; state: string } }>('POST', `${base}/constructed-workflows/${wfId}/runs`, {})).run.runId;
  const list = await new XoClient({ apiKey: key, baseUrl: api.base }).constructedWorkflows(ws);
  if (!list.ok) throw new Error(list.problem.message);
  workflow = list.value.find((w) => w.workflowId === wfId)!;
}, 60_000);
afterAll(async () => api.stop());

describe('X9: confirming drafted answers', () => {
  it('reads each draft, changes one with a reason, confirms; the run finishes and its decisions keep both', async () => {
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <PlanWorkflow workspaceId={ws} workflow={workflow} canManage openRunId={runId} decideOnly role="admin" />
      </SessionProvider>,
    );
    const panel = await screen.findByRole('region', { name: 'Confirm the drafted answers' }, { timeout: 10_000 });
    const rows = within(panel).getByRole('list', { name: 'Drafted answers' });
    expect(within(rows).getByLabelText(/Asha Rao: Yes$/)).toHaveTextContent(/Storm damage is covered\..*Rests on: \[K-storm\]/);
    expect(within(rows).getByLabelText(/Ben Ortiz: No$/)).toBeInTheDocument();
    const chen = within(rows).getByLabelText(/Chen Wei: Not sure$/);
    expect(within(panel).getByRole('status')).toHaveTextContent('3 answers; 1 still not sure, which stays unanswered.');

    await user.click(within(chen).getByRole('button', { name: 'Change this answer' }));
    const form = within(chen).getByRole('form', { name: /Change the answer for/ });
    await user.click(within(form).getByLabelText('No'));
    await user.type(within(form).getByLabelText(/Why/), 'a leaning fence is wear');
    await user.click(within(form).getByRole('button', { name: 'Keep this answer' }));
    const changed = await within(rows).findByLabelText(/Chen Wei: No$/, undefined, { timeout: 8000 });
    expect(changed).toHaveTextContent(/you changed it; the model said not sure.*Your reason: a leaning fence is wear/);
    expect(await within(panel).findByText('3 answers, 1 changed by you.', undefined, { timeout: 8000 })).toBeInTheDocument();

    // the change is saved and the run read again (what is confirmed) before confirming is offered
    const confirm = within(panel).getByRole('button', { name: 'Confirm these answers' });
    await waitFor(() => expect(confirm).not.toHaveAttribute('aria-busy'), { timeout: 8000 });
    await user.click(confirm);
    await screen.findByText('What the XOs decided, row by row', undefined, { timeout: 10_000 });
    expect(screen.queryByRole('region', { name: 'Confirm the drafted answers' })).toBeNull();
    await user.click(screen.getByText('What the XOs decided, row by row'));
    const decided = within(screen.getByRole('list', { name: 'Decisions on each row' })).getByLabelText(/Chen Wei/);
    expect(decided.textContent).toMatch(/the model drafted “unsure”/);
    expect(decided.textContent).toMatch(/confirmed by owner on .*changed the draft from “unsure” to “no”: a leaning fence is wear/);
  }, 60_000);

  it('a viewer sees the drafts and why they cannot confirm them', async () => {
    const base = `/workspaces/${ws}`;
    const second = (await call<{ run: { runId: string } }>('POST', `${base}/constructed-workflows/${workflow.workflowId}/runs`, {})).run
      .runId;
    render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <PlanWorkflow workspaceId={ws} workflow={workflow} canManage={false} openRunId={second} decideOnly role="viewer" />
      </SessionProvider>,
    );
    const panel = await screen.findByRole('region', { name: 'Confirm the drafted answers' }, { timeout: 10_000 });
    const confirm = within(panel).getByRole('button', { name: 'Confirm these answers' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    expect(panel.textContent).toMatch(/Viewer access does not include confirming answers/);
  }, 30_000);
});
