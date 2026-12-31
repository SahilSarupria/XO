/**
 * M10 — a partner channel: one partner writes and resells an XO under a signed agreement.
 *
 * Acme runs a catalogue (instance A, test payments). Its owner offers Lex Partners an agreement: Acme keeps 20% of each sale of the
 * partner's XOs, the partner publishes under "lex_", for twelve months; A signs it. On Lex's own XO server (instance B) a partner
 * accepts it: B checks A's signature, countersigns with its own key and connects with the partner token it gets. Lex writes an XO in
 * the authoring studio (X1), signs it, publishes it to Acme, and prices it (₹5,000 for an organisation, 60/40 between the firm and
 * its senior counsel). A buyer licenses and installs it. The ledger credits Acme its 20% and the firm and counsel their shares of
 * the rest; Lex sees its sales and what its people are owed. Lex cannot publish or price outside its namespace, nobody else can
 * publish in it, and when Acme ends the agreement the partner's token stops and the XO is no longer sold, while the licence already
 * bought keeps working.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, sign as nodeSign } from 'node:crypto';
import { join } from 'node:path';
import { ManifestBuilder, packBundle } from '@xo/package-sdk';
import type { DsseEnvelope } from '../src/compilations/attestation.js';
import { readAgreement, signedBy } from '../src/registry-hosting/partners.js';
import { TestServer, withTempDir } from './test-helpers.js';

const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
const DID = 'did:xo:test-identity';
const TERMS = { redistribution: false, derivativeWorks: false, trainingOnOutputs: false, jurisdictionRestrictions: [] };

/** What the firm writes in the authoring studio. */
const content = {
  identity: {
    name: 'lex_refund_desk',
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
    { id: 'E1', input: { days_since_purchase: 3, amount: 500, receipt: true }, expected: 'pay now' },
    { id: 'E2', input: { days_since_purchase: 12, amount: 9000, receipt: true }, expected: 'needs a person' },
    { id: 'E3', input: { days_since_purchase: 45, amount: 200, receipt: true }, expected: 'refused' },
    { id: 'E4', input: { days_since_purchase: 30, amount: 5000, receipt: true }, expected: 'pay now' },
    { id: 'E5', input: { days_since_purchase: 31, amount: 9000, receipt: true }, expected: 'refused' },
  ],
};

test('M10: one partner writes and resells an XO under a signed agreement', async () => {
  await withTempDir('xo-m10-', async (dir) => {
    const a = await TestServer.start({
      workspaceDataDir: join(dir, 'a'),
      env: { XO_REGISTRY_HOSTING: 'on', XO_REGISTRY_PAYMENTS: 'test' },
    });
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    try {
      // ---- A: Acme offers Lex Partners an agreement
      const org = (await a.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
      const catalogue = `${a.baseUrl}/registry/v1/catalogues/${org}`;
      const token = async (scope: string) =>
        (await a.request('POST', `/organizations/${org}/registry/tokens`, { scope, label: `${scope} token` })).json<{ secret: string }>()
          .secret;
      const read = await token('read');
      const acmePublish = await token('publish');
      const offer = (body: Record<string, unknown>) => a.request('POST', `/organizations/${org}/registry/partners`, body);
      assert.equal(
        (await offer({ partner: 'Lex Partners', commissionBps: 2000, namespace: 'lex', months: 12 })).status,
        400,
        'a namespace ends in - . or _',
      );
      const offered = await offer({ partner: 'Lex Partners', commissionBps: 2000, namespace: 'lex_', months: 12 });
      assert.equal(offered.status, 201, offered.bodyText);
      const { agreement: made, code } = offered.json<{
        agreement: { agreementId: string; state: string; envelope: DsseEnvelope };
        code: string;
      }>();
      assert.equal(made.state, 'offered');
      assert.equal(
        (await offer({ partner: 'Other firm', commissionBps: 1000, namespace: 'lex_tax_', months: 6 })).status,
        409,
        'namespaces never overlap',
      );
      const statement = readAgreement(made.envelope);
      assert.deepEqual(statement.terms.commissionBps, 2000);
      assert.match(statement.grants.join(' | '), /the catalogue keeps 20% of each sale of them/);

      // ---- B: a partner at Lex accepts it from Lex's own server
      const lex = (await b.request('POST', '/workspaces', { name: 'Lex Partners' })).json<{ workspaceId: string }>().workspaceId;
      const accept = (body: Record<string, unknown>) => b.request('POST', `/workspaces/${lex}/hosted-registries/partner-agreements`, body);
      assert.equal(
        (await accept({ url: catalogue, agreementId: made.agreementId, code: `xopa_${'x'.repeat(32)}` })).status,
        412,
        'a wrong code',
      );
      const accepted = await accept({ url: catalogue, agreementId: made.agreementId, code, signedBy: 'Priya Rao, Partner' });
      assert.equal(accepted.status, 201, accepted.bodyText);
      const done = accepted.json<{
        agreement: { envelope: DsseEnvelope; registryId: string; terms: { namespace: string } };
        registry: { registryId: string; access: string };
      }>();
      assert.equal(done.registry.access, 'publish');
      assert.equal((await accept({ url: catalogue, agreementId: made.agreementId, code, signedBy: 'Again' })).status, 412, 'accepted once');
      // signed by both parties: Acme's instance and Lex's
      const envelope = done.agreement.envelope;
      assert.equal(envelope.signatures.length, 2);
      const lexKey = (await b.request('GET', `/workspaces/${lex}/hosted-registries/signing-key`)).json<{ publicKeyPem: string }>();
      assert.ok(signedBy(envelope, lexKey.publicKeyPem), 'countersigned by Lex');
      const keys = (await fetch(catalogue, { headers: { authorization: `Bearer ${read}` } }).then((r) => r.json())) as {
        licensing: { keys: { keyId: string; publicKeyPem: string }[] };
      };
      assert.ok(
        keys.licensing.keys.some((k) => signedBy(envelope, k.publicKeyPem)),
        'signed by Acme',
      );

      // ---- Lex writes its XO in the authoring studio, signs and publishes it here, then to Acme
      const wb = `/workspaces/${lex}`;
      const draft = (await b.request('POST', `${wb}/xo-drafts`, { title: 'Refund desk' })).json<{
        draft: { draftId: string; revision: number };
      }>().draft;
      const saved = await b.request('PUT', `${wb}/xo-drafts/${draft.draftId}`, { expectedRevision: draft.revision, ...content });
      assert.equal(saved.status, 200, saved.bodyText);
      const author = generateKeyPairSync('ed25519');
      assert.equal(
        (
          await b.request('POST', `${wb}/signing-keys`, {
            publicKeyPem: author.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
          })
        ).status,
        201,
      );
      const sg = (await b.request('GET', `${wb}/xo-drafts/${draft.draftId}/signing`)).json<{ packageId: string; signable: string }>();
      const signed = await b.request('POST', `${wb}/xo-drafts/${draft.draftId}/signatures`, {
        role: 'creator',
        packageId: sg.packageId,
        signature: nodeSign(null, Buffer.from(sg.signable, 'base64'), author.privateKey).toString('base64'),
      });
      assert.equal(signed.status, 200, signed.bodyText);
      const local = await b.request('POST', `${wb}/xo-drafts/${draft.draftId}/publish`, {});
      assert.equal(local.status, 201, local.bodyText);
      const packageId = local.json<{ package: { id: string } }>().package.id;
      const base = `${wb}/hosted-registries/${done.registry.registryId}`;
      const pub = await b.request('POST', `${base}/publish`, { packageId });
      assert.equal(pub.status, 201, pub.bodyText);

      // outside its namespace, the partner publishes nothing; inside it, nobody else does
      const outside = ManifestBuilder.create()
        .setIdentity({ formatVersion: '1.0', name: 'refund_desk', version: '1.0.0', creatorDid: DID })
        .setCompatibility({
          modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['safety_rules'] }],
          fallbackPolicy: 'degrade_gracefully',
        })
        .setMetadata({ domain: 'x', description: 'x', scope: ['x'], limitations: ['x'] })
        .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: new TextEncoder().encode('{"rules":[]}'), required: true })
        .addComponent({
          kind: 'decision_trees',
          path: 'decisions/trees.json',
          data: new TextEncoder().encode('{"trees":[]}'),
          required: true,
        })
        .addComponent({
          kind: 'benchmark_suite',
          path: 'evaluation/benchmark_suite.json',
          data: new TextEncoder().encode('{"categories":[]}'),
          required: true,
        })
        .build();
      assert.ok(outside.ok);
      const outsideId = (await b.request('POST', `${wb}/registry/packages`, Buffer.from(await packBundle(outside.value)))).json<{
        id: string;
      }>().id;
      const refusedOutside = await b.request('POST', `${base}/publish`, { packageId: outsideId });
      assert.equal(refusedOutside.status, 403, refusedOutside.bodyText);
      assert.match(
        refusedOutside.json<{ error: { message: string } }>().error.message,
        /as a partner you publish XOs whose names start with "lex_"/,
      );
      const squat = ManifestBuilder.create()
        .setIdentity({ formatVersion: '1.0', name: 'lex_lookalike', version: '1.0.0', creatorDid: 'did:xo:someone' })
        .setCompatibility({
          modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['safety_rules'] }],
          fallbackPolicy: 'degrade_gracefully',
        })
        .setMetadata({ domain: 'x', description: 'x', scope: ['x'], limitations: ['x'] })
        .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: new TextEncoder().encode('{"rules":[]}'), required: true })
        .build();
      assert.ok(squat.ok);
      const squatted = await fetch(`${catalogue}/packages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${acmePublish}` },
        body: await packBundle(squat.value),
      });
      assert.equal(squatted.status, 403);
      assert.match(await squatted.text(), /are Lex Partners’s, under its partner agreement/);

      // ---- Lex prices it: for an organisation, ₹5,000, 60/40 between the firm and its senior counsel
      const price = (name: string) =>
        b.request('PUT', `${base}/partner/licenses/${name}`, {
          licenseType: 'commercial_org',
          price: { amount: 500000, currency: 'INR' },
          terms: TERMS,
          royaltySplit: [
            { role: 'primary_author', recipient: 'Lex Partners', bps: 6000 },
            { role: 'reviewer', recipient: 'did:xo:senior-counsel', bps: 4000 },
          ],
        });
      const priced = await price('lex_refund_desk');
      assert.equal(priced.status, 200, priced.bodyText);
      assert.equal((await price('refund_desk')).status, 403, 'not the partner’s to price');

      // ---- a buyer licenses it and installs it
      const buyer = (await b.request('POST', '/workspaces', { name: 'Beta Retail' })).json<{ workspaceId: string }>().workspaceId;
      const conn = await b.request('POST', `/workspaces/${buyer}/hosted-registries`, { url: catalogue, token: read });
      const buyerBase = `/workspaces/${buyer}/hosted-registries/${conn.json<{ registry: { registryId: string } }>().registry.registryId}`;
      const order = await b.request('POST', `${buyerBase}/licenses`, { name: 'lex_refund_desk', licensee: 'Beta Retail' });
      assert.equal(order.status, 201, order.bodyText);
      assert.equal(order.json<{ license: { status: string } }>().license.status, 'paid');
      const got = await b.request('POST', `${buyerBase}/fetch`, { name: 'lex_refund_desk', version: '1.0.0' });
      assert.equal(got.status, 201, got.bodyText);
      assert.equal((await b.request('POST', `/workspaces/${buyer}/library/installs`, { packageId })).status, 201);

      // ---- the ledger: Acme's 20%, then the firm's 60% and counsel's 40% of the rest
      const sales = (await a.request('GET', `/organizations/${org}/registry/sales`)).json<{
        settlement: { entries: { kind: string; lines: { account: string; debit: number; credit: number }[] }[] };
      }>();
      const sale = sales.settlement.entries.find((e) => e.kind === 'sale')!;
      assert.deepEqual(Object.fromEntries(sale.lines.map((l) => [l.account, l.credit - l.debit])), {
        'cash:INR': -500000,
        'payable:Acme (catalogue)': 100000,
        'payable:Lex Partners': 240000,
        'payable:did:xo:senior-counsel': 160000,
      });
      // Lex sees its XO, its sale and what its people are owed (not Acme's commission)
      const mine = (await b.request('GET', `${base}/partner`)).json<{
        agreement: { state: string };
        xos: { name: string; license: { licenseType: string } }[];
        orders: { name: string; licensee: { name: string }; commission?: { bps: number } }[];
        balances: { recipient: string; owed: number }[];
      }>();
      assert.equal(mine.agreement.state, 'in_force');
      assert.deepEqual(
        mine.xos.map((x) => [x.name, x.license.licenseType]),
        [['lex_refund_desk', 'commercial_org']],
      );
      assert.deepEqual(
        mine.orders.map((o) => [o.name, o.licensee.name, o.commission?.bps]),
        [['lex_refund_desk', 'Beta Retail', 2000]],
      );
      assert.deepEqual(mine.balances.map((x) => [x.recipient, x.owed]).sort(), [
        ['Lex Partners', 240000],
        ['did:xo:senior-counsel', 160000],
      ]);
      const listed = (await a.request('GET', `/organizations/${org}/registry/partners`)).json<{
        partners: { state: string; xos: string[]; partnerKey?: { signedBy: string } }[];
      }>();
      assert.deepEqual(
        listed.partners.map((p) => [p.state, p.xos, p.partnerKey?.signedBy]),
        [['in_force', ['lex_refund_desk'], 'Priya Rao, Partner']],
      );

      // ---- Acme ends the agreement: the partner's token stops and the XO is no longer sold; the licence bought keeps working
      const ended = await a.request('POST', `/organizations/${org}/registry/partners/${made.agreementId}/end`, {
        reason: 'the firm asked to leave',
      });
      assert.equal(ended.status, 200, ended.bodyText);
      assert.equal((await b.request('GET', `${base}/partner`)).status, 404);
      const again = await fetch(`${catalogue}/orders`, {
        method: 'POST',
        headers: { authorization: `Bearer ${read}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'lex_refund_desk', licensee: 'Gamma Ltd' }),
      });
      assert.equal(again.status, 412);
      assert.match(await again.text(), /no longer sold here: its partner agreement has ended/);
      const check = await b.request(
        'POST',
        `/workspaces/${buyer}/hosted-registries/licenses/${order.json<{ license: { orderId: string } }>().license.orderId}/check`,
        {},
      );
      assert.equal(check.json<{ license: { status: string } }>().license.status, 'paid');

      const events = (await a.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of ['registry.partner_offered', 'registry.partner_accepted', 'registry.partner_ended']) assert.ok(events.includes(e), e);
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});
