/**
 * ADR 0106 to 0108 in Studio: proofs for people outside, looking back, and leaving with everything.
 * The answers are what a real API gave for a made-up joinery (proofs.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import data from './proofs.fixture.json';
import * as download from '../../src/domain/download';
import { GoalsScreen } from '../../src/ui/GoalsScreen';
import { LookBack } from '../../src/ui/LookBack';
import { ProofsScreen } from '../../src/ui/ProofsScreen';
import { SessionProvider } from '../../src/ui/session';
import { TakeoutPanel } from '../../src/ui/TakeoutPanel';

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
const ledgerId = data.ledgers.ledgers[0]!.ledgerId;
const kettle = data.proofs.proofs.find((p) => /Kettle/.test(p.heading))!;
const every = data.proofs.proofs.find((p) => p !== kettle)!;
afterEach(() => vi.restoreAllMocks());

describe('proofs', () => {
  const who = { workspaceId: 'ws_1', canMake: true, canEnd: true, onAsk: vi.fn() };
  const routes = {
    'GET /ledgers': data.ledgers,
    'GET /proofs': data.proofs,
    'GET /proofs/choices': data.choices,
    'POST /proofs': { proof: kettle, link: { path: '/proofs/ws.pf.secret', url: 'https://xo.example/api/proofs/ws.pf.secret' }, file: { name: 'proof.html', html: '<p>sealed</p>' } },
    [`POST /proofs/${kettle.proofId}/end`]: { proof: kettle },
  }; // prettier-ignore

  it('says of each one made what still stands and whether anybody has looked, and ends one in a step', async () => {
    const { show, sent } = api(routes);
    show(<ProofsScreen {...who} />);
    const one = await screen.findByRole('article', { name: 'What Kettle & Co owes Northside Joinery' });
    expect(one).toHaveTextContent('All of it in their own words. Every line still stands.');
    const all = screen.getByRole('article', { name: every.heading });
    expect(all).toHaveTextContent('1 line has changed since: ₹4,39,000 is still open, and the link says so.');
    expect(all).toHaveTextContent(/The link was opened once, last on/);
    await userEvent.click(within(one).getByRole('button', { name: 'Stop offering it' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual([`/proofs/${kettle.proofId}/end`]));
  });

  it('shows whose word each line rests on, takes only the lines chosen, and gives the link once with the file', async () => {
    const saved = vi.spyOn(download, 'downloadText').mockImplementation(() => undefined);
    const { show, sent } = api(routes);
    show(<ProofsScreen {...who} start={{ ledgerId, party: 'Kettle & Co' }} />);
    const form = await screen.findByRole('form', { name: 'Make a proof' });
    const lines = within(await within(form).findByRole('list', { name: 'Lines to put in' })).getAllByRole('listitem');
    expect(lines.map((l) => l.textContent)).toEqual(['NJ-1041₹1,84,000They agree', 'NJ-1042₹96,500They agree', 'NJ-1046₹38,000In dispute']);
    expect(within(form).queryByRole('button', { name: /first/ })).toBeNull();
    await userEvent.click(within(form).getByLabelText('NJ-1046'));
    expect(form).toHaveTextContent('the file says how many of their open lines are left out');
    expect(within(form).getByRole('button', { name: 'Make the proof' })).toHaveAttribute('aria-disabled', 'true');
    await userEvent.type(within(form).getByLabelText(/Who is it for/), 'Canal Bank');
    await userEvent.click(within(form).getByRole('button', { name: 'Make the proof' }));
    const ready = await screen.findByRole('region', { name: 'The proof is ready' });
    expect(sent[0]!.body).toEqual({ ledgerId, madeFor: 'Canal Bank', parties: ['Kettle & Co'], references: ['NJ-1041', 'NJ-1042'] });
    expect(within(ready).getByText('https://xo.example/api/proofs/ws.pf.secret')).toBeInTheDocument();
    await userEvent.click(within(ready).getByRole('button', { name: 'Save the file' }));
    expect(saved).toHaveBeenCalledWith('proof.html', '<p>sealed</p>', 'text/html');
  });

  it('sends you to ask a company first when only your word stands behind a line', async () => {
    const onAsk = vi.fn();
    const { show } = api(routes);
    show(<ProofsScreen {...who} onAsk={onAsk} start={{ ledgerId, party: 'Bean There' }} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Ask Bean There first' }));
    expect(onAsk).toHaveBeenCalledWith({ ledgerId, party: 'Bean There' });
  });

  it('is where a goal sends you once they agree and still have not paid', async () => {
    const onProof = vi.fn();
    const id = data.goal.goal.goalId;
    const { show } = api({ 'GET /kept-goals': { goals: [data.goal] }, [`GET /kept-goals/${id}`]: data.goal });
    show(
      <GoalsScreen
        workspaceId="ws_1"
        canSet
        onBothSides={vi.fn()}
        onPromises={vi.fn()}
        onAgreed={vi.fn()}
        onProof={onProof}
        onWorkflows={vi.fn()}
        onAi={vi.fn()}
        onDueDates={vi.fn()}
      />,
    );
    await userEvent.click((await screen.findAllByRole('button', { name: 'Make a proof' }))[0]!);
    expect(onProof).toHaveBeenCalledWith({ ledgerId, party: 'Kettle & Co' });
  });

  it('offers nothing to someone who can only look', async () => {
    const { show } = api(routes);
    show(<ProofsScreen {...who} canMake={false} canEnd={false} start={{ party: 'Kettle & Co' }} />);
    await screen.findByRole('article', { name: every.heading });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('looking back', () => {
  const none = { ...data.lookBack, total: 0, found: [] };

  it('shows what was said then and what is right now, puts the chosen ones right, and leaves the others', async () => {
    const { show, sent } = api({
      'GET /judgments/look-back': data.lookBack,
      'POST /judgments/look-back': { ...none, putRight: 3, left: 0 },
    });
    show(<LookBack workspaceId="ws_1" canDecide asOf="1" />);
    const back = await screen.findByRole('region', { name: 'Looking back' });
    expect(back).toHaveTextContent(/4 past answers disagree with what people settled later, out of 18 back to/);
    const rows = within(within(back).getByRole('list')).getAllByRole('listitem');
    expect(rows[1]).toHaveTextContent(/Was billing, now otherRequest: Return one shelf · Channel: Email.*approved with its run/);
    await userEvent.click(within(rows[0]!).getByRole('checkbox'));
    expect(within(back).getByRole('button', { name: 'Leave the other 1 as they are' })).toBeInTheDocument();
    await userEvent.click(within(back).getByRole('button', { name: 'Put 3 right' }));
    expect(await within(back).findByText('3 past answers are put right in XO’s records.')).toBeInTheDocument();
    expect(sent.map((s) => s.body)).toEqual([{ right: data.lookBack.found.slice(1).map((f) => f.caseId) }]);
  });

  it('says how far back it looked when nothing disagrees', async () => {
    const { show } = api({ 'GET /judgments/look-back': none });
    show(<LookBack workspaceId="ws_1" canDecide asOf="1" />);
    expect(await screen.findByText(/XO held 18 past answers against what people have settled.*None of them disagrees/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('leaving with everything', () => {
  it('says what is in the file before it is taken, and saves it', async () => {
    const saved = vi.spyOn(download, 'downloadText').mockImplementation(() => undefined);
    const { show } = api({
      'GET /takeout': data.takeout,
      'POST /takeout': { inside: data.takeout, file: { name: 'everything settled 2026-12-26.html', html: '<p>all</p>' } },
    });
    show(<TakeoutPanel workspaceId="ws_1" />);
    expect(await screen.findByText(/It holds 6 settled answers and 7 lists you can save as spreadsheets/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save the file' }));
    await waitFor(() => expect(saved).toHaveBeenCalledWith('everything settled 2026-12-26.html', '<p>all</p>', 'text/html'));
  });

  it('says so when there is nothing to take yet', async () => {
    const { show } = api({ 'GET /takeout': { answers: 0, rules: 0, steps: [], tables: [] } });
    show(<TakeoutPanel workspaceId="ws_1" />);
    expect(await screen.findByText(/nothing to take/)).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
