/**
 * Organisation admin in Studio (P-1, P-2, P-3, S4, S9): members and roles, invites shown once, workspaces, plan and usage, keys,
 * export, deletion with a grace period and its cancel, joining with a code. What a role may not do is not offered.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrganizationPanel } from '../../src/ui/OrganizationPanel';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(body === undefined ? '' : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Call = { method: string; path: string; body?: unknown };

function rig(opts: { role?: 'owner' | 'admin' | 'member'; deletion?: boolean; runsUsed?: number } = {}) {
  const role = opts.role ?? 'owner';
  const calls: Call[] = [];
  let deletion = opts.deletion === true;
  let keyMode: 'instance' | 'customer' = 'instance';
  const org = () => ({
    orgId: 'org_1',
    name: 'Acme Brokers',
    role,
    personal: false,
    memberCount: 2,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...(deletion
      ? {
          deletion: {
            requestedAt: '2026-12-13T10:00:00.000Z',
            purgeAfter: '2026-12-27T10:00:00.000Z',
            certificateId: 'del_0123456789abcdef0123',
          },
        }
      : {}),
  });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = decodeURIComponent(new URL(String(input), 'http://x').pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    calls.push({ method, path, ...(typeof init?.body === 'string' && init.body !== '' ? { body: JSON.parse(init.body) } : {}) });
    if (path === '/organizations' && method === 'GET') return reply(200, { organizations: [org()] });
    if (path === '/organizations' && method === 'POST')
      return reply(201, { ...org(), orgId: 'org_2', name: 'New Co', role: 'owner', memberCount: 1 });
    if (path === '/organizations/org_1' && method === 'GET')
      return reply(200, {
        ...org(),
        members: [
          { identityId: 'user:asha', role: 'owner', addedAt: '2026-12-01T10:00:00.000Z' },
          { identityId: 'user:ravi', role: 'member', addedAt: '2026-12-02T10:00:00.000Z' },
        ],
      });
    if (path === '/organizations/org_1/members/user:ravi' && method === 'PATCH')
      return reply(200, { member: { identityId: 'user:ravi', role: 'admin' } });
    if (path === '/organizations/org_1/members/user:ravi' && method === 'DELETE')
      return reply(200, { removed: 'user:ravi', fromWorkspaces: ['ws_1'] });
    if (path === '/organizations/org_1/invites' && method === 'GET')
      return reply(200, {
        invites: [
          {
            inviteId: `inv_${'a'.repeat(24)}`,
            role: 'member',
            createdBy: 'user:asha',
            createdAt: '2026-12-10T10:00:00.000Z',
            expiresAt: '2026-12-17T10:00:00.000Z',
            mailed: false,
          },
        ],
      });
    if (path === '/organizations/org_1/invites' && method === 'POST')
      return reply(201, {
        inviteId: `inv_${'b'.repeat(24)}`,
        role: 'admin',
        expiresAt: '2026-12-20T10:00:00.000Z',
        mailed: true,
        code: 'CODE-shown-once-xyz-123456',
      });
    if (path.startsWith('/organizations/org_1/invites/') && method === 'DELETE') return reply(204, undefined);
    if (path === '/organizations/org_1/workspaces')
      return reply(200, {
        workspaces: [{ workspaceId: 'ws_1', name: 'Renewals', owner: 'user:asha', memberCount: 3, createdAt: '2026-12-02T10:00:00.000Z' }],
      });
    if (path === '/organizations/org_1/usage')
      return reply(200, {
        plan: 'free',
        planName: 'Free',
        month: '2026-12',
        meters: [
          { limit: 'runsPerMonth', used: opts.runsUsed ?? 40, allowed: 100 },
          { limit: 'storageBytes', used: 5 * 1024 * 1024, allowed: 100 * 1024 * 1024 },
          { limit: 'members', used: 2, allowed: null },
        ],
      });
    if (path === '/organizations/org_1/invoices')
      return reply(200, {
        invoices: [
          {
            invoiceId: 'inv_old',
            number: 'XO/2026-27/0001',
            issuedAt: '2026-11-01T10:00:00.000Z',
            planId: 'team',
            currency: 'INR',
            total: 589882,
          },
          {
            invoiceId: 'inv_new',
            number: 'XO/2026-27/0002',
            issuedAt: '2026-12-01T10:00:00.000Z',
            planId: 'team',
            currency: 'INR',
            total: 589882,
          },
        ],
      });
    if (path === '/organizations/org_1/invoices/inv_new') return new Response('<html><body>Tax invoice</body></html>', { status: 200 });
    if (path === '/plans')
      return reply(200, {
        default: 'free',
        billing: 'not configured',
        plans: {
          free: { name: 'Free', price: null, limits: { runsPerMonth: 100 } },
          team: { name: 'Team', price: { amount: 4999, currency: 'INR', per: 'month' }, limits: { runsPerMonth: 5000 } },
          starter: { name: 'Starter', price: null, limits: { runsPerMonth: 500 } },
        },
      });
    if (path === '/organizations/org_1/plan') return reply(200, { plan: 'starter' });
    if (path === '/organizations/org_1/encryption' && method === 'GET')
      return reply(200, {
        atRest: 'on',
        key: keyMode === 'instance' ? { mode: 'instance' } : { mode: 'customer', keyId: 'k_1', installedAt: '2026-12-13T10:00:00.000Z' },
        workspaces: [{ workspaceId: 'ws_1', dataKeys: 1, wrappedBy: keyMode === 'instance' ? 'instance' : 'organization', readable: true }],
      });
    if (path === '/organizations/org_1/encryption/key' && method === 'PUT') {
      keyMode = 'customer';
      return reply(200, { keyId: 'k_1', rewrapped: 1, restored: false });
    }
    if (path === '/organizations/org_1/encryption/rotate') return reply(200, { workspaces: 1, resealed: 12, retired: 0 });
    if (path === '/organizations/org_1/audit/events')
      return reply(200, {
        events: [
          {
            seq: 1,
            at: '2026-12-01T10:00:00.000Z',
            event: 'organization.member_added',
            result: 'succeeded',
            actor: { identityId: 'user:asha', kind: 'user' },
          },
        ],
      });
    if (path === '/organizations/org_1/export') return new Response('{"orgId":"org_1","workspaces":[]}', { status: 200 });
    if (path === '/organizations/org_1/deletion' && method === 'POST') {
      deletion = true;
      return reply(202, { deletion: { requestedAt: '2026-12-13T10:00:00.000Z', purgeAfter: '2026-12-27T10:00:00.000Z' }, graceDays: 14 });
    }
    if (path === '/organizations/org_1/deletion' && method === 'DELETE') {
      deletion = false;
      return reply(200, { cancelled: true });
    }
    if (path === '/organizations/org_1/domains') return reply(200, { domains: [] });
    if (path === '/invites/accept') return reply(201, { orgId: 'org_9', name: 'Partner Co', role: 'member' });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  render(
    <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
      <OrganizationPanel />
    </SessionProvider>,
  );
  return { calls };
}

const open = async (user: ReturnType<typeof userEvent.setup>, card: ReturnType<typeof within>, name: RegExp | string) =>
  user.click(await card.findByText(name, { selector: 'summary' }));

describe('organisation admin', () => {
  let created: string[] = [];
  beforeEach(() => {
    created = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      created.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('an owner changes a role and removes a member', async () => {
    const { calls } = rig();
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Members (2)');
    const table = within(card.getByRole('table', { name: 'Members of Acme Brokers' }));
    await user.selectOptions(table.getByLabelText('Role of user:ravi'), 'admin');
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ role: 'admin' });
    // the only owner can be neither demoted nor removed
    expect(table.getByLabelText('Role of user:asha')).toBeDisabled();
    await user.click(table.getByRole('button', { name: 'Remove' }));
    await user.click(card.getByRole('group', { name: 'Remove' }).querySelector('button')!);
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/organizations/org_1/members/user:ravi')).toBe(true);
  });

  it('makes an invite whose code is shown once, and revokes a waiting one', async () => {
    const { calls } = rig();
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Invite people');
    await user.selectOptions(card.getByLabelText('Role'), 'admin');
    await user.type(card.getByLabelText(/Their email/), 'neha@acme.example');
    await user.click(card.getByRole('button', { name: 'Make an invite' }));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/organizations/org_1/invites')?.body).toEqual({
      role: 'admin',
      email: 'neha@acme.example',
    });
    expect(await card.findByText('Copy this code now: it is shown once.')).toBeInTheDocument();
    expect(card.getByText('CODE-shown-once-xyz-123456')).toBeInTheDocument();
    expect(card.getByText(/XO also emailed it to them/)).toBeInTheDocument();
    await user.click(within(card.getByRole('table', { name: 'Invites waiting' })).getByRole('button', { name: 'Revoke' }));
    expect(calls.some((c) => c.method === 'DELETE' && c.path === `/organizations/org_1/invites/inv_${'a'.repeat(24)}`)).toBe(true);
  });

  it('shows the workspaces, usage against the plan, and changes to a free plan; a paid plan says why it cannot be bought here', async () => {
    const { calls } = rig();
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Workspaces');
    expect(await card.findByText('Renewals')).toBeInTheDocument();
    await open(user, card, 'Plan and usage');
    expect(await card.findByText('Workflow runs this month')).toBeInTheDocument();
    expect(card.getByText('Storage: 5.0 MB of 100.0 MB')).toBeInTheDocument();
    expect(card.getByText('Members: 2 (no limit)')).toBeInTheDocument();
    const change = within(card.getByLabelText('Change the plan'));
    expect(change.getByText('This instance takes no payments, so paid plans cannot be bought here.')).toBeInTheDocument();
    const starter = change.getByText('Starter').closest('li')!;
    await user.click(within(starter).getByRole('button', { name: 'Choose' }));
    expect(calls.find((c) => c.path === '/organizations/org_1/plan')?.body).toEqual({ plan: 'starter' });
  });

  it('warns before a limit, says what happens at it, and lists the bills newest first to download (U7)', async () => {
    const { calls } = rig({ runsUsed: 85 });
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Plan and usage');
    expect(await card.findByText('Near a limit')).toBeInTheDocument();
    expect(
      card.getByText(
        'Workflow runs this month: 85 of 100 used (85%). At the limit, new runs will not start until next month. Change the plan, or wait for the month to turn.',
      ),
    ).toBeInTheDocument();
    const bills = within(await card.findByLabelText('Bills'));
    const rows = await bills.findAllByRole('listitem');
    expect(rows.map((r) => r.textContent?.slice(0, 15))).toEqual(['XO/2026-27/0002', 'XO/2026-27/0001']);
    expect(rows[0]!.textContent).toContain('5,898.82');
    await user.click(bills.getByRole('button', { name: 'Download bill XO/2026-27/0002' }));
    expect(calls.some((c) => c.path === '/organizations/org_1/invoices/inv_new')).toBe(true);
    expect(created).toContain('XO-2026-27-0002.html');
  });

  it('a member is not offered the bills (U7)', async () => {
    const { calls } = rig({ role: 'member', runsUsed: 100 });
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Plan and usage');
    expect(await card.findByText('A limit is reached')).toBeInTheDocument();
    expect(card.getByText(/the Free plan’s limit of 100 is reached, so new runs will not start until next month/)).toBeInTheDocument();
    expect(card.queryByLabelText('Bills')).toBeNull();
    expect(calls.some((c) => c.path === '/organizations/org_1/invoices')).toBe(false);
  });

  it("installs the organization's own key only after the owner says they saved a copy, and rotates the data keys", async () => {
    const { calls } = rig();
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Encryption keys');
    expect(await card.findByText(/The instance's key protects it/)).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Make a new key here' }));
    const use = card.getByRole('button', { name: 'Use this key' });
    expect(use).toBeDisabled();
    await user.click(card.getByLabelText('I saved a copy of this key somewhere safe'));
    await user.click(use);
    const put = calls.find((c) => c.method === 'PUT');
    expect(Buffer.from((put?.body as { key: string }).key, 'base64')).toHaveLength(32);
    expect(await card.findByText(/The organization's own key k_1 protects it/)).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Rotate the data keys' }));
    await user.click(
      within(card.getByRole('group', { name: 'Rotate the data keys' })).getByRole('button', { name: 'Rotate the data keys' }),
    );
    expect(await card.findByText('New data keys for 1 workspace; 12 files encrypted again.')).toBeInTheDocument();
  });

  it('exports everything, then deletes after the name is typed; the grace period can be cancelled', async () => {
    const { calls } = rig();
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    await open(user, card, 'Export or delete');
    await user.click(card.getByRole('button', { name: 'Download the export' }));
    expect(await card.findByText('The export was downloaded.')).toBeInTheDocument();
    expect(created).toEqual(['org_1-export.json']);
    await user.click(card.getByRole('button', { name: 'Delete the organization' }));
    const ask = within(card.getByRole('group', { name: 'Delete the organization' }));
    expect(ask.getByRole('button', { name: 'Delete the organization' })).toHaveAttribute('aria-disabled', 'true');
    await user.type(ask.getByLabelText(/to confirm/), 'Acme Brokers');
    await user.click(ask.getByRole('button', { name: 'Delete the organization' }));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/organizations/org_1/deletion')?.body).toEqual({
      confirmName: 'Acme Brokers',
    });
    const banner = await card.findByRole('alert');
    expect(banner).toHaveTextContent(/This organization will be deleted after/);
    await user.click(within(banner).getByRole('button', { name: 'Cancel the deletion' }));
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/organizations/org_1/deletion')).toBe(true);
  });

  it('a member sees the plan and usage only; anyone can join with a code or start an organization', async () => {
    const { calls } = rig({ role: 'member' });
    const user = userEvent.setup();
    const card = within(await screen.findByRole('region', { name: 'Acme Brokers' }));
    expect(card.queryByText(/Members \(/, { selector: 'summary' })).not.toBeInTheDocument();
    expect(card.queryByText('Invite people', { selector: 'summary' })).not.toBeInTheDocument();
    expect(card.queryByText('Export or delete', { selector: 'summary' })).not.toBeInTheDocument();
    expect(card.getByText('Plan and usage', { selector: 'summary' })).toBeInTheDocument();
    const join = within(screen.getByRole('region', { name: 'Join or start an organization' }));
    await user.type(join.getByLabelText(/Invite code/), 'a-code-that-is-long-enough-123');
    await user.click(join.getByRole('button', { name: 'Join' }));
    expect(await join.findByText('You joined Partner Co as member.')).toBeInTheDocument();
    await user.type(join.getByLabelText(/New organization's name/), 'New Co');
    await user.click(join.getByRole('button', { name: 'Start the organization' }));
    expect(calls.find((c) => c.method === 'POST' && c.path === '/organizations')?.body).toEqual({ name: 'New Co' });
  });
});
