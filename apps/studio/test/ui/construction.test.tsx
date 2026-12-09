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
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Check our carrier invoices against the shipment manifest');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Check Carrier invoice against Shipment manifest' }));
    expect(card.getByText('Built by XO from your documents')).toBeInTheDocument();
    expect(card.getByText(/Finds the same record in both by/)).toHaveTextContent('Finds the same record in both by Ref and Consignment.');
    expect(card.getByText(/Groups the results by/)).toHaveTextContent('Groups the results by Carrier.');
    await user.click(card.getByText('Why XO thinks this fits'));
    expect(card.getByText('“Consignment” in Shipment manifest and “Ref” in Carrier invoice share 3 identifiers.')).toBeInTheDocument();
    expect(card.getByText(/^Not followed: the goal says/)).toBeInTheDocument();
    expect(card.getByText('1 file is not used')).toBeInTheDocument();
    expect(card.getByText('Staff rota.')).toBeInTheDocument();
    expect(card.getByText(/Not included:/).parentElement).toHaveTextContent('Not included: Chasing differences by message.');
    expect(card.getByRole('button', { name: 'Look again with chasing' })).toBeInTheDocument();
    await user.click(card.getByRole('button', { name: 'Use this workflow' }));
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
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Reconcile these');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const note = within(await screen.findByRole('note'));
    expect(note.getByText('Check first')).toBeInTheDocument();
    expect(note.getByText(/^The amount columns were chosen by their names only/)).toBeInTheDocument();
    // nothing is used before the person says they checked
    expect(screen.getByRole('button', { name: 'Use this workflow' })).toBeDisabled();
    await user.click(note.getByLabelText('I have checked these'));
    await user.click(screen.getByRole('button', { name: 'Use this workflow' }));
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
    await user.type(screen.getByLabelText('What should the workflow do?'), 'Keep track of what members owe and chase what is overdue');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const card = within(await screen.findByRole('article', { name: 'Track what is owed in Member fees and what came in' }));
    expect(card.getByText(/Reads what is owed from/)).toHaveTextContent(
      'Reads what is owed from Member fees (Amount, by Member) and what was paid from Money (Received).',
    );
    expect(card.getByText('Items fall due on the “Due Date” column.')).toBeInTheDocument();
    expect(
      card.getByText(/Drafts reminders to 1 of 3 parties \(Avery Club: accounts@avery\.example\); you approve each before it goes\./),
    ).toBeInTheDocument();
    expect(within(card.getByRole('note')).getByText(/1 of 3 parties have no address/)).toBeInTheDocument();
    expect(card.getByText(/Not included:/).parentElement).toHaveTextContent('Not included: Sending a chaser without a person.');
  });
});

describe('designs that differ in one choice', () => {
  it('are one card with that choice; a workflow already doing this is named first', async () => {
    let approveBody: unknown;
    let opened = '';
    const side = (reference: string, reported: string) => ({
      plan: {
        reference,
        reported,
        key: { reference: 'No', reported: 'No' },
        amount: { reference: 'Value', reported: 'Amount' },
        counts: {},
        evidence: [],
        overruled: [],
        amountVerified: true,
        warnings: [`the data does not say which is the reference: confirm that ${reference} is the one to check against`],
      },
      unused: ['Sheet2', 'Statement', 'Statement'],
      capabilities: { notConstructed: [] },
    });
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/w1/compositions')
        return reply(201, {
          composition: {
            compositionId: 'cmp_3',
            goal: 'reconcile',
            existing: [{ extensionId: 'ext_old', name: 'Fee reconciliation' }],
            candidates: [
              {
                digest: 'p1',
                from: 'pattern',
                problems: [],
                blueprint: {
                  id: 'fees.recon',
                  name: 'Fee reconciliation',
                  goal: 'reconcile fees',
                  ledger: { policy: { currency: 'INR', tolerance: 1 } },
                },
              },
              {
                digest: 'p2',
                from: 'variant',
                problems: [],
                blueprint: {
                  id: 'fees.recon.tolerance-10',
                  name: 'Fee reconciliation',
                  goal: 'reconcile fees',
                  ledger: { policy: { currency: 'INR', tolerance: 10 } },
                },
              },
              {
                digest: 'c1',
                from: 'constructed',
                problems: [],
                blueprint: { id: 'built.1', name: 'x' },
                construction: side('Register', 'Lines'),
              },
              {
                digest: 'c2',
                from: 'constructed',
                problems: [],
                blueprint: { id: 'built.2', name: 'y' },
                construction: side('Lines', 'Register'),
              },
            ],
          },
        });
      if (path === '/workspaces/w1/compositions/cmp_3/approve') {
        approveBody = JSON.parse(String(init?.body));
        return reply(201, { extension: { extensionId: 'ext_3' } });
      }
      return reply(404, { error: { code: 'XO_NOT_FOUND', message: 'no route' } });
    };
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <Compose workspaceId="w1" canManage onInstalled={(id) => (opened = id)} />
      </SessionProvider>,
    );
    await user.type(screen.getByLabelText('What should the workflow do?'), 'reconcile{enter}');
    expect(await screen.findByText('XO found 2 ways to do this.', { exact: false })).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(screen.getByText(/You already have/)).toHaveTextContent('You already have Fee reconciliation doing this.');
    await user.click(screen.getByRole('button', { name: 'Open Fee reconciliation' }));
    expect(opened).toBe('ext_old');

    const built = within(screen.getAllByRole('article')[1]!);
    expect(built.getByRole('group', { name: 'When the two disagree, which one is right?' })).toBeInTheDocument();
    // the which-is-right warning is answered by the choice, so nothing else needs checking
    expect(built.queryByText('Check first')).toBeNull();
    expect(built.getByText('3 files are not used')).toBeInTheDocument();
    expect(built.getByText('Sheet2 and 2 × Statement.')).toBeInTheDocument();
    const fees = within(screen.getByRole('article', { name: 'Fee reconciliation' }));
    await user.click(fees.getByLabelText(/When they differ by ₹10 or less/));
    await user.click(fees.getByRole('button', { name: 'Use this workflow' }));
    await expect.poll(() => approveBody).toEqual({ digest: 'p2', acceptUnscored: true });
  });
});
