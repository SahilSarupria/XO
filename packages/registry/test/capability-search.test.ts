import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { XoManifest, XoMetadata } from '@xo/types';
import { rankByCapability, profileOf, queryTerms, stem, type SearchCandidate } from '../src/search/index.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
const manifest = (name: string, capabilities: { id: string; name: string; description: string }[]) =>
  ({ name, version: '1.0.0', creatorDid: `did:xo:${name}`, capabilities }) as unknown as XoManifest;
const meta = (domain: string, scope: string[], description: string): XoMetadata => ({ domain, scope, description, limitations: [] });

function dealDesk(name: string) {
  return profileOf(
    manifest(name, [
      { id: 'acquisition_due_diligence', name: 'Acquisition due diligence', description: 'Reviews a target company before it is bought' },
    ]),
    meta('mergers and acquisitions', ['due diligence', 'deal structuring'], 'Helps a deal team.'),
    [
      {
        kind: 'decision_trees',
        data: enc({
          trees: [{ id: 'merger_filing', description: 'Decide whether an acquisition must be notified to a competition authority' }],
        }),
      },
      {
        kind: 'knowledge_graph',
        data: enc({
          nodes: [
            { id: 'K1', label: 'Merger control' },
            { id: 'K2', label: 'Earn-out' },
          ],
        }),
      },
      {
        kind: 'benchmark_suite',
        data: enc({
          items: [
            { id: 'B1', category: 'due diligence' },
            { id: 'B2', category: 'merger filing' },
          ],
        }),
      },
    ],
  );
}
const candidate = (id: string, profile: SearchCandidate['profile'], trust = 1, fit = 1): SearchCandidate => ({
  id,
  profile,
  trust: { score: trust, because: [trust === 1 ? 'signed by its author and a reviewer' : 'no signatures'] },
  fit: { score: fit, because: [fit === 1 ? 'your model is given all of it' : 'your model is given part of it'] },
});

const registry: SearchCandidate[] = [
  candidate('deal-desk', dealDesk('deal-desk')),
  candidate('deal-desk-unsigned', dealDesk('deal-desk-unsigned'), 0.4),
  candidate('deal-desk-other-model', dealDesk('deal-desk-other-model'), 1, 0.8),
  candidate(
    'contract-review',
    profileOf(
      manifest('contract-review', [
        { id: 'clause_review', name: 'Contract clause review', description: 'Flags change-of-control clauses triggered by an acquisition' },
      ]),
      meta('contracts', ['commercial contracts'], 'Reads contracts.'),
    ),
  ),
  candidate(
    'stuffed',
    profileOf(
      manifest('stuffed', [{ id: 'social_posts', name: 'Social media posts', description: 'Writes posts for a brand' }]),
      meta('marketing', ['social media'], `${'acquisitions mergers acquisitions expert '.repeat(50)}`),
    ),
  ),
  candidate(
    'renewals',
    profileOf(
      manifest('renewals', [{ id: 'renewal_quote', name: 'Renewal quote', description: 'Decides whether a policy renews' }]),
      meta('insurance', ['motor renewals'], 'Renews policies.'),
    ),
  ),
];

test('X19: "an expert in acquisitions" returns the XOs that can do it, ranked by relevance, trust and fit with the host model', () => {
  const ranked = rankByCapability('I need an expert in acquisitions', registry);
  // relevance × trust × fit: the fully trusted, fully usable deal desk first; a deal desk the host model gets only part of next;
  // one only touching on acquisitions after it; the unsigned deal desk below that; the keyword-stuffed one last
  assert.deepEqual(
    ranked.map((r) => r.id),
    ['deal-desk', 'deal-desk-other-model', 'contract-review', 'deal-desk-unsigned', 'stuffed'],
    JSON.stringify(ranked.map((r) => [r.id, r.relevance, r.score])),
  );
  assert.ok(!ranked.some((r) => r.id === 'renewals'), 'an unrelated XO is not returned');
  const top = ranked[0]!;
  assert.equal(top.score, top.relevance * top.trust.score * top.fit.score);
  // the three deal desks are equally relevant: trust and fit order them
  for (const id of ['deal-desk-other-model', 'deal-desk-unsigned']) assert.equal(ranked.find((r) => r.id === id)!.relevance, top.relevance);
  assert.ok(ranked.find((r) => r.id === 'contract-review')!.relevance < top.relevance);
  assert.equal(top.matched[0]!.term, 'acquisition');
  assert.equal(top.matched[0]!.field, 'domain');
});

test('X19: repeating words in a description cannot lift an XO past one whose structure does the work', () => {
  const ranked = rankByCapability('mergers and acquisitions', registry);
  const stuffed = ranked.find((r) => r.id === 'stuffed')!;
  const desk = ranked.find((r) => r.id === 'deal-desk')!;
  assert.ok(stuffed.relevance <= 0.2, `description alone carries at most a fifth (${stuffed.relevance})`);
  assert.ok(desk.relevance > 3 * stuffed.relevance);
  assert.ok(ranked.indexOf(stuffed) > ranked.indexOf(ranked.find((r) => r.id === 'contract-review')!));
  // a phrase repeated in a list counts once
  const repeated = rankByCapability('due diligence', [
    candidate('once', profileOf(manifest('once', []), meta('law', ['due diligence'], ''))),
    candidate('many', profileOf(manifest('many', []), meta('law', Array(40).fill('due diligence') as string[], ''))),
  ]);
  assert.equal(repeated[0]!.relevance, repeated[1]!.relevance);
});

test('X19: an XO is found by its name or its author, and words are matched by their stem', () => {
  const byName = rankByCapability('contract-review', registry);
  assert.equal(byName[0]!.id, 'contract-review');
  assert.equal(byName[0]!.byName, true);
  assert.equal(rankByCapability('did:xo:renewals', registry)[0]!.id, 'renewals');
  assert.deepEqual(queryTerms('Someone who knows the policies'), ['policy']);
  assert.equal(stem('acquisitions'), 'acquisition');
  assert.equal(stem('renewing'), 'renew');
  assert.deepEqual(rankByCapability('help me please', registry), [], 'a query that names nothing finds nothing');
  assert.equal(rankByCapability('acquisitions', registry, { limit: 2 }).length, 2);
});
