/** ADR 0112 — Home names what is late for this person, says in one line what is near, and tells a firm about its clients. */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openCreated, workspaceReady } from './nav';

const one = (title: string, days: number, w: { name: string | null; here: boolean } | null = null) => ({
  dutyId: `du_${title}`,
  title,
  period: '2026-11',
  due: '2026-12-20',
  days,
  with: w,
});

describe('Home and what is due', () => {
  it('shows it under what needs you, and opens Due dates and Clients', async () => {
    const api = new FakeXo();
    const mine = {
      late: [one('File the return', -6), one('Count the stock', -1, { name: 'Mira Nair', here: true })],
      soon: [one('Close the books', 2), one('Pay the rent', 5)],
      clients: { late: 3, soon: 0, clients: 2 },
    };
    const fetchImpl: typeof fetch = async (input, init) =>
      String(input).endsWith('/duties/mine')
        ? new Response(JSON.stringify(mine), { status: 200, headers: { 'content-type': 'application/json' } })
        : api.fetch(String(input), init);
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={fetchImpl} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Ops');
    expect(await screen.findByText('File the return')).toBeInTheDocument();
    expect(screen.getByText(/6 days late, was due/)).toBeInTheDocument();
    expect(screen.getByText(/1 day late, .*Kept by Mira Nair/)).toBeInTheDocument();
    expect(screen.getByText('2 things are due in the next seven days')).toBeInTheDocument();
    expect(screen.getByText('3 due dates are late at 2 clients')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: /Open due dates/ })[0]!);
    expect(await screen.findByRole('tab', { name: 'Due dates', selected: true })).toBeInTheDocument();
  });
});
