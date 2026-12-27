/**
 * ADR 0148 to 0151 in Studio: a plan with everybody on it. One person is followed by a tap, an open place says who could take it and what
 * stands in the way, a rule is a tile that is put in or out, and everybody hears their own part after a yes. The answers are what a real API
 * gave for a made-up café (placing.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parsePlacing } from '../../src/platform/wire-placing';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { PlacingCard, Standing } from '../../src/ui/placing/PlacingCard';
import { lettersOf } from '../../src/ui/placing/parts';
import { SessionProvider } from '../../src/ui/session';
import json from './placing.fixture.json';

const data = json as unknown as Record<string, any>;
const MADE = data['made'].answer.placing;
const ID = MADE.placingId as string;
const GAP = data['gap'].placing;
beforeAll(() => {
  URL.createObjectURL = () => 'blob:file';
  URL.revokeObjectURL = () => undefined;
});
function api(more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const routes: Record<string, unknown> = {
    [`GET /placings/${ID}`]: { placing: MADE },
    [`GET /placings/${ID}/could`]: data['could'],
    [`GET /placings/${ID}/letter`]: data['letter'],
    [`POST /placings/${ID}/use`]: data['used'],
    [`POST /placings/${ID}/change`]: data['rule'],
    [`POST /placings/${ID}/undo`]: data['undo'],
    [`POST /placings/${ID}/send`]: data['sent'],
    [`POST /placings/${ID}/again`]: data['again'],
    [`GET /placings/${GAP.placingId}`]: { placing: GAP },
    [`GET /placings/${GAP.placingId}/could`]: data['gapCould'],
    [`POST /placings/${GAP.placingId}/move`]: data['bent'],
    'GET /placings': data['lines'],
    'GET /email/accounts': { accounts: [] },
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (path.endsWith('/file'))
      return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="Rota.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { placing?: { placingId: string } } | undefined;
    if (method === 'POST' && answer?.placing !== undefined)
      routes[`GET /placings/${answer.placing.placingId}`] = { placing: answer.placing };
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
const actions = (s: SeeActions): AskActions => ({ onGo: vi.fn(), onCreateWorkflow: async () => true, see: s });
const answerOf = (k: string) => parseAskReply(data[k]) as Exclude<AskAnswer, { kind: 'answer' }>;
const card = () => screen.getByRole('article', { name: /^Plan: / });
const label = (id: string) => MADE.folk.find((f: { id: string }) => f.id === id).label as string;

describe('a rota as it comes out of the chat (ADR 0148, 0149)', () => {
  it('has a week with everybody in it, how many each has, and the rules as tiles with whether they hold', () => {
    api().show(<AnswerCard answer={answerOf('made')} actions={actions(see())} />);
    expect(card()).toHaveTextContent(MADE.missing === 0 ? 'All filled' : `${MADE.missing} open`);
    // one button for each person in each place, and none for anybody else
    const n = MADE.places.reduce((a: number, x: { here: string[] }) => a + x.here.length, 0);
    const people = new RegExp(`^(?:${MADE.folk.map((f: { label: string }) => f.label).join('|')}), `);
    expect(within(card()).getAllByRole('button', { name: people })).toHaveLength(n);
    const each = within(card()).getByRole('region', { name: 'How many each has' });
    for (const f of MADE.folk)
      expect(within(each).getByRole('button', { name: `${f.label}: ${f.n} ${f.n === 1 ? 'place' : 'places'}` })).toBeInTheDocument();
    const rules = within(card()).getByRole('region', { name: 'Rules' });
    expect(within(rules).getByRole('button', { name: /^Days from “Can work”.*Holds/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rules).getByRole('button', { name: /^No early after a late.*Tap to add/ })).toBeInTheDocument();
  });

  it('follows one person by a tap, and says who could go for them and why the others cannot', async () => {
    api().show(<AnswerCard answer={answerOf('made')} actions={actions(see())} />);
    const at = data['place'];
    const cleo = MADE.folk.find((f: { label: string }) => f.label === 'Cleo Dahl');
    await userEvent.click(within(card()).getByRole('button', { name: `Cleo Dahl, ${at.words}` }));
    const spot = within(card()).getByRole('region', { name: 'Cleo Dahl' });
    expect(spot).toHaveTextContent(at.words);
    expect(await within(spot).findByText(/^Why not /)).toBeInTheDocument();
    for (const x of data['could'].cannot.slice(0, 3)) expect(spot).toHaveTextContent(x.why);
    expect(within(spot).getByRole('button', { name: 'Cannot come: find somebody' })).toBeInTheDocument();
    // the same person from the strip: all their places
    await userEvent.click(within(spot).getByRole('button', { name: 'Close' }));
    await userEvent.click(within(card()).getByRole('button', { name: /^Cleo Dahl: / }));
    expect(within(within(card()).getByRole('list', { name: 'Where they are' })).getAllByRole('listitem')).toHaveLength(cleo.n);
  });

  it('is used by one button; a rule goes in by its tile, and the change can be taken back', async () => {
    const { sent, show } = api();
    show(<AnswerCard answer={answerOf('made')} actions={actions(see())} />);
    await userEvent.click(screen.getByRole('button', { name: 'Use this plan' }));
    expect(await screen.findByRole('button', { name: /^Tell \d people$/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^No early after a late/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^No early after a late.*Holds/ })).toBeInTheDocument());
    expect(sent[1]).toMatchObject({
      path: `/placings/${ID}/change`,
      body: { rule: { kind: 'next', first: 'Late', then: 'Early' } },
    });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^No early after a late.*Tap to add/ })).toBeInTheDocument());
    expect(sent.map((s) => s.path.split('/').at(-1))).toEqual(['use', 'change', 'undo']);
  });

  it('said of a plan that stands, the answer is what it did, and an earlier card folds up', async () => {
    api({ [`GET /placings/${ID}`]: { placing: data['said'].answer.placing } }).show(
      <div className="chat-log">
        <AnswerCard answer={parseAskReply({ answer: { ...data['made'].answer, placing: undefined } }) as never} actions={actions(see())} />
        <AnswerCard answer={parseAskReply({ answer: { ...data['said'].answer, placing: undefined } }) as never} actions={actions(see())} />
      </div>,
    );
    expect(await screen.findByText(data['said'].answer.said)).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByRole('article', { name: /^Plan: / })).toHaveLength(1));
    expect(screen.getByText('It stands further down, as it is now.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getAllByRole('article', { name: /^Plan: / })).toHaveLength(2);
  });

  it('what was only asked has nothing to take back beside it', () => {
    const p = parsePlacing(data['said'].answer.placing);
    const { unmount } = api().show(<PlacingCard placing={p} see={see()} said="Cleo Dahl has 2: Fri 8 Jan, late." quiet />);
    expect(within(screen.getByRole('status')).queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    unmount();
    api().show(<PlacingCard placing={p} see={see()} said="Cleo Dahl is off Fri 8 Jan, late." />);
    expect(within(screen.getByRole('status')).getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });

  it('what was said and used for nothing stands at the top, and a model’s help is told', () => {
    const p = { ...data['none'].answer.placing, byModel: true };
    api().show(<PlacingCard placing={parsePlacing(p)} see={see()} />);
    expect(card()).toHaveTextContent('Not used: “cheerful”.');
    expect(card()).toHaveTextContent('Your AI model put this into XO’s words. It put nobody anywhere');
  });

  it('whoever may only look sees it, and changes nothing', () => {
    api().show(<PlacingCard placing={parsePlacing(MADE)} see={see({ canAuthor: false, canManage: false })} />);
    expect(screen.queryByRole('button', { name: 'Use this plan' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Shared evenly/ })).toBeDisabled();
  });
});

describe('what cannot be filled (ADR 0148)', () => {
  it('says why, who is one thing away, and puts them in all the same by a tap', async () => {
    const { sent, show } = api();
    show(<PlacingCard placing={parsePlacing(GAP)} see={see()} />);
    const gap = GAP.gaps[0];
    expect(within(card()).getByRole('list', { name: 'Still open' })).toHaveTextContent(gap.why[0]);
    expect(card()).toHaveTextContent('No plan under these rules fills more. XO has counted it.');
    await userEvent.click(within(card()).getAllByRole('button', { name: `Open: ${gap.words}` })[0]!);
    const spot = within(card()).getByRole('region', { name: gap.words });
    const name = GAP.folk.find((f: { id: string }) => f.id === gap.ways[0].unit).label;
    await userEvent.click(await within(spot).findByRole('button', { name: `Put ${name} in all the same` }));
    await waitFor(() => expect(card()).toHaveTextContent(`${GAP.missing - 1} open`));
    expect(sent[0]).toMatchObject({ path: `/placings/${GAP.placingId}/move`, body: { unit: gap.ways[0].unit, to: gap.place } });
    expect(screen.getByRole('button', { name: /^Days from “Can work”.*Broken/ })).toBeInTheDocument();
  });
});

describe('everybody hears their own part (ADR 0150)', () => {
  it('shows the letter of the first of them, gets them ready by one button, and they wait for a yes', async () => {
    const { sent, show } = api();
    show(<PlacingCard placing={parsePlacing(data['used'].placing)} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: /^Tell \d people$/ }));
    const l = await screen.findByRole('region', { name: 'What they are told' });
    const first = data['letter'].letter;
    for (const line of first.like.row[0].split('\n').slice(0, 2)) expect(l).toHaveTextContent(line);
    expect(l).not.toHaveTextContent('{Their part}');
    await userEvent.click(within(l).getByRole('button', { name: /letters? ready$/ }));
    expect(await screen.findByRole('region', { name: 'Waits for your yes' })).toHaveTextContent(
      `${first.to.length} letters wait for your yes`,
    );
    expect(sent.map((s) => s.path)).toEqual([`/placings/${ID}/send`]);
  });

  it('afterwards there is nothing to tell until something changes, and then only those it changed for', () => {
    const told = data['told'].placing;
    const { unmount } = api().show(<PlacingCard placing={parsePlacing(told)} see={see()} />);
    expect(screen.queryByRole('button', { name: /^Tell / })).not.toBeInTheDocument();
    unmount();
    api().show(<PlacingCard placing={parsePlacing({ ...told, sent: { ...told.sent, changed: 2 } })} see={see()} />);
    expect(screen.getByRole('button', { name: 'Tell the 2 it changed for' })).toBeInTheDocument();
  });

  it('the week after is made beside it, and counts what they had before', async () => {
    const { sent, show } = api({ [`GET /placings/${data['again'].placing.placingId}`]: { placing: data['again'].placing } });
    show(<PlacingCard placing={parsePlacing(data['told'].placing)} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: 'The week after too' }));
    await waitFor(() => expect(screen.getAllByRole('article', { name: /^Plan: / })).toHaveLength(2));
    expect(screen.getAllByRole('article', { name: /^Plan: / })[1]).toHaveTextContent('Counts what they had in 1 plan before this one.');
    expect(sent[0]!.path).toBe(`/placings/${ID}/again`);
  });
});

describe('the same card for seats, times, turns and things shared out', () => {
  const show = (k: string) => {
    const p = data[k].answer.placing;
    api().show(<PlacingCard placing={parsePlacing(p)} see={see()} />);
    return p;
  };
  it('seats people around their tables, and moves one by a tap', async () => {
    const p = show('seats');
    expect(within(card()).getAllByRole('button', { name: /, Table \d$/ })).toHaveLength(24);
    expect(card()).toHaveTextContent('24 guests');
    const first = p.folk.find((f: { id: string }) => f.id === p.places[0].here[0]);
    await userEvent.click(within(card()).getByRole('button', { name: `${first.label}, Table 1` }));
    expect(within(card()).getByRole('group', { name: `Where ${first.short} goes` })).toBeInTheDocument();
  });
  it('shares things out in rows with how much each has', () => {
    const p = show('share');
    expect(card()).toHaveTextContent('12 things');
    for (const x of p.places) expect(card()).toHaveTextContent(x.col);
    expect(within(card()).getByRole('button', { name: /^Even by hours/ })).toBeInTheDocument();
  });
  it('strings turns up one after another, and puts calls on the clock', () => {
    show('turns');
    expect(within(card()).getAllByRole('button', { name: /^(?:Asha Ward|Elin Moss|Cleo Dahl), / })).toHaveLength(6);
  });
  it('puts calls on the clock', () => {
    show('slots');
    expect(card()).toHaveTextContent('10:00');
    expect(card()).toHaveTextContent(/none of|none:/);
  });
});

describe('plans that are used', () => {
  it('stand on Home, and open where they are tapped', async () => {
    api().show(<Standing see={see()} />);
    const list = await screen.findByRole('region', { name: 'Who is on when' });
    await userEvent.click(within(list).getByRole('button', { name: /Rota/ }));
    expect(await screen.findByRole('article', { name: /^Plan: Rota/ })).toBeInTheDocument();
  });
  it('two letters are enough to tell people apart, and no two are alike', () => {
    const all = [...lettersOf(MADE.folk).values()];
    expect(new Set(all).size).toBe(all.length);
    expect(label(MADE.folk[0].id)).toBe('Asha Ward');
  });
});
