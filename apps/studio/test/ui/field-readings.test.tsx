/**
 * What XO read from a document (each value with its words and how it was read, what was not read and why, rows held, failed
 * checks; reading it as a schema), and the exact permissions XO asks a provider for before a person allows them.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FieldReadings } from '../../src/ui/FieldReadings';
import { ScopesNote } from '../../src/ui/ScopesNote';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function api() {
  const calls: Call[] = [];
  let read = false;
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (path === '/workspaces/w1/document-schemas')
      return reply(200, {
        schemas: [
          {
            id: 'remittance',
            version: 2,
            label: 'Remittance advice',
            description: 'a payer says what it paid',
            fields: [],
            tables: [],
            checks: [],
          },
          { id: 'invoice', version: 1, label: 'Invoice', description: 'an invoice', fields: [], tables: [], checks: [] },
        ],
      });
    if (path === '/workspaces/w1/sources/src_1/field-readings' && method === 'POST') {
      read = true;
      return reply(201, { reading: {} });
    }
    if (path === '/workspaces/w1/sources/src_1/field-readings')
      return reply(200, {
        readings: !read
          ? []
          : [
              {
                schemaId: 'remittance',
                schemaVersion: 2,
                sourceId: 'src_1',
                sourceDigestSha256: 'a'.repeat(64),
                readAt: '2026-12-13T10:00:00Z',
                readBy: 'me',
                status: 'needs_review',
                fields: {
                  payer: { value: 'Acme Ltd', quote: 'From: Acme Ltd', via: 'label' },
                  total_paid: { value: 18000, quote: 'Total 18,000.00', via: 'model' },
                },
                tables: {
                  lines: [
                    { invoice: { value: 'INV-1', quote: 'INV-1', via: 'table' }, amount: { value: 12000, quote: '12,000', via: 'table' } },
                    { invoice: { value: 'INV-2', quote: 'INV-2', via: 'table' } },
                  ],
                },
                heldRows: { lines: [1] },
                rowsUsable: true,
                notRead: [{ field: 'amount', table: 'lines', row: 2, reason: 'unreadable_cell', detail: '“6,0OO”' }],
                checks: [{ id: 'lines_sum_to_total', kind: 'sum', outcome: 'failed', detail: 'the lines add up to 12,000, not 18,000' }],
                modelCalls: 1,
              },
            ],
      });
    if (path === '/workspaces/w1/compilations/cmp_1/knowledge-change-sets')
      return reply(201, { changeSet: { changeSetId: 'kcs_1', operations: [{}, {}, {}] }, report: {} });
    if (path === '/workspaces/w1/sources/src_1/knowledge-derivations')
      return reply(200, { changeSet: null, proposed: 0, refused: [{ reason: 'quote not on the page' }] });
    if (path === '/workspaces/w1/credentials/providers')
      return reply(200, {
        redirectUri: 'http://x/cb',
        oauth: [
          {
            provider: 'google',
            displayName: 'Google',
            configured: true,
            providerRevocation: true,
            capabilities: [
              { capability: 'message.send', scopes: ['https://www.googleapis.com/auth/gmail.send'] },
              { capability: 'files.read', scopes: ['https://www.googleapis.com/auth/drive.readonly'] },
            ],
          },
        ],
        basic: [],
      });
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

const wrap = (fetchImpl: typeof fetch, ui: React.ReactNode) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    {ui}
  </SessionProvider>
);

describe('what XO read from a document', () => {
  it('reads a document as a schema, then shows each value with its words, what was not read and the check that failed', async () => {
    const a = api();
    const user = userEvent.setup();
    render(wrap(a.fetch, <FieldReadings workspaceId="w1" sourceId="src_1" canAuthor />));
    expect(await screen.findByText('XO has not read fields out of this document yet.')).toBeInTheDocument();
    const form = await screen.findByRole('form', { name: 'Read it as' });
    await within(form).findByRole('option', { name: 'Invoice' });
    await user.selectOptions(within(form).getByLabelText('Kind of document'), 'remittance');
    await user.click(within(form).getByRole('button', { name: 'Read it' }));
    await waitFor(() => expect(a.calls.find((c) => c.method === 'POST')?.body).toEqual({ schemaId: 'remittance' }));
    const reading = await screen.findByRole('article', { name: 'Read as Remittance advice' });
    expect(within(reading).getByText('1 row held for a person')).toBeInTheDocument();
    expect(within(reading).getByText(/“Total 18,000.00”, by the model, checked/)).toBeInTheDocument();
    expect(within(reading).getByRole('table', { name: 'lines: 2 rows' })).toBeInTheDocument();
    expect(
      within(reading).getByText(/amount in lines, row 2: the cell holds no value of that kind, or more than one \(“6,0OO”\)/),
    ).toBeInTheDocument();
    expect(within(reading).getByText('the lines add up to 12,000, not 18,000')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Read it again' })).toBeInTheDocument();
  });

  it('offers no reading to someone who cannot author', async () => {
    const a = api();
    render(wrap(a.fetch, <FieldReadings workspaceId="w1" sourceId="src_1" canAuthor={false} />));
    await screen.findByText('XO has not read fields out of this document yet.');
    expect(screen.queryByRole('form', { name: 'Read it as' })).toBeNull();
  });
});

describe('adding a document to what XO knows', () => {
  it('proposes what the analysis found, or facts the model reads, each for review first', async () => {
    const a = api();
    const user = userEvent.setup();
    render(wrap(a.fetch, <FieldReadings workspaceId="w1" sourceId="src_1" canAuthor compilationId="cmp_1" />));
    await user.click(await screen.findByRole('button', { name: 'Propose what XO found' }));
    expect(await screen.findByText('3 facts proposed for review under What XO knows.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Have the model read it for facts' }));
    expect(
      await screen.findByText('Nothing new was proposed; 1 fact the model gave did not quote the document and was not kept.'),
    ).toBeInTheDocument();
  });
});

describe('the permissions XO asks a provider for', () => {
  it('lists exactly the scopes for the capability being allowed, and whether XO can withdraw them', async () => {
    const a = api();
    render(wrap(a.fetch, <ScopesNote workspaceId="w1" provider="google" capability="message.send" />));
    const list = await screen.findByRole('list', { name: 'Permissions asked of Google' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['https://www.googleapis.com/auth/gmail.send']);
    expect(screen.getByText('Revoking the account in XO also withdraws them at Google.')).toBeInTheDocument();
  });
});
