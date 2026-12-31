/**
 * C10 in Studio: a system's OpenAPI document read into proposals, the operations XO can take chosen (those it cannot are shown with
 * why, and cannot be ticked), the integration added with only what was chosen; the platform's refusal is shown in its words.
 */
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { OpenApiImport } from '../../src/ui/OpenApiImport';
import { SessionProvider } from '../../src/ui/session';

type Call = { method: string; path: string; body?: Record<string, unknown> };
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const PROPOSALS = {
  title: 'Contacts API',
  url: 'https://api.example.com/v1',
  auth: 'header',
  header: 'X-Api-Key',
  operations: [
    {
      key: 'GET /contacts/{id}',
      method: 'GET',
      path: '/contacts/{id}',
      summary: 'Read a contact',
      proposed: { operation: 'GET /contacts/{id}' },
      contract: { id: 'crm.contact.read', title: 'Read a contact' },
      why: 'Fits “read a contact”: every input it needs is sent.',
    },
    {
      key: 'POST /contacts',
      method: 'POST',
      path: '/contacts',
      summary: 'Create a contact',
      proposed: { operation: 'POST /contacts' },
      contract: { id: 'crm.contact.create', title: 'Create a contact' },
      why: 'Fits “create a contact”.',
    },
    {
      key: 'DELETE /contacts/{id}',
      method: 'DELETE',
      path: '/contacts/{id}',
      summary: 'Delete a contact',
      why: 'No contract of XO’s deletes a contact.',
      missing: ['reason'],
    },
  ],
};

function api(opts: { refuse?: boolean } = {}) {
  const calls: Call[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = decodeURIComponent(url.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ method, path, ...(body !== undefined ? { body } : {}) });
    if (path === '/workspaces/w1/integrations/openapi/proposals') {
      if (String(body?.['document'] ?? '').includes('swagger'))
        return reply(400, { error: { code: 'XO_INVALID_ARGUMENT', message: 'the document is not OpenAPI 3 (it says "swagger: 2.0")' } });
      return reply(200, { proposals: PROPOSALS });
    }
    if (path === '/workspaces/w1/integrations/openapi') {
      if (opts.refuse === true)
        return reply(400, {
          error: { code: 'XO_INVALID_ARGUMENT', message: 'these cannot be taken as they are: DELETE /contacts/{id} (no contract fits)' },
        });
      return reply(201, {
        integration: {
          integrationId: 'int_1',
          name: body?.['name'],
          system: 'any',
          host: 'api.example.com',
          url: PROPOSALS.url,
          auth: { kind: 'header', header: 'X-Api-Key' },
          hasKey: true,
          operations: [],
          createdAt: '2026-12-31T00:00:00Z',
          createdBy: 'me',
        },
      });
    }
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetch, calls };
}

const wrap = (fetchImpl: typeof fetch, ui: React.ReactNode) => (
  <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
    {ui}
  </SessionProvider>
);

describe('OpenAPI import (C10)', () => {
  it('reads the document, offers what XO can take, and adds only what was chosen, with the key', async () => {
    const a = api();
    let added = 0;
    const user = userEvent.setup();
    render(wrap(a.fetch as typeof fetch, <OpenApiImport workspaceId="w1" onAdded={() => added++} />));
    const read = screen.getByRole('button', { name: 'Read the document' });
    expect(read).toBeDisabled();
    await user.click(screen.getByLabelText('The document'));
    await user.paste('openapi: 3.0.0\ninfo: { title: Contacts API }');
    await user.click(read);

    const form = await screen.findByRole('form', { name: 'What to add from the document' });
    expect(form).toHaveTextContent('Contacts API at https://api.example.com/v1, signed in with a key sent in a header (X-Api-Key).');
    expect(form).toHaveTextContent('2 of 3 operations can be added as they are.');
    const list = within(form).getByRole('list', { name: 'Operations in the document' });
    const read1 = within(list).getByLabelText('GET /contacts/{id}: Read a contact');
    const create = within(list).getByLabelText('POST /contacts: Create a contact');
    const del = within(list).getByLabelText('DELETE /contacts/{id}: Delete a contact');
    expect(read1).toBeChecked();
    expect(create).toBeChecked();
    expect(del).toBeDisabled();
    expect(list).toHaveTextContent('No contract of XO’s deletes a contact. Missing: reason.');
    await user.click(create);
    expect(create).not.toBeChecked();
    await user.clear(within(form).getByLabelText('Name in XO'));
    await user.type(within(form).getByLabelText('Name in XO'), 'Contacts');
    await user.type(within(form).getByLabelText(/Key/), 'sk-123');
    await user.click(within(form).getByRole('button', { name: 'Add the integration' }));

    await waitFor(() => expect(a.calls.some((c) => c.path === '/workspaces/w1/integrations/openapi')).toBe(true));
    const sent = a.calls.find((c) => c.path === '/workspaces/w1/integrations/openapi')!.body!;
    expect(sent['take']).toEqual(['GET /contacts/{id}']);
    expect(sent['name']).toBe('Contacts');
    expect(sent['key']).toBe('sk-123');
    expect(String(sent['document'])).toContain('openapi: 3.0.0');
    expect(await screen.findByText(/Contacts is added with 1 operation\. Check each under Integrations/)).toBeInTheDocument();
    expect(added).toBe(1);
    expect(screen.getByRole('form', { name: 'OpenAPI document' })).toBeInTheDocument();
  });

  it('shows the platform’s refusal in its own words, and nothing is added', async () => {
    const a = api({ refuse: true });
    const user = userEvent.setup();
    render(wrap(a.fetch as typeof fetch, <OpenApiImport workspaceId="w1" onAdded={() => undefined} />));
    await user.click(screen.getByLabelText('The document'));
    await user.paste('swagger: 2.0');
    await user.click(screen.getByRole('button', { name: 'Read the document' }));
    expect(await screen.findByText(/the document is not OpenAPI 3/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('The document'));
    await user.paste('openapi: 3.1.0');
    await user.click(screen.getByRole('button', { name: 'Read the document' }));
    const form = await screen.findByRole('form', { name: 'What to add from the document' });
    await user.click(within(form).getByRole('button', { name: 'Add the integration' }));
    expect(await screen.findByText(/these cannot be taken as they are/)).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'What to add from the document' })).toBeInTheDocument();
  });
});
