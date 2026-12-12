/**
 * ADR 0092 — Settings → What XO can do: what XO can do here and why, declaring another system with a sealed key,
 * declaring an operation, and checking it before XO uses it (a change is confirmed by its exact request; nothing is sent).
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { chooseFromMenu, workspaceReady, openCreated } from './nav';

async function open(api: FakeXo) {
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
  await screen.findByRole('heading', { name: 'What XO can do here' });
  return user;
}
beforeEach(() => window.localStorage.clear());

const cap = (
  id: string,
  family: string,
  title: string,
  state: string,
  sideEffect: string,
  providerName: string,
  why: string,
  inputs: string[] = [],
) => ({
  id,
  family,
  title,
  state,
  sideEffect,
  approval: sideEffect === 'none' ? 'never' : 'per_run',
  inputs: inputs.map((name) => ({ name, required: true })),
  outputs: [{ name: 'Paid' }],
  means: [{ providerName, why, state }],
});

describe('What XO can do', () => {
  it('says what XO can do here and why, by family and by state', async () => {
    const api = new FakeXo();
    api.capabilityList = [
      cap('data.rows.filter', 'data', 'Keep only the rows a condition describes', 'authorized', 'none', 'XO', 'XO does this itself'),
      cap(
        'finance.payment.verify',
        'finance',
        'Verify whether a payment was received',
        'available',
        'none',
        'Your own system (a declared integration)',
        'A manager declares the system once',
        ['reference'],
      ),
      cap(
        'communication.text.send',
        'communication',
        'Send each record a text message',
        'available',
        'irreversible',
        'Your own system (a declared integration)',
        'A manager declares the system once',
        ['phone', 'text'],
      ),
    ];
    const user = await open(api);
    const money = await screen.findByRole('list', { name: 'Money' });
    expect(within(money).getByText('Verify whether a payment was received')).toBeInTheDocument();
    expect(within(money).getByText('Needs a connection')).toBeInTheDocument();
    const messages = screen.getByRole('list', { name: 'Messages' });
    expect(within(messages).getByText(/cannot be undone · approved every run/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Can do now (1)' }));
    expect(screen.queryByRole('list', { name: 'Money' })).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Lists and rows' })).toBeInTheDocument();
  });

  it('declares a system, an operation, and checks a change by confirming its exact request', async () => {
    const api = new FakeXo();
    api.capabilityList = [
      cap(
        'records.record.create',
        'records',
        'Create a record in another system',
        'available',
        'write',
        'Your own system',
        'A manager declares the system once',
        ['reference'],
      ),
    ];
    const user = await open(api);
    const form = screen.getByRole('form', { name: 'Declare an integration' });
    await user.type(within(form).getByLabelText('Name people will use'), 'Ledgerly');
    await user.selectOptions(within(form).getByLabelText('What kind of system'), 'accounting');
    await user.type(within(form).getByLabelText(/https address/), 'https://api.ledgerly.example/v1');
    await user.type(within(form).getByLabelText(/Key \(kept sealed/), 'secret-key-123');
    await user.click(within(form).getByRole('button', { name: 'Declare integration' }));
    await waitFor(() => expect(api.integrationList.length).toBe(1));
    expect(api.integrationRequests[0]!.body).toEqual({
      name: 'Ledgerly',
      system: 'accounting',
      url: 'https://api.ledgerly.example/v1',
      auth: { kind: 'bearer' },
      key: 'secret-key-123',
    });
    const integration = await screen.findByLabelText('Integration: Ledgerly');
    expect(within(integration).getByText(/accounting · api\.ledgerly\.example/)).toBeInTheDocument();
    expect(screen.queryByText('secret-key-123')).not.toBeInTheDocument();

    const op = within(integration).getByRole('form', { name: 'Declare an operation' });
    await user.type(within(op).getByLabelText('Your name for it'), 'Add member');
    await user.clear(within(op).getByLabelText(/^Path/));
    await user.type(within(op).getByLabelText(/^Path/), '/records');
    await user.clear(within(op).getByLabelText(/Body fields/));
    await user.type(within(op).getByLabelText(/Body fields/), '{{"ref": "{{reference}"}');
    await user.click(within(op).getByRole('button', { name: 'Declare operation' }));
    await waitFor(() =>
      expect(api.integrationRequests.at(-1)!.body).toEqual({
        capability: 'records.record.create',
        label: 'Add member',
        method: 'POST',
        path: '/records',
        body: { ref: '{reference}' },
        outputs: {},
      }),
    );
    const ops = await screen.findByRole('list', { name: 'Operations of Ledgerly' });
    expect(within(ops).getByText('Not checked')).toBeInTheDocument();
    const check = within(ops).getByRole('form', { name: 'Check this operation' });
    await user.type(within(check).getByLabelText('Sample reference'), 'M-9');
    await user.click(within(check).getByRole('button', { name: 'Check' }));
    const request = await within(check).findByLabelText('The request XO would send');
    expect(within(request).getByText(/"path": "\/records"/)).toBeInTheDocument();
    await user.click(within(request).getByRole('button', { name: 'This is the request the system expects' }));
    await waitFor(() => expect((api.integrationRequests.at(-1)!.body as { confirm?: string }).confirm).toBe('sha256:abc'));
    expect(await within(screen.getByRole('list', { name: 'Operations of Ledgerly' })).findByText('Checked')).toBeInTheDocument();
  });
});

describe('ADR 0093: applications and kept versions', () => {
  it('attaches an application, shows its key once, applies an upgrade it shows, and keeps a version of the business', async () => {
    const api = new FakeXo();
    const user = await open(api);
    await screen.findByText('No application yet.');
    const form = screen.getByRole('form', { name: 'Attach an application' });
    await user.type(within(form).getByLabelText('Its address'), 'https://desk.example.com/api');
    await user.type(within(form).getByLabelText(/The header its key goes in/), 'X-Desk-Key');
    await user.type(within(form).getByLabelText('Its key'), 'k-123');
    await user.click(within(form).getByRole('button', { name: 'Attach' }));
    await screen.findByText('xoapp.ws.app_1.secret');
    expect(await screen.findByLabelText('Application: PolicyDesk')).toBeTruthy();

    // the application changed: what would change is shown, and a manager applies it
    api.applicationList[0]!['pending'] = {
      digest: 'sha256:up',
      version: '2.0.0',
      diff: { added: [], removed: [], changed: ['create_quote'] },
    };
    await user.click(screen.getByRole('button', { name: 'Look for changes' }));
    await screen.findByText(/changed: create_quote \(to be checked again\)/);
    await user.click(screen.getByRole('button', { name: 'Apply 2.0.0' }));
    await waitFor(() => expect(api.applicationList[0]!['version']).toBe('2.0.0'));

    await user.click(screen.getByRole('button', { name: 'Keep a version now' }));
    await screen.findByText(/2 things said · 1 workflows · 1 applications/);
  });
});
