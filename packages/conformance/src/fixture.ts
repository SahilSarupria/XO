/** A small, valid XO package the suites load, tamper with and publish: a decision tree, knowledge, a safety rule and a suite. */
import { ManifestBuilder, packBundle, type PackageBundle } from '@xo/package-sdk';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

export interface FixtureOptions {
  readonly name?: string;
  readonly version?: string;
  /** Changes the content (and so the Merkle root) without changing the name or version. */
  readonly variant?: string;
}

export function fixtureBundle(o: FixtureOptions = {}): PackageBundle {
  const built = ManifestBuilder.create()
    .setIdentity({
      formatVersion: '1.0',
      name: o.name ?? 'xo-conformance-probe',
      version: o.version ?? '1.0.0',
      creatorDid: 'did:xo:conformance',
    })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['knowledge_graph', 'decision_trees', 'safety_rules'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({
      domain: 'conformance',
      description: 'A probe package for the XO conformance suites',
      scope: ['conformance'],
      limitations: ['not for use'],
    })
    .addComponent({
      kind: 'knowledge_graph',
      path: 'knowledge/graph.json',
      data: enc({
        nodes: [
          { id: 'K1', label: 'Threshold', text: `A score of five or more passes${o.variant !== undefined ? ` (${o.variant})` : ''}.` },
        ],
        edges: [],
      }),
      required: true,
    })
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: 'decide_pass',
            description: 'Decide whether a score passes',
            inputs: [{ name: 'score', type: 'number', description: 'the score' }],
            start: 's',
            nodes: {
              s: { type: 'branch', test: 'score >= 5', then: 'yes', else: 'no', rule: 'R1' },
              yes: { type: 'leaf', output: { pass: true } },
              no: { type: 'leaf', output: { pass: false } },
            },
          },
        ],
      }),
      required: true,
    })
    .addComponent({
      kind: 'safety_rules',
      path: 'safety/rules.json',
      data: enc({
        rules: [{ id: 'S1', applies_to: 'input', when: 'contains(input_text, "forbidden")', action: 'block', message: 'Forbidden input' }],
      }),
      required: true,
    })
    .addComponent({
      kind: 'benchmark_suite',
      path: 'evaluation/benchmark_suite.json',
      data: enc({
        suite: 'conformance-probe',
        items: [
          { id: 'T1', category: 'threshold', input: 'A score of 7.', expected: { pass: true } },
          { id: 'T2', category: 'threshold', input: 'A score of 2.', expected: { pass: false } },
        ],
      }),
      required: true,
    })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}

export async function fixtureArchive(o: FixtureOptions = {}): Promise<Uint8Array> {
  return packBundle(fixtureBundle(o));
}
