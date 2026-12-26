/**
 * ADR 0127 to 0129 in Studio: finished documents, moving over, and XO by email. The answers are what a real API gave for made-up bike
 * shops (finished-moving-mail.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { claudeChat, fileOf, zip } from '../arrivals/make';
import { docOfFile, whatIsLeft } from '../../src/arrivals/leftover';
import { readArrival } from '../../src/arrivals/read';
import { around, decideInWords, placeInWords } from '../../src/domain/finished-words';
import { BringOverScreen } from '../../src/ui/BringOverScreen';
import { ByMailPanel } from '../../src/ui/ByMailPanel';
import { FinishedScreen } from '../../src/ui/FinishedScreen';
import { MovingScreen } from '../../src/ui/MovingScreen';
import { SessionProvider } from '../../src/ui/session';
import data from './finished-moving-mail.fixture.json';

type Sent = { path: string; body: any };
function api(routes: Record<string, unknown>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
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
  return { sent, show, routes };
}
const nothing = () => undefined;
const doc = `/finished/${data.kept.docId}`;

describe('finished documents (ADR 0127)', () => {
  const show = (list: unknown, more: Record<string, unknown> = {}, canWrite = true) => {
    const a = api({ 'GET /finished': list, [`GET ${doc}`]: data.wrong, ...more });
    a.show(<FinishedScreen workspaceId="ws_1" canWrite={canWrite} onBring={nothing} />);
    return a;
  };
  it('puts what is not true any more first, shows each figure in its sentence, and puts right only what is ticked', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.list, { [`POST ${doc}/put-right`]: data.right });
    const first = await screen.findByRole('region', { name: 'Not true any more' });
    expect(within(first).getByText('8 figures are not true any more')).toBeInTheDocument();
    expect(within(first).getByText('Made with Claude on 1 Dec 2026')).toBeInTheDocument();
    await user.click(within(first).getByRole('button', { name: 'Put it right' }));
    const wrong = await screen.findByRole('region', { name: 'Not true any more' });
    const boxes = within(wrong).getAllByRole('checkbox');
    expect(boxes).toHaveLength(8);
    expect(boxes[0]).toBeChecked();
    expect(within(wrong).getByRole('checkbox', { name: /took £40,490 £40,860 in November and repaired 315 bikes\./ })).toBeInTheDocument();
    expect(within(wrong).getAllByText(/^The total of Takings for Station in Nov 2026, in sales\.csv, which came on /)).toHaveLength(2);
    for (const b of boxes.slice(1)) await user.click(b);
    await user.click(within(wrong).getByRole('button', { name: 'Put one figure right' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    const at = data.wrong.places.find((p) => p.raw === '£40,490')!;
    expect(sent[0]).toEqual({
      path: `${doc}/put-right`,
      body: { version: 1, changes: [{ piece: at.piece, from: at.from, to: at.to, was: '£40,490', now: '£40,860' }] },
    });
    expect(await screen.findByText(/One figure was put right\. The file is as it was otherwise/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Not true any more' })).toBeNull();
  });
  it('leaves a figure as it is when a person says it is right, and tells who may only look where each came from', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.list, { [`POST ${doc}/leave`]: data.wrong });
    await user.click(await screen.findByRole('button', { name: 'Put it right' }));
    await user.click((await screen.findAllByRole('button', { name: 'It is right as it is' }))[0]!);
    const at = data.wrong.places.find((p) => p.raw === '£40,490')!;
    await waitFor(() => expect(sent).toEqual([{ path: `${doc}/leave`, body: { places: [{ piece: at.piece, from: at.from, n: at.n }] } }]));
  });
  it('nobody without the right to write is offered a change', async () => {
    const user = userEvent.setup();
    show(data.list, {}, false);
    await user.click(await screen.findByRole('button', { name: 'Put it right' }));
    await screen.findByRole('region', { name: 'Not true any more' });
    for (const name of [/right as it is/, /^Put .* right$/, 'Take it out', 'Keep a document'])
      expect(screen.queryByRole('button', { name })).toBeNull();
  });
  it('keeps a document that is pasted, and says what a figure’s place is in words', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.none, { 'POST /finished': data.kept });
    await user.click(await screen.findByRole('button', { name: 'Keep a document' }));
    const form = screen.getByRole('region', { name: 'Keep a document' });
    await user.selectOptions(within(form).getByLabelText('Made with'), 'chatgpt');
    await user.click(within(form).getByText('Paste it instead'));
    await user.type(within(form).getByLabelText('What it is called'), 'Prices');
    await user.type(within(form).getByLabelText('The document'), 'A day costs 20');
    await user.click(within(form).getByRole('button', { name: 'Keep it' }));
    await waitFor(() =>
      expect(sent).toEqual([{ path: '/finished', body: { title: 'Prices', madeWith: 'chatgpt', text: 'A day costs 20' } }]),
    );
    const where = [
      { column: 'Shop', is: 'Quay', by: 'words' as const },
      { column: 'Week', is: '2026-11', by: 'month' as const },
    ];
    expect(placeInWords({ kind: 'table', of: 'sum', column: 'Takings', sheet: null, where })).toBe(
      'the total of Takings for Quay in Nov 2026',
    );
    expect(placeInWords({ kind: 'table', of: 'kinds', column: 'Shop', sheet: null, where: [] })).toBe('how many different Shop there are');
    const text = 'It was wet. The shops took £40 in November. We hope for more.';
    expect(around(text, 27, 30)).toEqual({ before: 'The shops took ', after: ' in November.' });
  });
});

describe('moving over (ADR 0128)', () => {
  const show = (v: unknown, more: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => {
    const a = api({ 'GET /moving': v, ...more });
    a.show(
      <MovingScreen workspaceId="ws_1" canWrite onBring={nothing} onGoal={nothing} onCompare={nothing} onSides={nothing} {...props} />,
    );
    return a;
  };
  it('names what to move next and why, and what would be lost when the subscription ends', async () => {
    const user = userEvent.setup();
    const onGoal = vi.fn();
    show(data.moving, {}, { onGoal });
    const next = await screen.findByRole('region', { name: 'Move this next' });
    expect(within(next).getByText('By your own count it takes about 3 hours a month, the most of what is left.')).toBeInTheDocument();
    await user.click(within(next).getByRole('button', { name: 'Let XO do it' }));
    expect(onGoal).toHaveBeenCalledWith(
      'Write the weekly summary of takings and repairs for each shop from the sales sheet. Do this every week.',
    );
    const pay = screen.getByRole('region', { name: 'What you pay for' });
    expect(within(pay).getByText('6 seats, £1,440 a year')).toBeInTheDocument();
    expect(within(pay).getByText(/^Renews on .* Say so by .*, in 21 days\.$/)).toBeInTheDocument();
    expect(
      within(pay).getByText('2 documents it made are only a link in the download, which may not open once the account ends'),
    ).toBeInTheDocument();
    expect(within(pay).getByText(/What others have there is not known\./)).toBeInTheDocument();
    expect(
      within(screen.getByRole('region', { name: 'Stays where it is' })).getByText('It is done once a year, and we like it there'),
    ).toBeInTheDocument();
  });
  it('sends each to the right place by where it stands', async () => {
    const user = userEvent.setup();
    const [a, b, c] = data.moving.pieces;
    const workflow = { workflowId: 'wf_1', name: 'Weekly summary', since: '2026-12-10T09:00:00.000Z', guessed: true };
    const onCompare = vi.fn();
    const onSides = vi.fn();
    const v = {
      ...data.moving,
      next: a!.pieceId,
      pieces: [
        { ...a, state: 'compared', workflow, right: { inARow: 2, need: 3 } },
        { ...b, state: 'here', workflow, asked: { last: '2026-12-21', seen: '2026-12-21' } },
        { ...c, state: 'let_go', stays: null, workflow },
      ],
    };
    const { sent } = show(v, { [`POST /moving/pieces/${b!.pieceId}`]: data.moving }, { onCompare, onSides });
    const next = await screen.findByRole('region', { name: 'Move this next' });
    expect(within(next).getByText('XO was right 2 of 3 times in a row. It is nearly through.')).toBeInTheDocument();
    await user.click(within(next).getByRole('button', { name: 'See how it does' }));
    expect(onSides).toHaveBeenCalled();
    expect(screen.getByText('2 of 3 pieces of work are done here now.')).toBeInTheDocument();
    const here = screen.getByRole('region', { name: 'Done here now' });
    expect(
      within(here).getByText('XO does it as “Weekly summary” since 10 Dec 2026. Still asked for there on 21 Dec 2026'),
    ).toBeInTheDocument();
    await user.click(within(here).getByRole('button', { name: 'Compare the two' }));
    expect(onCompare).toHaveBeenCalledWith('wf_1');
    expect(
      within(screen.getByRole('region', { name: 'Moved' })).getByText(
        'XO does it as “Weekly summary”, and nobody asks for it there any more',
      ),
    ).toBeInTheDocument();
    await user.click(within(here).getByText('Change it'));
    await user.click(within(here).getByRole('button', { name: '“Weekly summary” is something else' }));
    await waitFor(() => expect(sent).toEqual([{ path: `/moving/pieces/${b!.pieceId}`, body: { not: 'wf_1' } }]));
  });
  it('takes a subscription only from who manages the workspace, with the days to say so', async () => {
    const user = userEvent.setup();
    const { sent } = show({ ...data.moving, plans: [] }, { 'POST /moving/plans': data.moving });
    await user.click(await screen.findByRole('button', { name: 'Add a subscription' }));
    const pay = screen.getByRole('region', { name: 'What you pay for' });
    expect(within(pay).getByText('Say when it renews.')).toBeInTheDocument();
    await user.type(within(pay).getByLabelText('It renews on'), '2027-03-01');
    await user.clear(within(pay).getByLabelText('Days before that to say so'));
    await user.type(within(pay).getByLabelText('Days before that to say so'), '30');
    await user.click(within(pay).getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(sent).toEqual([
        { path: '/moving/plans', body: { where: 'claude', name: 'Claude', renews: '2027-03-01', every: 'year', notice: 30 } },
      ]),
    );
    expect(decideInWords({ renews: '2027-03-01', decideBy: '2027-01-30', days: -2, notice: 30 })).toBe(
      'Renews on 1 Mar 2027. The day to say so has passed',
    );
  });
  it('who does not manage it sees no way to add one', async () => {
    show({ ...data.moving, plans: [], mayPlan: false });
    await screen.findByRole('region', { name: 'Move this next' });
    expect(screen.queryByRole('button', { name: 'Add a subscription' })).toBeNull();
  });
});

describe('what is only in the download', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 10, 2) + n * 86_400_000).toISOString();
  const download = () =>
    fileOf(
      'data.zip',
      zip({
        'conversations.json': JSON.stringify([
          ...[0, 7, 14, 21].map((n) => claudeChat(day(n), 'Make the weekly summary of takings per shop', ['sales.csv'])),
          {
            uuid: 'g',
            name: 'Winter',
            created_at: day(22),
            chat_messages: [
              {
                sender: 'assistant',
                text: '',
                created_at: day(22),
                content: [
                  {
                    type: 'tool_use',
                    name: 'artifacts',
                    input: { command: 'create', id: 'w', type: 'text/markdown', title: 'Winter opening', content: 'We close at 5.' },
                  },
                ],
              },
            ],
          },
        ]),
        'memories.json': JSON.stringify([
          { conversations_memory: '**Work**\n\n- Trade customers get 10% off parts\n- The shops close at 5' },
        ]),
        'artifacts.json': JSON.stringify([
          { title: 'November in the shops', url: 'https://claude.ai/artifact/1' },
          { title: 'Fair plan', url: 'https://claude.ai/artifact/2' },
        ]),
      }),
    );
  it('is counted in the browser, what was passed over before included', async () => {
    const a = await readArrival([download()]);
    const known = { salt: 's', left: ['whatever'], lines: [{ text: 'The shops close at 5' }], howTos: [], flows: [] };
    const pieces = [{ pieceId: 'mv_1', words: 'Weekly summary of the takings per shop' }];
    expect(whatIsLeft(a, known, new Set(), { sources: [], pieces })).toEqual({
      where: 'claude',
      newest: day(22).slice(0, 10),
      links: 2,
      documents: 1,
      lines: 1,
      howTos: 0,
      asked: [{ pieceId: 'mv_1', last: day(21).slice(0, 10) }],
    });
    expect(docOfFile('November_in_the_shops (1).docx', a.made)?.title).toBe('November in the shops');
    expect(docOfFile('Rota.docx', a.made)).toBeUndefined();
  });
  it('keeps the documents a person ticks, matches saved files to the links by name, and sends only counts of the rest', async () => {
    const user = userEvent.setup();
    const onMoving = vi.fn();
    const a = api({
      'GET /finished': data.none,
      'GET /moving': data.movingNone,
      'POST /finished': data.kept,
      'POST /moving/pieces': data.moving,
      'POST /moving/left': data.moving,
    });
    a.show(<BringOverScreen workspaceId="ws_1" onGoal={nothing} onMemory={nothing} onFinished={nothing} onMoving={onMoving} />);
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, download());
    const links = await screen.findByRole('region', { name: 'Only links to these' });
    expect(within(links).getByRole('link', { name: 'Fair plan' })).toHaveAttribute('href', 'https://claude.ai/artifact/2');
    await user.upload(links.querySelector<HTMLInputElement>('input[type=file]')!, [
      fileOf('November in the shops.docx', 'x'),
      fileOf('Other.docx', 'y'),
    ]);
    expect(
      await within(await screen.findByRole('region', { name: 'Only links to these' })).findByText(
        /One document is kept\. Other\.docx: no document/,
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not today: put it on the moving list' }));
    await user.click(await screen.findByRole('button', { name: 'See what to move first' }));
    expect(onMoving).toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: 'Winter opening' }));
    await user.click(screen.getByRole('button', { name: 'Bring one over' }));
    expect(await screen.findByText(/One finished document is kept\. XO knows where 11 of 12 figures came from/)).toBeInTheDocument();
    expect(a.sent.map((s) => s.path)).toEqual(['/finished', '/moving/pieces', '/finished', '/team-memory/mine', '/moving/left']);
    expect(a.sent[0]!.body).toEqual({
      title: 'November in the shops',
      madeWith: 'claude',
      file: { name: 'November in the shops.docx', base64: btoa('x') },
      link: 'https://claude.ai/artifact/1',
    });
    expect(a.sent[2]!.body.file).toEqual({ name: 'Winter opening.md', base64: btoa('We close at 5.') });
    expect(JSON.stringify(a.sent.slice(3).map((s) => s.body))).not.toMatch(/Trade|shops|opening|plan/);
    expect(a.sent[4]!.body).toMatchObject({ where: 'claude', links: 2, documents: 0, lines: 2, howTos: 0 });
  });
});

describe('XO by email (ADR 0129)', () => {
  const show = (v: unknown, more: Record<string, unknown> = {}) => {
    const a = api({ 'GET /by-mail': v, ...more });
    a.show(<ByMailPanel workspaceId="ws_1" />);
    return a;
  };
  it('is set up with an address of its own, and a first message shows who is checked', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.mailNone, { 'POST /by-mail': data.mailFirst });
    const address = await screen.findByLabelText('The address people write to');
    await user.type(address, 'office@harbourcycles.example');
    expect(screen.getByRole('checkbox', { name: 'This mailbox is only for XO' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Use this address' })).toHaveAttribute('aria-disabled', 'true');
    await user.clear(address);
    await user.type(address, 'xo@harbourcycles.example');
    await user.click(screen.getByRole('button', { name: 'Use this address' }));
    expect(await screen.findByText(data.mailFirst.code)).toBeInTheDocument();
    const [box, account] = [data.mailNone.mailboxes[0]!, data.mailNone.accounts[0]!];
    expect(sent).toEqual([
      {
        path: '/by-mail',
        body: { connectionId: box.connectionId, address: 'xo@harbourcycles.example', credentialId: account.credentialId },
      },
    ]);
  });
  it('says why a first message did not do', async () => {
    show(data.mailRefused);
    expect(await screen.findByText('The first message was not enough')).toBeInTheDocument();
  });
  it('acts on a message it was not sure of only when the person says they wrote it', async () => {
    const user = userEvent.setup();
    const held = data.mailOn.mine.find((m) => m.state === 'held')!;
    const { sent } = show(data.mailOn, { [`POST /by-mail/messages/${held.key}/it-was-me`]: data.mailOn });
    expect(await screen.findByText(/^Write from mara@harbourcycles\.example: /)).toBeInTheDocument();
    const mine = screen.getByRole('region', { name: 'Messages of yours it did not answer' });
    await user.click(within(mine).getByRole('button', { name: 'That was me' }));
    expect(sent).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'I wrote it' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual([`/by-mail/messages/${held.key}/it-was-me`]));
  });
  it('who does not manage the workspace sees the address and nothing to change', async () => {
    show({ ...data.mailOn, manages: false, mailboxes: [], accounts: [] });
    expect(await screen.findByText('xo@harbourcycles.example')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'What is allowed' })).toBeNull();
  });
});
