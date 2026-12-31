import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { readingSentence } from '../../src/ui/AnalysisRecord';
import type { Compilation } from '../../src/platform/wire';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openScreen, workspaceReady, openCreated } from './nav';

async function analysed(api: FakeXo) {
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  await openScreen(user, 'Setup');
  await user.click(within(screen.getByRole('main')).getByRole('button', { name: 'XOs' }));
  await user.click(screen.getByRole('button', { name: '+ Create XO' }));
  await user.upload(screen.getByLabelText('Choose a document to upload'), new File(['%PDF'], 'procedure.pdf', { type: 'application/pdf' }));
  await user.click(await screen.findByRole('radio', { name: /procedure\.pdf/ }));
  await user.click(screen.getByRole('button', { name: 'Continue to Build' }));
  await user.click(screen.getByRole('button', { name: 'Analyse' }));
  await screen.findByText(/\d+ rules? found/);
  await user.click(screen.getByRole('button', { name: 'Continue to Test' }));
  await user.click(screen.getByRole('button', { name: 'Continue to Publish' }));
  await user.click(screen.getByRole('button', { name: 'Open XO' }));
  const xo = await screen.findByRole('region', { name: 'XO' });
  await user.click(within(xo).getByRole('tab', { name: 'Knowledge' }));
  return { user, xo };
}

describe('X21: how XO read a document, and its signed record', () => {
  it('says what was read again, checks the signed record and offers it for download', async () => {
    const api = new FakeXo();
    const { user, xo } = await analysed(api);
    const card = within(xo).getByRole('region', { name: 'How XO read it' });
    expect(
      within(card).getByText(/XO read again the 1 part that changed, and took the other 6 from its earlier reading/),
    ).toBeInTheDocument();
    expect(within(card).getByText(/XO signed a record of this analysis/)).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Download the signed record' })).not.toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Check the signed record' }));
    expect(await within(card).findByRole('status')).toHaveTextContent(
      'Checked: the signature is this server’s, and what is stored now is exactly what was signed.',
    );
    expect(within(card).getByRole('button', { name: 'Download the signed record' })).toBeInTheDocument();
  });

  it('says plainly what no longer matches when the stored results changed', async () => {
    const api = new FakeXo();
    api.attestationTampered = true;
    const { user, xo } = await analysed(api);
    const card = within(xo).getByRole('region', { name: 'How XO read it' });
    await user.click(within(card).getByRole('button', { name: 'Check the signed record' }));
    const alert = await within(card).findByRole('alert');
    expect(alert).toHaveTextContent('The signed record does not match what is stored now');
    expect(alert).toHaveTextContent('The stored results have changed since they were signed.');
  });

  it('words every reading', () => {
    const base: Compilation = { compilationId: 'c', sourceId: 's', sourceDigestSha256: 'x', status: 'succeeded', createdAt: '2026-01-01' };
    const inc = (reused: number, extracted: number, notKept?: string): Compilation => ({
      ...base,
      incremental: {
        stages: [{ stage: 'knowledge', units: reused + extracted, reused, extracted }],
        cacheEntriesReused: reused,
        cacheEntriesKept: extracted,
        ...(notKept !== undefined ? { notKept } : {}),
      },
    });
    expect(readingSentence(base)).toBeUndefined();
    expect(readingSentence(inc(0, 7))).toBe('XO read all 7 parts of this document.');
    expect(readingSentence(inc(7, 0))).toBe(
      'Nothing had changed since XO last read this document: all 7 parts were taken from that reading.',
    );
    expect(readingSentence(inc(5, 2))).toBe(
      'XO read again the 2 parts that changed, and took the other 5 from its earlier reading of this document.',
    );
    expect(readingSentence(inc(0, 1, 'a model reads this compilation'))).toBe(
      'XO read the one part of this document; nothing was kept for next time (a model reads this compilation).',
    );
  });
});
