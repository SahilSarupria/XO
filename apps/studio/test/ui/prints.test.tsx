/**
 * ADR 0176 to 0179 in Studio: a letter or a contract somebody else wrote. Its days on a line, what is to be done as things to tick off, five tiles, the paper with its
 * places lit, and two versions with a ribbon for each change. The answers are what a real API gave for made-up papers (prints.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply } from '../../src/platform/wire-ask';
import { parsePrint, type PrintWire } from '../../src/platform/wire-prints';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { pinsOn, shownDays } from '../../src/ui/prints/Days';
import { bitsOf, rowsOf } from '../../src/ui/prints/Paper';
import { KeptPaper, PrintCard } from '../../src/ui/prints/PrintCard';
import { barsOf, inWords, trimmed } from '../../src/ui/prints/Ribbons';
import { SessionProvider } from '../../src/ui/session';
import json from './prints.fixture.json';

const data = json as unknown as Record<string, any>;
const rawOf = (k: string) => data[k].answer?.print ?? data[k].print;
const printOf = (k: string): PrintWire => parsePrint(rawOf(k));
function api(routes: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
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
const setup = (k: string, routes: Record<string, unknown> = {}, act = see()) => {
  const id = rawOf(k).printId as string;
  const a = api(Object.fromEntries(Object.entries(routes).map(([p, v]) => [p.replace('$', id), v])));
  const { kind: _k, printId: _i, name: _n, print: _p, ...said } = (data[k].answer ?? {}) as Record<string, any>;
  a.show(<PrintCard print={printOf(k)} see={act} {...(said as object)} />);
  return { ...a, id, user: userEvent.setup() };
};

describe('the line of days', () => {
  it('keeps the order, never puts one on another, and gives near days more room', () => {
    const flags = shownDays(printOf('letter'));
    for (const width of [300, 340, 640, 900]) {
      const pins = pinsOn(flags, '2026-12-29', width);
      const xs = pins.map((p) => p.x);
      expect([...xs].sort((a, b) => a - b)).toEqual(xs);
      for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(26);
      expect(Math.max(...xs)).toBeLessThanOrEqual(width - 26);
    }
  });
  it('fourteen of them still fit on a phone', () => {
    const f = shownDays(printOf('letter'))[0]!;
    const many = Array.from({ length: 14 }, (_v, i) => ({ ...f, day: `2027-02-${String(i + 1).padStart(2, '0')}` }));
    const xs = pinsOn(many, '2026-12-29', 340).map((p) => p.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThanOrEqual(20);
  });
  it('a tap says what a day is and how it was counted', async () => {
    const { user } = setup('contract');
    const line = screen.getByRole('group', { name: 'From today on' });
    // the last day to say that one wants out stands in no list, so it speaks up by itself
    expect(screen.getByText('Last day to say that you end it')).toBeInTheDocument();
    expect(screen.getByText('3 months before the end, 31 Jan 2028')).toBeInTheDocument();
    await user.click(within(line).getByRole('button', { name: /^14 Feb 2028/ }));
    expect(screen.getByText('14 days after the end, 31 Jan 2028')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Where it says so' }));
    expect(screen.getByRole('blockquote', { name: 'In the paper' })).toHaveTextContent('3.3The machine shall be returned within 14 days');
  });
});

describe('a letter', () => {
  it('what is to be done comes first, by its days; a tap ticks it off, another shows where it stands', async () => {
    const { sent, user, id } = setup('letter', { 'POST /prints/$/done': data['done'] });
    const card = screen.getByRole('article', { name: /Letter from Northgate/ });
    const rows = within(within(card).getByRole('region', { name: 'What it says' })).getAllByRole('button', { name: /^Done: / });
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/copy of your current public liability insurance/),
      'Done: Tell them in writing',
      expect.stringMatching(/Somebody must be there/),
    ]);
    await user.click(rows[0]!);
    expect(sent).toEqual([{ path: `/prints/${id}/done`, method: 'POST', body: { point: expect.any(String), on: true } }]);
    expect(await screen.findByText(/^done/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^If you wish to renew/ }));
    const spot = screen.getByRole('blockquote', { name: 'In the paper' });
    expect(spot.querySelector('mark')).toHaveTextContent('If you wish to renew, please tell us in writing by 15 January 2027.');
  });
  it('is kept by one tap', async () => {
    const { sent, user, id } = setup('letter', { 'POST /prints/$/keep': data['letterKept'] });
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Kept. Its days come up on Home in time.'));
    expect(sent[0]).toMatchObject({ path: `/prints/${id}/keep` });
    expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Into my calendar' })).toBeInTheDocument();
  });
  it('somebody who only looks can change nothing', () => {
    setup('letter', {}, see({ canAuthor: false }));
    expect(screen.queryByRole('button', { name: 'Keep it' })).toBeNull();
    for (const b of screen.getAllByRole('button', { name: /^Done: / })) expect(b).toBeDisabled();
  });
});

describe('a contract', () => {
  it('five things one looks for; what was not found is said, and cannot be opened', async () => {
    const { user } = setup('contract');
    const tiles = screen.getByRole('region', { name: 'At a glance' });
    expect(within(tiles).getAllByRole('button')).toHaveLength(5);
    await user.click(within(tiles).getByRole('button', { name: /How to get out/ }));
    expect(within(tiles).getAllByRole('blockquote')[0]).toHaveTextContent(/3 months' written notice/);
  });
  it('is turned round where XO took this business for the other one', async () => {
    const raw = { ...data, contract: { answer: { ...data['contract'].answer, print: { ...rawOf('contract'), guessed: true } } } };
    const id = rawOf('contract').printId;
    const a = api({ [`POST /prints/${id}/turn`]: data['turned'] });
    a.show(<PrintCard print={parsePrint(raw.contract.answer.print)} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: 'We are the Supplier' }));
    expect(a.sent[0]!.body).toEqual({ other: true });
    await screen.findByText('Turned round.');
  });
  it('all of it can be read, with what counts marked and what was not read underlined', async () => {
    const { user } = setup('contract');
    await user.click(screen.getByRole('button', { name: 'Read the paper' }));
    const all = screen.getByRole('region', { name: 'The whole paper' });
    expect(all).toHaveTextContent('The law of England and Wales applies.');
    expect(all.querySelectorAll('mark[data-tone="left"]')).toHaveLength(printOf('contract').left.length);
    expect(all.querySelectorAll('mark[data-tone="us"]').length).toBeGreaterThan(2);
  });
});

describe('an answer', () => {
  it('shows the spot and nothing else, until all of it is wanted', async () => {
    const { user } = setup('out');
    expect(screen.getByRole('status')).toHaveTextContent('Tell them by 31 Oct 2027.');
    expect(screen.getAllByRole('blockquote', { name: 'In the paper' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('region', { name: 'At a glance' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show all of it' }));
    expect(screen.getByRole('region', { name: 'At a glance' })).toBeInTheDocument();
  });
  it('several things to do are a list to tick off', () => {
    setup('todo');
    expect(screen.getAllByRole('button', { name: /^Done: / }).length).toBeGreaterThan(2);
  });
  it('says that nothing was found, and shows no spot as if there were one', () => {
    setup('none');
    expect(screen.getByRole('status')).toHaveTextContent('XO found nothing on that in it.');
    expect(screen.queryByRole('blockquote')).toBeNull();
  });
});

describe('two versions', () => {
  it('a ribbon and a card for each change; those that are ticked go into one letter', async () => {
    const { user, sent, id } = setup('changes', { 'POST /prints/$/letter': data['letterTo'] });
    const g = printOf('changes').against!;
    const cards = within(screen.getByRole('region', { name: 'What changed' })).getAllByRole('listitem').filter((x) => x.className === 'pr-change'); // prettier-ignore
    expect(cards).toHaveLength(g.changes.filter((c) => !c.small).length);
    expect(document.querySelectorAll('.pr-ribbons path')).toHaveLength(g.pairs.filter((p) => p.a !== undefined && p.b !== undefined).length); // prettier-ignore
    await user.click(screen.getByRole('button', { name: 'Write to them about: 30 days to 14 days' }));
    await user.click(screen.getByRole('button', { name: 'Write to them about it' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({ path: `/prints/${id}/letter`, method: 'POST', body: { kind: 'ask', asks: [], changes: ['“30 days” became “14 days” (2.2)'] } }); // prettier-ignore
    expect(await screen.findByText(/we would like to talk about them/)).toBeInTheDocument();
  });
  it('a tap on a ribbon opens its change', async () => {
    const { user } = setup('changes');
    await user.click(document.querySelectorAll('.pr-ribbons path[data-look="changed"]')[0]!);
    expect(document.querySelectorAll('.pr-change[data-on="true"]')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'What it says now' }));
    expect(screen.getByRole('region', { name: 'At a glance' })).toBeInTheDocument();
  });
  it('every bar stands in the drawing, and what changed can be told in a sentence', () => {
    const g = printOf('changes').against!;
    for (const n of [1, 12, 400]) {
      const bars = barsOf(Array.from({ length: n }, () => ({ size: 300, head: false })));
      expect(bars.at(-1)!.y + bars.at(-1)!.h).toBeLessThan(n > 100 ? 640 : 260);
    }
    for (const c of g.changes) expect(inWords(c).length).toBeGreaterThan(8);
    const long = trimmed([
      { kind: 'same', text: 'a word '.repeat(60) },
      { kind: 'new', text: 'x' },
      { kind: 'same', text: 'b word '.repeat(60) },
    ]);
    expect(long.map((p) => p.text.length).every((l) => l < 60)).toBe(true);
  });
});

describe('the paper', () => {
  it('is cut only where something is marked, and no letter is lost', () => {
    for (const k of ['letter', 'contract', 'changes'])
      printOf(k).blocks.forEach((b, i) => {
        const marks = printOf(k).points.filter((p) => p.at.b === i).map((p) => ({ ...p.at, tone: 'us' as const })); // prettier-ignore
        expect(
          bitsOf(b.text, marks, marks[0])
            .map((x) => x.text)
            .join(''),
        ).toBe(b.text);
      });
  });
  it('a very long one is still a few sheets', () => {
    expect(rowsOf(Array.from({ length: 3000 }, () => ({ text: 'x'.repeat(200), head: false }))).length).toBeLessThan(3001);
  });
});

describe('where they stand', () => {
  it('Home shows one whose day comes near, and none where nothing is due', async () => {
    const id = rawOf('letter').printId;
    const a = api({ 'GET /prints': data['lines'], [`GET /prints/${id}`]: data['letterKept'] });
    a.show(<KeptPaper see={see()} />);
    const list = await screen.findByRole('region', { name: 'Letters and contracts' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list).toHaveTextContent('Fri 8 Jan 2027, in 10 days');
    await userEvent.click(within(list).getByRole('button', { name: /Letter from Northgate/ }));
    expect(await within(list).findByRole('article', { name: /Paper: Letter from Northgate/ })).toBeInTheDocument();
  });
  it('one that is open stays when its nearest day is ticked off, until it is closed', async () => {
    const id = rawOf('letter').printId;
    const routes: Record<string, unknown> = {
      'GET /prints': data['lines'],
      [`GET /prints/${id}`]: data['letterKept'],
      [`POST /prints/${id}/done`]: data['letterKept'],
    };
    const a = api(routes);
    a.show(<KeptPaper see={see()} />);
    const user = userEvent.setup();
    const lane = await screen.findByRole('button', { name: /Letter from Northgate/ });
    await user.click(lane);
    const card = await screen.findByRole('article', { name: /Paper: Letter from Northgate/ });
    // from now on nothing of it is near
    routes['GET /prints'] = {
      prints: data['lines'].prints.map((x: any) => ({ ...x, next: x.next === undefined ? undefined : { ...x.next, near: false } })),
    };
    const before = a.sent.length;
    await user.click(card.querySelector('.pr-ring')!);
    await waitFor(() => expect(a.sent.length).toBeGreaterThan(before));
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.getByRole('article', { name: /Paper: Letter from Northgate/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^(?!Paper).*Letter from Northgate/, expanded: true }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Letters and contracts' })).toBeNull());
  });
  it('is drawn in a conversation out of what the API answers, and all of them as a list', () => {
    const act = { ask: vi.fn(), see: see() } as unknown as AskActions;
    const a = api({ 'GET /prints': data['lines'] });
    a.show(
      <>
        <AnswerCard answer={parseAskReply(data['changes']) as never} actions={act} />
        <AnswerCard answer={parseAskReply(data['all']) as never} actions={act} />
      </>,
    );
    expect(screen.getByRole('article', { name: /Paper: Supply agreement/ })).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Letters and contracts' })).toHaveTextContent('2 papers are kept');
  });
});
