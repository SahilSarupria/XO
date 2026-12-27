/**
 * ADR 0139, 0140 in Studio: a file dropped into the chat, seen from above; each kind of change as a switch; what XO is not sure of as a
 * tap; two files held against each other; and files that are always done the same. The answers are what a real API gave (lists.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { handOver, isArrival, takeOver } from '../../src/arrivals/handover';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parseListRecipes } from '../../src/platform/wire-lists';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import { BringFiles, sendFilesOnly, useAttachments } from '../../src/ui/chat/attachments';
import { EveryTime } from '../../src/ui/lists/EveryTime';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { SessionProvider } from '../../src/ui/session';
import json from './lists.fixture.json';

const data = json as unknown as Record<string, any>;
type Sent = { path: string; body: any };
function api(routes: Record<string, unknown>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = u.pathname.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}${u.search}`] ?? routes[`${method} ${path}`];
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
const id = data['look'].answer.jobId as string;

describe('a file dropped into the chat', () => {
  it('is seen from above with what looks wrong, and one tap puts it right', async () => {
    const { sent, show } = api({
      [`POST /list-jobs/${id}/right`]: data['right'],
      [`POST /list-jobs/${id}/switch`]: data['off'],
      [`POST /list-jobs/${id}/answer`]: data['answered'],
      [`POST /list-jobs/${id}/every`]: data['every'],
      [`GET /list-jobs/${id}/rows?show=all&from=0`]: data['rows'],
    });
    const user = userEvent.setup();
    const s = see();
    show(<AnswerCard answer={answerOf(data['look'])} actions={all(s)} />);
    const above = screen.getByRole('img', { name: /The file from above, 96 rows\. Changed in .*Phone.*4 rows went/ });
    // a changed cell has a colour, and a row that went a line
    expect(above.querySelectorAll('rect[data-tone="write"]').length).toBeGreaterThan(20);
    expect(above.querySelectorAll('.lw-went').length).toBeGreaterThan(1);
    expect(screen.getByText(/cells to put right/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Excel' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Put it right' }));
    expect(await screen.findByRole('button', { name: 'Excel' })).toBeInTheDocument();
    // looking at one kind of change dims every other
    const dates = screen.getByRole('button', { name: /^Joined like/ });
    await user.click(dates);
    expect(dates).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('rect[data-tone="word"][data-dim="true"]').length).toBeGreaterThan(0);
    // switched off, it goes back
    await user.click(screen.getByRole('switch', { name: /^Joined like/ }));
    expect(sent.at(-1)).toEqual({ path: `/list-jobs/${id}/switch`, body: { key: 'days:Joined', on: false } });
    await waitFor(() => expect(screen.getByRole('switch', { name: /^Joined like/ })).toHaveAttribute('aria-checked', 'false'));
    // it is kept or done every time only once nothing is open
    expect(screen.getByRole('button', { name: 'Every time' })).toBeDisabled();
    expect(screen.getByText(/The same group\?/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Yes to all/ }));
    expect(Object.values(sent.at(-1)!.body.answers)).toEqual(['yes', 'yes', 'yes']);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Every time' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Every time' }));
    expect(await screen.findByText('Every file like this is done the same.')).toBeInTheDocument();
    // a changed cell says what it was
    await user.click(screen.getByRole('button', { name: /^See all/ }));
    const rows = screen.getByRole('region', { name: 'Rows' });
    await waitFor(() => expect(within(rows).getAllByRole('row').length).toBeGreaterThan(10));
    await user.click(within(rows).getByRole('button', { name: 'Tom Baird, was TOM BAIRD' }));
    expect(screen.getByText('Row 2, Name: was “TOM BAIRD”')).toBeInTheDocument();
    // what is often done next is a tap
    await user.click(screen.getByRole('button', { name: /^One sheet for each/ }));
    expect(s.ask).toHaveBeenCalledWith('One sheet for each Group');
  });

  it('two files: what is gone, changed, the same and new, and a tap shows the rows', async () => {
    const two = data['two'].answer;
    const { show } = api({ [`GET /list-jobs/${two.jobId}/rows?show=new&from=0`]: data['new'] });
    const user = userEvent.setup();
    show(<AnswerCard answer={answerOf(data['two'])} actions={all()} />);
    expect(screen.getByRole('button', { name: '4 Changed' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /, was £/ })).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: '3 New' }));
    expect(await screen.findByText('Pump mini')).toBeInTheDocument();
  });

  it('a viewer takes the file, and is not offered to keep it', () => {
    const { show } = api({});
    show(
      <AnswerCard
        answer={{
          kind: 'job',
          jobId: id,
          title: 'x',
          job: (answerOf({ answer: { kind: 'job', jobId: id, title: 'x', job: data['answered'].job } }) as any).job,
        }}
        actions={all(see({ canAuthor: false }))}
      />,
    );
    expect(screen.getByRole('button', { name: 'Excel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Use it in XO' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Every time' })).toBeNull();
  });
});

describe('the next file', () => {
  it('waits with its one question among what needs the person, and in the list of what is done every time', async () => {
    const summer = data['summer'].job;
    const { show } = api({ [`GET /list-jobs/${summer.jobId}`]: data['summer'] });
    const user = userEvent.setup();
    const first = show(<AnswerCard answer={answerOf(data['waiting'])} actions={all()} />);
    expect(screen.getByText('members summer.csv')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Answer' }));
    expect(await screen.findByRole('button', { name: 'Yes, Sunday ried is Sunday ride' })).toBeInTheDocument();
    first.unmount();
    show(<EveryTime recipes={parseListRecipes(data['recipes'])} see={see()} />);
    expect(screen.getByText('members summer.csv has something to ask')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '2 files so far' })).toBeInTheDocument();
  });
});

describe('what is dropped', () => {
  it('lists go without a word; a download of another assistant is brought over', async () => {
    const said = vi.fn(async () => true);
    const analyse = vi.fn(async () => true);
    const files = (names: string[]) =>
      ({
        items: names.map((n) => ({ file: new File(['x'], n) })),
        ready: names,
        single: names.length === 1 ? { sourceId: 'a', name: names[0] } : undefined,
      }) as never;
    await sendFilesOnly(files(['a.csv', 'b.xlsx']), { analyseSource: analyse }, said);
    expect(said).toHaveBeenCalledWith('', ['a.csv', 'b.xlsx']);
    await sendFilesOnly(files(['notes.pdf']), { analyseSource: analyse }, said);
    expect(analyse).toHaveBeenCalled();

    expect([isArrival('data-2026.zip'), isArrival('orders.xlsx')]).toEqual([true, false]);
    const brought = vi.fn();
    const Box = () => {
      const a = useAttachments(async () => ({ ok: true, sourceId: 's' }));
      return (
        <button type="button" onClick={() => a.add([new File(['x'], 'claude.zip'), new File(['a,b'], 'list.csv')])}>
          drop {a.items.length}
        </button>
      );
    };
    render(
      <BringFiles.Provider value={brought}>
        <Box />
      </BringFiles.Provider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'drop 0' }));
    expect(brought.mock.calls[0]![0].map((f: File) => f.name)).toEqual(['claude.zip']);
    expect(await screen.findByRole('button', { name: 'drop 1' })).toBeInTheDocument();
    handOver('ws_1', [new File(['x'], 'claude.zip')]);
    expect(takeOver('ws_1')).toHaveLength(1);
    expect(takeOver('ws_1')).toBeUndefined();
  });
});
