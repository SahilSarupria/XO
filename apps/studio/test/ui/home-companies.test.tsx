/** ADR 0115 to 0117 — Home puts an account nobody has confirmed first, then the rows a rule left, and opens each where it is settled. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import data from './exceptions-companies.fixture.json';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openCreated, workspaceReady } from './nav';

describe('Home, a changed account, and rows a rule left', () => {
  it('names the account first and opens that company', async () => {
    const api = new FakeXo();
    const answers: readonly (readonly [RegExp, unknown])[] = [
      [/\/companies\/attention$/, data.attention],
      [/\/companies$/, data.companies],
      [new RegExp(`/companies/${data.page.companyId}$`), data.page],
      [/\/precedents$/, data.rules],
    ];
    const fetchImpl: typeof fetch = async (input, init) => {
      const hit = answers.find(([at]) => at.test(String(input)));
      return hit === undefined
        ? api.fetch(String(input), init)
        : new Response(JSON.stringify(hit[1]), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const user = userEvent.setup();
    render(withShell(<App fetchImpl={fetchImpl} />));
    await user.type(screen.getByLabelText(/access key/i), api.validKey);
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
    await user.click(screen.getByRole('button', { name: /create workspace/i }));
    await openCreated(user);
    await workspaceReady('Ops');
    const account = await screen.findByText('Is this Alder Traders’s account?');
    expect(screen.getByText(/one ending 5500, not the usual one ending 5678\. Confirm it before anybody pays/)).toBeInTheDocument();
    const rows = screen.getByText('4 rows wait because of your rules');
    expect(account.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(screen.getAllByRole('button', { name: /Open Alder Traders/ })[0]!);
    expect(await screen.findByRole('tab', { name: 'Companies', selected: true })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Before you talk to them' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All companies' }));
    expect(
      within(await screen.findByRole('region', { name: 'Companies' })).getByRole('button', { name: 'Open Alder Traders' }),
    ).toBeInTheDocument();
  });
});
