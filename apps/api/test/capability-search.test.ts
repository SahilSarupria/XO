/**
 * X19 — searching the library by what an XO can do, through the API: "an expert in acquisitions" returns the XOs built for it,
 * ranked by relevance × trust × fit, each with why; an unrelated XO is not returned, a name still finds its XO, and an XO signed
 * by its author and a reviewer under this workspace's keys ranks above an equally relevant unsigned one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { ManifestBuilder, packBundle, PackageSigner, type PackageBundle } from '@xo/package-sdk';
import { TestServer } from './test-helpers.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
function bundle(
  name: string,
  domain: string,
  scope: string[],
  tree: string,
  nodes: string[],
  capability: { id: string; name: string; description: string },
): PackageBundle {
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version: '1.0.0', creatorDid: 'did:xo:author' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['decision_trees', 'knowledge_graph'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain, description: `${name} for testing`, scope, limitations: ['a test package'] })
    .setCapabilities([
      {
        ...capability,
        providerCompatibility: ['generic'],
        requiredComponents: ['decision_trees'],
        estimatedCost: { currency: 'USD', amount: 0.01 },
        estimatedLatencyMs: 100,
        confidence: { score: 0.8, basis: 'self_reported' },
      },
    ])
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: 'decide',
            description: tree,
            inputs: [{ name: 'score', type: 'number', description: 'the score' }],
            start: 's',
            nodes: {
              s: { type: 'branch', test: 'score >= 5', then: 'yes', else: 'no', rule: 'R1' },
              yes: { type: 'leaf', output: { ok: true } },
              no: { type: 'leaf', output: { ok: false } },
            },
          },
        ],
      }),
      required: true,
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({ nodes: nodes.map((label, i) => ({ id: `K${i}`, label, text: label })), edges: [] }),
      required: false,
    })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [], for: name }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}
const keyPair = () => {
  const p = generateKeyPairSync('ed25519');
  return {
    pub: p.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    priv: p.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
};

test('X19: "an expert in acquisitions" returns the XOs built for it, ranked by relevance, trust and fit, each with why', async () => {
  const server = await TestServer.start();
  try {
    const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
    const base = `/workspaces/${ws}`;
    const author = keyPair();
    const reviewer = keyPair();
    assert.equal(
      (await server.request('POST', `${base}/signing-keys`, { signerDid: 'did:xo:author', publicKeyPem: author.pub })).status,
      201,
    );
    assert.equal(
      (await server.request('POST', `${base}/signing-keys`, { signerDid: 'did:xo:reviewer', publicKeyPem: reviewer.pub })).status,
      201,
    );
    const publish = async (b: PackageBundle) => {
      const res = await server.request('POST', `${base}/registry/packages`, Buffer.from(await packBundle(b)));
      assert.equal(res.status, 201, res.bodyText);
      return res.json<{ id: string }>().id;
    };
    const sign = (b: PackageBundle): PackageBundle => {
      const signer = new PackageSigner();
      const entries = [
        signer.sign(b.manifest, 'did:xo:author', 'creator', author.priv, author.pub),
        signer.sign(b.manifest, 'did:xo:reviewer', 'reviewer', reviewer.priv, reviewer.pub),
      ].map((e) => ({ signerDid: e.signerDid, role: e.role, signature: e.signature }));
      return { ...b, manifest: { ...b.manifest, signatures: entries } };
    };
    const deal = (name: string) =>
      bundle(
        name,
        'mergers and acquisitions',
        ['due diligence'],
        'Decide whether an acquisition must be notified to the competition authority',
        ['Merger control', 'Earn-out'],
        {
          id: 'acquisition_review',
          name: 'Acquisition review',
          description: 'Reviews a company before it is bought',
        },
      );
    const signedDesk = await publish(sign(deal('deal-desk')));
    const unsignedDesk = await publish(deal('deal-desk-copy'));
    const contracts = await publish(
      bundle('contract-review', 'contracts', ['commercial contracts'], 'Decide whether a clause needs a lawyer', ['Change of control'], {
        id: 'clause_review',
        name: 'Clause review',
        description: 'Flags clauses an acquisition would trigger',
      }),
    );
    await publish(
      bundle('motor-renewals', 'insurance', ['motor renewals'], 'Decide whether a policy renews', ['Renewal window'], {
        id: 'renewal',
        name: 'Renewal quote',
        description: 'Decides whether a policy is renewed',
      }),
    );

    interface Item {
      id: string;
      name: string;
      search?: {
        score: number;
        relevance: number;
        trust: { score: number; because: string[] };
        fit: { score: number; because: string[] };
        matched: { term: string; field: string }[];
      };
    }
    const found = (await server.request('GET', `${base}/library?q=${encodeURIComponent('An expert in acquisitions')}`)).json<{
      items: Item[];
      search: { terms: string[] };
    }>();
    assert.deepEqual(found.search.terms, ['acquisition']);
    assert.deepEqual(
      found.items.map((i) => i.id),
      [signedDesk, unsignedDesk, contracts],
      'the unrelated XO is not returned; the signed desk first',
    );
    const [top, copy] = found.items;
    assert.equal(top!.search!.relevance, copy!.search!.relevance, 'equally relevant');
    assert.ok(top!.search!.trust.score > copy!.search!.trust.score);
    assert.match(top!.search!.trust.because.join(' '), /signed by its author and a different reviewer/);
    assert.match(copy!.search!.trust.because.join(' '), /not signed/);
    assert.match(top!.search!.fit.because.join(' '), /no model is selected for this workspace/);
    assert.deepEqual(
      top!.search!.matched.map((m) => [m.term, m.field]),
      [['acquisition', 'domain']],
    );

    // a name still finds its XO; a query that names nothing finds nothing
    const byName = (await server.request('GET', `${base}/library?q=motor-renewals`)).json<{ items: Item[] }>();
    assert.deepEqual(
      byName.items.map((i) => i.name),
      ['motor-renewals'],
    );
    assert.deepEqual(
      (await server.request('GET', `${base}/library?q=${encodeURIComponent('please help me')}`)).json<{ items: Item[] }>().items,
      [],
    );
  } finally {
    await server.stop();
  }
});
