/**
 * M10 in Studio: an organisation offers a firm a partner agreement (the code shown once), sees who signed and the XOs it publishes,
 * and ends it; the firm signs the agreement from its own server, prices the XO it resells and sees its sale and what its people are
 * owed.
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
const TERMS = { commissionBps: 2000, namespace: 'lex_', startsAt: '2026-12-31T00:00:00.000Z', endsAt: '2027-12-31T00:00:00.000Z' };

function rig() {
  const calls: Call[] = [];
  let partners: Record<string, unknown>[] = [];
  let agreements: Record<string, unknown>[] = [];
  let license: Record<string, unknown> = { licenseType: 'free', terms: null, royaltySplit: [], price: null, maxSeats: null, revision: 0 };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' && init.body !== '' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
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
    if (path === '/organizations/org_1/registry' && method === 'GET')
      return reply(200, { hosting: true, catalogue: 'org_1', url: null, visibility: 'private', tokens: [], packages: 1 });
    if (path === '/organizations/org_1/registry/partners' && method === 'GET') return reply(200, { partners });
    if (path === '/organizations/org_1/registry/partners' && method === 'POST') {
      const a = {
        agreementId: 'pag_0000000000000001',
        partner: { name: String(body?.['partner']) },
        terms: { ...TERMS, commissionBps: body?.['commissionBps'], namespace: body?.['namespace'] },
        state: 'offered',
        createdBy: 'me',
        createdAt: 'x',
        envelope: {},
      };
      partners = [{ ...a, xos: [] }];
      return reply(201, { agreement: a, code: 'xopa_shown_once_code_value_1234567890ab' });
    }
    if (path === '/organizations/org_1/registry/partners/pag_0000000000000001/end' && method === 'POST') {
      partners = [{ ...partners[0]!, state: 'ended', reason: body?.['reason'] }];
      return reply(200, { agreement: partners[0] });
    }
    if (path.startsWith('/organizations/org_1/registry/'))
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'not in this test' } });

    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET')
      return reply(200, {
        registries:
          agreements.length === 0
            ? []
            : [
                {
                  registryId: 'hr_0123456789abcdef',
                  url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
                  name: 'Acme',
                  visibility: 'private',
                  withToken: true,
                  access: 'publish',
                  addedBy: 'me',
                  addedAt: 'x',
                },
              ],
      });
    if (path === '/workspaces/ws_1/hosted-registries/licenses') return reply(200, { licenses: [] });
    if (path === '/workspaces/ws_1/hosted-registries/partner-agreements' && method === 'GET') return reply(200, { agreements });
    if (path === '/workspaces/ws_1/hosted-registries/partner-agreements' && method === 'POST') {
      const a = {
        agreementId: body?.['agreementId'],
        registryId: 'hr_0123456789abcdef',
        catalogue: { id: 'org_1', name: 'Acme' },
        terms: TERMS,
        grants: [],
        signedBy: body?.['signedBy'],
        acceptedAt: 'x',
        envelope: {},
      };
      agreements = [a];
      return reply(201, { agreement: a, registry: {} });
    }
    const base = '/workspaces/ws_1/hosted-registries/hr_0123456789abcdef';
    if (path === `${base}/updates`) return reply(200, { updates: [] });
    if (path === `${base}/partner`)
      return reply(200, {
        agreement: {
          agreementId: 'pag_0000000000000001',
          partner: { name: 'Lex Partners' },
          terms: TERMS,
          state: 'in_force',
          createdAt: 'x',
        },
        xos: [{ name: 'lex_refund_desk', license }],
        orders: [
          {
            orderId: 'ord_0000000000000001',
            name: 'lex_refund_desk',
            licensee: { name: 'Beta Retail' },
            amount: 500000,
            currency: 'INR',
            status: 'paid',
            createdAt: 'x',
          },
        ],
        balances: [{ recipient: 'Lex Partners', currency: 'INR', earned: 240000, paidOut: 0, owed: 240000 }],
        ledger: 'test',
      });
    if (path === `${base}/partner/licenses/lex_refund_desk` && method === 'PUT') {
      license = { ...(body ?? {}), revision: 1 };
      return reply(200, { name: 'lex_refund_desk', license });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const ws = { workspaceId: 'ws_1', name: 'Lex Partners', role: 'admin' } as unknown as Workspace;

describe('M10: the partner channel', () => {
  it('an organisation offers a firm an agreement, shows its code once, and ends it', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Partners'));
    const panel = await screen.findByLabelText('Partners');
    expect(await within(panel).findByText('No partner yet.')).toBeInTheDocument();
    await user.click(within(panel).getByText('Offer a firm an agreement'));
    await user.type(within(panel).getByLabelText('The firm'), 'Lex Partners');
    await user.type(within(panel).getByLabelText(/Its XO names start with/), 'lex');
    expect(within(panel).getByText('Lower case, ending in -, . or _ (e.g. lex-).')).toBeInTheDocument();
    await user.type(within(panel).getByLabelText(/Its XO names start with/), '_');
    await user.click(within(panel).getByRole('button', { name: 'Offer the agreement' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/registry/partners'))?.body).toEqual({
        partner: 'Lex Partners',
        commissionBps: 2000,
        namespace: 'lex_',
        months: 12,
      }),
    );
    expect(await within(panel).findByRole('status')).toHaveTextContent('xopa_shown_once_code_value_1234567890ab');
    const table = await within(panel).findByRole('table', { name: 'Partner agreements' });
    expect(table).toHaveTextContent('Waiting for their signature');
    await user.type(within(table).getByLabelText('Why the agreement with Lex Partners ends'), 'the firm asked to leave');
    await user.click(within(table).getByRole('button', { name: 'End it' }));
    await user.click(within(panel).getByRole('button', { name: 'End the agreement' }));
    await waitFor(() => expect(calls.find((c) => c.path.endsWith('/end'))?.body).toEqual({ reason: 'the firm asked to leave' }));
  });

  it('a firm signs the agreement from its own server, prices the XO it resells and sees its sales', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Join a catalogue as a partner'));
    await user.type(screen.getByLabelText('The catalogue’s address'), 'https://xo.acme.example/registry/v1/catalogues/org_1');
    await user.type(screen.getByLabelText('Agreement'), 'pag_0000000000000001');
    await user.type(screen.getByLabelText('Code'), 'xopa_shown_once_code_value_1234567890ab');
    await user.type(screen.getByLabelText(/Signed for the firm by/), 'Priya Rao, Partner');
    await user.click(screen.getByRole('button', { name: 'Sign the agreement' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/partner-agreements'))?.body).toEqual({
        url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
        agreementId: 'pag_0000000000000001',
        code: 'xopa_shown_once_code_value_1234567890ab',
        signedBy: 'Priya Rao, Partner',
      }),
    );
    expect(
      await screen.findByText(/You are a partner of Acme: you publish XOs whose names start with "lex_", and Acme keeps 20% of each sale/),
    ).toBeInTheDocument();

    const partner = await screen.findByRole('region', { name: 'Partner of Acme' });
    expect(within(partner).getByRole('list', { name: 'Your sales in Acme' })).toHaveTextContent(
      'lex_refund_desk to Beta Retail: ₹5,000.00 · paid',
    );
    expect(within(partner).getByRole('list', { name: 'What your people are owed by Acme' })).toHaveTextContent(
      'Lex Partners: ₹2,400.00 owed',
    );
    await user.click(within(partner).getByRole('button', { name: 'Set the price of lex_refund_desk' }));
    const form = within(partner).getByRole('form', { name: 'License of lex_refund_desk' });
    await user.selectOptions(within(form).getByLabelText('License'), 'commercial_org');
    await user.type(within(form).getByLabelText('Price for an organization'), '5000');
    await user.type(within(form).getByLabelText('Paid to'), 'Lex Partners');
    await user.click(within(form).getByRole('button', { name: 'Save the license' }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PUT')?.body).toMatchObject({
        licenseType: 'commercial_org',
        price: { amount: 500000, currency: 'INR' },
        royaltySplit: [{ role: 'primary_author', recipient: 'Lex Partners', bps: 10000 }],
      }),
    );
    expect(await within(partner).findByText(/₹5,000\.00 for your organization/)).toBeInTheDocument();
  });
});
