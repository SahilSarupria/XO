/**
 * O5 — Razorpay billing with GST invoices: a checkout makes a payment link for the plan's price with GST; Razorpay's signed webhook
 * (and only that) changes the plan; each payment is invoiced once, numbered in the financial year's series, with CGST and SGST in
 * the supplier's state and IGST in another; an export in another currency is zero-rated. (Against a fake Razorpay: a real test-mode
 * account is the operator's to connect.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { TestServer, withTempDir } from './test-helpers.js';
import { RazorpayBilling } from '../src/plans/razorpay.js';
import { chargeFor, financialYear, taxOf, validGstin } from '../src/plans/domain/invoices.js';

const SUPPLIER_GSTIN = '27AAPFU0939F1ZV';

test('O5: GSTIN check characters, the tax split by place of supply, the financial year, the charge with GST', () => {
  assert.equal(validGstin(SUPPLIER_GSTIN), true);
  assert.equal(validGstin('27AAPFU0939F1ZW'), false, 'a wrong check character');
  assert.equal(validGstin('99AAPFU0939F1ZV'), false, 'no such state');
  assert.deepEqual(taxOf(118_000, 'INR', '27', '27'), { taxable: 100_000, cgst: 9_000, sgst: 9_000, igst: 0, rate: 18 });
  assert.deepEqual(taxOf(118_000, 'INR', '27', '29'), { taxable: 100_000, cgst: 0, sgst: 0, igst: 18_000, rate: 18 });
  assert.deepEqual(taxOf(1_900, 'USD', '27', '27'), { taxable: 1_900, cgst: 0, sgst: 0, igst: 0, rate: 0 });
  assert.equal(financialYear(new Date('2027-03-31T12:00:00Z')), '26-27');
  assert.equal(financialYear(new Date('2027-04-01T00:00:00Z')), '27-28');
  assert.equal(chargeFor({ amount: 100_000, currency: 'INR' }), 118_000);
  assert.equal(chargeFor({ amount: 1_900, currency: 'USD' }), 1_900);
});

test('O5: checkout through Razorpay, its signed webhook changes the plan, each payment invoiced once with the right GST', async () => {
  await withTempDir('xo-o5-', async (dir) => {
    // a fake Razorpay: records payment link requests
    const links: { auth: string; body: Record<string, unknown> }[] = [];
    const rzp = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        links.push({ auth: String(req.headers['authorization']), body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: `plink_${links.length}`, short_url: `https://rzp.io/i/test${links.length}` }));
      });
    });
    await new Promise<void>((r) => rzp.listen(0, '127.0.0.1', r));
    const webhookSecret = 'whsec-razorpay-test';
    const billing = new RazorpayBilling({
      keyId: 'rzp_test_AbCdEf123',
      keySecret: 'test-secret-123',
      webhookSecret,
      baseUrl: `http://127.0.0.1:${(rzp.address() as AddressInfo).port}`,
      fetch: (u, i) => fetch(u, i),
    });
    await mkdir(dir, { recursive: true });
    const plansFile = join(dir, 'plans.json');
    await writeFile(
      plansFile,
      JSON.stringify({
        schema: 'xo.plans.v1',
        default: 'free',
        plans: {
          free: {
            name: 'Free',
            price: null,
            limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null },
          },
          team: {
            name: 'Team',
            price: { amount: 100_000, currency: 'INR', per: 'month' },
            limits: { runsPerMonth: null, modelCallsPerMonth: null, storageBytes: null, connectedSources: null, members: null },
          },
        },
      }),
    );
    const server = await TestServer.start({
      workspaceDataDir: join(dir, 'd'),
      billing,
      env: {
        XO_PLANS_FILE: plansFile,
        XO_BILLING_LEGAL_NAME: 'XO Technologies Private Limited',
        XO_BILLING_GSTIN: SUPPLIER_GSTIN,
        XO_BILLING_ADDRESS: 'Andheri East, Mumbai 400069',
        XO_BILLING_SAC: '998314',
      },
    });
    const hook = (body: string, sig?: string) =>
      server.request('POST', '/billing/webhook', Buffer.from(body), {
        authorization: '',
        'x-razorpay-signature': sig ?? createHmac('sha256', webhookSecret).update(body).digest('hex'),
      });
    const paid = (org: string, payId: string, amount = 118_000, currency = 'INR') =>
      JSON.stringify({
        event: 'payment_link.paid',
        payload: {
          payment_link: { entity: { id: 'plink_1', notes: { orgId: org, planId: 'team' }, amount_paid: amount, currency } },
          payment: { entity: { id: payId, amount, currency } },
        },
      });
    try {
      const org = (await server.request('POST', '/organizations', { name: 'Grow' })).json<{ orgId: string }>().orgId;
      // the billing details: a registered customer in Karnataka (another state: IGST)
      const bad = await server.request('PUT', `/organizations/${org}/billing-details`, {
        legalName: 'Grow Retail LLP',
        address: 'Indiranagar, Bengaluru',
        gstin: '29AAPFU0939F1ZX',
      });
      assert.equal(bad.status, 400, 'a GSTIN with a wrong check character is refused');
      const okd = await server.request('PUT', `/organizations/${org}/billing-details`, {
        legalName: 'Grow Retail LLP',
        address: 'Indiranagar, Bengaluru',
        stateCode: '29',
        email: 'accounts@grow.example',
      });
      assert.equal(okd.status, 200, okd.bodyText);

      const ask = await server.request('POST', `/organizations/${org}/plan`, { plan: 'team' });
      assert.equal(ask.status, 202, ask.bodyText);
      assert.equal(ask.json<{ checkoutUrl: string }>().checkoutUrl, 'https://rzp.io/i/test1');
      assert.equal(links[0]!.body['amount'], 118_000, 'the price with GST, in paise');
      assert.equal(links[0]!.body['currency'], 'INR');
      assert.deepEqual(links[0]!.body['notes'], { orgId: org, planId: 'team' });
      assert.equal(links[0]!.auth, `Basic ${Buffer.from('rzp_test_AbCdEf123:test-secret-123').toString('base64')}`);
      const plan = async () => (await server.request('GET', `/organizations/${org}/usage`)).json<{ plan: string }>().plan;
      assert.equal(await plan(), 'free', 'asking changes nothing');

      assert.equal((await hook(paid(org, 'pay_1'), '0'.repeat(64))).status, 401, 'an unsigned event is refused');
      const r1 = await hook(paid(org, 'pay_1'));
      assert.equal(r1.status, 200, r1.bodyText);
      assert.equal(await plan(), 'team');
      const again = await hook(paid(org, 'pay_1'));
      assert.equal(
        again.json<{ invoice: string }>().invoice,
        r1.json<{ invoice: string }>().invoice,
        'a repeated delivery: the same invoice',
      );

      const list = (await server.request('GET', `/organizations/${org}/invoices`)).json<{
        invoices: {
          invoiceId: string;
          number: string;
          tax: { cgst: number; sgst: number; igst: number };
          line: { taxable: number; sac: string };
          total: number;
          placeOfSupply: { stateCode: string };
        }[];
      }>().invoices;
      assert.equal(list.length, 1);
      const inv = list[0]!;
      assert.match(inv.number, /^XO\/\d{2}-\d{2}\/000001$/);
      assert.ok(inv.number.length <= 16, 'GST allows sixteen characters');
      assert.deepEqual([inv.line.taxable, inv.tax.igst, inv.tax.cgst, inv.total], [100_000, 18_000, 0, 118_000]);
      assert.equal(inv.placeOfSupply.stateCode, '29');
      assert.equal(inv.line.sac, '998314');

      // the customer moves to the supplier's state: the next payment splits CGST and SGST, numbered next in the series
      await server.request('PUT', `/organizations/${org}/billing-details`, {
        legalName: 'Grow Retail LLP',
        address: 'Pune',
        stateCode: '27',
      });
      await hook(paid(org, 'pay_2'));
      const second = (await server.request('GET', `/organizations/${org}/invoices`)).json<{
        invoices: { number: string; tax: { cgst: number; sgst: number; igst: number }; invoiceId: string }[];
      }>().invoices[0]!;
      assert.match(second.number, /\/000002$/);
      assert.deepEqual([second.tax.cgst, second.tax.sgst, second.tax.igst], [9_000, 9_000, 0]);
      const page = await server.request('GET', `/organizations/${org}/invoices/${second.invoiceId}?format=html`);
      assert.equal(page.status, 200);
      assert.match(page.bodyText, /Tax invoice/);
      assert.match(page.bodyText, /CGST 9%/);
      assert.match(page.bodyText, new RegExp(SUPPLIER_GSTIN));

      // an export in dollars: zero-rated
      await hook(paid(org, 'pay_3', 1_900, 'USD'));
      const third = (await server.request('GET', `/organizations/${org}/invoices`)).json<{
        invoices: { tax: { cgst: number; igst: number; rate: number }; total: number }[];
      }>().invoices[0]!;
      assert.deepEqual([third.tax.rate, third.tax.igst, third.total], [0, 0, 1_900]);

      // a refund ends the plan
      const refund = JSON.stringify({
        event: 'refund.processed',
        payload: { payment: { entity: { id: 'pay_1', notes: { orgId: org, planId: 'team' } } } },
      });
      assert.equal((await hook(refund)).status, 200);
      assert.equal(await plan(), 'free');
    } finally {
      await server.stop();
      await new Promise((r) => rzp.close(r));
    }
  });
});
