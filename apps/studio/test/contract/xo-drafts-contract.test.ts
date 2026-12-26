// @vitest-environment node
/**
 * X1 CONTRACT: Studio's client, wire parsers and in-browser signing against the REAL API. A key made by the browser's own
 * cryptography (here Node's, the same Web Cryptography API) is accepted by the workspace, and its signatures verify on the server:
 * author and reviewer sign, the XO is published and installed under an author-and-reviewer policy.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { XoClient, type Result } from '../../src/platform/client';
import { configureDeviceSigning, keyIdFor, makeDeviceKey, memoryVault, signWithDeviceKey } from '../../src/platform/deviceSigning';
import type { DraftContent } from '../../src/platform/wire-drafts';
import { startRealApi, type RealApi } from '../realApi';

const must = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`expected ok, got ${r.problem.kind} (${r.problem.status}): ${r.problem.message}`);
  return r.value;
};

let api: RealApi;
let owner: XoClient;
let reviewer: XoClient;
let ws: string;

beforeAll(async () => {
  api = await startRealApi();
  owner = new XoClient({ apiKey: await api.issue('owner'), baseUrl: api.base });
  reviewer = new XoClient({ apiKey: await api.issue('rev-1'), baseUrl: api.base });
  ws = must(await owner.createWorkspace('Desk', { kind: 'team', region: 'in-mumbai' })).workspaceId;
  must(await owner.addMember(ws, { identityId: 'rev-1', role: 'reviewer', displayName: 'Ravi' }));
  configureDeviceSigning({ subtle: webcrypto.subtle as unknown as SubtleCrypto });
});
afterAll(async () => api.stop());

const content = (c: DraftContent): DraftContent => ({
  ...c,
  identity: {
    ...c.identity,
    domain: 'customer service',
    description: 'Pays small refunds at once',
    scope: ['refunds'],
    limitations: ['not damaged goods'],
  },
  knowledge: [{ id: 'K1', label: 'Large refunds', text: 'Over 10,000 a person looks.', source: 'policy §4' }],
  tree: {
    ...c.tree,
    inputs: [
      { name: 'amount', type: 'number', description: 'the refund asked for' },
      { name: 'receipt', type: 'boolean', description: 'there is a receipt' },
    ],
  },
  safety: [
    { id: 'S1', when: "outcome == 'approved' && receipt == false", action: 'block', message: 'no refund without a receipt' },
    { id: 'S2', when: "outcome == 'approved' && amount > 5000", action: 'warn', message: 'a large refund' },
  ],
  examples: [
    { id: 'E1', input: { amount: 200, receipt: true }, expected: 'approved' },
    { id: 'E2', input: { amount: 20000, receipt: true }, expected: 'needs a person' },
    { id: 'E3', input: { amount: 9000, receipt: true }, expected: 'approved' },
    { id: 'E4', input: { amount: 10001, receipt: false }, expected: 'needs a person' },
    { id: 'E5', input: { receipt: true }, expected: 'not decided' },
  ],
});

describe('X1: an XO written in Studio, end to end against the real API', () => {
  it('creates, saves, previews, signs (author and reviewer, keys made in the browser), publishes and installs', async () => {
    const made = must(await owner.createXoDraft(ws, { title: 'Refund desk' }));
    expect(made.draft.identity.name).toBe('refund_desk');
    expect(made.check.ready).toBe(false);
    const saved = must(await owner.saveXoDraft(ws, made.draft.draftId, made.draft.revision, content(made.draft)));
    expect(saved.check.problems).toEqual([]);
    expect(saved.check.examples.every((e) => e.passed)).toBe(true);
    expect(saved.check.words.steps['check_1']).toBe('amount is more than 10000');

    const stale = await owner.saveXoDraft(ws, made.draft.draftId, made.draft.revision, content(made.draft));
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.problem.status).toBe(412);

    const rows = must(await owner.previewXoDraft(ws, made.draft.draftId, 'amount,receipt\n100,yes\n6000,yes\n300,no'));
    expect(rows.map((r) => r.outcome)).toEqual(['approved', 'approved', 'approved']);
    expect(rows[1]!.warned.map((w) => w.rule)).toEqual(['S2']);
    expect(rows[2]!.blocked.map((w) => w.rule)).toEqual(['S1']);

    // the author's key, made by Web Cryptography, registered, used
    configureDeviceSigning({ vault: memoryVault() });
    const sg = must(await owner.xoDraftSigning(ws, made.draft.draftId));
    const authorKey = keyIdFor(api.base, sg.you.signerDid);
    must(await owner.registerSigningKey(ws, (await makeDeviceKey(authorKey)).publicKeyPem));
    const signed = must(
      await owner.signXoDraft(ws, made.draft.draftId, {
        role: 'creator',
        packageId: sg.packageId!,
        signature: await signWithDeviceKey(authorKey, sg.signable!),
      }),
    );
    expect(signed.draft.signatures.map((s) => s.role)).toEqual(['creator']);

    // the reviewer, in their own browser
    configureDeviceSigning({ vault: memoryVault() });
    const rsg = must(await reviewer.xoDraftSigning(ws, made.draft.draftId));
    expect(rsg.you.canSignAs).toEqual(['reviewer']);
    const reviewerKey = keyIdFor(api.base, rsg.you.signerDid);
    must(await reviewer.registerSigningKey(ws, (await makeDeviceKey(reviewerKey)).publicKeyPem));
    must(
      await reviewer.signXoDraft(ws, made.draft.draftId, {
        role: 'reviewer',
        packageId: rsg.packageId!,
        signature: await signWithDeviceKey(reviewerKey, rsg.signable!),
      }),
    );
    const published = await reviewer.publishXoDraft(ws, made.draft.draftId);
    expect(published.ok).toBe(false);
    if (!published.ok) expect(published.problem.kind).toBe('forbidden');

    const settings = must(await owner.getSettings(ws));
    must(await owner.updateSettings(ws, { expectedRevision: settings.settings.revision, trust: { requireAuthorAndReviewer: true } }));
    const pub = must(await owner.publishXoDraft(ws, made.draft.draftId));
    expect(pub.packageId).toBe(sg.packageId);
    expect(pub.draft.published?.version).toBe('0.1.0');
    must(await owner.installPackage(ws, pub.packageId));

    const list = must(await owner.listXoDrafts(ws));
    expect(list.map((d) => [d.title, d.ready, d.signed, d.published?.version])).toEqual([
      ['Refund desk', true, { author: true, reviewer: true }, '0.1.0'],
    ]);
    const keys = must(await owner.signingKeys(ws));
    expect(keys.map((k) => k.signerDid).sort()).toEqual(['did:xo:owner', 'did:xo:rev-1']);

    const fromStarter = must(await owner.createXoDraft(ws, { from: { starter: 'insurance-broking/motor_renewal_desk' } }));
    expect(fromStarter.check.ready).toBe(true);
    must(await owner.deleteXoDraft(ws, fromStarter.draft.draftId));
  });
});
