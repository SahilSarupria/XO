/**
 * ADR 0118 to 0120 in Studio: questions from outside, what we said we would do, and companies whose work stopped.
 * The answers are what a real API gave for made-up companies (questions-quiet.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import data from './questions-quiet.fixture.json';
import { GoneQuiet } from '../../src/ui/GoneQuiet';
import { OwnWords } from '../../src/ui/OwnWords';
import { QuestionsScreen } from '../../src/ui/QuestionsScreen';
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
const [elm, alder] = data.desk.waiting;
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

describe('questions from outside', () => {
  const show = (over: Partial<Parameters<typeof QuestionsScreen>[0]> = {}, more: Record<string, unknown> = {}) => {
    const a = api({ 'GET /desk': data.desk, 'GET /companies': data.companies, ...more });
    a.show(<QuestionsScreen workspaceId="ws_1" canAnswer canManage {...over} />);
    return a;
  };

  it('puts what waits first, and takes an answer with a day and for everybody', async () => {
    const user = userEvent.setup();
    const path = `/desk/questions/${elm!.questionId}/answer`;
    const { sent } = show({}, { [`POST ${path}`]: { ...data.desk, waiting: [alder] } });
    const q = await screen.findByRole('article', { name: 'Elm Pharmacy asks' });
    expect(within(q).getByText('Can we pay in two parts this month?')).toBeInTheDocument();
    expect(screen.getByText(/through their assistant/)).toBeInTheDocument();
    await user.click(within(q).getByRole('button', { name: 'Answer' }));
    expect(within(q).getByText('Write the answer first.')).toBeInTheDocument();
    expect(sent).toEqual([]);
    await user.type(within(q).getByLabelText('Your answer'), 'Yes. We send the dates.');
    await user.click(within(q).getByRole('checkbox', { name: /We say we will do something/ }));
    await user.type(within(q).getByLabelText('What will we do?'), 'Send the dates');
    await user.type(within(q).getByLabelText('By which day?'), tomorrow);
    await user.click(within(q).getByRole('checkbox', { name: /Give everybody who asks/ }));
    await user.click(within(q).getByRole('button', { name: 'Answer' }));
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Elm Pharmacy asks' })).toBeNull());
    expect(sent).toEqual([
      {
        method: 'POST',
        path,
        body: {
          text: 'Yes. We send the dates.',
          word: { what: 'Send the dates', by: tomorrow },
          everybody: { question: 'Can we pay in two parts this month?' },
        },
      },
    ]);
  });

  it('makes an address, shows it once, for a person and for an assistant', async () => {
    const user = userEvent.setup();
    const { sent } = show({}, { 'POST /desk/links': data.made });
    await user.click(await screen.findByRole('button', { name: 'Let a company ask' }));
    const form = screen.getByRole('form', { name: 'Let a company ask' });
    expect(within(form).getByRole('checkbox', { name: 'Is this account really yours?' })).not.toBeChecked();
    await user.type(within(form).getByLabelText('Which company?'), 'Cedar Prints');
    await user.click(within(form).getByRole('checkbox', { name: 'Is this account really yours?' }));
    await user.click(within(form).getByRole('button', { name: 'Make their address' }));
    const given = await screen.findByRole('region', { name: 'The address for Alder Traders' });
    expect(within(given).getByText(/^https:\/\/xo\.northside\.example\/api\/ask\/ws_/)).toBeInTheDocument();
    expect(sent[0]).toEqual({
      method: 'POST',
      path: '/desk/links',
      body: { company: 'Cedar Prints', kinds: ['answers', 'open', 'received', 'account'] },
    });
    await user.click(within(given).getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(/^https:\/\/xo\.northside/)).toBeNull();
  });

  it('says how often each company asked, and lets a reader change nothing', async () => {
    show({ canAnswer: false, canManage: false });
    const who = await screen.findByRole('region', { name: 'Who may ask' });
    expect(within(who).getByText(/Asked XO 5 times and a person once in/)).toBeInTheDocument();
    for (const name of [/answer/i, /let a company/i, /new address/i, /^End/, /change/i, /take it back/i])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('what we said we would do', () => {
  it('names the late one first, keeps the first day, and settles', async () => {
    const user = userEvent.setup();
    const late = data.words.words.find((w) => w.state === 'late')!;
    const path = `/own-word/${late.wordId}`;
    const { sent, show } = api({
      'GET /own-word': data.words,
      [`POST ${path}`]: { ...data.words, words: data.words.words.filter((w) => w !== late) },
    });
    show(<OwnWords workspaceId="ws_1" canRecord />);
    const own = await screen.findByRole('region', { name: 'What you said you would do' });
    expect(own).toHaveTextContent('2 of 4 kept by the day first given');
    const [first] = within(own).getAllByRole('listitem');
    expect(first).toHaveTextContent(/Send the corrected note for AT-303Late/);
    await user.click(within(first!).getByRole('button', { name: 'It is done' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', path, body: { say: 'done' } }]));
    expect(within(own).queryByText('Send the corrected note for AT-303')).toBeNull();
  });
});

describe('gone quiet', () => {
  it('says what usually came and since when nothing has, and keeps why', async () => {
    const user = userEvent.setup();
    const [birch] = data.quiet.quiet;
    const path = `/quiet/${birch!.companyId}`;
    const why = [
      {
        companyId: birch!.companyId,
        company: 'Birch Foods',
        why: 'left',
        text: 'They wanted Sundays.',
        at: '2026-12-26T10:00:00.000Z',
        by: { me: true, here: true, name: null },
        until: null,
      },
    ];
    const { sent, show } = api({ 'GET /quiet': data.quiet, [`POST ${path}`]: { ...data.quiet, quiet: [], why } });
    const onCompany = vi.fn();
    show(<GoneQuiet workspaceId="ws_1" canSay onCompany={onCompany} />);
    const list = await screen.findByRole('region', { name: 'Gone quiet' });
    expect(list).toHaveTextContent(
      /Something usually comes about every month, about ₹18,000 each time\. Nothing has since .*, when 3 would usually have come\./,
    );
    expect(list).toHaveTextContent('1 other comes too seldom or too irregularly to say');
    await user.click(within(list).getByRole('button', { name: /Before you ring them/ }));
    expect(onCompany).toHaveBeenCalledWith('Birch Foods');
    await user.click(within(list).getByRole('button', { name: /I know why/ }));
    await user.click(within(list).getByRole('radio', { name: /They left/ }));
    await user.type(within(list).getByLabelText('In your words'), 'They wanted Sundays.');
    await user.click(within(list).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent).toEqual([{ method: 'POST', path, body: { ledgerId: birch!.ledgerId, why: 'left', text: 'They wanted Sundays.' } }]),
    );
    expect(await within(list).findByText(/Everybody XO can watch is coming as usual/)).toBeInTheDocument();
  });

  it('takes no room where nothing was ever quiet', async () => {
    const { show } = api({ 'GET /quiet': { ...data.quiet, quiet: [] } });
    show(<GoneQuiet workspaceId="ws_1" canSay onCompany={() => undefined} />);
    await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  });
});
