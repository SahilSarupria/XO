/**
 * X16 — a decision's facts derived from the columns a list has: a tree that needs "days until renewal" runs on a list with only a
 * renewal date, computed against the run's date (never the clock), and shown in the design.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import { TestServer, withTempDir } from './test-helpers.js';

const POLICIES =
  'Policy No,Holder,Claims Last Year,Renewal Date\n' +
  'P-1001,Asha Rao,0,2026-05-13\n' +
  'P-1002,Ben Ortiz,4,21/05/2026\n' +
  'P-1003,Chen Wei,1,30 Jul 2026\n' +
  'P-1004,Dina Shah,0,2026-04-28\n' +
  'P-1005,Eli Park,1,not known\n';

async function renewalDesk(): Promise<Buffer> {
  const trees = {
    trees: [
      {
        id: 'renewal_eligibility',
        description: 'Decide whether a policy is eligible for renewal',
        inputs: [
          { name: 'days_until_renewal', type: 'number', description: 'days until the policy renews' },
          { name: 'claims_last_year', type: 'number', description: 'claims made in the last year' },
        ],
        start: 'lapsed',
        nodes: {
          lapsed: { type: 'branch', test: 'days_until_renewal < 0', then: 'gone', else: 'window', rule: 'R0 lapsed' },
          window: { type: 'branch', test: 'days_until_renewal <= 30', then: 'claims', else: 'not_due', rule: 'R1 renewal window' },
          claims: { type: 'branch', test: 'claims_last_year <= 2', then: 'ok', else: 'refer', rule: 'R2 claims limit' },
          ok: { type: 'leaf', output: { eligible: true, reason: 'due, claims within the limit' } },
          refer: { type: 'leaf', output: { eligible: false, reason: 'too many claims' } },
          not_due: { type: 'leaf', output: { eligible: false, reason: 'not due yet' } },
          gone: { type: 'leaf', output: { eligible: false, reason: 'lapsed' } },
        },
      },
    ],
  };
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name: 'renewal_desk', version: '1.0.0', creatorDid: 'did:xo:test-creator' })
    .setCompatibility({
      modelFamilies: [{ family: 'claude', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain: 'renewals', description: 'Renewal eligibility', scope: ['renewals'], limitations: ['a test package'] })
    .addComponent({ kind: 'decision_trees', path: 'decisions/trees.json', data: enc(trees), required: true })
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return Buffer.from(await packBundle(built.value));
}

test('X16: a tree that needs "days until renewal" runs on a list with only a renewal date', async () => {
  await withTempDir('xo-x16-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      assert.equal((await server.request('POST', `${base}/sources?filename=policies.csv`, Buffer.from(POLICIES))).status, 201);
      const pkg = await server.request('POST', `${base}/registry/packages`, await renewalDesk());
      assert.equal(pkg.status, 201, pkg.bodyText);
      assert.equal((await server.request('POST', `${base}/library/installs`, { packageId: pkg.json<{ id: string }>().id })).status, 201);

      const made = await server.request('POST', `${base}/workflow-designs`, {
        goal: 'Check which policies are eligible for renewal and give me the list',
      });
      assert.equal(made.status, 201, made.bodyText);
      const d = made.json<{
        designs: {
          designId: string;
          digest: string;
          trace: { steps: string[]; evidence: string[]; capabilities?: { uses: { inputs: Record<string, unknown> }[] } };
        }[];
      }>().designs[0]!;
      assert.deepEqual(d.trace.capabilities?.uses[0]?.inputs, {
        days_until_renewal: { derived: { kind: 'days_until', column: 'Renewal Date' } },
        claims_last_year: { column: 'Claims Last Year' },
      });
      assert.ok(
        d.trace.evidence.some((e) => e.includes(`days_until_renewal computed as the days from the run's date to “Renewal Date”`)),
        'the design says how the fact is computed',
      );
      const wf = (
        await server.request('POST', `${base}/workflow-designs/${d.designId}/approve`, { digest: d.digest, acknowledgeWarnings: true })
      ).json<{ workflow: { workflowId: string } }>().workflow.workflowId;
      const W = `${base}/constructed-workflows/${wf}`;
      // the run's date, not the clock: the same run on the same list decides the same way any day it is repeated
      const run = (await server.request('POST', `${W}/runs`, { asOf: '2026-05-01' })).json<{ run: { runId: string; state: string } }>().run;
      assert.equal(run.state, 'completed');
      const files = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith(`capabilities/${run.runId}.json`));
      assert.equal(files.length, 1);
      const added = (JSON.parse(await readFile(join(dir, files[0]!), 'utf8')) as { added: Record<string, Record<string, string>> }).added;
      const rows = [0, 1, 2, 3, 4].map((k) => [added[String(k)]?.['Eligible'], added[String(k)]?.['Reason']]);
      assert.deepEqual(rows, [
        ['yes', 'due, claims within the limit'], // 12 days (ISO date)
        ['no', 'too many claims'], // 20 days (day-first numerals)
        ['no', 'not due yet'], // 90 days (“30 Jul 2026”)
        ['no', 'lapsed'], // -3 days
        ['', ''], // no date that can be read: not decided, and says so
      ]);
      assert.match(added['4']?.['Decided by'] ?? '', /not decided: days until renewal missing/);
    } finally {
      await server.stop();
    }
  });
});
