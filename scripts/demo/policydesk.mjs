#!/usr/bin/env node
// PolicyDesk — a small, fictional policy-management application for trying XO (ADR 0093/0094). Demonstration only: every
// person, policy and number here is invented. No dependencies.
//
//   node scripts/demo/policydesk.mjs [--port 4610]
//
// What it offers XO (all under /api, with the header X-PolicyDesk-Key):
//   GET  /api/.well-known/xo-application.json   its Application XO manifest (xo.application/1)
//   GET  /api/policies                          every policy (JSON)        GET /api/policies.csv   the same, as a list
//   GET  /api/policies/:no                      one policy                 POST /api/policies/:no  update one (and tell XO)
//   GET  /api/quotes?policy=…                   find a renewal quote       POST /api/quotes        create one
// And for a person, at / : the policies, an "update" button per policy (which sends XO a policy.updated event), the quotes it
// holds, and "Ship v2" (changes its quote API, so XO proposes an upgrade).
import { createServer } from 'node:http';

const PORT = Number(process.argv[process.argv.indexOf('--port') + 1] || process.env.POLICYDESK_PORT || 4610);
export const DESK_KEY = process.env.POLICYDESK_KEY || 'demo-policydesk-key';

/** Fictional policies, chosen so each outcome appears: eligible, ineligible, missing information, a person to review. */
const policies = [
  ['HB-1001', 'Anika Rao', 'anika.rao@example.test', 'Home', 0, 21, 1840, 'yes'],
  ['HB-1002', 'Ben Okafor', 'ben.okafor@example.test', 'Home', 1, 14, 2210, 'yes'],
  ['HB-1003', 'Chloe Martin', 'chloe.martin@example.test', 'Motor', 4, 18, 1320, 'yes'],
  ['HB-1004', 'Dev Malhotra', 'dev.malhotra@example.test', 'Home', 0, 9, 2650, 'no'],
  ['HB-1005', 'Elena Petrova', 'elena.petrova@example.test', 'Contents', '', 12, 640, 'yes'],
  ['HB-1006', 'Farid Haddad', 'farid.haddad@example.test', 'Motor', 2, 27, 1180, 'yes'],
  ['HB-1007', 'Grace Lin', 'grace.lin@example.test', 'Home', 0, 75, 1990, 'yes'],
  ['HB-1008', 'Hugo Weber', 'hugo.weber@example.test', 'Home', 0, -6, 2440, 'yes'],
  ['HB-1009', 'Isha Kapoor', 'isha.kapoor@example.test', 'Landlord', 1, 25, 24800, 'yes'],
  ['HB-1010', 'Jonas Berg', 'jonas.berg@example.test', 'Contents', 0, 6, 520, 'yes'],
  ['HB-1011', 'Kemi Adeyemi', 'kemi.adeyemi@example.test', 'Motor', 3, 16, 1460, 'yes'],
  ['HB-1012', 'Luca Rossi', 'luca.rossi@example.test', 'Home', 0, 29, '', 'yes'],
].map(([no, holder, email, product, claims, days, premium, docs]) => ({
  policy_no: no,
  holder,
  email,
  product,
  claims_last_year: claims,
  days_to_renewal: days,
  annual_premium: premium,
  documents_complete: docs,
  status: 'active',
}));
const HEADERS = ['Policy No', 'Holder', 'Email', 'Product', 'Claims Last Year', 'Days To Renewal', 'Annual Premium', 'Documents Complete', 'Status'];
const KEYS = ['policy_no', 'holder', 'email', 'product', 'claims_last_year', 'days_to_renewal', 'annual_premium', 'documents_complete', 'status'];

const quotes = new Map(); // policy_no → { id, holder, at }
const events = []; // what PolicyDesk told XO
let version = '1.0.0';
let xo; // { url, key }: where XO is and the key XO gave PolicyDesk

export function manifest(v = version) {
  return {
    format: 'xo.application/1',
    name: 'PolicyDesk',
    version: v,
    system: 'crm',
    description: 'Where Harbour Insurance Brokers keeps its policies and renewal quotes (a demonstration application)',
    entities: [
      {
        name: 'policy',
        plural: 'policies',
        key: 'policy_no',
        fields: [
          { name: 'policy_no', role: 'identifier' },
          { name: 'holder', role: 'name' },
          { name: 'email', role: 'email' },
          { name: 'product', role: 'category' },
          { name: 'status', role: 'status' },
        ],
      },
      { name: 'quote', key: 'quote_id', fields: [{ name: 'quote_id', role: 'identifier' }, { name: 'policy_no', role: 'reference' }] },
    ],
    operations: [
      // the quote's own find comes first: it is how XO reads a created quote back
      {
        id: 'find_quote',
        capability: 'records.record.find',
        label: 'Find a renewal quote',
        method: 'GET',
        path: '/quotes',
        query: { policy: '{reference}' },
        outputs: { 'Record id': '/id', 'Record found': '/found', 'Record status': '/status' },
      },
      {
        id: 'create_quote',
        capability: 'records.record.create',
        label: 'Create renewal quote',
        method: 'POST',
        path: v === '1.0.0' ? '/quotes' : '/v2/renewal-quotes',
        body: { policy: '{reference}', holder: '{name}', email: '{email}' },
        outputs: { 'Record id': '/id' },
      },
      {
        id: 'update_policy',
        capability: 'records.record.update',
        label: 'Update policy status',
        method: 'POST',
        path: '/policies/{reference}',
        body: { status: '{status}' },
        outputs: { Updated: '/updated' },
      },
    ],
    events: [
      { name: 'policy.updated', entity: 'policy', description: 'a policy changed in PolicyDesk' },
      { name: 'quote.created', entity: 'quote', description: 'a renewal quote was created' },
    ],
  };
}

const csv = () =>
  [HEADERS.join(','), ...policies.map((p) => KEYS.map((k) => String(p[k]).replace(/,/g, ' ')).join(','))].join('\n') + '\n';

async function tellXo(event, data) {
  const at = new Date().toISOString();
  if (xo === undefined) return events.push({ at, event, data, outcome: 'not sent: XO has not given PolicyDesk its key yet' });
  try {
    const r = await fetch(`${xo.url}/apps/v1/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${xo.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ event, id: `${event}-${data.policy_no ?? ''}-${Date.now()}`, data }),
    });
    const body = await r.json().catch(() => ({}));
    events.push({
      at,
      event,
      data,
      outcome: r.ok
        ? `XO started ${body.started?.length ?? 0} workflow run(s)${(body.skipped ?? []).map((x) => `; one not started: ${x.why}`).join('')}; ${body.focus ?? ''}`
        : `XO answered ${r.status}: ${body.error?.message ?? ''}`,
    });
  } catch (e) {
    events.push({ at, event, data, outcome: `XO could not be reached: ${e.message}` });
  }
}

const page = () => `<!doctype html><html><head><meta charset="utf-8"><title>PolicyDesk (demo)</title>
<style>body{font:14px system-ui,sans-serif;margin:2rem;color:#1f2933}table{border-collapse:collapse}td,th{padding:.35rem .6rem;border-bottom:1px solid #e4e7eb;text-align:left}
.tag{background:#fef3c7;padding:.1rem .4rem;border-radius:4px}button{cursor:pointer}</style></head><body>
<h1>PolicyDesk <span class="tag">demo · v${version} · fictional data</span></h1>
<p>XO ${xo ? `connected at ${xo.url}` : 'not connected yet (run the demo setup)'} · <form style="display:inline" method="post" action="/admin/ship-v2"><button ${version !== '1.0.0' ? 'disabled' : ''}>Ship v2 (changes the quote API)</button></form></p>
<h2>Policies</h2><table><tr>${HEADERS.map((h) => `<th>${h}</th>`).join('')}<th></th></tr>
${policies.map((p) => `<tr>${KEYS.map((k) => `<td>${p[k]}</td>`).join('')}<td><form method="post" action="/admin/touch/${p.policy_no}"><button>Mark reviewed (tells XO)</button></form></td></tr>`).join('')}</table>
<h2>Renewal quotes</h2>${quotes.size === 0 ? '<p>None yet.</p>' : `<ul>${[...quotes].map(([no, q]) => `<li>${q.id} for ${no} (${q.holder}), ${q.at}</li>`).join('')}</ul>`}
<h2>What PolicyDesk told XO</h2>${events.length === 0 ? '<p>Nothing yet.</p>' : `<ul>${events.slice(-10).reverse().map((e) => `<li>${e.at} ${e.event} ${JSON.stringify(e.data)}: ${e.outcome}</li>`).join('')}</ul>`}
</body></html>`;

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', async () => {
    const url = new URL(req.url ?? '/', 'http://x');
    const send = (status, v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v));
    // the person's page, and the demo's own controls (no key: they are this application's own screens)
    if (req.method === 'GET' && url.pathname === '/') return res.writeHead(200, { 'content-type': 'text/html' }).end(page());
    if (req.method === 'POST' && url.pathname === '/admin/xo') {
      const b = JSON.parse(raw || '{}');
      xo = { url: String(b.url).replace(/\/+$/, ''), key: String(b.key) };
      return send(200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/admin/ship-v2') {
      version = '2.0.0';
      if (xo !== undefined)
        await fetch(`${xo.url}/apps/v1/changed`, { method: 'POST', headers: { authorization: `Bearer ${xo.key}` } }).catch(() => undefined);
      return res.writeHead(303, { location: '/' }).end();
    }
    const touch = /^\/admin\/touch\/([A-Z0-9-]+)$/.exec(url.pathname);
    if (req.method === 'POST' && touch !== null) {
      const p = policies.find((x) => x.policy_no === touch[1]);
      if (p !== undefined) {
        p.status = 'reviewed';
        await tellXo('policy.updated', { policy_no: p.policy_no });
      }
      return res.writeHead(303, { location: '/' }).end();
    }
    // the API XO calls
    if (req.headers['x-policydesk-key'] !== DESK_KEY) return send(401, { error: 'PolicyDesk needs its key in X-PolicyDesk-Key' });
    if (req.method === 'GET' && url.pathname === '/api/.well-known/xo-application.json') return send(200, manifest());
    if (req.method === 'GET' && url.pathname === '/api/policies') return send(200, { policies });
    if (req.method === 'GET' && url.pathname === '/api/policies.csv') return res.writeHead(200, { 'content-type': 'text/csv' }).end(csv());
    const one = /^\/api\/policies\/([A-Za-z0-9-]+)$/.exec(url.pathname);
    if (one !== null && one[1].startsWith('TEST-')) return send(200, { updated: true, test: true });
    if (one !== null) {
      const p = policies.find((x) => x.policy_no === one[1]);
      if (p === undefined) return send(404, { error: 'no such policy' });
      if (req.method === 'GET') return send(200, p);
      const b = JSON.parse(raw || '{}');
      if (typeof b.status === 'string' && b.status !== '') p.status = b.status;
      await tellXo('policy.updated', { policy_no: p.policy_no });
      return send(200, { updated: true, policy: p });
    }
    // TEST-… is PolicyDesk's test record: XO checks its operations on it; it is answered and never stored
    const isTest = (v) => typeof v === 'string' && v.startsWith('TEST-');
    if (req.method === 'GET' && url.pathname === '/api/quotes') {
      if (isTest(url.searchParams.get('policy'))) return send(200, { found: false });
      const q = quotes.get(url.searchParams.get('policy') ?? '');
      return send(200, q === undefined ? { found: false } : { found: true, id: q.id, status: 'open' });
    }
    const quotePath = version === '1.0.0' ? '/api/quotes' : '/api/v2/renewal-quotes';
    if (req.method === 'POST' && url.pathname === quotePath) {
      const b = JSON.parse(raw || '{}');
      if (isTest(b.policy)) return send(201, { id: 'RQ-TEST' });
      if (typeof b.policy !== 'string' || !policies.some((p) => p.policy_no === b.policy)) return send(400, { error: 'no such policy' });
      const existing = quotes.get(b.policy);
      const q = existing ?? { id: `RQ-${b.policy.slice(3)}-${quotes.size + 1}`, holder: b.holder, at: new Date().toISOString() };
      quotes.set(b.policy, q);
      if (existing === undefined) void tellXo('quote.created', { quote_id: q.id, policy_no: b.policy });
      return send(201, { id: q.id });
    }
    send(404, { error: `PolicyDesk has no ${req.method} ${url.pathname}` });
  });
});

if (import.meta.url === `file://${process.argv[1]}`) {
  server.listen(PORT, '127.0.0.1', () => console.log(`PolicyDesk (demo) on http://127.0.0.1:${PORT}  (key ${DESK_KEY})`));
}
export { server };
