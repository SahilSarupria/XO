/**
 * X8 — correcting an XO's decisions on screen, and its next version proposed from them, against the REAL API: a reviewer reads what
 * the installed XO decided on each row, corrects two rows with the answer it should have given, sees the proposed version with the
 * change in words and the scores before and after, and opens it as a draft. Nothing installed changes.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionProvider } from '../../src/ui/session';
import { RunDecisions } from '../../src/ui/RunDecisions';
import { NextXoVersion } from '../../src/ui/NextXoVersion';
import { startRealApi, type RealApi } from '../realApi';

let api: RealApi;
let key: string;
let ws: string;
let workflowId: string;
let runId: string;

const POLICIES =
  'Policy No,Holder,Claims Last Year,Days To Renewal\n' +
  'P-1,Asha Rao,0,12\nP-2,Ben Ortiz,2,20\nP-3,Chen Wei,2,14\nP-4,Dina Shah,5,10\nP-5,Eli Park,1,90\n';

async function renewalCheck(): Promise<Uint8Array> {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'renewal_check', version: '1.2.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: 'renewals',
      description: 'Renewal check: what happens at renewal',
      scope: ['renewals'],
      limitations: ['a test'],
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({
        nodes: [
          { id: 'R1', label: 'Window', text: 'Renewed in the 30 days before they lapse.', source: 'rules' },
          { id: 'R2', label: 'Claims', text: 'More than two claims go to a person.', source: 'rules' },
        ],
      }),
      required: true,
    })
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: 'renewal',
            description: 'What happens to a policy coming up for renewal',
            inputs: [
              { name: 'days_to_renewal', type: 'number', description: 'days until it lapses' },
              { name: 'claims_last_year', type: 'number', description: 'claims last year' },
            ],
            start: 'window',
            nodes: {
              window: { type: 'branch', test: 'days_to_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1' },
              claims: { type: 'branch', test: 'claims_last_year <= 2', then: 'renew', else: 'refer', rule: 'R2' },
              renew: { type: 'leaf', output: { outcome: 'renew' } },
              refer: { type: 'leaf', output: { outcome: 'refer to a person' } },
              not_due: { type: 'leaf', output: { outcome: 'not due' } },
            },
          },
        ],
      }),
      required: true,
    })
    .addComponent({
      kind: 'safety_rules',
      path: 'safety/rules.json',
      data: enc({
        rules: [{ id: 'S1', applies_to: 'output', when: "outcome == 'renew' && days_to_renewal < 0", action: 'block', message: 'lapsed' }],
      }),
      required: true,
    })
    .addComponent({
      kind: 'benchmark_suite',
      path: 'evaluation/benchmark_suite.json',
      data: enc({
        items: [
          { id: 'T1', category: 'renew', input: { days_to_renewal: 10, claims_last_year: 0 }, expected: 'renew' },
          { id: 'T2', category: 'renew', input: { days_to_renewal: 25, claims_last_year: 1 }, expected: 'renew' },
          { id: 'T3', category: 'renew', input: { days_to_renewal: 28, claims_last_year: 0 }, expected: 'renew' },
          { id: 'T4', category: 'refer', input: { days_to_renewal: 10, claims_last_year: 3 }, expected: 'refer to a person' },
        ],
      }),
      required: true,
    })
    .build();
  if (!built.ok) throw built.error;
  return packBundle(built.value);
}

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
  api = await startRealApi();
  key = await api.issue('owner');
  ws = (await call<{ workspaceId: string }>('POST', '/workspaces', {})).workspaceId;
  const base = `/workspaces/${ws}`;
  await call('POST', `${base}/sources?filename=policies.csv`, undefined, new TextEncoder().encode(POLICIES));
  const pkg = await call<{ id: string }>('POST', `${base}/registry/packages`, undefined, await renewalCheck());
  await call('POST', `${base}/library/installs`, { packageId: pkg.id });
  const d = (
    await call<{ designs: { designId: string; digest: string }[] }>('POST', `${base}/workflow-designs`, {
      goal: 'Decide what happens to each policy coming up for renewal',
    })
  ).designs[0]!;
  workflowId = (
    await call<{ workflow: { workflowId: string } }>('POST', `${base}/workflow-designs/${d.designId}/approve`, {
      digest: d.digest,
      acknowledgeWarnings: true,
    })
  ).workflow.workflowId;
  runId = (await call<{ run: { runId: string } }>('POST', `${base}/constructed-workflows/${workflowId}/runs`, {})).run.runId;
}, 60_000);
afterAll(async () => api.stop());

describe('X8: corrections and the next version on screen', () => {
  it('a reviewer corrects two rows; the proposed version says the change in words and scores it; it opens as a draft', async () => {
    const user = userEvent.setup();
    const view = render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <RunDecisions workspaceId={ws} workflowId={workflowId} runId={runId} role="admin" />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('What the XOs decided, row by row', undefined, { timeout: 8000 }));
    const rows = screen.getByRole('list', { name: 'Decisions on each row' });
    const ben = within(rows).getByLabelText(/Ben Ortiz/);
    expect(ben.textContent).toMatch(/renew/);
    expect(ben.textContent).toMatch(/by renewal check 1\.2\.0/);

    for (const holder of [/Ben Ortiz/, /Chen Wei/]) {
      const row = within(rows).getByLabelText(holder);
      await user.click(within(row).getByRole('button', { name: 'Correct this decision' }));
      const form = within(row).getByRole('form', { name: /Correct the decision/ });
      const choice = within(form).getByLabelText('It should have been') as HTMLSelectElement;
      // only the decision's other answers are offered
      expect([...choice.options].map((o) => o.value)).toEqual(['refer to a person', 'not due']);
      await user.selectOptions(choice, 'refer to a person');
      await user.type(within(form).getByLabelText(/Why/), 'two claims go to an underwriter');
      await user.click(within(form).getByRole('button', { name: 'Save the correction' }));
      expect(await within(row).findByRole('status', undefined, { timeout: 8000 })).toHaveTextContent(/Kept as a correction/);
      expect(row.textContent).toMatch(/refer to a person.*the XO said “renew”/);
    }
    view.unmount();

    render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <NextXoVersion workspaceId={ws} name="renewal_check" role="admin" />
      </SessionProvider>,
    );
    const card = await screen.findByRole('region', { name: 'Proposed renewal_check 1.3.0' }, { timeout: 8000 });
    expect(card.textContent).toMatch(/from 2 corrections in the last 30 days/);
    expect(card.textContent).toMatch(/it answers “renew”; 2 corrections said “refer to a person”/);
    expect(within(card).getByLabelText('Proposed instead').textContent).toMatch(/claims/i);
    expect(card.textContent).toMatch(/Its own tests4 of 4 pass now; 4 of 4 with the change/);
    expect(card.textContent).toMatch(/The corrections0 of 2 right now; 2 of 2 with the change/);
    await user.click(within(card).getByRole('button', { name: 'Open 1.3.0 as a draft' }));
    expect(await within(card).findByRole('status', undefined, { timeout: 8000 })).toHaveTextContent(
      /renewal check 1\.3\.0 is a draft in the Library.*Nothing changes until/,
    );
    const drafts = await call<{ drafts: { name: string; version: string }[] }>('GET', `/workspaces/${ws}/xo-drafts`);
    expect(drafts.drafts.map((d) => `${d.name}@${d.version}`)).toContain('renewal_check@1.3.0');
  }, 60_000);

  it('a viewer reads the decisions and is told why they cannot correct one', async () => {
    render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <RunDecisions workspaceId={ws} workflowId={workflowId} runId={runId} role="viewer" />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    await user.click(await screen.findByText('What the XOs decided, row by row', undefined, { timeout: 8000 }));
    const asha = within(screen.getByRole('list', { name: 'Decisions on each row' })).getByLabelText(/Asha Rao/);
    const b = within(asha).getByRole('button', { name: /Correct this decision/ });
    expect(b).toHaveAttribute('aria-disabled', 'true');
    expect(asha.textContent).toMatch(/Viewer access does not include correcting decisions/);
  }, 30_000);
});
