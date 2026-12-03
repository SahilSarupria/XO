import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';

/** A transport that answers only the sign-in routes; anything else is a 404 so a stray call is visible. */
function signinFetch(handlers: Record<string, (body: unknown) => { status: number; json?: unknown }>) {
  const calls: { path: string; body: unknown }[] = [];
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    const path = new URL(input, 'http://x').pathname.replace(/^\/api/, '');
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ path, body });
    const h = handlers[`${init?.method ?? 'GET'} ${path}`];
    if (h === undefined) return new Response(JSON.stringify({ error: { code: 'XO_NOT_FOUND', message: 'no' } }), { status: 404 });
    const r = h(body);
    return new Response(r.json === undefined ? null : JSON.stringify(r.json), { status: r.status });
  };
  return { fetchImpl, calls };
}

describe('sign-in page (design: "XO Forge" split layout)', () => {
  it('shows the approved form: email, link button, GitHub, Google, single sign-on, signing key, legal line', () => {
    window.history.replaceState(null, '', '/');
    render(withShell(<App fetchImpl={new FakeXo().fetch} />));
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText(/no account yet\? enter your email/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    for (const name of [/email me a sign-in link/i, /continue with github/i, /continue with google/i, /single sign-on/i, /signing key/i])
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByText(/registry online/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/access key/i)).not.toBeInTheDocument(); // not in the design: only at ?dev=1
  });

  it('offers the development access key only at ?dev=1', () => {
    render(withShell(<App fetchImpl={new FakeXo().fetch} />));
    expect(screen.getByLabelText(/access key/i)).toBeInTheDocument();
  });

  it('an address without a domain gets the design\'s sentence and nothing is sent', async () => {
    window.history.replaceState(null, '', '/');
    const { fetchImpl, calls } = signinFetch({});
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={fetchImpl} />));
    await user.type(screen.getByLabelText('Email'), 'priya@lawfirm');
    await user.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That email looks incomplete. Add the domain, like priya@lawfirm.com.');
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(calls.some((c) => c.path === '/auth/email-link')).toBe(false);
  });

  it('sends the link, then shows "Check your email" with a resend countdown and a way back', async () => {
    window.history.replaceState(null, '', '/');
    const { fetchImpl, calls } = signinFetch({
      'POST /auth/email-link': () => ({ status: 202, json: { sent: true, expiresInMinutes: 15, resendAfterSeconds: 60 } }),
    });
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={fetchImpl} />));
    await user.type(screen.getByLabelText('Email'), 'priya@lawfirm.com');
    await user.click(screen.getByRole('button', { name: /email me a sign-in link/i }));
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeInTheDocument();
    expect(screen.getByText('priya@lawfirm.com')).toBeInTheDocument();
    expect(screen.getByText(/expires in 15 minutes/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resend link in 1:00|resend link in 0:5\d/i })).toBeDisabled();
    expect(calls.find((c) => c.path === '/auth/email-link')?.body).toEqual({ email: 'priya@lawfirm.com' });
    await user.click(screen.getByRole('button', { name: /use a different email/i }));
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('says so, in place, when the server does not offer a provider', async () => {
    window.history.replaceState(null, '', '/');
    const { fetchImpl } = signinFetch({
      'GET /auth/providers': () => ({ status: 200, json: { emailLink: true, google: true, github: false, sso: false, signingKey: true } }),
    });
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={fetchImpl} />));
    await waitFor(() => expect(screen.getByRole('button', { name: /continue with github/i })).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 0));
    await user.click(screen.getByRole('button', { name: /continue with github/i }));
    expect(await screen.findByText(/github sign-in isn.t set up on this server/i)).toBeInTheDocument();
  });

  it('completes an emailed link from /auth/email#token and signs in', async () => {
    window.history.replaceState(null, '', `/auth/email#token=${'A'.repeat(43)}`);
    const api = new FakeXo();
    const { fetchImpl, calls } = signinFetch({
      'POST /auth/email-link/verify': () => ({
        status: 201,
        json: {
          accessCredential: `xoas_${'a'.repeat(43)}`,
          accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
          refreshCredential: `xoar_${'b'.repeat(43)}`,
          refreshExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        },
      }),
    });
    const wrapped = (i: string, init?: RequestInit) => (i.includes('/auth/') ? fetchImpl(i, init) : api.fetch(i, init));
    render(withShell(<App fetchImpl={wrapped} />));
    await waitFor(() => expect(calls.some((c) => c.path === '/auth/email-link/verify')).toBe(true));
    expect(calls.find((c) => c.path === '/auth/email-link/verify')?.body).toEqual({ token: 'A'.repeat(43) });
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(window.location.hash).toBe('');
  });

  it('refuses a provider return that this tab did not start', async () => {
    window.history.replaceState(null, '', '/auth/callback?code=c&state=s');
    const { fetchImpl, calls } = signinFetch({});
    render(withShell(<App fetchImpl={fetchImpl} />));
    expect(await screen.findByText(/was not started in this browser tab/i)).toBeInTheDocument();
    expect(calls.some((c) => c.path === '/auth/oauth/complete')).toBe(false);
  });
});
