/**
 * ADR 0164 to 0167 in Studio: a meeting as something to see. Everybody around the table with their things, what nobody has in the middle, one question at a
 * time about what was not plainly agreed, what became of the last meeting, what the next begins with, and letters after a look. The answers are what a real API
 * gave for made-up notes (meeting.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseMeeting, type MeetingWire } from '../../src/platform/wire-meetings';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import { FromMeetings, MeetingCard } from '../../src/ui/meetings/MeetingCard';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import json from './meeting.fixture.json';

const data = json as unknown as Record<string, any>;
const rawOf = (k: string) => data[k].answer?.meeting ?? data[k].meeting;
const meetingOf = (k: string): MeetingWire => parseMeeting(rawOf(k));
let copied = '';
beforeEach(() => {
  copied = '';
});
function api(routes: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const all: Record<string, unknown> = { 'GET /meetings': data['lines'], ...routes };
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
  const id = rawOf(k).meetingId as string;
  const a = api(Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id), v])));
  const user = userEvent.setup();
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (t: string) => void (copied = t) },
  });
  a.show(<MeetingCard meeting={meetingOf(k)} see={act} {...props} />);
  return { ...a, user, id, changes: () => a.sent.filter((x) => x.path.endsWith('/do')).map((x) => x.body.change) };
};
const table = () => screen.getByRole('group', { name: 'Around the table' });

describe('a meeting to be looked over', () => {
  it('asks one thing at a time, with the line it was read from, and does not offer to keep it before', async () => {
    const s = setup('first', { 'POST /meetings/$/do': data['settled'] });
    const q = screen.getByRole('region', { name: 'One question' });
    expect(q).toHaveTextContent('The dishwasher needs to be looked at soon.');
    expect(screen.queryByRole('button', { name: 'Keep these notes' })).toBeNull();
    await s.user.click(within(q).getByRole('button', { name: 'To do, as XO reads it' }));
    const id = meetingOf('first').asks[0];
    expect(s.changes()).toEqual([{ kind: 'settle', item: id, as: 'task' }]);
    expect(await screen.findByRole('button', { name: 'Keep these notes' })).toBeEnabled();
    expect(screen.queryByRole('region', { name: 'One question' })).toBeNull();
    expect(screen.queryByText(/These notes have no headings/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('is to do');
  });
  it('shows everybody around the table; what nobody has lies in the middle and is given away with one tap', async () => {
    const s = setup('settled', { 'POST /meetings/$/do': data['given'] });
    expect(within(table()).getByRole('button', { name: 'Ben: 1 to do, 1 late' })).toBeInTheDocument();
    expect(within(table()).getByRole('button', { name: 'Carla: 1 to do' })).toBeInTheDocument();
    await s.user.click(within(table()).getByRole('button', { name: '2 things with nobody yet' }));
    const list = screen.getByRole('list', { name: /to do|What/i });
    expect(within(list).getAllByRole('listitem').length).toBe(2);
    const who = screen.getByRole('group', { name: /^Who does “/ });
    await s.user.click(within(who).getByRole('button', { name: 'Dev' }));
    expect(s.changes()[0]).toMatchObject({ kind: 'who', who: ['Dev'] });
    expect(await within(table()).findByRole('button', { name: '1 thing with nobody yet' })).toBeInTheDocument();
  });
  it('one tap on somebody shows what is theirs, and another everybody again', async () => {
    const s = setup('kept');
    await s.user.click(within(table()).getByRole('button', { name: 'Carla: 1 to do' }));
    expect(screen.getByText('Ask the landlord about the outside sign')).toBeInTheDocument();
    expect(screen.queryByText('Order the grinder')).toBeNull();
    await s.user.click(screen.getByRole('button', { name: 'Everybody' }));
    expect(screen.getByText('Order the grinder')).toBeInTheDocument();
  });
  it('lines nothing was read from are there, and are something after one tap', async () => {
    const s = setup('settled', { 'POST /meetings/$/do': data['given'] });
    await s.user.click(screen.getByRole('button', { name: /1 line left out/ }));
    const line = screen.getByRole('group', { name: /What is “Tea could go up/ });
    await s.user.click(within(line).getByRole('button', { name: 'Still open' }));
    expect(s.changes()).toEqual([{ kind: 'take', line: 'Tea could go up by 20 cents some day.', as: 'open' }]);
  });
  it('a table of nine is longer, and a meeting without a name can be named', async () => {
    const big = setup('big');
    expect(table()).toHaveAttribute('data-many', 'true');
    expect(within(table()).getAllByRole('button')).toHaveLength(9);
    expect(big.sent).toEqual([]);
    expect(meetingOf('big').loose).toBe(true);
    expect(meetingOf('first').loose).toBe(false);
  });
  it('is given a name', async () => {
    const s = setup('talk', { 'POST /meetings/$/do': data['talk'].answer });
    expect(screen.getByText(/These notes have no headings/)).toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'Name it' }));
    await s.user.type(screen.getByLabelText('What the meeting is called'), 'Flyers');
    await s.user.click(screen.getByRole('button', { name: 'Call it so' }));
    expect(s.changes()).toEqual([{ kind: 'name', name: 'Flyers' }]);
  });
});

describe('a meeting that is followed', () => {
  it('what is done is ticked, and does not count as something to do any more', async () => {
    const s = setup('kept', { 'POST /meetings/$/do': { meeting: rawOf('done'), said: data['done'].answer.said } });
    const tabs = () => screen.getByRole('group', { name: 'What to look at' });
    expect(within(tabs()).getByRole('button', { name: /to do/ })).toHaveTextContent('6 to do');
    await s.user.click(screen.getByRole('button', { name: 'Done: Order the grinder' }));
    expect(s.changes()[0]).toMatchObject({ kind: 'done' });
    await waitFor(() => expect(within(tabs()).getByRole('button', { name: /to do/ })).toHaveTextContent('5 to do'));
    expect(screen.getByRole('button', { name: 'Not done after all: Order the grinder' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
  it('another day, stuck and leaving it out are one tap or a few words', async () => {
    const s = setup('kept', { 'POST /meetings/$/do': data['kept'] });
    await s.user.click(screen.getByRole('button', { name: /^Draft the Sunday rota/ }));
    await s.user.click(within(screen.getByRole('group', { name: /^By when is “Draft/ })).getByRole('button', { name: 'a week later' }));
    expect(s.changes()[0]).toMatchObject({ kind: 'by', by: '2027-01-19' });
    await s.user.click(screen.getByRole('button', { name: 'It is stuck' }));
    await s.user.type(screen.getByLabelText('What is in the way'), 'No answer yet');
    await s.user.click(screen.getByRole('button', { name: 'Say it' }));
    expect(s.changes()[1]).toMatchObject({ kind: 'stuck', why: 'No answer yet' });
  });
  it('an open question takes its answer', async () => {
    const s = setup('kept', { 'POST /meetings/$/do': data['kept'] });
    await s.user.click(within(screen.getByRole('group', { name: 'What to look at' })).getByRole('button', { name: /open/ }));
    await s.user.click(screen.getByRole('button', { name: /^Do we need a permit/ }));
    await s.user.type(screen.getByLabelText(/^The answer to “Do we need a permit/), 'Yes, 80 euros');
    await s.user.click(screen.getByRole('button', { name: 'Decided' }));
    expect(s.changes()).toEqual([{ kind: 'answer', item: expect.any(String), text: 'Yes, 80 euros' }]);
  });
  it('what somebody said on their page stands out until it was seen', async () => {
    const s = setup('news', { 'POST /meetings/$/seen': data['news'] });
    const news = screen.getByRole('region', { name: /said|news|new/i });
    expect(news).toHaveTextContent(/Dev · Update the website with Sunday hours/);
    await s.user.click(within(news).getByRole('button', { name: 'Seen' }));
    expect(s.sent.map((x) => x.path)).toEqual([`/meetings/${s.id}/seen`]);
  });
  it('the letters are read before anything goes, and somebody without an address gets the link', async () => {
    const s = setup('kept', { 'GET /meetings/$/letter': data['letter'], 'GET /credentials': { credentials: [] } });
    await s.user.click(screen.getByRole('button', { name: 'Give everybody their part' }));
    const l = await screen.findByRole('region', { name: 'What they are asked' });
    expect(l).toHaveTextContent('Not on a list with an email address: give them their link.');
    expect(l).toHaveTextContent('You read them before any goes.');
    expect(s.sent).toEqual([]);
  });
  it('somebody who may only read sees it all and changes nothing', () => {
    setup('kept', {}, {}, see({ canAuthor: false, canManage: false }));
    expect(screen.getByRole('button', { name: 'Done: Order the grinder' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Give everybody their part' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close it' })).toBeNull();
  });
});

describe('the next one', () => {
  it('new notes ask whether they go on from the last ones', async () => {
    const s = setup('second', { 'POST /meetings/$/next': data['joined'] });
    const q = screen.getByRole('region', { name: 'One question' });
    expect(q).toHaveTextContent('Is this the next “Team Meeting”?');
    await s.user.click(within(q).getByRole('button', { name: 'Yes, go on from it' }));
    expect(s.sent).toEqual([{ path: `/meetings/${s.id}/next`, method: 'POST', body: { yes: true } }]);
    // what was not plain comes first, and then what became of the last time
    expect(await screen.findByRole('status')).toHaveTextContent(/go on from/);
    expect(screen.queryByRole('region', { name: 'Since last time' })).toBeNull();
  });
  it('says at a glance what became of the last meeting', () => {
    setup('after');
    const since = screen.getByRole('region', { name: 'Since last time' });
    expect(
      within(since)
        .getAllByRole('button')
        .map((b) => b.textContent?.trim()),
    ).toEqual(['2 done', '1 moved', '1 decided differently', '1 answered', '4 still open']);
  });
  it('a match that was none is taken apart', async () => {
    const s = setup('after', { 'POST /meetings/$/do': data['after'] });
    const since = screen.getByRole('region', { name: 'Since last time' });
    await s.user.click(within(since).getByRole('button', { name: /done/ }));
    expect(
      within(since)
        .getAllByRole('listitem')
        .map((x) => x.textContent),
    ).toEqual(['Order the grinderBen', 'Update the website with Sunday hoursDev']);
    await s.user.click(within(since).getByRole('button', { name: /decided differently/ }));
    expect(since).toHaveTextContent('Open on Saturdays instead of Sundays from 1 February');
    await s.user.click(within(since).getByRole('button', { name: 'Not the same: Open on Sundays from 1 February' }));
    expect(s.changes()).toEqual([{ kind: 'apart', no: 2, match: 0 }]);
  });
  it('the agenda holds all that is open, and is copied as text', async () => {
    const a = data['agenda'].answer;
    const s = setup('agenda', {}, { said: a.said, quiet: true, open: a.open });
    const box = screen.getByRole('region', { name: 'For next time' });
    // two questions, one late, three with no day, two that are under way
    expect(within(box).getAllByRole('listitem')).toHaveLength(8);
    expect(within(box).getByText('To decide').textContent).toBe('To decide 2');
    // it is the answer: the table comes with one tap
    expect(screen.queryByRole('group', { name: 'Around the table' })).toBeNull();
    await s.user.click(within(box).getByRole('button', { name: 'Copy the agenda' }));
    await waitFor(() => expect(copied).toMatch(/^Team Meeting\n\nTo decide\n- Do we need a permit for the sign\?/));
    await s.user.click(screen.getByRole('button', { name: 'Show all' }));
    expect(table()).toBeInTheDocument();
  });
});

describe('where it stands', () => {
  const actions = { see: see() } as unknown as AskActions;
  const answer = (k: string) => parseAskReply(data[k]) as AskAnswer;
  it('a question about it gets its answer and nothing else, until all of it is wanted', async () => {
    const a = api();
    a.show(<AnswerCard answer={answer('open') as never} actions={actions} />);
    const list = screen.getAllByRole('listitem');
    expect(list).toHaveLength(8);
    expect(screen.queryByRole('group', { name: 'Around the table' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Show all' }));
    expect(table()).toBeInTheDocument();
  });
  it('stands on Home with what is late first, and opens there', async () => {
    const id = data['lines'].meetings[0].meetingId as string;
    const a = api({ [`GET /meetings/${id}`]: data['news'] });
    a.show(<FromMeetings see={see()} />);
    const box = await screen.findByRole('region', { name: 'From your meetings' });
    await userEvent.click(within(box).getByRole('button', { name: /Team Meeting/ }));
    expect(await within(box).findByRole('article', { name: 'Meeting: Team Meeting' })).toBeInTheDocument();
  });
});
