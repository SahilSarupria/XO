/**
 * Brokerage reconciliation vertical (ADR 0079) in Studio: an incomplete run is said to be incomplete before any number; XO's question
 * about a document shows its proposals with evidence and the column each would read; a person confirms one, then the relationship;
 * a zero over partial coverage is never shown as a zero.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExtensionsPanel } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };

const coverage = (status: string, headline: string, gaps: unknown[] = []) => ({ status, headline, received: 3, gaps });

function fakeApi() {
  const calls: Call[] = [];
  let answered = false;
  let related = false;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const detail = () => ({
    extension: {
      extensionId: 'ext_1',
      name: 'Statements against the register',
      coverage: answered
        ? coverage(
            'incomplete',
            'All 3 documents read; Reconciled 0 of 4 records: a person has not yet confirmed how these records and the register relate.',
          )
        : coverage('incomplete', '1 of 3 documents fully understood; 2 need a person. Results are incomplete.', [
            {
              sourceId: 's2',
              kind: 'awaiting_confirmation',
              why: 'No rule placed it.',
              next: 'Confirm or change what XO proposes for it.',
            },
            {
              sourceId: 's3',
              kind: 'unreadable',
              why: 'It has no text XO can read.',
              next: 'Supply it in a format XO can open, or set it aside.',
            },
          ]),
      questions: answered
        ? []
        : [
            {
              sourceId: 's2',
              filename: 'export_apr.xlsx',
              kind: 'role',
              why: 'No rule placed it: it has a table with 4 records. Here is what it could be, best first.',
              proposals: [
                {
                  schemaId: 'p.lines',
                  label: 'Statement lines',
                  score: 0.81,
                  strength: 'strong',
                  evidence: ['a table with record number (“REC_NO”, by alias)'],
                  missing: [],
                  tables: [
                    {
                      table: 'lines',
                      columns: [
                        { column: 'record_number', label: 'Record number', required: true, proposed: { header: 'REC_NO', tier: 'alias' } },
                        { column: 'amount', label: 'Amount', required: true, proposed: { header: 'TOTAL_AMT', tier: 'words' } },
                      ],
                    },
                  ],
                },
                { schemaId: 'p.receipt', label: 'Receipt', score: 0.4, strength: 'weak', evidence: [], missing: ['Paid on'], tables: [] },
              ],
            },
          ],
      placedAs: { s1: { schemaId: 'p.register', how: 'layout' } },
      reconciliation: related
        ? {
            relationship: { status: 'confirmed', referenceColumn: 'record_number', reportedColumn: 'record_number' },
            coverageLabel: 'Reconciled 3 of 4 reported records; 1 ambiguous, held for a person.',
            counts: { matched: 2, underpaid: 1, ambiguous: 1 },
            documents: {},
            records: {},
          }
        : {
            relationship: {
              status: 'awaiting_confirmation',
              proposals: [
                {
                  referenceColumn: 'record_number',
                  reportedColumn: 'record_number',
                  matched: 3,
                  onlyInReference: 1,
                  onlyInReported: 1,
                  ambiguous: 1,
                },
              ],
            },
            coverageLabel: 'Reconciled 0 of 4 records: a person has not yet confirmed how these records and the register relate.',
            request: '1 of 2 reported documents have no reference data. Supply the register covering: Other Co.',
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
            processed: ['s1', 's2', 's3'],
            unrouted: ['s2'],
            coverage: coverage('incomplete', '1 of 3 documents fully understood; 2 need a person. Results are incomplete.'),
          },
        ],
      });
    if (path === '/workspaces/w1/extensions/ext_1' && method === 'GET') return reply(200, detail());
    if (path === '/workspaces/w1/extensions/ext_1/questions/s2' && method === 'POST') {
      answered = true;
      return reply(200, detail());
    }
    if (path === '/workspaces/w1/extensions/ext_1/relationship' && method === 'POST') {
      related = true;
      return reply(200, detail());
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/dashboard')
      return reply(200, {
        version: 1,
        title: 'Ledger',
        currency: 'INR',
        roles: [{ role: 'owner', title: 'Overview' }],
        asOf: '2026-12-06',
        view: {
          role: 'owner',
          title: 'Overview',
          tiles: [{ kind: 'metric', title: 'Received', value: 0, format: 'money', itemIds: [], dataset: 'items' }],
        },
        coverage: coverage('incomplete', '1 of 3 documents fully understood; 2 need a person. Results are incomplete.'),
      });
    if (path === '/workspaces/w1/ledgers/ldg_1' && method === 'GET') return reply(200, { exceptions: [] });
    if (path === '/workspaces/w1/ledgers/ldg_1/cases') return reply(200, { cases: [], sending: { state: 'off' } });
    if (path === '/workspaces/w1/ledgers/ldg_1/suggestions') return reply(200, { suggestions: [] });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

describe('what XO understood', () => {
  it('says incomplete before any number, asks with evidence, takes an answer, then the relationship', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={api.fetch} onSignOut={() => undefined}>
        <ExtensionsPanel workspaceId="w1" canManage={false} />
      </SessionProvider>,
    );
    expect(await screen.findByText('Incomplete')).toBeInTheDocument();
    expect(screen.getByText(/1 of 3 documents fully understood; 2 need a person/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open Statements against the register' }));

    // the dashboard's zero over a partial intake is not shown as ₹0
    await user.click(await screen.findByRole('tab', { name: 'Payments' }));
    const dash = within(await screen.findByRole('region', { name: 'Dashboard' }));
    expect(await dash.findByText('— nothing recorded yet')).toBeInTheDocument();
    expect(dash.queryByText('₹0')).not.toBeInTheDocument();

    // the gaps, why, and what to do next
    await user.click(screen.getByRole('tab', { name: /^Needs you/ }));
    const missing = within((await screen.findAllByRole('list', { name: 'What is missing' }))[0]!);
    expect(missing.getByText(/Could not be opened/)).toBeInTheDocument();
    expect(missing.getByText(/Supply it in a format XO can open/)).toBeInTheDocument();
    expect(screen.getByText(/1 document was placed by a layout a person confirmed before/)).toBeInTheDocument();

    // the question: proposals best first, evidence, and the column each would read
    const q = within(await screen.findByRole('article', { name: 'export_apr.xlsx' }));
    expect(q.getByText('Strong match')).toBeInTheDocument();
    expect(q.getByText('a table with record number (“REC_NO”, by alias)')).toBeInTheDocument();
    expect(q.getByText('“TOTAL_AMT” (similar words)')).toBeInTheDocument();
    expect(q.getByText('It would still need: Paid on.')).toBeInTheDocument();
    await user.click(q.getByRole('button', { name: 'Yes, it is this: Statement lines' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/questions/s2'))?.body).toEqual({ decision: 'confirm', schemaId: 'p.lines' }),
    );
    await waitFor(() => expect(screen.queryByRole('article', { name: 'export_apr.xlsx' })).not.toBeInTheDocument());

    // the relationship, with its counts, then results labelled with their coverage
    const rel = within(screen.getByLabelText('How the data relates'));
    expect(rel.getByText(/record number in both\s*: 3 shared/)).toBeInTheDocument();
    expect(rel.getByText(/1 only in .+, 1 only in .+, 1 appear more than once/)).toBeInTheDocument();
    expect(screen.getByText(/Needed:/)).toBeInTheDocument();
    await user.click(rel.getByRole('button', { name: 'Confirm this' }));
    await user.click(screen.getByRole('tab', { name: 'Records' }));
    expect(await screen.findByText('Reconciled 3 of 4 reported records; 1 ambiguous, held for a person.')).toBeInTheDocument();
    const results = within(screen.getByRole('list', { name: 'Results' }));
    expect(results.getByText('Less than expected')).toBeInTheDocument();
    expect(results.getByText('Held: appears more than once')).toBeInTheDocument();
  });
});
