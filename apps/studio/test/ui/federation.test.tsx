/**
 * X20 in Studio: an organisation's catalogue mirrors another (sync shows what came in, what was there and what was refused, and why)
 * and names its federation peers; a workspace checks that a connected registry follows the XO protocol, check by check.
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
  let mirrors: Record<string, unknown>[] = [];
  let peers: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/organizations' && method === 'GET')
      return reply(200, {
        organizations: [
          { orgId: 'org_1', name: 'Mirror Co', role: 'owner', personal: false, memberCount: 1, createdAt: '2026-12-01T00:00:00.000Z' },
        ],
      });
    if (path === '/organizations/org_1' && method === 'GET')
      return reply(200, {
        orgId: 'org_1',
        name: 'Mirror Co',
        role: 'owner',
        personal: false,
        memberCount: 1,
        createdAt: '2026-12-01T00:00:00.000Z',
        members: [],
      });
    if (path === '/organizations/org_1/registry' && method === 'GET')
      return reply(200, { hosting: true, catalogue: 'org_1', url: null, visibility: 'public', tokens: [], packages: 1 });
    if (path === '/organizations/org_1/registry/mirrors' && method === 'GET') return reply(200, { mirrors, peers });
    if (path === '/organizations/org_1/registry/mirrors' && method === 'POST') {
      const m = {
        mirrorId: 'mir_0000000000000001',
        url: String(body?.['url']),
        name: 'Acme',
        withToken: true,
        addedBy: 'me',
        addedAt: '2026-12-31T00:00:00.000Z',
      };
      mirrors = [m];
      return reply(201, { mirror: m });
    }
    if (path === '/organizations/org_1/registry/mirrors/mir_0000000000000001/sync' && method === 'POST') {
      const report = {
        at: '2026-12-31T01:00:00.000Z',
        listed: 4,
        fetched: [{ id: 'sha256:a', name: 'core-vocabulary', version: '1.1.0' }],
        already: 2,
        refused: [
          { id: 'sha256:b', name: 'deal-desk', version: '2.0.0', why: 'deal-desk 2.0.0 is already in this catalogue with other content' },
        ],
        remaining: 0,
      };
      mirrors = [{ ...mirrors[0]!, lastSync: report }];
      return reply(200, { report });
    }
    if (path === '/organizations/org_1/registry/peers' && method === 'PUT') {
      peers = body?.['peers'] as string[];
      return reply(200, { peers });
    }
    if (path === '/organizations/org_1/registry/verification')
      return reply(200, { tolerancePoints: 3, runners: [], challenges: [], challengers: [] });
    if (path === '/organizations/org_1/registry/sales')
      return reply(200, {
        payments: 'none',
        platformBps: 0,
        xos: [],
        orders: [],
        settlement: { ledger: 'live', verified: true, balances: [], entries: [], entryCount: 0 },
      });
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET')
      return reply(200, {
        registries: [
          {
            registryId: 'hr_0123456789abcdef',
            url: 'https://xo.acme.example/registry/v1/catalogues/org_9',
            name: 'Acme',
            visibility: 'private',
            withToken: true,
            access: 'read',
            addedBy: 'me',
            addedAt: 'x',
          },
        ],
      });
    if (path === '/workspaces/ws_1/hosted-registries/licenses') return reply(200, { licenses: [] });
    const base = '/workspaces/ws_1/hosted-registries/hr_0123456789abcdef';
    if (path === `${base}/updates`) return reply(200, { updates: [] });
    if (path === `${base}/packages`)
      return reply(200, {
        packages: [
          {
            id: 'sha256:c',
            name: 'core-vocabulary',
            version: '1.0.0',
            summary: null,
            signed: true,
            here: false,
            dependencies: [],
            mirroredFrom: 'https://xo.origin.example/registry/v1/catalogues/org_0',
          },
        ],
      });
    if (path === `${base}/conformance` && method === 'POST')
      return reply(200, {
        report: {
          role: 'registry',
          suite: 'xo-conformance/1',
          protocol: 'xo-protocol/1.0',
          target: 'https://xo.acme.example/registry/v1/catalogues/org_9',
          checkedAt: 'x',
          passed: false,
          checks: [
            {
              id: 'registry.discovery',
              requirement: '§8.2 a discovery endpoint names the protocol, its versions, namespaces and federation peers',
              ok: true,
              detail: 'protocol xo-registry/1',
            },
            {
              id: 'registry.integrity',
              requirement: '§9.2 every archive verifies against the id it is listed under',
              ok: false,
              detail: 'deal-desk 1.0.0 is listed as sha256:1 but its root is sha256:2',
            },
            {
              id: 'registry.immutable',
              requirement: '§5.4 a published version never changes',
              ok: true,
              detail: 'not run',
              skipped: 'no publish token given (it publishes a probe package)',
            },
          ],
        },
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const ws = { workspaceId: 'ws_1', name: 'Buyers', role: 'admin' } as unknown as Workspace;

describe('X20: mirrors, peers and conformance', () => {
  it('an organisation mirrors a catalogue, syncs it and names its federation peers', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Mirrors and peers'));
    const panel = await screen.findByLabelText('Mirrors and peers');
    expect(await within(panel).findByText('It mirrors no catalogue.')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText('Mirror the catalogue at'), 'https://xo.acme.example/registry/v1/catalogues/org_9');
    await user.type(within(panel).getByLabelText(/Its read token/), 'xoreg_read_token_value_1234567890abcdef');
    await user.click(within(panel).getByRole('button', { name: 'Mirror it' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/registry/mirrors'))?.body).toEqual({
        url: 'https://xo.acme.example/registry/v1/catalogues/org_9',
        token: 'xoreg_read_token_value_1234567890abcdef',
      }),
    );
    const list = await within(panel).findByRole('list', { name: 'Mirrored catalogues' });
    expect(within(list).getByText('Not synced yet.')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Sync Acme now' }));
    expect(await within(list).findByRole('status')).toHaveTextContent(
      'brought in core-vocabulary 1.1.0, 2 already here, 1 refused (of 4 listed)',
    );
    expect(within(list).getByRole('list', { name: 'Refused from Acme' })).toHaveTextContent(
      'deal-desk 2.0.0: deal-desk 2.0.0 is already in this catalogue with other content',
    );

    await user.type(within(panel).getByLabelText(/Catalogues it federates with/), 'https://xo.acme.example/registry/v1/catalogues/org_9');
    await user.click(within(panel).getByRole('button', { name: 'Save the peers' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/registry/peers'))?.body).toEqual({
        peers: ['https://xo.acme.example/registry/v1/catalogues/org_9'],
      }),
    );
  });

  it('a workspace sees where a mirrored XO came from and checks a registry against the protocol', async () => {
    const { fetchImpl } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    const card = await screen.findByRole('region', { name: 'Registry Acme' });
    await user.type(within(card).getByLabelText('Search Acme'), 'core');
    await user.click(within(card).getByRole('button', { name: 'Search' }));
    expect(await within(card).findByRole('list', { name: 'Found in Acme' })).toHaveTextContent(
      'mirrored from https://xo.origin.example/registry/v1/catalogues/org_0',
    );
    await user.click(within(card).getByRole('button', { name: 'Check it follows the XO protocol' }));
    const result = await within(card).findByLabelText('Conformance of Acme');
    expect(within(result).getByRole('status')).toHaveTextContent('Acme is not a conformant XO registry: 1 check(s) failed.');
    expect(result).toHaveTextContent(
      'Fails §9.2 every archive verifies against the id it is listed under — deal-desk 1.0.0 is listed as sha256:1 but its root is sha256:2',
    );
    expect(result).toHaveTextContent('Not run §5.4 a published version never changes — no publish token given');
  });
});
