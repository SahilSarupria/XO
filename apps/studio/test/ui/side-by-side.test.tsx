/**
 * ADR 0124 to 0126 in Studio: two results side by side, a download brought again, copies for assistants, and lines in doubt. The answers
 * are what a real API gave for a made-up events studio (side-by-side.fixture.json).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { claudeChat, fileOf, zip } from '../arrivals/make';
import { markOfHowTo, markOfLine } from '../../src/arrivals/marks';
import { BringOverScreen } from '../../src/ui/BringOverScreen';
import { OpenCompare, CompareButton } from '../../src/ui/open-compare';
import { SessionProvider } from '../../src/ui/session';
import { SideBySideScreen } from '../../src/ui/SideBySideScreen';
import { TeamMemoryScreen } from '../../src/ui/TeamMemoryScreen';
import data from './side-by-side.fixture.json';

type Sent = { method: string; path: string; body: any };
function api(routes: Record<string, unknown>) {
  const sent: Sent[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = `${u.pathname}${u.search}`.replace(/^\/api(?:\/workspaces\/ws_1)?/, '');
    const method = init?.method ?? 'GET';
    if (method !== 'GET') sent.push({ method, path, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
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
const id = data.begun.sideId;
const at = `/side-by-side/${id}`;
const nothing = () => undefined;
const input = () => document.querySelector<HTMLInputElement>('input[type=file]')!;

describe('two results side by side (ADR 0124)', () => {
  const show = (sides: unknown, one: unknown, more: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => {
    const a = api({ 'GET /side-by-side': sides, [`GET ${at}`]: one, ...more });
    a.show(<SideBySideScreen workspaceId="ws_1" canAct onWork={nothing} onAssistant={nothing} {...props} />);
    return a;
  };
  it('begins with one workflow, by how it is done today, and holds real starts back', async () => {
    const user = userEvent.setup();
    const { sent, routes } = show(data.sidesBefore, data.begun, { 'POST /side-by-side': data.begun });
    await user.click(await screen.findByRole('button', { name: 'Compare' }));
    const form = screen.getByRole('form', { name: `Compare ${data.sidesBefore.could[0]!.name}` });
    await user.click(within(form).getByRole('radio', { name: 'With ChatGPT' }));
    await user.selectOptions(within(form).getByLabelText(/How often must XO be right/), '5');
    expect(within(form).getByRole('checkbox', { name: 'Until then, XO starts nothing for real' })).toBeChecked();
    routes['GET /side-by-side'] = data.sides;
    await user.click(within(form).getByRole('button', { name: 'Begin' }));
    await waitFor(() =>
      expect(sent).toEqual([
        {
          method: 'POST',
          path: '/side-by-side',
          body: { workflowId: data.sidesBefore.could[0]!.workflowId, today: 'chatgpt', need: 5, holds: true },
        },
      ]),
    );
    expect(await screen.findByText('Hand over a result to begin. You asked for 3 times in a row.')).toBeInTheDocument();
  });
  it('takes a pasted result, shows only what differs, and says who was right in all of a column at once or one by one', async () => {
    const user = userEvent.setup();
    const { sent } = show({ sides: [data.begun], could: [] }, data.begun, {
      [`POST ${at}/times`]: data.differs,
      [`POST ${at}/times/${data.differs.all[0]!.timeId}`]: data.said,
    });
    await user.type(await screen.findByLabelText('Paste Claude’s result'), 'the table');
    await user.click(screen.getByRole('button', { name: 'Compare' }));
    const latest = await screen.findByRole('region', { name: 'The latest time' });
    expect(within(latest).getByText(/^21 values compared in 7 rows\. 4 things differ\.$/)).toBeInTheDocument();
    const guests = within(latest).getByRole('region', { name: 'Guests: 3 rows differ' });
    expect(within(guests).getAllByRole('listitem')).toHaveLength(3);
    const lumen = within(guests).getByText('Lumen launch').closest('li')!;
    expect(within(lumen).getByText('180')).toBeInTheDocument();
    expect(within(lumen).getByText('160')).toBeInTheDocument();
    expect(within(latest).queryByText('Rao wedding')).not.toBeInTheDocument();
    await user.click(
      within(within(guests).getByRole('group', { name: 'In all of them, who was right?' })).getByRole('button', { name: 'XO' }),
    );
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toEqual({ say: [{ kind: 'cell|Guests', right: 'ours' }] });
    expect(await screen.findByText('Right 2 of 3 times in a row.')).toBeInTheDocument();
    await user.click(screen.getByText('What was not compared'));
    expect(screen.getByText('Only in XO’s: Client, Room')).toBeInTheDocument();
  });
  it('asks a person before XO takes over, and says how it goes on', async () => {
    const user = userEvent.setup();
    const { sent } = show(data.sides, data.ready, { [`POST ${at}/take-over`]: data.over });
    const banner = await screen.findByText('Let XO take over?');
    expect(banner.closest('.k-banner')).toHaveTextContent(
      /It then starts by itself every Monday at 09:00 \(UTC\)\. Whatever you want to approve still waits for you\./,
    );
    await user.click(screen.getByRole('button', { name: 'Let XO take over' }));
    await waitFor(() => expect(sent.map((s) => [s.path, s.body])).toEqual([[`${at}/take-over`, {}]]));
    expect(await screen.findByText(/^XO took over, let by .* after being right 3 times in a row\.$/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Compare the next one' })).not.toBeInTheDocument();
  });
  it('only shows to whoever may only look', async () => {
    show(data.sides, data.differs, {}, { canAct: false });
    expect(await screen.findByRole('region', { name: 'The latest time' })).toBeInTheDocument();
    for (const n of ['XO', 'Compare the next one', 'Stop', 'Take this time out'])
      expect(screen.queryByRole('button', { name: n })).not.toBeInTheDocument();
  });
  it('is one press away from a workflow', async () => {
    const open = vi.fn();
    const user = userEvent.setup();
    api({}).show(
      <OpenCompare.Provider value={open}>
        <CompareButton workflowId="wf_1" label="Compare it with how you do it now" />
      </OpenCompare.Provider>,
    );
    await user.click(screen.getByRole('button', { name: 'Compare it with how you do it now' }));
    expect(open).toHaveBeenCalledWith('wf_1');
  });
});

describe('a memory that stays true, and copies (ADR 0125, 0126)', () => {
  const show = (more: Record<string, unknown> = {}) => {
    const a = api({ 'GET /team-memory': data.memory, 'GET /team-memory/doubts': data.doubts, 'GET /team-memory/mine': data.mine, ...more });
    a.show(<TeamMemoryScreen workspaceId="ws_1" canWrite onBring={nothing} />);
    return a;
  };
  const [music, door] = data.doubts.ask;
  it('asks about a line a newer document speaks against, and takes the document’s words with where they came from', async () => {
    const user = userEvent.setup();
    const { sent } = show({ [`POST /team-memory/lines/${music!.factId}`]: data.memory });
    const ask = await screen.findByRole('region', { name: 'Is this still true?' });
    const item = within(ask).getByText('Music stops at 11 pm in the hall').closest('li')!;
    expect(item).toHaveTextContent(/“House rules 2027\.md”, added on .*, says: “From January, music stops at 10 pm in the hall\.”/);
    await user.click(within(item as HTMLElement).getByRole('button', { name: 'It changed' }));
    const field = within(item as HTMLElement).getByLabelText('What is true now?');
    expect(field).toHaveValue('From January, music stops at 10 pm in the hall.');
    await user.clear(field);
    await user.type(field, 'Music stops at 10 pm in the hall');
    await user.click(within(item as HTMLElement).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body).toEqual({ text: 'Music stops at 10 pm in the hall', source: 'House rules 2027.md' });
  });
  it('takes one tap where a day has passed', async () => {
    const user = userEvent.setup();
    const { sent } = show({ [`POST /team-memory/lines/${door!.factId}/drop`]: data.memory });
    const item = (await within(await screen.findByRole('region', { name: 'Is this still true?' })).findByText(door!.text)).closest('li')!;
    expect(item).toHaveTextContent(/The day it speaks of, .*2026, has passed\./);
    await user.click(within(item as HTMLElement).getByRole('button', { name: 'Not true any more' }));
    await waitFor(() => expect(sent.map((s) => s.path)).toEqual([`/team-memory/lines/${door!.factId}/drop`]));
    await user.click(await screen.findByRole('button', { name: 'Put it back' }));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]!.body).toEqual({ lines: [{ text: door!.text, topic: 'House rules' }], anyway: true });
  });
  it('says which copy is out of date and why, and hands over skills each in a folder of its own', async () => {
    const user = userEvent.setup();
    const made: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => (made.push(b), 'blob:x'));
    URL.revokeObjectURL = vi.fn();
    const { sent } = show({ 'POST /team-memory/copy': data.copy });
    const copies = await screen.findByRole('region', { name: 'Copies for assistants' });
    expect(await within(copies).findByText('Your copy for Claude is out of date')).toBeInTheDocument();
    expect(copies).toHaveTextContent('Changed here since: “Run sheet”.');
    await user.click(within(copies).getByRole('button', { name: 'Take a new one' }));
    expect(
      await within(copies).findByText(/^3 skills are ready\. Claude takes one \.zip at a time.*2 lines in doubt are left out\.$/),
    ).toBeInTheDocument();
    expect(sent[0]!.body).toEqual({ for: 'claude' });
    await user.click(within(copies).getByRole('button', { name: 'Download Run sheet' }));
    expect(made).toHaveLength(1);
    expect(made[0]!.size).toBeGreaterThan(300);
  });
});

describe('bringing again (ADR 0125)', () => {
  const salt = '0123456789abcdef'.repeat(2);
  const flow = data.flows.workflows[0]!;
  const run = data.memory.howTos.find((h) => h.title === 'Run sheet')!;
  const when = 'A run sheet is needed for an event';
  const given = data.copy.files.find((f) => f.title === 'Run sheet')!.text;
  const mine = {
    salt,
    left: [markOfLine(salt, 'She likes short answers')],
    last: { at: '2026-12-01T10:00:00Z', from: 'claude', newest: '2026-12-01T09:00:00.000Z' },
    copies: [],
  };
  const approved = Date.parse(flow.approvedAt);
  const later = (d: number) => new Date(approved + d * 86_400_000).toISOString();
  const ask = 'List the events in the next 14 days with guests and crew please';
  const download = (changed: string) =>
    fileOf(
      'claude.zip',
      zip({
        'conversations.json': JSON.stringify([
          ...[-9, 1, 8, 15].map((d) => claudeChat(later(d), ask)),
          ...[2, 9, 16].map((d) => claudeChat(later(d), 'Compare these supplier quotes per guest')),
        ]),
        'memories.json': JSON.stringify([
          {
            conversations_memory:
              '- The caterer needs guest numbers ten days before\n- She likes short answers\n- The new projector is in the hall',
            account_uuid: 'a',
          },
        ]),
        'skills/run-sheet/SKILL.md': changed,
      }),
    );
  const show = (more: Record<string, unknown> = {}) => {
    const compare = vi.fn();
    const a = api({
      'GET /team-memory': data.memory,
      'GET /team-memory/mine': mine,
      'GET /constructed-workflows': data.flows,
      ...more,
    });
    a.show(<BringOverScreen workspaceId="ws_1" onGoal={nothing} onMemory={nothing} onCompare={compare} />);
    return { ...a, compare };
  };
  it('shows only what is new, what is still asked elsewhere, and a copy that was changed there; and sends marks, never lines, of the rest', async () => {
    const user = userEvent.setup();
    const { sent, compare } = show({
      'POST /team-memory/mine': mine,
      'POST /team-memory': { ...data.memory, became: [], kept: [{ title: 'Run sheet', state: 'changed' }] },
    });
    expect(await screen.findByText(/^You brought a download on /)).toBeInTheDocument();
    const changed = given.replace('End with who locks up.', 'End with who locks up and who has the keys.');
    await user.upload(input(), download(changed));
    expect(await screen.findByText(/^This is new in Claude since /)).toBeInTheDocument();
    expect(screen.getByText(/One is here already, one was passed over the last time/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'The new projector is in the hall' })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'She likes short answers' })).not.toBeInTheDocument();

    const still = screen.getByRole('region', { name: 'Still asked elsewhere' });
    expect(still).toHaveTextContent(/Asked on 3 days since XO can do it/);
    await user.click(within(still).getByRole('button', { name: 'Compare the two' }));
    expect(compare).toHaveBeenCalledWith(flow.workflowId);
    expect(within(screen.getByRole('region', { name: 'What you keep asking' })).getAllByRole('listitem')).toHaveLength(1);

    const back = screen.getByRole('region', { name: 'Copies you gave it' });
    expect(within(back).getByText(/was changed there/)).toBeInTheDocument();
    await user.click(within(back).getByRole('button', { name: 'Use the changed one' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]!.body.howTos[0]).toMatchObject({ title: 'Run sheet', when });
    expect(sent[0]!.body.howTos[0].body).toMatch(/who has the keys/);

    await user.click(screen.getByRole('button', { name: 'Leave all of it' }));
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[1]!.body).toEqual({
      salt,
      left: [markOfLine(salt, 'The new projector is in the hall')],
      from: 'claude',
      newest: later(16),
    });
    expect(JSON.stringify(sent[1]!.body)).not.toContain('projector');
    // ADR 0128: how much is only over there, as counts; what was passed over the last time is still there
    expect([sent[2]!.path, sent[2]!.body.lines, sent[2]!.body.links]).toEqual(['/moving/left', 2, 0]);
    expect(JSON.stringify(sent[2]!.body)).not.toContain('projector');
  });
  it('says a copy is out of date where it was not touched there but changed here', async () => {
    const user = userEvent.setup();
    expect(run.mark).toBe(markOfHowTo(when, 'Start with the times guests see. Then the crew times. End with who locks up.'));
    show({
      'GET /team-memory': { ...data.memory, howTos: data.memory.howTos.map((h) => (h === run ? { ...h, mark: 'ffffffffffff' } : h)) },
    });
    // the last reading is kept while the tab is open
    await user.click(await screen.findByRole('button', { name: 'Choose another file' }));
    await user.upload(input(), download(given));
    expect(await screen.findByText(/Out of date there: “Run sheet”\./)).toBeInTheDocument();
  });
});
