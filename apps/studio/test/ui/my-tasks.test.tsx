/**
 * V9 in Studio: each waiting approval in Approvals says who has it and when it is due; the overdue and the caller's own come first;
 * the list says how many are assigned to you and how many are overdue. If the tasks cannot be read, Approvals still lists everything.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { taskWords, type PlanWaitingView, type TaskView } from '../../src/platform/wire-constructed';
import { TasksSection } from '../../src/ui/TasksSection';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const HOUR = 3_600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

const waiting = (n: number, name: string): PlanWaitingView => ({
  workflowId: `cwf_${n}`,
  name,
  runId: `run_${n}`,
  approvalId: `apr_${n}`,
  at: iso(-2 * HOUR),
  summary: 'Send the reminders',
  digest: `sha256:${n}`,
});

function api(tasks: unknown[] | 'broken') {
  return async (input: RequestInfo | URL) => {
    const path = decodeURIComponent(new URL(String(input), 'http://x').pathname.replace(/^\/api/, ''));
    if (path === '/workspaces/w1/tasks')
      return tasks === 'broken' ? reply(500, { error: { code: 'XO_INTERNAL', message: 'down' } }) : reply(200, { tasks });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${path}` } });
  };
}

const render2 = (fetchImpl: ReturnType<typeof api>, planWaiting: PlanWaitingView[]) =>
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl as typeof fetch} onSignOut={() => undefined}>
      <TasksSection
        workspaceId="w1"
        runs={[]}
        executions={[]}
        caps={[]}
        notes={new Map()}
        incomplete={false}
        onChanged={() => undefined}
        planWaiting={planWaiting}
        role="reviewer"
      />
    </SessionProvider>,
  );

describe('my tasks (V9)', () => {
  it('says who has each approval and when it is due, with the overdue and your own first', async () => {
    const plans = [waiting(1, 'Weekly payouts'), waiting(2, 'Supplier onboarding'), waiting(3, 'Refund review')];
    render2(
      api([
        {
          kind: 'approval',
          workflowId: 'cwf_1',
          workflow: 'Weekly payouts',
          runId: 'run_1',
          approvalId: 'apr_1',
          summary: 's',
          requestedAt: iso(-HOUR),
          mine: true,
        },
        {
          kind: 'approval',
          workflowId: 'cwf_2',
          workflow: 'Supplier onboarding',
          runId: 'run_2',
          approvalId: 'apr_2',
          summary: 's',
          requestedAt: iso(-HOUR),
          dueAt: iso(5 * HOUR),
          assignedTo: 'me',
          mine: true,
        },
        {
          kind: 'approval',
          workflowId: 'cwf_3',
          workflow: 'Refund review',
          runId: 'run_3',
          approvalId: 'apr_3',
          summary: 's',
          requestedAt: iso(-30 * HOUR),
          dueAt: iso(-3 * HOUR),
          overdue: true,
          assignedTo: 'priya',
          escalated: true,
          mine: false,
        },
      ]),
      plans,
    );
    expect(await screen.findByRole('status', { name: 'Your tasks' })).toHaveTextContent('1 assigned to you · 1 overdue');
    const rows = within(screen.getByRole('list', { name: 'Waiting for a person' })).getAllByRole('button');
    expect(rows.map((r) => r.querySelector('.ib-row-title')?.textContent)).toEqual([
      'Refund review',
      'Supplier onboarding',
      'Weekly payouts',
    ]);
    expect(rows[0]).toHaveTextContent('Assigned to priya · escalated · overdue by 3 hours');
    expect(rows[1]).toHaveTextContent('Assigned to you · due in 5 hours');
    expect(rows[2]).not.toHaveTextContent('Assigned');
  });

  it('lists every waiting approval when the tasks cannot be read', async () => {
    render2(api('broken'), [waiting(1, 'Weekly payouts')]);
    const list = await screen.findByRole('list', { name: 'Waiting for a person' });
    expect(within(list).getByText('Weekly payouts')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Your tasks' })).toBeNull();
  });

  it('puts a task in words', () => {
    const t: TaskView = {
      workflowId: 'w',
      workflow: 'W',
      runId: 'r',
      approvalId: 'a',
      summary: '',
      requestedAt: iso(0),
      overdue: false,
      escalated: false,
      byDirectory: false,
      mine: true,
    };
    const now = Date.parse('2027-01-01T00:00:00Z');
    expect(taskWords(t, now)).toBe('');
    expect(taskWords({ ...t, dueAt: '2027-01-04T00:00:00Z' }, now)).toBe('due in 3 days');
    expect(taskWords({ ...t, dueAt: '2027-01-01T00:20:00Z' }, now)).toBe('due in under an hour');
    expect(taskWords({ ...t, assignedTo: 'amir', mine: false, dueAt: '2026-12-31T23:00:00Z', overdue: true }, now)).toBe(
      'Assigned to amir · overdue by 1 hour',
    );
  });
});
