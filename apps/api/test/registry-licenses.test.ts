/**
 * X5 — licences, royalties and payouts between two XO instances (SPECIFICATION §4), with no blockchain.
 *
 * Instance A hosts Acme's catalogue and takes test payments, with a 5% platform fee. Its owner sells Deal desk per seat (₹999 a
 * seat), its royalties split 70/30 between its author and its reviewer. On instance B a workspace finds Deal desk, cannot bring it
 * in without a license, orders two seats, gets a license it checks against Acme's keys, brings it in (with its free dependency)
 * and installs it. Acme's test ledger shows the sale split exactly; a payout is recorded and one beyond what is owed is refused; a
 * per-seat license refuses a seat beyond those bought; a refund reverses the sale and stops the license; an edited ledger is
 * found. A second test pays through Razorpay: the order settles on its signed webhook, a missed webhook is caught when the buyer
 * checks, a payment for the wrong amount is refused, and a refund reverses the sale.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ManifestBuilder, packBundle, type PackageBundle } from '@xo/package-sdk';
import type { DependencyDeclaration } from '@xo/types';
import { orgDir } from '../src/organizations/organization.js';
import { RazorpaySales, verifyLicense } from '../src/registry-hosting/licensing.js';
import { TestServer, withTempDir } from './test-helpers.js';

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
function bundle(name: string, version: string, domain: string, dependencies: DependencyDeclaration[] = []): PackageBundle {
  const built = ManifestBuilder.create()
    .setIdentity({ formatVersion: '1.0', name, version, creatorDid: 'did:xo:asha' })
    .setCompatibility({
      modelFamilies: [{ family: 'generic', minCapability: ['chat'], consumes: ['decision_trees'] }],
      fallbackPolicy: 'degrade_gracefully',
    })
    .setMetadata({ domain, description: `${name} ${version}`, scope: [domain], limitations: ['a test package'] })
    .setDependencies(dependencies)
    .addComponent({
      kind: 'decision_trees',
      path: 'decisions/trees.json',
      data: enc({
        trees: [
          {
            id: `decide_${name.replace(/[^a-z]/g, '_')}`,
            description: `Decide for ${name} ${version}`,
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
    .addComponent({ kind: 'safety_rules', path: 'safety/rules.json', data: enc({ rules: [] }), required: true })
    .addComponent({ kind: 'benchmark_suite', path: 'evaluation/benchmark_suite.json', data: enc({ categories: [] }), required: true })
    .build();
  if (!built.ok) throw built.error;
  return built.value;
}
const credentials = () => ({
  masterKey: randomBytes(32),
  clients: { google: undefined, microsoft: undefined },
  redirectUri: 'https://xo.example/cb',
});
const SPLIT = [
  { role: 'primary_author', recipient: 'did:xo:asha', bps: 7000 },
  { role: 'reviewer', recipient: 'did:xo:ravi', bps: 3000 },
];
const TERMS = { redistribution: false, derivativeWorks: true, trainingOnOutputs: false, jurisdictionRestrictions: ['KP'] };

interface Balance {
  recipient: string;
  currency: string;
  earned: number;
  paidOut: number;
  owed: number;
}
interface Sales {
  payments: string;
  platformBps: number;
  xos: { name: string; license: { licenseType: string; revision: number } }[];
  orders: { orderId: string; status: string; amount: number; seats: number | null; seatsInUse: number; licenseId?: string }[];
  settlement: {
    ledger: string;
    verified: boolean;
    problem?: string;
    balances: Balance[];
    entries: { kind: string; reference: string; lines: { account: string; debit: number; credit: number }[] }[];
  };
}

/** An organisation on `a` with a catalogue, publish and read tokens, and Deal desk (needing free Core vocabulary) published to it. */
async function catalogueWithDealDesk(a: TestServer) {
  const org = (await a.request('POST', '/organizations', { name: 'Acme' })).json<{ orgId: string }>().orgId;
  const token = async (scope: string) =>
    (await a.request('POST', `/organizations/${org}/registry/tokens`, { scope, label: `${scope} for B` })).json<{ secret: string }>()
      .secret;
  const publishToken = await token('publish');
  const readToken = await token('read');
  const catalogue = `${a.baseUrl}/registry/v1/catalogues/${org}`;
  const put = async (bnd: PackageBundle) => {
    const res = await fetch(`${catalogue}/packages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${publishToken}`, 'content-type': 'application/vnd.xo.package' },
      body: await packBundle(bnd),
    });
    assert.equal(res.status, 201, await res.text());
  };
  await put(bundle('core-vocabulary', '1.0.0', 'legal vocabulary'));
  await put(
    bundle('deal-desk', '1.0.0', 'mergers and acquisitions', [{ name: 'core-vocabulary', versionRange: '^1.0.0', kind: 'required' }]),
  );
  return { org, readToken, catalogue };
}

const raw = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) => {
  const res = await fetch(url, {
    method: init.method ?? 'GET',
    headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
    ...(init.body !== undefined ? { body: typeof init.body === 'string' ? init.body : JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, json: <T>() => JSON.parse(text) as T };
};

test('X5: a purchase records a license, and royalties settle to two contributors by their split in a test ledger', async () => {
  await withTempDir('xo-x5-', async (dir) => {
    const a = await TestServer.start({
      workspaceDataDir: join(dir, 'a'),
      env: { XO_REGISTRY_HOSTING: 'on', XO_REGISTRY_PAYMENTS: 'test', XO_REGISTRY_PLATFORM_BPS: '500' },
    });
    const b = await TestServer.start({
      workspaceDataDir: join(dir, 'b'),
      credentials: credentials(),
      env: { XO_ALLOW_PRIVATE_SYSTEMS: 'true' },
    });
    try {
      const { org, readToken, catalogue } = await catalogueWithDealDesk(a);

      // ---- Acme's owner sells Deal desk per seat; a split that does not sum to 100% and a stale edit are refused
      const setLicense = (body: Record<string, unknown>) => a.request('PUT', `/organizations/${org}/registry/licenses/deal-desk`, body);
      const badSplit = await setLicense({
        licenseType: 'commercial_per_seat',
        price: { amount: 99900, currency: 'INR' },
        terms: TERMS,
        royaltySplit: [SPLIT[0], { ...SPLIT[1], bps: 2000 }],
      });
      assert.equal(badSplit.status, 422);
      assert.match(badSplit.json<{ error: { message: string } }>().error.message, /sums to 9000 basis points/);
      const sold = await setLicense({
        licenseType: 'commercial_per_seat',
        price: { amount: 99900, currency: 'inr' },
        maxSeats: 10,
        terms: TERMS,
        royaltySplit: SPLIT,
        expectedRevision: 0,
      });
      assert.equal(sold.status, 200, sold.bodyText);
      assert.equal(sold.json<{ license: { revision: number; price: { currency: string } } }>().license.price.currency, 'INR');
      assert.equal(
        (
          await setLicense({
            licenseType: 'commercial_per_seat',
            price: { amount: 99900, currency: 'INR' },
            terms: TERMS,
            royaltySplit: SPLIT,
            expectedRevision: 0,
          })
        ).status,
        412,
      );
      assert.equal(
        (await a.request('PUT', `/organizations/${org}/registry/licenses/no-such-xo`, { licenseType: 'free', terms: TERMS })).status,
        404,
      );

      // ---- instance B: the buyers' workspace sees the price, and cannot bring Deal desk in without a license
      const ws = (await b.request('POST', '/workspaces', { name: 'Buyers' })).json<{ workspaceId: string }>().workspaceId;
      const connected = await b.request('POST', `/workspaces/${ws}/hosted-registries`, { url: catalogue, token: readToken });
      assert.equal(connected.status, 201, connected.bodyText);
      const registryId = connected.json<{ registry: { registryId: string } }>().registry.registryId;
      const base = `/workspaces/${ws}/hosted-registries/${registryId}`;
      const listed = (await b.request('GET', `${base}/packages`)).json<{
        packages: {
          name: string;
          license: { licenseType: string; price: { amount: number; currency: string } | null; royaltySplit: unknown[] };
        }[];
      }>().packages;
      const desk = listed.find((p) => p.name === 'deal-desk')!;
      assert.equal(desk.license.licenseType, 'commercial_per_seat');
      assert.deepEqual(desk.license.price, { amount: 99900, currency: 'INR' });
      assert.equal(desk.license.royaltySplit.length, 2);
      assert.equal(listed.find((p) => p.name === 'core-vocabulary')!.license.licenseType, 'free');
      const blocked = await b.request('POST', `${base}/fetch`, { name: 'deal-desk', version: '1.0.0' });
      assert.equal(blocked.status, 402, blocked.bodyText);
      assert.match(blocked.json<{ error: { message: string } }>().error.message, /deal-desk from Acme needs a license: order one first/);

      // nothing can be bought for a free XO, nor more seats than the offer allows
      assert.equal((await b.request('POST', `${base}/licenses`, { name: 'core-vocabulary' })).status, 412);
      assert.equal((await b.request('POST', `${base}/licenses`, { name: 'deal-desk', seats: 11 })).status, 400);

      // ---- the purchase: two seats, paid at once (test payments), the license checked here against Acme's keys
      const ordered = await b.request('POST', `${base}/licenses`, { name: 'deal-desk', seats: 2, licensee: 'Beta Industries' });
      assert.equal(ordered.status, 201, ordered.bodyText);
      const license = ordered.json<{
        license: { orderId: string; status: string; licenseId: string; test: boolean; seats: number; amount: number; terms: typeof TERMS };
      }>().license;
      assert.equal(license.status, 'paid');
      assert.equal(license.test, true, 'a test payment says so on its license');
      assert.equal(license.seats, 2);
      assert.equal(license.amount, 199800, 'the price is the catalogue’s: two seats at ₹999');
      assert.match(license.licenseId, /^lic_[0-9a-f]{16}$/);
      assert.deepEqual(license.terms, TERMS);
      assert.ok(!ordered.bodyText.includes('xolic_'), 'the license key never leaves the workspace’s sealed store');
      const mine = (await b.request('GET', `/workspaces/${ws}/hosted-registries/licenses`)).json<{ licenses: { orderId: string }[] }>();
      assert.deepEqual(
        mine.licenses.map((l) => l.orderId),
        [license.orderId],
      );

      // with the license, Deal desk comes in (its free dependency needs none) and installs
      const got = await b.request('POST', `${base}/fetch`, { name: 'deal-desk', version: '1.0.0' });
      assert.equal(got.status, 201, got.bodyText);
      const fetched = got.json<{ root: { packageId: string; state: string }; dependencies: { name: string }[] }>();
      assert.deepEqual(
        fetched.dependencies.map((d) => d.name),
        ['core-vocabulary'],
      );
      assert.equal((await b.request('POST', `/workspaces/${ws}/library/installs`, { packageId: fetched.root.packageId })).status, 201);

      // ---- Acme's test ledger: ₹1,998 in, 5% platform fee, the rest 70/30 to the author and reviewer, to the paisa
      const sales = async (q = '') => (await a.request('GET', `/organizations/${org}/registry/sales${q}`)).json<Sales>();
      let s = await sales();
      assert.equal(s.payments, 'test');
      assert.equal(s.platformBps, 500);
      assert.equal(s.settlement.ledger, 'test');
      assert.equal(s.settlement.verified, true);
      const sale = s.settlement.entries.find((e) => e.kind === 'sale')!;
      assert.deepEqual(Object.fromEntries(sale.lines.map((l) => [l.account, l.debit - l.credit])), {
        'cash:INR': 199800,
        platform: -9990,
        'payable:did:xo:asha': -132867,
        'payable:did:xo:ravi': -56943,
      });
      const owed = (who: string) => s.settlement.balances.find((x) => x.recipient === who)!;
      assert.equal(owed('did:xo:asha').owed, 132867);
      assert.equal(owed('did:xo:ravi').owed, 56943);
      assert.equal(owed('did:xo:asha').owed + owed('did:xo:ravi').owed + 9990, 199800, 'the shares sum exactly to what was paid');
      assert.equal(s.orders[0]!.seatsInUse, 1, 'the buyers’ workspace took one seat');
      // the live ledger holds nothing: test sales never mix with real ones
      assert.deepEqual((await sales('?ledger=live')).settlement.entries, []);

      // ---- the license itself: signed by Acme's instance, verifiable by anyone with the keys the catalogue publishes
      const info = (await raw(catalogue, { headers: { authorization: `Bearer ${readToken}` } })).json<{
        licensing: { payments: string; keys: { keyId: string; publicKeyPem: string }[] };
      }>();
      assert.equal(info.licensing.payments, 'test');
      const keys = new Map(info.licensing.keys.map((k) => [k.keyId, k.publicKeyPem] as const));

      // ---- seats: an order for one seat is used from one workspace only
      const direct = await raw(`${catalogue}/orders`, {
        method: 'POST',
        headers: { authorization: `Bearer ${readToken}` },
        body: { name: 'deal-desk', seats: 1, licensee: 'Gamma Ltd' },
      });
      assert.equal(direct.status, 201, direct.text);
      const one = direct.json<{ order: { orderId: string; status: string }; licenseKey: string; license: unknown }>();
      assert.equal(one.order.status, 'paid');
      const checked = verifyLicense(one.license, keys);
      assert.ok(checked.ok);
      if (checked.ok) {
        assert.equal(checked.license.xo.name, 'deal-desk');
        assert.equal(checked.license.licensee.name, 'Gamma Ltd');
        assert.deepEqual(checked.license.royaltySplit, SPLIT);
      }
      const forged = {
        ...(one.license as { payload: string }),
        payload: Buffer.from(JSON.stringify({ ...(checked.ok ? checked.license : {}), seats: 500 })).toString('base64'),
      };
      assert.equal(verifyLicense(forged, keys).ok, false, 'an edited license does not verify');
      const deskId = (await raw(`${catalogue}/packages/deal-desk`, { headers: { authorization: `Bearer ${readToken}` } })).json<{
        versions: { id: string }[];
      }>().versions[0]!.id;
      const archive = (key: string | undefined, seat: string) =>
        raw(`${catalogue}/archives/${deskId}`, {
          headers: { authorization: `Bearer ${readToken}`, ...(key !== undefined ? { 'x-xo-license-key': key } : {}), 'x-xo-seat': seat },
        });
      const seatA = 'a'.repeat(64);
      assert.equal((await archive(undefined, seatA)).status, 402, 'no license key: no archive');
      assert.equal((await archive(`xolic_${'x'.repeat(43)}`, seatA)).status, 402, 'a key no order has');
      assert.equal((await archive(one.licenseKey, seatA)).status, 200);
      assert.equal((await archive(one.licenseKey, seatA)).status, 200, 'the same seat again');
      const second = await archive(one.licenseKey, 'b'.repeat(64));
      assert.equal(second.status, 402);
      assert.match(second.json<{ error: { message: string } }>().error.message, /all 1 seat of the license for deal-desk are in use/);
      // the order is opened only by its key
      assert.equal((await raw(`${catalogue}/orders/${one.order.orderId}`)).status, 401);
      assert.equal(
        (await raw(`${catalogue}/orders/${one.order.orderId}`, { headers: { 'x-xo-license-key': one.licenseKey } })).status,
        200,
      );

      // ---- payouts: recorded against what is owed, never more
      s = await sales();
      const ashaOwed = owed('did:xo:asha').owed;
      // ₹999 less 5% is ₹949.05: 70/30 is 664.335/284.715 rupees, the half-paisa going to the first share in the split
      assert.equal(ashaOwed, 132867 + 66434, 'Asha’s 70% of the second sale is added');
      assert.equal(owed('did:xo:ravi').owed, 56943 + 28471);
      const payout = (amount: number) =>
        a.request('POST', `/organizations/${org}/registry/payouts`, {
          recipient: 'did:xo:asha',
          amount,
          currency: 'INR',
          reference: 'UTR 4471 0021',
        });
      const paid = await payout(150000);
      assert.equal(paid.status, 201, paid.bodyText);
      const tooMuch = await payout(ashaOwed - 150000 + 1);
      assert.equal(tooMuch.status, 412);
      assert.match(tooMuch.json<{ error: { message: string } }>().error.message, /is owed 49301 INR; a payout cannot be more/);
      s = await sales();
      assert.deepEqual(
        { earned: owed('did:xo:asha').earned, paidOut: owed('did:xo:asha').paidOut, owed: owed('did:xo:asha').owed },
        { earned: 199301, paidOut: 150000, owed: 49301 },
      );

      // ---- a refund reverses the sale and stops the license
      const refunded = await a.request('POST', `/organizations/${org}/registry/orders/${one.order.orderId}/end`, {
        how: 'refunded',
        reason: 'bought by mistake',
      });
      assert.equal(refunded.status, 200, refunded.bodyText);
      assert.equal(refunded.json<{ order: { status: string } }>().order.status, 'refunded');
      assert.equal((await archive(one.licenseKey, seatA)).status, 402, 'a refunded license fetches nothing');
      s = await sales();
      assert.equal(owed('did:xo:asha').owed, 49301 - 66434, 'Asha was paid ahead: she now owes back the refunded share');
      assert.equal(owed('did:xo:ravi').owed, 56943);
      assert.equal(s.settlement.entries.filter((e) => e.kind === 'refund').length, 1);
      // refunding again changes nothing
      assert.equal(
        (
          await a.request('POST', `/organizations/${org}/registry/orders/${one.order.orderId}/end`, { how: 'refunded', reason: 'again' })
        ).json<{
          changed: boolean;
        }>().changed,
        false,
      );

      // ---- the audit logs: Acme's, and the buyers' workspace
      const events = (await a.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      for (const e of [
        'registry.license_terms_set',
        'registry.license_ordered',
        'registry.license_issued',
        'registry.payout_recorded',
        'registry.license_ended',
      ])
        assert.ok(events.includes(e), `${e} is in Acme's audit log`);
      const wsEvents = (await b.request('GET', `/workspaces/${ws}/audit/events?limit=100`)).bodyText;
      assert.match(wsEvents, /hosted_registry\.license_ordered/);
      assert.match(wsEvents, /hosted_registry\.license_received/);

      // ---- an edited ledger is found
      const ledgerFile = join(orgDir(join(dir, 'a'), org), 'registry-hosting', 'sales', 'settlement-test', 'settlement.jsonl');
      const text = await readFile(ledgerFile, 'utf8');
      assert.ok(text.includes('"credit":132867'));
      await writeFile(ledgerFile, text.replace('"credit":132867', '"credit":142867'));
      s = await sales();
      assert.equal(s.settlement.verified, false);
      assert.match(s.settlement.problem ?? '', /does not check out at line 1/);
    } finally {
      await a.stop();
      await b.stop();
    }
  });
});

test('X5: a Razorpay payment settles its order on the signed webhook, or when the buyer checks after a missed one', async () => {
  await withTempDir('xo-x5-rzp-', async (dir) => {
    const links = new Map<string, { status: string; notes: Record<string, string>; amount: number }>();
    let n = 0;
    const fake = async (url: URL, init: { method: string; body?: string }) => {
      if (init.method === 'POST' && url.pathname === '/v1/payment_links') {
        const b = JSON.parse(init.body ?? '{}') as { amount: number; notes: Record<string, string> };
        const id = `plink_TEST${String(++n).padStart(6, '0')}`;
        links.set(id, { status: 'created', notes: b.notes, amount: b.amount });
        return new Response(JSON.stringify({ id, short_url: `https://rzp.io/i/${id}` }), { status: 200 });
      }
      const m = /^\/v1\/payment_links\/(plink_\w+)$/.exec(url.pathname);
      const l = m === null ? undefined : links.get(m[1]!);
      if (init.method === 'GET' && l !== undefined)
        return new Response(
          JSON.stringify({
            status: l.status,
            notes: l.notes,
            amount_paid: l.status === 'paid' ? l.amount : 0,
            currency: 'INR',
            payments: [{ payment_id: 'pay_LOOKUP1', status: 'captured' }],
          }),
          { status: 200 },
        );
      return new Response('{}', { status: 404 });
    };
    const secret = 'whsec_test_123';
    const a = await TestServer.start({
      workspaceDataDir: join(dir, 'a'),
      env: { XO_REGISTRY_HOSTING: 'on' },
      registrySales: new RazorpaySales({
        keyId: 'rzp_test_abc123',
        keySecret: 'key-secret-123',
        webhookSecret: secret,
        baseUrl: 'https://api.razorpay.test',
        fetch: fake,
      }),
    });
    try {
      const { org, readToken, catalogue } = await catalogueWithDealDesk(a);
      assert.equal(
        (
          await a.request('PUT', `/organizations/${org}/registry/licenses/deal-desk`, {
            licenseType: 'commercial_org',
            price: { amount: 2500000, currency: 'INR' },
            terms: TERMS,
            royaltySplit: SPLIT,
          })
        ).status,
        200,
      );
      const order = async () => {
        const r = await raw(`${catalogue}/orders`, {
          method: 'POST',
          headers: { authorization: `Bearer ${readToken}` },
          body: { name: 'deal-desk', licensee: 'Beta Industries' },
        });
        assert.equal(r.status, 201, r.text);
        return r.json<{ order: { orderId: string; status: string; reference: string }; licenseKey: string; checkoutUrl: string }>();
      };
      const status = async (o: { order: { orderId: string }; licenseKey: string }) =>
        (await raw(`${catalogue}/orders/${o.order.orderId}`, { headers: { 'x-xo-license-key': o.licenseKey } })).json<{
          order: { status: string; paymentId?: string };
          license?: unknown;
        }>();
      const webhook = (event: string, o: { order: { orderId: string; reference: string } }, amount: number, sign = true) => {
        const body = JSON.stringify({
          event,
          payload: {
            payment_link: {
              entity: {
                id: o.order.reference,
                notes: { orgId: org, planId: `xo-order:${o.order.orderId}` },
                amount_paid: amount,
                currency: 'INR',
              },
            },
            payment: { entity: { id: 'pay_HOOK1', amount, currency: 'INR', notes: { orgId: org, planId: `xo-order:${o.order.orderId}` } } },
          },
        });
        return raw(`${a.baseUrl}/registry/v1/payments/webhook`, {
          method: 'POST',
          headers: { 'x-razorpay-signature': sign ? createHmac('sha256', secret).update(body).digest('hex') : '0'.repeat(64) },
          body,
        });
      };

      // an order makes a payment link and waits for it
      const first = await order();
      assert.equal(first.order.status, 'pending');
      assert.match(first.checkoutUrl, /^https:\/\/rzp\.io\/i\/plink_/);
      assert.equal((await status(first)).order.status, 'pending');
      assert.equal((await status(first)).license, undefined);

      // a forged webhook is refused; the genuine one pays the order and issues its license
      assert.equal((await webhook('payment_link.paid', first, 2500000, false)).status, 401);
      const hook = await webhook('payment_link.paid', first, 2500000);
      assert.equal(hook.status, 200, hook.text);
      assert.equal(hook.json<{ status: string }>().status, 'paid');
      const after = await status(first);
      assert.equal(after.order.status, 'paid');
      assert.equal(after.order.paymentId, 'pay_HOOK1');
      assert.ok(after.license !== undefined);
      // delivered again: still one sale
      assert.equal((await webhook('payment_link.paid', first, 2500000)).status, 200);
      const sales = async () => (await a.request('GET', `/organizations/${org}/registry/sales`)).json<Sales>();
      let s = await sales();
      assert.equal(s.payments, 'razorpay');
      assert.equal(s.settlement.ledger, 'live');
      assert.equal(s.settlement.entries.filter((e) => e.kind === 'sale').length, 1);
      assert.equal(s.settlement.balances.find((x) => x.recipient === 'did:xo:asha')!.owed, 1750000);
      assert.equal(s.settlement.balances.find((x) => x.recipient === 'did:xo:ravi')!.owed, 750000);

      // a payment for the wrong amount does not pay the order (and Razorpay is not asked to deliver it again)
      const second = await order();
      const wrong = await webhook('payment_link.paid', second, 100);
      assert.equal(wrong.status, 200);
      assert.deepEqual(wrong.json(), { ignored: true });
      assert.equal((await status(second)).order.status, 'pending');
      const events = (await a.request('GET', `/organizations/${org}/audit/events`))
        .json<{ events: { event: string }[] }>()
        .events.map((e) => e.event);
      assert.ok(events.includes('registry.payment_refused'));

      // the webhook was missed: when the buyer checks, Razorpay's API says the link is paid
      links.get(second.order.reference)!.status = 'paid';
      const caught = await status(second);
      assert.equal(caught.order.status, 'paid');
      assert.equal(caught.order.paymentId, 'pay_LOOKUP1');
      s = await sales();
      assert.equal(s.settlement.entries.filter((e) => e.kind === 'sale').length, 2);

      // a refund in Razorpay reverses the first sale and ends its license
      const refund = await webhook('refund.processed', first, 2500000);
      assert.equal(refund.status, 200, refund.text);
      assert.equal((await status(first)).order.status, 'refunded');
      s = await sales();
      assert.equal(s.settlement.entries.filter((e) => e.kind === 'refund').length, 1);
      assert.equal(s.settlement.balances.find((x) => x.recipient === 'did:xo:asha')!.owed, 1750000);
      assert.equal(s.settlement.verified, true);
    } finally {
      await a.stop();
    }
  });
});
