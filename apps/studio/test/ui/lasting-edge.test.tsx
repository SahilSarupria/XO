/**
 * ADR 0100 to 0102 in Studio: goals with what holds them back, both sides of the same lines, and what still needs an AI model.
 * The answers are what a real API gave for a made-up joinery and hotel (lasting-edge.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import data from './lasting-edge.fixture.json';
import { BothSidesScreen, linesTyped } from '../../src/ui/BothSidesScreen';
import { GoalsScreen } from '../../src/ui/GoalsScreen';
import { ModelUseScreen } from '../../src/ui/ModelUseScreen';
import { RunAnswers } from '../../src/ui/RunAnswers';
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
const goalId = data.goal.goal.goalId;
const byHand = data.goals.goals.find((g) => g.goal.goalId !== goalId)!;

describe('goals XO keeps', () => {
  const routes = {
    'GET /kept-goals': data.goals,
    [`GET /kept-goals/${goalId}`]: data.goal,
    [`GET /kept-goals/${byHand.goal.goalId}`]: { ...byHand, holdingBack: [] },
    'GET /kept-goals/measures': data.measures,
    'POST /kept-goals': data.goal,
    [`POST /kept-goals/${byHand.goal.goalId}/readings`]: { ...byHand, holdingBack: [] },
  };
  const links = {
    onBothSides: vi.fn(),
    onPromises: vi.fn(),
    onAgreed: vi.fn(),
    onProof: vi.fn(),
    onWorkflows: vi.fn(),
    onAi: vi.fn(),
    onDueDates: vi.fn(),
  };

  it('shows where the number is, the way to the target and who is holding it back, each with one next step', async () => {
    const { show } = api(routes);
    show(<GoalsScreen workspaceId="ws_1" canSet {...links} />);
    const card = await screen.findByRole('article', { name: 'Overdue money under 1 lakh by the end of January' });
    expect(within(card).getAllByText('₹5,37,500')[0]).toHaveClass('goal-now');
    expect(within(card).getByText('On course')).toBeInTheDocument();
    expect(within(card).getByText(/At this pace it arrives around 28 Jan 2027/)).toBeInTheDocument();
    const held = await within(card).findByRole('region', { name: 'What is holding it back' });
    expect(
      within(held)
        .getAllByRole('listitem')
        .map((x) => x.querySelector('strong')?.textContent),
    ).toEqual(['Kettle & Co', 'Harbour Hotel', 'Bean There']);
    await userEvent.click(within(held).getByRole('button', { name: 'Read their answers' }));
    expect(links.onBothSides).toHaveBeenCalledWith({ requestId: data.goal.holdingBack[0]!.next.ref });
    // what needs a person is above what does not
    expect(screen.getAllByRole('article')[0]).toBe(card);
  });

  it('sets a goal on a number XO measures itself, and takes only a person’s own number by hand', async () => {
    const { show, sent } = api(routes);
    show(<GoalsScreen workspaceId="ws_1" canSet {...links} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Set a goal' }));
    const form = await screen.findByRole('form', { name: 'Set a goal' });
    await userEvent.type(await within(form).findByLabelText(/What do you want to reach/), 'Overdue under one lakh');
    await userEvent.type(within(form).getByLabelText('Down to'), '1,00,000');
    await userEvent.click(within(form).getByRole('button', { name: 'Set this goal' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      title: 'Overdue under one lakh',
      measure: data.measures.measures[0]!.measure,
      direction: 'down_to',
      target: 100000,
    });
    const mine = await screen.findByRole('article', { name: 'Guests rate us 4.8' });
    expect(within(mine).getByText('A number you enter')).toBeInTheDocument();
    await userEvent.type(within(mine).getByLabelText('The number today'), '4.6');
    await userEvent.click(within(mine).getByRole('button', { name: 'Save it' }));
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ value: 4.6 }));
  });

  it('offers nothing to change to someone who can only look', async () => {
    const { show } = api(routes);
    show(<GoalsScreen workspaceId="ws_1" canSet={false} {...links} />);
    await screen.findByRole('article', { name: 'Guests rate us 4.8' });
    expect(screen.queryByRole('button', { name: /Set a goal|Close this goal|Measure now|Save it/ })).toBeNull();
  });
});

describe('both sides', () => {
  const kettle = data.both.asked.find((a) => a.request.to === 'Kettle & Co')!;
  const who = { workspaceId: 'ws_1', canAsk: true, canDecide: true, canManage: true, myName: 'Dana' };

  it('reads each line’s answer and takes them in once', async () => {
    const { show, sent } = api({
      'GET /both-sides': data.both,
      [`POST /both-sides/${kettle.requestId}/take`]: { request: { ...kettle, toTake: 0 }, taken: 3, markedDisputed: 1, promised: 0 },
    });
    show(<BothSidesScreen {...who} start={{ requestId: kettle.requestId }} />);
    const rows = (await screen.findAllByRole('row')).slice(1).map((r) => r.textContent);
    expect(rows[0]).toMatch(/NJ-1041.*₹1,84,000.*Agrees/);
    expect(rows[1]).toMatch(/NJ-1042.*Says it is paid, on 18 Dec 2026, reference UTR40912/);
    expect(rows[2]).toMatch(/NJ-1046.*Does not accept it, “Two doors were returned”/);
    await userEvent.click(screen.getByRole('button', { name: 'Take their answers in' }));
    expect(await screen.findByText('Taken in. 1 line is marked disputed.')).toBeInTheDocument();
    expect(sent).toHaveLength(1);
  });

  it('shows the answer XO prepared from the business’s own list, sends what the person leaves in it, and only when they press send', async () => {
    const id = data.received.request.requestId;
    const { show, sent } = api({
      'GET /both-sides': {
        ...data.both,
        asked: [],
        received: [
          { requestId: id, from: 'Northside Joinery', about: 'Doors', currency: 'INR', total: 25000, open: true, answered: 0, of: 3 },
        ],
      },
      [`GET /both-sides/received/${id}`]: data.received,
      [`POST /both-sides/received/${id}/reply`]: { ok: true },
    });
    show(<BothSidesScreen {...who} />);
    await userEvent.click(await screen.findByRole('button', { name: /Northside Joinery/ }));
    expect(await screen.findByText(/XO prepared this answer from your list “Bills”/)).toBeInTheDocument();
    expect(sent).toEqual([]);
    await userEvent.selectOptions(screen.getByLabelText(/Your answer on NJ-2003/), 'dispute');
    const send = screen.getByRole('button', { name: 'Send your answers' });
    expect(send).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(screen.getByLabelText('Why not'), 'Never ordered');
    await userEvent.click(screen.getByRole('button', { name: 'Send your answers' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({
      by: { name: 'Dana' },
      answers: [
        { line: 'l1', says: 'agree' },
        { line: 'l2', says: 'different', amount: 8500 },
        { line: 'l3', says: 'dispute', note: 'Never ordered' },
      ],
      keepConnection: false,
    });
  });

  it('reads typed or pasted lines, and says which one it cannot read', () => {
    expect(linesTyped('SO-1, 12000, 2026-10-01\nSO-2\t8,500\n\nSO-3').lines).toEqual([
      { reference: 'SO-1', amount: 12000, date: '2026-10-01' },
      { reference: 'SO-2', amount: 8500 },
      { reference: 'SO-3' },
    ]);
    expect(linesTyped('SO-1, 1,20,000').lines).toEqual([{ reference: 'SO-1', amount: 120000 }]);
    expect(linesTyped('SO-1, twelve').wrong).toBe('SO-1, twelve');
  });
});

describe('what still needs an AI model', () => {
  it('says what keeps running, offers learned rules to approve, and shows how each model did on the workspace’s own exam', async () => {
    const proposed = {
      id: 'lr_1',
      inWords: 'When Type is “rent”, Category is “billing” (10 answers, no exception)',
      covers: 10,
      checkedOn: 4,
      byLuck: 0.001,
    };
    const { show, sent } = api({
      'GET /judgments': { ...data.judgments, proposed: [proposed] },
      'GET /model-exams': data.exams,
      'GET /model-independence': data.independence,
      'POST /judgments/rules/lr_1': { ok: true },
      'PUT /model-exams/policy': { ok: true },
    });
    show(<ModelUseScreen workspaceId="ws_1" canDecide canManage />);
    expect(await screen.findByText(data.independence.headline)).toBeInTheDocument();
    expect(await screen.findByText(/In Dec 26, 61% of decisions needed no model/)).toBeInTheDocument();
    expect(await screen.findByText('30 of 30 right')).toBeInTheDocument();
    expect(screen.getByText('Did not pass')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Use this rule' }));
    await userEvent.click(screen.getByLabelText('Only allow a model that passed this exam'));
    await waitFor(() => expect(sent.map((s) => s.body)).toEqual([{ action: 'approve' }, { required: true }]));
  });

  it('lets a person confirm or correct what a run decided, and says a waiting run still holds the old answer', async () => {
    const one = (id: string, who: string, answer: string) => ({
      id, step: 's1', row: 1, fields: { Type: 'Key' }, hasDocument: false, answer: { Category: answer }, state: 'open', standing: null,
      by: { who, ...(who === 'you' ? { how: 'the same question was approved before' } : {}) },
    }); // prettier-ignore
    const { show, sent } = api({
      'GET /judgments/runs/run_1': {
        runId: 'run_1',
        workflowId: 'cwf_1',
        at: '2026-12-26T00:00:00.000Z',
        steps: { s1: { task: 'label', instruction: 'Sort', into: ['Category'], labels: ['repairs', 'other'] } },
        cases: [one('c_1', 'you', 'other'), one('c_2', 'model', 'repairs')],
      },
      'POST /judgments/runs/run_1/cases/c_2': { case: {}, stoppedRule: null, from: null, before: 2 },
    });
    show(<RunAnswers workspaceId="ws_1" runId="run_1" canDecide waiting />);
    await userEvent.click(await screen.findByText('2 decisions: 1 by a model, 1 by your own answers'));
    const first = screen.getAllByRole('listitem')[0]!;
    expect(first).toHaveTextContent('repairs');
    await userEvent.click(within(first).getByRole('button', { name: 'Put it right' }));
    await userEvent.selectOptions(within(first).getByLabelText('Category'), 'other');
    await userEvent.click(within(first).getByRole('button', { name: 'Save the right answer' }));
    expect(await screen.findByText(/This run still holds the old answer/)).toBeInTheDocument();
    expect(screen.getByText(/2 past answers were wrong the same way: put them right in Knowledge, AI models/)).toBeInTheDocument();
    expect(sent[0]!.body).toEqual({ answers: { Category: 'other' } });
  });
});
