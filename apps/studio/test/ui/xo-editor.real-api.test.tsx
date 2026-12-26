/**
 * X1 — the usability path as a test, against the REAL API: an expert, with no command line, writes an XO with one tree, two safety
 * rules and five examples in Studio's Library, previews it, signs it in the browser and publishes and installs it.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { SessionProvider } from '../../src/ui/session';
import { LibraryScreen } from '../../src/ui/LibraryScreen';
import { XoClient } from '../../src/platform/client';
import { configureDeviceSigning, memoryVault } from '../../src/platform/deviceSigning';
import { clausesOf, conditionWords, exprOf } from '../../src/domain/conditions';
import type { Workspace } from '../../src/platform/wire';
import { startRealApi, type RealApi } from '../realApi';

let api: RealApi;
let key: string;
let reviewerKey: string;
let workspace: Workspace;

beforeAll(async () => {
  api = await startRealApi();
  key = await api.issue('owner');
  reviewerKey = await api.issue('rev-1');
  const owner = new XoClient({ apiKey: key, baseUrl: api.base });
  const made = await owner.createWorkspace('Refunds', { kind: 'team', region: 'in-mumbai' });
  if (!made.ok) throw new Error(made.problem.message);
  workspace = made.value;
  const added = await owner.addMember(workspace.workspaceId, { identityId: 'rev-1', role: 'reviewer', displayName: 'Ravi' });
  if (!added.ok) throw new Error(added.problem.message);
  configureDeviceSigning({ subtle: webcrypto.subtle as unknown as SubtleCrypto, vault: memoryVault() });
}, 30_000);
afterAll(async () => api.stop());

const library = (apiKey: string, role: Workspace['role']) => (
  <SessionProvider apiKey={apiKey} baseUrl={api.base} onSignOut={() => undefined}>
    <LibraryScreen
      workspace={{ ...workspace, role }}
      goTo={() => undefined}
      onOpenPackage={() => undefined}
      mine={[]}
      onOpenMine={() => undefined}
    />
  </SessionProvider>
);

/** A status line appears once signing or publishing is done (Ed25519 and a round trip): if it does not, say what the screen shows. */
const seen = async (text: string | RegExp) => {
  try {
    await screen.findByText(text, undefined, { timeout: 8000 });
  } catch (e) {
    throw new Error(`${String(text)} did not appear; the panel says: ${document.querySelector('[role=tabpanel]')?.textContent ?? ''}`, {
      cause: e,
    });
  }
};
const tab = (user: UserEvent, name: string) => user.click(screen.getByRole('tab', { name }));
const fill = async (user: UserEvent, el: HTMLElement, value: string) => {
  await user.clear(el);
  if (value !== '') await user.type(el, value);
};

describe('X1: conditions as an expert builds them', () => {
  it('reads and writes clauses joined by "and", and leaves anything else as text', () => {
    const facts = [{ name: 'amount', type: 'number' as const, description: 'the refund asked for' }];
    expect(
      exprOf([
        { fact: 'amount', op: '>', value: 5000 },
        { fact: 'outcome', op: '==', value: "it's ok" },
      ]),
    ).toBe("amount > 5000 && outcome == 'it\\'s ok'");
    expect(clausesOf("amount > 5000 && outcome == 'it\\'s ok'")).toEqual([
      { fact: 'amount', op: '>', value: 5000 },
      { fact: 'outcome', op: '==', value: "it's ok" },
    ]);
    expect(clausesOf('amount > 5 || amount < 1')).toBeUndefined();
    expect(clausesOf('abs(amount) > 5')).toBeUndefined();
    expect(clausesOf('receipt != true')).toEqual([{ fact: 'receipt', op: '!=', value: true }]);
    expect(conditionWords('amount <= 30', facts)).toBe('the refund asked for is at most 30');
  });
});

describe('X1: writing an XO in the Library, against the real API', () => {
  it('one tree, two safety rules, five examples; preview; sign; publish; install; then a reviewer signs', async () => {
    const user = userEvent.setup();
    const { unmount } = render(library(key, 'admin'));
    const drafts = await screen.findByRole('region', { name: 'Written here' });
    await user.click(within(drafts).getByRole('button', { name: 'Write an XO' }));
    await user.type(within(drafts).getByLabelText(/What it is called/), 'Refund desk');
    await user.click(within(drafts).getByRole('button', { name: 'Start writing' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Refund desk' })).toBeInTheDocument();

    // About
    await fill(user, screen.getByLabelText(/Field of work/), 'customer service');
    await fill(user, screen.getByLabelText(/What it decides/), 'Pays small refunds at once and sends big ones to a person');
    await fill(user, screen.getByLabelText(/What it is for/), 'refunds asked for within a year');
    await fill(user, screen.getByLabelText(/What it does not do/), 'does not decide on damaged goods');

    // Knowledge
    await tab(user, 'Knowledge');
    await user.click(screen.getByRole('button', { name: 'Add knowledge' }));
    await user.type(screen.getByLabelText('K1: short name'), 'Large refunds');
    await user.type(screen.getByLabelText('What it says'), 'A refund over 10,000 is looked at by a person.');
    await user.type(screen.getByLabelText(/Where it comes from/), 'refund policy §4');

    // Decision: the blank decision has one fact and one check; describe the fact and add "receipt"
    await tab(user, 'Decision');
    const facts = screen.getByRole('list', { name: 'Facts the decision looks at' });
    await fill(user, within(facts).getAllByLabelText(/^Fact/)[0]!, 'Amount');
    await user.click(screen.getByRole('button', { name: 'Add a fact' }));
    await fill(user, within(facts).getAllByLabelText(/^Fact/)[1]!, 'Receipt');
    await user.selectOptions(within(facts).getAllByLabelText('Kind')[1]!, 'boolean');
    const check = screen.getByRole('treeitem', { name: /^Check:/ });
    await user.selectOptions(within(check).getAllByLabelText(/Rests on/)[0]!, 'K1');

    // Safety rules, built from choices
    await tab(user, 'Safety rules');
    for (const _ of [1, 2]) await user.click(screen.getByRole('button', { name: 'Add a safety rule' }));
    const s1 = screen.getByRole('listitem', { name: 'Safety rule S1' });
    await user.selectOptions(within(s1).getByLabelText('Value'), 'approved');
    await user.click(within(s1).getByRole('button', { name: 'And …' }));
    const c2 = within(s1).getByRole('group', { name: 'Condition 2' });
    await user.selectOptions(within(c2).getByLabelText('Fact'), 'receipt');
    await user.selectOptions(within(c2).getByLabelText('Value'), 'no');
    await user.type(within(s1).getByLabelText('What a person is told'), 'no refund is paid without a receipt');
    const s2 = screen.getByRole('listitem', { name: 'Safety rule S2' });
    await user.selectOptions(within(s2).getByLabelText(/what happens/), 'warn');
    await user.selectOptions(within(s2).getByLabelText('Value'), 'approved');
    await user.click(within(s2).getByRole('button', { name: 'And …' }));
    const c22 = within(s2).getByRole('group', { name: 'Condition 2' });
    await user.selectOptions(within(c22).getByLabelText('Fact'), 'amount');
    await user.selectOptions(within(c22).getByLabelText('Is'), '>');
    await fill(user, within(c22).getByLabelText('Value'), '5000');
    await user.type(within(s2).getByLabelText('What a person is told'), 'a large refund paid at once');

    // Five examples
    await tab(user, 'Examples');
    const cases: [string, string, string][] = [
      ['200', 'yes', 'approved'],
      ['20000', 'yes', 'needs a person'],
      ['9000', 'yes', 'approved'],
      ['10001', 'no', 'needs a person'],
      ['', 'yes', 'not decided'],
    ];
    for (const [i, [amount, receipt, expected]] of cases.entries()) {
      await user.click(screen.getByRole('button', { name: 'Add an example' }));
      const id = `E${i + 1}`;
      if (amount !== '') await user.type(screen.getByLabelText(`${id}: Amount`), amount);
      await user.selectOptions(screen.getByLabelText(`${id}: Receipt`), receipt);
      await user.selectOptions(screen.getByLabelText(`${id}: expected outcome`), expected);
    }

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Ready to sign and publish')).toBeInTheDocument();
    expect(screen.getAllByText('Gives it')).toHaveLength(5);

    // Preview on pasted rows
    await tab(user, 'Preview');
    await fill(user, screen.getByLabelText(/Rows to try/), 'amount,receipt{enter}300,no{enter}6000,yes');
    await user.click(screen.getByRole('button', { name: 'Run on these rows' }));
    const results = await screen.findByRole('table', { name: 'What the XO decided' });
    expect(within(results).getByText('Stopped by S1')).toBeInTheDocument();
    expect(within(results).getByText('Warning S2')).toBeInTheDocument();
    expect(within(results).getAllByText(/amount is more than 10000/)).toHaveLength(2);

    // Sign in this browser, publish, install
    await tab(user, 'Sign and publish');
    await user.click(await screen.findByRole('button', { name: 'Set up signing on this device' }));
    await user.click(await screen.findByRole('button', { name: 'Sign as its author' }, { timeout: 8000 }));
    await seen('Signed as its author.');
    expect(await screen.findByText('Signed by its author')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Publish to the workspace' }));
    await seen(/Published version 0\.1\.0/);
    await user.click(await screen.findByRole('button', { name: 'Install version 0.1.0' }));
    await seen('Installed. Its decision is ready to use in a workflow.');
    await user.click(screen.getByRole('button', { name: '← Library' }));
    const listed = await screen.findByRole('list', { name: 'XOs written here' });
    expect(within(listed).getByText('Version 0.1.0 published')).toBeInTheDocument();
    unmount();

    // a reviewer opens it: may sign as reviewer, may not edit or publish
    configureDeviceSigning({ vault: memoryVault() });
    render(library(reviewerKey, 'reviewer'));
    await user.click(await screen.findByRole('button', { name: 'Open Refund desk' }));
    expect(await screen.findByText(/access does not include changing an XO/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await tab(user, 'Sign and publish');
    await user.click(await screen.findByRole('button', { name: 'Set up signing on this device' }));
    await user.click(await screen.findByRole('button', { name: 'Sign as its reviewer' }, { timeout: 8000 }));
    await seen('Signed as its reviewer.');
    await waitFor(() => expect(screen.getByText('Signed by a reviewer')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Publish to the workspace' })).toBeNull();
  }, 60_000);
});
