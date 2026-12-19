/** V7 — Approvals shows what runs set aside, grouped by why, with the items and the workflow and run each came from. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { TasksSection } from '../../src/ui/TasksSection';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('Approvals: set aside', () => {
  it('groups what runs set aside by why and lists each item with its workflow', async () => {
    const at = '2026-12-18T09:00:00Z';
    const fetchImpl = async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/exceptions')
        return reply(200, {
          days: 30,
          total: 3,
          groups: [
            {
              reason: 'no address in “Email”',
              kind: 'row',
              count: 2,
              items: [
                { workflowId: 'cwf_1', name: 'Timetable news', runId: 'r1', at, label: 'Ravi Shah', kind: 'row' },
                { workflowId: 'cwf_1', name: 'Timetable news', runId: 'r1', at, label: 'Chen Wei', kind: 'row' },
              ],
            },
            {
              reason: 'the message bounced',
              kind: 'message',
              count: 1,
              items: [{ workflowId: 'cwf_2', name: 'Renewals', runId: 'r2', at, label: 'Dina Shah', kind: 'message' }],
            },
          ],
        });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${path}` } });
    };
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
          onChanged={() => undefined}
        />
      </SessionProvider>,
    );
    const region = within(screen.getByRole('region', { name: 'Approvals' }));
    await user.click(await region.findByRole('button', { name: /Set aside 3/ }));
    const groups = within(screen.getByRole('list', { name: 'Set aside, by why' }));
    expect(groups.getByRole('button', { name: /No address in “Email” 2 not written to/ })).toBeInTheDocument();
    const first = within(screen.getByRole('region', { name: 'Set aside: no address in “Email”' }));
    expect(first.getByText('Ravi Shah')).toBeInTheDocument();
    expect(first.getAllByText(/Timetable news/)).toHaveLength(2);
    await user.click(groups.getByRole('button', { name: /The message bounced 1 messages/ }));
    expect(within(screen.getByRole('region', { name: 'Set aside: the message bounced' })).getByText('Dina Shah')).toBeInTheDocument();
  });
});
