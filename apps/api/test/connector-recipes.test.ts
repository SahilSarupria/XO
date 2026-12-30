/**
 * C4 — connector recipes for the first market's systems, each run against a fake of that system: what XO sends (its sign-in, its
 * escaping, its nested bodies, its XML) and how it reads the answer (a success that is not one, nothing found, amounts in paise,
 * Tally's signs and dates). The real systems are not called here: each recipe still needs a run against the real one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { PROVIDERS } from '@xo/capability-registry';
import { TestServer, withTempDir } from './test-helpers.js';
import { addIntegration, callOperation, putOperation, type IntegrationOperation } from '../src/capabilities/integrations.js';
import { listRecipes, makeRecipe, recipeById, recipeProblems } from '../src/capabilities/recipes.js';

const read = (req: IncomingMessage) =>
  new Promise<string>((r) => {
    const c: Buffer[] = [];
    req.on('data', (d: Buffer) => c.push(d));
    req.on('end', () => r(Buffer.concat(c).toString('utf8')));
  });

interface Seen {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
  headers: IncomingMessage['headers'];
}

function fakeVendors() {
  const seen: Seen[] = [];
  const tokenAuth: string[] = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const body = await read(req);
    const send = (status: number, v: unknown, type = 'application/json') =>
      res.writeHead(status, { 'content-type': type }).end(typeof v === 'string' ? v : JSON.stringify(v));
    if (url.pathname === '/oauth/token') {
      tokenAuth.push(String(req.headers['authorization'] ?? new URLSearchParams(body).get('client_secret') ?? ''));
      return send(200, { access_token: 'at-recipe-1', expires_in: 3600 });
    }
    seen.push({ method: req.method ?? '', path: decodeURIComponent(url.pathname), query: url.searchParams, body, headers: req.headers });
    const p = decodeURIComponent(url.pathname);
    // Google Sheets
    if (p.endsWith('/values/Leads!A:C:append')) return send(200, { updates: { updatedRange: 'Leads!A7:C7' } });
    if (p.endsWith('/values/Leads!A:D'))
      return send(200, {
        values: [
          ['Reference', 'Name', 'Email', 'Status'],
          ['R-1', 'Asha Rao', 'asha@x.example', 'open'],
        ],
      });
    // Zoho CRM
    if (p === '/crm/v6/Contacts/search')
      return url.searchParams.get('criteria') === '(Reference_No:equals:R\\(1\\))'
        ? send(200, { data: [{ id: 'z-1', Lead_Status: 'Contacted' }] })
        : res.writeHead(204).end();
    if (p === '/crm/v6/Contacts') {
      const d = (JSON.parse(body) as { data: Record<string, string>[] }).data[0]!;
      return d['Last_Name'] === '' || d['Last_Name'] === undefined
        ? send(200, { data: [{ status: 'error', code: 'MANDATORY_NOT_FOUND' }] })
        : send(201, { data: [{ status: 'success', details: { id: 'z-2' } }] });
    }
    // Zoho Books
    if (p === '/books/v3/invoices' && req.method === 'GET')
      return send(200, { code: 0, invoices: [{ invoice_id: 'zb-9', balance: 1180.5, due_date: '2026-12-31' }] });
    if (p === '/books/v3/invoices/zb-9/status/void') return send(200, { code: 0, message: 'The invoice has been voided.' });
    // Razorpay
    if (p === '/v1/payment_links') return send(200, { payment_links: [{ id: 'plink_1', status: 'created', amount_paid: 0 }, { id: 'x' }] });
    if (p === '/v1/payments/pay_1/refund') return send(200, { id: 'rfnd_1' });
    if (p === '/v1/payouts') return send(200, { id: 'pout_1' });
    // Slack
    if (p === '/api/chat.postMessage')
      return send(
        200,
        JSON.parse(body).text === 'nobody hears' ? { ok: false, error: 'not_in_channel' } : { ok: true, ts: '1767100000.000100' },
      );
    // G2g: the one message at that timestamp, read back
    if (p === '/api/conversations.history')
      return send(
        200,
        url.searchParams.get('oldest') === '1767100000.000100' && url.searchParams.get('latest') === '1767100000.000100'
          ? { ok: true, messages: [{ ts: '1767100000.000100', text: 'Run finished' }] }
          : { ok: true, messages: [] },
      );
    // HubSpot
    if (p === '/crm/v3/objects/contacts/asha@x.example') return send(200, { id: 'h-1', properties: { hs_lead_status: 'NEW' } });
    if (p.startsWith('/crm/v3/objects/contacts/')) return send(404, { status: 'error', category: 'OBJECT_NOT_FOUND' });
    if (p === '/crm/v3/objects/contacts') return send(201, { id: 'h-2' });
    // Salesforce
    if (p === '/services/data/v61.0/query') return send(200, { records: [{ Id: '003-1' }] });
    if (p === '/services/data/v61.0/sobjects/Contact/Reference__c/R-1') return res.writeHead(204).end();
    // QuickBooks
    if (p.endsWith('/query')) return send(200, { QueryResponse: { Invoice: [{ Id: '130', Balance: 250, DueDate: '2026-12-31' }] } });
    if (p.endsWith('/invoice')) return send(200, { Invoice: { Id: '131' } });
    // WhatsApp
    if (p.endsWith('/messages') && p.startsWith('/v21.0/')) return send(200, { messages: [{ id: 'wamid.1' }] });
    // Teams
    if (p.endsWith('/messages') && p.startsWith('/v1.0/teams/')) return send(201, { id: '1700000000000' });
    if (p.endsWith('/messages/1700000000000') && p.startsWith('/v1.0/teams/'))
      return send(200, { id: '1700000000000', body: { contentType: 'html', content: '<p>Done</p>' } });
    if (/\/messages\/\d+$/.test(p) && p.startsWith('/v1.0/teams/')) return send(404, { error: { code: 'NotFound' } });
    // Tally
    if (p === '/' && req.method === 'POST')
      return send(
        200,
        body.includes('$VoucherNumber = "S1&amp;2"')
          ? '<ENVELOPE><BODY><DATA><COLLECTION><VOUCHER VCHTYPE="Sales"><VOUCHERNUMBER>S1&amp;2</VOUCHERNUMBER><DATE>20261201</DATE><AMOUNT>-1180.00</AMOUNT></VOUCHER></COLLECTION></DATA></BODY></ENVELOPE>'
          : '<ENVELOPE><BODY><DATA><COLLECTION></COLLECTION></DATA></BODY></ENVELOPE>',
        'text/xml',
      );
    send(404, {});
  });
  return { server, seen, tokenAuth };
}

const SECRETS = { key: 'secret-key-123456', refreshToken: 'rt-recipe-123456', clientId: 'client-123', username: 'rzp_test_key1' };

test('C4: every recipe this build ships can be offered, and each named system in the registry has exactly its recipe', () => {
  const recipes = listRecipes();
  assert.deepEqual(
    recipes.map((r) => r.id),
    [
      'google_sheets',
      'hubspot',
      'microsoft_teams',
      'quickbooks',
      'razorpay',
      'salesforce',
      'slack',
      'tally',
      'whatsapp_business',
      'zoho_books',
      'zoho_crm',
    ],
  );
  for (const r of recipes) {
    assert.deepEqual(recipeProblems(r), [], r.id);
    const p = PROVIDERS.find((x) => x.id === r.id);
    assert.ok(p !== undefined && p.via === 'recipe', `${r.id} is in the registry as a recipe`);
    assert.deepEqual(
      [...new Set(r.operations.map((o) => o.capability))].sort(),
      p!.bindings.map((b) => b.capability).sort(),
      `${r.id}: the registry says what the recipe does`,
    );
  }
  for (const p of PROVIDERS.filter((x) => x.via === 'recipe')) assert.ok(recipeById(p.id) !== undefined, `${p.id} has its recipe`);
});

test('C4: options are checked, operations that need an option or money limits are held back, and say why', () => {
  const rz = recipeById('razorpay')!;
  const bare = makeRecipe(rz, { options: {}, take: undefined, limits: {} });
  assert.deepEqual(
    bare.operations.map((o) => o.label),
    ['Check a payment link by its reference'],
  );
  assert.deepEqual(bare.skipped, [
    { label: 'Refund a payment', why: 'it moves money: set the most one call and one run may move' },
    { label: 'Pay out to a fund account (RazorpayX)', why: 'it needs “RazorpayX account number (for payouts)”' },
  ]);
  const full = makeRecipe(rz, {
    options: { accountNumber: '7878780080316316' },
    take: undefined,
    limits: {
      'Refund a payment': { maxAmount: 5000, maxRunTotal: 50000 },
      'Pay out to a fund account (RazorpayX)': { maxAmount: 1000, maxRunTotal: 2000 },
    },
  });
  assert.equal(full.operations.length, 3);
  assert.deepEqual(full.auth, { kind: 'basic', username: '' });
  assert.throws(
    () => makeRecipe(rz, { options: { payoutMode: 'CHEQUE' }, take: undefined, limits: {} }),
    /Payout mode.*IMPS, NEFT, RTGS, UPI/,
  );
  assert.throws(() => makeRecipe(rz, { options: { colour: 'red' }, take: undefined, limits: {} }), /not an option of Razorpay/);
  assert.throws(() => makeRecipe(recipeById('zoho_books')!, { options: {}, take: undefined, limits: {} }), /Organisation id.*needed/);
  assert.throws(() => makeRecipe(rz, { options: {}, take: ['Fly to the moon'], limits: {} }), /no operation “Fly to the moon”/);
  // an option lands URL-encoded in an address, and as it is where it is the address
  const zc = makeRecipe(recipeById('zoho_crm')!, {
    options: { referenceField: 'Reference_No', dc: 'com.au' },
    take: undefined,
    limits: {},
  });
  assert.equal(zc.url, 'https://www.zohoapis.com.au/crm/v6');
  assert.deepEqual(zc.auth, {
    kind: 'oauth2',
    tokenUrl: 'https://accounts.zoho.com.au/oauth/v2/token',
    clientId: '',
    scope: 'ZohoCRM.modules.ALL',
    headerPrefix: 'Zoho-oauthtoken',
  });
});

test('C4: each recipe against a fake of its system: sign-in, escaping, nested bodies, XML, and how answers are read', async () => {
  const fake = fakeVendors();
  await new Promise<void>((r) => fake.server.listen(0, '127.0.0.1', () => r()));
  const port = (fake.server.address() as AddressInfo).port;
  const here = `http://127.0.0.1:${port}`;
  try {
    await withTempDir('xo-c4-', async (dir) => {
      const workspace = { workspaceId: 'ws_c4', identityId: 'u-1', createdAt: '2026-12-01T00:00:00Z' } as never;
      const masterKey = randomBytes(32);
      const c = { workspace, dataConfig: { dataRootDir: dir, credentials: async () => ({ masterKey }) } as never, env: {} };
      const egress = { allowPrivateNetwork: true };
      await mkdir(join(dir, 'ws_c4'), { recursive: true });

      // a recipe made into an integration, its address and token address pointed at the fake
      const connect = async (
        id: string,
        options: Record<string, string>,
        limits: Record<string, { maxAmount: number; maxRunTotal: number }> = {},
      ) => {
        const r = recipeById(id)!;
        const made = makeRecipe(r, { options, take: undefined, limits, clientId: SECRETS.clientId, username: SECRETS.username });
        const u = new URL(made.url);
        const auth = made.auth.kind === 'oauth2' ? { ...made.auth, tokenUrl: `${here}/oauth/token` } : made.auth;
        const i = await addIntegration(c, {
          name: `${r.name} ${randomBytes(2).toString('hex')}`,
          system: made.system,
          url: `${here}${u.pathname === '/' ? '' : u.pathname}`,
          auth,
          ...(Object.keys(r.credentials).includes('key') ? { key: SECRETS.key } : {}),
          ...(made.auth.kind === 'oauth2' ? { refreshToken: SECRETS.refreshToken } : {}),
          by: 'u-1',
          allowPrivate: true,
          recipe: id,
        });
        const ops: Record<string, IntegrationOperation> = {};
        for (const o of made.operations) ops[o.label] = await putOperation(c, i.integrationId, o);
        // a run gives each change its own idempotency key (its effect id)
        const call = (label: string, inputs: Record<string, string>, idempotencyKey?: string) =>
          callOperation(c, i.integrationId, ops[label]!.operationId, inputs, {
            egress,
            ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
          });
        assert.equal(i.recipe, id);
        return call;
      };
      const last = () => fake.seen[fake.seen.length - 1]!;

      // Google Sheets: a row appended as nested values; a row found on one page, by its first column
      const sheets = await connect('google_sheets', { spreadsheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', sheet: 'Leads' });
      const added = await sheets('Add a row (reference, name, email in columns A to C)', {
        reference: 'R-2',
        name: 'Ben',
        email: 'ben@x.example',
      });
      assert.equal(added.outputs['Record id'], 'Leads!A7:C7');
      assert.deepEqual(JSON.parse(last().body), { values: [['R-2', 'Ben', 'ben@x.example']] });
      assert.equal(last().query.get('valueInputOption'), 'USER_ENTERED');
      assert.equal(last().headers['authorization'], 'Bearer at-recipe-1');
      const row = await sheets('Find a row by its reference (column A; its status in column D)', { reference: 'R-1' });
      assert.deepEqual(row.outputs, { 'Record id': 'R-1', 'Record found': 'yes', 'Record status': 'open' });
      const noRow = await sheets('Find a row by its reference (column A; its status in column D)', { reference: 'R-404' });
      assert.equal(noRow.outputs['Record found'], 'no');

      // Zoho CRM: its own token word, criteria escaped, "nothing found" as a 204, a success that is not one
      const zoho = await connect('zoho_crm', { referenceField: 'Reference_No' });
      const z = await zoho('Find a record by your reference', { reference: 'R(1)' });
      assert.equal(last().headers['authorization'], 'Zoho-oauthtoken at-recipe-1');
      assert.deepEqual(z.outputs, { 'Record id': 'z-1', 'Record found': 'yes', 'Record status': 'Contacted' });
      const none = await zoho('Find a record by your reference', { reference: 'R-0' });
      assert.equal(none.ok, true, 'nothing found is an answer, not a failure');
      assert.equal(none.outputs['Record found'], 'no');
      const made = await zoho('Add a record', { reference: 'R-5', name: 'Rao', email: 'r@x.example' });
      assert.deepEqual(JSON.parse(last().body), { data: [{ Reference_No: 'R-5', Last_Name: 'Rao', Email: 'r@x.example' }] });
      assert.equal(made.outputs['Record id'], 'z-2');
      const refused = await zoho('Add a record', { reference: 'R-6', name: '', email: '' });
      assert.equal(refused.ok, false, 'Zoho answered 200 with an error: a failure');

      // Zoho Books: found by reference; a void read as succeeded
      const books = await connect('zoho_books', { organizationId: '60012345678' });
      const bill = await books('Find a bill by its reference number', { reference: 'B-1' });
      assert.equal(last().query.get('organization_id'), '60012345678');
      assert.deepEqual(bill.outputs, { 'Bill id': 'zb-9', 'Amount due': '1180.5', 'Due on': '2026-12-31' });
      assert.equal((await books('Void a bill', { bill: 'zb-9' })).outputs['Voided'], 'yes');

      // Razorpay: Basic sign-in, amounts in paise both ways, a payout with its own idempotency header
      const rzp = await connect(
        'razorpay',
        { accountNumber: '7878780080316316' },
        {
          'Refund a payment': { maxAmount: 5000, maxRunTotal: 50000 },
          'Pay out to a fund account (RazorpayX)': { maxAmount: 1000, maxRunTotal: 2000 },
        },
      );
      const link = await rzp('Check a payment link by its reference', { reference: 'R-1' });
      assert.equal(last().headers['authorization'], `Basic ${Buffer.from(`${SECRETS.username}:${SECRETS.key}`).toString('base64')}`);
      assert.deepEqual(link.outputs, { Paid: 'no', 'Amount paid': '0', 'Payment id': 'plink_1' }, 'a link only created is not paid');
      const refund = await rzp('Refund a payment', { payment: 'pay_1', amount: '1250.5' });
      assert.deepEqual(JSON.parse(last().body), { amount: 125050, speed: 'normal' });
      assert.equal(refund.outputs['Refund id'], 'rfnd_1');
      await rzp('Pay out to a fund account (RazorpayX)', { payee: 'fa_123', amount: '999' }, 'pay-1');
      assert.equal(last().headers['x-payout-idempotency'], 'pay-1');
      assert.deepEqual(JSON.parse(last().body), {
        account_number: '7878780080316316',
        fund_account_id: 'fa_123',
        amount: 99900,
        currency: 'INR',
        mode: 'IMPS',
        purpose: 'payout',
        queue_if_low_balance: true,
      });

      // Slack: "ok": false is a failure, whatever the status
      const slack = await connect('slack', { channel: 'C0123456789' });
      const slackPost = await slack('Post in the channel', { text: 'Run finished' });
      assert.equal(slackPost.outputs['Posted'], 'yes');
      // G2g: the message's timestamp is its id; reading back takes only that one message
      assert.equal(slackPost.outputs['Message id'], '1767100000.000100');
      const slackBack = await slack('Find a message it posted', { message: '1767100000.000100' });
      assert.deepEqual(slackBack.outputs, { Found: 'yes', Text: 'Run finished' });
      assert.equal(last().query.get('channel'), 'C0123456789');
      assert.equal(last().query.get('inclusive'), 'true');
      assert.equal((await slack('Find a message it posted', { message: '1767100000.000999' })).outputs['Found'], 'no');
      const quiet = await slack('Post in the channel', { text: 'nobody hears' });
      assert.equal(quiet.ok, false);

      // HubSpot: found by a unique property (404 = not there), and the reference kept when it is the email too
      const hub = await connect('hubspot', {});
      const h = await hub('Find a record by your reference', { reference: 'asha@x.example' });
      assert.equal(last().query.get('idProperty'), 'email');
      assert.deepEqual(h.outputs, { 'Record id': 'h-1', 'Record found': 'yes', 'Record status': 'NEW' });
      assert.equal((await hub('Find a record by your reference', { reference: 'nobody@x.example' })).outputs['Record found'], 'no');
      await hub('Add a record', { reference: 'new@x.example', name: 'Nia', email: 'other@x.example' });
      assert.deepEqual(JSON.parse(last().body), { properties: { email: 'new@x.example', firstname: 'Nia' } });

      // Salesforce: a quote in a reference cannot leave its string; an upsert by External ID answered 204
      const sf = await connect('salesforce', { domain: 'harbourtraders', referenceField: 'Reference__c', statusField: 'Status__c' });
      await sf('Find a record by your reference', { reference: "O'Brien" });
      assert.equal(last().query.get('q'), "SELECT Id FROM Contact WHERE Reference__c = 'O\\'Brien' LIMIT 1");
      assert.equal(
        (await sf('Set a record\u2019s status (matched by your reference)', { reference: 'R-1', status: 'Won' })).outputs['Updated'],
        'yes',
      );
      assert.deepEqual(JSON.parse(last().body), { Status__c: 'Won' });

      // QuickBooks: Basic client sign-in for its token; an empty due date left out
      const qb = await connect('quickbooks', { realmId: '9130354326847906', customerId: '58', itemId: '1' });
      const qbill = await qb('Find a bill by its number', { reference: '1001' });
      assert.deepEqual(qbill.outputs, { 'Bill id': '130', 'Amount due': '250', 'Due on': '2026-12-31' });
      assert.match(fake.tokenAuth.at(-1) ?? '', /^Basic /);
      await qb('Raise a bill', { reference: '1002', amount: '250', due: '' });
      const sent = JSON.parse(last().body) as Record<string, unknown>;
      assert.equal('DueDate' in sent, false);
      assert.deepEqual(sent['Line'], [
        { Amount: 250, DetailType: 'SalesItemLineDetail', SalesItemLineDetail: { ItemRef: { value: '1' }, Qty: 1, UnitPrice: 250 } },
      ]);

      // WhatsApp: a text reply, nested as the Cloud API takes it
      const wa = await connect('whatsapp_business', { phoneNumberId: '106540352242922' });
      const msg = await wa('Reply on WhatsApp (within 24 hours of their message)', { phone: '919800000000', text: 'Your renewal is due' });
      assert.equal(msg.outputs['Message id'], 'wamid.1');
      assert.deepEqual(JSON.parse(last().body), {
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: '919800000000',
        type: 'text',
        text: { body: 'Your renewal is due', preview_url: false },
      });

      // Teams: a post read back by the id it got
      const teams = await connect('microsoft_teams', {
        tenant: 'harbourtraders.onmicrosoft.com',
        teamId: 'fbe2bf47-16c8-47cf-b4a5-4b9b187c508b',
        channelId: '19:4a95f7d8db4c4e7fae857bcebe0623e6@thread.tacv2',
      });
      const teamsPost = await teams('Post in the channel', { text: 'Done' });
      assert.equal(teamsPost.outputs['Posted'], 'yes');
      assert.equal(teamsPost.outputs['Message id'], '1700000000000');
      assert.equal(
        last().path,
        '/v1.0/teams/fbe2bf47-16c8-47cf-b4a5-4b9b187c508b/channels/19:4a95f7d8db4c4e7fae857bcebe0623e6@thread.tacv2/messages',
      );
      const teamsBack = await teams('Find a message it posted', { message: '1700000000000' });
      assert.deepEqual(teamsBack.outputs, { Found: 'yes', Text: '<p>Done</p>' });
      assert.equal((await teams('Find a message it posted', { message: '1700000000999' })).outputs['Found'], 'no', '404: not there');

      // Tally: an XML query posted, the value escaped for TDL and for XML; the answer's sign and date read as XO keeps them
      const tally = await connect('tally', { address: 'http://192.168.1.20:9000', company: 'Harbour Traders' });
      const v = await tally('Find a sales voucher by its number', { reference: 'S"1&2' });
      assert.match(last().body, /<SVCURRENTCOMPANY>Harbour Traders<\/SVCURRENTCOMPANY>/);
      assert.match(String(last().headers['content-type']), /^text\/xml/);
      assert.deepEqual(v.outputs, { 'Bill id': 'S1&2', 'Amount due': '1180', 'Due on': '2026-12-01' });
      const nothing = await tally('Find a sales voucher by its number', { reference: 'S-404' });
      assert.equal(nothing.outputs['Bill id'], '');
    });
  } finally {
    fake.server.close();
  }
});

test('C4: a manager connects a recipe; the integration is ordinary, its secrets are never shown, money waits for limits', async () => {
  await withTempDir('xo-c4r-', async (dir) => {
    const server = await TestServer.start({
      workspaceDataDir: dir,
      credentials: {
        masterKey: randomBytes(32),
        clients: { google: undefined, microsoft: undefined },
        redirectUri: 'https://xo.example/cb',
      },
    });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const base = `/workspaces/${ws}/integrations`;
      const list = (await server.request('GET', `${base}/recipes`)).json<{
        recipes: { id: string; connected: boolean; operations: unknown[] }[];
      }>();
      assert.equal(list.recipes.length, 11);
      assert.ok(list.recipes.every((r) => !r.connected));
      assert.equal(
        (await server.request('POST', `${base}/recipes/razorpay`, { credentials: { username: 'rzp_live_1' } })).status,
        400,
        'the key secret is needed',
      );
      assert.equal((await server.request('POST', `${base}/recipes/nosuch`, {})).status, 404);
      const r = await server.request('POST', `${base}/recipes/razorpay`, {
        credentials: { username: 'rzp_live_1', key: 'very-secret-key-1' },
        limits: { 'Refund a payment': { maxAmount: 5000, maxRunTotal: 20000 } },
      });
      assert.equal(r.status, 201, r.bodyText);
      const made = r.json<{
        integration: { recipe: string; auth: { kind: string; username: string }; host: string };
        operations: { label: string; verified?: unknown; maxAmount?: number }[];
        skipped: { label: string; why: string }[];
      }>();
      assert.equal(made.integration.recipe, 'razorpay');
      assert.deepEqual(made.integration.auth, { kind: 'basic', username: 'rzp_live_1' });
      assert.equal(made.integration.host, 'api.razorpay.com');
      assert.deepEqual(
        made.operations.map((o) => [o.label, o.verified ?? null, o.maxAmount ?? null]),
        [
          ['Check a payment link by its reference', null, null],
          ['Refund a payment', null, 5000],
        ],
      );
      assert.deepEqual(made.skipped, [
        { label: 'Pay out to a fund account (RazorpayX)', why: 'it needs “RazorpayX account number (for payouts)”' },
      ]);
      assert.ok(!r.bodyText.includes('very-secret-key-1'), 'the key is never shown back');
      const after = (await server.request('GET', `${base}/recipes`)).json<{ recipes: { id: string; connected: boolean }[] }>();
      assert.equal(after.recipes.find((x) => x.id === 'razorpay')!.connected, true);
      // what XO can do now says so: through the integration, not checked yet
      const caps = (await server.request('GET', `/workspaces/${ws}/capabilities`)).json<{
        capabilities: { id: string; state: string; means: { providerId: string; integrationId?: string }[] }[];
      }>().capabilities;
      const refund = caps.find((x) => x.id === 'finance.refund.initiate')!;
      assert.equal(refund.state, 'unverified');
      assert.ok(
        refund.means.every((m) => m.providerId !== 'razorpay'),
        'the recipe is not offered again once connected',
      );
    } finally {
      await server.stop();
    }
  });
});
