/**
 * ADR 0048, 0058, 0044 in Studio: a run explains itself, says what it was bound to and whether its record still adds up, and gives an
 * auditor its signed bundle; a workflow's Learning tab says how often it needs a person and what people keep correcting, and an
 * author proposes a correction seen often enough. What a role may not do is not offered.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RunEvidence } from '../../src/ui/RunEvidence';
import { WorkflowLearning } from '../../src/ui/WorkflowLearning';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const R = '/workspaces/ws_1/generated-workflows/def_1/runs/run_1';
const D = '/workspaces/ws_1/generated-workflows/def_1';

function fake(calls: { method: string; path: string }[], opts: { noManifest?: boolean } = {}) {
  return async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path });
    if (path === `${R}/explain`) return reply(200, { text: 'Step "read": read 3 rows.\nStep "send": sent 3 emails, each approved.' });
    if (path === `${R}/manifest`)
      return opts.noManifest
        ? reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no manifest' } })
        : reply(200, {
            digest: 'd',
            digestOk: false,
            manifest: {
              v: 1,
              runId: 'run_1',
              workflowName: 'Renewal reminders',
              admittedAt: '2026-12-10T09:00:00.000Z',
              certificate: { certificateId: 'rc_1', digest: 'x' },
              componentSha256: 'a'.repeat(64),
              inputDigest: 'b'.repeat(64),
              knowledge: { stateId: 'ks_7', digest: 'k' },
              packs: [{ packId: 'p', namespace: 'xo.insurance', version: '1.2.0', digest: 'z' }],
              initiator: { kind: 'user', id: 'asha' },
            },
          });
    if (path === `${R}/replay`)
      return reply(200, {
        runId: 'run_1',
        reproducible: false,
        reasons: ['the stored definition is not the one the run was admitted with'],
        journalEntries: 42,
        replayed: { state: 'completed', steps: [{ step: 'read', state: 'succeeded', attempts: 1 }] },
      });
    if (path === `${R}/audit-bundle`) return new Response('{"v":1,"signature":"s"}', { status: 200 });
    if (path === `${D}/exceptions`)
      return reply(200, {
        stats: { windowDays: 30, runs: 10, runsNeedingPerson: 3, runRate: 0.3, items: 40, itemsNeedingPerson: 5, itemRate: 0.125 },
        queue: [{ runId: 'run_9', kind: 'approval', step: 'approve', at: '2026-12-12T09:00:00.000Z' }],
      });
    if (path === `${D}/insights`)
      return reply(200, {
        definitionId: 'def_1',
        minimum: { runs: 2, records: 2 },
        insights: [
          {
            insightId: 'ins_1',
            field: 'Policy type',
            from: 'Motr',
            to: 'Motor',
            evidence: { corrections: 6, runs: 4, records: 6, people: 2, observationIds: [], runIds: [] },
            conflicting: 0,
            contradicted: 0,
            independent: true,
            reasons: [],
          },
          {
            insightId: 'ins_2',
            field: 'Insurer',
            from: 'ICICI',
            to: 'ICICI Lombard',
            evidence: { corrections: 1, runs: 1, records: 1, people: 1, observationIds: [], runIds: [] },
            conflicting: 1,
            contradicted: 1,
            independent: false,
            reasons: ['seen in 1 run of the 2 needed'],
          },
        ],
      });
    if (path === `${D}/insights/ins_1/propose`) return reply(201, { changeSet: { changeSetId: 'cs_42' }, insight: {} });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${path}` } });
  };
}

describe('what a run proves', () => {
  let saved: string[] = [];
  beforeEach(() => {
    saved = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('explains, shows the binding (and when it was changed), replays, and gives an auditor the signed bundle', async () => {
    const calls: { method: string; path: string }[] = [];
    render(
      <SessionProvider apiKey="k" fetchImpl={fake(calls)} onSignOut={() => undefined}>
        <RunEvidence workspaceId="ws_1" definitionId="def_1" runId="run_1" role="reviewer" />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    // nothing is fetched before a part is opened
    expect(calls).toEqual([]);
    await user.click(screen.getByText('Why each step did what it did', { selector: 'summary' }));
    expect(await screen.findByText(/sent 3 emails, each approved/)).toBeInTheDocument();
    await user.click(screen.getByText('What it was bound to', { selector: 'summary' }));
    expect(await screen.findByText('This record was changed after the run started.')).toBeInTheDocument();
    expect(screen.getByText('xo.insurance 1.2.0')).toBeInTheDocument();
    expect(screen.getByText('ks_7')).toBeInTheDocument();
    await user.click(screen.getByText('Check that it still adds up', { selector: 'summary' }));
    expect(await screen.findByText('It cannot be fully checked')).toBeInTheDocument();
    expect(screen.getByText('the stored definition is not the one the run was admitted with')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Download the audit bundle' }));
    expect(await screen.findByText('Downloaded.')).toBeInTheDocument();
    expect(saved).toEqual(['run_1-audit-bundle.json']);
  });

  it('says plainly when a run predates manifests, and offers the bundle only to the audit role', async () => {
    render(
      <SessionProvider apiKey="k" fetchImpl={fake([], { noManifest: true })} onSignOut={() => undefined}>
        <RunEvidence workspaceId="ws_1" definitionId="def_1" runId="run_1" role="publisher" />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    expect(screen.queryByRole('button', { name: 'Download the audit bundle' })).not.toBeInTheDocument();
    await user.click(screen.getByText('What it was bound to', { selector: 'summary' }));
    expect(await screen.findByText('This run was started before XO recorded what each run is bound to.')).toBeInTheDocument();
  });
});

describe("a workflow's learning", () => {
  it('says how often it needs a person, lists corrections with their evidence, and an author proposes one seen often enough', async () => {
    const calls: { method: string; path: string }[] = [];
    render(
      <SessionProvider apiKey="k" fetchImpl={fake(calls)} onSignOut={() => undefined}>
        <WorkflowLearning workspaceId="ws_1" definitionId="def_1" role="publisher" />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    expect(await screen.findByText(/3 of 10 runs \(30%\) needed a person, and 5 of 40 items \(13%\)/)).toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Still waiting' })).getByText('An approval')).toBeInTheDocument();
    const corrections = within(screen.getByRole('region', { name: 'What people keep correcting' }));
    expect(corrections.getByText(/people change “Motr” to “Motor”/)).toBeInTheDocument();
    expect(corrections.getByText('Corrected back at least once.')).toBeInTheDocument();
    expect(corrections.getByText('Not yet: seen in 1 run of the 2 needed.')).toBeInTheDocument();
    await user.click(corrections.getByRole('button', { name: 'Propose this change' }));
    expect(await corrections.findByText(/Proposed for review as change set/)).toBeInTheDocument();
    expect(calls).toContainEqual({ method: 'POST', path: `${D}/insights/ins_1/propose` });
  });

  it('a viewer sees the learning but cannot propose', async () => {
    render(
      <SessionProvider apiKey="k" fetchImpl={fake([])} onSignOut={() => undefined}>
        <WorkflowLearning workspaceId="ws_1" definitionId="def_1" role="viewer" />
      </SessionProvider>,
    );
    expect(await screen.findByText(/people change “Motr” to “Motor”/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Propose this change' })).not.toBeInTheDocument();
  });
});
