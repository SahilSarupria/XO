/**
 * X5 in Studio: an organisation prices its catalogue's XOs and sets who is paid from each sale, sees the licenses sold and what each
 * contributor is owed, records a payout and refunds a license; a workspace sees an XO's price and terms, buys a license (paid at once
 * on a test server, or at the payment page and then checked) and brings the XO in.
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

const TERMS = { redistribution: false, derivativeWorks: true, trainingOnOutputs: false, jurisdictionRestrictions: ['KP'] };
const SPLIT = [
  { role: 'primary_author', recipient: 'did:xo:asha', bps: 7000 },
  { role: 'reviewer', recipient: 'did:xo:ravi', bps: 3000 },
];
const PER_SEAT = {
  licenseType: 'commercial_per_seat',
  price: { amount: 99900, currency: 'INR' },
  maxSeats: 10,
  terms: TERMS,
  royaltySplit: SPLIT,
  revision: 1,
};

function rig(opts: { payments: 'test' | 'razorpay' } = { payments: 'test' }) {
  const calls: Call[] = [];
  let license: Record<string, unknown> = { licenseType: 'free', terms: null, royaltySplit: [], price: null, maxSeats: null, revision: 0 };
  let orderStatus = 'paid';
  let paidOut = 0;
  let licenses: Record<string, unknown>[] = [];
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
    if (path === '/organizations/org_1/registry/sales' && method === 'GET')
      return reply(200, {
        payments: opts.payments,
        platformBps: 500,
        xos: [{ name: 'deal-desk', license, updatedAt: null }],
        orders: [
          {
            orderId: 'ord_0000000000000001',
            name: 'deal-desk',
            licenseType: 'commercial_per_seat',
            seats: 2,
            seatsInUse: 1,
            amount: 199800,
            currency: 'INR',
            licensee: { name: 'Beta Industries' },
            status: orderStatus,
            provider: 'test',
            createdAt: '2026-12-31T00:00:00.000Z',
          },
        ],
        settlement: {
          ledger: 'test',
          verified: true,
          balances: [
            { recipient: 'did:xo:asha', currency: 'INR', earned: 132867, paidOut, owed: 132867 - paidOut },
            { recipient: 'did:xo:ravi', currency: 'INR', earned: 56943, paidOut: 0, owed: 56943 },
          ],
          entries: [],
          entryCount: paidOut > 0 ? 2 : 1,
        },
      });
    if (path === '/organizations/org_1/registry/licenses/deal-desk' && method === 'PUT') {
      license = { ...(body ?? {}), revision: 1 };
      return reply(200, { name: 'deal-desk', license });
    }
    if (path === '/organizations/org_1/registry/payouts' && method === 'POST') {
      paidOut += Number(body?.['amount'] ?? 0);
      return reply(201, { entry: { seq: 2 } });
    }
    if (path === '/organizations/org_1/registry/orders/ord_0000000000000001/end' && method === 'POST') {
      orderStatus = String(body?.['how']);
      return reply(200, { order: {}, changed: true });
    }

    // ---- the buying workspace
    if (path === '/workspaces/ws_1/hosted-registries' && method === 'GET')
      return reply(200, {
        registries: [
          {
            registryId: 'hr_0123456789abcdef',
            url: 'https://xo.acme.example/registry/v1/catalogues/org_1',
            name: 'Acme',
            visibility: 'private',
            withToken: true,
            addedBy: 'me',
            addedAt: '2026-12-31T00:00:00.000Z',
          },
        ],
      });
    if (path === '/workspaces/ws_1/hosted-registries/licenses' && method === 'GET') return reply(200, { licenses });
    const base = '/workspaces/ws_1/hosted-registries/hr_0123456789abcdef';
    if (path === `${base}/packages`)
      return reply(200, {
        packages: [
          {
            id: 'sha256:d',
            name: 'deal-desk',
            version: '1.0.0',
            summary: 'Decides whether a deal must be notified',
            signed: true,
            here: false,
            dependencies: [],
            license: PER_SEAT,
          },
        ],
      });
    if (path === `${base}/updates`) return reply(200, { updates: [] });
    if (path === `${base}/licenses` && method === 'POST') {
      const pending = opts.payments === 'razorpay';
      const l = {
        orderId: 'ord_00000000000000aa',
        registryId: 'hr_0123456789abcdef',
        registryName: 'Acme',
        name: 'deal-desk',
        licenseType: 'commercial_per_seat',
        seats: body?.['seats'],
        amount: 99900 * Number(body?.['seats'] ?? 1),
        currency: 'INR',
        licensee: body?.['licensee'],
        status: pending ? 'pending' : 'paid',
        orderedBy: 'me',
        orderedAt: '2026-12-31T00:00:00.000Z',
        ...(pending ? { checkoutUrl: 'https://rzp.io/i/plink_TEST' } : { licenseId: 'lic_00000000000000aa', test: true, terms: TERMS }),
      };
      licenses = [l];
      return reply(201, { license: l });
    }
    if (path === '/workspaces/ws_1/hosted-registries/licenses/ord_00000000000000aa/check' && method === 'POST') {
      const { checkoutUrl: _c, ...rest } = licenses[0]!;
      licenses = [{ ...rest, status: 'paid', licenseId: 'lic_00000000000000aa' }];
      return reply(200, { license: licenses[0], changed: true });
    }
    if (path === `${base}/fetch` && method === 'POST')
      return reply(201, { root: { name: 'deal-desk', version: '1.0.0', packageId: 'sha256:d', state: 'fetched' }, dependencies: [] });
    if (path === '/workspaces/ws_1/library/installs' && method === 'POST') return reply(201, { name: 'deal-desk', version: '1.0.0' });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

const ws = { workspaceId: 'ws_1', name: 'Beta Industries', role: 'admin' } as unknown as Workspace;

describe('X5: licenses and royalties', () => {
  it('an organisation prices an XO, splits its royalties, sees what is owed, records a payout and refunds a license', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OrganizationPanel />
      </SessionProvider>,
    );
    await user.click(await screen.findByText('Licenses and royalties'));
    const panel = await screen.findByLabelText('Licenses and royalties');
    expect(await within(panel).findByText('Test payments')).toBeInTheDocument();
    expect(within(panel).getByText(/keeps 5% of each sale/)).toBeInTheDocument();

    // price Deal desk per seat, split 70/30; the save waits until the shares add up to 100%
    await user.click(within(panel).getByRole('button', { name: 'Change the license of deal-desk' }));
    const form = within(panel).getByRole('form', { name: 'License of deal-desk' });
    await user.selectOptions(within(form).getByLabelText('License'), 'commercial_per_seat');
    await user.type(within(form).getByLabelText('Price of one seat'), '999');
    await user.click(within(form).getByLabelText('Build their own XOs on it'));
    await user.type(within(form).getByLabelText(/Countries it may not be used in/), 'KP');
    await user.type(within(form).getByLabelText('Paid to'), 'did:xo:asha');
    const share = within(form).getByLabelText('Share (%)');
    await user.clear(share);
    await user.type(share, '70');
    expect(within(form).getByText('The shares add up to 70%; they must add up to 100%.')).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Save the license' })).toBeDisabled();
    await user.click(within(form).getByRole('button', { name: 'Add someone' }));
    await user.selectOptions(within(form).getAllByLabelText('Role')[1]!, 'reviewer');
    await user.type(within(form).getAllByLabelText('Paid to')[1]!, 'did:xo:ravi');
    await user.type(within(form).getAllByLabelText('Share (%)')[1]!, '30');
    await user.click(within(form).getByRole('button', { name: 'Save the license' }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    expect(calls.find((c) => c.method === 'PUT')?.body).toEqual({
      licenseType: 'commercial_per_seat',
      price: { amount: 99900, currency: 'INR' },
      maxSeats: 1000,
      terms: TERMS,
      royaltySplit: SPLIT,
      expectedRevision: 0,
    });
    expect(await within(panel).findByText(/₹999\.00 a seat/)).toBeInTheDocument();
    expect(within(panel).getByText(/Paid to: Author did:xo:asha 70% · Reviewer did:xo:ravi 30%/)).toBeInTheDocument();

    // what was sold, and what each contributor is owed
    const sold = within(panel).getByRole('table', { name: 'Licenses other servers ordered, newest first' });
    expect(sold).toHaveTextContent('Beta Industries');
    expect(sold).toHaveTextContent('1 of 2');
    expect(sold).toHaveTextContent('₹1,998.00');
    const owed = within(panel).getByRole('table', { name: 'What each contributor has earned, been paid and is owed' });
    expect(owed).toHaveTextContent('did:xo:asha');
    expect(owed).toHaveTextContent('₹1,328.67');
    expect(within(panel).getByText(/The ledger checks out: 1 entry/)).toBeInTheDocument();

    // a payout of more than is owed is stopped before it is sent; a right one is recorded
    const payout = within(panel).getByRole('form', { name: 'Record a payout' });
    await user.selectOptions(within(payout).getByLabelText('Paid to'), 'did:xo:asha\u0000INR');
    await user.type(within(payout).getByLabelText('Amount sent (INR)'), '2000');
    expect(within(payout).getByText('They are owed ₹1,328.67.')).toBeInTheDocument();
    await user.clear(within(payout).getByLabelText('Amount sent (INR)'));
    await user.type(within(payout).getByLabelText('Amount sent (INR)'), '1000');
    await user.type(within(payout).getByLabelText('Transfer reference'), 'NEFT 4471');
    await user.click(within(payout).getByRole('button', { name: 'Record the payout' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path === '/organizations/org_1/registry/payouts')?.body).toEqual({
        recipient: 'did:xo:asha',
        amount: 100000,
        currency: 'INR',
        reference: 'NEFT 4471',
        ledger: 'test',
      }),
    );
    await waitFor(() => expect(owed).toHaveTextContent('₹328.67'));

    // refunding asks first, then ends the license
    await user.click(within(sold).getByRole('button', { name: 'Refund' }));
    await user.click(within(panel).getByRole('button', { name: 'Refund it' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/end'))?.body).toEqual({ how: 'refunded', reason: 'Refunded from Studio' }),
    );
    await waitFor(() =>
      expect(within(panel).getByRole('table', { name: 'Licenses other servers ordered, newest first' })).toHaveTextContent('Refunded'),
    );
  });

  it('a workspace sees the price and terms, buys two seats (a test payment), and brings the XO in', async () => {
    const { fetchImpl, calls } = rig();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    const card = await screen.findByRole('region', { name: 'Registry Acme' });
    await user.type(within(card).getByLabelText('Search Acme'), 'notify a deal');
    await user.click(within(card).getByRole('button', { name: 'Search' }));
    const results = await within(card).findByRole('list', { name: 'Found in Acme' });
    expect(results).toHaveTextContent('₹999.00 a seat');
    expect(within(results).queryByRole('button', { name: /Bring in and install/ })).not.toBeInTheDocument();
    await user.click(within(results).getByRole('button', { name: 'Buy a license for deal-desk' }));
    const buy = within(card).getByRole('form', { name: 'Buy a license for deal-desk' });
    expect(buy).toHaveTextContent(
      'Buyers may build their own XOs on it. They may not share it on, train models on its answers. Not for use in KP.',
    );
    expect(buy).toHaveTextContent('What you pay goes to: Author did:xo:asha 70% · Reviewer did:xo:ravi 30%.');
    expect(within(buy).getByLabelText('Licensed to')).toHaveValue('Beta Industries');
    const seats = within(buy).getByLabelText('Seats');
    await user.clear(seats);
    await user.type(seats, '2');
    await user.click(within(buy).getByRole('button', { name: 'Order for ₹1,998.00' }));
    await waitFor(() =>
      expect(calls.find((c) => c.path.endsWith('/hr_0123456789abcdef/licenses'))?.body).toEqual({
        name: 'deal-desk',
        licensee: 'Beta Industries',
        seats: 2,
      }),
    );
    expect(await within(card).findByRole('status')).toHaveTextContent(
      'deal-desk is licensed to Beta Industries (a test payment: nothing was charged). You can bring it in now.',
    );
    expect(await within(card).findByText('Licensed (test)')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Licenses from Acme' })).toHaveTextContent('deal-desk: 2 seats, ₹1,998.00');
    await user.click(within(results).getByRole('button', { name: 'Bring in and install deal-desk 1.0.0' }));
    await waitFor(() => expect(within(card).getByRole('status')).toHaveTextContent('deal-desk 1.0.0 is installed.'));
  });

  it('a workspace pays at the payment page, then checks the payment', async () => {
    const { fetchImpl } = rig({ payments: 'razorpay' });
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <OtherRegistries workspace={ws} local={[]} onChanged={() => undefined} />
      </SessionProvider>,
    );
    const card = await screen.findByRole('region', { name: 'Registry Acme' });
    await user.type(within(card).getByLabelText('Search Acme'), 'deal');
    await user.click(within(card).getByRole('button', { name: 'Search' }));
    const results = await within(card).findByRole('list', { name: 'Found in Acme' });
    await user.click(within(results).getByRole('button', { name: 'Buy a license for deal-desk' }));
    await user.click(within(card).getByRole('button', { name: 'Order for ₹999.00' }));
    expect(await within(card).findByRole('status')).toHaveTextContent('waiting for payment');
    const pay = await within(results).findByRole('link', { name: 'Pay ₹999.00' });
    expect(pay).toHaveAttribute('href', 'https://rzp.io/i/plink_TEST');
    expect(pay).toHaveAttribute('rel', 'noopener noreferrer');
    await user.click(within(results).getByRole('button', { name: 'Check payment' }));
    await waitFor(() =>
      expect(within(card).getByRole('status')).toHaveTextContent('The license for deal-desk is paid. You can bring it in now.'),
    );
    expect(await within(results).findByRole('button', { name: 'Bring in and install deal-desk 1.0.0' })).toBeInTheDocument();
  });
});
