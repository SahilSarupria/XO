/** U10 — Studio in Hindi, with Indian number and date formats, chosen in Settings and kept on this device. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openScreen, workspaceReady, openCreated } from './nav';

async function open() {
  const api = new FakeXo();
  const user = userEvent.setup();
  render(withShell(<App fetchImpl={api.fetch} />));
  await user.type(screen.getByLabelText(/access key/i), api.validKey);
  await user.click(screen.getByRole('button', { name: 'Continue' }));
  await user.type(await screen.findByLabelText(/workspace name/i), 'Ops');
  await user.click(screen.getByRole('button', { name: /create workspace/i }));
  await openCreated(user);
  await workspaceReady('Ops');
  return user;
}

describe('Studio in Hindi (U10)', () => {
  it('switches the frame, Home and settings to Hindi at once, and back, without signing out', async () => {
    const user = await open();
    await openScreen(user, 'Settings');
    const formats = screen.getByRole('group', { name: 'Numbers and dates' });
    expect(within(formats).getByLabelText(/^Indian \(12,34,567 · 19 Dec 2026\)$/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('हिंदी (Hindi)'));
    expect(document.documentElement.lang).toBe('hi');
    expect(await screen.findByRole('heading', { level: 1, name: 'सेटिंग्स' })).toBeInTheDocument();
    const places = screen.getByRole('navigation', { name: /^workspace$/i });
    const labels = within(places)
      .getAllByRole('button')
      .map((b) => b.querySelector('.fx-item-label')?.textContent);
    expect(labels).toEqual(['होम', 'लक्ष्य', 'वर्कफ़्लो', 'मंज़ूरियाँ', 'स्रोत', 'जानकारी', 'सभी XO', 'ऑडिट लॉग', 'सेटिंग्स']);
    expect(screen.getByRole('heading', { name: 'भाषा और फ़ॉर्मैट' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^भारतीय \(12,34,567 · 19 दिस॰ 2026\)$/)).toBeInTheDocument();
    expect(window.localStorage.getItem('xo.studio.locale')).toContain('"hi"');

    await user.click(within(places).getByRole('button', { name: /होम/ }));
    expect(await screen.findByText('आज आप कौन-सा नतीजा चाहते हैं?')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'शुरुआत' })).toBeInTheDocument();

    await user.click(within(places).getByRole('button', { name: /सेटिंग्स/ }));
    await user.click(await screen.findByLabelText('English'));
    expect(document.documentElement.lang).toBe('en');
    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });
});
