import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openScreen, workspaceReady, openCreated } from './nav';

async function open(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  await openScreen(user, 'Library');
  return user;
}

const starter = (name: string, title: string, over: Record<string, unknown> = {}) => ({
  id: `desks/${name}`,
  collection: 'desks',
  name,
  version: '0.9.0',
  title,
  domain: 'a desk',
  description: `Decides whether a case is ready for ${title.toLowerCase()}`,
  scope: ['cases at a desk'],
  limitations: ['drafted by XO from public rules; awaiting sign-off by a practising professional', 'does not price anything'],
  review: { status: 'awaiting professional sign-off', by: 'a practising professional', signedOff: false },
  sources: [{ title: 'The public rule', url: 'https://example.org/rule' }, { title: 'A circular with no link' }],
  checklist: ['The window is right for this desk.', 'Every benchmark case’s expected answer.'],
  knowledge: { count: 6 },
  decision: {
    id: 'ready',
    description: 'Is this case ready?',
    inputs: [
      { name: 'days_left', type: 'number', description: 'days until it is due' },
      { name: 'mode', type: 'string', description: 'how it is paid', enum: ['monthly', 'half_yearly'] },
    ],
  },
  benchmark: { cases: 12, categories: ['ready', 'needs a person', 'missing information'] },
  packageId: `sha256:${name}`,
  ...over,
});

beforeEach(() => window.localStorage.clear());

describe('Ready-made XOs (X14)', () => {
  it('shows each starter as awaiting sign-off, with what it decides, its limits and sources, and what a reviewer checks', async () => {
    const api = new FakeXo();
    const collection = { id: 'desks', title: 'Two desks', description: 'Desks a small office runs every day.' };
    api.studio.starters.push({ collection, starter: starter('renewal_desk', 'Renewal desk') });
    api.studio.starters.push({
      collection,
      starter: starter('statement_check', 'Statement check', { review: { status: 'signed off', by: 'a reviewer', signedOff: true } }),
    });
    const user = await open(api);
    const list = await screen.findByRole('list', { name: 'Ready-made XOs: Two desks' });
    expect(screen.getByText('Desks a small office runs every day.')).toBeInTheDocument();
    const renewal = within(list).getByText('Renewal desk').closest('li') as HTMLElement;
    expect(within(renewal).getByText('Awaiting sign-off')).toBeInTheDocument();
    expect(within(renewal).getByText(/v0\.9\.0 · 6 pieces of knowledge · tested on 12 cases/)).toBeInTheDocument();
    await user.click(within(renewal).getByText('What it decides'));
    expect(within(renewal).getByText('days until it is due')).toBeInTheDocument();
    expect(within(renewal).getByText(/monthly, half yearly/)).toBeInTheDocument();
    await user.click(within(renewal).getByText('Limits and sources'));
    expect(within(renewal).getByRole('link', { name: 'The public rule' })).toHaveAttribute('href', 'https://example.org/rule');
    expect(within(renewal).getByText('A circular with no link')).toBeInTheDocument();
    await user.click(within(renewal).getByText('What a reviewer checks'));
    expect(within(renewal).getByText('The window is right for this desk.')).toBeInTheDocument();
    expect(within(renewal).getByText(/To be checked by a practising professional/)).toBeInTheDocument();
    const statement = within(list).getByText('Statement check').closest('li') as HTMLElement;
    expect(within(statement).getByText('Signed off')).toBeInTheDocument();
  });

  it('adds a starter to the workspace and installs it in one step; the registry list shows it', async () => {
    const api = new FakeXo();
    api.studio.starters.push({
      collection: { id: 'desks', title: 'Desks', description: '' },
      starter: starter('renewal_desk', 'Renewal desk'),
    });
    const user = await open(api);
    const list = await screen.findByRole('list', { name: 'Ready-made XOs: Desks' });
    await user.click(within(list).getByRole('button', { name: 'Add Renewal desk to this workspace' }));
    expect(await within(list).findByText(/Renewal desk is installed\. Its decision is ready to use in a workflow\./)).toBeInTheDocument();
    await waitFor(() => expect(within(list).getByText('Installed')).toBeInTheDocument());
    expect(api.studio.installs).toEqual([{ name: 'renewal_desk', version: '0.9.0' }]);
    await waitFor(() => expect(within(screen.getByRole('list', { name: 'XOs' })).getByText('renewal_desk')).toBeInTheDocument());
  });

  it('says plainly why a workspace that takes only signed XOs cannot add an unsigned starter', async () => {
    const api = new FakeXo();
    api.studio.settings.trust.requireSignedPackages = true;
    api.studio.starters.push({
      collection: { id: 'desks', title: 'Desks', description: '' },
      starter: starter('renewal_desk', 'Renewal desk'),
    });
    const user = await open(api);
    const list = await screen.findByRole('list', { name: 'Ready-made XOs: Desks' });
    await user.click(within(list).getByRole('button', { name: 'Add Renewal desk to this workspace' }));
    expect(await within(list).findByText(/takes only signed XOs/)).toBeInTheDocument();
    expect(within(list).getByText(/awaiting professional sign-off: it carries no signature yet/)).toBeInTheDocument();
    expect(api.studio.installs).toEqual([]);
  });

  it('a viewer sees the starters but cannot add one, and is told why; search narrows them; a broken folder is named', async () => {
    const api = new FakeXo();
    api.studio.role = 'viewer';
    api.studio.starters.push({
      collection: { id: 'desks', title: 'Desks', description: '' },
      starter: starter('renewal_desk', 'Renewal desk'),
    });
    api.studio.starters.push({
      collection: { id: 'desks', title: 'Desks', description: '' },
      starter: starter('kyc_check', 'Onboarding check'),
    });
    api.studio.startersUnavailable.push({ id: 'desks/broken', why: 'missing REVIEW.md' });
    const user = await open(api);
    const list = await screen.findByRole('list', { name: 'Ready-made XOs: Desks' });
    const add = within(list).getByRole('button', { name: 'Add Renewal desk to this workspace' });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', expect.stringMatching(/does not include adding XOs to this workspace/));
    expect(screen.getByText(/One ready-made XO could not be read and is not offered/)).toHaveTextContent(
      'desks/broken (missing REVIEW.md)',
    );
    await user.type(screen.getByLabelText('Search the library'), 'onboarding');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(within(screen.getByRole('list', { name: 'Ready-made XOs: Desks' })).queryByText('Renewal desk')).not.toBeInTheDocument(),
    );
    expect(within(screen.getByRole('list', { name: 'Ready-made XOs: Desks' })).getByText('Onboarding check')).toBeInTheDocument();
  });
});
