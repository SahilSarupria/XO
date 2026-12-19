/** G10 — Home counts the runs of workflows built from a goal, and shows the latest finished ones, beside every other run. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openCreated, workspaceReady } from './nav';

describe('Home and workflows built from a goal', () => {
  it('counts the running ones and lists the latest that finished', async () => {
    const api = new FakeXo();
    const at = new Date(Date.now() - 3600_000).toISOString();
    api.studio.planRuns = [
      { workflowId: 'cwf_1', name: 'Timetable news', runId: 'r1', at, trigger: 'schedule', state: 'completed', waiting: 0 },
      { workflowId: 'cwf_2', name: 'Renewal reminders', runId: 'r2', at, trigger: 'manual', state: 'running', waiting: 0 },
    ];
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={api.fetch} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Ops');
    expect(await screen.findByText('Timetable news')).toBeInTheDocument();
    const row = screen.getByText('Timetable news').closest('li') ?? screen.getByText('Timetable news').parentElement!;
    expect(within(row as HTMLElement).getByText('Done')).toBeInTheDocument();
    expect(within(row as HTMLElement).getByText(/on its schedule/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /1\s*running/ })).toBeInTheDocument();
  });
});
