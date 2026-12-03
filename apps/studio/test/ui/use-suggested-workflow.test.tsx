/**
 * ADR 0067 (the open question on #77): a workflow XO suggests from a document becomes one of the person's workflows by
 * "Use this workflow" — a named workflow with its own page, made from exactly that suggestion. Starting once from the
 * suggestion stays possible as a second action.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openScreen, openWorkflow, workspaceReady, openCreated } from './nav';

async function analysed(api: FakeXo) {
  window.history.replaceState(null, '', '#/home');
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  await user.click(screen.getByRole('button', { name: /^sources/i }));
  await user.upload(
    document.getElementById('file-upload') as HTMLInputElement,
    new File(['%PDF'], 'procedure.pdf', { type: 'application/pdf' }),
  );
  await user.click(await screen.findByRole('button', { name: /^analyse$/i }));
  await screen.findByText(/settlement amount must be recorded/i);
  await openScreen(user, 'Work');
  await waitFor(() => expect(document.querySelector('[data-wf-open]')).not.toBeNull());
  return user;
}

describe('ADR 0067: a suggestion becomes one of your workflows', () => {
  it('"Use this workflow" makes a named workflow from exactly that suggestion and opens its page', async () => {
    const api = new FakeXo();
    const user = await analysed(api);
    await openWorkflow(user);
    expect(screen.getByText(/this is a suggestion from your documents/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /start this workflow once/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use this workflow' }));
    await waitFor(() => expect(api.studio.entityCreates).toHaveLength(1));
    const body = api.studio.entityCreates[0]!;
    expect(body['compilationId']).toEqual(expect.stringMatching(/\S/));
    expect(body['workflowId']).toEqual(expect.stringMatching(/\S/));
    expect(typeof body['name']).toBe('string');
    expect(Object.keys(body).sort()).toEqual(['compilationId', 'name', 'workflowId']);
    expect(await screen.findByRole('heading', { level: 1, name: String(body['name']) })).toBeInTheDocument();
    expect(window.location.pathname).toMatch(/\/work\/wfl_0+1$/);
  });

  it('once there is a workflow of your own, the suggestions sit under their own heading', async () => {
    const api = new FakeXo();
    const user = await analysed(api);
    await openWorkflow(user);
    await user.click(screen.getByRole('button', { name: 'Use this workflow' }));
    await waitFor(() => expect(window.location.pathname).toMatch(/\/work\/wfl_/));
    await openScreen(user, 'Work');
    expect(await screen.findByRole('heading', { name: 'Your workflows' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Suggested from your documents' })).toBeInTheDocument();
  });
});
