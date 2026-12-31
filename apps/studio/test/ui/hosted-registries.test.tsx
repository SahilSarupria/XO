/**
 * X4 in Studio: an organisation's XO catalogue (its address, who can read it, tokens shown once and revocable), and a workspace's
 * other registries in the Library (connect, search, bring in and install with what it needs, update, publish).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OrganizationPanel } from '../../src/ui/OrganizationPanel';
import { OtherRegistries } from '../../src/ui/OtherRegistries';
import { SessionProvider } from '../../src/ui/session';
import type { Workspace } from '../../src/platform/wire';

const reply = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
type Call = { method: string; path: string; body?: Record<string, unknown> };

function rig() {
  const calls: Call[] = [];
  let visibility: 'private' | 'public' = 'private';
  const tokens: Record<string, unknown>[] = [];
  let registries: Record<string, unknown>[] = [];
  let installed: Record<string, string> = { 'deal-desk': '1.0.0' };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
    const catalogue = () => ({
      hosting: true,
      catalogue: 'org_1',
      url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
      visibility,
      tokens,
      packages: 2,
    });
    if (path === '/organizations' && method === 'GET')
      return reply(200, {
        organizations: [
          { orgId: 'org_1', name: 'Acme', role: 'owner', personal: false, memberCount: 1, createdAt: '2026-12-01T00:00:00.000Z' },
        ],
      });
    if (path === '/organizations/org_1' && method === 'GET')
      return reply(200, {
        orgId: 'org_1',
        name: 'Acme',
        role: 'owner',
        personal: false,
        memberCount: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        members: [],
      });
    if (path === '/organizations/org_1/registry' && method === 'GET') return reply(200, catalogue());
    if (path === '/organizations/org_1/registry' && method === 'PUT') {
      visibility = body?.['visibility'] === 'public' ? 'public' : 'private';
      return reply(200, catalogue());
    }
    if (path === '/organizations/org_1/registry/tokens' && method === 'POST') {
      const t = {
        tokenId: `rt_${String(tokens.length).padStart(16, '0')}`,
        scope: body?.['scope'],
        label: body?.['label'],
        createdBy: 'user:asha',
        createdAt: '2026-12-31T00:00:00.000Z',
      };
      tokens.push(t);
      return reply(201, { token: t, secret: 'xoreg_shown_once_secret_value_1234567890' });
    }
    if (path.startsWith('/organizations/org_1/registry/tokens/') && method === 'DELETE') {
      const t = tokens.find((x) => path.endsWith(String(x['tokenId'])))!;
      t['revokedAt'] = '2026-12-31T01:00:00.000Z';
      return reply(200, { token: t });
    }
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET') return reply(200, { registries });
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'POST') {
      const r = {
        registryId: 'hr_0123456789abcdef',
        url: String(body?.['url']),
        name: 'Acme',
        visibility: 'private',
        withToken: true,
        addedBy: 'me',
        addedAt: '2026-12-31T00:00:00.000Z',
      };
      registries = [r];
      return reply(201, { registry: r });
    }
    const base = '/workspaces/ws_1/hosted-registries/hr_0123456789abcdef';
    if (path === `${base}/packages`)
      return reply(200, {
        packages: u.searchParams.get('q')?.includes('acquisition')
          ? [
              {
                id: 'sha256:a',
                name: 'claims-desk',
                version: '2.0.0',
                summary: 'Reviews a company before it is bought',
                signed: true,
                here: false,
                dependencies: [{ name: 'core-vocabulary', versionRange: '^1.0.0', kind: 'required' }],
              },
            ]
          : [],
      });
    if (path === `${base}/updates`)
      return reply(200, {
        updates:
          installed['deal-desk'] === '1.0.0' ? [{ name: 'deal-desk', installed: '1.0.0', available: '1.1.0', packageId: 'sha256:d2' }] : [],
      });
    if (path === `${base}/fetch` && method === 'POST') {
      const name = String(body?.['name']);
      const version = String(body?.['version']);
      return reply(201, {
        root: { name, version, packageId: `sha256:${name}-${version}`, state: 'fetched' },
        dependencies:
          name === 'claims-desk' ? [{ name: 'core-vocabulary', version: '1.0.0', packageId: 'sha256:c', state: 'fetched' }] : [],
      });
    }
    if (path === `${base}/publish` && method === 'POST') return reply(201, { name: 'my-xo', version: '1.0.0', alreadyPublished: false });
    if (path === '/workspaces/ws_1/library/installs' && method === 'POST') {
      const id = String(body?.['packageId']);
      const m = /^sha256:(.+)-(\d+\.\d+\.\d+)$/.exec(id);
      if (m !== null) installed = { ...installed, [m[1]!]: m[2]! };
      return reply(201, { name: m?.[1] ?? 'x', version: m?.[2] ?? '1.0.0' });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const ws = { workspaceId: 'ws_1', name: 'Ops', role: 'admin' } as unknown as Workspace;

describe('X4: hosted XO registries', () => {
  it('an organisation sees its catalogue, makes a token shown once, revokes it, and decides who can read it', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('XO catalogue'));
    const panel = screen.getByLabelText('XO catalogue');
    expect(within(panel).getByText('https://xo.acme.example/registry/v1/catalogues/org_1')).toBeInTheDocument();
    expect(within(panel).getByText('Only servers with a token can read it.')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Who the token is for'), 'Partner server');
    await user.selectOptions(within(panel).getByLabelText('What the token may do'), 'publish');
    await user.click(within(panel).getByRole('button', { name: 'Make a token' }));
    expect(await within(panel).findByRole('status')).toHaveTextContent('xoreg_shown_once_secret_value_1234567890');
    expect(calls.find((c) => c.path === '/organizations/org_1/registry/tokens')?.body).toEqual({
      scope: 'publish',
      label: 'Partner server',
    });
    await waitFor(() => expect(within(panel).getByText('Reads and publishes')).toBeInTheDocument());
    await user.click(within(panel).getByRole('button', { name: 'Revoke the token for Partner server' }));
    await waitFor(() => expect(within(panel).getByText('No tokens yet.')).toBeInTheDocument());
    await user.click(within(panel).getByRole('button', { name: 'Let anyone read it' }));
    await waitFor(() => expect(within(panel).getByText('Anyone can read it.')).toBeInTheDocument());
  });

  it('a workspace connects a catalogue, finds an XO by what it needs, brings it in with what it needs, updates and publishes', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    let changed = 0;
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries
          workspace={ws}
          local={[{ id: 'sha256:mine', name: 'my-xo', version: '1.0.0' } as never]}
          onChanged={() => changed++}
        />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Connect a catalogue'));
    await user.type(screen.getByLabelText('Catalogue address'), 'https://xo.acme.example/registry/v1/catalogues/org_1');
    await user.type(screen.getByLabelText('Registry token'), 'xoreg_read_token_value_1234567890abcdef');
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    const card = await screen.findByRole('region', { name: 'Registry Acme' });
    expect(calls.find((c) => c.method === 'POST' && c.path === '/workspaces/ws_1/hosted-registries')?.body).toEqual({
      url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
      token: 'xoreg_read_token_value_1234567890abcdef',
    });

    // an update of what is installed
    const ups = await within(card).findByRole('list', { name: 'Updates from Acme' });
    expect(ups).toHaveTextContent('deal-desk 1.0.0 → 1.1.0');
    await user.click(within(ups).getByRole('button', { name: 'Update' }));
    expect(await within(card).findByRole('status')).toHaveTextContent('deal-desk 1.1.0 is updated.');

    // search by what is needed, bring in and install with what it needs
    await user.type(within(card).getByLabelText('Search Acme'), 'an expert in acquisitions');
    await user.click(within(card).getByRole('button', { name: 'Search' }));
    const results = await within(card).findByRole('list', { name: 'Found in Acme' });
    expect(results).toHaveTextContent('claims-desk 2.0.0 — Reviews a company before it is bought · needs core-vocabulary ^1.0.0');
    await user.click(within(results).getByRole('button', { name: 'Bring in and install claims-desk 2.0.0' }));
    await waitFor(() =>
      expect(within(card).getByRole('status')).toHaveTextContent('claims-desk 2.0.0 is installed, with core-vocabulary 1.0.0.'),
    );
    expect(changed).toBe(2);

    // publish this workspace's XO there
    await user.selectOptions(within(card).getByLabelText('XO to publish to Acme'), 'sha256:mine');
    await user.click(within(card).getByRole('button', { name: 'Publish to Acme' }));
    await waitFor(() => expect(within(card).getByRole('status')).toHaveTextContent('my-xo 1.0.0 is published to Acme.'));
  });

  it('says nothing on a server without hosted registries', async () => {
    const fetchImpl = async () => reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no' } });
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    await waitFor(() => expect(screen.queryByText('Loading other registries')).not.toBeInTheDocument());
    expect(screen.queryByText('Other XO registries')).not.toBeInTheDocument();
  });
});
