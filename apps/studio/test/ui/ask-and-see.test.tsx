/**
 * ADR 0130 to 0132 in Studio: pictures in the chat, the words of a business, what waits, everything XO does, and apps. The answers are what
 * a real API gave for a made-up bike shop (ask-and-see.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parsePicture, type PictureWire } from '../../src/platform/wire-pictures';
import { keepAppSignIn, AppSignedInGate } from '../../src/ui/AppSignedIn';
import { AppsScreen } from '../../src/ui/AppsScreen';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { Board, HomePictures } from '../../src/ui/pictures/Board';
import { OurWords } from '../../src/ui/pictures/OurWords';
import { figure, PictureBody, short } from '../../src/ui/pictures/Picture';
import { SessionProvider } from '../../src/ui/session';
import data from './ask-and-see.fixture.json';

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

describe('a picture in the chat (ADR 0131)', () => {
  it('says the figure first, opens the rows behind a bar, and goes on by a tap', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    const a = api({ 'POST /pictures/behind': data.behind, 'POST /pictures/draw': data.changed, 'POST /board': data.board });
    a.show(<AnswerCard answer={answerOf(data.compare)} actions={all} />);
    const card = screen.getByRole('article', { name: 'Takings (£) by shop: November 2026' });
    expect(within(card).getByText('£26,634')).toBeInTheDocument();
    expect(within(card).getByText('from October 2026')).toBeInTheDocument();
    // tapping a bar opens the rows it is made of
    await user.click(within(card).getByRole('button', { name: /^Leith: £8,731/ }));
    expect(await within(card).findByText('30 rows of sales.csv')).toBeInTheDocument();
    expect(a.sent.at(-1)).toMatchObject({ path: '/pictures/behind', body: { key: 'leith' } });
    // the next look is one tap away, and the next words are then about it
    await user.click(within(card).getByRole('button', { name: 'What changed' }));
    expect(await screen.findByText('Down £15,977 in all. Leith moved the most: down £9,978.')).toBeInTheDocument();
    expect(see.look).toHaveBeenLastCalledWith(expect.objectContaining({ order: 'change' }));
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Cowgate has the most: £10,978, 41% of all.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep on Home' }));
    expect(await screen.findByRole('button', { name: 'On Home' })).toBeDisabled();
    // how it was worked out is there for whoever wants it
    expect(screen.queryByText(/no AI model did/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'How' }));
    expect(screen.getByText(/XO added it up; no AI model did/)).toBeInTheDocument();
  });

  it('says what a line shows to whoever cannot see it, and that the last month is not over', () => {
    const a = answerOf(data.months);
    if (a.kind !== 'show') throw new Error('a picture');
    api({}).show(<PictureBody picture={a.picture} />);
    const img = screen.getByRole('img', { name: /Takings \(£\) by month\. Highest in Jul 2026/ });
    expect(img.querySelectorAll('.pic-line-open')).toHaveLength(1);
    expect(a.picture.says).toMatch(/Dec 2026 so far/);
  });

  it('writes figures the way the file does', () => {
    const inr = { kind: 'money', sign: '₹', grouping: 'indian', places: 2 } as const;
    expect([figure(1677710, inr), short(1677710, inr), figure(-12.5, inr), figure(null, inr)]).toEqual([
      '₹16,77,710',
      '₹16.8L',
      '−₹12.50',
      'nothing',
    ]);
    const gbp = { kind: 'money', sign: '£', grouping: 'western', places: 2 } as const;
    expect([short(16455, gbp), short(0, gbp), short(2_400_000, gbp)]).toEqual(['£16.5k', '£0', '£2.4m']);
  });

  it('shows what could not be counted in, and a table as a table', () => {
    const p: PictureWire = parsePicture({
      as: 'table',
      title: 'Costs',
      unit: { kind: 'number', grouping: 'western', places: 0 },
      columns: ['Day', 'Cost'],
      rows: [['2026-12-01', '10']],
      from: { name: 'Costs', source: 'costs.csv', rows: 1, of: 3 },
      read: 'The rows.',
      leftOut: [{ why: 'no_day', rows: 2 }],
    });
    const { all } = actions();
    api({}).show(
      <AnswerCard answer={{ kind: 'show', view: { as: 'table' }, picture: p, next: [], ours: [], byModel: false }} actions={all} />,
    );
    expect(screen.getByText('2 rows say no day. Not counted in.', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '2026-12-01' })).toBeInTheDocument();
  });
});

describe('the words of a business (ADR 0131)', () => {
  it('is asked what a word means once, keeps it for everybody and asks the question again', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    const a = api({ 'POST /our-words': data.word });
    a.show(<AnswerCard answer={answerOf(data.mean)} actions={all} />);
    expect(screen.getByText('What does “turnover” mean here?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Takings (£)' }));
    await waitFor(() => expect(see.ask).toHaveBeenCalledWith('turnover by shop', {}));
    expect(a.sent).toEqual([
      { path: '/our-words', body: { word: 'turnover', means: { kind: 'column', source: 'sales.csv', column: 'Takings (£)' } } },
    ]);
  });
  it('is only for this question where somebody says so, or may only look', async () => {
    const user = userEvent.setup();
    const { see, all } = actions({ canAuthor: false });
    const a = api({});
    a.show(<AnswerCard answer={answerOf(data.mean)} actions={all} />);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Takings (£)' }));
    expect(see.ask).toHaveBeenCalledWith('turnover by shop', {
      meaning: { word: 'turnover', means: expect.objectContaining({ column: 'Takings (£)' }) },
    });
    expect(a.sent).toEqual([]);
  });
  it('asks which file where several could be meant, and lists what was learned', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    const first = api({}).show(<AnswerCard answer={answerOf(data.which)} actions={all} />);
    await user.click(screen.getByRole('button', { name: 'Sales' }));
    expect(see.ask).toHaveBeenCalledWith('which day of the week is busiest?', { view: expect.objectContaining({ table: 'f:sales.csv#' }) });
    first.unmount();
    api({ 'GET /our-words': data.words }).show(<OurWords workspaceId="ws_1" canWrite />);
    expect(await screen.findByText('turnover')).toBeInTheDocument();
    expect(screen.getByText('Takings (£)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take back what “turnover” means' })).toBeInTheDocument();
  });
});

describe('the rest of the chat (ADR 0130, 0132)', () => {
  it('shows what waits as cards, and opens each where it is decided', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    api({}).show(<AnswerCard answer={answerOf(data.waiting)} actions={all} />);
    expect(screen.getByText('thing needs you')).toBeInTheDocument();
    // the run is not one this person sees as waiting any more, so it is opened rather than decided here
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(see.open).toHaveBeenCalledWith('tasks');
  });
  it('shows everything XO does, each a way in', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    api({}).show(<AnswerCard answer={{ kind: 'menu' }} actions={all} />);
    await user.click(screen.getByRole('button', { name: /^Ask your numbers/ }));
    expect(see.fill).toHaveBeenCalledWith('How much ');
    await user.click(screen.getByRole('button', { name: /^XO by email/ }));
    expect(see.open).toHaveBeenCalledWith('settings', 'XO by email');
    await user.click(screen.getByRole('button', { name: /^What needs me/ }));
    expect(see.ask).toHaveBeenCalledWith('What needs my attention today?');
  });
  it('offers to plug in an app whose address was pasted, to whoever may', async () => {
    const user = userEvent.setup();
    const { see, all } = actions();
    const one = api({}).show(<AnswerCard answer={{ kind: 'plug', host: 'mcp.rides.example' }} actions={all} />);
    await user.click(screen.getByRole('button', { name: 'Plug it in' }));
    expect(see.plug).toHaveBeenCalledWith('mcp.rides.example');
    one.unmount();
    api({}).show(<AnswerCard answer={{ kind: 'plug', host: 'mcp.rides.example' }} actions={actions({ canManage: false }).all} />);
    expect(screen.getByRole('button', { name: 'Plug it in' })).toBeDisabled();
  });
});

describe('pictures on Home (ADR 0131)', () => {
  it('begins with a first look, and shows what a person keeps once there is something', async () => {
    const user = userEvent.setup();
    const pick = vi.fn();
    const one = api({ 'GET /board': data.noBoard, 'GET /pictures/first-look': data.look }).show(
      <HomePictures workspaceId="ws_1" canAuthor onPick={pick} />,
    );
    const list = await screen.findByRole('list', { name: 'Pictures of your numbers' });
    await user.click(within(list).getByRole('button', { name: /^Takings \(£\) by month/ }));
    expect(pick).toHaveBeenCalledWith('Takings (£) by month', expect.objectContaining({ as: 'line' }));
    one.unmount();
    api({ 'GET /board': data.board, 'GET /pictures/first-look': data.look }).show(
      <HomePictures workspaceId="ws_1" canAuthor onPick={pick} />,
    );
    expect(await screen.findByRole('region', { name: 'Pictures you keep' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Pictures of your numbers' })).not.toBeInTheDocument();
  });
  it('says why one cannot be drawn any more, and lets it be taken off', async () => {
    const user = userEvent.setup();
    const pin = data.board.board[0]!;
    const broken = { board: [{ ...pin, picture: null, problem: 'Sales.csv has no column “Takings (£)” any more.' }], room: 39 };
    const a = api({ 'GET /board': broken, [`POST /board/${pin.pinId}/end`]: data.noBoard });
    a.show(<Board workspaceId="ws_1" canAuthor onPick={vi.fn()} />);
    expect(await screen.findByText(/no column “Takings/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^More for/ }));
    await user.click(screen.getByRole('menuitem', { name: 'Take off Home' }));
    await waitFor(() => expect(a.sent.map((s) => s.path)).toEqual([`/board/${pin.pinId}/end`]));
  });
});

describe('apps by the address an assistant was given (ADR 0130)', () => {
  it('plugs one in, tries a look-up and keeps it up to date', async () => {
    const user = userEvent.setup();
    const at = `/plugs/${data.app.plugId}`;
    const a = api({
      'GET /plugs': data.noApps,
      'POST /plugs': data.app,
      [`GET ${at}`]: data.app,
      [`POST ${at}/try`]: data.tried,
      [`POST ${at}/look-ups`]: data.keptApp,
    });
    a.show(<AppsScreen workspaceId="ws_1" canManage onAsk={vi.fn()} />);
    await user.type(await screen.findByLabelText('The address you gave Claude or ChatGPT'), 'https://mcp.rides.example/mcp');
    a.routes['GET /plugs'] = data.apps;
    await user.click(screen.getByRole('button', { name: 'Plug in' }));
    const app = await screen.findByRole('region', { name: 'Rides' });
    expect(within(app).getByText(/1 more would change something in Rides/)).toBeInTheDocument();
    await user.click(within(app).getByRole('button', { name: /^Bookings/ }));
    await user.click(within(app).getByRole('button', { name: 'Try it' }));
    expect(await within(app).findByRole('cell', { name: 'Sunday ride' })).toBeInTheDocument();
    await user.click(within(app).getByRole('button', { name: 'Keep it up to date' }));
    expect(await within(app).findByRole('list', { name: 'Kept up to date' })).toBeInTheDocument();
    expect(a.sent.at(-1)).toEqual({ path: `${at}/look-ups`, body: { tool: 'list_bookings', filled: {}, name: 'Bookings', every: 'day' } });
  });
  it('sends a person to sign in, and takes them back with nothing left in the address', async () => {
    const user = userEvent.setup();
    const at = `/plugs/${data.app.plugId}`;
    const go = vi.fn();
    const closed = { ...data.app, state: 'sign_in', way: 'sign_in', tools: [], offers: 0 };
    const a = api({
      'GET /plugs': { ...data.apps, apps: [closed] },
      [`GET ${at}`]: closed,
      [`POST ${at}/sign-in`]: { address: 'https://rides.example/authorize?x=1' },
    });
    const one = a.show(<AppsScreen workspaceId="ws_1" canManage onAsk={vi.fn()} go={go} />);
    await user.click(await screen.findByRole('button', { name: /^Rides/ }));
    await user.click(await screen.findByRole('button', { name: 'Sign in to Rides' }));
    expect(go).toHaveBeenCalledWith('https://rides.example/authorize?x=1');
    one.unmount();

    window.history.replaceState(null, '', `/app-signed-in?state=ws_1.${data.app.plugId}.r&code=c-123&iss=https%3A%2F%2Frides.example`);
    keepAppSignIn();
    expect(window.location.search).toBe('');
    const b = api({ 'POST /plugs/signed-in': data.app });
    b.show(
      <AppSignedInGate account={null}>
        <p>the workspace</p>
      </AppSignedInGate>,
    );
    expect(await screen.findByText('the workspace')).toBeInTheDocument();
    expect(b.sent).toEqual([
      { path: '/plugs/signed-in', body: { state: `ws_1.${data.app.plugId}.r`, code: 'c-123', iss: 'https://rides.example' } },
    ]);
    expect(`${window.location.pathname}${window.location.search}`).toBe(`/w/ws_1/sources/apps?app=${data.app.plugId}`);
    window.history.replaceState(null, '', '/');
  });
});
