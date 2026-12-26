/**
 * ADR 0133 to 0135 in Studio: what a person wants as parts to tap, the ways with the best first, from a choice to a yes in the same card,
 * tell me when, what is going and what XO did. The answers are what a real API gave for a made-up bike shop (ways.fixture.json).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import { filled } from '../../src/ui/ways/Letter';
import { News } from '../../src/ui/ways/Told';
import { csvOf } from '../../src/ui/ways/WaysCard';
import json from './ways.fixture.json';

const data = json as unknown as Record<string, any>;
type Sent = { path: string; body: any };
function api(routes: Record<string, unknown>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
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
  return { sent, show, routes };
}
const answerOf = (x: unknown) => parseAskReply(x) as Exclude<AskAnswer, { kind: 'answer' }>;
const actions = (more: Partial<SeeActions> = {}) => {
  const see: SeeActions = {
    workspaceId: 'ws_1',
    canAuthor: true,
    canManage: true,
    ask: vi.fn(),
    fill: vi.fn(),
    look: vi.fn(),
    open: vi.fn(),
    plug: vi.fn(),
    plans: [],
    onDecided: vi.fn(),
    ...more,
  };
  return { see, all: { onGo: vi.fn(), onCreateWorkflow: async () => true, see } satisfies AskActions };
};
const MAIL = {
  credentials: [
    { credentialId: 'cred_1', provider: 'google', state: 'active', accountLabel: 'hello@harbour.example', capabilities: ['message.send'] },
  ],
};
const wf = data['approved'].workflow.workflowId as string;
const runId = data['run'].run.runId as string;
const ROUTES = {
  'GET /credentials': MAIL,
  'POST /ways': data['leith'],
  'POST /ways/rows': data['rows'],
  'POST /workflow-designs': data['design'],
  [`POST /workflow-designs/${data['design'].designs[0].designId}/approve`]: data['approved'],
  'GET /constructed-workflows': data['workflows'],
  [`PUT /constructed-workflows/${wf}/sending`]: {},
  [`GET /constructed-workflows/${wf}/sending`]: { state: 'on' },
  [`POST /constructed-workflows/${wf}/runs`]: data['run'],
  [`GET /constructed-workflows/${wf}/runs`]: { runs: [] },
  [`GET /constructed-workflows/${wf}/runs/${runId}`]: data['runNow'],
  [`GET /constructed-workflows/${wf}/runs/${runId}/messages`]: {
    messages: { ...data['messages'].messages, sending: { state: 'on' } },
    sending: { state: 'on' },
  },
  'POST /kept-goals': data['goal'],
  'POST /watches': data['kept'],
};

describe('say what you want, see the ways (ADR 0133)', () => {
  it('shows what XO understood, the rows, and the best way first with what it takes', async () => {
    const { all } = actions();
    api(ROUTES).show(<AnswerCard answer={answerOf(data['reach'])} actions={all} />);
    const card = screen.getByRole('article', { name: 'Ways to it' });
    const parts = within(card).getByRole('group', { name: /What XO understood/ });
    expect(within(parts).getByRole('button', { name: 'Repairs' })).toBeInTheDocument();
    expect(within(parts).getByRole('button', { name: 'status is Ready' })).toBeInTheDocument();
    expect(within(card).getByRole('img', { name: '5 of 40 rows' })).toBeInTheDocument();
    const best = within(card).getByRole('region', { name: 'Email them' });
    expect(within(best).getByText('Best for this')).toBeInTheDocument();
    expect(within(best).getByText(/1 row left out: no address/)).toBeInTheDocument();
    // the first email as its reader gets it, not a template
    const letter = within(best).getByRole('region', { name: 'The first of the emails' });
    expect(letter.textContent).toMatch(/Hello (?:Isla Reid|Callum Fraser|Priya Nair|Ewan Muir|Sofia Rossi)/);
    expect(letter.textContent).not.toMatch(/[{}]/);
    expect(await within(best).findByText('From hello@harbour.example')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Other ways' }).querySelectorAll('button').length).toBeGreaterThanOrEqual(3);
  });

  it('adds a condition by tapping, and counts again', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['reach'])} actions={all} />);
    await user.click(screen.getByRole('button', { name: 'only those…' }));
    await user.click(screen.getByRole('button', { name: 'Shop' }));
    await user.click(screen.getByRole('button', { name: 'Leith' }));
    expect(await screen.findByRole('button', { name: 'shop is Leith' })).toBeInTheDocument();
    expect(a.sent.at(-1)!.body.want.where.at(-1)).toEqual({ column: 'Shop', test: 'equals', value: 'Leith' });
    // and takes one away again
    await user.click(screen.getByRole('button', { name: 'Leave out “shop is Leith”' }));
    await waitFor(() => expect(a.sent.at(-1)!.body.want.where).toHaveLength(1));
  });

  it('sets it up with one tap, and what leaves is read and approved in the same card', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['reach'])} actions={all} />);
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.clear(screen.getByRole('textbox', { name: 'Subject' }));
    await user.type(screen.getByRole('textbox', { name: 'Subject' }), 'Ready for you');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: 'Write the 4 emails' }));
    expect(await screen.findByText(/Read them before they go/)).toBeInTheDocument();
    const design = a.sent.find((s) => s.path === '/workflow-designs')!;
    expect(design.body.way.message.subject).toBe('Ready for you');
    expect(design.body.way.want.act).toBe('reach');
    // the mailbox was switched on for it, and nothing was approved by the tap
    expect(a.sent.some((s) => s.path.endsWith('/sending') && s.body.credentialId === 'cred_1')).toBe(true);
    expect(a.sent.some((s) => s.path.includes('/approvals/'))).toBe(false);
    expect(screen.getByRole('button', { name: /Approve and send/ })).toBeInTheDocument();
  });

  it('says what it left out, what it cannot do, and never offers an email first on a “not” it did not understand', () => {
    const { all } = actions();
    const { unmount } = api(ROUTES).show(<AnswerCard answer={answerOf(data['lost'])} actions={all} />);
    expect(screen.getByText(/There was a “not” XO did not understand/)).toBeInTheDocument();
    expect(screen.getByText('Not used: “happy”')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Write the/ })).not.toBeInTheDocument();
    unmount();
    const { unmount: again } = api(ROUTES).show(<AnswerCard answer={answerOf(data['gap'])} actions={all} />);
    expect(screen.getByText(/XO cannot refund for you/)).toBeInTheDocument();
    again();
    api(ROUTES).show(<AnswerCard answer={answerOf(data['text'])} actions={all} />);
    expect(screen.getByText(/XO sends no text messages/)).toBeInTheDocument();
  });

  it('asks which list only where the words name none', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    const { want: _w, rows: _r, list: _l, message: _m, ...rest } = data['reach'].answer;
    const a = api({ ...ROUTES, 'POST /ways': { ways: data['reach'].answer } });
    a.show(<AnswerCard answer={answerOf({ answer: { ...rest, columns: [], ways: [], words: { where: [], when: '' } } })} actions={all} />);
    await user.click(within(screen.getByRole('list', { name: 'Choose one' })).getByRole('button', { name: 'Repairs' }));
    expect(await screen.findByRole('region', { name: 'Email them' })).toBeInTheDocument();
    expect(a.sent.at(-1)!.body).toMatchObject({ about: rest.lists.find((l: any) => l.name === 'Repairs').id });
  });

  it('shows the rows and gives them away as a file no spreadsheet runs', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    api(ROUTES).show(<AnswerCard answer={answerOf(data['reach'])} actions={all} />);
    await user.click(screen.getByRole('button', { name: /^See the list/ }));
    await user.click(screen.getByRole('button', { name: 'Show me' }));
    expect(await screen.findByRole('region', { name: 'The rows' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(csvOf(['a'], [['=1+1'], ['-5'], ['say "hi"'], ['-x']])).toBe('\ufeff"a"\r\n"\'=1+1"\r\n"-5"\r\n"say ""hi"""\r\n"\'-x"\r\n');
  });

  it('makes an aim a number to slide, and offers what does something about it', async () => {
    const user = userEvent.setup();
    const { all, see } = actions();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['aim'])} actions={all} />);
    const slide = screen.getByRole('slider', { name: 'How many it should be' });
    expect(slide).toHaveAttribute('max', '4');
    fireEvent.change(slide, { target: { value: '1' } });
    await user.click(within(screen.getByRole('region', { name: 'Aim for fewer' })).getByRole('button', { name: 'Make it a goal' }));
    expect(await screen.findByText(/at most 1$/)).toBeInTheDocument();
    expect(a.sent.at(-1)).toMatchObject({ path: '/kept-goals', body: { direction: 'down_to', target: 1, measure: { kind: 'rows' } } });
    await user.click(screen.getByRole('button', { name: 'Open goals' }));
    expect(see.open).toHaveBeenCalledWith('goals');
    await user.click(screen.getByRole('button', { name: 'And do something about it now' }));
    expect(screen.getByRole('region', { name: 'Email them' })).toBeInTheDocument();
  });

  it('leaves the doing to whoever may set work up', () => {
    const { all } = actions({ canManage: false });
    api(ROUTES).show(<AnswerCard answer={answerOf(data['reach'])} actions={all} />);
    expect(screen.getByText('Somebody who manages this workspace sets this up.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Write the/ })).not.toBeInTheDocument();
  });

  it('fills a letter from a row, and says the name of what the row was not given with', () => {
    render(<p data-testid="x">{filled('Dear {Name|there}, {#each}- {Job}{/each} {Total}', ['Name', 'Job'], ['', 'R-1'])}</p>);
    expect(screen.getByTestId('x').textContent).toBe('Dear there, - R-1 Total');
  });
});

describe('tell me when (ADR 0134)', () => {
  it('keeps what was asked for in words, with one tap', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    const a = api({ ...ROUTES, 'POST /watches': data['kept'] });
    const { unmount } = a.show(<AnswerCard answer={answerOf(data['tell'])} actions={all} />);
    const panel = screen.getByRole('region', { name: 'Tell me when' });
    expect(within(panel).getByRole('textbox', { name: 'Tell me when it is past' })).toHaveValue('2000');
    await user.click(within(panel).getByRole('button', { name: 'Tell me' }));
    expect(await screen.findByText(/XO will tell you/)).toBeInTheDocument();
    expect(a.sent.at(-1)!.body.on).toMatchObject({ kind: 'figure', than: 'over', n: 2000 });
    unmount();
    a.show(<AnswerCard answer={answerOf(data['monday'])} actions={all} />);
    await user.click(screen.getAllByRole('button', { name: 'every Monday' })[0]!);
    await waitFor(() => expect(a.sent.at(-1)!.body.on).toMatchObject({ kind: 'regular', schedule: { every: 'week', weekday: 1 } }));
  });

  it('says what is new on Home, and goes from there to what can be done about it', async () => {
    const user = userEvent.setup();
    const { see } = actions();
    const id = data['watches'].watches[0].watchId as string;
    const a = api({
      ...ROUTES,
      'GET /watches': data['watches'],
      'POST /ways': { ways: data['reach'].answer },
      [`POST /watches/${id}/seen`]: {},
    });
    a.show(<News see={see} />);
    const news = await screen.findByRole('article', { name: 'Repairs: status is Ready' });
    expect(news.textContent).toMatch(/R-3000/);
    await user.click(within(news).getByRole('button', { name: 'Do something about it' }));
    expect(await within(news).findByRole('region', { name: 'Email them' })).toBeInTheDocument();
    await user.click(within(news).getByRole('button', { name: 'Got it' }));
    expect(a.sent.at(-1)!.path).toBe(`/watches/${id}/seen`);
  });

  it('goes from rows that were asked for to the ways, in the same card', async () => {
    const user = userEvent.setup();
    const { all } = actions();
    const a = api({ ...ROUTES, 'POST /ways': data['shownWays'] });
    a.show(<AnswerCard answer={answerOf(data['shown'])} asked="which repairs are ready?" actions={all} />);
    await user.click(screen.getByRole('button', { name: 'Do something' }));
    expect(await screen.findByRole('article', { name: 'Ways to it' })).toBeInTheDocument();
    expect(a.sent.at(-1)!.body).toMatchObject({ text: 'which repairs are ready?' });
  });
});

describe('what is going, and what XO did (ADR 0135)', () => {
  it('shows everything that is kept going at a glance', async () => {
    const { all } = actions();
    api({
      'GET /constructed-workflows': data['workflows'],
      'GET /constructed-runs/recent': data['recent'],
      'GET /kept-goals': data['goals'],
      'GET /watches': data['watches'],
    }).show(<AnswerCard answer={answerOf(data['going'])} actions={all} />);
    expect(await screen.findByRole('img', { name: '1 run, 1 finished well' })).toBeInTheDocument();
    const sum = await screen.findByRole('list', { name: 'In all' });
    await waitFor(() => expect(sum.textContent).toMatch(/1workflow1goal1thing watched/));
  });

  it('counts finished work as a picture, with what an hour is made of', () => {
    const { all } = actions();
    api({}).show(<AnswerCard answer={answerOf(data['did'])} actions={all} />);
    const card = screen.getByRole('article', { name: /^What XO did in/ });
    expect(card.textContent).toMatch(/4emails sent/);
    expect(card.textContent).toMatch(/1thing noticed/);
    expect(within(card).getByText(/What failed, came back or was undone is not counted/)).toBeInTheDocument();
    expect(card.querySelectorAll('.wy-days i').length).toBeGreaterThanOrEqual(28);
  });
});
