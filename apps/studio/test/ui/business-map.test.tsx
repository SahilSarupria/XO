/**
 * "Your business" in Studio: the processes XO read, the candidates ranked from them, making one a workflow through the compose
 * path, trying a decisions candidate in shadow, and finishing a rule reading (accept, edit, reject; a refused edit says why).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceRole } from '../../src/platform/wire';
import { BusinessMap } from '../../src/ui/BusinessMap';
import { RuleReadings } from '../../src/ui/RuleReadings';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const MAP = {
  processes: [
    {
      processId: 'prc_1',
      title: 'Payment matching',
      sourceId: 'src_manual',
      compilationId: 'cmp_1',
      steps: [
        {
          capabilityId: 'cap_read',
          name: 'Read the bank statement',
          understood: true,
          who: {
            role: 'Accounts assistant',
            derivation: 'named',
            inOrganisation: { entityTypeId: 'et_staff', list: 'Staff', column: 'Team', value: 'Accounts', people: 2 },
          },
          effect: 'read',
          evidence: { sourceId: 'src_manual', section: ['Daily'], pages: [2] },
        },
        {
          capabilityId: 'cap_odd',
          name: 'Phone the branch',
          understood: false,
          who: null,
          effect: 'unknown',
          evidence: { sourceId: 'src_manual' },
        },
      ],
      people: ['Accounts assistant'],
      touches: [
        {
          connectionId: 'con_1',
          proposalId: 'p1',
          label: 'Bank statement (statement.csv)',
          role: 'input',
          status: 'proposed',
          sharedWords: ['payment', 'reference'],
          items: 40,
          itemNoun: 'rows',
          cadence: { perDay: 2, basis: 'two files a day' },
          columns: ['Ref found', 'Days late', 'Narration'],
          rows: 3,
          thing: { entityTypeId: 'et_lines', name: 'Bank lines', from: 'derived' },
        },
      ],
      lists: [
        {
          entityTypeId: 'et_payers',
          name: 'Payers',
          words: ['payer'],
          from: 'confirmed',
          records: 120,
          party: 'external',
          roles: [{ header: 'Email', role: 'email' }],
        },
      ],
      documentKinds: [
        { documentKindId: 'dk_adv', name: 'Remittance advices', words: ['advice'], from: 'derived', files: 30, belongTo: 'Payers' },
      ],
      howOften: { statement: 'About 2 statements a day.', perDay: 2, itemsPerBatch: 40 },
      rules: {
        readingId: 'rr_0123456789abcdef',
        inputs: [
          { name: 'reference_found', type: 'boolean' },
          { name: 'days_after_due', type: 'number' },
        ],
      },
    },
  ],
  candidates: [
    {
      candidateId: 'cnd_1',
      processId: 'prc_1',
      kind: 'workflow',
      rank: 1,
      title: 'Match payments to invoices',
      composable: true,
      blockers: [],
      actions: { perDay: 80, perBatch: 40, basis: '40 rows, 2 a day' },
      risk: { level: 'medium', reasons: ['it writes to the ledger'] },
      goal: { text: 'Match each payment to its invoice', forEach: 'row' },
    },
    {
      candidateId: 'cnd_2',
      processId: 'prc_1',
      kind: 'decisions',
      rank: 2,
      title: 'Decide each payment by the manual’s rules',
      composable: true,
      blockers: [],
      actions: { perDay: 80, perBatch: 40, basis: '40 rows, 2 a day' },
      risk: { level: 'low', reasons: [] },
      goal: { text: 'Decide each payment' },
      decisions: {
        readingId: 'rr_0123456789abcdef',
        table: { connectionId: 'con_1', proposalId: 'p1', label: 'Bank statement (statement.csv)' },
        columns: [
          { input: 'reference_found', column: 'Ref found' },
          { input: 'days_after_due', column: null },
        ],
      },
    },
    {
      candidateId: 'cnd_3',
      processId: 'prc_1',
      kind: 'workflow',
      rank: 3,
      title: 'Phone the branch',
      composable: false,
      blockers: ['XO did not understand “Phone the branch”'],
      actions: { perDay: null, perBatch: 1, basis: 'not stated' },
      risk: { level: 'high', reasons: ['it reaches a person outside'] },
      goal: { text: 'Phone the branch' },
    },
  ],
  unplaced: [{ connectionId: 'con_1', proposalId: 'p9', label: 'Old archive.xlsx' }],
  notScanned: ['A scanned PDF with no text'],
};

const READING = (decided: boolean) => ({
  reading: {
    readingId: 'rr_0123456789abcdef',
    sourceId: 'src_manual',
    createdAt: '2026-12-01T10:00:00Z',
    updatedAt: '2026-12-01T10:00:00Z',
    mode: 'local',
    provider: 'ollama',
    decisionSentences: 3,
    recognizedSentences: 1,
    acceptedFromModel: 1,
    open: decided
      ? []
      : [
          {
            sentence: 'A payment received more than 30 days after the due date is escalated to Collections.',
            section: 'Rules',
            reasons: ['the escalation target is not in the quote'],
            proposal: {
              quote: 'A payment received more than 30 days after the due date is escalated to Collections',
              facts: [{ name: 'days_after_due', type: 'number', description: 'days after the due date' }],
              step: { kind: 'gate', when: 'days_after_due > 30', decision: 'escalate', target: 'Collections Desk', reason: 'LATE' },
            },
          },
          { sentence: 'Internal use only.', section: '', reasons: ['no rule recognised'] },
        ],
    rules: [
      {
        id: 'r1',
        kind: 'gate',
        origin: 'pattern',
        sentence: 'If no reference…',
        when: 'reference_found == false',
        outcome: { decision: 'escalate', target: 'Unmatched', reason: 'NO_REF' },
      },
    ],
    treeBuilt: true,
    heldApprovals: !decided,
    treeProblems: [],
    ledger: { accepted: decided ? 1 : 0, rejected: decided ? 1 : 0 },
  },
});

function api(opts: { composeQuestion?: boolean } = {}) {
  const calls: Call[] = [];
  let decided = false;
  let edits = 0;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: `${path}${url.search}`, body });
    const W = '/workspaces/w1';
    if (path === `${W}/business-map`) return reply(200, MAP);
    if (path === `${W}/business-map/candidates/cnd_1/compose`)
      return opts.composeQuestion === true
        ? reply(200, { candidate: MAP.candidates[0], definition: null, selection: { question: 'Which ledger should it write to?' } })
        : reply(201, { candidate: MAP.candidates[0], definition: { definitionId: 'wfd_42' } });
    if (path === `${W}/business-map/candidates/cnd_2/compose`)
      return reply(201, {
        candidate: MAP.candidates[1],
        decisionRun: {
          decisionRunId: 'drn_0123456789abcdef01234567',
          readingId: 'rr_0123456789abcdef',
          table: MAP.candidates[1]!.decisions!.table,
          columns: [],
          rows: 2,
          byDecision: { approve: 1, escalate: 1 },
          decisions: [
            { row: 2, decision: 'approve', target: null, reason: 'MATCH', rules: ['r3'] },
            {
              row: 3,
              decision: 'escalate',
              target: null,
              reason: 'the record does not give every fact these rules need',
              rules: [],
              missing: ['days_after_due'],
            },
          ],
          at: '2026-12-13T10:00:00Z',
        },
      });
    if (path === `${W}/workflow-entities` && method === 'POST')
      return reply(201, {
        workflow: {
          workflowId: `wfl_${'0'.repeat(31)}7`,
          name: body.name,
          lifecycle: 'draft',
          revision: 1,
          paused: false,
          archived: false,
          workspacePaused: false,
          updatedAt: '2026-11-30T10:00:00.000Z',
          origin: { via: 'api', createdBy: { id: 'me', kind: 'human' }, createdAt: '2026-11-30T10:00:00.000Z' },
          currentVersion: { version: 1, definition: { definitionId: 'wfd_42', candidateWorkflowId: '' }, goalText: body.name },
          versions: [{}],
          pendingApprovals: [],
          runs: [],
          runsTotal: 0,
          history: [{ revision: 1, kind: 'created', at: '2026-11-30T10:00:00.000Z' }],
        },
      });
    if (path === `${W}/rule-readings` && method === 'GET')
      return reply(200, {
        readings: [
          {
            readingId: 'rr_0123456789abcdef',
            sourceId: 'src_manual',
            title: 'Payments manual.md',
            createdAt: '2026-12-01T10:00:00Z',
            updatedAt: '2026-12-01T10:00:00Z',
            mode: 'local',
            acceptedFromModel: 1,
            open: decided ? 0 : 2,
            ledger: { accepted: 0, rejected: 0 },
          },
        ],
      });
    if (path === `${W}/rule-readings` && method === 'POST') return reply(201, READING(false));
    if (path === `${W}/rule-readings/rr_0123456789abcdef`) return reply(200, READING(decided));
    if (path === `${W}/rule-readings/rr_0123456789abcdef/decisions`) {
      const d = body.decisions[0];
      if (d.action === 'edit') {
        edits++;
        return reply(200, {
          ...READING(false),
          refused: [{ sentence: d.sentence, reasons: ['the target “Collections Desk” is not in the quote'] }],
        });
      }
      if (d.action === 'reject') decided = true;
      return reply(200, { ...READING(decided), refused: [] });
    }
    if (path === `${W}/sources`)
      return reply(200, {
        sources: [
          {
            sourceId: 'src_manual',
            originalFilename: 'Payments manual.md',
            mediaType: 'text/markdown',
            byteSize: 10,
            digestSha256: 'a'.repeat(64),
            createdAt: '2026-12-01T10:00:00Z',
          },
          {
            sourceId: 'src_pdf',
            originalFilename: 'Scan.pdf',
            mediaType: 'application/pdf',
            byteSize: 10,
            digestSha256: 'b'.repeat(64),
            createdAt: '2026-12-01T10:00:00Z',
          },
        ],
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, edits: () => edits };
}

const view = (fetchImpl: typeof fetch, role: WorkspaceRole = 'admin', onOpenWorkflow = vi.fn()) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    <BusinessMap workspaceId="w1" role={role} onOpenWorkflow={onOpenWorkflow} />
  </SessionProvider>
);

describe('your business', () => {
  it('shows the processes and the ranked candidates, with what blocks one and what was not looked at', async () => {
    const a = api();
    const user = userEvent.setup();
    render(view(a.fetch));
    const blocked = await screen.findByRole('listitem', { name: 'Phone the branch' });
    expect(within(blocked).getByText('XO did not understand “Phone the branch”')).toBeInTheDocument();
    expect(within(blocked).queryByRole('button', { name: 'Make this a workflow' })).toBeNull();
    expect(within(blocked).getByText('High risk')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Payment matching' })).toHaveTextContent('1/2steps understood');
    const steps = screen.getByRole('list', { name: 'Steps of Payment matching' });
    expect(within(steps).getByText('Not understood')).toBeInTheDocument();
    expect(screen.getByText('Old archive.xlsx: no process mentions it.')).toBeInTheDocument();
    expect(screen.getByText('A scanned PDF with no text.')).toBeInTheDocument();
  });

  it('K16: says which of the organisation’s lists and documents a process works on, and where its people are', async () => {
    const a = api();
    render(view(a.fetch));
    const card = within(await screen.findByRole('article', { name: 'Payment matching' }));
    expect(card.getByText('Works on')).toBeInTheDocument();
    expect(card.getByText(/^Payers · 120 records/)).toBeInTheDocument();
    expect(card.getByText(/your word “payer”, as a person confirmed/)).toBeInTheDocument();
    expect(card.getByText(/^Remittance advices · 30 files, each Payers record’s own/)).toBeInTheDocument();
    expect(card.getByText(/“advice”, from its file name/)).toBeInTheDocument();
    expect(card.getByText(/Accounts assistant \(2 in Staff\)/)).toBeInTheDocument();
    expect(card.getByText(/Bank statement \(statement\.csv\) \(Bank lines\)/)).toBeInTheDocument();
  });

  it('makes a candidate a draft workflow through the compose path and opens it', async () => {
    const a = api();
    const user = userEvent.setup();
    const open = vi.fn();
    render(view(a.fetch, 'admin', open));
    const card = await screen.findByRole('listitem', { name: 'Match payments to invoices' });
    await user.click(within(card).getByRole('button', { name: 'Make this a workflow' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(`wfl_${'0'.repeat(31)}7`));
    expect(a.calls.find((c) => c.path === '/workspaces/w1/workflow-entities')?.body).toEqual({
      definitionId: 'wfd_42',
      name: 'Match payments to invoices',
    });
  });

  it('says the one question the platform asks when the goal does not settle a workflow', async () => {
    const a = api({ composeQuestion: true });
    const user = userEvent.setup();
    render(view(a.fetch));
    const card = await screen.findByRole('listitem', { name: 'Match payments to invoices' });
    await user.click(within(card).getByRole('button', { name: 'Make this a workflow' }));
    expect(await within(card).findByText('Which ledger should it write to?')).toBeInTheDocument();
    expect(a.calls.some((c) => c.path === '/workspaces/w1/workflow-entities')).toBe(false);
  });

  it('tries a decisions candidate in shadow with the columns a person chose', async () => {
    const a = api();
    const user = userEvent.setup();
    render(view(a.fetch));
    const form = await screen.findByRole('form', { name: 'Try Decide each payment by the manual’s rules in shadow' });
    await user.selectOptions(within(form).getByLabelText('days after due'), 'Days late');
    await user.click(within(form).getByRole('button', { name: 'Decide each record, in shadow' }));
    const table = await screen.findByRole('table', { name: /What the rules decide/ });
    expect(within(table).getByText('To a person')).toBeInTheDocument();
    expect(within(table).getByText(/\(days after due\)/)).toBeInTheDocument();
    expect(a.calls.find((c) => c.path.endsWith('/cnd_2/compose'))?.body).toEqual({
      columns: { reference_found: 'Ref found', days_after_due: 'Days late' },
    });
  });

  it('offers nothing to build to a viewer', async () => {
    const a = api();
    render(view(a.fetch, 'viewer'));
    await screen.findByRole('listitem', { name: 'Match payments to invoices' });
    expect(screen.queryByRole('button', { name: 'Make this a workflow' })).toBeNull();
    expect(screen.queryByRole('form', { name: /in shadow/ })).toBeNull();
  });
});

describe('rules from your manuals', () => {
  it('opens a reading; a refused edit says why; accepting and rejecting close its sentences', async () => {
    const a = api();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <RuleReadings workspaceId="w1" role="admin" />
      </SessionProvider>,
    );
    const list = await screen.findByRole('list', { name: 'Rule readings' });
    expect(within(list).getByText('2 sentences to decide')).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Decide them' }));
    const open = await screen.findByRole('list', { name: 'Sentences to decide' });
    const items = within(open)
      .getAllByRole('listitem')
      .filter((l) => l.classList.contains('rr-sentence'));
    expect(items).toHaveLength(2);
    // a sentence with no proposal can only be marked as stating no rule
    expect(within(items[1]!).queryByRole('button', { name: 'Accept the proposal' })).toBeNull();

    await user.click(within(items[0]!).getByRole('button', { name: 'Edit it' }));
    const edit = within(items[0]!).getByRole('form', { name: 'Edit the proposed rule' });
    const to = within(edit).getByLabelText(/To whom/);
    await user.clear(to);
    await user.type(to, 'Collections Desk');
    await user.click(within(edit).getByRole('button', { name: 'Check and accept the edit' }));
    expect(await screen.findByText('the target “Collections Desk” is not in the quote')).toBeInTheDocument();
    const sent = a.calls.find((c) => c.path.endsWith('/decisions'))?.body as {
      decisions: { action: string; proposal: { step: unknown } }[];
    };
    expect(sent.decisions[0]!.action).toBe('edit');
    expect(sent.decisions[0]!.proposal.step).toEqual({
      kind: 'gate',
      when: 'days_after_due > 30',
      decision: 'escalate',
      target: 'Collections Desk',
      reason: 'LATE',
    });

    const second = within(screen.getByRole('list', { name: 'Sentences to decide' }))
      .getAllByRole('listitem')
      .filter((l) => l.classList.contains('rr-sentence'))[1]!;
    await user.click(within(second).getByRole('button', { name: 'It states no rule' }));
    await user.type(within(second).getByLabelText(/Why/), 'a label, not a rule');
    await user.click(within(second).getByRole('button', { name: 'Record it' }));
    expect(await screen.findByText('Every decision sentence is decided')).toBeInTheDocument();
    expect(a.calls.filter((c) => c.path.endsWith('/decisions')).at(-1)?.body).toEqual({
      decisions: [{ sentence: 'Internal use only.', action: 'reject', note: 'a label, not a rule' }],
    });
  });

  it('reads the rules of a Markdown or Word document only', async () => {
    const a = api();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <RuleReadings workspaceId="w1" role="admin" />
      </SessionProvider>,
    );
    const form = await screen.findByRole('form', { name: 'Read the rules of a document' });
    const select = await within(form).findByLabelText('Document');
    expect(
      within(select)
        .getAllByRole('option')
        .map((o) => o.textContent),
    ).toEqual(['Payments manual.md']);
    await user.click(within(form).getByRole('button', { name: 'Read its rules' }));
    await waitFor(() =>
      expect(a.calls.find((c) => c.method === 'POST' && c.path === '/workspaces/w1/rule-readings')?.body).toEqual({
        sourceId: 'src_manual',
      }),
    );
    expect(await screen.findByRole('list', { name: 'Sentences to decide' })).toBeInTheDocument();
  });
});
