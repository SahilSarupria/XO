/**
 * ADR 0095/0097 in Approvals: a run of a workflow built from a goal that waits for a person is decided where everything else
 * waiting is decided, showing the same run (what would happen, to which rows) and sending the digest of what was shown.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TasksSection } from '../../src/ui/TasksSection';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

const DIGEST = 'b'.repeat(64);

describe('Approvals: a planned workflow’s run', () => {
  it('lists the waiting run, opens it with what it would do, and approves it against the digest shown', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    let decided = false;
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/constructed-workflows' && method === 'GET')
        return reply(200, {
          workflows: [
            { workflowId: 'cwf_1', name: 'Renewal records', approvedAt: '2026-12-09T00:00:00Z', trace: { kind: 'plan', plan: {} } },
          ],
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1' && method === 'GET')
        return reply(200, {
          run: decided
            ? { runId: 'run_1', state: 'completed', waitingFor: [] }
            : {
                runId: 'run_1',
                state: 'waiting',
                waitingFor: [{ runId: 'run_1', approvalId: 'ap_1', summary: 'Do these? Create a record: 2 rows', digest: DIGEST }],
              },
        });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1/messages')
        return reply(200, { messages: { records: 2, read: 2, drafts: [], notDrafted: [], alreadySent: [] }, sending: { state: 'off' } });
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs/run_1/approvals/ap_1' && method === 'POST') {
        decided = true;
        return reply(200, { run: { runId: 'run_1', state: 'completed', waitingFor: [] } });
      }
      if (path === '/workspaces/w1/constructed-workflows/cwf_1/runs') return reply(200, { runs: [] });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
    };
    let changed = 0;
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <TasksSection
          workspaceId="w1"
          runs={[]}
          executions={[]}
          caps={[]}
          notes={new Map()}
          incomplete={false}
          role="admin"
          onChanged={() => (changed += 1)}
          planWaiting={[
            {
              workflowId: 'cwf_1',
              name: 'Renewal records',
              runId: 'run_1',
              approvalId: 'ap_1',
              at: '2026-12-14T00:00:00Z',
              summary: 'Do these? Create a record: 2 rows',
              digest: DIGEST,
            },
          ]}
        />
      </SessionProvider>,
    );
    const region = within(screen.getByRole('region', { name: 'Approvals' }));
    expect(region.getByRole('button', { name: /Needs review 1/ })).toBeInTheDocument();
    expect(region.getByRole('button', { name: /Renewal records/ })).toBeInTheDocument();
    // the first item opens by itself: its run, and the decision
    const approve = await screen.findByRole('button', { name: 'Approve' });
    expect(screen.getByText('2 rows read.')).toBeInTheDocument();
    await user.click(approve);
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/approvals/ap_1'))?.body).toEqual({
        action: 'approve',
        digest: DIGEST,
      }),
    );
    await waitFor(() => expect(changed).toBeGreaterThan(0));
  });
});
