/**
 * A desk's ledger in Studio: a person decides on a follow-up case (resolve, escalate, link a reply, report a wrong email), settles a
 * chaser whose send is in doubt, opens cases, reopens one, matches again, restores an earlier dashboard, sees how the desk is going,
 * and decides on a document the workflow could not record.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DeskProgress } from '../../src/ui/DeskProgress';
import { NeedsPanel } from '../../src/ui/ExtensionSections';
import { LedgerView } from '../../src/ui/ExtensionsPanel';
import { SessionProvider } from '../../src/ui/session';
import { parseExtensionDetail } from '../../src/platform/wire-understanding';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const extension = {
  extensionId: 'ext_1',
  name: 'Receivables',
  goal: 'g',
  ledgerId: 'ldg_1',
  approvedAt: '2026-11-30T10:00:00Z',
  unrouted: 0,
};

function deskApi() {
  const calls: Call[] = [];
  let resolved = false;
  let dashVersion = 2;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: `${path}${url.search}`, body });
    const L = '/workspaces/w1/ledgers/ldg_1';
    if (path === `${L}/dashboard`)
      return reply(200, {
        version: dashVersion,
        title: 'Receivables',
        currency: 'INR',
        roles: [{ role: 'accounts', title: 'Day to day' }],
        asOf: '2026-12-13',
        view: { role: 'accounts', title: 'Day to day', tiles: [] },
      });
    if (path === `${L}/dashboard/versions`)
      return reply(200, {
        versions: Array.from({ length: dashVersion }, (_, i) => ({
          version: i + 1,
          title: 'Receivables',
          views: [],
          at: `2026-12-0${i + 1}T10:00:00Z`,
          by: 'idn_a',
          how: i === 0 ? 'generated' : 'asked',
        })),
        catalogue: {},
      });
    if (path === `${L}/dashboard/restore` && method === 'POST') {
      dashVersion += 1;
      return reply(200, { version: dashVersion });
    }
    if (path === L && method === 'GET')
      return reply(200, {
        exceptions: [{ id: 'exc_1', kind: 'unmatched_received', detail: 'A credit of 2,500 quotes no reference', receivedId: 'rcv_9' }],
      });
    if (path === `${L}/match` && method === 'POST') return reply(200, { matched: 2, exceptions: 0 });
    if (path === `${L}/suggestions`) return reply(200, { suggestions: [] });
    if (path === '/workspaces/w1/credentials') return reply(200, { credentials: [] });
    if (path === `${L}/cases`)
      return reply(200, {
        cases: [
          {
            caseId: 'case_1',
            party: 'Northstar',
            status: resolved ? 'resolved' : 'awaiting_reply',
            next: resolved ? 'resolved by a person' : 'wait for their reply',
            outstanding: 18000,
            chasersSent: 1,
            drafts: [
              { draftId: 'drf_1', to: ['ap@northstar.example'], subject: 'Outstanding [XO-ABC123]', body: 'Dear team' },
              { draftId: 'drf_2', to: ['ap@northstar.example'], subject: 'Outstanding again [XO-ABC123]', body: 'Dear team' },
            ],
            awaitingApproval: [],
            inDoubt: resolved ? [] : ['drf_2'],
            lastReply: { type: 'reply.linked', intent: 'will_pay' },
          },
        ],
        sending: { state: 'on', credentialId: 'crd_1' },
        followUp: { contacts: {}, subject: 's', body: 'b', escalateTo: 'the finance manager' },
      });
    if (path === `${L}/cases/open` && method === 'POST') return reply(200, { changes: 3, cases: [] });
    if (path === `${L}/cases/case_1/decisions` && method === 'POST') {
      if (body.kind === 'resolve') resolved = true;
      if (body.kind === 'reopen') resolved = false;
      return reply(200, { cases: [] });
    }
    if (path === `${L}/cases/case_1/chasers/drf_2/not-sent` && method === 'POST') return reply(200, { cases: [] });
    if (path === `${L}/cases/case_1/chasers/drf_2/sent` && method === 'POST') return reply(200, { cases: [] });
    if (path === `${L}/replies` && method === 'POST')
      return reply(200, { linked: 1, unlinked: ['s2'], byIntent: {}, notEmail: [], cases: [] });
    if (path === '/workspaces/w1/sources')
      return reply(200, {
        sources: [
          {
            sourceId: 'src_mail',
            originalFilename: 'Re Outstanding.eml',
            mediaType: 'message/rfc822',
            byteSize: 100,
            digestSha256: 'a'.repeat(64),
            createdAt: '2026-12-10T10:00:00Z',
          },
          {
            sourceId: 'src_pdf',
            originalFilename: 'Statement.pdf',
            mediaType: 'application/pdf',
            byteSize: 100,
            digestSha256: 'b'.repeat(64),
            createdAt: '2026-12-09T10:00:00Z',
          },
        ],
      });
    if (path === `${L}/scorecard`)
      return reply(200, {
        from: url.searchParams.get('from'),
        to: url.searchParams.get('asOf'),
        criteria: [
          {
            n: 1,
            measure: 'Payments matched by themselves',
            target: '≥ 80%',
            gate: 'must',
            value: 0.86,
            met: true,
            basis: '43 of 50 matches',
          },
          { n: 2, measure: 'Wrong emails', target: '0', gate: 'must', value: 1, met: false, basis: '1 chaser reported wrong' },
          { n: 3, measure: 'Month-end hours saved', target: '≥ 50%', gate: 'should', met: null, basis: 'no baseline given' },
        ],
        summary: { mustMet: 1, mustFailed: 1, mustNotMeasured: 0 },
      });
    if (path === `${L}/measures`)
      return reply(200, {
        measures: {
          from: url.searchParams.get('from'),
          to: url.searchParams.get('asOf'),
          documents: { total: 12, byChannel: { mailbox: 9, upload: 3 } },
          items: { expected: 40, received: 38 },
          matching: { byRule: 43, byPerson: 7, undone: 1, automaticShare: 0.86 },
          followUp: { chasersSent: 5, repliesLinked: 3, repliesLinkedByPerson: 1, resolvedByPerson: 2 },
          modelCalls: 4,
          arrivalToLedgerMinutes: { median: 12, p95: 140, count: 12 },
          personDecisions: 9,
          effort: { assumptions: {}, manualMinutes: 600, personMinutes: 18 },
          arrivals: [],
        },
      });
    if (path === `${L}/events`)
      return reply(200, {
        events: [
          {
            type: 'expected.recorded',
            at: '2026-12-01T10:00:00Z',
            item: { id: 'e1', reference: 'INV-1', party: 'Northstar', amount: 18000, dueDate: '2026-12-05', evidence: [] },
          },
          {
            type: 'match.made',
            at: '2026-12-02T10:00:00Z',
            matchId: 'm1',
            receivedId: 'r1',
            allocations: [],
            by: { kind: 'rule', rule: 'single_reference' },
            explanation: 'the receipt quotes INV-1',
          },
        ],
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

const wrap = (fetchImpl: typeof fetch, ui: React.ReactNode) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    {ui}
  </SessionProvider>
);

describe('desk ledgers', () => {
  it('resolves a case with why, then reopens it with why', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="followups" />));
    const cases = await screen.findByRole('list', { name: 'Follow-up cases' });
    await user.click(within(cases).getByRole('button', { name: 'Resolve' }));
    const form = screen.getByRole('form', { name: 'Resolve the case for Northstar' });
    const submit = within(form).getByRole('button', { name: 'Resolve it' });
    expect(submit).toBeDisabled();
    await user.type(within(form).getByLabelText(/Why it is resolved/), 'paid by cheque');
    await user.click(submit);
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/cases/case_1/decisions'))?.body).toEqual({ kind: 'resolve', why: 'paid by cheque' }),
    );
    await user.click(await screen.findByText('Resolved (1)'));
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    const reopen = screen.getByRole('form', { name: 'Reopen the case for Northstar' });
    await user.type(within(reopen).getByLabelText('Why it is open again'), 'the cheque bounced');
    await user.click(within(reopen).getByRole('button', { name: 'Reopen it' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path.endsWith('/cases/case_1/decisions')).at(-1)?.body).toEqual({
        kind: 'reopen',
        why: 'the cheque bounced',
      }),
    );
  });

  it('escalates to the policy’s person by default, links a reply from an email, and reports a wrong email', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="followups" />));
    const cases = await screen.findByRole('list', { name: 'Follow-up cases' });
    await user.click(within(cases).getByRole('button', { name: 'Escalate' }));
    const esc = screen.getByRole('form', { name: 'Escalate the case for Northstar' });
    expect(within(esc).getByText('Left empty: the finance manager.')).toBeInTheDocument();
    await user.click(within(esc).getByRole('button', { name: 'Escalate it' }));
    await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/decisions'))?.body).toEqual({ kind: 'escalate' }));

    await user.click(within(cases).getByRole('button', { name: 'Link a reply' }));
    const link = await screen.findByRole('form', { name: 'Link a reply from Northstar' });
    // only emails are offered as replies
    const reply = await within(link).findByLabelText('The reply');
    expect(
      within(reply)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual([expect.stringContaining('Re Outstanding.eml')]);
    await user.selectOptions(within(link).getByLabelText('What it says'), 'will_pay');
    const date = within(link).getByLabelText(/By when/);
    await user.type(date, '2026-12-20');
    await user.click(within(link).getByRole('button', { name: 'Link it' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path.endsWith('/decisions')).at(-1)?.body).toEqual({
        kind: 'link_reply',
        sourceId: 'src_mail',
        intent: 'will_pay',
        promisedDate: '2026-12-20',
      }),
    );

    await user.click(within(cases).getByRole('button', { name: 'Report a wrong email' }));
    const wrong = screen.getByRole('form', { name: 'Report a wrong email to Northstar' });
    // only a chaser neither waiting nor in doubt can be reported
    expect(within(within(wrong).getByLabelText('Which email')).getAllByRole('option')).toHaveLength(1);
    await user.type(within(wrong).getByLabelText(/What was wrong/), 'wrong amount');
    await user.click(within(wrong).getByRole('button', { name: 'Report it' }));
    await waitFor(() =>
      expect(api.calls.filter((c) => c.path.endsWith('/decisions')).at(-1)?.body).toEqual({
        kind: 'report_wrong_email',
        draftId: 'drf_1',
        why: 'wrong amount',
      }),
    );
  });

  it('settles a chaser whose send is in doubt: not sent, or sent with its Message-ID', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="followups" />));
    const doubt = await screen.findByRole('group', { name: 'A chaser to Northstar may not have gone out' });
    await user.click(within(doubt).getByRole('button', { name: 'It was sent' }));
    const form = within(doubt).getByRole('form', { name: 'Record it as sent' });
    const field = within(form).getByLabelText(/Its Message-ID/);
    await user.type(field, 'abc@mail');
    expect(within(form).getByText(/A Message-ID looks like/)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Record it as sent' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, '<abc123@mail.example.com>');
    await user.click(within(form).getByRole('button', { name: 'Record it as sent' }));
    await waitFor(() =>
      expect(api.calls.find((c) => c.path.endsWith('/chasers/drf_2/sent'))?.body).toEqual({ messageId: '<abc123@mail.example.com>' }),
    );
    await user.click(within(doubt).getByRole('button', { name: 'It was not sent' }));
    await waitFor(() => expect(api.calls.some((c) => c.path.endsWith('/chasers/drf_2/not-sent') && c.method === 'POST')).toBe(true));
  });

  it('opens cases for what is overdue and looks for replies in chosen emails', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="followups" />));
    await user.click(await screen.findByRole('button', { name: 'Open cases for what is overdue' }));
    expect(await screen.findByText('3 cases opened or added to.')).toBeInTheDocument();
    await user.click(screen.getByText('Look for replies in emails'));
    await user.click(await screen.findByRole('checkbox', { name: /Re Outstanding\.eml/ }));
    await user.click(screen.getByRole('button', { name: 'Look for replies in 1 email' }));
    expect(await screen.findByText('1 reply linked; 1 matched no case.')).toBeInTheDocument();
    expect(api.calls.find((c) => c.path.endsWith('/replies'))?.body).toEqual({ sourceIds: ['src_mail'] });
  });

  it('matches again, and restores an earlier dashboard version', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    const { unmount } = render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="waiting" />));
    await user.click(await screen.findByRole('button', { name: 'Match again' }));
    expect(await screen.findByText('2 payments matched by a rule.')).toBeInTheDocument();
    unmount();
    render(wrap(api.fetch as typeof fetch, <LedgerView workspaceId="w1" extension={extension} section="payments" />));
    const versions = await screen.findByRole('list', { name: 'Dashboard versions' });
    expect(within(versions).getByText('Shown now')).toBeInTheDocument();
    await user.click(within(versions).getByRole('button', { name: 'Restore version 1' }));
    await waitFor(() => expect(api.calls.find((c) => c.path.endsWith('/dashboard/restore'))?.body).toEqual({ version: 1 }));
    // the restored version becomes the newest, shown now
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'Dashboard versions' })).getAllByRole('listitem')).toHaveLength(3));
  });

  it('shows the scorecard, what the desk handled, and its log in words', async () => {
    const api = deskApi();
    const user = userEvent.setup();
    render(wrap(api.fetch as typeof fetch, <DeskProgress workspaceId="w1" ledgerId="ldg_1" />));
    const table = await screen.findByRole('table', { name: /Success criteria/ });
    expect(within(table).getByText('Payments matched by themselves')).toBeInTheDocument();
    expect(within(table).getByText('Not measured')).toBeInTheDocument();
    expect(within(table).getByText('Not met')).toBeInTheDocument();
    expect(await screen.findByText('86%')).toBeInTheDocument();
    expect(screen.getByText('9 from a mailbox, 3 uploaded', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('10.0 h by hand, 18 min people spent deciding')).toBeInTheDocument();
    await user.click(screen.getByText('Everything it recorded, in order'));
    const log = await screen.findByRole('list', { name: 'Ledger log' });
    const lines = within(log)
      .getAllByRole('listitem')
      .map((l) => l.textContent);
    // newest first
    expect(lines[0]).toContain('Matched by the rule “single reference”: the receipt quotes INV-1');
    expect(lines[1]).toContain('Expected 18,000 from Northstar for INV-1, due 2026-12-05.');
    // a period that ends before it starts is refused
    const from = screen.getByLabelText('From');
    await user.clear(from);
    await user.type(from, '2099-01-01');
    expect(screen.getByRole('button', { name: 'Show this period' })).toBeDisabled();
  });
});

describe('documents a workflow could not record', () => {
  const detail = parseExtensionDetail({
    extension: {
      extensionId: 'ext_1',
      name: 'Receivables',
      goal: 'g',
      placed: {},
      coverage: {
        status: 'incomplete',
        headline: '2 of 4 documents used',
        received: 4,
        gaps: [
          { sourceId: 's1', filename: 'Bank.csv', kind: 'not_recorded', why: 'a check failed: totals differ', next: 'accept or correct' },
          { sourceId: 's2', filename: 'Scan.pdf', kind: 'not_recorded', why: 'could not be read: broken file', next: 'replace it' },
          { sourceId: 's3', filename: 'Newsletter.eml', kind: 'unplaced', why: 'No rule placed it.', next: 'set it aside' },
        ],
      },
      questions: [],
      layoutsApplied: 0,
    },
  });
  it('offers using a reading only where there is one, and setting any of them aside', async () => {
    const user = userEvent.setup();
    const decided: [string, string][] = [];
    render(
      <NeedsPanel
        d={detail}
        busy={undefined}
        problem={undefined}
        onAnswer={() => undefined}
        onSetAside={() => undefined}
        onDecideDocument={(id, decision) => decided.push([id, decision])}
        onRelationship={() => undefined}
        onTolerance={() => undefined}
      />,
    );
    const bank = screen.getByRole('group', { name: 'Decide on Bank.csv' });
    await user.click(within(bank).getByRole('button', { name: 'Use the reading as it is' }));
    const scan = screen.getByRole('group', { name: 'Decide on Scan.pdf' });
    expect(within(scan).queryByRole('button', { name: 'Use the reading as it is' })).toBeNull();
    await user.click(
      within(screen.getByRole('group', { name: 'Decide on Newsletter.eml' })).getByRole('button', { name: 'Not part of this work' }),
    );
    expect(decided).toEqual([
      ['s1', 'accept_reading'],
      ['s3', 'not_relevant'],
    ]);
  });
});
