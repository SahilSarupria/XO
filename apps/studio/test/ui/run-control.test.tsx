/**
 * ADR 0097 in Studio: a run of a workflow XO built says when XO picked it up after a stop, when it was cancelled, why it failed and
 * how much of it went; a manager cancels a run (with a reason, after saying what that does) and tries again only what did not go.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { StepsAndApprovals } from '../../src/ui/StepsAndApprovals';
import { RunFacts } from '../../src/ui/RunControl';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const waiting = (runId: string, ids: string[]) =>
  ids.map((id, i) => ({
    runId: `fe_${runId}_${i}`,
    approvalId: `ap_${id}`,
    step: 'gate',
    summary: `Approve request ${id}? The rules say: team lead.`,
    digest: `${i}`.repeat(64),
  }));

function rig(canManage: boolean) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
    const W = '/workspaces/w1/constructed-workflows/cwf_1';
    if (path === '/workspaces/w1/constructed-workflows' && method === 'GET')
      return reply(200, {
        workflows: [
          {
            workflowId: 'cwf_1',
            name: 'Approval of purchase requests',
            approvedAt: '2026-12-07T10:00:00.000Z',
            trace: { kind: 'approval' },
          },
        ],
      });
    if (path === `${W}/runs` && method === 'POST')
      return reply(201, { run: { runId: 'run_1', state: 'waiting', waitingFor: waiting('run_1', ['PR-202', 'PR-203', 'PR-204']) } });
    if (path === `${W}/runs/run_1/cancel`)
      return reply(200, {
        cancelRecorded: true,
        run: {
          runId: 'run_1',
          state: 'cancelled',
          waitingFor: [],
          cancellation: { by: 'u1', at: '2026-12-13T10:00:00.000Z', reason: 'wrong month', applied: true },
          items: { total: 4, completed: 2, failed: 0, escalated: 0, cancelled: 2, notStarted: 0 },
          retries: [],
          retriable: 2,
        },
      });
    if (path === `${W}/runs/run_1/retry`)
      return reply(201, {
        run: { runId: 'run_2', state: 'waiting', retryOf: 'run_1', waitingFor: waiting('run_2', ['PR-203', 'PR-204']) },
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <StepsAndApprovals workspaceId="w1" canManage={canManage} />
    </SessionProvider>,
  );
  return { calls };
}

describe('control over a run of a workflow XO built', () => {
  it('cancels a run with a reason after saying what that does, then tries again only what did not go', async () => {
    const { calls } = rig(true);
    const user = userEvent.setup();
    const inUse = within(await screen.findByLabelText('Approvals and procedures in use'));
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    expect(await inUse.findByText('Approve request PR-202? The rules say: team lead.')).toBeInTheDocument();
    expect(inUse.queryByRole('button', { name: /Try again/ })).not.toBeInTheDocument();

    await user.click(inUse.getByRole('button', { name: 'Cancel this run' }));
    const ask = within(inUse.getByRole('group', { name: 'Cancel this run' }));
    expect(ask.getByText(/What already finished stays done; nothing waiting for approval is sent/)).toBeInTheDocument();
    await user.type(ask.getByLabelText('Why (optional)'), 'wrong month');
    await user.click(ask.getByRole('button', { name: 'Cancel the run' }));
    expect(calls.find((c) => c.path.endsWith('/runs/run_1/cancel'))?.body).toEqual({ reason: 'wrong month' });
    const about = within(await inUse.findByLabelText('About this run'));
    expect(about.getByText(/^Cancelled .*: wrong month\. What finished before stays done/)).toBeInTheDocument();
    expect(about.getByText('4 items: 2 done, 2 cancelled.')).toBeInTheDocument();
    expect(inUse.queryByRole('button', { name: 'Cancel this run' })).not.toBeInTheDocument();

    await user.click(inUse.getByRole('button', { name: 'Try again what did not go (2)' }));
    expect(calls.some((c) => c.method === 'POST' && c.path.endsWith('/runs/run_1/retry'))).toBe(true);
    expect(await inUse.findByText('This run tries again only what did not go in an earlier run.')).toBeInTheDocument();
    expect(inUse.getByText('Approve request PR-203? The rules say: team lead.')).toBeInTheDocument();
    expect(inUse.queryByText('Approve request PR-202? The rules say: team lead.')).not.toBeInTheDocument();
  });

  it('offers no cancel or retry to someone who cannot manage the workspace', async () => {
    rig(false);
    const user = userEvent.setup();
    const inUse = within(await screen.findByLabelText('Approvals and procedures in use'));
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    expect(await inUse.findByText('Approve request PR-202? The rules say: team lead.')).toBeInTheDocument();
    expect(inUse.queryByRole('button', { name: 'Cancel this run' })).not.toBeInTheDocument();
  });

  it('says when XO picked a run up after a stop, why a run failed, and how much of a plan went', () => {
    render(
      <RunFacts
        run={{
          runId: 'run_9',
          state: 'failed',
          waitingFor: [],
          interrupted: {
            at: '2026-12-13T09:00:00.000Z',
            steps: ['send'],
            outcome: 'escalated',
            reason: 'an earlier attempt may have taken effect',
          },
          failure: { step: 'send', code: 'DENIED', message: 'what this step would send differs from what was approved; nothing was sent' },
          delivery: { sent: 397, notSent: 3, inDoubt: 0, outcome: 'partially_completed' },
        }}
      />,
    );
    const about = within(screen.getByLabelText('About this run'));
    expect(
      about.getByText(/^XO stopped in the middle of this run \(send\).*: it needs a person\. an earlier attempt may have taken effect$/),
    ).toBeInTheDocument();
    expect(about.getByRole('alert')).toHaveTextContent('It stopped at “send”: what this step would send differs from what was approved');
    expect(about.getByText('Partly done: 397 sent, 3 not sent.')).toBeInTheDocument();
  });
});
