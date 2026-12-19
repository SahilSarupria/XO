/** RT8: past decisions made again with today's rules or another version, every change listed; nothing run or sent. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { WhatIfReplay } from '../../src/ui/WhatIfReplay';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('what if (RT8)', () => {
  it('replays with a chosen version and lists each decision that would change, and why', async () => {
    const sent: unknown[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      if (path === '/workspaces/ws_1/library')
        return reply(200, {
          items: [
            {
              id: 'pkg_13',
              name: 'renewal_desk',
              version: '1.3.0',
              creatorDid: 'did:x',
              publishedAt: '2026-12-01T00:00:00.000Z',
              summary: null,
              capabilities: [{ id: 'renewal', name: 'Renewal' }],
              installed: false,
              madeByMe: true,
              trust: {
                signed: false,
                signerCount: 0,
                signaturesVerified: false,
                benchmarked: false,
                overallScore: null,
                independentlyVerified: false,
              },
              onYourModel: null,
            },
          ],
          counts: { all: 1, installed: 0, mine: 1 },
        });
      if (path === '/workspaces/ws_1/what-if') {
        sent.push(JSON.parse(String(init?.body)));
        return reply(200, {
          since: '2026-11-19T00:00:00.000Z',
          version: { name: 'renewal_desk', version: '1.3.0' },
          totals: { runs: 4, decisions: 120, same: 118, changed: 2, newlyWithheld: 1, noLongerWithheld: 0 },
          changes: [
            {
              workflowId: 'wf_1',
              workflow: 'Renewal quotes',
              runId: 'run_1',
              at: '2026-12-10T10:00:00.000Z',
              row: 'Ben Ortiz',
              step: 'Decide eligibility',
              before: { Eligible: 'no' },
              after: { Eligible: 'yes' },
              because: 'version',
            },
            {
              workflowId: 'wf_1',
              workflow: 'Renewal quotes',
              runId: 'run_1',
              at: '2026-12-10T10:00:00.000Z',
              row: 'Eli Park',
              step: 'Decide eligibility',
              before: { Eligible: 'yes' },
              after: { withheld: 'the board decides these' },
              because: 'rules',
            },
          ],
          more: 0,
          notReplayed: [
            {
              workflow: 'Claims triage',
              step: 'Judge the claim',
              rows: 30,
              why: 'judged by a model: not replayed, since that would call a model',
            },
          ],
        });
      }
      return reply(404, {});
    };
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <WhatIfReplay workspaceId="ws_1" />
      </SessionProvider>,
    );
    const user = userEvent.setup();
    await screen.findByRole('option', { name: 'renewal_desk 1.3.0 (not installed)' });
    await user.selectOptions(screen.getByLabelText('With'), 'pkg_13');
    await user.selectOptions(screen.getByLabelText('Runs of the last'), '90');
    await user.click(screen.getByRole('button', { name: 'Decide them again' }));
    const out = within(await screen.findByLabelText('What would change', { selector: 'div' }));
    expect(sent).toEqual([{ days: 90, packageId: 'pkg_13' }]);
    expect(out.getByText(/^120 decisions in 4 runs since .+: 2 would change, 1 of them no longer given\.$/)).toBeInTheDocument();
    const items = within(out.getByLabelText('Decisions that would change')).getAllByRole('listitem');
    expect(items[0]!.textContent).toMatch(
      /^Ben Ortiz in Renewal quotes \(Decide eligibility, .+\): was Eligible: no; would be Eligible: yes\. Because of the other version\.$/,
    );
    expect(items[1]!.textContent).toMatch(/would be not given \(the board decides these\)\. Because of your rules since\.$/);
    expect(out.getByText(/Claims triage, Judge the claim: judged by a model: not replayed/)).toBeInTheDocument();
  });
});
