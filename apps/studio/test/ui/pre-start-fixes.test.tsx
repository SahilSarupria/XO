/**
 * Resolving what the pre-start check found: a reviewer relies on a source anyway (with why), rules on each open item in the way
 * its kind allows (a conflict needs which side and a reason of 10 characters or more), and sees data that changed shape.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { WorkspaceRole } from '../../src/platform/wire';
import { PreStartFixes } from '../../src/ui/PreStartFixes';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: unknown };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const C = '/workspaces/w1/compilations/cmp_1';

function api(opts: { allDone?: boolean } = {}) {
  const calls: Call[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: `${path}${url.search}`, body });
    if (path === `${C}/completeness`)
      return reply(200, {
        valid: true,
        complete: opts.allDone === true,
        dimensions:
          opts.allDone === true
            ? [{ id: 'structure', status: 'complete', open: [], closed: 0 }]
            : [
                { id: 'structure', status: 'complete', open: [], closed: 0 },
                {
                  id: 'source-coverage',
                  status: 'incomplete',
                  open: [{ ref: 'manual.pdf#page:3:unread', detail: 'page 3 could not be read' }],
                  closed: 0,
                },
                {
                  id: 'unparsed-sentences',
                  status: 'incomplete',
                  open: [{ ref: 'rv_1', detail: 'uncovered-sentence: Claims over 5000 go to the manager.' }],
                  closed: 1,
                },
                {
                  id: 'conflicts',
                  status: 'incomplete',
                  open: [{ ref: 'rv_2', detail: 'conflict: 30 days in section 2, 45 days in section 5' }],
                  closed: 0,
                },
                {
                  id: 'review-items',
                  status: 'incomplete',
                  open: [{ ref: 'rv_3', detail: 'unbound-role: “the desk” names no one' }],
                  closed: 0,
                },
              ],
        appliedRulings: [],
        staleRulings: opts.allDone === true ? [] : [{ rulingId: 'rul_1', reason: 'its text changed' }],
      });
    if (path === `${C}/source-quality`)
      return reply(200, {
        purpose: 'readiness',
        status: 'blocked',
        blockers: ['page 3'],
        assessment: {
          status: 'blocked',
          sources: [
            {
              name: 'manual.pdf',
              digestSha256: 'a'.repeat(64),
              state: 'partial',
              findings: [],
              unwaived: [{ key: 'page:3:unread', detail: 'page 3 could not be read' }],
              waivers: [],
            },
          ],
          blockers: [],
          appliedWaivers: [],
          rejectedWaivers: [],
        },
      });
    if (path === `${C}/data-drift`)
      return reply(200, {
        drift:
          opts.allDone === true
            ? { status: 'none', sources: [], checkedSources: 1 }
            : {
                status: 'warning',
                checkedSources: 1,
                sources: [
                  {
                    sourceName: 'clients.csv',
                    compiledSourceId: 's1',
                    incomingSourceId: 's2',
                    status: 'warning',
                    tables: [
                      {
                        recordSetId: 'r',
                        report: {
                          status: 'warning',
                          differences: [
                            {
                              kind: 'missing',
                              severity: 'warning',
                              header: 'Email',
                              message: 'the column “Email” is gone',
                              renamedTo: 'E-mail',
                            },
                          ],
                          checkedColumns: 4,
                        },
                      },
                    ],
                  },
                ],
              },
      });
    if (path === `${C}/waivers` || path === `${C}/rulings`) return reply(201, {});
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

const view = (fetchImpl: typeof fetch, role: WorkspaceRole = 'reviewer', onChanged = vi.fn()) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    <PreStartFixes workspaceId="w1" compilationId="cmp_1" role={role} onChanged={onChanged} />
  </SessionProvider>
);

describe('resolving what the pre-start check found', () => {
  it('relies on a source anyway, with why, for this version and a start only', async () => {
    const a = api();
    const user = userEvent.setup();
    const changed = vi.fn();
    render(view(a.fetch, 'reviewer', changed));
    const form = await screen.findByRole('form', { name: 'Rely on manual.pdf anyway' });
    const submit = within(form).getByRole('button', { name: 'Rely on it anyway' });
    expect(submit).toBeDisabled();
    await user.type(within(form).getByLabelText(/Why it can be relied on/), 'page 3 is a blank divider');
    await user.click(submit);
    await waitFor(() =>
      expect(a.calls.find((c) => c.path === `${C}/waivers`)?.body).toEqual({
        digestSha256: 'a'.repeat(64),
        findings: ['page:3:unread'],
        reason: 'page 3 is a blank divider',
        scope: ['readiness'],
      }),
    );
    expect(changed).toHaveBeenCalled();
  });

  it('rules on each item the way its kind allows', async () => {
    const a = api();
    const user = userEvent.setup();
    render(view(a.fetch));
    const sentences = await screen.findByRole('region', { name: 'Sentences XO could not read as rules' });
    await user.click(within(sentences).getByRole('button', { name: 'It states a rule' }));
    await user.type(within(sentences).getByLabelText(/^When/), 'a claim is over 5000');
    await user.type(within(sentences).getByLabelText(/^Then/), 'it goes to the manager');
    await user.click(within(sentences).getByRole('button', { name: 'Record the ruling' }));
    await waitFor(() =>
      expect(a.calls.find((c) => c.path === `${C}/rulings`)?.body).toEqual({
        reviewItemId: 'rv_1',
        decision: { kind: 'confirm-rule', condition: 'a claim is over 5000', outcome: 'it goes to the manager' },
      }),
    );

    const conflicts = screen.getByRole('region', { name: 'Where the documents disagree' });
    // a conflict is only resolved by saying which side prevails
    expect(within(conflicts).queryByRole('button', { name: 'Looked at it' })).toBeNull();
    await user.click(within(conflicts).getByRole('button', { name: 'Say which prevails' }));
    await user.click(within(conflicts).getByLabelText('The second'));
    await user.type(within(conflicts).getByLabelText(/^Why/), 'too short');
    expect(within(conflicts).getByRole('button', { name: 'Record the ruling' })).toBeDisabled();
    await user.type(within(conflicts).getByLabelText(/^Why/), ': section 5 is newer');
    await user.click(within(conflicts).getByRole('button', { name: 'Record the ruling' }));
    await waitFor(() =>
      expect(a.calls.filter((c) => c.path === `${C}/rulings`).at(-1)?.body).toEqual({
        reviewItemId: 'rv_2',
        decision: { kind: 'resolve-conflict', prevails: 'b', rationale: 'too short: section 5 is newer' },
      }),
    );

    const other = screen.getByRole('region', { name: 'Other things to look at' });
    await user.click(within(other).getByRole('button', { name: 'Looked at it' }));
    await user.type(within(other).getByLabelText(/^Note/), 'the desk is Priya');
    await user.click(within(other).getByRole('button', { name: 'Record the ruling' }));
    await waitFor(() =>
      expect(a.calls.filter((c) => c.path === `${C}/rulings`).at(-1)?.body).toEqual({
        reviewItemId: 'rv_3',
        decision: { kind: 'acknowledge', note: 'the desk is Priya' },
      }),
    );
    expect(screen.getByText(/One earlier ruling no longer applies/)).toBeInTheDocument();
    const drift = screen.getByRole('region', { name: 'Data that changed shape' });
    expect(within(drift).getByText('the column “Email” is gone (perhaps now “E-mail”)')).toBeInTheDocument();
  });

  it('shows a non-reviewer what is open without offering decisions, and says when nothing is', async () => {
    const a = api();
    const { unmount } = render(view(a.fetch, 'viewer'));
    await screen.findByRole('region', { name: 'Where the documents disagree' });
    expect(screen.getByText('A reviewer decides these; you can see them.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Say which prevails' })).toBeNull();
    expect(screen.queryByRole('form', { name: /Rely on/ })).toBeNull();
    unmount();
    render(view(api({ allDone: true }).fetch));
    expect(await screen.findByText('Nothing is left open')).toBeInTheDocument();
  });
});
