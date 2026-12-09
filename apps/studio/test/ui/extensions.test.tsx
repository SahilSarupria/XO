/**
 * Phases 2.1–2.4 — workflow extensions in Studio: a goal becomes tested designs; approving one installs it; its dashboard, what waits
 * for a person, follow-ups and what XO suggests are shown, and a person acts on them.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ExtensionsPanel } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };

function fakeApi() {
  const calls: Call[] = [];
  let installed = false;
  let drafted = false;
  let sent = false;
  let sending: 'on' | 'off' = 'off';
  const draft = { draftId: 'drf_1', to: ['payments@northstar.example'], subject: 'Brokerage outstanding [XO-ABC123]', body: 'Dear team' };
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (path === '/workspaces/w1/extensions' && method === 'GET')
      return reply(200, {
        extensions: installed
          ? [
              {
                extensionId: 'ext_1',
                name: 'Brokerage reconciliation',
                goal: 'g',
                ledgerId: 'ldg_1',
                approvedAt: '2026-11-30T10:00:00Z',
                processed: [],
                unrouted: [],
              },
            ]
          : [],
      });
    if (path === '/workspaces/w1/compositions' && method === 'POST')
      return reply(201, {
        composition: {
          compositionId: 'cmp_1',
          goal: body.goal,
          modelUnavailable: 'model steps are off for this workspace, so only the packs’ patterns were offered',
          candidates: [
            {
              digest: 'sha256:a',
              from: 'pattern',
              blueprint: { id: 'p', name: 'Brokerage reconciliation' },
              problems: [],
              shadow: { correct: 15, falseMatches: 0, missed: 0, unrouted: [], eligible: true },
            },
            {
              digest: 'sha256:b',
              from: 'variant',
              blueprint: { id: 'p.t', name: 'Brokerage reconciliation' },
              problems: [],
              shadow: { correct: 15, falseMatches: 1, missed: 0, unrouted: [], eligible: false },
            },
          ],
        },
      });
    if (path === '/workspaces/w1/compositions/cmp_1/approve') {
      installed = true;
      return reply(201, { extension: { extensionId: 'ext_1' } });
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/dashboard')
      return reply(200, {
        version: 1,
        title: 'Brokerage receivable',
        currency: 'INR',
        roles: [
          { role: 'accounts', title: 'Day to day' },
          { role: 'owner', title: 'Overview' },
        ],
        asOf: '2026-11-30',
        view: {
          role: 'accounts',
          title: 'Day to day',
          tiles: [
            { kind: 'metric', title: 'Overdue', value: 90894.51, format: 'money', itemIds: ['a', 'b'], dataset: 'items' },
            {
              kind: 'table',
              title: 'Overdue, oldest first',
              columns: [{ field: 'reference', label: 'Reference', type: 'text' }],
              rows: [{ id: 'a', reference: 'NSG/2026/1025' }],
              total: 1,
              dataset: 'items',
            },
          ],
        },
      });
    if (path === '/workspaces/w1/ledgers/ldg_1' && method === 'GET')
      return reply(200, {
        exceptions: [
          {
            id: 'no_reference:r1',
            kind: 'no_reference',
            receivedId: 'r1',
            detail: 'the receipt quotes no reference; a person decides what it pays',
            suggestions: [{ why: 'the only combination that adds up', allocations: [{ expectedId: 'exp:X', amount: 900 }] }],
          },
        ],
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/decisions') return reply(200, {});
    if (path === '/workspaces/w1/ledgers/ldg_1/evidence')
      return reply(200, {
        items: [
          {
            id: 'a',
            side: 'expected',
            reference: 'NSG/2026/1025',
            party: 'Northstar General Insurance',
            amount: 45000,
            outstanding: 45000,
            status: 'overdue',
            because: 'nothing received; due 2026-11-01, 29 days ago',
            evidence: [{ sourceId: 's1', document: 'Policy register.csv', where: 'table:policies:4', quote: 'NSG/2026/1025' }],
          },
        ],
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/cases')
      return reply(200, {
        cases: [
          {
            caseId: 'case_1',
            party: 'Northstar General Insurance',
            status: sent ? 'awaiting_reply' : drafted ? 'awaiting_approval' : 'needs_chaser',
            next: 'draft a chaser',
            outstanding: 18000,
            chasersSent: sent ? 1 : 0,
            drafts: drafted ? [draft] : [],
            awaitingApproval: drafted && !sent ? ['drf_1'] : [],
            inDoubt: [],
          },
        ],
        sending: { state: sending },
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/cases/case_1/chasers') {
      drafted = true;
      return reply(201, { draft });
    }
    if (path === '/workspaces/w1/credentials' && method === 'GET')
      return reply(200, {
        credentials: [
          {
            credentialId: 'crd_' + 'a'.repeat(24),
            kind: 'oauth',
            provider: 'microsoft',
            accountLabel: 'accounts@sahyog.example',
            capabilities: ['message.send'],
            scopes: [],
            state: 'active',
          },
        ],
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/sending' && method === 'PUT') {
      sending = body.state;
      return reply(200, { sending: { state: sending } });
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/chasers/send' && method === 'POST') {
      if (sending !== 'on') return reply(412, { error: { code: 'XO_PRECONDITION_FAILED', message: 'sending is off' } });
      sent = true;
      return reply(200, { outcomes: [{ draftId: 'drf_1', outcome: 'sent', messageId: '<x@sahyog.example>' }], cases: [] });
    }
    if (path === '/workspaces/w1/ledgers/ldg_1/suggestions')
      return reply(200, {
        suggestions: [
          {
            id: 'sug_1',
            kind: 'manual_documents_hold_up_matching',
            title: 'Fetch each brokerage statement when its payment arrives',
            action: 'Fetch the statement the day its payment arrives.',
            evidence: ['10 payments could only be matched once a brokerage statement fetched by hand arrived, on average 3.8 days after.'],
            saving: { minutesPerMonth: 9, basis: '5 payments a month × 3 minutes' },
            status: 'proposed',
          },
        ],
      });
    if (path === '/workspaces/w1/ledgers/ldg_1/suggestions/sug_1/decision') return reply(200, {});
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

describe('workflow extensions (Phases 2.1–2.4)', () => {
  it('a goal becomes tested designs; one with a wrong match cannot be used; approving installs it and opens it', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={api.fetch} onSignOut={() => undefined}>
        <ExtensionsPanel workspaceId="w1" canManage />
      </SessionProvider>,
    );
    await user.type(await screen.findByLabelText('What should the workflow do?'), 'now i wanna create a brokerage reconciliation workflow');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    const designs = within(await screen.findByLabelText('Designs XO found'));
    expect(designs.getByText(/On a month you checked by hand: 15 matched correctly, 0 wrongly, 0 missed/)).toBeInTheDocument();
    expect(designs.getByText('It matched something wrongly, so it cannot be used.')).toBeInTheDocument();
    expect(designs.getAllByRole('button', { name: 'Use this workflow' })).toHaveLength(1);
    expect(designs.getByText(/model steps are off/i)).toBeInTheDocument();
    await user.click(designs.getByRole('button', { name: 'Use this workflow' }));
    await waitFor(() =>
      expect(api.calls.some((c) => c.path.endsWith('/approve') && (c.body as { digest: string }).digest === 'sha256:a')).toBe(true),
    );

    // the installed extension opens: dashboard, what waits, follow-ups, suggestions
    const dash = within(await screen.findByRole('region', { name: 'Dashboard' }));
    expect(await dash.findByText('₹90,894.51')).toBeInTheDocument();
    // every number opens the items and documents behind it
    await user.click(dash.getByRole('button', { name: 'from 2 items' }));
    const ev = within(await screen.findByRole('region', { name: 'Evidence: Overdue' }));
    expect(await ev.findByText('nothing received; due 2026-11-01, 29 days ago')).toBeInTheDocument();
    expect(ev.getByText(/Policy register\.csv \(table:policies:4\)/)).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith('/evidence'))?.body).toEqual({ ids: ['a', 'b'] });
    await user.click(ev.getByRole('button', { name: 'Close' }));
    expect(dash.getByText('NSG/2026/1025')).toBeInTheDocument();
    // the workflow's page is in tabs: what waits for a person, the follow-ups, and its setup
    await user.click(screen.getByRole('tab', { name: /^Needs you/ }));
    await user.click(await screen.findByRole('button', { name: 'Accept XO’s suggestion' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/decisions'))?.body).toMatchObject({ kind: 'match', receivedId: 'r1' }),
    );
    await user.click(screen.getByRole('tab', { name: /^Letters and chasers/ }));
    await user.click(await screen.findByRole('button', { name: 'Draft a chaser' }));
    const toApprove = within(await screen.findByLabelText('Chasers to approve'));
    expect(toApprove.getByText('To payments@northstar.example')).toBeInTheDocument();
    // shadow: nothing can be sent until someone starts sending
    expect(toApprove.getByRole('button', { name: 'Sending is off' })).toBeDisabled();
    await user.click(await screen.findByRole('button', { name: 'Start sending' }));
    await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/sending'))?.body).toMatchObject({ state: 'on' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Approve the chaser to Northstar General Insurance' }));
    await user.click(await screen.findByRole('button', { name: 'Send 1 approved' }));
    expect(await screen.findByText('Sent.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith('/chasers/send'))?.body).toEqual({ drafts: [{ caseId: 'case_1', draftId: 'drf_1' }] });
    await user.click(await screen.findByRole('button', { name: 'Stop sending' }));
    await waitFor(() => expect(api.calls.filter((c) => c.path.endsWith('/sending')).at(-1)?.body).toEqual({ state: 'off' }));
    await user.click(screen.getByRole('tab', { name: 'Setup' }));
    expect(await screen.findByText('Fetch each brokerage statement when its payment arrives')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Adopt' }));
    await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/sug_1/decision'))?.body).toEqual({ decision: 'adopt' }));
  });

  it('a person who cannot manage the workspace sees the designs but cannot approve one', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={api.fetch} onSignOut={() => undefined}>
        <ExtensionsPanel workspaceId="w1" canManage={false} />
      </SessionProvider>,
    );
    await user.type(await screen.findByLabelText('What should the workflow do?'), 'reconcile brokerage');
    await user.click(screen.getByRole('button', { name: 'Find a way' }));
    expect(await screen.findByText('Someone who manages this workspace chooses the design.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this workflow' })).toBeNull();
  });
});
