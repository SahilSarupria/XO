/**
 * C4 — Settings → Your systems → Connect a system you use: the systems XO knows, the steps on that system's side, its credentials
 * and options, what XO may do there (held back when an option it needs is missing, money only with limits), and what was set up.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, workspaceReady, openCreated } from './nav';

async function open(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Crag Gym');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Crag Gym');
  await chooseFromMenu(user, 'Settings');
  await user.click(within(screen.getByRole('tablist', { name: 'Settings sections' })).getByRole('tab', { name: 'Your systems' }));
  return user;
}
beforeEach(() => window.localStorage.clear());

describe('connect a system you use', () => {
  it('lists the systems XO knows, and connects one with what XO may do there, money only with its limits', async () => {
    const api = new FakeXo();
    const user = await open(api);
    const grid = await screen.findByRole('list', { name: 'Systems XO knows' });
    expect(within(grid).getByRole('button', { name: 'Connect Razorpay' })).toBeInTheDocument();
    await user.click(within(grid).getByRole('button', { name: 'Connect Razorpay' }));
    const form = screen.getByRole('form', { name: 'Connect Razorpay' });
    expect(within(form).getByText(/Account & Settings → API Keys/)).toBeInTheDocument();
    // the payout needs the RazorpayX account number: held back, and says so
    const payout = within(form).getByRole('checkbox', { name: 'Pay out to a fund account (RazorpayX)' });
    expect(payout).toBeDisabled();
    expect(within(form).getByText('Needs RazorpayX account number (for payouts)')).toBeInTheDocument();
    const connect = within(form).getByRole('button', { name: 'Connect Razorpay' });
    expect(connect).toBeDisabled();
    expect(within(form).getByText('Key id is needed')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Key id'), 'rzp_live_1');
    await user.type(within(form).getByLabelText('Key secret (kept sealed, never shown again)'), 'very-secret');
    // a refund moves money: its limits come first
    expect(within(form).getByText('Set the limits for “Refund a payment”')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('The most one call may move (₹)'), '5000');
    await user.type(within(form).getByLabelText('The most one run may move (₹)'), '20000');
    await waitFor(() => expect(connect).toBeEnabled());
    await user.click(connect);
    const done = await screen.findByText(/Razorpay is connected\./);
    expect(done.closest('[role="status"]')).toHaveTextContent('XO set up 2 things it can do there');
    const req = api.integrationRequests.find((r) => r.path.endsWith('/integrations/recipes/razorpay'))!;
    expect(req.body).toEqual({
      credentials: { username: 'rzp_live_1', key: 'very-secret' },
      options: { payoutMode: 'IMPS' },
      take: ['Check a payment link by its reference', 'Refund a payment'],
      limits: { 'Refund a payment': { maxAmount: 5000, maxRunTotal: 20000 } },
    });
    // the new integration is listed, its operations still to be checked
    expect(await screen.findByRole('list', { name: 'Integrations' })).toHaveTextContent('Razorpay');
  });

  it('says when a system in the office cannot be reached from here, and checks an option’s form', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await user.click(await screen.findByRole('button', { name: 'Connect Tally' }));
    const form = screen.getByRole('form', { name: 'Connect Tally' });
    expect(within(form).getByText(/cannot reach addresses inside your office/)).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Address of TallyPrime’s XML server'), 'ftp://office');
    expect(within(form).getByLabelText('Address of TallyPrime’s XML server')).toHaveAccessibleDescription(
      /Not in the form it takes \(for example http:\/\/192\.168\.1\.20:9000\)/,
    );
    expect(within(form).getByRole('button', { name: 'Connect Tally' })).toBeDisabled();
    await user.click(within(form).getByRole('button', { name: 'Back to the list' }));
    expect(screen.getByRole('list', { name: 'Systems XO knows' })).toBeInTheDocument();
  });
});
