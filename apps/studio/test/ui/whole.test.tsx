/**
 * ADR 0142 and 0143 in Studio: several steps said in one go, as a line to look at and change; the same line while it goes, with everybody on
 * it; and one short line for each job on Home. The answers are what a real API gave for a made-up pottery studio (whole.fixture.json).
 */
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseWholeNow } from '../../src/platform/wire-whole';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import { GoingCard } from '../../src/ui/ways/Going';
import { Jobs, Lane } from '../../src/ui/whole/Lanes';
import { LineCard } from '../../src/ui/whole/LineCard';
import ways from './ways.fixture.json';
import json from './whole.fixture.json';

const data = json as unknown as Record<string, any>;
type Sent = { path: string; body: any };
function api(given: Record<string, unknown>) {
  const sent: Sent[] = [];
  const routes = { ...given };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { job?: { jobId?: string } } | undefined;
    // what somebody changed is what the next reading gives
    if (method === 'POST' && answer?.job?.jobId !== undefined) routes[`GET /whole-jobs/${answer.job.jobId}`] = answer;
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
const id = data['started'].job.jobId as string;
const wait = data['started'].job.stops[0].waits[0] as { workflowId: string; runId: string };
const RUN = `/constructed-workflows/${wait.workflowId}/runs/${wait.runId}`;
const ROUTES = {
  'GET /constructed-workflows': data['workflows'],
  'GET /credentials': {
    credentials: [
      { credentialId: 'cred_1', provider: 'google', state: 'active', accountLabel: 'hello@kiln.example', capabilities: ['message.send'] },
    ],
  },
  'POST /whole-jobs/look': data['withCall'],
  'POST /whole-jobs': data['started'],
  'GET /whole-jobs': data['jobs'],
  [`GET /whole-jobs/${id}`]: data['end'],
  [`POST /whole-jobs/${id}/go-on`]: data['sent'],
  [`POST /whole-jobs/${id}/again`]: data['again'],
  [`POST /whole-jobs/${id}/off`]: data['week'],
  [`POST /whole-jobs/${id}/name`]: { job: { ...data['end'].job, name: 'Dues round' } },
  [`POST /whole-jobs/${id}/seen`]: { ok: true },
  [`POST /whole-jobs/${id}/end`]: { ok: true },
  [`GET ${RUN}`]: data['run'],
  [`GET ${RUN}/messages`]: { ...data['messages'], sending: { state: 'on' } },
  [`GET /constructed-workflows/${wait.workflowId}/runs`]: { runs: [] },
  [`GET /constructed-workflows/${wait.workflowId}/sending`]: { state: 'on' },
};
const now = (k: string) => parseWholeNow(data[k].job);

describe('the whole job before it starts (ADR 0142)', () => {
  it('is a line of stops, with who it is for, and says that whoever is done leaves it', () => {
    api(ROUTES).show(<AnswerCard answer={answerOf(data['plan'])} actions={actions().all} />);
    const card = screen.getByRole('article', { name: 'The whole job: Members: not paid' });
    expect(within(card).getByText('6 not paid yet')).toBeInTheDocument();
    const line = within(card).getByRole('list', { name: 'Step by step' });
    expect(within(line).getByRole('button', { name: /Right away Email them/ })).toBeInTheDocument();
    expect(within(line).getByRole('button', { name: /1 week later Remind who is left/ })).toBeInTheDocument();
    expect(within(line).getByText('Once paid: off the line')).toBeInTheDocument();
    expect(within(line).getByText('1 with no address')).toBeInTheDocument();
    // everybody it is for is a dot, and the dots are a picture of what is said beside them
    expect(line.querySelectorAll('.wj-dots[aria-hidden="true"] i')).toHaveLength(6);
    expect(within(card).getByText('You read the 5 emails before any goes.')).toBeInTheDocument();
  });

  it('adds a step that seems to be missing with one tap, and starts nothing by it', async () => {
    const user = userEvent.setup();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['plan'])} actions={actions().all} />);
    await user.click(screen.getByRole('button', { name: /A list to call for the 1 with no address/ }));
    expect(await screen.findByRole('button', { name: /A list to call$/ })).toBeInTheDocument();
    expect(a.sent.map((s) => s.path)).toEqual(['/whole-jobs/look']);
    expect(a.sent[0]!.body.plan.stops.map((s: any) => s.do)).toEqual(['write', 'call', 'write', 'tell']);
  });

  it('opens a stop to change its wording and its day, and keeps the changed wording', async () => {
    const user = userEvent.setup();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['plan'])} actions={actions().all} />);
    await user.click(screen.getByRole('button', { name: /Right away Email them/ }));
    await user.click(screen.getByRole('button', { name: 'Change' }));
    await user.clear(screen.getByRole('textbox', { name: 'Subject' }));
    await user.type(screen.getByRole('textbox', { name: 'Subject' }), 'Your fee');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: /1 week later Remind who is left/ }));
    await user.click(screen.getByRole('button', { name: 'A day later' }));
    await waitFor(() => expect(a.sent).toHaveLength(1));
    const { plan } = a.sent[0]!.body;
    expect(plan.stops[0].message.subject).toBe('Your fee');
    expect(plan.stops[1].when).toEqual({ kind: 'after', days: 8 });
  });

  it('starts it from the connected mailbox, and nothing has gone before a yes', async () => {
    const user = userEvent.setup();
    const { all, see } = actions();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf(data['plan'])} actions={all} />);
    await user.click(screen.getByRole('button', { name: 'Start' }));
    const card = await screen.findByRole('article', { name: 'Job: Members: not paid' });
    expect(a.sent.at(-1)).toMatchObject({ path: '/whole-jobs', body: { sendFrom: 'cred_1', added: [] } });
    expect(within(card).getByText('Needs your yes')).toBeInTheDocument();
    expect(see.onDecided).toHaveBeenCalled();
    await user.click(within(card).getByRole('button', { name: 'Read and send the 5' }));
    expect(await within(card).findByText(/Read them before they go/)).toBeInTheDocument();
    expect(a.sent.some((s) => s.path.includes('/approvals/'))).toBe(false);
  });

  it('makes one email to everybody a job that is seen through, with one tap', async () => {
    const user = userEvent.setup();
    const a = api({ ...ROUTES, 'POST /whole-jobs/look': data['through'] });
    a.show(<AnswerCard answer={answerOf((ways as unknown as Record<string, unknown>)['reach'])} actions={actions().all} />);
    await user.click(screen.getByRole('button', { name: /See it through/ }));
    const card = await screen.findByRole('article', { name: 'The whole job: Members: not paid' });
    expect(within(card).getByRole('button', { name: /Remind who is left/ })).toBeInTheDocument();
    expect(a.sent.at(-1)).toMatchObject({ path: '/whole-jobs/look', body: { through: true, plan: { stops: [{ do: 'write' }] } } });
  });

  it('says on its step what it did not understand, and who may not start it', () => {
    const { all } = actions({ canManage: false });
    api(ROUTES).show(<AnswerCard answer={answerOf(data['doubt'])} actions={all} />);
    expect(screen.getByText(/Not understood: “gold”, “badge”/)).toBeInTheDocument();
    expect(screen.getByText(/When it's back \(you say so\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start' })).not.toBeInTheDocument();
    expect(screen.getByText(/Somebody who manages this workspace/)).toBeInTheDocument();
  });
});

describe('the whole job while it goes (ADR 0143)', () => {
  it('shows who is where, who was not reached, and a bar that holds all of them', async () => {
    const user = userEvent.setup();
    const a = api(ROUTES);
    a.show(<LineCard job={now('sent')} see={actions().see} />);
    const card = screen.getByRole('article', { name: 'Job: Members: not paid' });
    expect(within(card).getByText(/1 person: no address\. Hugo|1 person: no address/)).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'All 6 accounted for' })).toHaveTextContent('6 on the way');
    await user.click(within(card).getByRole('button', { name: /Remind who is left/ }));
    const who = within(card).getByRole('list', { name: 'Who is here' });
    expect(within(who).getAllByRole('listitem')).toHaveLength(6);
    // settled by phone: off the line, whatever the list says
    await user.click(within(who).getByRole('button', { name: 'Settled: Cleo' }));
    await waitFor(() => expect(a.sent.some((s) => s.path.endsWith('/off') && s.body.who.length === 1)).toBe(true));
    expect(await within(card).findByText('2', { selector: '.wj-count[data-tone="done"]' })).toBeInTheDocument();
  });

  it('waits for a word where no list can tell, and goes on when it is said', async () => {
    const user = userEvent.setup();
    const j = now('asked');
    const a = api({ ...ROUTES, [`POST /whole-jobs/${j.jobId}/time`]: data['sent'], [`POST /whole-jobs/${j.jobId}/seen`]: { ok: true } });
    a.show(<LineCard job={j} see={actions().see} />);
    expect(screen.getByText('Waits for your word')).toBeInTheDocument();
    expect(screen.getByText("When it's back?")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Yes, go on' }));
    await waitFor(() => expect(a.sent.at(-1)).toMatchObject({ path: `/whole-jobs/${j.jobId}/time`, body: { stop: 's2' } }));
  });

  it('is finished only with everybody accounted for, and is ready again by its name', async () => {
    const user = userEvent.setup();
    const a = api(ROUTES);
    a.show(<AnswerCard answer={answerOf({ answer: { ...data['named'].answer, job: data['end'].job } })} actions={actions().all} />);
    expect(screen.getByText('Everybody accounted for')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'All 6 accounted for' })).toHaveTextContent('2 paid4 not paid yet');
    expect(within(screen.getByRole('list', { name: 'What came of it' })).getAllByRole('button', { name: 'Excel' }).length).toBeGreaterThan(
      0,
    );
    // what they were told counts as seen once it is in front of them, once
    await waitFor(() => expect(a.sent.filter((s) => s.path.endsWith('/seen'))).toHaveLength(1));
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    await user.clear(screen.getByRole('textbox', { name: 'Its name' }));
    await user.type(screen.getByRole('textbox', { name: 'Its name' }), 'Dues round{Enter}');
    expect(await screen.findByText(/Say “do dues round” any time/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Do it again now' }));
    expect(await screen.findByText('Needs your yes')).toBeInTheDocument();
  });

  it('says who is left by name once every step is behind them, and never counts them with those who are done', async () => {
    const user = userEvent.setup();
    const j = now('behind');
    const a = api({ ...ROUTES, [`GET /whole-jobs/${j.jobId}`]: data['behind'], [`POST /whole-jobs/${j.jobId}/seen`]: { ok: true } });
    a.show(
      <>
        <LineCard job={j} see={actions().see} />
        <Lane job={j} onOpen={() => undefined} />
      </>,
    );
    const card = screen.getByRole('article');
    // beside the name, and in what they were told
    expect(within(card).getAllByText('4 not paid yet', { selector: 'span' })).toHaveLength(2);
    expect(within(card).getByRole('list', { name: 'All 6 accounted for' })).toHaveTextContent('2 paid4 not paid yet');
    expect(within(card).getByText('2', { selector: '.wj-count[data-tone="done"]' })).toBeInTheDocument();
    expect(within(card).getByText('XO still looks for them. Once paid: say thank you.')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: /Done when everybody is accounted for/ }));
    expect(within(within(card).getByRole('list', { name: 'Who is here' })).getAllByRole('button', { name: /^Settled: / })).toHaveLength(4);
    expect(screen.getByRole('img', { name: '6 on it: 2 paid, 4 not paid yet' })).toBeInTheDocument();
  });

  it('ends when somebody says so', async () => {
    const user = userEvent.setup();
    api(ROUTES).show(<LineCard job={now('week')} see={actions().see} />);
    await user.click(screen.getByRole('button', { name: 'End it' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Nobody is written to any more');
  });

  it('looks up a job from an earlier conversation as it stands now', async () => {
    const { job: _j, ...kept } = data['named'].answer;
    api(ROUTES).show(<AnswerCard answer={answerOf({ answer: kept })} actions={actions().all} />);
    expect(await screen.findByRole('article', { name: 'Job: Members: not paid' })).toBeInTheDocument();
  });
});

describe('a job that went on meanwhile', () => {
  it('is shown as it stands now on every card of it, also the ones further up', async () => {
    const { job: _j, ...kept } = data['named'].answer;
    const a = api({ ...ROUTES, [`GET /whole-jobs/${id}`]: data['sent'] });
    const turn = () => <AnswerCard answer={answerOf({ answer: kept })} actions={actions().all} />;
    function Chat() {
      const [n, setN] = useState(1);
      return (
        <>
          {Array.from({ length: n }, (_, i) => (
            <div key={i}>{turn()}</div>
          ))}
          <button type="button" onClick={() => setN(n + 1)}>
            Ask again
          </button>
        </>
      );
    }
    a.show(<Chat />);
    expect(await screen.findByRole('list', { name: 'All 6 accounted for' })).toHaveTextContent('6 on the way');
    a.routes[`GET /whole-jobs/${id}`] = data['end'];
    await userEvent.setup().click(screen.getByRole('button', { name: 'Ask again' }));
    await waitFor(() => {
      const bars = screen.getAllByRole('list', { name: 'All 6 accounted for' });
      expect(bars).toHaveLength(2);
      for (const b of bars) expect(b).toHaveTextContent('2 paid4 not paid yet');
    });
  });
});

describe('every job as one short line', () => {
  it('on Home, those that go; a tap opens it in the chat', async () => {
    const user = userEvent.setup();
    const { see } = actions();
    api(ROUTES).show(<Jobs see={see} />);
    const home = await screen.findByRole('region', { name: 'Your jobs' });
    const lanes = within(home).getAllByRole('button');
    expect(lanes).toHaveLength(2);
    expect(within(home).getAllByRole('img', { name: '4 on it: 4 at Email them' })).toHaveLength(2);
    await user.click(lanes[0]!);
    expect(see.ask).toHaveBeenCalledWith(data['jobs'].jobs[0].name);
  });

  it('in what is running, and its letters are not listed again as workflows of their own', async () => {
    api({
      ...ROUTES,
      'GET /kept-goals': { goals: [] },
      'GET /watches': { watches: [] },
      'GET /list-recipes': { recipes: [] },
    }).show(<GoingCard see={actions().see} />);
    expect(await screen.findByRole('list', { name: 'Jobs' })).toBeInTheDocument();
    expect(screen.queryByText('Members: not paid: email them')).not.toBeInTheDocument();
  });
});
