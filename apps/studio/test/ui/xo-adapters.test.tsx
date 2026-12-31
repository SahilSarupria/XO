/**
 * X13 in Studio: an expert adds a LoRA adapter for a local base model to the XO they write — the file goes as it is, with the model
 * it was trained on, its architecture, rank and alpha — sees what the server found in it, is told why a file is refused, replaces or
 * removes it; a viewer sees the adapters and changes nothing. A suite run says whether the adapter was applied, and why not.
 */
import { useState } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { XoAdapters } from '../../src/ui/XoAdapters';
import { SessionProvider } from '../../src/ui/session';
import { parseXoDraftDetail, type DraftDetail } from '../../src/platform/wire-drafts';
import { parseSuiteRunDetail } from '../../src/platform/wire-suite';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const TREE = {
  id: 'renewal',
  description: 'd',
  inputs: [{ name: 'days', type: 'number', description: 'days' }],
  start: 's',
  nodes: { s: { type: 'leaf', output: { outcome: 'renew' } } },
};
function draftBody(revision: number, adapters: unknown[]) {
  return {
    draft: {
      draftId: 'drf_000000000000000000000001',
      revision,
      updatedAt: '2026-12-31T00:00:00.000Z',
      updatedBy: 'me',
      identity: {
        name: 'renewals',
        version: '0.1.0',
        title: 'Renewals',
        domain: 'd',
        description: 'd',
        scope: [],
        limitations: [],
        creatorDid: 'did:xo:me',
        sources: [],
      },
      knowledge: [],
      tree: TREE,
      safety: [],
      examples: [],
      signatures: [],
      adapters,
    },
    check: { problems: [], examples: [], words: { steps: {}, safety: {} }, ready: true, packageId: `sha256:${revision}` },
  };
}
const ADAPTER = {
  id: 'llama3.2-3b',
  baseModel: 'llama3.2:3b',
  architecture: 'llama',
  format: 'safetensors',
  sha256: 'a'.repeat(64),
  bytes: 2_400_000,
  tensors: 112,
  parameters: 600_000,
  rank: 8,
  alpha: 16,
  description: 'motor renewals',
  addedBy: 'me',
  addedAt: '2026-12-31T01:00:00.000Z',
};

function rig() {
  const calls: { method: string; path: string; search: string; bytes?: number }[] = [];
  let refuse = true;
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(String(input), 'http://x');
    const path = decodeURIComponent(u.pathname.replace(/^\/api/, ''));
    const method = init?.method ?? 'GET';
    const body = init?.body;
    calls.push({ method, path, search: u.search, ...(body instanceof Uint8Array ? { bytes: body.byteLength } : {}) });
    if (method === 'PUT' && path.endsWith('/adapters/llama3.2-3b')) {
      if (refuse) {
        refuse = false;
        return reply(400, {
          error: {
            code: 'XO_INVALID_ARGUMENT',
            message:
              'this file cannot be an adapter: it is a pickled PyTorch file, which can run code when it is loaded; convert it to safetensors',
          },
        });
      }
      return reply(200, draftBody(4, [ADAPTER]));
    }
    if (method === 'DELETE' && path.endsWith('/adapters/llama3.2-3b')) return reply(200, draftBody(5, []));
    return reply(404, { error: { code: 'XO_NOT_FOUND', message: `no route ${method} ${path}` } });
  };
  return { fetchImpl, calls };
}

function Harness(props: { start: DraftDetail; editable: boolean; fetchImpl: typeof fetch }) {
  return (
    <SessionProvider apiKey="k" fetchImpl={props.fetchImpl} onSignOut={() => undefined}>
      <Live start={props.start} editable={props.editable} />
    </SessionProvider>
  );
}
function Live(props: { start: DraftDetail; editable: boolean }) {
  const [d, setD] = useState(props.start);
  return <XoAdapters ws="ws_1" draftId="drf_000000000000000000000001" detail={d} editable={props.editable} onChanged={setD} />;
}

describe('X13: weight adapters in the XO editor', () => {
  it('adds an adapter for a local model, shows what was found in it, is told why a file is refused, and removes it', async () => {
    const { fetchImpl, calls } = rig();
    // a person can pick any file (the picker's filter is a hint): what the form does with one it does not take is what is tested
    const user = userEvent.setup({ applyAccept: false });
    render(<Harness start={parseXoDraftDetail(draftBody(3, []))} editable fetchImpl={fetchImpl as typeof fetch} />);
    const panel = screen.getByLabelText('Weight adapters for local models');
    expect(within(panel).getByText('This XO carries no weight adapter.')).toBeInTheDocument();
    const add = within(panel).getByRole('button', { name: 'Add the adapter' });
    expect(add).toBeDisabled();

    // a PyTorch file is refused before it is sent
    await user.upload(within(panel).getByLabelText(/The adapter file/), new File([new Uint8Array([1, 2, 3])], 'adapter.bin'));
    expect(within(panel).getByText(/A PyTorch file can run code when it is loaded/)).toBeInTheDocument();
    const file = new File([new Uint8Array(4096)], 'adapter_model.safetensors');
    await user.upload(within(panel).getByLabelText(/The adapter file/), file);
    await user.type(within(panel).getByLabelText(/The model it was trained on/), 'Llama3.2:3b');
    await user.type(within(panel).getByLabelText(/^Rank/), '8');
    await user.type(within(panel).getByLabelText(/^Alpha/), '16');
    await user.type(within(panel).getByLabelText(/What it was trained for/), 'motor renewals');

    // the server's refusal is shown as it said it
    await user.click(add);
    expect(await within(panel).findByText(/pickled PyTorch file, which can run code when it is loaded/)).toBeInTheDocument();
    await user.click(add);
    expect(await within(panel).findByRole('status')).toHaveTextContent(
      'The adapter for llama3.2:3b is checked and kept (safetensors, 112 tensors',
    );
    const put = calls.filter((c) => c.method === 'PUT').at(-1)!;
    expect(put.path).toBe('/workspaces/ws_1/xo-drafts/drf_000000000000000000000001/adapters/llama3.2-3b');
    expect(Object.fromEntries(new URLSearchParams(put.search))).toEqual({
      expectedRevision: '3',
      baseModel: 'llama3.2:3b',
      architecture: 'llama',
      rank: '8',
      alpha: '16',
      description: 'motor renewals',
    });
    expect(put.bytes).toBe(4096);
    const table = within(panel).getByRole('table', { name: 'Weight adapters this XO carries' });
    expect(within(table).getByText('llama3.2:3b')).toBeInTheDocument();
    expect(within(table).getByText(/112 tensors/)).toBeInTheDocument();

    // the same base model again replaces it, and the form says so
    await user.type(within(panel).getByLabelText(/The model it was trained on/), 'llama3.2:3b');
    expect(within(panel).getByRole('note')).toHaveTextContent('this file replaces it');
    expect(within(panel).getByRole('button', { name: 'Replace the adapter' })).toBeInTheDocument();

    await user.click(within(table).getByRole('button', { name: 'Remove' }));
    expect(screen.getByText(/Its signatures go: the XO changes/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove the adapter' }));
    await waitFor(() => expect(within(panel).getByText('This XO carries no weight adapter.')).toBeInTheDocument());
    expect(calls.find((c) => c.method === 'DELETE')?.search).toBe('?expectedRevision=4');
  });

  it('a viewer sees the adapters and changes nothing', () => {
    const { fetchImpl } = rig();
    render(<Harness start={parseXoDraftDetail(draftBody(3, [ADAPTER]))} editable={false} fetchImpl={fetchImpl as typeof fetch} />);
    expect(screen.getByText('llama3.2:3b')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add the adapter' })).not.toBeInTheDocument();
  });

  it('a suite run says whether the adapter was applied, and why not', () => {
    const run = (adapter: unknown) =>
      parseSuiteRunDetail({
        run: {
          runId: 'sr_1',
          status: 'finished',
          startedAt: 'x',
          model: {
            provider: 'ollama',
            model: 'llama3.2:3b',
            family: 'llama',
            reach: 'plain',
            ...(adapter !== undefined ? { adapter } : {}),
          },
          progress: { done: 0, of: 0 },
          suite: { name: 's', methodology: 'm', tasks: 0, asked: 0, unusable: 0, taskIds: [] },
          results: [],
        },
      });
    expect(run(undefined).adapter).toBeNull();
    expect(run({ id: 'a', baseModel: 'llama3.2:3b', sha256: 'x', as: 'xo-a-1' }).adapter).toEqual({
      id: 'a',
      baseModel: 'llama3.2:3b',
      appliedAs: 'xo-a-1',
      notApplied: null,
    });
    expect(run({ id: 'a', baseModel: 'llama3.2:3b', sha256: 'x', notApplied: 'the base model is not pulled' }).adapter?.notApplied).toBe(
      'the base model is not pulled',
    );
  });
});
