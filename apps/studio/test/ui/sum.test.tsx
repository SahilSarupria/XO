/**
 * ADR 0160 to 0163 in Studio: a sum as something to touch. The answer large, a slope to pull, bars of what it is made of, the numbers as tiles; turned round,
 * laid out by hand, kept, and a price page with who asked there. The answers are what a real API gave for made-up sums (sum.fixture.json).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseSum, type SumTileWire } from '../../src/platform/wire-sums';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import { AskedForPrice, besides, SumCard } from '../../src/ui/sums/SumCard';
import { readOut } from '../../src/ui/sums/Slope';
import { nudged, stepOf } from '../../src/ui/sums/Tiles';
import json from './sum.fixture.json';

const data = json as unknown as Record<string, any>;
const sumOf = (k: string) => data[k].answer?.sum ?? data[k].sum;
beforeAll(() => {
  URL.createObjectURL = () => 'blob:file';
  URL.revokeObjectURL = () => undefined;
});
function api(id: string, more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const routes: Record<string, unknown> = {
    'GET /sums': data['lines'],
    [`GET /sums/${id}/look`]: data['look'],
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (/\/file$/.test(path))
      return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="Sum.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { sum?: { sumId: string }; status?: number } | undefined;
    if (method === 'POST' && answer?.sum?.sumId === id) routes[`GET /sums/${id}`] = { sum: answer.sum };
    return new Response(JSON.stringify(answer ?? { error: { code: 'NOT_FOUND', message: 'nothing here' } }), {
      status: answer?.status ?? (answer === undefined ? 404 : 200),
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
const see = (more: Partial<SeeActions> = {}): SeeActions => ({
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
});
const card = () => screen.getAllByRole('article')[0]!;
const setup = (s: any, more: Record<string, unknown> = {}, props: Record<string, unknown> = {}, act = see()) => {
  const a = api(s.sumId, { [`GET /sums/${s.sumId}`]: { sum: s }, ...more });
  a.show(<SumCard sum={parseSum(s)} see={act} {...props} />);
  return { ...a, user: userEvent.setup(), do: () => a.sent.filter((x) => x.path.endsWith('/do')).map((x) => x.body.change) };
};
const tile = (name: RegExp) => within(screen.getByRole('list', { name: 'The numbers' })).getByRole('button', { name, expanded: false });

describe('a sum in the chat', () => {
  it('shows the answer large, says once what it says, and lets the point be pulled with nothing changed', async () => {
    const made = sumOf('made');
    const a = api(made.sumId, { [`GET /sums/${made.sumId}`]: { sum: made } });
    const answer = parseAskReply(data['made']) as Exclude<AskAnswer, { kind: 'answer' }>;
    a.show(<AnswerCard answer={answer} actions={{ see: see() } as unknown as AskActions} />);
    expect(within(card()).getByText('93 tickets', { selector: '.su-big b' })).toBeInTheDocument();
    expect(within(card()).getByText('cover it, with £8.60 over')).toBeInTheDocument();
    const pull = screen.getByRole('slider', { name: 'Pull: Tickets' });
    const at = sumOf('made').curves[0].points.findIndex((p: unknown[]) => p[0] === 150);
    expect(at).toBeGreaterThan(0);
    fireEvent.change(pull, { target: { value: String(at) } });
    // 150 × 12 − 940 − 150 × 1.80
    expect(pull).toHaveAttribute('aria-valuetext', '150 tickets: £590 left over');
    expect(screen.getByText('£590 left over')).toBeInTheDocument();
    // the number that is found is only looked along
    expect(screen.queryByRole('button', { name: /^Take/ })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to 93 tickets' }));
    expect(screen.queryByText('£590 left over')).not.toBeInTheDocument();
    expect(a.sent).toEqual([]);
  });
  it('says of each number whether it comes in or goes out, and takes a touch', async () => {
    const s = setup(sumOf('made'), { [`POST /sums/${sumOf('made').sumId}/do`]: data['dearer'] });
    expect(tile(/^Price per ticket.*comes in/)).toBeInTheDocument();
    expect(tile(/^Band.*goes out/)).toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'Price per ticket: a little more' }));
    await waitFor(() => expect(within(card()).getByText('78 tickets', { selector: '.su-big b' })).toBeInTheDocument());
    expect(s.do()).toEqual([{ kind: 'set', id: 'q1', value: 13 }]);
    expect(within(card()).getByRole('status')).toHaveTextContent('Price per ticket: £14 per ticket.');
    expect(within(card()).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
  it('pulls along another number, takes it, and turns the sum round', async () => {
    const s = setup(sumOf('job'), { [`POST /sums/${sumOf('job').sumId}/do`]: data['job'].answer });
    // what it is made of, each part to be touched
    expect(screen.getByRole('button', { name: 'Comes to: Hours, £210' })).toBeInTheDocument();
    await s.user.click(tile(/^Hours/));
    const pull = screen.getByRole('slider', { name: 'Pull: Hours' });
    fireEvent.change(pull, {
      target: {
        value: String(
          sumOf('job')
            .curves.find((c: any) => c.name === 'Hours')
            .points.findIndex((p: unknown[]) => p[0] === 9),
        ),
      },
    });
    await s.user.click(screen.getByRole('button', { name: 'Take 9 hours' }));
    await waitFor(() => expect(s.do()).toEqual([{ kind: 'set', id: 'q2', value: 9 }]));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find this instead' })).toBeEnabled());
    await s.user.click(screen.getByRole('button', { name: 'Find this instead' }));
    await waitFor(() => expect(s.do()[1]).toEqual({ kind: 'turn', id: 'q2' }));
  });
  it('takes a number out of the lists here, and says where it is from', async () => {
    const id = sumOf('job').sumId;
    const s = setup(sumOf('job'), { [`GET /sums/${id}/figures/q2`]: data['figures'], [`POST /sums/${id}/do`]: data['looked'] });
    await s.user.click(tile(/^Hours/));
    await s.user.click(screen.getByRole('button', { name: 'From our lists' }));
    const first = data['figures'].figures[0];
    await s.user.click(await screen.findByRole('button', { name: new RegExp(first.ask) }));
    await waitFor(() => expect(s.do()).toEqual([{ kind: 'figure', id: 'q2', ask: first.ask }]));
    expect(await screen.findByText(/Out of “Jobs”, looked up again each time/)).toBeInTheDocument();
  });
  it('shows what moves it most, and how it is worked out', () => {
    setup(sumOf('made'), {}, { open: 'most' });
    const most = screen.getByRole('region', { name: 'What moves it most' });
    expect(within(most).getAllByRole('button')[0]).toHaveAccessibleName(
      /^Price per ticket: 10% less \+\d+ tickets, 10% more −\d+ tickets$/,
    );
    expect(document.querySelectorAll('.su-worked li')).toHaveLength(3);
    expect(document.querySelector('.su-worked li')!.textContent).toBe('Tickets93×Price per ticket£12Comes in £1,116');
  });
  it('asks whether numbers it laid out itself are right, and lets each be put elsewhere', async () => {
    const b = sumOf('unsure');
    const s = setup(
      b,
      { [`POST /sums/${b.sumId}/do`]: { status: 412, error: { code: 'PRECONDITION_FAILED', message: 'Say what each one brings in.' } } },
      { open: 'board', said: data['unsure'].answer.said, quiet: true },
    );
    expect(document.querySelector('.su-big')).toHaveAttribute('data-unsure', 'true');
    const kids = screen.getByRole('group', { name: 'Where £1.50 a pack belongs' });
    expect(within(kids).getByRole('button', { name: 'comes in' })).toHaveAttribute('aria-pressed', 'true');
    await s.user.click(within(kids).getByRole('button', { name: 'goes out' }));
    // what is missing is said beside them, and they lie where they were put
    expect(await screen.findByText('Say what each one brings in.')).toBeInTheDocument();
    expect(within(kids).getByRole('button', { name: 'goes out' })).toHaveAttribute('aria-pressed', 'true');
    expect(s.do()[0]).toMatchObject({
      kind: 'board',
      find: 'many',
      chips: [
        { id: 'c1', place: 'out' },
        { id: 'c2', place: 'many' },
        { id: 'c3', place: 'out', by: ['c2', 'x'] },
      ],
    });
  });
  it('is right once somebody says so', async () => {
    const b = sumOf('unsure');
    const s = setup(b, { [`POST /sums/${b.sumId}/do`]: data['sure'] }, { open: 'board' });
    expect(screen.queryByRole('button', { name: 'Keep it' })).not.toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'That is right' }));
    expect(await screen.findByRole('button', { name: 'Keep it' })).toBeInTheDocument();
    expect(s.do()).toEqual([{ kind: 'sure' }]);
    expect(document.querySelector('.su-big')).toHaveAttribute('data-unsure', 'false');
  });
  it('shows only how it read a sum it is not sure of, and the rest once somebody says that it is right', async () => {
    const made = { ...sumOf('made'), unsure: true };
    const s = setup(
      made,
      { [`POST /sums/${made.sumId}/do`]: { sum: sumOf('made'), said: '' } },
      { said: 'XO read it like this. Is that how you meant it?', quiet: true },
    );
    const read = screen.getByRole('region', { name: 'How XO read it' });
    expect(within(read).getAllByRole('listitem')).toHaveLength(3);
    expect(document.querySelector('.su-big')).toHaveAttribute('data-unsure', 'true');
    // one question at a time: no slope, no tiles, nothing to keep yet
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'The numbers' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep it' })).not.toBeInTheDocument();
    expect(within(read).getByRole('button', { name: 'Not right?' })).toBeInTheDocument();
    await s.user.click(within(read).getByRole('button', { name: 'That is right' }));
    expect(await screen.findByRole('button', { name: 'Keep it' })).toBeInTheDocument();
    expect(s.do()).toEqual([{ kind: 'sure' }]);
    expect(screen.getByRole('list', { name: 'The numbers' })).toBeInTheDocument();
  });
  it('only shows to whoever may not change it', () => {
    setup(sumOf('job'), {}, {}, see({ canAuthor: false }));
    expect(screen.queryByRole('button', { name: /a little more/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Keep it' })).not.toBeInTheDocument();
  });
});

describe('a calculator of the team', () => {
  it('is kept under what one would say, and used again as a sum of its own', async () => {
    const id = sumOf('job').sumId;
    const s = setup(sumOf('job'), { [`POST /sums/${id}/do`]: data['kept'], [`POST /sums/${id}/use`]: data['used'] });
    await s.user.click(screen.getByRole('button', { name: 'Keep it' }));
    await s.user.click(screen.getByRole('button', { name: 'Keep it for the team' }));
    await waitFor(() => expect(s.do()).toEqual([{ kind: 'keep', name: 'Price a job' }]));
    expect(await screen.findByText(/Calculator of the team/)).toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'Use it now' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(screen.getByText(/With “Price a job”/)).toBeInTheDocument();
  });
  it('has a page for customers: what they set and how far, never the costs unless chosen, and its link', async () => {
    const id = sumOf('kept').sumId;
    const s = setup(sumOf('kept'), { [`POST /sums/${id}/page`]: data['page'] });
    await s.user.click(screen.getByRole('button', { name: 'A page for customers' }));
    const panel = screen.getByRole('region', { name: 'A page for customers' });
    expect(within(panel).getByRole('checkbox', { name: /^Hours/ })).toBeChecked();
    expect(within(panel).getByRole('checkbox', { name: /^Materials/ })).not.toBeChecked();
    await s.user.click(within(panel).getByRole('checkbox', { name: /^Materials/ }));
    expect(within(panel).getByText('Customers would see and set materials.')).toBeInTheDocument();
    await s.user.click(within(panel).getByRole('checkbox', { name: /^Materials/ }));
    expect(await within(panel).findByTitle(/Their page/)).toBeInTheDocument();
    await s.user.click(within(panel).getByRole('button', { name: 'Open the page' }));
    await waitFor(() =>
      expect(s.sent.at(-1)!.body).toMatchObject({ on: true, title: 'Price a job', asks: [{ id: 'q2', label: 'Hours', low: 0, high: 12 }] }),
    );
    expect(await screen.findByRole('button', { name: 'Copy the link' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close the page' })).toBeInTheDocument();
  });
  it('is shown on Home when somebody asked for a price, and answers them with a letter to read', async () => {
    const id = sumOf('asked').sumId;
    const waiting = { sums: [{ ...data['lines'].sums[0], waiting: 1, enquiries: 1 }] };
    const a = api(id, {
      'GET /sums': waiting,
      [`GET /sums/${id}`]: data['asked'],
      [`POST /sums/${id}/enquiries/${sumOf('asked').enquiries[0].id}`]: data['written'],
    });
    const user = userEvent.setup();
    a.show(<AskedForPrice see={see()} />);
    await user.click(await screen.findByRole('button', { name: /Price a job.*1 person asked for a price/ }));
    const asked = await screen.findByRole('region', { name: 'Who asked for a price' });
    // (8 × 35 + 80) × 1.2
    expect(asked).toHaveTextContent('Mira Holt£432');
    expect(asked).toHaveTextContent('The stairs are narrow.');
    await user.click(within(asked).getByRole('button', { name: 'Write to Mira Holt' }));
    expect(await screen.findByText(/thank you for asking about/)).toBeInTheDocument();
    expect(a.sent.map((x) => x.body)).toEqual([{ write: true }]);
  });
});

describe('small things', () => {
  it('reads out what a point is worth', () => {
    expect(readOut('Left over', '−£130', -130)).toBe('£130 short');
    expect(readOut('Left over', '£154', 154)).toBe('£154 left over');
    expect(readOut('Comes to', '£40', 40)).toBe('Comes to £40');
    expect(readOut('Tickets', '61 tickets', 61)).toBe('61 tickets');
  });
  it('says the answer once', () => {
    expect(besides('It comes to £348.', { words: '£348', name: 'Comes to' })).toBe('');
    expect(besides('Price per scarf: £25.', { words: '£25', name: 'Price per scarf' })).toBe('Price per scarf');
    expect(besides('Both come to the same.', { words: '£0', name: 'Difference' })).toBe('Both come to the same.');
  });
  it('steps as one would count: from £12.40 to £13, and never under nothing', () => {
    const t = (value: number, more: Partial<SumTileWire> = {}): SumTileWire => ({
      id: 'q1',
      name: 'x',
      kind: 'money',
      words: '',
      value,
      whole: false,
      off: false,
      found: false,
      turns: true,
      low: 0,
      high: 1,
      step: 5,
      ...more,
    });
    expect([
      stepOf(t(12)),
      stepOf(t(600)),
      stepOf(t(0.85)),
      stepOf(t(93, { kind: 'number', whole: true })),
      stepOf(t(20, { kind: 'percent' })),
    ]).toEqual([1, 50, 0.05, 5, 1]);
    expect([nudged(t(12.4), 1), nudged(t(12.4), -1), nudged(t(0.5), -1), nudged(t(0), -1)]).toEqual([13, 12, 0.45, 0]);
  });
});
