/**
 * The screens a person needs to run the whole workflow from Studio, with no terminal: choosing a document's columns themselves,
 * checking each result against its document and row, forgetting a remembered layout, and setting who chasers go to.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExtensionsPanel } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const coverage = (status: string, headline: string) => ({ status, headline, received: 2, gaps: [] });

function fakeApi() {
  const calls: Call[] = [];
  let answered = false;
  let forgotten = false;
  let followUp: unknown = null;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const detail = () => ({
    extension: {
      extensionId: 'ext_1',
      name: 'Statements against the register',
      coverage: coverage('incomplete', '1 of 2 documents fully understood; 1 needs a person. Results are incomplete.'),
      questions: answered
        ? []
        : [
            {
              sourceId: 's2',
              filename: 'odd_layout.xlsx',
              kind: 'role',
              why: 'No rule placed it: it has a table with 3 records.',
              documentTables: [{ headers: ['Ref', 'Gross', 'Net Credit', 'Remarks'], records: 3 }],
              proposals: [
                {
                  schemaId: 'p.lines',
                  label: 'Statement lines',
                  score: 0.6,
                  strength: 'weak',
                  evidence: ['a table with record number (“Ref”, similar words)'],
                  missing: ['Amount'],
                  tables: [
                    {
                      table: 'lines',
                      documentTable: 0,
                      columns: [
                        { column: 'record_number', label: 'Record number', required: true, proposed: { header: 'Ref', tier: 'words' } },
                        { column: 'amount', label: 'Amount', required: true, alternatives: [] },
                        { column: 'note', label: 'Note', required: false, alternatives: [] },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
      placedAs: {},
      reconciliation: {
        relationship: { status: 'confirmed', referenceColumn: 'record_number', reportedColumn: 'record_number' },
        coverageLabel: 'Reconciled 2 of 2 reported records.',
        counts: { matched: 1, underpaid: 1 },
        documents: {},
        records: {},
      },
    },
  });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (path === '/workspaces/w1/extensions' && method === 'GET')
      return reply(200, {
        extensions: [
          {
            extensionId: 'ext_1',
            name: 'Statements against the register',
            goal: 'g',
            ledgerId: 'ldg_1',
            approvedAt: '2026-12-01T10:00:00Z',
            processed: ['s1', 's2'],
            unrouted: ['s2'],
            coverage: coverage('incomplete', '1 of 2 documents fully understood; 1 needs a person. Results are incomplete.'),
          },
        ],
      });
    if (path === '/workspaces/w1/extensions/ext_1' && method === 'GET') return reply(200, detail());
    if (path === '/workspaces/w1/extensions/ext_1/questions/s2' && method === 'POST') {
      answered = true;
      return reply(200, detail());
    }
    if (path === '/workspaces/w1/extensions/ext_1/results')
      return reply(200, {
        coverage: coverage('complete', 'All read'),
        reconciliation: {
          counts: { matched: 1, underpaid: 1 },
          totals: { expected: 30000, reported: 29000, difference: -1000 },
          results: [
            {
              key: 'R-1',
              category: 'matched',
              expected: 10000,
              reported: 10000,
              difference: 0,
              reference: [{ sourceId: 's1', row: 1 }],
              reportedRows: [{ sourceId: 's2', row: 1 }],
            },
            {
              key: 'R-2',
              category: 'underpaid',
              expected: 20000,
              reported: 19000,
              difference: -1000,
              reference: [{ sourceId: 's1', row: 2 }],
              reportedRows: [{ sourceId: 's2', row: 2 }],
            },
          ],
        },
      });
    if (path === '/workspaces/w1/sources')
      return reply(200, {
        sources: [
          {
            sourceId: 's1',
            originalFilename: 'register.xlsx',
            mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            byteSize: 1,
            digestSha256: 'a'.repeat(64),
            createdAt: '2026-12-01T10:00:00Z',
          },
          {
            sourceId: 's2',
            originalFilename: 'odd_layout.xlsx',
            mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            byteSize: 1,
            digestSha256: 'b'.repeat(64),
            createdAt: '2026-12-01T10:00:00Z',
          },
        ],
      });
    if (path === '/workspaces/w1/understanding/layouts')
      return reply(200, {
        layouts: forgotten
          ? []
          : [
              {
                claimId: 'clm_1',
                text: 'Documents laid out like register.xlsx are read as Policy register.',
                recordedAt: '2026-12-02T10:00:00Z',
                layout: {
                  fingerprint: { id: 'f1', keys: ['policy no', 'premium', 'brokerage'] },
                  schemaId: 'p.register',
                  schemaVersion: 1,
                  columnMaps: {},
                },
              },
            ],
      });
    if (path === '/workspaces/w1/understanding/layouts/clm_1/forget' && method === 'POST') {
      forgotten = true;
      return reply(200, { forgotten: 'clm_1', changeSetId: 'cs_1' });
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/dashboard')
      return reply(200, {
        version: 1,
        title: 'Ledger',
        currency: 'INR',
        roles: [{ role: 'owner', title: 'Overview' }],
        asOf: '2026-12-06',
        view: { role: 'owner', title: 'Overview', tiles: [] },
        coverage: coverage('complete', 'All read'),
      });
    if (path === '/workspaces/w1/ledgers/ldg_1' && method === 'GET') return reply(200, { exceptions: [] });
    if (path === '/workspaces/w1/ledgers/ldg_1/cases')
      return reply(200, {
        cases: [
          {
            caseId: 'cse_1',
            party: 'Acme Insurance',
            status: 'needs_person',
            next: 'no address is set for Acme Insurance; a person has to follow this up',
            items: ['R-2'],
            outstanding: 1000,
            chasersSent: 0,
            drafts: [],
          },
        ],
        sending: { state: 'off' },
        followUp,
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/follow-up' && method === 'PUT') {
      followUp = (body as { followUp: unknown }).followUp;
      return reply(200, { followUp });
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/suggestions') return reply(200, { suggestions: [] });
    if (path === '/workspaces/w1/constructed-workflows') return reply(200, { workflows: [] });
    if (path === '/workspaces/w1/credentials') return reply(200, { credentials: [] });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

async function openLedger() {
  const api = fakeApi();
  const user = userEvent.setup();
  render(
    <SessionProvider apiKey="k" fetchImpl={api.fetch} onSignOut={() => undefined}>
      <ExtensionsPanel workspaceId="w1" canManage />
    </SessionProvider>,
  );
  await user.click(await screen.findByRole('button', { name: 'Open Statements against the register' }));
  return { api, user };
}

/** A workflow's page is in tabs: open one by the start of its name (its count, if any, follows). */
const openTab = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole('tab', { name: new RegExp(`^${name}`) }));

describe('the screens for running the whole workflow from Studio', () => {
  it('a person chooses a document’s columns from its own headers when XO could not find one', async () => {
    const { api, user } = await openLedger();
    await openTab(user, 'Needs you');
    const q = within(await screen.findByRole('article', { name: 'odd_layout.xlsx' }));
    // XO cannot confirm a role with a required column missing; the person can say where it is
    expect(q.getByRole('button', { name: 'Yes, it is this: Statement lines' })).toBeDisabled();
    expect(q.getByText(/Choose the columns yourself to say where they are/)).toBeInTheDocument();
    await user.click(q.getByRole('button', { name: 'Choose the columns myself' }));
    const use = q.getByRole('button', { name: 'Use these columns: Statement lines' });
    expect(use).toBeDisabled();
    expect(q.getByText('Still to choose: Amount.')).toBeInTheDocument();
    // only the document's own headers are offered
    const amount = q.getByRole('combobox', { name: 'Column for Amount' });
    expect(
      within(amount)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Choose a column', 'Ref', 'Gross', 'Net Credit', 'Remarks']);
    await user.selectOptions(amount, 'Net Credit');
    await user.selectOptions(q.getByRole('combobox', { name: 'Column for Note' }), 'Remarks');
    await user.click(use);
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/questions/s2'))?.body).toEqual({
        decision: 'confirm',
        schemaId: 'p.lines',
        columnMaps: { lines: { record_number: 'Ref', amount: 'Net Credit', note: 'Remarks' } },
      }),
    );
  });

  it('each result can be checked against its document and row, by category', async () => {
    const { user } = await openLedger();
    await openTab(user, 'Records');
    await user.click(await screen.findByRole('button', { name: 'Check each result' }));
    const list = within(await screen.findByLabelText('Each result'));
    expect(await list.findByText('register.xlsx, row 2')).toBeInTheDocument();
    expect(list.getByText('odd_layout.xlsx, row 2')).toBeInTheDocument();
    expect(list.getByText('-10.00')).toBeInTheDocument();
    await user.selectOptions(list.getByRole('combobox', { name: 'Which results' }), 'underpaid');
    expect(list.queryByText('R-1')).not.toBeInTheDocument();
    expect(list.getByText('R-2')).toBeInTheDocument();
  });

  it('a remembered layout is listed and can be forgotten, with a reason', async () => {
    const { api, user } = await openLedger();
    await openTab(user, 'Setup');
    const layouts = within(await screen.findByRole('region', { name: 'Layouts XO remembers' }));
    expect(layouts.getByText('Documents laid out like register.xlsx are read as Policy register.')).toBeInTheDocument();
    await user.click(layouts.getByRole('button', { name: 'Forget…' }));
    expect(layouts.getByRole('button', { name: 'Forget this layout' })).toBeDisabled();
    await user.type(layouts.getByLabelText('Why forget it?'), 'blind test');
    await user.click(layouts.getByRole('button', { name: 'Forget this layout' }));
    await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/forget'))?.body).toEqual({ reason: 'blind test' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Layouts XO remembers' })).not.toBeInTheDocument());
  });

  it('who chasers go to is set per party, with what they say; nothing is sent', async () => {
    const { api, user } = await openLedger();
    await openTab(user, 'Letters and chasers');
    const who = within(await screen.findByLabelText('Who chasers go to'));
    expect(await who.findByText(/Follow-up is not set up yet/)).toBeInTheDocument();
    await user.click(who.getByRole('button', { name: 'Who chasers go to and what they say' }));
    await user.type(who.getByLabelText('Addresses for Acme Insurance'), 'me@own.example');
    await user.click(who.getByRole('button', { name: 'Save follow-up' }));
    await waitFor(() => {
      const put = api.calls.find((c) => c.method === 'PUT' && c.path.endsWith('/follow-up'))?.body as {
        followUp: { contacts: unknown; subject: string; chaseAfterDaysOverdue: number };
      };
      expect(put.followUp.contacts).toEqual({ 'Acme Insurance': ['me@own.example'] });
      expect(put.followUp.subject).toBe('Outstanding: {count} items, {currency} {total}');
      expect(put.followUp.chaseAfterDaysOverdue).toBe(0);
    });
    expect(api.calls.some((c) => c.path.includes('/chasers'))).toBe(false);
    // with no account to send from, the follow-ups offer to connect one there
    expect(within(screen.getByLabelText('Sending')).getByText('No email account is connected yet.')).toBeInTheDocument();
  });
});
