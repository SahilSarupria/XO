/**
 * K11 — the expert interview on screen, against the REAL API: the expert says what the decision answers and what they look at,
 * answers case after case by clicking an outcome, checks the result on fresh cases answered blind, and puts it into the XO.
 */
import { render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SessionProvider } from '../../src/ui/session';
import { XoEditor } from '../../src/ui/XoEditor';
import { XoClient } from '../../src/platform/client';
import { startRealApi, type RealApi } from '../realApi';

let api: RealApi;
let key: string;
let ws: string;
let draftId: string;

beforeAll(async () => {
  api = await startRealApi();
  key = await api.issue('owner');
  const owner = new XoClient({ apiKey: key, baseUrl: api.base });
  const made = await owner.createWorkspace('Refunds', { kind: 'team', region: 'in-mumbai' });
  if (!made.ok) throw new Error(made.problem.message);
  ws = made.value.workspaceId;
  const d = await owner.createXoDraft(ws, { title: 'Refund desk' });
  if (!d.ok) throw new Error(d.problem.message);
  draftId = d.value.draft.draftId;
}, 30_000);
afterAll(async () => api.stop());

/** The expert, reading the case on the screen. */
function decide(lines: readonly string[]): string {
  const get = (label: string) => lines.find((l) => l.startsWith(`${label}: `))!.slice(label.length + 2);
  const days = Number(get('days since the purchase').replace(/,/g, ''));
  const amount = Number(get('the refund asked for').replace(/,/g, ''));
  const receipt = get('there is a receipt') === 'yes';
  return days > 30 ? 'refused' : !receipt || amount > 5000 ? 'needs a person' : 'pay now';
}

async function answerAll(user: UserEvent, until: () => boolean) {
  for (let i = 0; i < 120 && !until(); i++) {
    const c = await screen.findByRole('list', { name: 'The case' }, { timeout: 5000 });
    const lines = within(c)
      .getAllByRole('listitem')
      .map((li) => li.textContent ?? '');
    const before = lines.join('|');
    await user.click(within(screen.getByRole('group', { name: 'Your answer' })).getByRole('button', { name: decide(lines) }));
    // the next case (or none) replaces this one
    for (let t = 0; t < 100; t++) {
      const now = screen.queryByRole('list', { name: 'The case' });
      if (now === null || (now.textContent ?? '') !== before.replace(/\|/g, '') || until()) break;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

describe('K11: an expert interview in the XO editor', () => {
  it('two questions, then cases; the decision in words; a blind check on 50 fresh cases; into the XO', async () => {
    const user = userEvent.setup();
    render(
      <SessionProvider apiKey={key} baseUrl={api.base} onSignOut={() => undefined}>
        <XoEditor ws={ws} role="admin" draftId={draftId} onClose={() => undefined} />
      </SessionProvider>,
    );
    await user.click(await screen.findByRole('tab', { name: 'Interview' }));
    const q = await screen.findByLabelText(/1\. What does the decision answer\?/);
    await user.clear(q);
    await user.type(q, 'Is this refund paid now, looked at by a person, or refused?');
    const outcomes = screen.getByLabelText(/Its possible answers/);
    await user.clear(outcomes);
    await user.type(outcomes, 'pay now{enter}needs a person{enter}refused');
    const list = screen.getByRole('list', { name: 'What you look at' });
    await user.clear(within(list).getAllByLabelText('What it is')[0]!);
    await user.type(within(list).getAllByLabelText('What it is')[0]!, 'days since the purchase');
    await user.type(within(list).getAllByLabelText(/values that make a difference/)[0]!, '30');
    for (const [label, kind, values] of [
      ['the refund asked for', 'number', '5000'],
      ['there is a receipt', 'boolean', ''],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Add something you look at' }));
      const n = within(list).getAllByLabelText('What it is').length - 1;
      await user.type(within(list).getAllByLabelText('What it is')[n]!, label);
      await user.selectOptions(within(list).getAllByLabelText('Kind')[n]!, kind);
      if (values !== '')
        await user.type(within(list).getAllByLabelText(/values that make a difference/)[n - (kind === 'number' ? 0 : 1)]!, values);
    }
    await user.click(screen.getByRole('button', { name: 'Start the interview' }));
    expect(await screen.findByRole('heading', { name: 'What would you decide here?' })).toBeInTheDocument();

    await answerAll(user, () => screen.queryByText('XO has asked about every combination') !== null);
    expect(screen.getByText(/18 cases answered/)).toBeInTheDocument();
    const words = screen.getByRole('list', { name: 'The decision so far, in words' });
    expect(within(words).getByText('If days since the purchase is more than 30:')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Check it on 50 fresh cases' }));
    expect(await screen.findByText(/XO keeps its own answer back/)).toBeInTheDocument();
    await answerAll(user, () => screen.queryByText(/Matches you on/) !== null);
    expect(await screen.findByText('Matches you on 50 of 50 fresh cases (100%)', undefined, { timeout: 5000 })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Use this decision in the XO' }));
    expect(await screen.findByText(/The decision is in the XO/, undefined, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Decision' }));
    expect(screen.getAllByRole('treeitem', { name: /^Check:/ })).toHaveLength(3);
    await user.click(screen.getByRole('tab', { name: 'Examples' }));
    expect(screen.getAllByText('Gives it')).toHaveLength(68);
  }, 120_000);
});
