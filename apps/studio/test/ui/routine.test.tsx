/**
 * ADR 0168 to 0171 in Studio: a list as something to see. Steps as signs, one question where the words leave it open, ideas that are only on it once they are tapped,
 * a tile for each day, a line for each reading, what was raised with its answer, and the link for whoever goes through it. The answers are what a real API gave for a
 * made-up list and four weeks of made-up days (routine.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseRoutine, type RoutineWire } from '../../src/platform/wire-routines';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { RoutineCard, ToGoThrough } from '../../src/ui/routines/RoutineCard';
import { SessionProvider } from '../../src/ui/session';
import json from './routine.fixture.json';

const data = json as unknown as Record<string, any>;
const rawOf = (k: string) => data[k].answer?.routine ?? data[k].routine;
const routineOf = (k: string): RoutineWire => parseRoutine(rawOf(k));
let copied = '';
beforeEach(() => {
  copied = '';
});
function api(routes: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const all: Record<string, unknown> = { 'GET /routines': data['lines'], ...routes };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = all[`${method} ${path}`] as { status?: number } | undefined;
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
const setup = (k: string, routes: Record<string, unknown> = {}, props: Record<string, unknown> = {}, act = see()) => {
  const id = rawOf(k).routineId as string;
  const a = api(Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id), v])));
  const user = userEvent.setup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void (copied = t) } });
  a.show(<RoutineCard routine={routineOf(k)} see={act} {...props} />);
  return { ...a, user, id, changes: () => a.sent.filter((x) => x.path.endsWith('/do')).map((x) => x.body.change) };
};
const idOf = (k: string, w: string) => routineOf(k).steps.find((s) => s.text.toLowerCase().includes(w))!.id;

describe('a list to be looked over', () => {
  it('asks what tells most where the words leave it open, and is not to be used before', async () => {
    const s = setup('first', { 'POST /routines/$/do': data['settled'] });
    const q = screen.getByRole('region', { name: 'One question' });
    expect(q).toHaveTextContent('Check the oven temperature');
    expect(screen.queryByRole('button', { name: 'Use this list' })).toBeNull();
    await s.user.click(within(q).getByRole('button', { name: 'A tick' }));
    expect(s.changes()).toEqual([{ kind: 'settle', step: idOf('first', 'oven'), as: 'tick' }]);
    expect(await screen.findByRole('button', { name: 'Use this list' })).toBeEnabled();
    expect(screen.queryByRole('region', { name: 'One question' })).toBeNull();
  });
  it('shows each step with what it is answered with; where a reading should be is set in place', async () => {
    const s = setup('settled', { 'POST /routines/$/do': data['colder'] });
    const steps = screen.getByRole('list', { name: 'The steps' });
    expect(within(steps).getAllByRole('listitem')).toHaveLength(9);
    await s.user.click(within(steps).getByRole('button', { name: /^Check the fridge/ }));
    await s.user.clear(screen.getByLabelText('At most'));
    await s.user.type(screen.getByLabelText('At most'), '4');
    await s.user.click(screen.getByRole('button', { name: 'Set it' }));
    expect(s.changes()).toEqual([{ kind: 'step', step: idOf('settled', 'fridge'), as: 'number', max: 4, unit: '°C' }]);
    expect((await screen.findAllByText(/up to 4 °C/)).length).toBeGreaterThan(0);
    // a least above the most is not sent
    await s.user.type(screen.getByLabelText('At least'), '9');
    expect(screen.getByRole('button', { name: 'Set it' })).toBeDisabled();
  });
  it('offers ideas, and puts on the list only what was tapped; then it asks when', async () => {
    const s = setup('ideas', { 'POST /routines/$/do': data['tapped'] });
    const ideas = screen.getByRole('region', { name: 'Ideas' });
    expect(screen.queryByRole('list', { name: 'The steps' })).toBeNull();
    expect(within(ideas).getByRole('button', { name: 'Tap what belongs on it' })).toBeDisabled();
    await s.user.click(within(ideas).getByRole('button', { name: 'Windows and back door closed' }));
    await s.user.click(within(ideas).getByRole('button', { name: 'Money counted' }));
    await s.user.click(within(ideas).getByRole('button', { name: 'Put 2 steps on it' }));
    expect(s.changes()).toEqual([{ kind: 'ideas', ids: ['i1', 'i5'] }]);
    const when = await screen.findByRole('region', { name: 'When' });
    expect(within(screen.getByRole('list', { name: 'The steps' })).getAllByRole('listitem')).toHaveLength(2);
    await s.user.click(within(when).getByRole('button', { name: 'On some days' }));
    await s.user.click(within(when).getByRole('button', { name: 'Monday' }));
    expect(s.changes()[1]).toEqual({ kind: 'when', when: { kind: 'days', days: [1] } });
  });
});

describe('a list people go through', () => {
  it('has a tile for each day; a day opens with what was odd or left out, and the rest with a tap', async () => {
    const s = setup('weeks');
    const wall = screen.getByRole('group', { name: 'The days' });
    const raw = rawOf('weeks');
    expect(within(wall).getAllByRole('button')).toHaveLength(raw.wall.cells.length);
    expect(screen.getByText('Done 24 of 27 times, something odd twice')).toBeInTheDocument();
    const odd = raw.wall.cells.find((c: any) => c.stand === 'odd');
    await s.user.click(within(wall).getByRole('button', { name: odd.says }));
    const run = screen.getByRole('region', { name: /^On / });
    expect(run).toHaveTextContent('7.8 °C, should be up to 4 °C');
    expect(run).toHaveTextContent('“Door was not shut”');
    expect(run).not.toHaveTextContent('Clean the coffee machine');
    await s.user.click(within(run).getByRole('button', { name: /more, as they should be/ }));
    expect(run).toHaveTextContent('Clean the coffee machine');
    const missed = raw.wall.cells.find((c: any) => c.stand === 'missed');
    await s.user.click(within(wall).getByRole('button', { name: missed.says }));
    expect(screen.getByText(`${missed.says}.`)).toBeInTheDocument();
    // a day that is still to come cannot be opened
    const ahead = raw.wall.cells.find((c: any) => c.stand === 'ahead' || c.stand === 'before');
    if (ahead !== undefined) expect(within(wall).getByRole('button', { name: ahead.says })).toBeDisabled();
  });
  it('draws a reading against its limits, with every figure in a table for whoever cannot see it', () => {
    setup('weeks');
    const step = routineOf('weeks').steps.find((x) => x.text === 'Check the fridge')!;
    const pic = screen.getByRole('img', { name: `Check the fridge: ${step.readsSays!}` });
    expect(pic.querySelectorAll('circle[data-odd="true"]')).toHaveLength(step.reads.filter((x) => x.odd).length);
    const table = screen.getByRole('table', { name: /Check the fridge/ });
    expect(within(table).getAllByRole('row')).toHaveLength(step.reads.length);
    expect(within(table).getAllByRole('cell', { name: /outside/ })).toHaveLength(step.reads.filter((x) => x.odd).length);
  });
  it('has what was raised with a place for the answer, and the answer beside it', async () => {
    const m = rawOf('weeks').matters.find((x: any) => x.text.includes('filters'));
    const s = setup('weeks', { [`POST /routines/$/raised/${m.id}`]: data['told'] });
    const raised = screen.getByRole('region', { name: 'What was raised' });
    await s.user.type(
      within(raised).getByRole('textbox', { name: 'What comes of it: We are nearly out of filters' }),
      'New ones come on Friday',
    );
    await s.user.click(within(raised).getAllByRole('button', { name: 'Answer' })[0]!);
    expect(s.sent[0]!.body).toEqual({ text: 'New ones come on Friday' });
    expect(await within(raised).findByText('New ones come on Friday')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Whoever opens the list next sees it.');
  });
  it('offers one thing to make better, and changes it only with a yes', async () => {
    const s = setup('told', { 'POST /routines/$/do': data['better'] });
    const better = screen.getByRole('region', { name: 'What could be better' });
    const first = rawOf('told').better[0];
    expect(better).toHaveTextContent(first.says);
    expect(s.sent).toHaveLength(0);
    await s.user.click(within(better).getByRole('button', { name: first.does }));
    expect(s.changes()).toEqual([{ kind: 'improve', key: first.key, yes: true }]);
  });
  it('gives the link and the square to scan, with the page as it is seen', async () => {
    const s = setup('settled', { 'POST /routines/$/keep': data['kept'], 'GET /routines/$/link': data['link'] });
    await s.user.click(screen.getByRole('button', { name: 'Use this list' }));
    const link = await screen.findByRole('region', { name: 'Go through it' });
    expect(within(link).getByRole('button', { name: 'Save the square to print' })).toBeInTheDocument();
    await s.user.click(within(link).getByRole('button', { name: /Copy the link/ }));
    await waitFor(() => expect(copied).toBe(data['link'].link.url));
    expect(within(link).getByTitle('Their page, 1 of 2')).toBeInTheDocument();
    expect(within(link).getByRole('link', { name: 'Open it here' })).toHaveAttribute('href', data['link'].link.url);
  });
  it('for each new one a ring, begun by name, with a link of their own', async () => {
    const s = setup(
      'begun',
      { 'GET /routines/$/link': data['eachlink'], 'POST /routines/$/begin': data['begun'] },
      { run: data['begun'].run },
    );
    expect(screen.getByRole('button', { name: 'Mia: 0 of 3 done' })).toHaveAttribute('aria-pressed', 'true');
    await s.user.click(await screen.findByRole('button', { name: /Copy the link for Mia/ }));
    await waitFor(() => expect(copied).toBe(data['eachlink'].link.runs[0].url));
    await s.user.type(screen.getByRole('textbox', { name: 'For whom or what' }), 'Tom');
    await s.user.click(screen.getByRole('button', { name: 'Begin' }));
    expect(s.sent[0]).toMatchObject({ path: `/routines/${s.id}/begin`, body: { for: 'Tom' } });
  });
});

describe('where lists stand', () => {
  const show = (k: string, act = see()) => {
    const a = api();
    a.show(
      <AnswerCard
        answer={parseAskReply(data[k]) as Exclude<AskAnswer, { kind: 'answer' }>}
        actions={{ see: act } as unknown as AskActions}
      />,
    );
  };
  it('answers with what was asked and nothing else, until all of it is wanted', async () => {
    const user = userEvent.setup();
    show('fridge');
    expect(screen.getByRole('status')).toHaveTextContent(/^Yes\. .* did “Check the fridge” yesterday at/);
    expect(screen.getByRole('img', { name: /Check the fridge/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'The days' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all of it' }));
    expect(screen.getByRole('group', { name: 'The days' })).toBeInTheDocument();
  });
  it('what was odd is answered with what was raised', () => {
    show('odd');
    expect(screen.getByRole('status')).toHaveTextContent('Door was not shut');
    expect(screen.getByRole('region', { name: 'What was raised' })).toBeInTheDocument();
  });
  it('on Home stands what is to be done today, what was raised and who is under way, and nothing else', async () => {
    const one = data['lines'].routines as Record<string, unknown>[];
    const quiet = { ...one.find((l) => l['name'] === 'New colleague'), routineId: 'rt_quiet', name: 'New customer', under: 0 };
    api({ 'GET /routines': { routines: [...one, quiet] } }).show(<ToGoThrough see={see()} />);
    const list = await screen.findByRole('region', { name: 'To go through' });
    expect(within(list).getByRole('button', { name: /Closing.*1 raised · Not begun for today/ })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: /New colleague.*1 under way/ })).toBeInTheDocument();
    expect(within(list).queryByText('New customer')).toBeNull();
  });
  it('somebody who may only look changes nothing', () => {
    setup('weeks', {}, {}, see({ canAuthor: false }));
    expect(screen.queryByRole('button', { name: 'Go through it' })).toBeNull();
    expect(screen.queryByPlaceholderText('What comes of it?')).toBeNull();
    expect(screen.getByRole('group', { name: 'The days' })).toBeInTheDocument();
  });
});
