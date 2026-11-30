/**
 * G-4 — a learned correction changes the next run, and only once it is knowledge XO may execute: a person corrects a field after a
 * run, proposes it, a reviewer approves it, and XO's own `xo-run` pack interprets it. The next preview from the same source shows
 * the corrected value on the exact record it was made on, naming the claim, before anyone approves the send. A proposed claim, or
 * one no installed pack interprets, changes nothing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTempDir, type TestServer } from './test-helpers.js';
import { fakeGmail, newMailbox } from '../../../packages/connectors/test/mail-fakes.js';
import { CLIENTS, certificateWorkspace, type Preview } from './v1-fixtures.js';

type P = Preview & { itemsSource?: { learnedCorrections?: { item: number; field: string; claimId: string }[] } };

async function flow(withPack: boolean, fn: (x: Awaited<ReturnType<typeof setup>>) => Promise<void>): Promise<void> {
  await withTempDir('xo-learn-', async (dataDir) =>
    withTempDir('xo-learn-files-', async (folderRoot) => {
      const box = newMailbox();
      const gm = await fakeGmail(box);
      const x = await setup(dataDir, folderRoot, gm.baseUrl, withPack);
      try {
        await fn(x);
      } finally {
        await x.server.stop();
        await gm.close();
      }
    }),
  );
}

async function setup(dataDir: string, folderRoot: string, gmailUrl: string, withPack: boolean) {
  const w = await certificateWorkspace(dataDir, folderRoot, gmailUrl, {
    // an owner installs XO's own pack for what runs teach before the workflow is certified (the certificate pins it)
    beforeCertify: async (server: TestServer, ws: string) => {
      if (withPack) {
        const r = await server.request('POST', `/workspaces/${ws}/knowledge/packs`, { builtin: 'xo.run-learning' });
        assert.equal(r.status, 201, r.bodyText);
      }
    },
  });
  const items = { connectionId: w.connectionId, proposalId: w.pairing.proposalId };
  const preview = async (): Promise<P> => {
    const r = await w.server.request('POST', `${w.base}/previews`, { items, certificateId: w.cert.certificateId });
    assert.equal(r.status, 201, r.bodyText);
    return r.json<P>();
  };
  // one approved run, so there is something to correct
  const p = await preview();
  const approvalId = (await w.server.request('POST', `${w.base}/previews/${p.previewId}/approve`, { root: p.root }, w.reviewer)).json<P>()
    .approval!.approvalId;
  const run = (
    await w.server.request('POST', `${w.base}/runs`, { certificateId: w.cert.certificateId, batchApprovalId: approvalId })
  ).json<{ runId: string; state: string }>();
  assert.equal(run.state, 'completed');
  const runs = `${w.base}/runs/${run.runId}`;
  const correct = async () => {
    const c = await w.server.request('POST', `${runs}/corrections`, {
      item: 0,
      field: 'document_type',
      value: 'Renewal certificate (corrected)',
      reason: 'the sheet names the document type wrongly',
    });
    assert.equal(c.status, 201, c.bodyText);
    const obs = c.json<{ observation: { observationId: string } }>().observation.observationId;
    const cs = (await w.server.request('POST', `${runs}/learning-proposals`, { observationIds: [obs] })).json<{
      changeSet: { changeSetId: string };
    }>().changeSet;
    return cs.changeSetId;
  };
  const approve = async (changeSetId: string) =>
    w.server.request('POST', `/workspaces/${w.ws}/knowledge/change-sets/${changeSetId}/approve`, { reason: 'confirmed' }, w.reviewer);
  return { ...w, preview, correct, approve };
}

const typeOf = (p: P, i: number): unknown => {
  const args = p.items[i]!.actions[0]!.args as Record<string, unknown>;
  return JSON.stringify(args);
};

test('G-4: an approved correction, interpreted by the xo-run pack, changes the next preview on the exact record it was made on', async () => {
  await flow(true, async (x) => {
    const cs = await x.correct();
    // proposed, not approved: nothing changes
    const before = await x.preview();
    assert.equal(before.itemsSource?.learnedCorrections, undefined);
    assert.equal((await x.approve(cs)).status, 200);
    const after = await x.preview();
    assert.equal(after.itemsSource?.learnedCorrections?.length, 1, JSON.stringify(after.itemsSource));
    const applied = after.itemsSource!.learnedCorrections![0]!;
    assert.deepEqual([applied.item, applied.field], [0, 'document_type']);
    assert.match(applied.claimId, /^clm_/);
    // only that record changed; the others are as before
    for (let i = 1; i < CLIENTS.length; i++) assert.equal(typeOf(after, i), typeOf(before, i));
  });
});

test('G-4: without an installed pack to interpret it, an approved correction stays knowledge and changes nothing', async () => {
  await flow(false, async (x) => {
    assert.equal((await x.approve(await x.correct())).status, 200);
    assert.equal((await x.preview()).itemsSource?.learnedCorrections, undefined);
  });
});

test("G-4: an unknown built-in pack is refused, naming XO's own packs", async () => {
  await withTempDir('xo-learn-b-', async (dataDir) =>
    withTempDir('xo-learn-b-files-', async (folderRoot) => {
      const gm = await fakeGmail(newMailbox());
      await certificateWorkspace(dataDir, folderRoot, gm.baseUrl, {
        beforeCertify: async (server: TestServer, ws: string) => {
          const r = await server.request('POST', `/workspaces/${ws}/knowledge/packs`, { builtin: 'xo.nothing' });
          assert.equal(r.status, 400);
          assert.match(r.bodyText, /xo\.run-learning/);
        },
      }).then((w) => w.server.stop());
      await gm.close();
    }),
  );
});
