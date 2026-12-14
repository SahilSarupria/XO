/**
 * K12 — one knowledge port: every conversation and the Ask box answer from the same composite, and where XO Connect runs, it
 * includes what Connect learned from the organisation's connected systems, through the C6 adapter (@xo/intelligence-c6), authorized
 * per principal. A conflicted or single-source statement says so; a caller without a credential gets nothing from it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { establishAuthenticatedPrincipal } from '@xo/permissions';
import { defaultKnowledgePort } from '../src/routes/intelligence-routes.js';
import { withTempDir } from './test-helpers.js';

const statement = (ref: string, text: string, status: string, sources: number) => ({
  ref,
  kind: 'claim',
  status,
  text,
  evidence: Array.from({ length: sources }, (_, k) => ({ sourceId: `src_${k}abcdefghijklmnop`, observedAt: '2026-12-01T00:00:00Z' })),
});

test('K12: the chat’s knowledge includes connected systems through the C6 adapter, per principal', async () => {
  await withTempDir('xo-k12-', async (dir) => {
    const asked: { principal: string; query: string }[] = [];
    const connect = {
      searchKnowledge: async (principal: { id: string }, r: { query: unknown }) => {
        asked.push({ principal: principal.id, query: String(r.query) });
        return {
          ok: true as const,
          value: {
            data: {
              statements: [
                statement('st_1', 'Policy P-01 renews on 2027-03-31', 'known', 2),
                statement('st_2', 'The brokerage rate for P-02 is 12%', 'conflicted', 1),
              ],
            },
          },
        };
      },
    };
    const workspace = { workspaceId: 'ws_k12', identityId: 'u-1', name: 'K', createdAt: '2026-12-01T00:00:00Z' } as never;
    const port = defaultKnowledgePort(workspace, { dataRootDir: dir } as never, connect as never);
    const cred = establishAuthenticatedPrincipal({ kind: 'human', id: 'u-1' });
    assert.ok(cred.ok);
    const r = await port.retrieve({
      principal: { identityId: 'u-1', authenticated: cred.value } as never,
      query: 'renewal P-01',
      limit: 10,
    });
    assert.equal(r.status, 'ok');
    if (r.status !== 'ok') return;
    const texts = r.evidence.map((e) => e.excerpt);
    assert.ok(texts.includes('Policy P-01 renews on 2027-03-31 (2 sources)'), texts.join(' | '));
    assert.ok(texts.some((t) => /^CONFLICTED — the sources disagree and a person must decide: .*\(single source\)$/.test(t)));
    assert.deepEqual(asked, [{ principal: 'u-1', query: 'renewal P-01' }], 'Connect is asked as the caller, never as a service');

    // without a credential (or with someone else's) nothing is asked of Connect, and the answer says that part was not searched
    asked.length = 0;
    const other = establishAuthenticatedPrincipal({ kind: 'human', id: 'u-2' });
    assert.ok(other.ok);
    const r2 = await port.retrieve({ principal: { identityId: 'u-1', authenticated: other.value } as never, query: 'renewal', limit: 10 });
    assert.equal(asked.length, 0);
    assert.equal(r2.status, 'ok');
    if (r2.status === 'ok') assert.deepEqual(r2.unsearchedSources, ['connected systems']);

    // without Connect, the same port as before (no part for connected systems)
    const plain = defaultKnowledgePort(workspace, { dataRootDir: dir } as never);
    const r3 = await plain.retrieve({ principal: { identityId: 'u-1', authenticated: cred.value } as never, query: 'renewal', limit: 10 });
    assert.equal(r3.status, 'ok');
    if (r3.status === 'ok') assert.equal(r3.unsearchedSources, undefined);
  });
});
