/**
 * G16 in Studio: a workflow that reconciles two relationships shows each under its own name, asks for each to be confirmed on its
 * own (the request names the relationship), says what a run read and reused, and lists each relationship's own records.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExtensionsPanel } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';
import { parseResults } from '../../src/platform/wire-understanding';

type Call = { method: string; path: string; body?: unknown };
const PREMIUM = 'Premium on the statements against the register';
const coverage = (status: string, headline: string) => ({ status, headline, received: 2, gaps: [] });
const party = (name: string, differences: unknown[]) => ({
  party: name,
  documents: [{ sourceId: 's2', filename: 'statement_apr.xlsx' }],
  reconciled: true,
  records: 4,
  reportedTotal: 700000,
  matched: 3,
  differences,
  disputed: 0,
  shortTotal: 40000,
  overTotal: 0,
});
const result = (key: string, category: string, expected: number, reported: number) => ({
  key,
  category,
  expected,
  reported,
  reference: [{ sourceId: 's1', row: 4 }],
  reportedRows: [{ sourceId: 's2', row: 2 }],
});

function fakeApi() {
  const calls: Call[] = [];
  let premiumConfirmed = false;
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const main = {
    relationship: { status: 'confirmed', referenceColumn: 'policy_number', reportedColumn: 'policy_number' },
    coverageLabel: 'Reconciled 4 of 4 reported records. Amounts must agree exactly after rounding to the paisa/cent.',
    counts: { matched: 3, underpaid: 1 },
    documents: {},
    records: { reported: 4, reconciled: 4 },
    referenceName: 'the policy register',
    reportedName: 'the brokerage statement',
    parties: [
      party('National Insurance', [
        { key: 'P2', reference: 'P/2', category: 'underpaid', expected: 20000, reported: 19000, why: { sentence: 'Short by 10.00' } },
      ]),
    ],
    sinceLast: {
      documents: { read: 1, reused: 1, removed: 0 },
      records: { new: 0, changed: 1, unchanged: 3, gone: 0 },
      sentence: 'Since the last run: 1 document read, 1 document reused unread; 0 records new, 1 changed, 0 gone, 3 unchanged.',
    },
  };
  const also = () =>
    premiumConfirmed
      ? {
          relationshipId: 'premium',
          relationshipName: PREMIUM,
          relationship: { status: 'confirmed', referenceColumn: 'policy_number', reportedColumn: 'policy_number' },
          coverageLabel: 'Reconciled 4 of 4 reported records.',
          counts: { matched: 3, underpaid: 1 },
          documents: {},
          records: { reported: 4, reconciled: 4 },
          referenceName: 'the policy register',
          reportedName: 'the insurer’s statement',
          parties: [
            party('National Insurance', [
              {
                key: 'P4',
                reference: 'P/4',
                category: 'underpaid',
                expected: 400000,
                reported: 360000,
                why: { sentence: 'Short by 400.00' },
              },
            ]),
          ],
        }
      : {
          relationshipId: 'premium',
          relationshipName: PREMIUM,
          relationship: {
            status: 'awaiting_confirmation',
            proposals: [
              {
                referenceColumn: 'policy_number',
                reportedColumn: 'policy_number',
                matched: 4,
                onlyInReference: 1,
                onlyInReported: 0,
                ambiguous: 0,
              },
            ],
          },
          coverageLabel: 'Reconciled 0 of 4 records: a person has not yet confirmed how these records and the policy register relate.',
          documents: {},
          records: { reported: 4, reconciled: 0 },
          referenceName: 'the policy register',
          reportedName: 'the insurer’s statement',
        };
  const detail = () => ({
    extension: {
      extensionId: 'ext_1',
      name: 'Brokerage and premium',
      coverage: premiumConfirmed
        ? coverage('complete', 'All 2 documents read and reconciled.')
        : coverage('incomplete', `All 2 documents read; ${PREMIUM}: Reconciled 0 of 4 records`),
      questions: [],
      placedAs: { s1: { schemaId: 'p.register', how: 'person' }, s2: { schemaId: 'p.lines', how: 'person' } },
      relationships: [{ id: 'main' }, { id: 'premium', name: PREMIUM }],
      reconciliation: main,
      alsoReconciliations: [also()],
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
            name: 'Brokerage and premium',
            goal: 'g',
            ledgerId: 'ldg_1',
            approvedAt: '2026-12-01T10:00:00Z',
            processed: ['s1', 's2'],
            unrouted: [],
            coverage: detail().extension.coverage,
          },
        ],
      });
    if (path === '/workspaces/w1/extensions/ext_1' && method === 'GET') return reply(200, detail());
    if (path === '/workspaces/w1/extensions/ext_1/relationship' && method === 'POST') {
      premiumConfirmed = true;
      return reply(200, detail());
    }
    if (path === '/workspaces/w1/extensions/ext_1/results')
      return reply(200, {
        coverage: detail().extension.coverage,
        reconciliation: { ...main, result: { results: [result('P2', 'underpaid', 20000, 19000)] } },
        alsoReconciliations: [{ ...also(), result: { results: [result('P4', 'underpaid', 400000, 360000)] } }],
      });
    if (path === '/workspaces/w1/sources') return reply(200, { sources: [] });
    if (path === '/workspaces/w1/ledgers/ldg_1/cases') return reply(200, { cases: [], sending: { state: 'off' } });
    if (path === '/workspaces/w1/ledgers/ldg_1' && method === 'GET') return reply(200, { exceptions: [] });
    if (path === '/workspaces/w1/ledgers/ldg_1/suggestions') return reply(200, { suggestions: [] });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

describe('two relationships in one workflow (G16)', () => {
  it('reads each relationship’s own records from the results, the first’s by default', () => {
    const body = {
      reconciliation: { result: { results: [result('P2', 'underpaid', 1, 2)] } },
      alsoReconciliations: [{ relationshipId: 'premium', result: { results: [result('P4', 'matched', 3, 3)] } }],
    };
    expect(parseResults(body).map((r) => r.key)).toEqual(['P2']);
    expect(parseResults(body, 'premium').map((r) => [r.key, r.category])).toEqual([['P4', 'matched']]);
    expect(parseResults(body, 'other')).toEqual([]);
  });

  it('asks for each relationship on its own, then shows each one’s records under its name', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={api.fetch} onSignOut={() => undefined}>
        <ExtensionsPanel workspaceId="w1" canManage={false} />
      </SessionProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Open Brokerage and premium' }));
    await user.click(await screen.findByRole('tab', { name: /^Needs you/ }));
    // only the premium relationship waits, under its own name; the first is not asked about again
    const rel = within(await screen.findByRole('region', { name: `${PREMIUM}: How the data relates` }));
    expect(rel.getByText(/policy number in both\s*: 4 shared/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'How the data relates' })).not.toBeInTheDocument();
    await user.click(rel.getByRole('button', { name: 'Confirm this' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/relationship'))?.body).toEqual({
        decision: 'confirm',
        referenceColumn: 'policy_number',
        reportedColumn: 'policy_number',
        relationship: 'premium',
      }),
    );

    // each relationship's records under its own name, with what the run read and reused
    await user.click(screen.getByRole('tab', { name: 'Records' }));
    const premium = within(await screen.findByRole('region', { name: PREMIUM }));
    expect(premium.getByText('Reconciled 4 of 4 reported records.')).toBeInTheDocument();
    expect(screen.getByText(/Since the last run: 1 document read, 1 document reused unread/)).toBeInTheDocument();
    await user.click(premium.getByRole('button', { name: 'Check each result' }));
    expect(await premium.findByText('P4')).toBeInTheDocument();
    expect(premium.queryByText('P2')).not.toBeInTheDocument();
  });
});
