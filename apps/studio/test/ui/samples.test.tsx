/** P-6 in Studio: a made-up example opens as a new workspace of the person's organization (not their personal one, when they have another). */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SampleStarter } from '../../src/ui/workspaces/SampleStarter';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('start from a sample', () => {
  it("opens a sample in the person's organization and hands the new workspace on", async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/samples')
        return reply(200, {
          samples: [
            {
              id: 'broker',
              name: 'Sample - Shah Insurance Brokers',
              industry: 'Insurance broking',
              summary: 'Renewals and claims.',
              files: 6,
            },
          ],
        });
      if (path === '/organizations')
        return reply(200, {
          organizations: [
            { orgId: 'org_p', name: 'Asha (personal)', role: 'owner', personal: true, memberCount: 1 },
            { orgId: 'org_t', name: 'Acme Brokers', role: 'member', personal: false, memberCount: 4 },
          ],
        });
      if (path === '/organizations/org_t/sample-workspaces')
        return reply(201, {
          workspace: { workspaceId: 'ws_s', name: 'Sample - Shah Insurance Brokers' },
          sources: [{}, {}, {}, {}, {}, {}],
        });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const opened = vi.fn();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <SampleStarter onOpened={opened} />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    const section = within(await screen.findByRole('region', { name: 'Try a sample workspace' }));
    expect(section.getByText(/It goes into Acme Brokers/)).toBeInTheDocument();
    expect(section.getByText('Insurance broking · 6 documents')).toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Open the sample Sample - Shah Insurance Brokers' }));
    expect(calls.find((c) => c.method === 'POST')).toEqual({
      method: 'POST',
      path: '/organizations/org_t/sample-workspaces',
      body: { sample: 'broker' },
    });
    expect(opened).toHaveBeenCalledWith('ws_s', 'Sample - Shah Insurance Brokers');
  });

  it('offers nothing when the instance has no samples', async () => {
    const fetchImpl = async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/samples') return reply(200, { samples: [] });
      return reply(200, { organizations: [{ orgId: 'org_p', name: 'Mine', role: 'owner', personal: true, memberCount: 1 }] });
    };
    const { container } = render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <SampleStarter onOpened={() => undefined} />
      </SessionProvider>,
    );
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
  });
});
