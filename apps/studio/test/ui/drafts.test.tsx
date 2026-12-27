/**
 * ADR 0136 to 0138 in Studio: a page to touch, with where each part of it comes from, what is open as gaps to fill, a rule asked about once,
 * and scheduled tasks turned on with a tap. The answers are what a real API gave for a made-up workshop (drafts.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import { linesOf, mailLink, plainOf, withLine } from '../../src/ui/drafts/lines';
import { Shelf } from '../../src/ui/drafts/Shelf';
import { Tasks } from '../../src/ui/drafts/Tasks';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import json from './drafts.fixture.json';

const data = json as unknown as Record<string, any>;
type Sent = { path: string; body: any };
function api(routes: Record<string, unknown>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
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
const answerOf = (x: unknown) => parseAskReply(x) as Exclude<AskAnswer, { kind: 'answer' }>;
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
const all = (s = see()) => ({ onGo: vi.fn(), onCreateWorkflow: async () => true, see: s }) satisfies AskActions;
const idOf = (k: string) => data[k].answer.draftId as string;

describe('a page to touch', () => {
  it('a price is a gap with what was paid before; one tap fills it, the total follows, and a tap on it shows its row', async () => {
    const q = data['quote'].answer.draft;
    const price = q.blanks.find((b: { label: string }) => b.label.startsWith('Price'));
    const id = idOf('quote');
    const { sent, show } = api({
      [`POST /drafts/${id}/fill`]: data['priced'],
      [`GET /drafts/${id}/facts/${data['priced'].draft.facts.at(-1).id}`]: data['fact'],
    });
    const user = userEvent.setup();
    show(<AnswerCard answer={answerOf(data['quote'])} actions={all()} />);
    // the total is XO's to fill, so it is not counted among what is left
    expect(screen.getByRole('button', { name: '2 to fill' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: price.label }));
    const sheet = screen.getByRole('region', { name: price.label });
    expect(within(sheet).getByText(price.say[0].why)).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: new RegExp(price.say[0].say) }));
    expect(sent.at(-1)).toEqual({ path: `/drafts/${id}/fill`, body: { label: price.label, say: price.say[0].say } });
    const total = (await screen.findByText('Total')).closest('tr')!;
    expect(total).toHaveTextContent(price.say[0].say);
    await user.click(screen.getByRole('button', { name: price.say[0].say }));
    const where = await screen.findByRole('region', { name: 'Where it comes from' });
    await waitFor(() => expect(within(where).getByText('jobs.csv')).toBeInTheDocument());
    expect(within(where).getByText('Price (£)').closest('div')).toHaveAttribute('data-on', 'true');
  });

  it('says it where the list says otherwise, and the second time somebody changes the same thing it is asked about, once', async () => {
    const [a, b] = [idOf('letter'), idOf('letter2')];
    const { sent, show } = api({
      [`POST /drafts/${a}/text`]: data['changed'],
      [`POST /drafts/${a}/done`]: data['done1'],
      [`POST /drafts/${b}/done`]: data['done2'],
      [`POST /drafts/${b}/ways`]: data['many'],
      'POST /writing': data['writing'],
      'GET /credentials': { credentials: [] },
    });
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
    const first = show(<AnswerCard answer={answerOf(data['letter'])} actions={all()} />);
    expect(screen.getByRole('note')).toHaveTextContent('Your records say Done');
    await user.click(screen.getByRole('button', { name: 'Change “Hello Tom,”' }));
    const line = screen.getByRole('textbox', { name: 'The line' });
    await user.clear(line);
    await user.type(line, 'Hi Tom,');
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(sent.at(-1)!.body.text).toMatch(/^Hi Tom,\n/);
    await user.click(await screen.findByRole('button', { name: 'Copy' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'A way you write' })).toBeNull();
    first.unmount();

    show(<AnswerCard answer={answerOf(data['letter2'])} actions={all()} />);
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    const always = await screen.findByRole('region', { name: 'A way you write' });
    expect(always).toHaveTextContent('Hi {name}');
    await user.click(within(always).getByRole('button', { name: 'Always' }));
    expect(sent.at(-1)).toEqual({ path: '/writing', body: { key: data['done2'].ask[0].key, yes: true } });
    expect(await screen.findByText(/Every page follows it/)).toBeInTheDocument();
    // for everybody like this: the letter with fields again, in the card that sets it up
    await user.click(screen.getByRole('button', { name: 'Everybody like this' }));
    await waitFor(() => expect(sent.some((s) => s.path === `/drafts/${b}/ways` && s.body.every === true)).toBe(true));
    expect(await screen.findByText(/those|status/i, { selector: '.wy-part *' })).toBeInTheDocument();
  });

  it('a page that comes again: its figures open as pictures, what was left out is said, and one tap keeps it coming', async () => {
    const d = data['again'].answer.draft;
    const fig = data['figure'].fact;
    const f = d.facts.find((x: { kind: string }) => x.kind === 'figure');
    const { sent, show } = api({ [`GET /drafts/${d.draftId}/facts/${f.id}`]: data['figure'], 'POST /watches': data['watch'] });
    const user = userEvent.setup();
    show(<AnswerCard answer={answerOf(data['again'])} actions={all()} />);
    expect(screen.getByText(/Left out: 1 “Cancelled”/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: f.as })[0]!);
    expect(await screen.findByText(fig.read)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep it coming' }));
    expect(await screen.findByText(/It keeps coming/)).toBeInTheDocument();
    expect(sent.at(-1)!.body.on).toEqual({
      kind: 'page',
      ask: data['again'].answer.tell.ask,
      schedule: data['again'].answer.tell.schedule,
    });
  });

  it('pages in the making stand on Home as small sheets, and one opens there', async () => {
    const id = idOf('quote');
    const { show } = api({ 'GET /drafts': data['drafts'], [`GET /drafts/${id}`]: { draft: data['quote'].answer.draft } });
    const user = userEvent.setup();
    show(<Shelf see={see()} />);
    const shelf = await screen.findByRole('region', { name: 'Your pages' });
    // the two that were copied are done with
    expect(within(shelf).getAllByRole('button')).toHaveLength(2);
    await user.click(within(shelf).getByRole('button', { name: /Quote for Isla Reid/ }));
    expect(await within(shelf).findByRole('button', { name: '2 to fill' })).toBeInTheDocument();
  });

  it('the text itself stays plain: what is pasted, put in and handed to an email program', () => {
    const t = '# Quote\n\n| What | Price |\n| Repair | £40 |\n\n☐ Lock up\n\nHarbour';
    expect(linesOf(t).map((l) => l.kind)).toEqual(['title', 'gap', 'row', 'row', 'gap', 'check', 'gap', 'text']);
    expect(plainOf(t)).toBe('Quote\n\nWhat\tPrice\nRepair\t£40\n\n☐ Lock up\n\nHarbour');
    expect(withLine('Hello Tom,\n\nReady.\n\nKind regards,\nHarbour', 'Price: £40.', true)).toBe(
      'Hello Tom,\n\nReady.\n\nPrice: £40.\n\nKind regards,\nHarbour',
    );
    const d = { to: { name: 'Tom', email: 'tom+a@mail.example' }, title: 'T', subject: 'Ready & waiting', text: 'Hello\nTom' };
    expect(mailLink(d)).toBe('mailto:tom%2Ba@mail.example?subject=Ready%20%26%20waiting&body=Hello%0D%0ATom');
    expect(mailLink({ ...d, to: { name: 'Tom' } })).toBeUndefined();
  });
});

describe('scheduled tasks of another assistant', () => {
  it('nothing is sent before a person asks, each says what it becomes, and one tap turns one on', async () => {
    const { sent, show } = api({ 'POST /scheduled-tasks': data['tasks'], 'POST /watches': data['watch'] });
    const user = userEvent.setup();
    const onGoal = vi.fn();
    const tasks = ['Weekly', 'Prices', 'Ready', 'News'].map((name, i) => ({
      id: `t${i}`,
      name,
      prompt: `${name} words`,
      cron: '0 9 * * 1',
    }));
    show(<Tasks workspaceId="ws_1" tasks={tasks} from="Claude" onGoal={onGoal} />);
    expect(sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Try them here' }));
    expect(sent[0]!.body.tasks[0]).toEqual({ name: 'Weekly', prompt: 'Weekly words', cron: '0 9 * * 1' });
    expect(await screen.findByText(/Every weekday at 08:30/)).toBeInTheDocument();
    expect(screen.getByText(/It looks things up on the web/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /News/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Turn on Weekly' }));
    expect(await screen.findByText('On')).toBeInTheDocument();
    expect(sent.at(-1)!.body).toEqual({ on: data['tasks'].tasks[0].on, name: 'Weekly' });
    await user.click(screen.getByRole('button', { name: 'Set up Ready' }));
    expect(onGoal).toHaveBeenCalledWith(expect.stringMatching(/^Email every customer.*every day at 17:00$/));
  });
});
