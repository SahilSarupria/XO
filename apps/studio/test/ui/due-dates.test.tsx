/**
 * ADR 0112 to 0114 in Studio: work that comes back, a firm across its clients, and a client deciding what a firm sees.
 * The answers are what a real API gave for a made-up firm and its clients (due-dates.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import data from './due-dates.fixture.json';
import { dutyInWords, ordinal, periodName, whenInWords } from '../../src/domain/duty-words';
import { ClientsScreen } from '../../src/ui/ClientsScreen';
import { DueDatesScreen } from '../../src/ui/DueDatesScreen';
import { FirmsPanel } from '../../src/ui/FirmsPanel';
import { SessionProvider } from '../../src/ui/session';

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
const [filing, paying] = data.duties.duties;
const lateAt = paying!.occurrences.find((o) => o.state === 'late')!;
const linkId = data.advisers.advisers[0]!.linkId;

describe('how a due date is said', () => {
  it('in plain words, for every way it can come back', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 30].map(ordinal).join()).toBe('1st,2nd,3rd,4th,11th,12th,13th,21st,22nd,30th');
    const t = { title: 'x', on: null, yearStarts: null, from: '2026-01-01', until: null, document: null, note: null };
    expect(dutyInWords({ ...t, every: 'month', due: { day: 20, monthsAfter: 1 } })).toBe('Every month, by the 20th of the month after');
    expect(dutyInWords({ ...t, every: 'quarter', due: { day: 31, monthsAfter: 0 } })).toBe(
      'Every quarter, by the last day of its last month',
    );
    expect(dutyInWords({ ...t, every: 'year', due: { day: 30, monthsAfter: 6 } })).toBe('Every year, by the 30th of June');
    expect([whenInWords(0), whenInWords(1), whenInWords(-1), whenInWords(-6)]).toEqual([
      'due today',
      'due tomorrow',
      '1 day late',
      '6 days late',
    ]);
    expect(periodName('2026-Q3')).toBe('quarter 3 of 2026');
  });
});

describe('due dates', () => {
  const routes = {
    'GET /duties': data.duties,
    'GET /advisers': data.advisers,
    'GET /sources': data.sources,
    [`POST /duties/${paying!.dutyId}/done`]: { duty: paying },
    [`POST /duties/${paying!.dutyId}/move`]: { duty: paying },
    'POST /duties': { duty: paying },
  };
  it('puts what is late first, and takes a person’s word or a document for it, as the due date asks', async () => {
    const { show, sent } = api(routes);
    show(<DueDatesScreen workspaceId="ws_1" canKeep canAnswer />);
    const now = await screen.findByRole('region', { name: 'Late or due this week' });
    const row = within(now).getAllByRole('listitem')[0]!;
    expect(row).toHaveTextContent('Pay the tax held back from suppliers');
    expect(row).toHaveTextContent('Before noon: the bank stops at one.');
    await userEvent.click(within(row).getByRole('button', { name: 'It is done' }));
    await userEvent.type(within(row).getByLabelText(/What shows it/), 'Bank reference 4107');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent).toEqual([
        { method: 'POST', path: `/duties/${paying!.dutyId}/done`, body: { period: lateAt.period, note: 'Bank reference 4107' } },
      ]),
    );
    // how it was kept is said in words, not by color alone
    const kept = screen.getByRole('article', { name: filing!.terms.title });
    expect(kept).toHaveTextContent('5 of 6 in a year were on time');
    expect(within(kept).getByRole('list', { name: 'How it was kept, oldest first' })).toHaveTextContent(/done late/);
    expect(kept).toHaveTextContent('suggested by Mehta & Shah');
  });

  it('asks for the document when only a document shows it, and moves a day only with a reason', async () => {
    const needs = { ...paying!, terms: { ...paying!.terms, shownBy: { kind: 'document', words: ['acknowledgement'] } } };
    const { show, sent } = api({ ...routes, 'GET /duties': { duties: [needs] }, 'GET /advisers': { ...data.advisers, offers: [] } });
    show(<DueDatesScreen workspaceId="ws_1" canKeep canAnswer />);
    const row = within(await screen.findByRole('region', { name: 'Late or due this week' })).getAllByRole('listitem')[0]!;
    await userEvent.click(within(row).getByRole('button', { name: 'It is done' }));
    expect(row).toHaveTextContent('It must say “acknowledgement”');
    expect(within(row).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true');
    const box = await within(row).findByLabelText(/The document that shows it/);
    await within(row).findByRole('option', { name: 'Return receipt.txt' });
    await userEvent.selectOptions(box, 'Return receipt.txt');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent[0]!.body).toEqual({ period: lateAt.period, sourceId: data.sources.sources[0]!.sourceId }));

    await userEvent.click(await within(row).findByRole('button', { name: 'Something else' }));
    await userEvent.type(within(row).getByLabelText('The new day'), '2027-01-15');
    expect(within(row).getByRole('button', { name: 'Save' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(within(row).getByLabelText(/Why\?/), 'Extended for everyone');
    await userEvent.click(within(row).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent[1]).toEqual({
        method: 'POST',
        path: `/duties/${paying!.dutyId}/move`,
        body: { period: lateAt.period, to: '2027-01-15', why: 'Extended for everyone' },
      }),
    );
  });

  it('adds one with the days a person gives, and says that XO fills in none', async () => {
    const { show, sent } = api({ ...routes, 'GET /duties': { duties: [] }, 'GET /advisers': { ...data.advisers, offers: [] } });
    show(<DueDatesScreen workspaceId="ws_1" canKeep canAnswer />);
    expect(await screen.findByText(/XO does not know the rules of any office/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add a due date' }));
    const form = screen.getByRole('form', { name: 'Add a due date' });
    await userEvent.type(within(form).getByLabelText(/What is due/), 'File the return');
    await userEvent.type(within(form).getByLabelText(/By which day/), '20');
    await userEvent.click(within(form).getByRole('checkbox', { name: /Only a document/ }));
    await userEvent.type(within(form).getByLabelText(/Words the document/), 'acknowledgement number, return');
    await userEvent.click(within(form).getByRole('button', { name: 'Add it' }));
    await waitFor(() =>
      expect(sent[0]!.body).toMatchObject({
        title: 'File the return',
        every: 'month',
        due: { day: 20, monthsAfter: 1 },
        document: true,
        words: ['acknowledgement number', 'return'],
      }),
    );
  });
});

describe('something yearly', () => {
  it('is given by its month, and the year it is about only when there is one', async () => {
    const { show, sent } = api({
      'GET /duties': { duties: [] },
      'GET /advisers': { ...data.advisers, offers: [] },
      'POST /duties': { duty: paying },
    });
    show(<DueDatesScreen workspaceId="ws_1" canKeep canAnswer />);
    const add = async (month: string, about: string) => {
      await userEvent.click(await screen.findByRole('button', { name: 'Add a due date' }));
      const form = screen.getByRole('form', { name: 'Add a due date' });
      await userEvent.type(within(form).getByLabelText(/What is due/), 'x');
      await userEvent.selectOptions(within(form).getByLabelText('How often?'), 'Every year');
      await userEvent.type(within(form).getByLabelText(/By which day/), '14');
      await userEvent.selectOptions(within(form).getByLabelText('In which month?'), month);
      await userEvent.selectOptions(within(form).getByLabelText('The year it is about'), about);
      await userEvent.click(within(form).getByRole('button', { name: 'Add it' }));
    };
    await add('August', 'None: a renewal, for example');
    await waitFor(() => expect(sent[0]!.body).toMatchObject({ yearStarts: 9, due: { day: 14, monthsAfter: 0 } }));
    await add('July', 'Starts in April');
    await waitFor(() => expect(sent[1]!.body).toMatchObject({ yearStarts: 4, due: { day: 14, monthsAfter: 4 } }));
    await add('December', 'Starts in January');
    await waitFor(() => expect(sent[2]!.body).toMatchObject({ yearStarts: 1, due: { day: 14, monthsAfter: 0 } }));
  });
});

describe('what a firm suggests', () => {
  it('says how a rule did on this business’s own answers, and does not offer to use one that was wrong', async () => {
    const o = data.offersAtD.offers.find((x) => x.kind === 'lesson')!;
    const { show, sent } = api({
      'GET /duties': data.duties,
      'GET /advisers': data.offersAtD,
      [`POST /advisers/${o.linkId}/offers/${o.itemId}`]: data.advisers,
    });
    show(<DueDatesScreen workspaceId="ws_1" canKeep canAnswer />);
    const box = await screen.findByRole('region', { name: 'Suggested by Mehta & Shah' });
    const row = within(box)
      .getAllByRole('listitem')
      .find((x) => x.textContent!.includes('toner'))!;
    expect(row).toHaveTextContent('Wrong here');
    expect(within(row).queryByRole('button', { name: 'Use it' })).toBeNull();
    await userEvent.click(within(row).getByRole('button', { name: 'Leave it' }));
    await waitFor(() => expect(sent[0]!.body).toEqual({ act: 'leave' }));
  });
});

describe('a client and the firms it lets in', () => {
  const routes = { 'GET /advisers': data.advisers, 'GET /practice/here': { firm: null, letIn: [] } };
  it('shows what the firm sees now, and everything that leaves with a rule', async () => {
    const { show, sent } = api({
      ...routes,
      [`POST /advisers/${linkId}/lessons`]: data.advisers,
      [`POST /advisers/${linkId}/end`]: data.advisers,
    });
    show(<FirmsPanel workspaceId="ws_1" canManage canAnswer />);
    const firm = await screen.findByRole('article', { name: 'Mehta & Shah' });
    const sees = within(firm).getByRole('region', { name: 'What they see now' });
    expect(sees).toHaveTextContent(/Pay the tax held back from suppliers: \d+ days late/);
    expect(sees).toHaveTextContent('They see no amounts, no documents, no names');
    await userEvent.click(within(firm).getByText('Rules you could share with Mehta & Shah'));
    expect(firm).toHaveTextContent(/What leaves: “Which head does each bill go to\?”/);
    expect(firm).toHaveTextContent('1 rule stays here');
    expect(within(firm).getAllByRole('button', { name: 'Send it' })).toHaveLength(1);
    await userEvent.click(within(firm).getByRole('button', { name: 'Send it' }));
    await waitFor(() => expect(sent[0]!.path).toBe(`/advisers/${linkId}/lessons`));
    await userEvent.click(within(firm).getByRole('button', { name: 'End it' }));
    await userEvent.click(within(firm).getByRole('button', { name: 'End it now' }));
    await waitFor(() => expect(sent.at(-1)!.path).toBe(`/advisers/${linkId}/end`));
  });

  it('lets nobody in from a code alone: it first says whose it is and what they would see', async () => {
    const { show, sent } = api({
      ...routes,
      'GET /advisers': { ...data.advisers, advisers: [], offers: [] },
      'POST /advisers/look': data.look,
      'POST /advisers': data.advisers,
    });
    show(<FirmsPanel workspaceId="ws_1" canManage canAnswer />);
    await userEvent.type(await screen.findByLabelText(/Code from the firm/), ' the.code ');
    await userEvent.click(screen.getByRole('button', { name: 'See whose it is' }));
    const box = await screen.findByRole('region', { name: 'Let Mehta & Shah in' });
    for (const s of data.look.sees) expect(box).toHaveTextContent(s);
    expect(sent.map((s) => s.path)).toEqual(['/advisers/look']);
    await userEvent.click(within(box).getByRole('button', { name: 'Let them in' }));
    await waitFor(() => expect(sent[1]).toEqual({ method: 'POST', path: '/advisers', body: { code: 'the.code' } }));
  });
});

describe('a firm across its clients', () => {
  const p = data.practice.practice;
  it('gathers each thing due with the clients it is late at, opens only a workspace it has a role in, and offers what a client sent', async () => {
    const open = vi.fn();
    const lesson = p.sent[0]!;
    const { show, sent } = api({ 'GET /practice': data.practice, [`POST /practice/sent/${lesson.lessonId}`]: data.practice });
    show(<ClientsScreen workspaceId="ws_1" canManage canOffer onOpen={open} />);
    const across = await screen.findByRole('region', { name: 'Across your clients' });
    const filed = within(across)
      .getAllByRole('listitem')
      .find((x) => x.textContent!.includes('File the monthly return'))!;
    expect(filed).toHaveTextContent('2 clients: Birch Foods, Cedar Prints');
    const opens = screen.getAllByRole('button', { name: 'Open' });
    expect(opens).toHaveLength(1);
    await userEvent.click(opens[0]!);
    expect(open).toHaveBeenCalledWith(p.clients.find((c) => c.workspaceId !== null)!.workspaceId);
    const box = screen.getByRole('region', { name: 'Rules your clients sent' });
    await userEvent.click(within(box).getByRole('button', { name: 'Offer it to everyone' }));
    await waitFor(() => expect(sent[0]!.body).toEqual({ act: 'add' }));
  });

  it('shows a code once, with what the client does with it', async () => {
    const { show } = api({
      'GET /practice': { practice: { ...p, clients: [], sent: [], items: [] } },
      'POST /practice/clients': data.invited,
    });
    show(<ClientsScreen workspaceId="ws_1" canManage canOffer onOpen={() => undefined} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask a client' }));
    await userEvent.type(screen.getByLabelText(/What do you call them/), 'Gul Stores');
    await userEvent.click(screen.getByRole('button', { name: 'Make a code' }));
    const box = await screen.findByRole('region', { name: 'Code for Gul Stores' });
    expect(box).toHaveTextContent('ws_1.pl_1.secret');
    expect(box).toHaveTextContent('It is shown once');
    expect(box).toHaveTextContent('Nothing happens until they say yes');
  });

  it('says what the screen is for in a workspace that is no firm', async () => {
    const { show } = api({ 'GET /practice': { practice: null } });
    show(<ClientsScreen workspaceId="ws_1" canManage canOffer onOpen={() => undefined} />);
    expect(await screen.findByText(/looks after no other businesses/)).toBeInTheDocument();
  });
});
