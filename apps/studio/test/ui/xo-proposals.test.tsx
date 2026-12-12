/**
 * ADR 0095 §WS2A — Studio says whether a goal needs an XO and why, and shows proposed XOs: each step is a person's, in order; the
 * knowledge offered is the approved knowledge only; worked examples are written one per line.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { parseExamples } from '../../src/ui/XoProposals';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, openCreated, workspaceReady } from './nav';

beforeEach(() => window.localStorage.clear());

const proposal = (stage: string) => ({
  proposalId: 'xop_000000000000000000000001',
  signature: 'clause indemnity',
  clause: 'flag those whose indemnity clause is unlimited',
  needs: 'reading what the text in “Indemnity Clause” says',
  name: 'indemnity_clause',
  stage,
  seenIn: [
    {
      designId: 'wd_1',
      goal: 'Review each supplier contract and flag those whose indemnity clause is unlimited',
      at: '2026-12-12T10:00:00Z',
    },
    { designId: 'wd_2', goal: 'Check each supplier contract for unlimited indemnity', at: '2026-12-12T10:05:00Z' },
  ],
  history: [{ stage: 'detected', at: '2026-12-12T10:00:00Z' }],
});

async function settings(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Crag Gym');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Crag Gym');
  await chooseFromMenu(user, 'Settings');
  await user.click(within(screen.getByRole('tablist', { name: 'Settings sections' })).getByRole('tab', { name: 'What XO can do' }));
  return user;
}

describe('proposed XOs', () => {
  it('shows the gap and the goals it was seen in; asking for it, choosing approved knowledge and examples are separate steps', async () => {
    const api = new FakeXo();
    api.xoProposals = [proposal('detected')];
    api.xoKnowledge = [
      {
        claimId: 'clm_1',
        text: 'Legal shall review any supplier contract whose indemnity is unlimited.',
        recordedAt: '2026-12-12T09:00:00Z',
      },
      { claimId: 'clm_2', text: 'The buyer shall accept an indemnity capped at the fees paid.', recordedAt: '2026-12-12T09:00:00Z' },
    ];
    const user = await settings(api);
    const card = await screen.findByRole('article', { name: 'Proposed XO: indemnity_clause' });
    expect(within(card).getByText(/Seen in 2 goals/)).toBeInTheDocument();
    expect(within(card).getByText('Noticed')).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Ask for an XO for this' }));
    await waitFor(() => expect(api.xoSteps.at(-1)).toEqual({ to: 'proposed' }));
    const group = await screen.findByRole('group', { name: 'Knowledge and examples' });
    await user.click(within(group).getByLabelText(/fees paid/));
    await user.type(
      within(group).getByLabelText(/Worked examples/),
      'clause=Without any limit => yes | no cap{enter}clause=Capped at fees => no{enter}clause=Up to the value => no',
    );
    await user.click(within(group).getByRole('button', { name: 'Use this knowledge' }));
    await waitFor(() =>
      expect(api.xoSteps.at(-1)).toEqual({
        to: 'knowledge',
        claimIds: ['clm_2'],
        examples: [
          { facts: { clause: 'Without any limit' }, expected: 'yes', reasoning: 'no cap' },
          { facts: { clause: 'Capped at fees' }, expected: 'no' },
          { facts: { clause: 'Up to the value' }, expected: 'no' },
        ],
      }),
    );
    expect(
      await within(await screen.findByRole('article', { name: 'Proposed XO: indemnity_clause' })).findByRole('button', {
        name: 'Draft it',
      }),
    ).toBeInTheDocument();
  });

  it('worked examples that cannot be read are said, line by line', () => {
    expect(parseExamples('clause=x => maybe')).toMatch(/line 1/);
    expect(parseExamples('=> yes')).toMatch(/line 1/);
    expect(parseExamples('a=1; b=two => unsure')).toEqual([{ facts: { a: '1', b: 'two' }, expected: 'unsure' }]);
  });
});
