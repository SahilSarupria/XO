/**
 * ADR 0144 and 0145 in Studio: a pile dropped into the chat box, the table it becomes, a value lit on its paper, a doubt settled by looking,
 * a place shown once, and the papers that come by themselves. The answers are what a real API gave for a made-up café (papers.fixture.json).
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseAskReply, type AskAnswer } from '../../src/platform/wire-ask';
import { parsePaperTable, type PaperTableWire } from '../../src/platform/wire-papers';
import { AnswerCard, type AskActions } from '../../src/ui/AskTurns';
import { AttachmentChips, fitting, needsNoWords, useAttachments } from '../../src/ui/chat/attachments';
import type { SeeActions } from '../../src/ui/pictures/AskCards';
import { LatePapers } from '../../src/ui/papers/Growing';
import { PaperCard } from '../../src/ui/papers/PaperCard';
import { amount, said } from '../../src/ui/papers/parts';
import { SessionProvider } from '../../src/ui/session';
import json from './papers.fixture.json';

const data = json as unknown as Record<string, any>;
const table = (k: string, more: Partial<PaperTableWire> = {}): PaperTableWire => ({
  ...parsePaperTable(k === 'dropped' ? data[k].answer.table : data[k].table),
  ...more,
});
const ID = data['dropped'].answer.tableId as string;
const ROUTES: Record<string, unknown> = {
  [`GET /papers/${data['also'].table.tableId}`]: data['also'],
  [`POST /papers/${ID}/value`]: data['shown'],
  [`POST /papers/${ID}/right`]: { table: { ...data['shown'].table, asks: 0 } },
  [`POST /papers/${ID}/keep`]: data['every'],
  [`POST /papers/${ID}/columns`]: data['lines'],
  [`POST /papers/${ID}/seen`]: data['came'],
  [`POST /papers/${ID}/papers`]: data['added'],
  [`DELETE /papers/${ID}`]: { forgotten: true },
  'GET /papers': data['piles'],
};
beforeAll(() => {
  URL.createObjectURL = () => 'blob:page';
  URL.revokeObjectURL = () => undefined;
  // the test page has no pointer events of its own
  window.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent;
});
function api(at = 'dropped', more: Record<string, unknown> = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  const routes: Record<string, unknown> = {
    ...ROUTES,
    [`GET /papers/${ID}`]: at === 'dropped' ? { table: data['dropped'].answer.table } : { table: data[at].table },
    ...more,
  };
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (/\/page\//.test(path)) return new Response('png', { status: 200, headers: { 'content-type': 'image/png' } });
    if (/\/file\?/.test(path))
      return new Response('xlsx', { status: 200, headers: { 'content-disposition': 'attachment; filename="Invoices.xlsx"' } });
    if (method !== 'GET') sent.push({ path, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
    const answer = routes[`${method} ${path}`] as { table?: { tableId?: string } } | undefined;
    // what somebody changed is what the next reading gives
    if (method === 'POST' && answer?.table?.tableId !== undefined) routes[`GET /papers/${answer.table.tableId}`] = { table: answer.table };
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

describe('papers as a table (ADR 0144)', () => {
  it('shows what they come to and whose they are before any row, and every value as a thing to tap', async () => {
    const answer = parseAskReply(data['dropped']) as Exclude<AskAnswer, { kind: 'answer' }>;
    api().show(<AnswerCard answer={answer} actions={actions(see())} />);
    expect(screen.getByRole('heading', { name: 'Invoices' })).toBeInTheDocument();
    expect(screen.getByText('9 papers')).toBeInTheDocument();
    expect(screen.getByText('1 there twice')).toBeInTheDocument();
    const by = screen.getByRole('list', { name: 'Total by Sender' });
    expect(
      within(by)
        .getAllByRole('listitem')
        .map((l) => l.textContent),
    ).toEqual(['Foundry Row Bakery£736.20', 'Canal Coffee Roasters£681.60', 'Northgate Dairy Ltd£563.66', 'Brightwater Energy£412.65']);
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows).toHaveLength(9 + 2);
    expect(rows.at(-1)).toHaveTextContent('£2,394.11');
    expect(screen.getAllByRole('button', { name: /^Foundry Row Bakery, there twice$/ })).toHaveLength(1);
    // what they are of another kind opens beside it
    await userEvent.click(screen.getByRole('button', { name: /Certificates/ }));
    expect(await screen.findByRole('button', { name: 'Sana Rahman: see it on the paper' })).toBeInTheDocument();
  });

  it('while they are read, the papers lie there blank and nothing is asked yet', () => {
    const t = table('dropped');
    const half = {
      ...t,
      state: 'reading' as const,
      read: 5,
      papers: t.papers.map((p, i) => (i < 5 ? p : { ...p, state: 'waiting' as const })),
    };
    api('dropped', { [`GET /papers/${ID}`]: { table: {} } }).show(<PaperCard table={half} see={see()} />);
    expect(screen.getByRole('status')).toHaveTextContent('Reading 6 of 10');
    expect(screen.queryByRole('button', { name: 'Excel' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /being read$/ })).toHaveLength(5);
  });

  it('says which papers were not read, and which only in part', async () => {
    const t = table('dropped');
    const papers = t.papers.map((p, i) =>
      i === 0 ? { ...p, pages: 30, cut: true as const } : i === 8 ? { ...p, state: 'unread' as const, why: 'file' } : p,
    );
    api('dropped', { [`GET /papers/${ID}`]: { table: {} } }).show(<PaperCard table={{ ...t, papers }} see={see()} />);
    expect(screen.getByText('1 read in part')).toBeInTheDocument();
    expect(screen.getByText('1 not read')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /, not read$/ }));
    expect(within(screen.getByRole('dialog')).getByRole('note')).toHaveTextContent('It may be locked with a password.');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Foundry Row Bakery' })[0]!);
    expect(within(screen.getByRole('dialog')).getByRole('note')).toHaveTextContent('only its first pages were read');
    expect(within(screen.getByRole('dialog')).getByText('1 of 30')).toBeInTheDocument();
  });

  it('a value opens its paper with the place lit, and another value is one tap away', async () => {
    api().show(<PaperCard table={table('dropped')} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: '£235.92: see it on the paper' }));
    const sheet = screen.getByRole('dialog', { name: 'Foundry Row Bakery' });
    const lit = await within(sheet).findByRole('button', { name: 'Total: £235.92' });
    expect(lit).toHaveAttribute('aria-pressed', 'true');
    expect(lit.style.left).toMatch(/%$/);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Number: FR-2041' }));
    expect(within(sheet).getByRole('region', { name: 'Number' })).toHaveTextContent('FR-2041');
    expect(lit).toHaveAttribute('aria-pressed', 'false');
  });

  it('what XO is not sure of is a cut-out with a yes; typing and “all are right” settle it too', async () => {
    const { sent, show } = api('shown');
    show(<PaperCard table={table('shown')} see={see()} />);
    expect(screen.getByRole('button', { name: '1 to check' })).toBeInTheDocument();
    const check = screen.getByRole('region', { name: 'To check' });
    expect(within(check).getByText('Is this “Who delivered it”?')).toBeInTheDocument();
    expect(await within(check).findByAltText('Where the paper says Orla Quigley')).toBeInTheDocument();
    await userEvent.click(within(check).getByRole('button', { name: 'Orla Quigley' }));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ paper: expect.any(String), column: 7, right: true }));
    await userEvent.click(within(check).getByRole('button', { name: 'Type it' }));
    const box = within(check).getByRole('textbox', { name: 'Who delivered it, typed' });
    await userEvent.clear(box);
    await userEvent.type(box, 'Orla Quinn{enter}');
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ paper: expect.any(String), column: 7, value: 'Orla Quinn' }));
  });

  it('a place is shown once by tapping it, and XO says how many more it filled in', async () => {
    const { sent, show } = api('added');
    show(<PaperCard table={table('added')} see={see()} />);
    const empty = screen.getAllByRole('button', { name: 'Empty: Who delivered it' });
    await userEvent.click(empty[3]!);
    const sheet = screen.getByRole('dialog', { name: 'Northgate Dairy Ltd' });
    expect(within(sheet).getByRole('region', { name: 'Who delivered it' })).toHaveTextContent('Not on this paper');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Show XO the place' }));
    expect(within(sheet).getByRole('status')).toHaveTextContent('Tap Who delivered it on the paper');
    const page = (await within(sheet).findByAltText(/^Page 1 of dairy-88310/)).parentElement!;
    page.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 500 }) as DOMRect;
    fireEvent.pointerDown(page, { clientX: 48, clientY: 230, pointerId: 1 });
    fireEvent.pointerUp(page, { clientX: 48, clientY: 230, pointerId: 1 });
    await waitFor(() =>
      expect(sent.at(-1)?.body).toEqual({
        paper: expect.any(String),
        column: 7,
        spot: { page: 1, x0: 0.12, x1: 0.12, y0: 0.46, y1: 0.46 },
      }),
    );
    expect(await within(sheet).findByText('XO looked there on the others like it: 2 more values filled in.')).toBeInTheDocument();
    expect(within(sheet).getByRole('region', { name: 'Who delivered it' })).toHaveTextContent('Tomas Varga');
  });

  it('columns are taken out, said in words, or turned into a row for each line', async () => {
    const { sent, show } = api();
    show(<PaperCard table={table('dropped')} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Columns' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Another column, in your words' }), 'delivery address, their phone{enter}');
    const asked = () => sent.filter((x) => x.path.endsWith('/columns')).at(-1)?.body;
    await waitFor(() =>
      expect(asked()).toEqual({
        columns: ['Sender', 'Number', 'Date', 'Due', 'Total', 'Tax', 'Before tax', 'delivery address', 'their phone'],
      }),
    );
    await userEvent.click(screen.getByRole('switch', { name: 'A row for each line on the paper' }));
    await waitFor(() => expect(asked()).toEqual({ lines: false }));
  });
});

describe('the next paper adds its own row (ADR 0145)', () => {
  it('is kept as a list first, by whoever may, and then switched on', async () => {
    const { sent, show } = api();
    const s = see();
    show(<PaperCard table={table('dropped')} see={s} />);
    expect(screen.queryByRole('switch', { name: 'Add the next ones by itself' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep it here' }));
    expect(await screen.findByText('Kept as a list. Ask anything about it.')).toBeInTheDocument();
    expect(sent.at(-1)).toMatchObject({ path: `/papers/${ID}/keep`, body: {} });
    await userEvent.click(screen.getByRole('button', { name: 'How much is the total in Invoices?' }));
    expect(s.ask).toHaveBeenCalledWith('How much is the total in Invoices?');
    await userEvent.click(screen.getByRole('switch', { name: 'Add the next ones by itself' }));
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ every: false }));
  });

  it('somebody who may only look gets the table and the file, and no switch', () => {
    api().show(<PaperCard table={table('every')} see={see({ canAuthor: false })} />);
    expect(screen.getByRole('button', { name: 'Excel' })).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('what came in stands on top, marked, and is seen once it is shown', async () => {
    const { sent, show } = api('came');
    show(<PaperCard table={table('came')} see={see()} />);
    expect(screen.getByText('2 new')).toBeInTheDocument();
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1, 4);
    expect(rows.map((r) => r.getAttribute('data-new'))).toEqual(['true', 'true', 'false']);
    await waitFor(() => expect(sent.filter((x) => x.path.endsWith('/seen'))).toHaveLength(1));
  });

  it('Home shows the table that papers came into, and opens it in place', async () => {
    api('came').show(<LatePapers see={see()} />);
    const lane = await screen.findByRole('button', { name: /Invoices/ });
    expect(lane).toHaveTextContent('2 came in');
    // one that nobody asked to go on is not news
    expect(screen.queryByText('Certificates')).not.toBeInTheDocument();
    await userEvent.click(lane);
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('is in what needs the person, one tap from the table', async () => {
    const answer = parseAskReply(data['today']) as Exclude<AskAnswer, { kind: 'answer' }>;
    api('came').show(<AnswerCard answer={answer} actions={actions(see())} />);
    expect(screen.getByText('2 new papers read. Nothing to ask.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'See it' }));
    expect(await screen.findByRole('table')).toBeInTheDocument();
  });

  it('a table that is forgotten is gone, and says that the papers are not', async () => {
    const { sent, show } = api();
    show(<PaperCard table={table('dropped')} see={see()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Forget this table' }));
    expect(await screen.findByText(/The papers are still in Sources/)).toBeInTheDocument();
    expect(sent.at(-1)?.method).toBe('DELETE');
  });
});

describe('a pile in the chat box', () => {
  const names = (n: number, ext = 'pdf') => Array.from({ length: n }, (_, i) => `p${i}.${ext}`);
  it('papers alone may be forty, anything else three', () => {
    expect(fitting([], names(12))).toBe(12);
    expect(fitting([], names(60))).toBe(40);
    expect(fitting(names(38), names(9, 'jpg'))).toBe(2);
    expect(fitting([], names(5, 'csv'))).toBe(3);
    expect(fitting(['a.csv'], names(5))).toBe(2);
    expect(fitting(names(12), ['a.csv'])).toBe(0);
    expect(fitting([], ['a.pdf', 'b.csv', 'c.pdf'])).toBe(3);
    expect(needsNoWords(names(2))).toBe(true);
    expect(needsNoWords(names(1))).toBe(false);
    expect(needsNoWords(['a.pdf', 'b.docx'])).toBe(false);
  });

  it('is shown as a pile, goes up a few at a time, and says how many are here', async () => {
    let going = 0;
    let most = 0;
    const free: (() => void)[] = [];
    const upload = vi.fn(async (f: File) => {
      most = Math.max(most, ++going);
      await new Promise<void>((r) => free.push(r));
      going--;
      return f.name === 'p3.pdf'
        ? ({ ok: false, problem: { kind: 'network', message: 'no line' } } as never)
        : ({ ok: true, sourceId: `src_${f.name}` } as never);
    });
    function Box() {
      const files = useAttachments(upload);
      return (
        <>
          <button type="button" onClick={() => files.add(names(9).map((n) => new File(['x'], n)))}>
            drop
          </button>
          <AttachmentChips attachments={files} />
        </>
      );
    }
    render(<Box />);
    await userEvent.click(screen.getByRole('button', { name: 'drop' }));
    const heap = screen.getByRole('group', { name: 'Files attached to this message' });
    expect(within(heap).getByRole('button', { name: '9 papers' })).toBeInTheDocument();
    expect(heap).toHaveTextContent('0 of 9 here');
    while (upload.mock.calls.length < 9 || going > 0) {
      free.splice(0).forEach((f) => f());
      await waitFor(() => undefined);
    }
    expect(most).toBe(4);
    expect(await screen.findByText('p3.pdf did not go up.', { exact: false })).toBeInTheDocument();
    await userEvent.click(within(heap).getByRole('button', { name: '9 papers' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(9);
  });
});

it('writes values as people do', () => {
  expect(said({ value: '2026-12-02', kind: 'date' })).toBe('2 Dec 2026');
  expect(said({ value: 1234.5, kind: 'money', currency: '£' })).toBe('£1,234.50');
  expect(amount(-209.26, '£')).toBe('−£209.26');
  expect(amount(123456, '₹')).toBe('₹1,23,456.00');
  expect(amount(12, 'EUR')).toBe('12.00 EUR');
  expect(said({ value: 5, kind: 'percent' })).toBe('5%');
  expect(said({ value: 'FR-2041', kind: 'code' })).toBe('FR-2041');
});
