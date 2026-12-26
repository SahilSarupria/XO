/**
 * ADR 0121 to 0123 in Studio: what the team knows, bringing it from another assistant, and XO in the assistant a person already uses.
 * The answers are what a real API gave for a made-up events studio (bring-assistants.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { claudeChat, fileOf, zip } from '../arrivals/make';
import data from './bring-assistants.fixture.json';
import { AssistantPanel } from '../../src/ui/AssistantPanel';
import { BringOverScreen } from '../../src/ui/BringOverScreen';
import { keepLetInRequest, LetInGate, letInWaits } from '../../src/ui/LetInPage';
import { SessionProvider } from '../../src/ui/session';
import { TeamMemoryScreen } from '../../src/ui/TeamMemoryScreen';

type Sent = { method: string; path: string; body: unknown };
function api(routes: Readonly<Record<string, unknown>>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    let body: unknown = null;
    if (typeof init?.body === 'string') body = JSON.parse(init.body);
    if (method !== 'GET') sent.push({ method, path, body });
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
const [quotes, florist] = data.memory.waiting;

describe('team memory', () => {
  const show = (canWrite = true, more: Record<string, unknown> = {}) => {
    const a = api({ 'GET /team-memory': data.memory, ...more });
    a.show(<TeamMemoryScreen workspaceId="ws_1" canWrite={canWrite} onBring={() => undefined} />);
    return a;
  };
  it('shows what waits beside what the team remembers now, and takes it in its place', async () => {
    const user = userEvent.setup();
    const { sent } = show(true, { [`POST /team-memory/lines/${quotes!.factId}/accept`]: { ...data.memory, waiting: [florist] } });
    const waiting = await screen.findByRole('region', { name: 'Suggested to remember' });
    expect(within(waiting).getByText(quotes!.text)).toBeInTheDocument();
    expect(within(waiting).getByText('The team remembers now: “Quotes are valid for 30 days.”')).toBeInTheDocument();
    await user.click(within(waiting).getByRole('button', { name: 'Use this instead' }));
    await waitFor(() => expect(screen.getByText('One line waits for you')).toBeInTheDocument());
    expect(sent).toEqual([
      { method: 'POST', path: `/team-memory/lines/${quotes!.factId}/accept`, body: { instead: quotes!.differs!.factId } },
    ]);
  });
  it('says who wrote a line and where it came from, finds one, and shows a way of doing something whole', async () => {
    const user = userEvent.setup();
    show(true, { [`GET /team-memory/how-to/${data.howTo.howToId}`]: data.howTo });
    const known = await screen.findByRole('region', { name: 'What we know' });
    expect(within(known).getByText(/^Written here by Asha Rao on /)).toBeInTheDocument();
    await user.type(within(known).getByLabelText('Find a line'), 'florist');
    expect(within(known).getAllByRole('listitem')).toHaveLength(1);
    await user.click(screen.getAllByRole('button', { name: 'Read it' })[0]!);
    expect(await screen.findByText(/Thank them by first name\./)).toBeInTheDocument();
  });
  it('does not put a new line beside one that says otherwise unless the person wants both, and keeps no password', async () => {
    const user = userEvent.setup();
    const { sent } = show(true, { 'POST /team-memory': data.brought });
    await user.click(await screen.findByRole('button', { name: 'Add a line' }));
    const form = screen.getByRole('form', { name: 'Add a line' });
    await user.type(within(form).getByLabelText(/What should the team remember/), 'Quotes are valid for 60 days');
    await user.click(within(form).getByRole('button', { name: 'Remember it' }));
    expect(await within(form).findByText('The team remembers something else already: “Quotes are valid for 30 days.”')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Keep both' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent.map((s) => s.body)).toEqual([
      { lines: [{ text: 'Quotes are valid for 60 days' }] },
      { lines: [{ text: 'Quotes are valid for 60 days' }], anyway: true },
    ]);
  });
  it('who may only look sees no button that changes it', async () => {
    show(false);
    await screen.findByRole('region', { name: 'What we know' });
    for (const name of ['Add a line', 'Remember it', 'Change', 'Take out']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});

describe('bringing it over', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 10, 2) + n * 86_400_000).toISOString();
  const download = () =>
    fileOf(
      'data.zip',
      zip({
        'conversations.json': JSON.stringify(
          [0, 7, 14, 21].map((n) => claudeChat(day(n), 'SECRET-CHAT Make the run sheet from the booking form', ['form.pdf'])),
        ),
        'memories.json': JSON.stringify([
          {
            conversations_memory:
              '**Work**\n\n- Quotes are valid for 60 days\n- The caterer needs numbers\n\n**Personal context**\n\n- Has two children',
          },
        ]),
        'projects.json': JSON.stringify([
          { uuid: 'p', name: 'Run sheet', prompt_template: 'Guests first.', docs: [{ filename: 'House rules', content: 'Quiet at 11.' }] },
        ]),
      }),
    );
  it('reads the download without sending anything, sends only what was ticked, and settles what says otherwise', async () => {
    const user = userEvent.setup();
    const onGoal = vi.fn();
    const source = {
      sourceId: 'src_1',
      originalFilename: 'x',
      extension: '.md',
      byteSize: 1,
      createdAt: day(0),
      status: 'stored',
      mediaType: 'text/markdown',
    };
    const a = api({
      'POST /team-memory': data.brought,
      'POST /sources?filename=Run%20sheet%20-%20House%20rules.md': source,
    });
    a.show(<BringOverScreen workspaceId="ws_1" onGoal={onGoal} onMemory={() => undefined} />);
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, download());
    const keeps = await screen.findByRole('region', { name: 'What you keep asking' });
    expect(within(keeps).getByText(/Asked on 4 days, about every Monday, .* usually with a PDF\./)).toBeInTheDocument();
    expect(a.sent, 'reading sends nothing').toEqual([]);
    expect(screen.getByRole('checkbox', { name: /Quotes are valid for 60 days/ })).not.toBeChecked();
    expect(screen.getByText('One line looks personal')).toBeInTheDocument();
    expect(screen.getByText(/4 chats stay on your computer/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Quotes are valid for 60 days' }));
    await user.click(screen.getByRole('checkbox', { name: 'Run sheet' }));
    await user.click(screen.getByRole('checkbox', { name: 'House rules' }));
    await user.click(screen.getByRole('button', { name: 'Add 3 to the team’s memory' }));
    const other = await screen.findByRole('region', { name: 'Which is right' });
    expect(a.sent.map((s) => [s.path, s.body]).slice(0, 2)).toEqual([
      [
        '/team-memory',
        {
          from: 'claude',
          label: 'Download of Claude',
          lines: [{ text: 'Quotes are valid for 60 days', topic: 'Work' }],
          howTos: [{ title: 'Run sheet', when: 'When working on Run sheet', body: 'Guests first.' }],
        },
      ],
      ['/sources?filename=Run%20sheet%20-%20House%20rules.md', null],
    ]);
    expect(JSON.stringify(a.sent)).not.toMatch(/SECRET-CHAT|children/);
    expect(screen.getByText(/looks like a password or a key/)).toBeInTheDocument();
    await user.click(within(other).getByRole('button', { name: 'Keep ours' }));
    expect(screen.queryByRole('region', { name: 'Which is right' })).toBeNull();
    // the work that repeats is still there, and starts a workflow in the person's own words
    await user.click(screen.getByRole('button', { name: 'Let XO do it' }));
    expect(onGoal).toHaveBeenCalledWith('SECRET-CHAT Make the run sheet from the booking form. Do this every Monday.');
  });
  it('takes what any assistant wrote about what it remembers, and says when there is nothing', async () => {
    const user = userEvent.setup();
    const a = api({});
    a.show(<BringOverScreen workspaceId="ws_2" onGoal={() => undefined} onMemory={() => undefined} />);
    await user.click(screen.getByText('From any assistant, without a download'));
    await user.type(screen.getByLabelText('Its answer'), '- We close at noon on Fridays');
    await user.click(screen.getByRole('button', { name: 'Read it' }));
    expect(await screen.findByRole('checkbox', { name: 'We close at noon on Fridays' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose another file' }));
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type=file]')!,
      fileOf('empty.zip', zip({ 'conversations.json': '[]' })),
    );
    expect(await screen.findByText('XO found nothing here to bring.')).toBeInTheDocument();
    expect(a.sent).toEqual([]);
  });
});

describe('your assistant', () => {
  const show = (inside: unknown, more: Record<string, unknown> = {}) => {
    const a = api({ 'GET /inside': inside, ...more });
    a.show(<AssistantPanel workspaceId="ws_1" />);
    return a;
  };
  it('says what stays when somebody changes assistants, who uses which, and lets starting work be allowed', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.inside, { 'POST /inside': { ...data.inside, start: true } });
    expect(await screen.findByText('https://xo.example.com/api/inside')).toBeInTheDocument();
    expect(screen.getByText(/10 lines your team remembers, 2 ways of doing things and 1 workflow stay here\./)).toBeInTheDocument();
    expect(screen.getByText('In use now: Claude (one person).')).toBeInTheDocument();
    expect(screen.getByText('It cannot approve anything')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'People may start workflows from their assistant' }));
    await waitFor(() => expect(sent).toEqual([{ method: 'POST', path: '/inside', body: { on: true, start: true } }]));
  });
  it('is off until somebody who manages the workspace switches it on, and says where it cannot be', async () => {
    const off = { ...data.inside, on: false, links: [], assistants: [] };
    const first = show(off);
    expect(await screen.findByRole('button', { name: 'Switch it on' })).toBeInTheDocument();
    expect(first.sent).toEqual([]);
    show({ ...off, manages: false });
    expect(await screen.findByText('Whoever manages this workspace can switch it on.')).toBeInTheDocument();
    show({ ...off, cannotBe: 'stays_here' });
    expect(await screen.findByText(/keeps everything on its own machines/)).toBeInTheDocument();
  });
});

describe('an assistant asks to be let in', () => {
  const asked = (over: Record<string, unknown> = {}, ws: Record<string, unknown> = {}) => ({
    app: 'Claude',
    host: 'claude.ai',
    known: 'Claude',
    own: false,
    no: 'https://claude.ai/back?error=access_denied',
    workspaces: [{ workspaceId: 'ws_1', name: 'Hillside', on: true, letsIn: true, manages: false, can: data.inside.can, ...ws }],
    ...over,
  });
  const arrive = (answer: unknown, more: Record<string, unknown> = {}) => {
    window.history.replaceState(null, '', '/let-in#xor_abc.def');
    keepLetInRequest();
    const go = vi.fn();
    const a = api({ 'POST /me/assistant': answer, 'POST /inside/allow': { to: 'https://claude.ai/back?code=1' }, ...more });
    a.show(
      <LetInGate account={null} go={go}>
        <p>the rest of XO</p>
      </LetInGate>,
    );
    return { ...a, go };
  };
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  it('keeps the request through signing in, out of the address, and goes back with the answer', async () => {
    const user = userEvent.setup();
    const { sent, go } = arrive(asked());
    expect(window.location.hash).toBe('');
    expect(letInWaits()).toBe(true);
    expect(await screen.findByRole('heading', { name: 'Claude wants to use XO as you' })).toBeInTheDocument();
    expect(screen.getByText(/It cannot approve anything\. What it looks up goes to Claude\./)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Let Claude in' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://claude.ai/back?code=1'));
    expect(sent.map((s) => [s.path, s.body])).toEqual([
      ['/me/assistant', { request: 'xor_abc.def' }],
      ['/inside/allow', { request: 'xor_abc.def' }],
    ]);
    expect(letInWaits()).toBe(false);
  });
  it('no is an answer too', async () => {
    const user = userEvent.setup();
    const { go } = arrive(asked());
    await user.click(await screen.findByRole('button', { name: 'No' }));
    expect(go).toHaveBeenCalledWith('https://claude.ai/back?error=access_denied');
  });
  it('an app nobody here knows gets no yes, and is named by where it answers, not by what it calls itself', async () => {
    arrive(asked({ known: null, host: 'claude.ai.example.net' }, { letsIn: false, manages: true }));
    expect(await screen.findByText('It answers to claude.ai.example.net')).toBeInTheDocument();
    expect(screen.getByText(/Hillside does not let claude\.ai\.example\.net in\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Let|^Switch/ })).toBeNull();
  });
  it('who manages the workspace switches it on with the same yes; anybody else is told whom to ask', async () => {
    const user = userEvent.setup();
    const { sent } = arrive(asked({}, { on: false, letsIn: false, manages: true }), { 'POST /inside': data.inside });
    await user.click(await screen.findByRole('button', { name: 'Switch it on and let Claude in' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual(['/me/assistant', '/inside', '/inside/allow']));
  });
  it('with nothing asked the rest of XO is there', () => {
    api({}).show(
      <LetInGate account={null}>
        <p>the rest of XO</p>
      </LetInGate>,
    );
    expect(screen.getByText('the rest of XO')).toBeInTheDocument();
  });
});
