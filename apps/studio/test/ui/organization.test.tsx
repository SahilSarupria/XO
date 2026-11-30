/** ADR 0077 — an organization owner claims a company domain, sees the DNS record to publish, and checks it. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OrganizationPanel } from '../../src/ui/OrganizationPanel';
import { SessionProvider } from '../../src/ui/session';

describe('Organization settings', () => {
  it('claims a domain, shows the TXT record, and says when the record is found', async () => {
    let state: 'none' | 'waiting' | 'verified' = 'none';
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const reply = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const domain = () => ({
      domain: 'sahyog-brokers.example',
      state: state === 'verified' ? 'verified' : 'waiting_for_dns',
      record: { name: '_xo-verify.sahyog-brokers.example', type: 'TXT', value: 'xo-domain-abc' },
      claimedAt: '2026-11-30T00:00:00Z',
    });
    const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/organizations')
        return reply(200, {
          organizations: [
            { orgId: 'org_1', name: 'Sahyog Insurance Brokers', role: 'owner', personal: false, memberCount: 3, createdAt: '' },
            { orgId: 'org_2', name: 'Personal', role: 'owner', personal: true, memberCount: 1, createdAt: '' },
          ],
        });
      if (path === '/organizations/org_1/domains' && method === 'GET') return reply(200, { domains: state === 'none' ? [] : [domain()] });
      if (path === '/organizations/org_1/domains' && method === 'POST') {
        state = 'waiting';
        return reply(201, { domain: domain() });
      }
      if (path.endsWith('/verify')) {
        state = 'verified';
        return reply(200, { domain: domain() });
      }
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: path } });
    };
    render(
      <SessionProvider apiKey="k" fetchImpl={fetch} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    const org = within(await screen.findByRole('region', { name: 'Sahyog Insurance Brokers' }));
    expect(screen.getByRole('region', { name: 'Personal' })).not.toHaveTextContent('Company domains');
    await user.type(org.getByLabelText('Domain to claim'), 'sahyog-brokers.example');
    await user.click(org.getByRole('button', { name: 'Claim' }));
    expect(await org.findByText('_xo-verify.sahyog-brokers.example')).toBeInTheDocument();
    expect(org.getByText('xo-domain-abc')).toBeInTheDocument();
    await user.click(org.getByRole('button', { name: 'Check the record' }));
    expect(await org.findByText('Verified')).toBeInTheDocument();
    expect(calls.find((c) => c.method === 'POST' && c.path === '/organizations/org_1/domains')?.body).toEqual({
      domain: 'sahyog-brokers.example',
    });
  });
});
