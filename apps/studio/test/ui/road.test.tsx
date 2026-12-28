/**
 * ADR 0152 to 0155 in Studio: a plan that leads to a day. The rope says how much time is left, a step is opened by a tap and changed with one
 * more, what still makes the day is taken from a list, people are asked after a look at what they see, and what they said comes in by itself.
 * The answers are what a real API gave for a made-up café (road.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseRoad } from '../../src/platform/wire-roads';
import { AnswerCard, AskTurns, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { OnTheWay, RoadCard } from '../../src/ui/roads/RoadCard';
import { mood, spareWords } from '../../src/ui/roads/Rope';
import { SessionProvider } from '../../src/ui/session';
import json from './road.fixture.json';

const data = json as unknown as Record<string, any>;
const MADE = data['made'].answer.road;
const USED = data['used'].road;
const LATE = data['late'].answer.road;
const ID = MADE.roadId as string;
const EMPTY = data['empty'].answer.road;
beforeAll(() => {
  URL.createObjectURL = () => 'blob:file';
  URL.revokeObjectURL = () => undefined;
});
function api(more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const routes: Record<string, unknown> = {
    [`GET /roads/${ID}`]: { road: USED, said: '' },
    [`GET /roads/${ID}/letter`]: data['letter'],
    [`POST /roads/${ID}/use`]: data['used'],
    [`POST /roads/${ID}/do`]: { road: LATE, said: 'Changed.' },
    [`POST /roads/${ID}/way`]: data['way'],
    [`POST /roads/${ID}/send`]: data['sent'],
    [`POST /roads/${ID}/seen`]: { road: USED, said: '' },
    [`POST /roads/${ID}/again`]: data['again'],
    [`POST /roads/${EMPTY.roadId}/steps`]: data['steps'],
    'GET /roads': data['lines'],
    'GET /email/accounts': { accounts: [] },
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (path.endsWith('/file'))
      return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="Second cafe.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { road?: { roadId: string } } | undefined;
    if (method === 'POST' && answer?.road !== undefined) routes[`GET /roads/${answer.road.roadId}`] = { road: answer.road, said: '' };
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
const actions = (s: SeeActions): AskActions => ({ see: s }) as unknown as AskActions;
const card = () => screen.getAllByRole('article')[0]!;
const road = (r: unknown, more: Record<string, unknown> = {}, s = see()) => <RoadCard road={parseRoad(r)} see={s} {...more} />;

describe('a plan that leads to a day', () => {
  it('is read from the answer, shows how much time is left, and is taken up with one tap', async () => {
    const a = parseAskReply(data['made']) as Extract<AskAnswer, { kind: 'road' }>;
    const { sent, show } = api();
    show(<AnswerCard answer={a} actions={actions(see())} />);
    expect(within(card()).getByRole('heading', { name: 'Second café' })).toBeInTheDocument();
    expect(within(card()).getByRole('img', { name: /^From today to Sat .*: \d+ working days? to spare$/ })).toBeInTheDocument();
    const steps = within(card()).getByRole('region', { name: 'Steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(7);
    await userEvent.click(screen.getByText('How XO read it'));
    expect(screen.getByText(/Not steps: Risks/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use this plan' }));
    await screen.findByRole('button', { name: 'Ask how far they are' });
    expect(sent.map((x) => x.path)).toEqual([`/roads/${ID}/use`]);
  });

  it('opens a step by a tap: done, longer, later, who, what it waits for', async () => {
    const { sent, show } = api();
    show(road(USED));
    await userEvent.click(screen.getByRole('button', { name: /^Fit the kitchen, / }));
    const panel = screen.getByRole('group', { name: 'Fit the kitchen' });
    expect(within(panel).getByText('25 days')).toBeInTheDocument();
    expect(within(panel).getByText('Sign the lease')).toBeInTheDocument();
    expect(within(panel).getByText('Paint the front')).toBeInTheDocument();
    await userEvent.click(within(panel).getByRole('button', { name: 'A day more' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'long', step: 's3', days: 26 } }));
    await userEvent.click(within(screen.getByRole('group', { name: 'Fit the kitchen' })).getByRole('button', { name: 'a week' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'later', step: 's3', by: 5 } }));
    const now = () => screen.getByRole('group', { name: 'Fit the kitchen' });
    await userEvent.click(within(now()).getByRole('button', { name: 'Who' }));
    await userEvent.click(within(now()).getByRole('button', { name: 'Ben Rao' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'who', steps: ['s3'], who: ['Dev Shah', 'Ben Rao'] } }));
    await userEvent.click(within(now()).getByRole('button', { name: 'Does not wait for “Sign the lease”' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'free', step: 's3', on: ['s1'] } }));
    await userEvent.click(within(now()).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'done', steps: ['s3'] } }));
  });

  it('says when it is too late, and takes one of the ways that still make the day', async () => {
    const a = parseAskReply(data['late']) as Extract<AskAnswer, { kind: 'road' }>;
    const { sent, show } = api();
    show(<AnswerCard answer={a} actions={actions(see())} />);
    expect(screen.getByRole('img', { name: /working days too late$/ })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('“Fit the kitchen” is done on');
    const ways = screen.getByRole('region', { name: 'What still makes the day' });
    expect(within(ways).getAllByRole('listitem').length).toBeLessThanOrEqual(3);
    await userEvent.click(within(ways).getAllByRole('button', { name: /^Do this: / })[0]!);
    await waitFor(() => expect(sent).toEqual([{ path: `/roads/${ID}/way`, method: 'POST', body: { turns: LATE.ways[0].turns } }]));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'What still makes the day' })).not.toBeInTheDocument());
  });

  it('follows one person, and what holds the day', async () => {
    const { show } = api();
    show(road(LATE));
    const names = () =>
      within(screen.getByRole('region', { name: 'Steps' }))
        .getAllByRole('listitem')
        .map((x) => x.querySelector('.rd-name b')!.textContent);
    await userEvent.click(screen.getByRole('button', { name: /^Asha Ward: 3 open steps$/ }));
    expect(names().sort()).toEqual(['Hire two people', 'Sign the lease', 'Write the menu']);
    await userEvent.click(screen.getByRole('button', { name: /^Asha Ward: / }));
    await userEvent.click(screen.getByRole('button', { name: 'What holds the day' }));
    expect(names()).toEqual(['Sign the lease', 'Fit the kitchen', 'Paint the front', 'Test evening']);
  });

  it('shows what they will see before anybody is asked, and only those who are ticked', async () => {
    const { sent, show } = api();
    show(road(USED));
    await userEvent.click(screen.getByRole('button', { name: 'Ask how far they are' }));
    const box = await screen.findByRole('region', { name: 'What they are asked' });
    expect(within(box).getByTitle('Their page, 1 of 1')).toBeInTheDocument();
    expect(within(box).getByRole('button', { name: 'Dev Shah' })).toBeInTheDocument();
    await userEvent.click(within(box).getByRole('button', { name: 'Ben Rao' }));
    await userEvent.click(within(box).getByRole('button', { name: 'Get 2 letters ready' }));
    await waitFor(() =>
      expect(sent.at(-1)).toEqual({ path: `/roads/${ID}/send`, method: 'POST', body: { to: ['Asha Ward', 'Cleo Dahl'] } }),
    );
    expect(await screen.findByRole('region', { name: 'Waits for your yes' })).toBeInTheDocument();
  });

  it('says what they said, until it was seen', async () => {
    const { sent, show } = api();
    show(road(data['heard'].road));
    const news = screen.getByRole('region', { name: 'New from them' });
    expect(news).toHaveTextContent('Dev · Fit the kitchen: stuck, “The gas fitter has no time”');
    expect(within(card()).getByText('1 stuck')).toBeInTheDocument();
    await userEvent.click(within(news).getByRole('button', { name: 'Seen' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'New from them' })).not.toBeInTheDocument());
    expect(sent.at(-1)!.path).toBe(`/roads/${ID}/seen`);
  });

  it('asks for the steps where none were said, and then how long they take, one at a time', async () => {
    const { sent, show } = api({ [`POST /roads/${EMPTY.roadId}/do`]: data['steps'] });
    show(road(EMPTY));
    const box = screen.getByRole('textbox');
    expect(screen.getByRole('button', { name: 'Lay them out' })).toBeDisabled();
    await userEvent.type(box, 'pack the archive{enter}book the van, 3 days, Ben{enter}write to the neighbours{enter}move, 1 day');
    await userEvent.click(screen.getByRole('button', { name: 'Lay out 4 steps' }));
    const ask = await screen.findByRole('region', { name: 'One question' });
    expect(ask).toHaveTextContent('How long does “Pack the archive” take?');
    await userEvent.click(within(ask).getByRole('button', { name: '2 days' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'long', step: 's1', days: 2 } }));
    await userEvent.click(within(screen.getByRole('region', { name: 'One question' })).getByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('region', { name: 'One question' })).toHaveTextContent('How long does “Write to the neighbours” take?');
  });

  it('puts a step XO can do into the box, and makes the same plan again', async () => {
    const s = see();
    const { sent, show } = api();
    show(road(USED, {}, s));
    await userEvent.click(screen.getByRole('button', { name: /^Write the menu, / }));
    await userEvent.click(screen.getByRole('button', { name: 'XO can write it' }));
    expect(s.fill).toHaveBeenCalledWith('Write the menu, for Second café');
    await userEvent.click(screen.getByRole('button', { name: 'The same again' }));
    await userEvent.click(screen.getByRole('button', { name: 'A year on' }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(2));
    expect(sent.at(-1)).toEqual({ path: `/roads/${ID}/again`, method: 'POST', body: {} });
  });

  it('stands on Home with its rope, and can only be looked at by those who may not change it', async () => {
    const { show } = api();
    show(<OnTheWay see={see({ canAuthor: false, canManage: false })} />);
    const line = await screen.findByRole('button', { name: /Second café/ });
    expect(line).toHaveTextContent(/working days? to spare · next: /);
    await userEvent.click(line);
    expect(await screen.findByRole('region', { name: 'Steps' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use this plan' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^Sign the lease, / }));
    expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument();
  });

  it('says who handed a plan over, and lets it be taken up or put away', async () => {
    const line = { ...data['lines'].roads[0], used: false, handed: 'Claude' };
    const { sent, show } = api({
      'GET /roads': { roads: [line] },
      [`GET /roads/${ID}`]: { road: { ...MADE, handed: 'Claude' }, said: '' },
      [`DELETE /roads/${ID}`]: {},
    });
    show(<OnTheWay see={see()} />);
    const lane = await screen.findByRole('button', { name: /From Claude: take it up\?/ });
    await userEvent.click(lane);
    expect(await screen.findByRole('button', { name: 'Use this plan' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Not this one' }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: `/roads/${ID}`, method: 'DELETE' }));
  });

  it('says how long things took here before, next to a plan that is still open', () => {
    const { show } = api();
    show(<RoadCard road={parseRoad({ ...USED, factor: { times: 1.4, steps: 9 } })} see={see()} />);
    expect(screen.getByText(/Here, steps took/)).toHaveTextContent('Here, steps took 1.4 times as long as planned (9 so far).');
  });

  it('is ready for the day once only the day itself is left', () => {
    const { show } = api();
    show(<RoadCard road={parseRoad({ ...USED, ready: true, spare: 40 })} see={see()} />);
    expect(screen.getByRole('img', { name: /Ready for the day$/ })).toBeInTheDocument();
  });

  it('says loose, tight and late in words as well as in colour', () => {
    expect([5, 1, 0, -2].map(spareWords)).toEqual([
      '5 working days to spare',
      '1 working day to spare',
      'No day to spare',
      '2 working days too late',
    ]);
    expect([5, 1, 0, -2].map((spare) => mood({ spare, day: '2027-03-13' }))).toEqual(['loose', 'tight', 'tight', 'late']);
    expect(mood({ spare: 5 })).toBe('none');
  });
});

it('a long text that was pasted shows how it begins, and all of it with a tap', async () => {
  const text = Array.from({ length: 30 }, (_x, i) => `Line ${i + 1}`).join('\n');
  const { show } = api();
  show(
    <AskTurns
      turns={[{ id: 't1', question: text, answer: parseAskReply(data['made']) } as never]}
      actions={actions(see())}
      onDismiss={() => undefined}
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Show all of it' }));
  expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
});
