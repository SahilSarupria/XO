/**
 * ADR 0156 to 0159 in Studio: choosing between options. A tower for each, what counts as tiles that are touched, one question at a time, the spot in the offer
 * a figure comes from, the reason that is kept, and colleagues who say what counts for them. The answers are what a real API gave for made-up offers
 * (choice.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseChoice } from '../../src/platform/wire-choices';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import { ChoiceCard, ToDecide } from '../../src/ui/choices/ChoiceCard';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import { Typed } from '../../src/ui/Typed';
import json from './choice.fixture.json';

const data = json as unknown as Record<string, any>;
const choiceOf = (k: string) => data[k].answer?.choice ?? data[k].choice;
const MADE = choiceOf('made');
beforeAll(() => {
  URL.createObjectURL = () => 'blob:file';
  URL.revokeObjectURL = () => undefined;
});
function api(id: string, more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const got: string[] = [];
  const routes: Record<string, unknown> = {
    [`GET /choices/${id}/letter`]: data['letter'],
    [`POST /choices/${id}/do`]: data['price'],
    [`POST /choices/${id}/write`]: data['written'],
    [`POST /choices/${id}/people`]: data['people'],
    [`POST /choices/${id}/decide`]: data['decided'],
    [`POST /choices/${id}/look`]: data['look'],
    [`POST /choices/${id}/went`]: data['look'],
    'GET /choices': data['lines'],
    'GET /email/accounts': { accounts: [] },
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method === 'GET') got.push(path);
    if (/\/page\/|\/file$/.test(path))
      return new Response('png', { status: 200, headers: { 'content-disposition': 'attachment; filename="Summer party.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { choice?: { choiceId: string } } | undefined;
    if (method === 'POST' && answer?.choice !== undefined) routes[`GET /choices/${id}`] = { choice: answer.choice };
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
  return { sent, got, show };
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
const choice = (c: unknown, s = see(), more: Record<string, unknown> = {}) => <ChoiceCard choice={parseChoice(c)} see={s} {...more} />;
const setup = (c: any, more: Record<string, unknown> = {}, s = see()) => {
  const a = api(c.choiceId, { [`GET /choices/${c.choiceId}`]: { choice: c }, ...more });
  a.show(choice(c, s));
  return a;
};

describe('choosing between options', () => {
  it('is read from the answer: a tower for each, the first with its crown, and nothing filled in that nobody said', async () => {
    const a = parseAskReply(data['made']) as Extract<AskAnswer, { kind: 'choice' }>;
    const { show } = api(MADE.choiceId, { [`GET /choices/${MADE.choiceId}`]: { choice: MADE } });
    show(<AnswerCard answer={a} actions={actions(see())} />);
    await screen.findByRole('article');
    const all = within(card()).getByRole('list', { name: 'The options' });
    expect(
      within(all)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Harbour Hall, £1,200, comes first', 'The Old Mill, £950', 'School gym, £400']);
    // what one does not say is a block with a dashed edge, and no block of its own height
    expect(all.querySelectorAll('[data-open="true"]')).toHaveLength(1);
    expect(within(card()).getByText('Harbour Hall comes first.')).toBeInTheDocument();
  });

  it('says more of what counts with one tap on a tile, and one more sets how much', async () => {
    const { sent } = setup(MADE);
    await userEvent.click(screen.getByRole('button', { name: 'Kitchen: counts' }));
    expect(screen.getByRole('button', { name: 'The Old Mill, Kitchen not said' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'It has to be there' }));
    await waitFor(() => expect(sent.at(-1)!.body.change).toMatchObject({ kind: 'must', must: { op: 'is', value: true } }));
    await userEvent.click(screen.getByRole('button', { name: /^Price: / }));
    await userEvent.click(within(screen.getByRole('group', { name: 'How much Price counts' })).getByRole('button', { name: 'A lot' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'counts', aspect: 'cost', level: 3 } }));
    expect(await screen.findByText(/^The price counts a lot\./)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Take / })).toHaveLength(2);
  });

  it('asks which of two one would rather have, and says what the answer moved', async () => {
    const { sent } = setup(MADE, { [`POST /choices/${MADE.choiceId}/do`]: data['duel'] });
    const q = screen.getByRole('region', { name: 'One question' });
    expect(within(q).getByText('If only these two were left, which one?')).toBeInTheDocument();
    await userEvent.click(within(q).getByRole('button', { name: /^School gym: £800 less/ }));
    await waitFor(() => expect(sent.at(-1)!.body.change).toEqual({ kind: 'rather', win: MADE.duel.other, lose: MADE.duel.first }));
    expect(await screen.findByText('School gym comes first.')).toBeInTheDocument();
  });

  it('asks for money and number by the month, in the words of what is paid for', async () => {
    const c = choiceOf('shares');
    const { sent } = setup(c);
    const q = screen.getByRole('region', { name: 'One question' });
    expect(within(q).getByText('How much money goes through it a month?', { selector: 'p' })).toBeInTheDocument();
    // nothing is put forward while nobody can say what it costs
    expect(screen.queryByRole('button', { name: /^Take / })).not.toBeInTheDocument();
    await userEvent.type(within(q).getByRole('spinbutton'), '5000');
    await userEvent.click(within(q).getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ change: { kind: 'need', need: { sum: 5000, each: 'month' } } }));
  });

  it('sets a word as what has to be, where the options say it in words', async () => {
    const c = choiceOf('machine');
    const { sent } = setup(c);
    await userEvent.click(screen.getByRole('button', { name: 'Noise: counts' }));
    const has = screen.getByRole('group', { name: 'What Noise has to be' });
    expect(
      within(has)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['quiet or better', 'medium or better']);
    await userEvent.click(within(has).getByRole('button', { name: 'quiet or better' }));
    await waitFor(() => expect(sent.at(-1)!.body.change).toMatchObject({ kind: 'must', must: { op: 'most', value: 2 } }));
  });

  it('shows how a price comes about, piece by piece, and the spot in the offer it was read from', async () => {
    const c = choiceOf('quotes');
    const { got } = setup(c);
    await userEvent.click(screen.getByRole('button', { name: /^BrightClean Services Ltd, £10,080/ }));
    const panel = screen.getByRole('region', { name: 'BrightClean Services Ltd' });
    const parts = within(panel).getByRole('list', { name: 'How the price comes about' });
    expect(
      within(parts)
        .getAllByRole('listitem')
        .map((x) => x.querySelector('.ch-sum')?.textContent),
    ).toEqual(['£9,216', '£216', '£648']);
    await userEvent.click(within(parts).getAllByRole('button', { name: /stands in the offer$/ })[0]!);
    expect(await screen.findByRole('dialog', { name: /^BrightClean Services Ltd: / })).toBeInTheDocument();
    await waitFor(() => expect(got.some((p) => p.startsWith(`/choices/${c.choiceId}/page/`))).toBe(true));
  });

  it('writes to one of them, and the letter names none of the others', async () => {
    const { sent } = setup(MADE);
    await userEvent.click(screen.getByRole('button', { name: /^The Old Mill, / }));
    await userEvent.click(screen.getByRole('button', { name: 'Ask them something' }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: `/choices/${MADE.choiceId}/write`, body: { option: 'o2' } }));
    const letter = JSON.stringify(data['written'].draft.text);
    expect(letter).not.toMatch(/Harbour Hall|School gym/);
  });

  it('is decided by a person, with a few words why, and brought up again on a day', async () => {
    const { sent } = setup(MADE);
    await userEvent.click(screen.getByRole('button', { name: 'Take Harbour Hall' }));
    const why = screen.getByRole('form', { name: 'Take Harbour Hall' });
    await userEvent.type(within(why).getByRole('textbox', { name: 'Why Harbour Hall' }), 'Close to the station');
    await userEvent.click(within(why).getByRole('button', { name: 'Decided' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ option: 'o1', why: 'Close to the station' }));
    const kept = await screen.findByRole('region', { name: 'What was decided' });
    expect(within(kept).getByText('“Close to the station, and there is a kitchen”')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Take / })).not.toBeInTheDocument();
    await userEvent.click(within(kept).getByRole('button', { name: 'Look at it again some day' }));
    await userEvent.click(within(kept).getByRole('button', { name: 'in 6 months' }));
    await waitFor(() => expect(sent.at(-1)!.path).toBe(`/choices/${MADE.choiceId}/look`));
    expect(await screen.findByText(/XO brings it up on/)).toBeInTheDocument();
  });

  it('says when the day has come, and keeps how it went', async () => {
    const { sent } = setup({ ...choiceOf('look'), due: true });
    await userEvent.type(screen.getByRole('textbox', { name: 'What to remember' }), 'Book the kitchen early');
    await userEvent.click(within(screen.getByRole('group', { name: 'How it went' })).getByRole('button', { name: 'Well' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ how: 'well', note: 'Book the kitchen early' }));
  });

  it('lets colleagues say what counts for them: who is asked, what they see, and one link each', async () => {
    const { sent } = setup(MADE);
    await userEvent.click(screen.getByRole('button', { name: 'Ask the others' }));
    const box = await screen.findByRole('region', { name: 'Ask the others' });
    expect(within(box).getByText(/which never shows what anybody else said/)).toBeInTheDocument();
    await userEvent.type(within(box).getByRole('textbox', { name: 'Somebody else' }), 'Gran Ode');
    await userEvent.click(within(box).getByRole('button', { name: 'Add' }));
    await userEvent.click(within(box).getByRole('button', { name: 'Make their link' }));
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ path: `/choices/${MADE.choiceId}/people`, body: { names: ['Gran Ode'] } }));
    expect(await screen.findByRole('button', { name: 'Link for Gran' })).toBeInTheDocument();
  });

  it('shows what each of them said, and what they see differently', () => {
    const views = [
      { who: 'Asha Ward', at: '2026-12-28', counts: { cost: 3, a1: 1 }, pick: 'o3', why: 'We have no money this year', first: 'o3' },
      { who: 'Ben Rao', at: '2026-12-28', counts: { cost: 0, a1: 3 }, pick: 'o1', first: 'o1' },
    ];
    setup({ ...MADE, views, waits: ['Cleo Dahl'] });
    const box = screen.getByRole('region', { name: 'What counts for the others' });
    expect(within(box).getByText('price')).toBeInTheDocument();
    expect(within(box).getByText('We have no money this year')).toBeInTheDocument();
    expect(within(box).getByText('Still to say: Cleo.')).toBeInTheDocument();
  });

  it('puts people side by side, gives none a crown and offers none', () => {
    const c = choiceOf('hire');
    setup(c);
    expect(screen.getByText(/XO lays them side by side and puts nobody first/)).toBeInTheDocument();
    expect(document.querySelector('.ch-crown')).toBeNull();
    expect(document.querySelector('.ch-tower')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Take / })).not.toBeInTheDocument();
    expect(screen.getAllByText('Ida Brandt').length).toBeGreaterThan(0);
  });

  it('asks what is known where two were only named', () => {
    setup(choiceOf('named'));
    expect(screen.getByRole('region', { name: 'What you know of them' })).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'The options' })).not.toBeInTheDocument();
  });

  it('gives whoever may only look nothing to change', () => {
    setup(MADE, {}, see({ canAuthor: false, canManage: false }));
    expect(screen.queryByRole('button', { name: /^Take |^Ask the others$|^Try it/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'One question' })).not.toBeInTheDocument();
  });
});

describe('on Home', () => {
  it('stands what is not decided yet, and opens where it stands', async () => {
    const line = { ...data['lines'].choices.find((x: any) => x.choiceId === MADE.choiceId), decided: undefined, look: undefined };
    const { show } = api(MADE.choiceId, { 'GET /choices': { choices: [line] }, [`GET /choices/${MADE.choiceId}`]: { choice: MADE } });
    show(<ToDecide see={see()} />);
    await userEvent.click(await screen.findByRole('button', { name: /Summer party/ }));
    expect(await screen.findByRole('article', { name: 'Choice: Summer party' })).toBeInTheDocument();
  });
});

describe('what was pasted', () => {
  it('shows a table as a table, the beginning of a long one, and all of it with a tap', async () => {
    const rows = Array.from({ length: 7 }, (_, i) => `| Option ${i + 1} | £${i + 1}00 | ${i} | yes | no |`);
    render(
      <Typed
        text={[
          'Here they are:',
          '',
          '| Name | Price | Seats | Parking | Kitchen |',
          '|---|:--|---|---|---|',
          ...rows,
          '',
          '**Best:** Option 1',
        ].join('\n')}
      />,
    );
    expect(screen.getAllByRole('row')).toHaveLength(5);
    expect(screen.getByText('3 more rows, 2 more columns')).toBeInTheDocument();
    expect(screen.getByText('Best: Option 1')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show all of it' }));
    expect(screen.getAllByRole('row')).toHaveLength(8);
    expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  });
  it('leaves words with a bar in them as they are', () => {
    render(<Typed text={'a | b\nand c'} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText(/a \| b/)).toBeInTheDocument();
  });
});
