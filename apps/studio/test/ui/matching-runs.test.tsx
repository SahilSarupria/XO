/**
 * Trying a reviewed reading's rules on payments, in shadow: the columns of each CSV are read and guessed, each fact the rules read
 * is mapped to what the matcher measures, and every payment the rules did not settle goes to a person (settle, return, leave).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { csvHeader, guessColumn } from '../../src/domain/csv';
import { RuleReadings } from '../../src/ui/RuleReadings';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const RR = 'rr_0123456789abcdef';
const RUN = 'mr_0123456789abcdef';
const CSV: Record<string, string> = {
  src_ledger: '﻿Invoice No,Policy Ref,Payer,Expected Amount,Due Date\nINV-1,POL-1,Acme,100,2026-11-01\n',
  src_bank: 'Txn,Value Date,Amount,"Narration, as given"\nT1,2026-11-03,100,POL-1 Acme\n',
};

function api() {
  const calls: Call[] = [];
  const resolutions: Record<string, unknown> = {};
  const run = () => ({
    run: {
      runId: RUN,
      mode: 'shadow',
      readingId: RR,
      createdAt: '2026-12-13T10:00:00Z',
      createdBy: 'me',
      summary: { rows: 3, settled: 1, exceptions: 2, byDecision: { approve: 1, escalate: 2 } },
      decisions: [
        {
          receivedId: 'T1',
          expectedId: 'INV-1',
          decision: 'approve',
          target: null,
          reason: 'MATCH',
          settled: true,
          evidence: 'POL-1 quoted',
          date: '2026-11-03',
          amount: 100,
          reference: 'POL-1',
          party: 'Acme',
        },
        {
          receivedId: 'T2',
          expectedId: 'INV-2',
          decision: 'escalate',
          target: 'Collections',
          reason: 'LATE',
          settled: false,
          evidence: 'POL-2 quoted, 45 days late',
          date: '2026-12-01',
          amount: 250,
          reference: 'POL-2',
          party: 'Beta',
        },
        {
          receivedId: 'T3',
          expectedId: null,
          decision: 'escalate',
          target: 'Unmatched',
          reason: 'NO_REF',
          settled: false,
          evidence: 'no reference found',
          date: '2026-12-02',
          amount: 75.5,
          reference: null,
          party: null,
        },
      ],
      expectedIds: ['INV-1', 'INV-2', 'INV-3'],
      resolutions,
      openExceptions: 2 - Object.values(resolutions).filter((r) => (r as { action: string }).action !== 'leave').length,
    },
  });
  let made = false;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const W = '/workspaces/w1';
    if (path === `${W}/rule-readings`)
      return reply(200, {
        readings: [
          {
            readingId: RR,
            sourceId: 'src_manual',
            title: 'Desk manual.md',
            createdAt: '2026-12-01T10:00:00Z',
            updatedAt: '2026-12-01T10:00:00Z',
            mode: 'local',
            acceptedFromModel: 2,
            open: 0,
            ledger: { accepted: 0, rejected: 1 },
          },
        ],
      });
    if (path === `${W}/rule-readings/${RR}`)
      return reply(200, {
        reading: {
          readingId: RR,
          sourceId: 'src_manual',
          createdAt: '2026-12-01T10:00:00Z',
          updatedAt: '2026-12-01T10:00:00Z',
          mode: 'local',
          decisionSentences: 3,
          recognizedSentences: 1,
          acceptedFromModel: 2,
          open: [],
          rules: [],
          treeBuilt: true,
          inputs: [
            { name: 'reference_found', type: 'boolean' },
            { name: 'days_late', type: 'number' },
          ],
          heldApprovals: false,
          treeProblems: [],
          ledger: { accepted: 0, rejected: 1 },
        },
      });
    if (path === `${W}/sources`)
      return reply(200, {
        sources: ['src_manual:Desk manual.md', 'src_ledger:ledger.csv', 'src_bank:bank.csv'].map((x) => {
          const [sourceId, originalFilename] = x.split(':');
          return {
            sourceId,
            originalFilename,
            mediaType: 'text/csv',
            byteSize: 10,
            digestSha256: 'a'.repeat(64),
            createdAt: '2026-12-01T10:00:00Z',
          };
        }),
      });
    const content = /\/sources\/([^/]+)\/content$/.exec(path);
    if (content !== null)
      return new Response(CSV[content[1]!] ?? '', {
        status: 200,
        headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="x.csv"' },
      });
    if (path === `${W}/matching-runs` && method === 'POST') {
      made = true;
      return reply(201, run());
    }
    if (path === `${W}/matching-runs`) return reply(200, { runs: made ? [{ ...run().run, decisions: undefined }] : [] });
    if (path === `${W}/matching-runs/${RUN}`) return reply(200, run());
    const res = /\/matching-runs\/[^/]+\/exceptions\/([^/]+)\/resolution$/.exec(path);
    if (res !== null) {
      resolutions[res[1]!] = { ...body, by: 'me', at: '2026-12-13T11:00:00Z' };
      return reply(200, { resolution: resolutions[res[1]!], openExceptions: 1 });
    }
    if (/\/exceptions\/T3\/return-draft$/.test(path))
      return reply(200, {
        draft: {
          to: null,
          subject: 'Your payment of 75.50 received on 2026-12-02',
          body: 'We received a payment of 75.50 … returning it.',
          sent: false,
        },
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

describe('the header of a CSV', () => {
  it('reads quoted headers and drops a byte-order mark; guesses a column by its words', () => {
    expect(csvHeader('﻿a,"b, c","d ""e"""\n1,2,3')).toEqual(['a', 'b, c', 'd "e"']);
    expect(csvHeader('')).toEqual([]);
    expect(guessColumn(['Invoice No', 'Due Date'], 'dueDate')).toBe('Due Date');
    expect(guessColumn(['Txn', 'Narration, as given'], 'text', ['narration'])).toBe('Narration, as given');
  });
});

describe('trying rules on payments, in shadow', () => {
  it('guesses the columns, maps what the rules read, runs, and sends each unsettled payment to a person', async () => {
    const a = api();
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <RuleReadings workspaceId="w1" role="admin" />
      </SessionProvider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Open' }));
    await user.click(await screen.findByText('Try these rules on payments, in shadow'));
    const form = await screen.findByRole('form', { name: 'Try these rules on payments' });
    const expected = within(form).getByRole('group', { name: 'What you expected to be paid' });
    await user.selectOptions(within(expected).getByLabelText('File'), 'src_ledger');
    // each role starts at the column whose header names it
    await waitFor(() => expect(within(expected).getByLabelText('The due date')).toHaveValue('Due Date'));
    expect(within(expected).getByLabelText('Who pays')).toHaveValue('Payer');
    expect(within(expected).getByLabelText('The reference a payer quotes')).toHaveValue('Policy Ref');
    const received = within(form).getByRole('group', { name: 'What was received' });
    await user.selectOptions(within(received).getByLabelText('File'), 'src_bank');
    await waitFor(() => expect(within(received).getByLabelText('The text that came with it')).toHaveValue('Narration, as given'));
    await user.selectOptions(within(received).getByLabelText('Its id'), 'Txn');

    const submit = within(form).getByRole('button', { name: 'Decide each payment, in shadow' });
    // a fact the rules read that is not mapped refuses the run before it is sent
    expect(submit).toBeDisabled();
    expect(within(form).getByLabelText('reference found')).toHaveValue('reference_found');
    await user.selectOptions(within(form).getByLabelText('days late'), 'days_after_due');
    await user.click(submit);

    await waitFor(() => expect(a.calls.some((c) => c.method === 'POST' && c.path === '/workspaces/w1/matching-runs')).toBe(true));
    const sent = a.calls.find((c) => c.method === 'POST' && c.path === '/workspaces/w1/matching-runs')!.body as Record<string, unknown>;
    expect(sent['inputs']).toEqual({ reference_found: 'reference_found', days_late: 'days_after_due' });
    expect((sent['expected'] as { columns: unknown }).columns).toEqual({
      id: 'Invoice No',
      reference: 'Policy Ref',
      party: 'Payer',
      amount: 'Expected Amount',
      dueDate: 'Due Date',
    });

    // the new run opens by itself, with its payments for a person
    const forPerson = await screen.findByRole('region', { name: 'Payments for a person' });
    const t2 = within(forPerson).getByRole('listitem', { name: 'Payment T2' });
    await user.click(within(t2).getByRole('button', { name: 'Settle it' }));
    const settle = within(t2).getByRole('form', { name: 'Settle it' });
    expect(within(settle).getByLabelText('Against')).toHaveValue('INV-2');
    await user.click(within(settle).getByRole('button', { name: 'Settle it' }));
    await waitFor(() =>
      expect(a.calls.find((c) => c.path.endsWith('/exceptions/T2/resolution'))?.body).toEqual({ action: 'settle', expectedId: 'INV-2' }),
    );

    const t3 = within(screen.getByRole('region', { name: 'Payments for a person' })).getByRole('listitem', { name: 'Payment T3' });
    await user.click(within(t3).getByRole('button', { name: 'Return it' }));
    expect(await within(t3).findByText('Your payment of 75.50 received on 2026-12-02')).toBeInTheDocument();
    await user.type(within(t3).getByLabelText(/Note/), 'sent by hand');
    await user.click(within(t3).getByRole('button', { name: 'Record it as returned' }));
    await waitFor(() =>
      expect(a.calls.find((c) => c.path.endsWith('/exceptions/T3/resolution'))?.body).toEqual({ action: 'return', note: 'sent by hand' }),
    );
  });
});
