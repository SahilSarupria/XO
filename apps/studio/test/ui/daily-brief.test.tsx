/** A9: the person's own daily brief: on at their hour, today's shown as it would be mailed, and "send me one now". */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DailyBrief } from '../../src/ui/DailyBrief';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function rig(opts: { mail?: 'on' | 'off'; address?: boolean } = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let pref = { on: false, hour: 8, timeZone: 'Asia/Kolkata', todayDone: false, dueNow: false };
  const view = () => ({
    preference: pref,
    mail: opts.mail ?? 'on',
    address: opts.address ?? true,
    brief: {
      since: '2026-12-18T03:30:00.000Z',
      until: '2026-12-19T03:30:00.000Z',
      needsYou: [
        '2 approvals wait for a decision you may take:',
        '  - Renewal reminders: Email 3 clients',
        '  - Payment follow-up: Send 2 reminders (overdue)',
      ],
      xoDid: ['Renewal reminders: ran 2 times, sent 5 messages.'],
      atRisk: [],
      empty: false,
    },
  });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body = init?.body !== undefined ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });
    if (path === '/workspaces/ws_1/daily-brief' && method === 'GET') return reply(200, view());
    if (path === '/workspaces/ws_1/daily-brief' && method === 'PUT') {
      pref = { ...pref, ...(body as typeof pref), todayDone: true };
      return reply(200, view());
    }
    if (path === '/workspaces/ws_1/daily-brief/send') return reply(200, { sent: true });
    return reply(404, {});
  };
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <DailyBrief workspaceId="ws_1" />
    </SessionProvider>,
  );
  return calls;
}

describe('daily brief (A9)', () => {
  it('shows today’s brief as it would be sent, turns it on at an hour, and sends one now', async () => {
    const calls = rig();
    const user = userEvent.setup();
    const today = within(await screen.findByLabelText('Today’s brief'));
    expect(today.getByText('2 approvals wait for a decision you may take:')).toBeInTheDocument();
    expect(today.getByText('Payment follow-up: Send 2 reminders (overdue)')).toBeInTheDocument();
    expect(today.getByText('Nothing XO can see.')).toBeInTheDocument();

    await user.click(screen.getByLabelText('Mail me a daily brief from this workspace'));
    await user.selectOptions(screen.getByLabelText('At'), '7');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({ on: true, hour: 7, timeZone: 'Asia/Kolkata' });
    expect(screen.getByText(/^The next one comes at .+ \(Asia\/Kolkata\) tomorrow\.$/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Send me one now' }));
    expect(await screen.findByText('Sent to your email. It does not change when the next one comes.')).toBeInTheDocument();
  });

  it('says why it cannot be mailed, and offers nothing that would fail', async () => {
    const calls = rig({ mail: 'off' });
    expect(await screen.findByText('This XO does not send mail yet')).toBeInTheDocument();
    expect(screen.getByLabelText('Mail me a daily brief from this workspace')).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Send me one now' }));
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('with no address for the person, says how to get one', async () => {
    rig({ address: false });
    expect(await screen.findByText('No email address for you yet')).toBeInTheDocument();
  });
});
