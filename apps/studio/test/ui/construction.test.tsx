/**
 * Workflow construction (ADR 0080) in Studio: a design XO built from the workspace's own documents says so, says what it compares
 * and why, what it did not follow, what it left out and what it did not build, before a person approves it.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Compose } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('a design XO built itself', () => {
  it('shows how it was built, with its evidence, before it is approved', async () => {
    const calls: { method: string; path: string; body?: unknown }[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path, ...(typeof init?.body === 'string' ? { body: JSON.parse(init.body) } : {}) });
      if (path === '/workspaces/w1/compositions' && method === 'POST')
        return reply(201, {
          composition: {
            compositionId: 'cmp_1',
            goal: 'Check our carrier invoices against the shipment manifest',
            candidates: [
              {
                digest: 'd1',
                from: 'constructed',
                problems: [],
                blueprint: { id: 'built.abc', name: 'Carrier invoice against Shipment manifest' },
                construction: {
                  version: 'xo.construction.trace.v1',
                  outcome: 'composed',
                  plan: {
                    reference: 'Shipment manifest',
                    reported: 'Carrier invoice',
                    key: { reference: 'Consignment', reported: 'Ref' },
                    amount: { reference: 'Agreed Charge', reported: 'Billed' },
                    party: 'Carrier',
                    counts: {},
                    score: 0.8,
                    origins: ['structure', 'goal'],
                    evidence: ['“Consignment” in Shipment manifest and “Ref” in Carrier invoice share 3 identifiers'],
                    overruled: ['the goal says “compare the rota”: not followed, because the datasets it names share no identifiers'],
                  },
                  unused: ['Staff rota'],
                  capabilities: { used: [], notConstructed: ['chasing differences by message'] },
                },
              },
            ],
          },
        });
      if (path === '/workspaces/w1/compositions/cmp_1/approve') return reply(201, { extension: { extensionId: 'ext_9' } });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    let installed = '';
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={(id) => (installed = id)} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What do you want XO to do?'), 'Check our carrier invoices against the shipment manifest');
    await user.click(screen.getByRole('button', { name: 'Find a way to do it' }));
    expect(await screen.findByText('Built by XO from your documents')).toBeInTheDocument();
    const how = within(screen.getByLabelText('How XO built it'));
    expect(how.getByText(/“Ref” matched to “Consignment”/)).toBeInTheDocument();
    expect(how.getByText(/“Carrier” says whose each record is/)).toBeInTheDocument();
    expect(how.getByText('“Consignment” in Shipment manifest and “Ref” in Carrier invoice share 3 identifiers')).toBeInTheDocument();
    expect(how.getByText(/Not followed: the goal says/)).toBeInTheDocument();
    expect(how.getByText('Not used: Staff rota.')).toBeInTheDocument();
    expect(how.getByText('Not built: chasing differences by message.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this one without a test month' }));
    await expect.poll(() => installed).toBe('ext_9');
    expect(calls.find((c) => c.path.endsWith('/approve'))?.body).toEqual({ digest: 'd1', acceptUnscored: true });
  });
});

describe('a design with points the data could not settle', () => {
  it('lists them as a warning, and approving acknowledges them', async () => {
    let approveBody: unknown;
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions')
        return reply(201, {
          composition: {
            compositionId: 'cmp_2',
            goal: 'Reconcile these',
            candidates: [
              {
                digest: 'd2',
                from: 'constructed',
                problems: [],
                blueprint: { id: 'built.def', name: 'Lines against Register' },
                construction: {
                  plan: {
                    reference: 'Register',
                    reported: 'Lines',
                    key: { reference: 'No', reported: 'No' },
                    amount: { reference: 'Value', reported: 'Amount' },
                    counts: {},
                    evidence: [],
                    overruled: [],
                    amountVerified: false,
                    warnings: [
                      'the amount columns were chosen by their names only: they agree on none of the shared records, so check that they hold the same amount before using this',
                    ],
                  },
                  unused: [],
                  capabilities: { notConstructed: [] },
                },
              },
            ],
          },
        });
      if (path === '/workspaces/w1/compositions/cmp_2/approve') {
        approveBody = JSON.parse(String(init?.body));
        return reply(201, { extension: { extensionId: 'ext_2' } });
      }
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What do you want XO to do?'), 'Reconcile these');
    await user.click(screen.getByRole('button', { name: 'Find a way to do it' }));
    const alert = within(await screen.findByRole('alert'));
    expect(alert.getByText('Check before using it')).toBeInTheDocument();
    expect(alert.getByText(/^The amount columns were chosen by their names only/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'I checked the points above: use this one' }));
    await expect.poll(() => approveBody).toEqual({ digest: 'd2', acceptUnscored: true, acknowledgeWarnings: true });
  });
});

describe('a ledger XO built itself', () => {
  it('says what is owed, what came in, when items fall due, and who chasers would go to', async () => {
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions' && (init?.method ?? 'GET') === 'POST')
        return reply(201, {
          composition: {
            compositionId: 'cmp_2',
            goal: 'Keep track of what members owe and chase what is overdue',
            candidates: [
              {
                digest: 'd2',
                from: 'constructed',
                problems: [],
                blueprint: { id: 'built.led', name: 'What is owed in Member fees, and what came in' },
                construction: {
                  version: 'xo.construction.trace.v1',
                  kind: 'ledger',
                  outcome: 'composed',
                  plan: {
                    reference: 'Member fees',
                    reported: 'Money',
                    key: { reference: 'Fee Ref', reported: 'Paid For' },
                    amount: { reference: 'Amount', reported: 'Received' },
                    party: 'Member',
                    counts: {},
                    score: 0.9,
                    origins: ['structure'],
                    evidence: [],
                    overruled: [],
                    amountVerified: true,
                    warnings: [
                      '1 of 3 parties have no address in the documents (Cedar Court): their overdue items open cases that ask a person to chase',
                    ],
                  },
                  ledger: {
                    due: 'the “Due Date” column',
                    receivedDate: 'Date Paid',
                    parties: 3,
                    contacts: [{ party: 'Avery Club', addresses: ['accounts@avery.example'], from: '“Email” in Member contacts' }],
                  },
                  unused: [],
                  capabilities: {
                    used: [],
                    notConstructed: ['sending a chaser without a person: XO drafts each one, and a person sends it'],
                  },
                },
              },
            ],
          },
        });
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={() => undefined} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What do you want XO to do?'), 'Keep track of what members owe and chase what is overdue');
    await user.click(screen.getByRole('button', { name: 'Find a way to do it' }));
    const how = within(await screen.findByLabelText('How XO built it'));
    expect(how.getByText(/Keeps a ledger of what is owed in/)).toBeInTheDocument();
    expect(how.getByText(/Items fall due on the “Due Date” column\./)).toBeInTheDocument();
    expect(
      how.getByText(/Chasers would go to 1 of 3 parties, only at these addresses, and only after a person approves each one/),
    ).toBeInTheDocument();
    expect(how.getByText(/Avery Club \(accounts@avery\.example\)/)).toBeInTheDocument();
    expect(within(how.getByRole('alert')).getByText(/1 of 3 parties have no address/)).toBeInTheDocument();
    expect(how.getByText(/Not built: sending a chaser without a person/)).toBeInTheDocument();
  });
});
