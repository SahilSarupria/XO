/**
 * ADR 0088 — a workflow's lifecycle on its page: where it stands, the steps a change goes through, runs with retry, versions with
 * a way back, what it depends on. Every action goes to the platform; what is shown is what it answers.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { WorkflowLifecycle } from '../../src/ui/WorkflowLifecycle';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function api() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let stage: string | undefined;
  let live = 1;
  let state = 'live';
  const lifecycle = () => ({
    state,
    published: state,
    owner: 'ana',
    editors: ['ben'],
    liveVersion: live,
    versionCount: live,
    ...(stage !== undefined
      ? {
          draft: {
            stage,
            name: 'Member dues',
            goal: 'Keep track of member dues',
            editedBy: 'ana',
            editedAt: '2026-12-08T10:00:00Z',
            basedOn: live,
            ...(stage !== 'draft' ? { checks: { problems: [], missing: [] } } : {}),
            ...(stage === 'shadow' || stage === 'approved'
              ? {
                  shadow: {
                    at: 'x',
                    documents: 5,
                    same: 4,
                    newlyPlaced: 1,
                    noLongerPlaced: 0,
                    different: [{ sourceId: 's9', name: 'late_fees.xlsx', draft: 'fees' }],
                  },
                }
              : {}),
            ...(stage === 'approved' ? { approval: { by: 'ana', at: '2026-12-08T10:05:00Z', self: true } } : {}),
          },
        }
      : {}),
  });
  const view = () => ({ extensionId: 'e1', name: 'Club dues', lifecycle: lifecycle() });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname.replace(/^\/api/, '').replace('/workspaces/w1/extensions/e1', '');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (path === '/lifecycle')
      return reply(200, {
        ...view(),
        history: [{ at: '2026-12-01T00:00:00Z', by: 'ana', action: 'paused', from: 'live', to: 'paused' }],
        running: null,
        can: { edit: true, review: true, publish: true, manage: true },
      });
    if (path === '/runs')
      return reply(200, {
        running: null,
        runs: [
          {
            runId: 'xrn_2',
            version: 1,
            trigger: 'schedule',
            by: 'extension-runner',
            asOf: '2026-12-08',
            startedAt: '2026-12-08T01:00:00Z',
            status: 'interrupted',
            problem: 'the run stopped before it finished (the server restarted)',
          },
          {
            runId: 'xrn_1',
            version: 1,
            trigger: 'person',
            by: 'ana',
            asOf: '2026-12-07',
            startedAt: '2026-12-07T09:00:00Z',
            finishedAt: '2026-12-07T09:01:00Z',
            status: 'succeeded',
            counts: { read: 12, recorded: 10 },
          },
        ],
      });
    if (path === '/versions')
      return reply(200, {
        liveVersion: live,
        versions: Array.from({ length: live }, (_, i) => ({
          version: i + 1,
          name: i === 0 ? 'Club dues' : 'Member dues',
          goal: 'g',
          digest: 'sha256:x',
          publishedAt: '2026-11-01T00:00:00Z',
          publishedBy: 'ana',
          approvedBy: i === 0 ? 'ana' : 'ana',
          selfApproved: i > 0,
        })),
      });
    if (path === '/dependencies')
      return reply(200, {
        dependencies: {
          schemas: [{ id: 'fees', label: 'Fee lists', installed: true, sharedWith: [{ extensionId: 'e2', name: 'Second club' }] }],
          ledger: { ledgerId: 'l1', name: 'Dues', exists: true },
          followUp: { parties: 3, needsSendingAccount: true },
          derived: [{ kind: 'workflow', id: 'e2', name: 'Second club' }],
        },
      });
    if (path === '/draft' && method === 'PUT') {
      stage = 'draft';
      return reply(200, view());
    }
    if (path === '/draft/validate') {
      stage = 'validated';
      return reply(200, { ...view(), passed: true });
    }
    if (path === '/draft/shadow') {
      stage = 'shadow';
      return reply(200, view());
    }
    if (path === '/draft/approve') {
      stage = 'approved';
      return reply(200, view());
    }
    if (path === '/draft/publish') {
      stage = undefined;
      live += 1;
      return reply(200, { ...view(), version: live });
    }
    if (path === '/pause') {
      state = 'paused';
      return reply(200, view());
    }
    if (path.endsWith('/retry'))
      return reply(200, {
        run: {
          runId: 'xrn_3',
          version: 1,
          trigger: 'retry',
          by: 'ana',
          asOf: '2026-12-08',
          startedAt: 'x',
          status: 'succeeded',
          retryOf: 'xrn_2',
          counts: { read: 2 },
        },
      });
    return reply(404, { error: { code: 'NOT_FOUND', message: 'no' } });
  };
  return { fetch, calls };
}

describe('the lifecycle of a workflow', () => {
  it('takes a change through check, shadow, approval and publishing; the live version is said throughout', async () => {
    const a = api();
    const user = userEvent.setup();
    let changed = 0;
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <WorkflowLifecycle workspaceId="w1" extensionId="e1" onChanged={() => changed++} />
      </SessionProvider>,
    );
    expect(await screen.findByText(/Version 1 is live/)).toBeInTheDocument();
    expect(screen.getByText(/Owner ana · editors ben/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start a change' }));
    await user.clear(screen.getByLabelText('Name'));
    await user.type(screen.getByLabelText('Name'), 'Member dues');
    await user.click(screen.getByRole('button', { name: 'Save the change' }));
    const steps = await screen.findByRole('list', { name: 'Steps to publish' });
    expect(within(steps).getByText('Check')).toHaveAttribute('aria-current', 'step');

    await user.click(screen.getByRole('button', { name: 'Check it' }));
    await user.click(await screen.findByRole('button', { name: 'Try it in shadow' }));
    expect(
      await screen.findByText(/read 5 documents beside the live version: 4 placed the same, 1 differently, 1 newly placed/),
    ).toBeInTheDocument();
    expect(screen.getByText('late_fees.xlsx')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve the change' }));
    expect(await screen.findByText(/no one else here may review/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish as the next version' }));
    expect(await screen.findByText(/Version 2 is live/)).toBeInTheDocument();
    expect(a.calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual([
      '/draft/validate',
      '/draft/shadow',
      '/draft/approve',
      '/draft/publish',
    ]);
    expect(a.calls.find((c) => c.method === 'PUT')?.body).toMatchObject({ name: 'Member dues' });
    expect(changed).toBeGreaterThan(0);
  });

  it('shows runs with their version and outcome; an interrupted run can be resumed; versions and dependencies are listed', async () => {
    const a = api();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <WorkflowLifecycle workspaceId="w1" extensionId="e1" onChanged={() => undefined} />
      </SessionProvider>,
    );
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Interrupted')).toBeInTheDocument();
    expect(within(table).getByText('On the schedule')).toBeInTheDocument();
    expect(within(table).getByText('12')).toBeInTheDocument();
    await user.click(within(table).getByRole('button', { name: 'Run again' }));
    await waitFor(() => expect(a.calls.some((c) => c.path === '/runs/xrn_2/retry')).toBe(true));
    expect(await screen.findByText(/Ran again/)).toBeInTheDocument();

    expect(screen.getByText(/also read by Second club, so a change to it reaches them too/)).toBeInTheDocument();
    expect(screen.getByText(/sending needs a connected email account, and every message waits for your approval/)).toBeInTheDocument();
    expect(screen.getByText('Paused', { selector: 'span' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(await screen.findByText(/Paused at version 1/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument();
  });
});
