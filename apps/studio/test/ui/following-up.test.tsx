/**
 * ADR 0103 to 0105 in Studio: what companies promised to pay, two ways compared by chance, and what XO may send by itself.
 * The answers are what a real API gave for a made-up joinery (following-up.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import data from './following-up.fixture.json';
import { BothSidesScreen } from '../../src/ui/BothSidesScreen';
import { FollowUpScreen, sizeWords, spotWords } from '../../src/ui/FollowUpScreen';
import { GoalsScreen } from '../../src/ui/GoalsScreen';
import { PromisesScreen } from '../../src/ui/PromisesScreen';
import { SessionProvider } from '../../src/ui/session';
import other from './lasting-edge.fixture.json';

type Sent = { method: string; path: string; body: unknown };
function api(routes: Readonly<Record<string, unknown>>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://x').pathname.replace(/^\/api\/workspaces\/ws_1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ method, path, body: JSON.parse(String(init?.body)) });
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
const [trade, shops] = data.ledgers.ledgers.map((l) => l.ledgerId) as [string, string];
const open = {
  expected: [
    { party: 'Kettle & Co', outstanding: 184000, status: 'open' },
    { party: 'Harbour Hotel', outstanding: 98500, status: 'open' },
  ],
};

describe('promises', () => {
  const routes = {
    'GET /ledgers': data.ledgers,
    [`GET /ledgers/${trade}`]: open,
    [`GET /ledgers/${trade}/promises`]: data.promises,
    [`POST /ledgers/${trade}/promises`]: data.promises,
  };

  it('shows the money promised split by whose word it is, then each company’s record, then every promise with the nearest day first', async () => {
    const { show } = api(routes);
    show(<PromisesScreen workspaceId="ws_1" canRecord ledgerId={trade} />);
    const ahead = await screen.findByRole('region', { name: 'Promised for the days ahead' });
    expect(within(ahead).getByText('₹3,04,500')).toHaveClass('goal-now');
    expect(within(ahead).getAllByRole('listitem').map((x) => x.textContent)).toEqual([
      '₹1,84,000 from companies that keep their word',
      '₹98,500 from companies that are often late',
      '₹22,000 from companies it is too early to judge',
    ]); // prettier-ignore
    const words = screen.getByRole('region', { name: 'What each company’s word has been worth' });
    expect(within(words).getByText('Kept 1 of 4 promises, and when late, usually by 9 days')).toBeInTheDocument();
    const every = within(screen.getByRole('region', { name: 'Every promise' })).getAllByRole('listitem');
    expect(every[0]).toHaveTextContent(/Bean There.*Still to come.*By 29 Dec 2026/);
    expect(every[3]).toHaveTextContent(/Harbour Hotel.*Not paid.*By 21 Dec 2026/);
    expect(every.some((x) => /Paid 11 days late/.test(x.textContent ?? ''))).toBe(true);
  });

  it('records what somebody was told, for one company and one day', async () => {
    const { show, sent } = api(routes);
    show(<PromisesScreen workspaceId="ws_1" canRecord ledgerId={trade} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Record a promise' }));
    const form = await screen.findByRole('form', { name: 'Record a promise' });
    const save = within(form).getByRole('button', { name: 'Record it' });
    expect(save).toHaveAttribute('aria-disabled', 'true');
    await userEvent.selectOptions(await within(form).findByLabelText(/The company/), 'Harbour Hotel');
    await userEvent.type(within(form).getByLabelText('Will pay by'), '2027-01-08');
    await userEvent.type(within(form).getByLabelText(/Who said so/), 'Ravi');
    await userEvent.click(within(form).getByRole('button', { name: 'Record it' }));
    await waitFor(() => expect(sent.map((s) => s.body)).toEqual([{ party: 'Harbour Hotel', payBy: '2027-01-08', who: 'Ravi' }]));
  });

  it('is where a goal sends you when a promise is what holds it back', async () => {
    const onPromises = vi.fn();
    const id = data.goal.goal.goalId;
    const { show } = api({ 'GET /kept-goals': { goals: [data.goal] }, [`GET /kept-goals/${id}`]: data.goal });
    show(
      <GoalsScreen
        workspaceId="ws_1"
        canSet
        onBothSides={vi.fn()}
        onPromises={onPromises}
        onAgreed={vi.fn()}
        onProof={vi.fn()}
        onWorkflows={vi.fn()}
        onAi={vi.fn()}
        onDueDates={vi.fn()}
      />,
    );
    await userEvent.click((await screen.findAllByRole('button', { name: 'See the promise' }))[0]!);
    expect(onPromises).toHaveBeenCalledWith(trade);
  });

  it('takes the day another company gives with its agreement, and lets you give yours', async () => {
    const asked = other.both.asked.find((a) => a.request.to === 'Kettle & Co')!;
    const lines = asked.standing.lines.map((l, i) => (i === 0 ? { ...l, answer: { says: 'agree', date: '2027-01-05' } } : l));
    const kettle = { ...asked, standing: { ...asked.standing, lines } };
    const { show } = api({
      'GET /both-sides': { ...other.both, asked: [kettle] },
      [`POST /both-sides/${asked.requestId}/take`]: { request: { ...kettle, toTake: 0 }, taken: 3, markedDisputed: 1, promised: 1 },
    });
    show(<BothSidesScreen workspaceId="ws_1" canAsk canDecide canManage myName="Dana" start={{ requestId: asked.requestId }} />);
    expect((await screen.findAllByRole('row'))[1]).toHaveTextContent('Agrees, and will pay by 5 Jan 2027');
    await userEvent.click(screen.getByRole('button', { name: 'Take their answers in' }));
    expect(
      await screen.findByText('Taken in. 1 line is marked disputed. 1 line is promised, and not chased until then.'),
    ).toBeInTheDocument();
  });
});

describe('fair tests', () => {
  const finished = data.tests.tests.find((t) => t.status === 'finished')!;
  const base = { 'GET /earned-trust': { ...data.trust, ledgers: [], permissions: [] }, 'GET /ledgers': data.ledgers };

  it('keeps the score to itself while a test runs, and at the end shows the money, the range and how likely chance is', async () => {
    const { show } = api({ ...base, 'GET /fair-tests': data.tests });
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    const going = await screen.findByRole('article', { name: /against “First reminder after 7 days”/ });
    expect(within(going).getByText('11 of 24 cases have joined')).toBeInTheDocument();
    expect(going.textContent).not.toMatch(/%|₹/);
    const done = screen.getByRole('article', { name: /against “No reminder”/ });
    expect(within(done).getByText(/₹1,50,880/)).toHaveClass('goal-now');
    expect(done).toHaveTextContent('The true figure is likely between ₹50,318 and ₹2,51,442');
    expect(done).toHaveTextContent('Chance alone would show a difference this large about 3 times in 100.');
    // the way that won is the one in use already: there is nothing to switch to
    expect(within(done).queryByRole('button', { name: /from now on/ })).toBeNull();
  });

  it('puts a better way to use only when a person says so, and never offers to stop following up', async () => {
    const won = (name: string, nothing?: true) => ({
      ...finished,
      testId: nothing === true ? 'ft_n' : 'ft_w',
      ways: { a: { name: 'The way it is done now' }, b: { name, ...(nothing === true ? { nothing } : {}) } },
      result: { ...finished.result!, comparison: { ...finished.result!.comparison, verdict: 'b' } },
    });
    const { show, sent } = api({
      ...base,
      'GET /fair-tests': { tests: [won('Again after 4 days'), won('No reminder', true)] },
      'POST /fair-tests/ft_w/adopt': won('Again after 4 days'),
    });
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    const use = await screen.findAllByRole('button', { name: /from now on/ });
    expect(use.map((b) => b.textContent)).toEqual(['Use “Again after 4 days” from now on']);
    await userEvent.click(use[0]!);
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(['/fair-tests/ft_w/adopt']));
  });

  it('says before it starts what a test of each size could show and what it costs, on a ledger that is free', async () => {
    const { show, sent } = api({
      ...base,
      'GET /fair-tests': data.tests,
      'GET /fair-tests/outlook': data.outlook,
      'POST /fair-tests': data.tests.tests[0],
    });
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    await userEvent.click(await screen.findByRole('button', { name: 'Start a fair test' }));
    const form = await screen.findByRole('form', { name: 'Start a fair test' });
    expect(await within(form).findByLabelText('Ledger')).toHaveValue(shops);
    expect(within(form).getByText(/Half of these companies will get no reminder for 14 days/)).toBeInTheDocument();
    await userEvent.selectOptions(within(form).getByLabelText('Compare how it is done now with'), 'again');
    const gap = within(form).getByLabelText('Days between reminders');
    await userEvent.clear(gap);
    await userEvent.type(gap, '4');
    await userEvent.selectOptions(within(form).getByLabelText(/How many cases/), '25');
    expect(within(form).getByText(/a difference of 48 points or more/)).toBeInTheDocument();
    await userEvent.click(within(form).getByRole('button', { name: 'Start the test' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      ledgerId: shops,
      pairs: 25,
      windowDays: 14,
      a: { name: 'The way it is done now' },
      b: { name: 'Again after 4 days', rechaseAfterDays: 4 },
    });
  });

  it('names the size and the time in words', () => {
    expect(sizeWords({ pairs: 6, canSpot: 1, monthsToFill: 0 })).toBe('12 cases: can start in full today');
    expect(sizeWords({ pairs: 50, canSpot: 0.3, monthsToFill: null })).toBe('100 cases: not enough new cases to fill it');
    expect(spotWords(1)).toMatch(/all-or-nothing/);
  });
});

describe('what XO may send by itself', () => {
  const routes = { 'GET /fair-tests': { tests: [] }, 'GET /earned-trust': data.trust };

  it('shows the record and what it covers, and takes the permission back in one step', async () => {
    const id = data.trust.permissions[0]!.permissionId;
    const { show, sent } = api({ ...routes, [`POST /earned-trust/${id}/end`]: data.trust });
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    const card = await screen.findByRole('article', { name: 'Shops' });
    expect(card).toHaveTextContent('XO sends reminders by itself to 19 companies, up to ₹25,000 each and 12 a day');
    expect(card).toHaveTextContent('6 have gone so far.');
    await userEvent.click(within(card).getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual([`/earned-trust/${id}/end`]));
  });

  it('asks within what a person approved before, and not while sending is off', async () => {
    const [first, ...rest] = data.trust.ledgers;
    const { show, sent } = api({
      ...routes,
      'GET /earned-trust': { ...data.trust, ledgers: [{ ...first!, sendingOn: true }, ...rest] },
      'POST /earned-trust': data.trust,
    });
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    const form = await screen.findByRole('form', { name: 'Let XO send reminders for Trade customers' });
    const amount = within(form).getByLabelText('Largest amount');
    await userEvent.clear(amount);
    await userEvent.type(amount, '99999');
    expect(within(form).getByText('The largest you have approved is ₹60,300.')).toBeInTheDocument();
    await userEvent.clear(amount);
    await userEvent.type(amount, '20,000');
    await userEvent.selectOptions(within(form).getByLabelText('Still shown to you first'), '5');
    await userEvent.click(within(form).getByRole('button', { name: 'Let XO send these' }));
    await waitFor(() => expect(sent.map((s) => s.body)).toEqual([{ ledgerId: trade, maxAmount: 20000, maxADay: 1, oneIn: 5 }]));
  });

  it('says how many more are needed, why the last one was wrong, and offers nothing before then', async () => {
    const { show } = api({
      ...routes,
      'GET /earned-trust': {
        ...data.trust,
        permissions: [{ ...data.trust.permissions[0]!, state: 'ended', ended: { at: '2026-12-26T06:00:00.000Z', why: 'a person reported one wrong: they had paid in cash' } }],
        ledgers: [{ ...data.trust.ledgers[1]!, inARow: 3, toGo: 17, offer: null, permissionId: null, mistakes: 1, lastMistake: { at: '2026-12-24T06:00:00.000Z', why: 'they had paid in cash' } }],
      },
    }); // prettier-ignore
    show(<FollowUpScreen workspaceId="ws_1" canDecide canEnd />);
    const card = await screen.findByRole('article', { name: 'Shops' });
    expect(card).toHaveTextContent('17 more before XO may ask');
    expect(card).toHaveTextContent('Last one that was wrong, 24 Dec 2026: they had paid in cash');
    expect(within(card).queryByRole('button')).toBeNull();
    expect(screen.getByText(/6 reminders sent. Ended 26 Dec 2026: a person reported one wrong/)).toBeInTheDocument();
  });
});
