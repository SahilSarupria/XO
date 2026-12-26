/**
 * X1 — an expert writes an XO in Studio's API: one tree, two safety rules, five worked examples; previews it on rows; signs it as
 * its author and has a reviewer sign, each with their own key; publishes it; and the workspace installs it under an
 * author-and-reviewer policy. No command line, no file on disk.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as nodeSign } from 'node:crypto';
import { TestServer, withTempDir } from './test-helpers.js';

const keyPair = () => {
  const p = generateKeyPairSync('ed25519');
  return { pub: p.publicKey.export({ type: 'spki', format: 'pem' }).toString(), priv: p.privateKey };
};
const signB64 = (b64: string, priv: ReturnType<typeof keyPair>['priv']) =>
  nodeSign(null, Buffer.from(b64, 'base64'), priv).toString('base64');

const DID = 'did:xo:test-identity';

/** What the expert writes: a refund desk. */
const content = (over: Record<string, unknown> = {}) => ({
  identity: {
    name: 'refund_desk',
    version: '1.0.0',
    title: 'Refund desk',
    domain: 'customer service',
    description: 'Decides whether a refund is paid at once, needs a person, or is refused',
    scope: ['refunds asked for within a year of purchase'],
    limitations: ['does not decide on damaged goods: a person does'],
    creatorDid: DID,
    sources: [{ title: 'the refund policy, as the desk applies it' }],
  },
  knowledge: [
    { id: 'K1', label: 'Return window', text: 'A refund is paid only within 30 days of purchase.', source: 'refund policy §2' },
    { id: 'K2', label: 'Large refunds', text: 'A refund over 5,000 is looked at by a person.', source: 'refund policy §4' },
  ],
  tree: {
    id: 'refund',
    description: 'Is this refund paid, looked at, or refused?',
    inputs: [
      { name: 'days_since_purchase', type: 'number', description: 'days since the purchase' },
      { name: 'amount', type: 'number', description: 'the refund asked for' },
      { name: 'receipt', type: 'boolean', description: 'whether there is a receipt' },
    ],
    start: 'window',
    nodes: {
      window: { type: 'branch', test: 'days_since_purchase <= 30', then: 'size', else: 'refused', rule: 'K1' },
      size: { type: 'branch', test: 'amount > 5000', then: 'person', else: 'paid', rule: 'K2' },
      paid: { type: 'leaf', output: { outcome: 'pay now', needs_person: false } },
      person: { type: 'leaf', output: { outcome: 'needs a person', needs_person: true } },
      refused: { type: 'leaf', output: { outcome: 'refused', needs_person: false } },
    },
  },
  safety: [
    { id: 'S1', when: "outcome == 'pay now' && receipt == false", action: 'block', message: 'no refund is paid without a receipt' },
    { id: 'S2', when: "outcome == 'pay now' && amount > 2000", action: 'warn', message: 'a large refund paid at once: check the card' },
  ],
  examples: [
    {
      id: 'E1',
      input: { days_since_purchase: 3, amount: 500, receipt: true },
      expected: 'pay now',
      explanation: 'inside 30 days (K1), small (K2)',
    },
    { id: 'E2', input: { days_since_purchase: 12, amount: 9000, receipt: true }, expected: 'needs a person' },
    { id: 'E3', input: { days_since_purchase: 45, amount: 200, receipt: true }, expected: 'refused' },
    {
      id: 'E4',
      input: { days_since_purchase: 30, amount: 5000, receipt: true },
      expected: 'pay now',
      explanation: 'the 30th day is inside; exactly 5,000 is not over it',
    },
    { id: 'E5', input: { days_since_purchase: 31, amount: 9000, receipt: true }, expected: 'refused' },
  ],
  ...over,
});

interface Detail {
  draft: { draftId: string; revision: number; signatures: { role: string; signerDid: string }[] };
  check: {
    ready: boolean;
    packageId?: string;
    problems: { where: string; message: string }[];
    examples: { id: string; passed: boolean; why?: string }[];
    words: { steps: Record<string, string>; safety: Record<string, string> };
  };
}

test('X1: write, preview, sign by author and reviewer, publish and install an XO, with no command line', async () => {
  await withTempDir('xo-drafts-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;

      // a blank draft opens on something that runs, and says what it still needs
      const made = await server.request('POST', `${base}/xo-drafts`, { title: 'Refund desk' });
      assert.equal(made.status, 201, made.bodyText);
      const blank = made.json<Detail>();
      const id = blank.draft.draftId;
      assert.equal(blank.check.ready, false);
      const needs = blank.check.problems.map((p) => p.message).join(' | ');
      assert.match(needs, /at least one piece of knowledge/);
      assert.match(needs, /at least 3 worked examples/);
      assert.match(needs, /scope/);
      assert.equal(made.json<{ draft: { identity: { name: string; creatorDid: string } } }>().draft.identity.name, 'refund_desk');

      // the expert's content: one tree, two safety rules, five examples
      const put = await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: blank.draft.revision, ...content() });
      assert.equal(put.status, 200, put.bodyText);
      const saved = put.json<Detail>();
      assert.deepEqual(saved.check.problems, []);
      assert.equal(saved.check.ready, true);
      assert.ok(saved.check.examples.every((e) => e.passed));
      assert.equal(saved.check.words.steps['window'], 'days since purchase is at most 30');
      assert.match(saved.check.words.safety['S1']!, /outcome is “pay now” and receipt is no/);
      // a stale editor is refused, and the newer draft kept
      assert.equal(
        (await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: blank.draft.revision, ...content() })).status,
        412,
      );

      // a wrong example is shown as failing, with why; a rule naming something the decision does not have is refused
      const wrong = content();
      (wrong.examples as { expected: string }[])[2]!.expected = 'pay now';
      (wrong.safety as { when: string }[])[1]!.when = 'refund_total > 2';
      const w2 = (
        await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: saved.draft.revision, ...wrong })
      ).json<Detail>();
      assert.equal(w2.check.ready, false);
      assert.deepEqual(
        w2.check.examples.filter((e) => !e.passed).map((e) => [e.id, e.why]),
        [['E3', 'the decision answers “refused”']],
      );
      assert.ok(w2.check.problems.some((p) => p.where === 'safety:S2' && /refund_total/.test(p.message)));
      const back = (
        await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: w2.draft.revision, ...content() })
      ).json<Detail>();

      // preview on rows, pasted as CSV with yes/no and amounts as people write them
      const pv = await server.request('POST', `${base}/xo-drafts/${id}/preview`, {
        csv: 'days_since_purchase,amount,receipt\n3,"1,200",yes\n10,"2,500",yes\n4,300,no\n60,100,yes\n5,,yes',
      });
      assert.equal(pv.status, 200, pv.bodyText);
      const rows = pv.json<{
        rows: {
          ok: boolean;
          outcome?: string;
          blocked?: unknown[];
          warned?: unknown[];
          problem?: string;
          steps?: { words: string; held: boolean; rests?: string }[];
        }[];
        summary: Record<string, unknown>;
      }>();
      assert.deepEqual(
        rows.rows.map((r) => r.outcome ?? r.problem),
        ['pay now', 'pay now', 'pay now', 'refused', 'needs the refund asked for'],
      );
      assert.equal(rows.rows[1]!.warned?.length, 1, 'S2 warns on a large refund paid at once');
      assert.equal(rows.rows[2]!.blocked?.length, 1, 'S1 blocks a refund without a receipt');
      assert.deepEqual(rows.rows[0]!.steps, [
        { words: 'days since purchase is at most 30', held: true, rests: 'Return window' },
        { words: 'amount is more than 5000', held: false, rests: 'Large refunds' },
      ]);
      assert.deepEqual(rows.summary['outcomes'], { 'pay now': 3, refused: 1 });

      // signing: the server gives the bytes; each signer signs with a key only they hold
      const author = keyPair();
      assert.equal((await server.request('POST', `${base}/signing-keys`, { publicKeyPem: author.pub })).status, 201);
      const sg = (await server.request('GET', `${base}/xo-drafts/${id}/signing`)).json<{
        ready: boolean;
        packageId: string;
        signable: string;
        you: { canSignAs: string[]; inForce: boolean };
      }>();
      assert.equal(sg.ready, true);
      assert.equal(sg.packageId, back.check.packageId);
      assert.deepEqual(sg.you.canSignAs, ['creator']);
      assert.equal(
        (
          await server.request('POST', `${base}/xo-drafts/${id}/signatures`, {
            role: 'creator',
            packageId: sg.packageId,
            signature: signB64(Buffer.from('other').toString('base64'), author.priv),
          })
        ).status,
        400,
        'a signature over other bytes',
      );
      assert.equal(
        (
          await server.request('POST', `${base}/xo-drafts/${id}/signatures`, {
            role: 'reviewer',
            packageId: sg.packageId,
            signature: signB64(sg.signable, author.priv),
          })
        ).status,
        412,
        'its author is not its reviewer',
      );
      const asAuthor = await server.request('POST', `${base}/xo-drafts/${id}/signatures`, {
        role: 'creator',
        packageId: sg.packageId,
        signature: signB64(sg.signable, author.priv),
      });
      assert.equal(asAuthor.status, 200, asAuthor.bodyText);

      // a reviewer of this workspace signs from their own browser; a reviewer cannot edit
      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'rev-1', role: 'reviewer' })).status, 201);
      const rev = TestServer.authHeader((await server.issueAdditionalIdentity('rev-1')).apiKey);
      const reviewer = keyPair();
      assert.equal((await server.request('POST', `${base}/signing-keys`, { publicKeyPem: reviewer.pub }, rev)).status, 201);
      assert.equal((await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: 1, ...content() }, rev)).status, 403);
      const rsg = (await server.request('GET', `${base}/xo-drafts/${id}/signing`, undefined, rev)).json<{
        signable: string;
        packageId: string;
        you: { canSignAs: string[] };
      }>();
      assert.deepEqual(rsg.you.canSignAs, ['reviewer']);
      assert.equal(
        (
          await server.request(
            'POST',
            `${base}/xo-drafts/${id}/signatures`,
            { role: 'creator', packageId: rsg.packageId, signature: signB64(rsg.signable, reviewer.priv) },
            rev,
          )
        ).status,
        403,
      );
      const asReviewer = await server.request(
        'POST',
        `${base}/xo-drafts/${id}/signatures`,
        { role: 'reviewer', packageId: rsg.packageId, signature: signB64(rsg.signable, reviewer.priv) },
        rev,
      );
      assert.equal(asReviewer.status, 200, asReviewer.bodyText);
      assert.deepEqual(
        asReviewer
          .json<Detail>()
          .draft.signatures.map((s) => [s.role, s.signerDid])
          .sort(),
        [
          ['creator', DID],
          ['reviewer', 'did:xo:rev-1'],
        ],
      );
      assert.equal((await server.request('POST', `${base}/xo-drafts/${id}/publish`, {}, rev)).status, 403, 'a reviewer does not publish');

      // the workspace installs only XOs signed by an author and a reviewer
      const settings = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>();
      assert.equal(
        (
          await server.request('PUT', `${base}/settings`, {
            expectedRevision: settings.revision,
            trust: { requireAuthorAndReviewer: true },
          })
        ).status,
        200,
      );
      const pub = await server.request('POST', `${base}/xo-drafts/${id}/publish`, {});
      assert.equal(pub.status, 201, pub.bodyText);
      const packageId = pub.json<{ package: { id: string } }>().package.id;
      assert.equal(packageId, sg.packageId, 'signatures do not change the package id');
      const inst = await server.request('POST', `${base}/library/installs`, { packageId });
      assert.equal(inst.status, 201, inst.bodyText);
      assert.equal((await server.request('POST', `${base}/xo-drafts/${id}/publish`, {})).status, 200, 'publishing again is idempotent');
      const audit = (await server.request('GET', `${base}/audit/events`)).bodyText;
      for (const e of ['xo_draft.created', 'xo_draft.saved', 'xo_draft.signed', 'xo.published']) assert.ok(audit.includes(e), e);

      // an edit drops the signatures; the same version with other content is refused
      const later = (await server.request('GET', `${base}/xo-drafts/${id}`)).json<Detail>();
      const changed = content();
      (changed.knowledge as { text: string }[])[0]!.text = 'A refund is paid only within 30 days of purchase, receipt in hand.';
      const edited = (
        await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: later.draft.revision, ...changed })
      ).json<Detail>();
      assert.deepEqual(edited.draft.signatures, []);
      assert.notEqual(edited.check.packageId, packageId);
      const now = (await server.request('GET', `${base}/settings`)).json<{ revision: number }>();
      const pub2 = await server.request('PUT', `${base}/settings`, {
        expectedRevision: now.revision,
        trust: { requireAuthorAndReviewer: false },
      });
      assert.equal(pub2.status, 200, pub2.bodyText);
      const clash = await server.request('POST', `${base}/xo-drafts/${id}/publish`, {});
      assert.equal(clash.status, 409, clash.bodyText);
      assert.match(clash.bodyText, /raise the version/);

      const listed = (await server.request('GET', `${base}/xo-drafts`)).json<{
        drafts: { draftId: string; ready: boolean; examples: { passing: number } }[];
      }>();
      assert.deepEqual(
        listed.drafts.map((d) => [d.draftId, d.ready, d.examples.passing]),
        [[id, true, 5]],
      );
    } finally {
      await server.stop();
    }
  });
});

test('X1: a draft from a starter keeps its decision, rules and cases; roles; a bad draft is refused with the reason', async () => {
  await withTempDir('xo-drafts-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: dir });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}`;
      const r = await server.request('POST', `${base}/xo-drafts`, { from: { starter: 'insurance-broking/motor_renewal_desk' } });
      assert.equal(r.status, 201, r.bodyText);
      const d = r.json<Detail & { draft: { identity: { name: string; version: string }; examples: unknown[]; safety: unknown[] } }>();
      assert.equal(d.draft.identity.name, 'motor_renewal_desk_own');
      assert.equal(d.draft.identity.version, '0.1.0');
      assert.ok(d.draft.examples.length >= 11 && d.draft.safety.length === 3);
      assert.deepEqual(d.check.problems, []);
      assert.equal(d.check.ready, true);
      assert.equal((await server.request('POST', `${base}/xo-drafts`, { from: { starter: 'nope/none' } })).status, 404);

      for (const [body, why] of [
        [{ ...content(), tree: { ...content().tree, inputs: [{ name: 'true', type: 'number', description: 'x' }] } }, /not a usable name/],
        [{ ...content(), identity: { ...content().identity, version: '1' } }, /like 1\.0\.0/],
        [{ ...content(), safety: [{ id: 'S1', when: 'x', action: 'stop', message: 'm' }] }, /block or warn/],
      ] as const) {
        const id = (await server.request('POST', `${base}/xo-drafts`, { title: 'Bad one' })).json<Detail>().draft.draftId;
        const res = await server.request('PUT', `${base}/xo-drafts/${id}`, { expectedRevision: 1, ...body });
        assert.equal(res.status, 400, res.bodyText);
        assert.match(res.bodyText, why);
      }

      assert.equal((await server.request('POST', `${base}/members`, { identityId: 'viewer-1', role: 'viewer' })).status, 201);
      const viewer = TestServer.authHeader((await server.issueAdditionalIdentity('viewer-1')).apiKey);
      assert.equal((await server.request('GET', `${base}/xo-drafts`, undefined, viewer)).status, 200);
      assert.equal((await server.request('POST', `${base}/xo-drafts`, { title: 'Mine' }, viewer)).status, 403);
      assert.equal(
        (
          await server.request(
            'POST',
            `${base}/xo-drafts/${d.draft.draftId}/preview`,
            { rows: [{ days_to_expiry: 20, kyc_done: true, claims_this_year: 0, current_ncb_percent: 20, idv_change_percent: 0 }] },
            viewer,
          )
        ).status,
        200,
      );
      assert.equal((await server.request('DELETE', `${base}/xo-drafts/${d.draft.draftId}`)).status, 200);
      assert.equal((await server.request('GET', `${base}/xo-drafts/${d.draft.draftId}`)).status, 404);
      assert.equal((await server.request('GET', `${base}/xo-drafts/drf_../../etc`)).status, 404);
    } finally {
      await server.stop();
    }
  });
});
