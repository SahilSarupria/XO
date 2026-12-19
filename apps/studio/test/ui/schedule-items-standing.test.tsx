/**
 * G12 — the schedule editor of a workflow that works through a list: it says which confirmed list each slot takes its items from, and
 * offers the standing approval that fits (active, allowing schedules, for this version and that list) instead of asking each time.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { SchedulePicker } from '../../src/ui/SchedulePicker';
import { SessionProvider } from '../../src/ui/session';
import type { WorkflowDetailView } from '../../src/platform/wire-workflows';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const standing = (id: string, over: Record<string, unknown> = {}) => ({
  standingApprovalId: id,
  status: 'active',
  definitionId: 'gwf_1',
  certificateId: 'wrc_standing',
  policyDigest: 'sha256:x',
  items: { kind: 'source', connectionId: 'con_1', proposalId: 'prop_1' },
  effects: [],
  pinned: [],
  mayVary: [],
  presignSteps: [],
  limits: { maxItemsPerRun: 50, maxItemsPerPeriod: 200, maxRunsPerPeriod: 5, maxExcludedRows: 0, period: 'week' },
  triggers: ['schedule'],
  startsAs: { id: 'owner' },
  notBefore: '2026-12-01T00:00:00Z',
  expiresAt: '2027-03-01T00:00:00Z',
  sample: { previewId: 'pv_1', root: 'r', items: 3 },
  proposedBy: 'owner',
  proposedAt: '2026-12-01T00:00:00Z',
  approvedBy: 'reviewer',
  approvedAt: '2026-12-02T00:00:00Z',
  uses: [],
  fallbacks: [],
  ...over,
});

function setup() {
  const puts: unknown[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    if (path === '/workspaces/w1/workflow-controls')
      return reply(200, {
        paused: false,
        deployments: [
          {
            workflowId: 'cand_1',
            compilationId: 'cmp_1',
            mode: 'live',
            triggers: { webhook: false },
            limits: { runsToday: 0 },
            readiness: [],
            canGoLive: true,
            revision: 1,
          },
        ],
      });
    if (path === '/workspaces/w1/generated-workflows/gwf_1/item-sources')
      return reply(200, {
        forEach: true,
        fieldsUsed: ['Email'],
        sources: [
          {
            connectionId: 'con_1',
            proposalId: 'prop_1',
            role: 'list',
            label: 'Members',
            connectionName: 'Drive',
            items: 40,
            excluded: 0,
            missingFields: [],
            usable: true,
          },
        ],
      });
    if (path === '/workspaces/w1/standing-approvals')
      return reply(200, {
        standingApprovals: [
          standing('sa_1'),
          standing('sa_other', { definitionId: 'gwf_9' }),
          standing('sa_manual', { triggers: ['manual'] }),
        ],
      });
    if (path === '/workspaces/w1/workflow-entities/wfl_1/readiness')
      return reply(201, {
        certificate: {
          certificateId: 'wrc_new',
          status: 'READY',
          scope: { candidateWorkflowId: 'cand_1', workflowName: 'Renewal reminders', definitionId: 'gwf_1' },
          gates: [],
          blockers: [],
          reviewItems: [],
          conditions: [],
          reasons: [],
          startAllowed: true,
          issuedAt: '2026-12-19T00:00:00Z',
          digest: 'sha256:c',
        },
      });
    if (path === '/workspaces/w1/workflow-controls/workflows/cand_1/triggers' && init?.method === 'PUT') {
      puts.push(JSON.parse(String(init.body)));
      return reply(200, {
        workflowId: 'cand_1',
        compilationId: 'cmp_1',
        mode: 'live',
        triggers: { webhook: false, schedule: { everyMinutes: 1440, lastFiredAt: '2026-12-19T00:00:00Z' } },
        limits: { runsToday: 0 },
        readiness: [],
        canGoLive: true,
        revision: 2,
      });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${path}` } });
  };
  const w = {
    workflowId: 'wfl_1',
    name: 'Renewal reminders',
    currentVersion: {
      version: 1,
      definitionId: 'gwf_1',
      goalText: 'Remind members',
      candidateWorkflowId: 'cand_1',
      compilationId: 'cmp_1',
    },
  } as unknown as WorkflowDetailView;
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <SchedulePicker workspaceId="w1" w={w} role="admin" onChanged={() => undefined} />
    </SessionProvider>,
  );
  return puts;
}

describe('G12: the schedule editor', () => {
  it('takes each slot’s items from the confirmed list, under the standing approval that fits', async () => {
    const puts = setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Every day' }));
    const from = await screen.findByLabelText('Where each run takes its items from');
    expect(from).toHaveDisplayValue(/Members in Drive \(40 items now\)/);
    const approval = await screen.findByLabelText('Approval for each run');
    expect(Array.from((approval as HTMLSelectElement).options).map((o) => o.value)).toEqual(['ask', 'sa_1']);
    await user.selectOptions(approval, 'sa_1');
    expect(screen.getByRole('list', { name: 'Within the standing approval' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      /with the items in Members\. Each run goes ahead within its standing approval/,
    );
    expect(puts[0]).toEqual({
      compilationId: 'cmp_1',
      schedule: {
        everyMinutes: 1440,
        certificateId: 'wrc_standing',
        items: { connectionId: 'con_1', proposalId: 'prop_1' },
        standingApprovalId: 'sa_1',
      },
    });
  });
  it('with what it is given instead of a list, no standing approval for the list fits, and it says how to get one', async () => {
    setup();
    const user = userEvent.setup();
    await user.click(await screen.findByRole('radio', { name: 'Every day' }));
    await user.selectOptions(await screen.findByLabelText('Where each run takes its items from'), 'input');
    expect(screen.queryByLabelText('Approval for each run')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent(/ask for a standing approval/);
  });
});
