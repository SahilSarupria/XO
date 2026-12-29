/**
 * ADR 0180 to 0182 in Studio: what people said in their own words. Everybody as a small figure in the crowd of those who spoke of the same, their words one tap away,
 * what must not wait on top, and what is sorted wrong put right where it stands. The answers are what a real API gave for made-up reviews (voices.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply } from '../../src/platform/wire-ask';
import { parsePile, type PileWire } from '../../src/platform/wire-voices';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import { countOf, dotsFor, perFigure, standing } from '../../src/ui/voices/Crowd';
import { PileCard, ToldUs } from '../../src/ui/voices/PileCard';
import { tenOf } from '../../src/ui/voices/Then';
import { bitsOf } from '../../src/ui/voices/Words';
import json from './voices.fixture.json';

const data = json as unknown as Record<string, any>;
const rawOf = (k: string) => data[k].answer?.pile ?? data[k].pile;
const pileOf = (k: string): PileWire => parsePile(rawOf(k));
function api(routes: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any; query: string }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET' || path.endsWith('/said')) sent.push({ path, method, query: decodeURIComponent(u.search), body: typeof init?.body === 'string' ? JSON.parse(init.body) : null }); // prettier-ignore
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
const id = rawOf('first').pileId as string;
const setup = (k: string, routes: Record<string, unknown> = {}, act = see()) => {
  const a = api(Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id), v])));
  const { kind: _k, pileId: _i, name: _n, pile: _p, ...said } = (data[k].answer ?? {}) as Record<string, any>;
  a.show(<PileCard pile={pileOf(k)} see={act} {...(said as object)} />);
  return { ...a, user: userEvent.setup() };
};
const crowd = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}: \\d`) });

describe('the crowd', () => {
  it('nobody stands on somebody else', () => {
    for (const n of [1, 2, 7, 40, 160]) {
      const at = standing(n);
      let near = Infinity;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) near = Math.min(near, Math.hypot(at[i]!.x - at[j]!.x, at[i]!.y - at[j]!.y));
      expect(near).toBeGreaterThan(9.4);
    }
  });
  it('has a figure for each person, and where there are too many one for several', () => {
    const g = pileOf('first').groups.find((x) => x.name === 'Waiting')!;
    expect(countOf(g, 'all')).toBe(g.people);
    expect(countOf(g, 'unhappy')).toBe(4);
    expect(countOf(g, 'good')).toBe(0);
    // one of three complains and praises: there for both
    const both = { dots: 'bgg', people: 3, good: 3, bad: 1, wish: 0, ask: 0 };
    expect([countOf(both, 'good'), dotsFor(both, 'good'), dotsFor(both, 'bad')]).toEqual([3, 'ggg', 'bgg']);
    expect(perFigure([{ dots: 'b'.repeat(300) }])).toBe(1);
    expect(perFigure([{ dots: 'b'.repeat(5000) }])).toBe(20);
  });
  it('says each group with its number, the largest first, and lets the others step back', async () => {
    const { user } = setup('first');
    const names = () => screen.getAllByRole('button', { name: /: \d+ (?:person|people)$/ }).map((b) => b.getAttribute('aria-label'));
    expect(names()[0]).toMatch(/^Food and drink: 7 people/);
    await user.click(screen.getByRole('button', { name: 'To improve' }));
    expect(names()[0]).toBe('Waiting: 4 people');
    expect(names().some((x) => x!.startsWith('Buns'))).toBe(false);
  });
});
describe('their words', () => {
  it('stand under the crowd that is tapped, word for word, with what is meant lit', async () => {
    const { user, sent } = setup('first', { 'GET /voices/$/said': data['waiting'] });
    await user.click(crowd('Waiting'));
    const panel = await screen.findByRole('region', { name: 'Waiting' });
    await waitFor(() => expect(within(panel).getAllByRole('listitem')).toHaveLength(4));
    for (const s of data['waiting'].said) expect(panel.textContent).toContain(s.text);
    expect(panel.querySelectorAll('[data-look="lit"]').length).toBeGreaterThan(2);
    expect(sent[0]!.query).toBe('?group=u:wait');
    await user.click(crowd('Waiting'));
    expect(screen.queryByRole('region', { name: 'Waiting' })).toBeNull();
  });
  it('are cut only where nothing of what is meant is lost', () => {
    const text = `${'Long ago we came here. '.repeat(20)}The soup was cold. ${'And then we left again. '.repeat(20)}`;
    const from = text.indexOf('The soup');
    const bits = bitsOf({ text, from, to: from + 18, lit: { from: from + 4, to: from + 8 } });
    const all = bits.map((b) => b.text).join('');
    expect(all).toContain('The soup was cold.');
    expect(all.length).toBeLessThan(320);
    expect(bits.find((b) => b.look === 'lit')!.text).toBe('soup');
    expect(bitsOf({ text, from, to: from + 18 }, true).map((b) => b.text).join('')).toBe(text); // prettier-ignore
  });
  it('one that stands wrong is moved by a tap', async () => {
    const { user, sent } = setup('first', { 'GET /voices/$/said': data['alone'], 'POST /voices/$/sort': data['put'] });
    await user.click(crowd('Not sorted'));
    const line = (await screen.findByText(/no seats at all/)).closest('li')!;
    await user.click(within(line).getByRole('button', { name: 'More about this' }));
    await user.click(within(within(line).getByRole('group', { name: 'Where it belongs' })).getByRole('button', { name: 'Staff' }));
    const s = sent.find((x) => x.method === 'POST')!;
    expect(s.body).toEqual({ do: 'put', said: data['alone'].said.find((x: any) => /crowded/.test(x.text)).id, group: 'u:people' });
    expect(await screen.findByText(/It stands with Staff now/)).toBeTruthy();
  });
});
describe('what must not wait', () => {
  it('stands on top until somebody read it', async () => {
    const { user, sent } = setup('first', { 'POST /voices/$/mark': data['read'] });
    const top = screen.getByRole('region', { name: 'Read this first' });
    expect(top.textContent).toContain('allergic reaction');
    await user.click(within(top).getByRole('button', { name: 'I read it' }));
    expect(sent[0]!.body).toMatchObject({ as: 'seen' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Read this first' })).toBeNull());
  });
  it('is answered with a letter that a person finishes', async () => {
    const { user } = setup('first', { 'POST /voices/$/letter': data['letter'] });
    await user.click(within(screen.getByRole('region', { name: 'Read this first' })).getByRole('button', { name: 'Answer' }));
    expect(await screen.findByText(/what you want to say/)).toBeTruthy();
  });
});
describe('groups are the person’s own', () => {
  it('renamed, joined, and what was done about it is held against what came before', async () => {
    const { user, sent } = setup('first', { 'GET /voices/$/said': data['waiting'], 'POST /voices/$/sort': data['did'] });
    await user.click(crowd('Waiting'));
    await user.click(await screen.findByRole('button', { name: 'We did something about it' }));
    await user.type(screen.getByLabelText('What did you do?'), 'opened a second till');
    await user.clear(screen.getByLabelText('Since'));
    await user.type(screen.getByLabelText('Since'), '2026-11-01');
    await user.click(screen.getByRole('button', { name: 'Note it' }));
    expect(sent.find((x) => x.method === 'POST')!.body).toEqual({
      do: 'did',
      group: 'u:wait',
      day: '2026-11-01',
      note: 'opened a second till',
    });
    const panel = await screen.findByRole('region', { name: 'The queue' });
    expect(within(panel).getByText('Opened a second till')).toBeTruthy();
    expect(within(panel).getByRole('img', { name: /^Before 1 Nov: 4 of 22 not happy$/ })).toBeTruthy();
    expect(within(panel).getByRole('img', { name: /^Since then: 0 of 5 not happy$/ })).toBeTruthy();
    expect(within(panel).getByText('Could be chance')).toBeTruthy();
    await user.click(within(panel).getByRole('button', { name: 'Join with' }));
    expect(within(within(panel).getByRole('group', { name: /^Join/ })).queryByRole('button', { name: 'The queue' })).toBeNull();
  });
  it('a difference is shown as ten people', () => {
    expect([tenOf({ people: 15, of: 22 }), tenOf({ people: 0, of: 5 }), tenOf({ people: 1, of: 60 }), tenOf({ people: 0, of: 0 })]).toEqual([7, 0, 1, 0]); // prettier-ignore
  });
});
describe('an answer', () => {
  const show = (k: string, routes: Record<string, unknown> = {}) => {
    const a = api(Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id), v])));
    a.show(<AnswerCard answer={parseAskReply(data[k]) as never} actions={{ see: see() } as unknown as AskActions} />);
    return { ...a, user: userEvent.setup() };
  };
  it('shows whose words are behind it and nobody else, and everybody at a tap', async () => {
    const { user } = show('queue', { 'GET /voices/$/said': data['waiting'], [`GET /voices/$`]: { pile: rawOf('queue') } });
    expect(screen.getByText('5 of 42 speak of the queue: 5 complain.')).toBeTruthy();
    expect(screen.getByRole('list', { name: 'Their words' }).children).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /^Staff: / })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show everybody' }));
    expect(crowd('The queue').getAttribute('aria-expanded')).toBe('true');
    expect(crowd('Staff')).toBeTruthy();
  });
  it('about what is liked shows only that, with the numbers it names', () => {
    show('praise');
    expect(screen.getByText(/Most praise: food and drink \(10\), staff \(7\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Liked' }).getAttribute('aria-pressed')).toBe('true');
    expect(crowd('Food and drink').getAttribute('aria-label')).toBe('Food and drink: 10 people');
    expect(crowd('Staff').getAttribute('aria-label')).toBe('Staff: 7 people');
  });
  it('about what nobody speaks of says so', () => {
    show('nobody');
    expect(screen.getByText(/found nobody who speaks of swimming pool/)).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Their words' })).toBeNull();
  });
  it('to then and now opens the two times', () => {
    show('better');
    const r = screen.getByRole('region', { name: 'Then and now' });
    expect(within(r).getAllByRole('img').length).toBeGreaterThan(1);
  });
});
describe('whether it helped', () => {
  it('is answered with the two times and nothing else', () => {
    const pile = parsePile(rawOf('did'));
    api().show(<PileCard pile={pile} see={see()} said="Cannot tell yet." quiet open="change" groups={['u:wait']} />);
    expect(screen.getByRole('img', { name: /^Before 1 Nov: 4 of 22 not happy$/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Staff: / })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show everybody' })).toBeTruthy();
  });
});
describe('kept', () => {
  it('goes on with the next ones; who may only look is offered nothing to change', async () => {
    const { user, sent } = setup('first', { 'POST /voices/$/keep': data['kept'] });
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(sent[0]!.path).toBe(`/voices/${id}/keep`);
    expect(await screen.findByText('Kept')).toBeTruthy();
  });
  it('nothing to press for whoever may only look', async () => {
    const { user } = setup('first', { 'GET /voices/$/said': data['waiting'] }, see({ canAuthor: false }));
    expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'I read it' })).toBeNull();
    await user.click(crowd('Waiting'));
    await screen.findByText(/before anyone took/);
    expect(screen.queryByRole('button', { name: 'We did something about it' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'More about this' })).toBeNull();
  });
  it('comes up on Home when something is new or must be read, and not otherwise', async () => {
    const line = data['lines'].piles[0];
    const a = api({ 'GET /voices': { piles: [{ ...line, news: ['Parking: new'], serious: 0 }, { ...line, pileId: 'vp_quiet', name: 'Quiet', news: [], serious: 0 }, { ...line, pileId: 'vp_grave', name: 'Grave', news: [], serious: 2 }] } }); // prettier-ignore
    a.show(<ToldUs see={see()} />);
    expect(await screen.findByText('Parking: new')).toBeTruthy();
    expect(screen.getByText('2 to read first')).toBeTruthy();
    expect(screen.queryByText('Quiet')).toBeNull();
  });
});
