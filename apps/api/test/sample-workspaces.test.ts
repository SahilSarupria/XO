/**
 * P-6 — sample workspaces: the website's "try it with a sample workspace" entry. A member opens a sample; it is a workspace of
 * the organization with its made-up documents as sources, labelled as a sample everywhere it appears.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { SAMPLES_DIR, loadSamples } from '../src/samples/sample-routes.js';

test('P-6: the shipped samples are three industries, every file is named and marked as made up', async () => {
  const samples = await loadSamples();
  assert.deepEqual(
    samples.map((s) => s.id),
    ['payments', 'freight', 'certificates'],
  );
  assert.equal(new Set(samples.map((s) => s.industry)).size, 3);
  for (const s of samples) {
    assert.match(s.name, /^Sample: /);
    assert.deepEqual((await readdir(join(SAMPLES_DIR, s.id))).sort(), [...s.files].sort(), `${s.id}: index lists exactly the files`);
    for (const f of s.files) {
      assert.match(f, /^Sample - /);
      const text = await readFile(join(SAMPLES_DIR, s.id, f), 'utf8');
      if (f.endsWith('.md')) assert.match(text, /Sample data: (everything in this file|this certificate) is made up/, f);
      assert.doesNotMatch(text, /@(?!example\.com)[a-z0-9-]+\.[a-z]/i, `${f}: only example.com addresses`);
    }
  }
});

test('P-6: a member opens a sample as a workspace of the organization; a stranger cannot; an unknown sample is refused', async () => {
  await withTempDir('xo-p6-sample-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const listed = await server.request('GET', '/samples');
      assert.equal(listed.status, 200);
      assert.equal(listed.json<{ samples: unknown[] }>().samples.length, 3);
      const orgId = (await server.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;

      const opened = await server.request('POST', `/organizations/${orgId}/sample-workspaces`, { sample: 'payments' });
      assert.equal(opened.status, 201, opened.bodyText);
      const body = opened.json<{
        workspace: { workspaceId: string; name: string; sample: string; orgId: string };
        sources: { sourceId: string; filename: string }[];
      }>();
      assert.equal(body.workspace.name, 'Sample: Payments desk');
      assert.equal(body.workspace.sample, 'payments');
      assert.equal(body.workspace.orgId, orgId);
      assert.equal(body.sources.length, 3);

      const ws = body.workspace.workspaceId;
      const sources = (await server.request('GET', `/workspaces/${ws}/sources`)).json<{
        sources: { originalFilename: string; origin?: { kind: string; sample?: string } }[];
      }>().sources;
      assert.equal(sources.length, 3);
      for (const s of sources) {
        assert.deepEqual(s.origin, { kind: 'sample', sample: 'payments' });
        assert.match(s.originalFilename, /^Sample - /);
      }
      assert.equal((await server.request('GET', `/workspaces/${ws}`)).json<{ sample?: string }>().sample, 'payments');
      const orgWs = (await server.request('GET', `/organizations/${orgId}/workspaces`)).json<{ workspaces: { workspaceId: string }[] }>();
      assert.ok(orgWs.workspaces.some((w) => w.workspaceId === ws));

      const unknown = await server.request('POST', `/organizations/${orgId}/sample-workspaces`, { sample: 'casino' });
      assert.equal(unknown.status, 400);
      assert.match(unknown.bodyText, /payments, freight, certificates/);

      const stranger = TestServer.authHeader((await server.issueAdditionalIdentity('stranger')).apiKey);
      assert.equal(
        (await server.request('POST', `/organizations/${orgId}/sample-workspaces`, { sample: 'freight' }, stranger)).status,
        404,
      );

      // a body field cannot make an ordinary workspace look like a sample
      const plain = await server.request('POST', '/workspaces', { name: 'Real', sample: 'payments' });
      assert.equal(plain.json<{ sample?: string }>().sample, undefined);
    } finally {
      await server.stop();
    }
  });
});

test('P-6: sample documents count against the plan, so a full plan refuses the sample with the plain quota message', async () => {
  await withTempDir('xo-p6-sample-quota-', async (dir) => {
    const plans = join(dir, 'plans.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      plans,
      JSON.stringify({
        schema: 'xo.plans.v1',
        default: 'tiny',
        plans: {
          tiny: {
            name: 'Tiny',
            price: null,
            limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: 300, connectedSources: null, members: null },
          },
        },
      }),
    );
    const server = await TestServer.start({ workspaceDataDir: dir, env: { XO_PLANS_FILE: plans } });
    try {
      const orgId = (await server.request('POST', '/organizations', { name: 'Small' })).json<{ orgId: string }>().orgId;
      const r = await server.request('POST', `/organizations/${orgId}/sample-workspaces`, { sample: 'payments' });
      assert.equal(r.status, 402, r.bodyText);
      assert.match(r.bodyText, /XO_QUOTA_EXCEEDED/);
    } finally {
      await server.stop();
    }
  });
});
