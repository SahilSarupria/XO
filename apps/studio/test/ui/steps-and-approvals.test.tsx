/**
 * ADR 0082 in Studio: a goal becomes a design with its steps, evidence, points to check and what was not built; a manager approves
 * it acknowledging those points; a run shows what waits for a person, who approves or rejects it here.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { StepsAndApprovals } from '../../src/ui/StepsAndApprovals';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('approvals and procedures XO builds', () => {
  it('designs, approves with the points acknowledged, runs, and takes a decision', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    let installed = false;
    let decided = false;
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/constructed-workflows' && method === 'GET')
        return reply(200, {
          workflows: installed
            ? [
                {
                  workflowId: 'cwf_1',
                  name: 'Approval of purchase requests',
                  approvedAt: '2026-12-07T10:00:00.000Z',
                  trace: { kind: 'approval' },
                },
              ]
            : [],
        });
      if (path === '/workspaces/w1/workflow-designs' && method === 'POST')
        return reply(201, {
          designs: [
            {
              designId: 'wd_1',
              digest: 'g1',
              name: 'Approval of purchase requests',
              trace: {
                kind: 'approval',
                steps: ['for each request in Purchase requests, the rule that covers its “Amount” decides'],
                evidence: ['over 500: approved by team lead (the goal says …)'],
                warnings: ['in XO, a person with the reviewer role decides each approval'],
                notBuilt: [],
              },
            },
          ],
        });
      if (path === '/workspaces/w1/workflow-designs/wd_1/approve') {
        installed = true;
        return reply(201, { workflow: { workflowId: 'cwf_1' } });
      }
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs' && method === 'POST')
        return reply(201, {
          run: {
            runId: 'run_1',
            state: 'waiting',
            waitingFor: [
              {
                runId: 'fe_1',
                approvalId: 'ap_1',
                step: 'gate',
                summary: 'Approve request PR-202 for 12500? The rules say: team lead.',
                digest: 'd'.repeat(64),
              },
            ],
          },
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/fe_1/approvals/ap_1') {
        decided = true;
        return reply(200, { run: { runId: 'fe_1', state: 'completed', waitingFor: [] } });
      }
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1')
        return reply(200, { run: { runId: 'run_1', state: decided ? 'completed' : 'waiting', waitingFor: [] } });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <StepsAndApprovals workspaceId="w1" canManage />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should happen?'), 'Route purchase requests for approval');
    await user.click(screen.getByRole('button', { name: 'Design it' }));
    const design = within(await screen.findByLabelText('Design XO built'));
    expect(design.getByText(/the rule that covers its “Amount” decides/)).toBeInTheDocument();
    expect(within(design.getByRole('alert')).getByText(/reviewer role decides/)).toBeInTheDocument();
    await user.click(design.getByRole('button', { name: 'I checked the points above: use this one' }));
    expect(calls.find((c) => c.path.endsWith('/approve'))?.body).toEqual({ digest: 'g1', acknowledgeWarnings: true });
    const inUse = within(await screen.findByLabelText('Approvals and procedures in use'));
    await user.click(inUse.getByRole('button', { name: 'Run it now' }));
    expect(await inUse.findByText('Approve request PR-202 for 12500? The rules say: team lead.')).toBeInTheDocument();
    await user.click(inUse.getByRole('button', { name: 'Approve' }));
    expect(await inUse.findByText('Done')).toBeInTheDocument();
    // the decision names what the person was shown (ADR 0097)
    expect(calls.find((c) => c.path.endsWith('/approvals/ap_1'))?.body).toEqual({ action: 'approve', digest: 'd'.repeat(64) });
  });
});
