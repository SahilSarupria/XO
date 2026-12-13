/** Documents: each one can be downloaded as it was given, a copy of the same file says so, and an author can remove one after confirming. */
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContextSection } from '../../src/ui/ContextSection';
import { SessionProvider } from '../../src/ui/session';
import type { Source } from '../../src/platform/wire';

const src = (id: string, name: string, digest: string, at: string): Source => ({
  sourceId: id,
  originalFilename: name,
  mediaType: 'application/pdf',
  byteSize: 2048,
  digestSha256: digest,
  createdAt: at,
});

describe('the documents list', () => {
  let saved: string[] = [];
  beforeEach(() => {
    saved = [];
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: () => 'blob:x' });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: () => undefined });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      saved.push(this.download);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  function show(role: 'admin' | 'viewer') {
    const calls: { method: string; path: string }[] = [];
    const changed = vi.fn();
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://x').pathname.replace(/^\/api/, '');
      const method = init?.method ?? 'GET';
      calls.push({ method, path });
      if (path.endsWith('/content'))
        return new Response(new Uint8Array([37, 80, 68, 70]), {
          status: 200,
          headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Claims SOP.pdf"' },
        });
      if (method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(JSON.stringify({ error: { code: 'XO_NOT_FOUND', message: 'no' } }), { status: 404 });
    };
    render(
      <SessionProvider apiKey="k" fetchImpl={fetchImpl} onSignOut={() => undefined}>
        <ContextSection
          workspaceId="ws_1"
          role={role}
          sources={{
            phase: 'ready',
            value: [
              src('src_1', 'Claims SOP.pdf', 'd1', '2026-12-01T10:00:00.000Z'),
              src('src_2', 'Claims SOP (copy).pdf', 'd1', '2026-12-05T10:00:00.000Z'),
            ],
          }}
          compilations={[]}
          onChanged={changed}
          onAnalysed={() => undefined}
        />
      </SessionProvider>,
    );
    return { calls, changed };
  }

  it('downloads the file as it was given, says which document is a copy, and removes one after confirming', async () => {
    const { calls, changed } = show('admin');
    const user = userEvent.setup();
    const copy = screen.getByRole('heading', { name: 'Claims SOP (copy).pdf' }).closest('li')!;
    expect(within(copy).getByText(/the same file as “Claims SOP.pdf”/)).toBeInTheDocument();
    const first = screen.getByRole('heading', { name: 'Claims SOP.pdf' }).closest('li')!;
    expect(within(first).queryByText(/the same file as/)).not.toBeInTheDocument();
    // the row keeps one primary action; the rest are under its More menu
    await user.click(within(first).getByRole('button', { name: 'More for Claims SOP.pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Download' }));
    expect(saved).toEqual(['Claims SOP.pdf']);
    expect(calls).toContainEqual({ method: 'GET', path: '/workspaces/ws_1/sources/src_1/content' });
    await user.click(within(copy).getByRole('button', { name: 'More for Claims SOP (copy).pdf' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove…' }));
    // removing asks first, and says what happens
    const ask = screen.getByRole('alertdialog', { name: 'Remove Claims SOP (copy).pdf?' });
    expect(within(ask).getByText(/What XO already found in it stays/)).toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Remove Claims SOP (copy).pdf' }));
    expect(calls).toContainEqual({ method: 'DELETE', path: '/workspaces/ws_1/sources/src_2' });
    expect(changed).toHaveBeenCalled();
  });

  it('a viewer can download but not remove', async () => {
    show('viewer');
    const user = userEvent.setup();
    const first = screen.getByRole('heading', { name: 'Claims SOP.pdf' }).closest('li')!;
    await user.click(within(first).getByRole('button', { name: 'More for Claims SOP.pdf' }));
    expect(screen.getByRole('menuitem', { name: 'Download' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Remove…' })).not.toBeInTheDocument();
  });
});
