/**
 * ADR 0115 to 0117 in Studio: rows a rule left for a person, where each company is paid, and one page for each company.
 * The answers are what a real API gave for made-up companies (exceptions-companies.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import data from './exceptions-companies.fixture.json';
import { happenedInWords, knowInWords, quoted, wordSaid } from '../../src/domain/company-words';
import { CompaniesScreen } from '../../src/ui/CompaniesScreen';
import { CompanyNote } from '../../src/ui/CompanyNote';
import { ExceptionsScreen } from '../../src/ui/ExceptionsScreen';
import { OpenCompany } from '../../src/ui/open-company';
import { OwnAccounts } from '../../src/ui/OwnAccounts';
import { SessionProvider } from '../../src/ui/session';

type Sent = { method: string; path: string; body: unknown };
function api(routes: Readonly<Record<string, unknown>>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/workspaces\/ws_1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ method, path, body: JSON.parse(String(init?.body ?? 'null')) });
    const answer = routes[`${method} ${path}`];
    return new Response(JSON.stringify(answer ?? { error: { code: 'NOT_FOUND', message: 'nothing here' } }), {
      status: answer === undefined ? 404 : 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const show = (ui: React.ReactElement) =>
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl as typeof fetch} onSignOut={() => undefined}>
        {ui}
      </SessionProvider>,
    );
  return { sent, show };
}
const [birch, cedar] = data.rules.waiting;
const alder = data.page.companyId;
const [usual, changed] = data.page.accounts;

describe('what is said about a company', () => {
  it('is one sentence for each kind, and nothing for a kind it does not know', () => {
    const k = (kind: string, text: Record<string, string> = {}, number: Record<string, number> = {}) => ({ kind, text, number });
    const said = (x: ReturnType<typeof k>) => knowInWords(x, 'Alder Traders');
    expect(said(k('account_against_their_word', { shown: '5500', theirs: '5678' }))).toEqual({
      urgent: true,
      say: 'A paper names an account ending 5500. Alder Traders itself says, from its own XO, that it is paid at the one ending 5678.',
    });
    expect(said(k('disputes', {}, { lines: 1 }))?.say).toBe('They do not accept 1 line.');
    expect(said(k('exception', { at: '2026-10-27', said: 'no', why: 'Not again' }))?.say).toMatch(/said no .*“Not again”\.$/);
    expect(said(k('a_kind_from_later'))).toBeUndefined();
    expect(wordSaid('kept 3 of 4 promises')).toBe('They kept 3 of 4 promises.');
    expect(quoted('Settled.')).toBe('“Settled.”');
    expect(happenedInWords({ at: '2026-12-01', kind: 'answered', amount: null, currency: null, text: '2' })).toBe(
      'They answered 2 lines themselves',
    );
  });
});

describe('exceptions', () => {
  const show = (over: Partial<Parameters<typeof ExceptionsScreen>[0]> = {}, routes: Record<string, unknown> = {}) => {
    const a = api({ 'GET /precedents': data.rules, 'POST /precedents': { ...data.rules, waiting: [cedar] }, ...routes });
    a.show(<ExceptionsScreen workspaceId="ws_1" canDecide canManage onRules={() => undefined} {...over} />);
    return a;
  };

  it('shows the nearest earlier decisions with their reasons, and takes no decision without one', async () => {
    const user = userEvent.setup();
    const { sent } = show();
    const row = await screen.findByRole('article', { name: birch!.label });
    expect(within(row).getByText('Two fires in one year. The insurer has to see the site first.', { exact: false })).toBeInTheDocument();
    expect(within(row).getByText(/Ravi Iyer, .*the same company/)).toBeInTheDocument();
    expect(within(row).getByText('2 of 3 went ahead under this rule.')).toBeInTheDocument();
    await user.click(within(row).getByRole('button', { name: 'Go ahead' }));
    expect(within(row).getByText('Say why first.')).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.type(within(row).getByLabelText('Why?'), 'All windscreens.');
    await user.click(within(row).getByRole('button', { name: 'Go ahead' }));
    await waitFor(() => expect(screen.queryByRole('article', { name: birch!.label })).toBeNull());
    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/precedents',
        body: { rule: birch!.rule, row: birch!.row, runId: birch!.runId, say: 'go_ahead', why: 'All windscreens.' },
      },
    ]);
    expect(screen.getByRole('status')).toHaveTextContent(/Birch Foods: XO does it in the next run .* as it is now, for 90 days/);
  });

  it('says when XO could not check the rule, because the row leaves something out', async () => {
    show({}, { 'GET /precedents': { ...data.rules, waiting: [{ ...birch, facts: {}, missing: ['claims_last_year'] }] } });
    expect(await screen.findByText(/The row does not say claims last year, so XO could not check it\./)).toBeInTheDocument();
  });

  it('offers the rule the decisions show, to whoever may change rules', async () => {
    const user = userEvent.setup();
    const rule = data.rules.rules.find((r) => r.better !== null)!;
    const path = `/precedents/rules/${rule.policyId}`;
    const { sent } = show({}, { [`POST ${path}`]: { ...data.rules, waiting: [], rules: [{ ...rule, better: null }] } });
    const rules = await screen.findByRole('region', { name: 'Rules that ask for a person' });
    expect(within(rules).getByText(/Your decisions fit one that asks for a person when amount is more than 15000/)).toBeInTheDocument();
    expect(within(rules).getByText(/would not have asked in 9 of those cases, and would still have asked in the 1/)).toBeInTheDocument();
    await user.click(within(rules).getByRole('button', { name: 'Use this rule' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', path, body: { when: rule.better!.when } }]));
    expect(await screen.findByText(/Nothing waits for you/)).toBeInTheDocument();
  });

  it('lets somebody who may only read see it all, and decide nothing', async () => {
    show({ canDecide: false, canManage: false });
    await screen.findByRole('article', { name: birch!.label });
    for (const name of [/go ahead/i, /^No$/, /decide/i, /use this rule/i, /take it back/i])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('companies', () => {
  const routes = { 'GET /companies': data.companies, [`GET /companies/${alder}`]: data.page };
  const show = (over: Partial<Parameters<typeof CompaniesScreen>[0]> = {}, more: Record<string, unknown> = {}) => {
    const a = api({ ...routes, ...more });
    const onCompany = vi.fn();
    a.show(<CompaniesScreen workspaceId="ws_1" canSettle canWrite onCompany={onCompany} {...over} />);
    return { ...a, onCompany };
  };

  it('lists them, marks the one whose account changed, and opens one', async () => {
    const user = userEvent.setup();
    const { onCompany } = show();
    const list = await screen.findByRole('region', { name: 'Companies' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(first).toHaveTextContent(/Alder Traders.*Another account named/);
    expect(second).not.toHaveTextContent('Another account named');
    await user.click(within(list).getByRole('button', { name: 'Open Alder Traders' }));
    expect(onCompany).toHaveBeenCalledWith('Alder Traders');
  });

  it('puts the account nobody has confirmed first on the page', async () => {
    // the name as another screen writes it still opens the page
    show({ company: 'ALDER TRADERS' });
    const before = await screen.findByRole('region', { name: 'Before you talk to them' });
    const lines = within(before).getAllByRole('listitem');
    expect(lines[0]).toHaveTextContent('A paper names an account ending 5500 that nobody has confirmed. The usual one is ending 5678.');
    expect(lines[0]).toHaveAttribute('data-urgent', 'true');
    expect(lines.map((l) => l.textContent)).toContain('They kept 3 of 4 promises.');
    expect(within(before).getByText(/Ring Priya in accounts/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Exceptions made for them' })).toHaveTextContent('Water damage from the flat above');
  });

  it('confirms an account only with how somebody knows, and who said so', async () => {
    const user = userEvent.setup();
    const path = `/companies/${alder}/accounts/${changed!.accountId}`;
    const after = {
      ...data.page,
      know: data.page.know.slice(1),
      accounts: [
        {
          ...usual,
          state: 'old',
          settled: { how: null, with: null, at: '2026-12-26T10:00:00.000Z', by: { me: true, here: true, name: null } },
        },
        {
          ...changed,
          state: 'confirmed',
          settled: { how: 'rang', with: 'Priya', at: '2026-12-26T10:00:00.000Z', by: { me: true, here: true, name: null } },
        },
      ],
    };
    const { sent } = show({ company: 'Alder Traders' }, { [`POST ${path}`]: after });
    await user.click(await screen.findByRole('button', { name: /Is it theirs\? The account ending 5500/ }));
    const form = screen.getByRole('form', { name: 'Is the account ending 5500 theirs?' });
    expect(form).toHaveTextContent('An answer to the message that brought the paper does not count');
    await user.click(within(form).getByRole('button', { name: 'It is theirs' }));
    await user.click(within(form).getByRole('radio', { name: /I rang a number we already had/ }));
    await user.click(within(form).getByRole('button', { name: 'It is theirs' }));
    expect(sent).toEqual([]);
    await user.type(within(form).getByLabelText('Who confirmed it?'), 'Priya');
    await user.click(within(form).getByRole('button', { name: 'It is theirs' }));
    await waitFor(() =>
      expect(sent).toEqual([{ method: 'POST', path, body: { say: 'theirs', how: 'rang', with: 'Priya', keepOthers: false } }]),
    );
    const paid = screen.getByRole('region', { name: 'Where they are paid' });
    await within(paid).findByText('Confirmed');
    expect(paid).toHaveTextContent('by you, by ringing a number we already had (Priya)');
    expect(within(paid).getByText('Not used any more')).toBeInTheDocument();
  });

  it('lets somebody who may only read see the page, and settle nothing', async () => {
    show({ company: 'Alder Traders', canSettle: false, canWrite: false });
    await screen.findByRole('region', { name: 'Where they are paid' });
    for (const name of [/is it theirs/i, /add one/i, /the note/i]) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('opens from wherever a company is shown', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const a = api({ 'GET /know-how/note': { company: 'Alder Traders', note: null, restsOn: null, who: [], times: 0, onMe: false } });
    a.show(
      <OpenCompany.Provider value={open}>
        <CompanyNote workspaceId="ws_1" company="Alder Traders" canWrite={false} />
      </OpenCompany.Provider>,
    );
    await user.click(await screen.findByRole('button', { name: 'Everything with Alder Traders' }));
    expect(open).toHaveBeenCalledWith('Alder Traders');
  });
});

describe('where this business is paid', () => {
  it('is said once, and only a manager says it', async () => {
    const user = userEvent.setup();
    const a = api({ 'GET /paid-at': data.own, 'POST /paid-at': data.own });
    const { unmount } = a.show(<OwnAccounts workspaceId="ws_1" canManage />);
    const own = await screen.findByRole('region', { name: 'Where you are paid' });
    expect(own).toHaveTextContent('Account ending 5432');
    await user.type(within(own).getByLabelText('Your account'), '12345678901');
    await user.click(within(own).getByRole('button', { name: 'Say it' }));
    await waitFor(() => expect(a.sent).toEqual([{ method: 'POST', path: '/paid-at', body: { number: '12345678901' } }]));
    await waitFor(() => expect(screen.getByLabelText('Your account')).toHaveValue(''));
    unmount();
    api({ 'GET /paid-at': data.own }).show(<OwnAccounts workspaceId="ws_1" canManage={false} />);
    expect(await screen.findByText('Account ending 5432')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
