/**
 * X14 — the starter XOs: every folder reads as a starter, every decision is well formed, every benchmark case gives the answer the
 * desk expects (a missing fact leaves the case undecided), every leaf of every decision is reached by some case, no correct answer
 * trips a blocking safety rule, the package builds deterministically and verifies, and a workspace can add one to its registry,
 * install it, and is told plainly when its signing settings refuse an unsigned starter.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSafetyRules, evaluateTree, parseSafetyRules } from '@xo/capability-layer';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PackageSigner, PackageTrustPolicy, PackageValidator, PackageVerifier } from '@xo/package-sdk';
import { STARTERS_DIR, readStarter, starterBundle, starterCatalogue, type Starter } from '../src/library/starters.js';
import { TestServer } from './test-helpers.js';

const catalogue = starterCatalogue();
const all: Starter[] = catalogue.collections.flatMap((c) => [...c.starters]);

test('X14: every starter folder reads, and the first collection has its five starters', () => {
  assert.deepEqual(catalogue.problems, [], 'no starter folder is broken');
  assert.ok(all.length >= 5);
  const first = catalogue.collections[0]!;
  assert.equal(first.starters.length, 5);
  for (const s of all) {
    assert.ok(s.sources.length > 0, `${s.id} says where it was drafted from`);
    assert.ok(s.checklist.length >= 3, `${s.id} has a reviewer's checklist`);
    assert.ok(
      s.limitations.some((l) => /sign-off|signed off/i.test(l)) || s.review.signedOff,
      `${s.id} says it awaits sign-off until it is signed`,
    );
    assert.equal(s.review.signedOff, false, 'none is signed off yet: the professional review is the real-data step');
  }
});

for (const s of all) {
  test(`X14: ${s.id}: every benchmark case gives the expected answer, and every outcome is reached`, () => {
    const rules = parseSafetyRules(JSON.parse(new TextDecoder().decode(s.files.safety)));
    const leaves = new Set(
      Object.entries(s.decision.nodes)
        .filter(([, n]) => n.type === 'leaf')
        .map(([id]) => id),
    );
    const reached = new Set<string>();
    const categories = new Set(s.benchmark.map((c) => c.category));
    assert.ok(categories.has('missing information'), 'a case with a missing fact');
    assert.ok(categories.has('needs a person'), 'a case for a person');
    for (const c of s.benchmark) {
      const r = evaluateTree(s.decision, c.input);
      if (c.expected === 'not decided') {
        assert.equal(r.ok, false, `${c.id} is undecided`);
        assert.equal(!r.ok && r.error, 'missing_facts', `${c.id}: a missing fact, not a broken tree`);
        continue;
      }
      assert.ok(r.ok, `${c.id}: ${JSON.stringify(r)}`);
      assert.equal(r.output['outcome'], c.expected, `${c.id}: expected “${c.expected}”, got “${String(r.output['outcome'])}”`);
      assert.equal(typeof r.output['needs_person'], 'boolean', `${c.id}: says whether a person must look`);
      assert.equal(r.output['needs_person'], c.expected === 'needs a person', `${c.id}: needs_person agrees with the outcome`);
      reached.add(r.trace[r.trace.length - 1]!.node);
      const gate = evaluateSafetyRules(rules, { output: { ...c.input, ...r.output } });
      assert.ok(gate.allowed, `${c.id}: a correct answer is never blocked (${gate.violations.map((v) => v.message).join('; ')})`);
    }
    assert.deepEqual(
      [...leaves].filter((l) => !reached.has(l)),
      [],
      'every outcome of the decision is reached by a case',
    );
  });
}

test('X14: a blocking safety rule stops the answers it is written against', () => {
  const byName = new Map(all.map((s) => [s.name, s]));
  const rulesOf = (n: string) => parseSafetyRules(JSON.parse(new TextDecoder().decode(byName.get(n)!.files.safety)));
  const blocked = (n: string, output: Record<string, unknown>) => !evaluateSafetyRules(rulesOf(n), { output }).allowed;
  assert.ok(
    blocked('motor_renewal_desk', {
      outcome: 'ready to renew',
      days_to_expiry: -3,
      kyc_done: true,
      claims_this_year: 0,
      ncb_on_renewal: 25,
    }),
  );
  assert.ok(blocked('health_renewal_desk', { outcome: 'not renewable', kyc_done: true }));
  assert.ok(blocked('cashless_claim_triage', { outcome: 'claim approved', needs_person: false, policy_in_force: true }));
  assert.ok(blocked('kyc_proposal_check', { outcome: 'kyc complete', sanctions_match: true, politically_exposed: false }));
  assert.ok(blocked('brokerage_statement_check', { outcome: 'matched', brokerage_paid: 120, premium_excl_gst: 100, pan_on_record: true }));
  // a block rule that cannot be evaluated fails closed
  assert.ok(blocked('kyc_proposal_check', { outcome: 'kyc complete' }));
});

test('X14: each starter builds into a package that verifies, with the same id every time', () => {
  const validator = new PackageValidator({ trustPolicy: PackageTrustPolicy.development() });
  const ids = new Set<string>();
  for (const s of all) {
    const b = starterBundle(s);
    const report = validator.validateAll(b);
    assert.ok(report.valid, `${s.id}: ${JSON.stringify(report.issues.filter((i) => i.severity === 'error'))}`);
    assert.equal(b.manifest.name, s.name);
    const metadata = JSON.parse(new TextDecoder().decode(b.ancillary.metadataJson)) as {
      limitations: string[];
    };
    assert.ok(
      metadata.limitations.some((l) => /sign-off/.test(l)),
      'the package itself says it awaits sign-off',
    );
    const knowledge = JSON.parse(new TextDecoder().decode(b.components.find((c) => c.kind === 'knowledge_graph')!.data)) as {
      provenance?: { version?: string; sources?: unknown[] };
    };
    assert.equal(knowledge.provenance?.version, s.version, 'the package carries its provenance');
    ids.add(b.manifest.merkleRoot as string);
  }
  assert.equal(ids.size, all.length, 'every starter is its own package');
  const again = starterCatalogue('/nonexistent-folder-for-a-fresh-read');
  assert.equal(again.collections.length, 0, 'a missing folder is an empty catalogue, not a crash');
});

test('X14: a workspace lists the starters, adds one to its registry, installs it, and is refused plainly when it takes only signed XOs', async () => {
  const server = await TestServer.start();
  try {
    const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
    const base = `/workspaces/${ws}`;
    type Listed = {
      collections: {
        id: string;
        starters: {
          id: string;
          name: string;
          packageId: string;
          inRegistry: boolean;
          installed: boolean;
          checklist: string[];
          review: { status: string; signedOff: boolean };
        }[];
      }[];
      unavailable: unknown[];
    };
    const listed = await server.request('GET', `${base}/library/starters`);
    assert.equal(listed.status, 200, listed.bodyText);
    const l = listed.json<Listed>();
    assert.deepEqual(l.unavailable, []);
    const first = l.collections[0]!.starters[0]!;
    assert.equal(first.inRegistry, false);
    assert.equal(first.review.signedOff, false);
    assert.match(first.review.status, /awaiting professional sign-off/);
    assert.ok(first.checklist.length > 0);

    const [collection, name] = first.id.split('/');
    const added = await server.request('POST', `${base}/library/starters/${collection}/${name}`, {});
    assert.equal(added.status, 201, added.bodyText);
    const a = added.json<{ package: { id: string }; alreadyInRegistry: boolean; trust: unknown }>();
    assert.equal(a.package.id, first.packageId);
    assert.equal(a.alreadyInRegistry, false);
    const twice = await server.request('POST', `${base}/library/starters/${collection}/${name}`, {});
    assert.equal(twice.status, 200, 'adding it again is harmless');
    assert.equal(twice.json<{ alreadyInRegistry: boolean }>().alreadyInRegistry, true);

    const installed = await server.request('POST', `${base}/library/installs`, { packageId: a.package.id });
    assert.equal(installed.status, 201, installed.bodyText);
    const after = (await server.request('GET', `${base}/library/starters`)).json<Listed>().collections[0]!.starters[0]!;
    assert.equal(after.inRegistry, true);
    assert.equal(after.installed, true);

    // its decision is usable at once, through the ordinary decision catalogue
    const caps = await server.request('GET', `${base}/capabilities`);
    assert.equal(caps.status, 200, caps.bodyText);
    assert.ok(caps.bodyText.includes(`decisions.${name}__`), 'the installed starter offers its decision');

    assert.equal((await server.request('POST', `${base}/library/starters/${collection}/no_such_starter`, {})).status, 404);

    const rev = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>().revision;
    const put = await server.request('PUT', `${base}/settings`, { expectedRevision: rev, trust: { requireSignedPackages: true } });
    assert.equal(put.status, 200, put.bodyText);
    const second = l.collections[0]!.starters[1]!;
    const refused = await server.request('POST', `${base}/library/starters/${second.id}`, {});
    assert.equal(refused.status, 412, refused.bodyText);
    assert.match(refused.bodyText, /only signed XOs/);
    assert.match(refused.bodyText, /awaiting professional sign-off/);

    const audit = await server.request('GET', `${base}/audit/events`);
    assert.ok(audit.bodyText.includes('xo.published'), 'adding a starter is audited');
  } finally {
    await server.stop();
  }
});

test('X14: a starter signed by its author and a reviewer carries both signatures, and they verify; a broken folder is reported', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'xo-starter-'));
  try {
    const s = all[0]!;
    const dir = join(tmp, s.collection, s.name);
    cpSync(join(STARTERS_DIR, s.collection, s.name), dir, { recursive: true });
    const key = () => {
      const p = generateKeyPairSync('ed25519');
      return {
        pub: p.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
        priv: p.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
      };
    };
    const author = key();
    const reviewer = key();
    const manifest = starterBundle(readStarter(s.collection, dir, s.name)).manifest;
    const signer = new PackageSigner();
    const a = signer.sign(manifest, 'did:xo:author', 'creator', author.priv, author.pub);
    const r = signer.sign(manifest, 'did:xo:reviewer', 'reviewer', reviewer.priv, reviewer.pub);
    writeFileSync(
      join(dir, 'signatures.json'),
      JSON.stringify({ signatures: [a, r].map(({ signerDid, role, signature }) => ({ signerDid, role, signature })) }),
    );
    const signed = readStarter(s.collection, dir, s.name);
    assert.equal(signed.review.signedOff, true);
    const b = starterBundle(signed);
    assert.equal(b.manifest.merkleRoot, manifest.merkleRoot, 'signing does not change the package id');
    assert.equal(b.manifest.signatures?.length, 2);
    const keys: Record<string, string> = { 'did:xo:author': author.pub, 'did:xo:reviewer': reviewer.pub };
    assert.ok(new PackageVerifier().verifyAll(b.manifest, [], (did) => keys[did]).ok, 'both signatures verify');

    writeFileSync(
      join(dir, 'decisions.json'),
      JSON.stringify({ trees: [{ id: 'x', description: 'x', inputs: [], start: 'nowhere', nodes: {} }] }),
    );
    const broken = starterCatalogue(tmp);
    assert.equal(broken.collections.length, 0);
    assert.equal(broken.problems.length, 1);
    assert.match(broken.problems[0]!.why, /decisions\.json/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
