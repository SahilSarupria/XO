/**
 * ADR 0084 — what XO learned, in Studio: how each document was decided, in numbers and in words; every answer kept, used or
 * not, with knowledge a person corrected marked for review; the estimate beside a model reading every document, labelled; a
 * replay line under a question.
 */
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LearningPanel, ReplayLine } from '../../src/ui/LearningPanel';
import { SessionProvider } from '../../src/ui/session';

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const VALUE = {
  decisions: 14,
  byTier: { rule: 1, knowledge: 3, model: 0, person: 10 },
  withoutModelOrPerson: 4,
  waiting: 2,
  model: { calls: 0, inputTokens: 0, outputTokens: 0, costMicros: 0, latencyMs: 0, bytesSent: 0, unpricedCalls: 0 },
  compiled: 8,
  checked: { confirmed: 8, corrected: 1 },
  knowledge: [
    { knowledge: 'clm_a', uses: 3, confirmed: 0, corrected: 0, lastUsed: '2026-12-08T10:00:00Z' },
    { knowledge: 'clm_b', uses: 1, confirmed: 0, corrected: 1, lastUsed: '2026-12-08T10:00:00Z' },
  ],
  trend: [
    { period: '2026-11', decisions: 10, byTier: { rule: 1, knowledge: 0, model: 0, person: 9 }, modelCalls: 0 },
    { period: '2026-12', decisions: 4, byTier: { rule: 0, knowledge: 3, model: 0, person: 1 }, modelCalls: 0 },
  ],
  toReview: ['clm_b'],
  comparison: {
    assumptions: ['each of the 14 decisions sends its whole subject to a model once', '0.25 tokens per byte'],
    calls: 14,
    bytesSent: 340_000,
    inputTokens: 85_000,
    outputTokens: 7_000,
    saved: { bytes: 340_000, calls: 14 },
  },
};
const LAYOUTS = [
  {
    claimId: 'clm_a',
    text: 't',
    recordedAt: '2026-11-01T00:00:00Z',
    sourceName: 'Alder_April.xlsx',
    layout: { schemaId: 's.lines', fingerprint: { id: 'lay_clm_a', keys: ['a'] } },
  },
  {
    claimId: 'clm_b',
    text: 't',
    recordedAt: '2026-11-01T00:00:00Z',
    sourceName: 'Birch_April.xlsx',
    layout: { schemaId: 's.lines', fingerprint: { id: 'lay_clm_b', keys: ['a'] } },
  },
  {
    claimId: 'clm_c',
    text: 't',
    recordedAt: '2026-11-01T00:00:00Z',
    sourceName: 'Cedar_April.xlsx',
    layout: { schemaId: 's.lines', fingerprint: { id: 'lay_clm_c', keys: ['a'] } },
  },
  {
    claimId: 'clm_x',
    text: 't',
    recordedAt: '2026-11-01T00:00:00Z',
    sourceName: 'Unrelated.xlsx',
    layout: { schemaId: 'other.schema', fingerprint: { id: 'lay_clm_x', keys: ['a'] } },
  },
];
function api() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x');
    const path = url.pathname.replace(/^\/api/, '');
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    if (path === '/workspaces/w1/extensions/e1/value') return reply(200, { value: VALUE });
    if (path === '/workspaces/w1/understanding/layouts') return reply(200, { layouts: LAYOUTS });
    if (path.includes('/replay'))
      return reply(200, {
        replay: {
          schemaId: 's.lines',
          safe: true,
          applies: 2,
          agrees: ['a', 'b'],
          conflicts: [],
          overrides: [],
          covers: [],
          alsoPlaces: ['q2', 'q3'],
        },
      });
    return reply(404, { error: { code: 'NOT_FOUND', message: 'no' } });
  };
  return { fetch, calls };
}

describe('what XO learned', () => {
  it('says how each document was decided, lists every answer kept, marks corrected knowledge, and labels the estimate', async () => {
    const a = api();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <LearningPanel workspaceId="w1" extensionId="e1" schemaIds={['s.lines']} refresh={0} />
      </SessionProvider>,
    );
    expect(
      await screen.findByRole('img', { name: /How the documents were decided: 3 by what XO learned, 1 by a rule, 10 by a person/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('4 of 14')).toBeInTheDocument();
    expect(screen.getByText('2 waiting now')).toBeInTheDocument();
    expect(screen.getByText('nothing sent to a model')).toBeInTheDocument();
    // month by month: the person's share falls as answers are kept
    expect(screen.getByText(/10 documents, 9 asked/)).toBeInTheDocument();
    expect(screen.getByText(/4 documents, 1 asked/)).toBeInTheDocument();
    // every answer kept for this workflow's documents, used or not; another workflow's is not listed
    const kept = within(screen.getByRole('table', { name: 'Answers XO keeps' }));
    expect(await kept.findByText('Layout of Alder_April.xlsx')).toBeInTheDocument();
    expect(kept.getByText('Layout of Cedar_April.xlsx')).toBeInTheDocument();
    expect(kept.queryByText('Layout of Unrelated.xlsx')).toBeNull();
    expect(kept.getByText('Needs review')).toBeInTheDocument();
    expect(kept.getByText('Not used yet')).toBeInTheDocument();
    // the comparison is an estimate, with its assumptions
    expect(screen.getByText('How this is estimated')).toBeInTheDocument();
    expect(screen.getByText(/No model prices are set/)).toBeInTheDocument();
  });

  it('under a question, says what confirming XO’s first choice would do on this workflow’s own documents', async () => {
    const a = api();
    render(
      <SessionProvider apiKey="k" fetchImpl={a.fetch} onSignOut={() => undefined}>
        <ReplayLine workspaceId="w1" extensionId="e1" sourceId="q1" schemaId="s.lines" />
      </SessionProvider>,
    );
    expect(
      await screen.findByText(/also places 2 waiting documents, and agrees with all 2 documents of this layout placed before/),
    ).toBeInTheDocument();
  });
});
