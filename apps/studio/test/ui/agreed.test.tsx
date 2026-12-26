/**
 * ADR 0109 to 0111 in Studio: the rates agreed and what is short of them, what rests on one person, and results to accept.
 * The answers are what a real API gave for a made-up agency (agreed.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import data from './agreed.fixture.json';
import { AgreedScreen, parseRateList } from '../../src/ui/AgreedScreen';
import { GoalsScreen } from '../../src/ui/GoalsScreen';
import { HandingOverScreen } from '../../src/ui/HandingOverScreen';
import { ResultsScreen } from '../../src/ui/ResultsScreen';
import { SessionProvider } from '../../src/ui/session';

type Sent = { method: string; path: string; body: unknown };
function api(routes: Readonly<Record<string, unknown>>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api\/workspaces\/ws_1/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ method, path, body: JSON.parse(String(init?.body)) });
    const answer = routes[`${method} ${path}${u.search}`] ?? routes[`${method} ${path}`];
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
const book = data['/agreements'];
const ledger = book.ledgers[0]!;
const noNote = { subjectId: 'co_x', company: 'x', restsOn: null, onMe: false, note: null };
afterEach(() => vi.restoreAllMocks());

describe('agreed rates', () => {
  const routes = {
    'GET /agreements': book,
    'GET /know-how/note': noNote,
    'GET /know-how/note?company=Alder%20Assurance': data['/know-how/note'],
    'POST /agreements/ask': book,
    'POST /agreements/terms': book,
    'GET /sources': data.sources,
    'GET /agreements/rates-in': data['/agreements/rates-in'],
  };

  it('shows what is short by company, the letter as it would go, and what a colleague wrote about them', async () => {
    const { show, sent } = api(routes);
    show(<AgreedScreen workspaceId="ws_1" canRecord canSend />);
    expect(await screen.findByText('₹1,12,395')).toBeInTheDocument();
    const alder = screen.getByRole('article', { name: 'Alder Assurance' });
    expect(alder).toHaveTextContent('₹79,675');
    expect(alder).toHaveTextContent('8 lines below the rate agreed');
    expect(await within(alder).findByText(/Ring Priya in commissions before the 5th/)).toBeInTheDocument();
    expect(alder).toHaveTextContent(/INR 79,675\.00 is due in all/);
    // sending is off for this ledger: the letter is copied, never offered as sent
    expect(within(alder).queryByRole('button', { name: 'Approve and send' })).toBeNull();
    await userEvent.click(within(alder).getByRole('button', { name: 'I asked them myself' }));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({
        method: 'POST',
        path: '/agreements/ask',
        body: { ledgerId: ledger.ledgerId, party: 'Alder Assurance', how: 'told' },
      }),
    );
  });

  it('asks where a letter goes when nobody has said, and sends an approved one through the ledger’s own path', async () => {
    const on = { ...book, ledgers: [{ ...ledger, sendingOn: true }] };
    const alder = ledger.parties.find((p) => p.party === 'Alder Assurance')!;
    const { show, sent } = api({
      ...routes,
      'GET /agreements': on,
      [`POST /ledgers/${ledger.ledgerId}/chasers/send`]: { outcomes: [{ draftId: alder.asked!.letter!.draftId, outcome: 'sent' }] },
    });
    show(<AgreedScreen workspaceId="ws_1" canRecord canSend />);
    const birch = await screen.findByRole('article', { name: 'Birch Mutual' });
    await userEvent.click(
      within(screen.getByRole('article', { name: 'Alder Assurance' })).getByRole('button', { name: 'Approve and send' }),
    );
    expect(await screen.findByText('It has gone.')).toBeInTheDocument();
    expect(sent.at(-1)?.body).toEqual({ drafts: [{ caseId: alder.asked!.caseId, draftId: alder.asked!.letter!.draftId }] });
    expect(within(birch).getByRole('button', { name: /Write the letter/ })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(within(birch).getByLabelText(/Where should the letter go/), 'pay@birch.example');
    await userEvent.click(within(birch).getByRole('button', { name: /Write the letter/ }));
    await waitFor(() => expect(sent.at(-1)?.body).toMatchObject({ party: 'Birch Mutual', how: 'letter', to: 'pay@birch.example' }));
  });

  it('takes a rate from a document only by the words that say it, and from history only by a yes', async () => {
    const { show, sent } = api(routes);
    show(<AgreedScreen workspaceId="ws_1" canRecord canSend={false} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Yes, agreed' }));
    await waitFor(() =>
      expect(sent.at(-1)?.body).toMatchObject({ terms: [{ party: 'Cedar Life', rate: 10, basis: { kind: 'history', lines: 6, of: 7 } }] }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Record a rate' }));
    await userEvent.selectOptions(screen.getByLabelText(/Where does it come from/), 'document');
    await userEvent.selectOptions(await screen.findByLabelText(/The document/), data.sourceId);
    const said = await screen.findByRole('list', { name: 'Every per cent it states' });
    await userEvent.click(within(said).getByRole('button', { name: /^15%/ }));
    await userEvent.selectOptions(screen.getByLabelText(/The company/), 'Alder Assurance');
    await userEvent.type(screen.getByLabelText(/^From/), '2026-04-01');
    await userEvent.click(screen.getByRole('button', { name: /Keep the rate/ }));
    const quote = data['/agreements/rates-in'].rates.find((r) => r.rate === 15)!.quote;
    await waitFor(() =>
      expect(sent.at(-1)?.body).toEqual({
        terms: [
          {
            party: 'Alder Assurance',
            rate: 15,
            per: 'percent',
            from: '2026-04-01',
            basis: { kind: 'document', sourceId: data.sourceId, quote },
          },
        ],
      }),
    );
  });

  it('reads a pasted list, days first, and says what it left out', () => {
    expect(parseRateList('Alder, Smith & Co, 15%, 01/04/2026\nBirch\t12.5\t2026-04-01\nCedar, ten, 1/4/2026\n\n')).toEqual({
      terms: [
        { party: 'Alder, Smith & Co', rate: 15, from: '2026-04-01' },
        { party: 'Birch', rate: 12.5, from: '2026-04-01' },
      ],
      bad: 1,
    });
  });

  it('is where a goal sends you when a rate is what holds it back', async () => {
    const onAgreed = vi.fn();
    const id = data.goal.goal.goalId;
    const { show } = api({ 'GET /kept-goals': { goals: [data.goal] }, [`GET /kept-goals/${id}`]: data.goal });
    const no = vi.fn();
    show(
      <GoalsScreen
        workspaceId="ws_1"
        canSet
        onBothSides={no}
        onPromises={no}
        onAgreed={onAgreed}
        onProof={no}
        onWorkflows={no}
        onAi={no}
        onDueDates={vi.fn()}
      />,
    );
    await userEvent.click((await screen.findAllByRole('button', { name: 'See the lines' }))[0]!);
    expect(onAgreed).toHaveBeenCalledWith(ledger.ledgerId);
  });
});

describe('handing over', () => {
  const h = data['/know-how/handovers'].handovers[0]!;
  const routes = { 'GET /know-how': data['/know-how'], 'GET /know-how/handovers': data['/know-how/handovers'], 'POST /know-how/notes': {} };

  it('says what is not written down, whose handover is open, and takes a goal over', async () => {
    const goal = h.items.find((x) => x.kind === 'goal')!;
    const { show, sent } = api({ ...routes, [`POST /know-how/handovers/${h.handoverId}/items/${goal.id}`]: { handover: h } });
    show(<HandingOverScreen workspaceId="ws_1" canWrite />);
    const open = await screen.findByRole('article', { name: 'Asha Rao’s handover' });
    expect(within(open).getAllByText(/Written down/).length).toBeGreaterThan(0);
    await userEvent.click(within(open).getByRole('button', { name: 'I take this over' }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ body: { act: 'take' } }));
    const risk = screen.getByRole('region', { name: 'Nothing is written down yet' });
    expect(risk).toHaveTextContent(/Cedar Life.*One person.*by Ravi Iyer/);
  });

  it('never names a colleague to somebody who does not manage the workspace, and offers them their own note and handover', async () => {
    const { show, sent } = api({ ...routes, 'GET /know-how': data.asRavi, 'GET /know-how/handovers': { handovers: [] } });
    show(<HandingOverScreen workspaceId="ws_1" canWrite />);
    const mine = await screen.findByRole('region', { name: 'Nothing is written down yet' });
    expect(mine).toHaveTextContent(/by you/);
    expect(document.body.textContent).not.toMatch(/Asha/);
    expect(screen.getByRole('button', { name: 'I am leaving' })).toBeInTheDocument();
    await userEvent.click(within(mine).getByRole('button', { name: 'Write a note' }));
    await userEvent.type(screen.getByLabelText(/What should the next person know/), 'They pay on Fridays.');
    await userEvent.click(screen.getByRole('button', { name: /Keep the note/ }));
    const cedar = data.asRavi.subjects.find((s) => s.onMe)!;
    await waitFor(() =>
      expect(sent.at(-1)).toMatchObject({ path: '/know-how/notes', body: { subjectId: cedar.id, text: 'They pay on Fridays.' } }),
    );
  });
});

describe('results', () => {
  const last = data['/results'].months.find((m) => m.state === 'to_accept')!;
  const who = { workspaceId: 'ws_1', canAccept: true, canClose: true, onAgreed: vi.fn() };
  const routes = { 'GET /results': data['/results'], [`POST /results/${last.month}/say`]: { month: last } };

  it('shows each line with what shows it, what does not count, and strikes one out only with a reason', async () => {
    const { show, sent } = api(routes);
    show(<ResultsScreen {...who} />);
    const month = (await screen.findByText('For you to accept')).closest('article')!;
    expect(month).toHaveTextContent('₹32,260');
    expect(month).toHaveTextContent(/on 48 cases shared out by chance.*the lower figure is counted/);
    expect(month).toHaveTextContent(/Not counted: ₹29,000 paid within 14 days of a reminder/);
    expect(screen.queryByText(/Your plan charges/)).toBeNull();
    const deodar = within(month).getByText('Deodar General').closest('li')!;
    await userEvent.click(within(deodar).getByRole('button', { name: 'Strike out' }));
    expect(within(deodar).getByRole('button', { name: /Strike it out/ })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(within(deodar).getByLabelText(/Why does it not count/), 'We rang them ourselves');
    await userEvent.click(within(deodar).getByRole('button', { name: /Strike it out/ }));
    const line = last.lines.find((l) => l.label === 'Deodar General')!;
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ lineId: line.id, say: 'struck_out', why: 'We rang them ourselves' }));
  });

  it('says what a plan would charge, and closes a month only when every line is decided', async () => {
    const said = { say: 'accepted', by: 'x', at: '2026-12-02T00:00:00.000Z' };
    const done = {
      ...last,
      lines: last.lines.map((l) => ({ ...l, said })),
      totals: [{ currency: 'INR', shown: 32260, accepted: 32260, struckOut: 0, undecided: 0 }],
      fee: { terms: {}, amount: 3000, capped: true, carry: 0 },
    };
    const { show, sent } = api({
      'GET /results': { months: [done], waiting: [], fee: { sharePercent: 10, capAMonth: 3000, currency: 'INR' } },
      [`POST /results/${last.month}/close`]: { month: done },
    });
    show(<ResultsScreen {...who} />);
    expect(await screen.findByText(/Your plan charges 10% of what you accept, and never more than ₹3,000 a month/)).toBeInTheDocument();
    expect(screen.getByText(/the most it can be in a month/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Close Nov 2026/ }));
    await waitFor(() => expect(sent.at(-1)?.path).toBe(`/results/${last.month}/close`));
  });
});
