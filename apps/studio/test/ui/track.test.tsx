/**
 * ADR 0172 to 0175 in Studio: things that are kept track of, to look at and to touch. Stations with a dot for each line, one tap takes a line on, one box for a new
 * line and for the news of one, one question where two lines fit alike or no stage is called so. The answers are what a real API gave for made-up lists
 * (track.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseTrack, type TrackWire } from '../../src/platform/wire-tracks';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { byDay, Rail, stationsOf } from '../../src/ui/tracks/Rail';
import { KeptTrackOf, TrackCard } from '../../src/ui/tracks/TrackCard';
import { SessionProvider } from '../../src/ui/session';
import json from './track.fixture.json';

const data = json as unknown as Record<string, any>;
const rawOf = (k: string) => data[k].answer?.track ?? data[k].track;
const trackOf = (k: string): TrackWire => parseTrack(rawOf(k));
let copied = '';
beforeEach(() => {
  copied = '';
});
function api(routes: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const all: Record<string, unknown> = { 'GET /tracks': data['lines'], ...routes };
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
  const id = rawOf(k).trackId as string;
  const line = (w: string): string => rawOf(k).lines.find((l: any) => `${l.title} ${l.sub}`.toLowerCase().includes(w)).id;
  const a = api(
    Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id).replace(/@(\w+)/, (_m, w: string) => line(w)), v])),
  );
  const user = userEvent.setup();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => void (copied = t) } });
  a.show(<TrackCard track={trackOf(k)} see={act} {...props} />);
  return { ...a, user, id, line };
};
const stage = (k: string, name: string): string => rawOf(k).stages.find((s: any) => s.name === name).id;

describe('a tracker to be looked over', () => {
  it('shows what each goes through as XO’s idea, what is noted, and what such lists often have, one tap away', async () => {
    const s = setup('first', { 'POST /tracks/$/shape': data['shaped'], 'POST /tracks/$/keep': data['kept'] });
    expect(screen.getByText(/XO’s idea of what a repair goes through/)).toBeInTheDocument();
    const noted = screen.getByRole('region', { name: 'What is noted of each repair' });
    expect(within(noted).getByRole('button', { name: 'Rename Customer' })).toBeInTheDocument();
    await s.user.click(within(noted).getByRole('button', { name: 'Contact' }));
    expect(s.sent[0]!.body).toEqual({ change: { kind: 'ideas', ids: ['i1'] } });
    await s.user.click(screen.getByRole('button', { name: 'Stage' }));
    await s.user.type(screen.getByLabelText('The name of the stage'), 'Waiting for parts');
    await s.user.click(screen.getByRole('button', { name: 'Add' }));
    expect(s.sent[1]!.body).toEqual({ change: { kind: 'stage', name: 'Waiting for parts' } });
    // people outside may add one once it is used
    expect(screen.getByText(/people can add one through a link/)).toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'Use it' }));
    expect(await screen.findByRole('button', { name: 'The link to add one' })).toBeEnabled();
  });
  it('shows one that was brought by where its lines are, and says what was left out', () => {
    setup('brought');
    expect(screen.getByText(/4 lines from what was pasted; nothing there is changed\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Proposal: 1, 1 late' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Bluebird Hotel')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Rename Company/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /on to Won/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Use it' })).toBeEnabled();
  });
});

describe('where everything is', () => {
  it('opens the station that needs somebody; one tap takes a line on, and it can be taken back', async () => {
    const s = setup('board', { 'POST /tracks/$/lines/@toaster': data['moved'], 'POST /tracks/$/undo': data['undone'] });
    const rail = screen.getByRole('group', { name: 'Where they are' });
    expect(within(rail).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['New: 4, 1 late', 'In work: 1', 'Waiting for parts: 0', 'Ready: 0', 'Done: 0']); // prettier-ignore
    expect(within(rail).getByRole('button', { name: /^New/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Bike')).toBeNull();
    await s.user.click(screen.getByRole('button', { name: 'Toaster: on to In work' }));
    expect(s.sent[0]!.body).toEqual({ stage: stage('board', 'In work') });
    // where it went is what is shown next
    expect(await screen.findByRole('button', { name: /^In work: 2/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Bike')).toBeInTheDocument();
    await s.user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(s.sent[1]!.path).toBe(`/tracks/${s.id}/undo`);
  });
  it('marks an ending that came to nothing differently from one that worked out', () => {
    const t = trackOf('board');
    const end = t.stages.findIndex((s) => s.end);
    const track = { ...t, stages: t.stages.map((s, i) => (i === end ? { ...s, name: 'Cancelled', fell: true } : s)) };
    const { container } = render(
      <Rail stations={stationsOf(track.stages, track.lines)} at={undefined} onAt={() => {}} label="Where they are" />,
    );
    expect(container.querySelectorAll('[data-fell="true"]')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Cancelled/ }).getAttribute('data-fell')).toBe('true');
  });
  it('lays the same lines out by the day they are due', async () => {
    const s = setup('board');
    await s.user.click(screen.getByRole('button', { name: 'By day' }));
    const rail = screen.getByRole('group', { name: 'By the day they are due' });
    expect(within(rail).getByRole('button', { name: 'Late: 1, 1 late' })).toBeInTheDocument();
    await s.user.click(within(rail).getByRole('button', { name: /^No day/ }));
    expect(screen.getByText('Kettle')).toBeInTheDocument();
    const t = trackOf('board');
    expect(byDay(t.lines, t.today).reduce((n, x) => n + x.count, 0)).toBe(5);
  });
  it('opens a line with what is known, what was said, and the page of whoever it is for', async () => {
    const s = setup('board', { 'GET /tracks/$/lines/@toaster': data['opened'], 'POST /tracks/$/lines/@toaster': data['moved'], 'POST /tracks/$/lines/@toaster/tell': data['told'] }); // prettier-ignore
    await s.user.click(screen.getByRole('button', { name: /^Toaster/, expanded: false }));
    const path = await screen.findByRole('list', { name: 'What was said' });
    expect(path).toHaveTextContent('Added, in “New”');
    await s.user.click(screen.getByRole('button', { name: 'Change what is wrong: Does not heat' }));
    await s.user.clear(screen.getByLabelText('What is wrong'));
    await s.user.type(screen.getByLabelText('What is wrong'), 'Sparks{Enter}');
    const wrong = rawOf('board').fields.find((f: any) => f.name === 'What is wrong').id;
    expect(s.sent[0]!.body).toEqual({ values: { [wrong]: 'Sparks' } });
    await s.user.click(await screen.findByRole('button', { name: 'Their page' }));
    await s.user.click(screen.getByRole('button', { name: /^Copy the link/ }));
    expect(copied).toMatch(/^https:\/\/xo\.example\/api\/where\//);
    await s.user.type(screen.getByLabelText('Something for their page'), 'Come by from 3 pm');
    await s.user.click(screen.getByRole('button', { name: 'Put it there' }));
    expect(s.sent[1]).toMatchObject({ path: `/tracks/${s.id}/lines/${s.line('toaster')}/tell`, body: { text: 'Come by from 3 pm' } });
    expect(await screen.findByText('Told them')).toBeInTheDocument();
  });
});

describe('news said the way it comes to mind', () => {
  it('goes into one box; where two fit alike a person points', async () => {
    const s = setup('board', { 'POST /tracks/$/say': data['which'], 'POST /tracks/$/lines/@kettle': data['moved'] });
    await s.user.type(screen.getByLabelText('A new repair, or news of one'), 'Mrs Kay called{Enter}');
    expect(s.sent[0]!.body).toEqual({ text: 'Mrs Kay called' });
    const which = await screen.findByRole('list', { name: 'Which one' });
    expect(within(which).getAllByRole('button').map((b) => b.textContent)).toEqual(['Standing lampMrs Kay · New', 'KettleMrs Kay · New']); // prettier-ignore
    await s.user.click(within(which).getByRole('button', { name: /^Kettle/ }));
    expect(s.sent[1]).toMatchObject({ path: `/tracks/${s.id}/lines/${s.line('kettle')}`, body: { note: 'Mrs Kay called' } });
  });
  it('asks where a line is now when no stage is called so, and knows it next time', async () => {
    const s = setup('used', { 'POST /tracks/$/say': data['where'], 'POST /tracks/$/means': data['meant'] });
    await s.user.type(screen.getByLabelText(/^A new lead/), 'Cedar Clinic is stuck with their lawyer{Enter}');
    const where = await screen.findByRole('group', { name: 'Where it is now' });
    expect(screen.getByText(/Next time XO knows what “is stuck” means here/)).toBeInTheDocument();
    await s.user.click(within(where).getByRole('button', { name: 'Contacted' }));
    expect(s.sent[1]!.body).toEqual({ said: 'is stuck', stage: stage('used', 'Contacted'), line: s.line('cedar') });
    expect(await screen.findByRole('button', { name: 'Contacted: 2' })).toHaveAttribute('aria-pressed', 'true');
  });
  it('can be filled in, field by field', async () => {
    const s = setup('board', { 'POST /tracks/$/lines': data['added'] });
    await s.user.click(screen.getByRole('button', { name: 'Fill it in instead' }));
    expect(screen.getByRole('button', { name: 'Add it' })).toBeDisabled();
    await s.user.type(screen.getByLabelText('Item'), 'Radio');
    await s.user.click(screen.getByRole('button', { name: 'Add it' }));
    const item = rawOf('board').fields.find((f: any) => f.name === 'Item').id;
    expect(s.sent[0]!.body).toEqual({ values: { [item]: 'Radio' } });
  });
});

const askActions = (act: SeeActions): AskActions => ({ see: act }) as unknown as AskActions;
describe('in the chat and on Home', () => {
  const answerOf = (k: string) => parseAskReply(data[k]) as Exclude<AskAnswer, { kind: 'answer' }>;
  it('answers a question with those it is about, and all of it one tap away', async () => {
    const a = api({ [`GET /tracks/${rawOf('late').trackId}`]: data['board'] });
    const user = userEvent.setup();
    a.show(<AnswerCard answer={answerOf('late')} actions={askActions(see())} />);
    expect(await screen.findByText('One repair late.')).toBeInTheDocument();
    expect(screen.getByText('Toaster')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Where they are' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all of it' }));
    expect(screen.getByRole('group', { name: 'Where they are' })).toBeInTheDocument();
  });
  it('stands on Home only while something needs somebody', async () => {
    const quiet = { tracks: data['lines'].tracks.map((x: any) => ({ ...x, late: 0, today: 0, fresh: 0 })) };
    const a = api({ 'GET /tracks': quiet });
    const { container, unmount } = a.show(<KeptTrackOf see={see()} />);
    await waitFor(() => expect(container.querySelector('.ga-list')).toBeNull());
    unmount();
    api().show(<KeptTrackOf see={see()} />);
    expect(await screen.findByRole('button', { name: /Repairs/ })).toHaveTextContent('5 open, 1 late, 1 today');
  });
  it('gives the link away, and closes the page', async () => {
    const s = setup('board', { 'GET /tracks/$/link': data['link'], 'POST /tracks/$/link': data['closed'] });
    await s.user.click(screen.getByRole('button', { name: 'The link to add one' }));
    await s.user.click(await screen.findByRole('button', { name: /^Copy the link/ }));
    expect(copied).toMatch(/^https:\/\/xo\.example\/api\/where\//);
    await s.user.click(screen.getByRole('button', { name: 'Close the page' }));
    expect(s.sent[0]!.body).toEqual({ open: false });
    expect(await screen.findByRole('button', { name: 'Open the page' })).toBeInTheDocument();
  });
  it('is only looked at by somebody who may not set up work here', () => {
    setup('board', {}, {}, see({ canAuthor: false }));
    expect(screen.queryByRole('button', { name: /on to In work/ })).toBeNull();
    expect(screen.queryByLabelText('A new repair, or news of one')).toBeNull();
    expect(screen.getByText('Somebody who may set up work here can change it.')).toBeInTheDocument();
  });
});
