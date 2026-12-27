/**
 * ADR 0146 and 0147 in Studio: something wanted from people seen before anybody is asked, their page in a phone, the letter; then a ring for
 * each that closes, what is odd settled by a tap, and one link with a square to scan. The answers are what a real API gave for a made-up fair
 * (gather.fixture.json); the pages in the phone are cut to their headings.
 */
import { createHash } from 'node:crypto';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { qrOf } from '../../src/platform/qr';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseGathering } from '../../src/platform/wire-gather';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { PeopleCard } from '../../src/ui/gather/PeopleCard';
import { initials } from '../../src/ui/gather/parts';
import { GoingCard } from '../../src/ui/ways/Going';
import { SessionProvider } from '../../src/ui/session';
import json from './gather.fixture.json';

const data = json as unknown as Record<string, any>;
const ID = data['going'].gathering.gatherId as string;
const OPEN = data['open'].gathering.gatherId as string;
const NONE: Record<string, unknown> = {
  'GET /constructed-workflows': { workflows: [] },
  'GET /constructed-workflows/recent-runs': { runs: [] },
  'GET /watches': { watches: [] },
  'GET /kept-goals': { goals: [] },
  'GET /list-recipes': { recipes: [] },
  'GET /papers': { papers: [] },
};
beforeAll(() => {
  URL.createObjectURL = () => 'blob:file';
  URL.revokeObjectURL = () => undefined;
});
function api(more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const routes: Record<string, unknown> = {
    'POST /gatherings/look': data['with'],
    'POST /gatherings': data['started'],
    'GET /gatherings': data['lines'],
    'GET /whole-jobs': data['jobs'],
    [`GET /gatherings/${ID}`]: data['going'],
    [`GET /gatherings/${OPEN}`]: data['open'],
    [`POST /gatherings/${ID}/seen`]: data['going'],
    [`POST /gatherings/${OPEN}/seen`]: data['open'],
    [`POST /gatherings/${ID}/right`]: data['right'],
    [`POST /gatherings/${ID}/again`]: data['again'],
    [`POST /gatherings/${ID}/type`]: data['typed'],
    'GET /email/accounts': { accounts: [] },
    ...NONE,
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (path.endsWith('/file'))
      return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="Shirt size.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { gathering?: { gatherId?: string } } | undefined;
    // what somebody changed is what the next reading gives
    if (method === 'POST' && answer?.gathering?.gatherId !== undefined && !path.endsWith('/seen'))
      routes[`GET /gatherings/${answer.gathering.gatherId}`] = answer;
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
/** The sandbox this was recorded in has no address of its own to write from. */
const withMail = (d: any) => ({ ...d, canMail: true, noPlace: false });

describe('something wanted from people, before anybody is asked (ADR 0146)', () => {
  it('shows who lacks what, the things as tiles, and their own page in a phone that is tapped through', async () => {
    api().show(<AnswerCard answer={answerOf('draft')} actions={actions(see())} />);
    const card = screen.getByRole('article', { name: /^Ask people: Shirt size and first aid certificate/ });
    expect(within(card).getByRole('region', { name: 'Who is asked' })).toHaveTextContent('5 of 6lack something · Crew');
    const tiles = within(within(card).getByRole('region', { name: 'What is asked' })).getAllByRole('button');
    expect(tiles.map((t) => t.textContent)).toEqual([
      'Shirt size5 missing',
      'First aid certificate5 missing',
      'Certificate runs outworth asking too',
      'Something elseyour own question',
    ]);
    const frame = () => within(card).getByTitle(/^Their page/) as HTMLIFrameElement;
    expect(frame().getAttribute('sandbox')).toBe('');
    expect(frame().srcdoc).toContain('Page 1');
    await userEvent.click(within(card).getByRole('button', { name: 'Next page, 2 of 3' }));
    expect(frame().srcdoc).toContain('Page 2');
    await userEvent.click(within(card).getByRole('button', { name: 'Page 3' }));
    expect(within(card).getByRole('button', { name: 'Back to the first page' })).toBeInTheDocument();
  });

  it('takes in what is worth asking too, and starts only by the one button', async () => {
    const a = { ...data['draft'].answer, draft: withMail(data['draft'].answer.draft) };
    const { sent, show } = api({ 'POST /gatherings/look': { draft: withMail(data['with'].draft) } });
    show(<AnswerCard answer={parseAskReply({ answer: a }) as any} actions={actions(see())} />);
    await userEvent.click(screen.getByRole('button', { name: /Certificate runs out/ }));
    await waitFor(() => expect(screen.getByText('read from it')).toBeInTheDocument());
    expect(sent.map((s) => s.path)).toEqual(['/gatherings/look']);
    expect(sent[0]!.body.plan.asks).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Write to 4 people' }));
    // the letters are ready, and wait
    expect(await screen.findByRole('region', { name: 'Waits for your yes' })).toHaveTextContent('4 letters wait for your yes');
    expect(sent.at(-1)).toMatchObject({ path: '/gatherings', body: { how: 'mail' } });
    expect(screen.getByText(/No address in the list for Finn Oke/)).toBeInTheDocument();
  });

  it('a question of one’s own takes a kind of answer and choices; what was asked for and refused is said', async () => {
    const d = data['draft'].answer.draft;
    const { sent, show } = api();
    show(
      <AnswerCard
        answer={
          parseAskReply({ answer: { ...data['draft'].answer, draft: { ...d, refused: ['Bank details'], doubts: ['saturday'] } } }) as any
        }
        actions={actions(see())}
      />,
    );
    expect(screen.getByText(/Not asked for through a link: bank details/)).toBeInTheDocument();
    expect(screen.getByText(/Not used: “saturday”/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Something else/ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'The question they read' }), 'Which evening suits you?');
    await userEvent.click(screen.getByRole('radio', { name: 'A choice' }));
    expect(screen.getByRole('button', { name: 'Keep it' })).toBeDisabled();
    await userEvent.type(screen.getByRole('textbox', { name: 'To choose from, with commas' }), 'Monday, Friday');
    await userEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body.plan.asks.at(-1)).toEqual({
      id: 'a3',
      title: 'Which evening suits you',
      question: 'Which evening suits you?',
      kind: 'choice',
      choices: ['Monday', 'Friday'],
    });
  });

  it('one from an earlier conversation is looked up again by what was said', async () => {
    const { draft: _d, ...kept } = data['draft'].answer;
    const { sent, show } = api({ 'POST /gatherings/look': { draft: data['draft'].answer.draft } });
    show(<AnswerCard answer={parseAskReply({ answer: kept }) as any} actions={actions(see())} />);
    expect(await screen.findByRole('article', { name: /^Ask people/ })).toBeInTheDocument();
    expect(sent[0]!.body).toMatchObject({ asked: kept.asked, plan: { mode: 'list' } });
  });

  it('whoever may not set up work sees it, and starts nothing', () => {
    api().show(<AnswerCard answer={answerOf('draft')} actions={actions(see({ canAuthor: false, canManage: false }))} />);
    expect(screen.queryByRole('button', { name: /links|Write to/ })).not.toBeInTheDocument();
    expect(screen.getByText('Somebody who may set up work here starts it.')).toBeInTheDocument();
  });
});

describe('while they answer (ADR 0147)', () => {
  it('has a ring for each, what is odd first, and settles it by a tap', async () => {
    const { sent, show } = api();
    show(<AnswerCard answer={answerOf('named')} actions={actions(see())} />);
    const card = screen.getByRole('article', { name: /^Asked: Shirt size/ });
    expect(card).toHaveTextContent('3 of 5');
    const odd = within(card).getByRole('list', { name: 'To look at' });
    expect(within(odd).getAllByRole('listitem')).toHaveLength(2);
    expect(odd).toHaveTextContent('Cleo Dahl: Certificate runs outOver since 9 May 2024');
    expect(odd).toHaveTextContent('Dev Shah: First aid certificateCannot give it: “The course is in March”');
    await userEvent.click(within(odd).getByRole('button', { name: /^That is fine: Dev Shah/ }));
    await waitFor(() => expect(within(card).queryByText(/The course is in March/)).not.toBeInTheDocument());
    await userEvent.click(within(card).getByRole('button', { name: /^Ask again: Cleo Dahl/ }));
    await waitFor(() => expect(card).toHaveTextContent(/^.*2 of 5/));
    expect(sent.filter((s) => !s.path.endsWith('/seen')).map((s) => [s.path.split('/').at(-1), s.body.piece])).toEqual([
      ['right', 'a2'],
      ['again', 'a3'],
    ]);
    expect(card).toHaveTextContent(/Reminder .*only to who still owes/);
  });

  it('opens somebody where they were tapped, with their link, and types in for who rings', async () => {
    const { sent, show } = api();
    show(<PeopleCard gathering={parseGathering(data['going'].gathering)} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ben Rao, All here' }));
    const ben = screen.getByRole('region', { name: 'Ben Rao' });
    expect(ben).toHaveTextContent('9 May 2028read from the file');
    expect(within(ben).getByRole('button', { name: 'Open Ben Rao - First aid certificate.pdf' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Elin Moss, Not opened yet' }));
    const elin = screen.getByRole('region', { name: 'Elin Moss' });
    expect(within(elin).getByRole('button', { name: /^Copy their link/ })).toBeInTheDocument();
    await userEvent.click(within(elin).getByRole('button', { name: 'Type it in: Shirt size for Elin Moss' }));
    await userEvent.type(within(elin).getByRole('combobox'), 'M');
    await userEvent.click(within(elin).getByRole('button', { name: 'Take it' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Elin Moss, Started' })).toBeInTheDocument());
    expect(sent.at(-1)!.body).toMatchObject({ piece: 'a1', value: 'M' });
  });

  it('who still owes one thing is one tap on its bar', async () => {
    api().show(<PeopleCard gathering={parseGathering(data['going'].gathering)} see={see()} />);
    const people = () => within(screen.getByRole('region', { name: 'Everybody asked' })).getAllByRole('listitem').length;
    expect(people()).toBe(5);
    await userEvent.click(within(screen.getByRole('list', { name: 'What is in' })).getByRole('button', { name: /Shirt size/ }));
    expect(people()).toBe(2);
    expect(screen.getByText(/2 people without shirt size/)).toBeInTheDocument();
  });

  it('one link for anybody has a square to scan, and what they said is added up', async () => {
    api().show(<PeopleCard gathering={parseGathering(data['open'].gathering)} see={see()} />);
    expect(screen.getByRole('button', { name: 'Save the square to print' })).toBeInTheDocument();
    const said = screen.getByRole('region', { name: 'What they said' });
    expect(said).toHaveTextContent('10in all, 2.5 on average');
    expect(said).toHaveTextContent('None3Nuts1');
  });

  it('what goes is seen with everything that runs, once, and not again as a job', async () => {
    api().show(<GoingCard see={see()} />);
    const list = await screen.findByRole('region', { name: 'People you asked' });
    expect(
      within(list)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([expect.stringContaining('Open day4 answers'), expect.stringContaining('Shirt size and first aid certificate')]);
    expect(screen.queryByRole('list', { name: 'Jobs' })).not.toBeInTheDocument();
  });
});

describe('the parts', () => {
  it('draws the square that a phone reads (checked with another reader when it was made)', () => {
    const m = qrOf('https://xo.example/asked/abc')!;
    expect(m).toHaveLength(29);
    expect(
      createHash('sha256')
        .update(m.map((r) => r.map(Number).join('')).join('\n'))
        .digest('hex'),
    ).toBe('77555267f770958ce3667eaa3fd9847be62e77fc247f3a8a8365efe1d98be1f2');
    expect(qrOf('x'.repeat(5000))).toBeUndefined();
  });
  it('initials of anybody', () => {
    expect(['Ben Rao', 'Ada', 'Jean-Luc de la Tour', '3 Oak Street', ''].map(initials)).toEqual(['BR', 'A', 'JT', '3S', '?']);
  });
});
