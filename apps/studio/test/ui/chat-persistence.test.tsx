/**
 * ADR 0095 §WS2B — a conversation is where the platform keeps it: closing the chat, going elsewhere, switching conversations or
 * reloading the page shows it again, in order, with no message twice and none from another conversation. Answers that are cards
 * (a refusal, a question back) are kept too; before, a conversation of only such answers reopened empty.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '../../src/ui/App';
import { withShell } from '../shell';
import { FakeXo } from '../fakeXo';
import { openCreated, workspaceReady } from './nav';

async function home(api: FakeXo) {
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

const panel = () => screen.findByRole('dialog', { name: 'Ask XO conversation' });
const messages = async () => within(await panel()).getByRole('log', { name: 'Messages' });
const said = async () =>
  Array.from((await messages()).querySelectorAll('.chat-msg:not(.chat-thinking):not(.chat-pending)')).map((m) =>
    (m.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );

describe('a conversation comes back as it was', () => {
  it('a refusal is kept: closing and reopening the conversation shows the question and the answer', async () => {
    const api = new FakeXo();
    api.studio.askAnswer = { kind: 'cannot', reason: 'XO has no model it can use here.', whatWouldHelp: 'Choose a model in Settings.' };
    const user = await home(api);
    await user.type(await screen.findByLabelText('Ask XO'), 'what is due this week{enter}');
    expect(await within(await panel()).findByText('XO has no model it can use here.')).toBeInTheDocument();

    // back to Home, then open the conversation again from the list
    await user.click(within(await panel()).getByRole('button', { name: 'Home' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Ask XO conversation' })).not.toBeInTheDocument());
    const side = screen.getByRole('navigation', { name: 'Conversations' });
    await user.click(await within(side).findByRole('button', { name: 'what is due this week' }));
    const log = await messages();
    expect(await within(log).findByText('what is due this week')).toBeInTheDocument();
    expect(within(log).getByText('XO has no model it can use here.')).toBeInTheDocument();
    expect(api.studio.chats[0]!.messages).toHaveLength(2);
  });

  it('replies come back in order, once each; switching conversations never shows another conversation’s messages', async () => {
    const api = new FakeXo();
    const user = await home(api);
    await user.type(await screen.findByLabelText('Ask XO'), 'first question{enter}');
    await within(await panel()).findByText('Here is an answer.');
    await user.type(screen.getByLabelText('Ask XO'), 'second question{enter}');
    await waitFor(async () => expect(await said()).toHaveLength(4));

    await user.click(screen.getByRole('button', { name: /new chat/i }));
    await user.type(screen.getByLabelText('Ask XO'), 'another topic{enter}');
    await waitFor(async () => expect((await said()).some((t) => t.includes('another topic'))).toBe(true));
    expect((await said()).some((t) => t.includes('first question'))).toBe(false);

    const side = screen.getByRole('navigation', { name: 'Conversations' });
    await user.click(within(side).getByRole('button', { name: 'first question' }));
    await waitFor(async () => {
      const t = await said();
      expect(t).toHaveLength(4);
      expect(t[0]).toContain('first question');
      expect(t[2]).toContain('second question');
      expect(t.some((x) => x.includes('another topic'))).toBe(false);
    });
  });

  it('A4: Back returns to the conversation before, highlighted in the sidebar', async () => {
    const api = new FakeXo();
    const user = await home(api);
    await user.type(await screen.findByLabelText('Ask XO'), 'first question{enter}');
    await within(await panel()).findByText('Here is an answer.');
    await user.click(screen.getByRole('button', { name: /new chat/i }));
    await user.type(screen.getByLabelText('Ask XO'), 'another topic{enter}');
    await waitFor(async () => expect((await said()).some((t) => t.includes('another topic'))).toBe(true));
    const side = screen.getByRole('navigation', { name: 'Conversations' });
    await user.click(within(side).getByRole('button', { name: 'first question' }));
    const first = api.studio.chats.find((c) => c.title === 'first question')!.threadId;
    await waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`/ask/${first}$`)));

    window.history.back();
    await waitFor(async () => expect((await said()).some((t) => t.includes('another topic'))).toBe(true));
    expect((await said()).some((t) => t.includes('first question'))).toBe(false);
    const current = within(side).getAllByRole('button', { current: 'page' });
    expect(current.map((b) => b.textContent)).toContain('another topic');
  });

  it('a reload reopens the conversation in the address', async () => {
    const api = new FakeXo();
    const user = await home(api);
    await user.type(await screen.findByLabelText('Ask XO'), 'keep this one{enter}');
    await within(await panel()).findByText('Here is an answer.');
    const id = api.studio.chats[0]!.threadId;
    await waitFor(() => expect(window.location.pathname).toMatch(new RegExp(`/ask/${id}$`)));

    // the page is loaded again at the same address, with the same session
    cleanup();
    render(withShell(<App fetchImpl={api.fetch} />));
    const again = userEvent.setup();
    const key = screen.queryByLabelText(/access key/i);
    if (key !== null) {
      await again.type(key, api.validKey);
      await again.click(screen.getByRole('button', { name: 'Continue' }));
    }
    const log = await messages();
    expect(await within(log).findByText('keep this one')).toBeInTheDocument();
    expect(within(log).getByText('Here is an answer.')).toBeInTheDocument();
  });

  it('a message that is still being answered shows once, and goes when the answer is saved', async () => {
    const api = new FakeXo();
    const user = await home(api);
    await user.type(await screen.findByLabelText('Ask XO'), 'in flight{enter}');
    await within(await panel()).findByText('Here is an answer.');
    const t = await said();
    expect(t.filter((x) => x.includes('in flight'))).toHaveLength(1);
    expect((await messages()).querySelector('.chat-pending')).toBeNull();
  });
});
