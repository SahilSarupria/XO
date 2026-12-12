import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkManifest, XoAppClient, XoAppError, type ApplicationManifest } from '../src/index.js';

const good: ApplicationManifest = {
  format: 'xo.application/1',
  name: 'Desk',
  version: '1.0.0',
  system: 'crm',
  entities: [{ name: 'account', key: 'account_no', fields: [{ name: 'account_no', role: 'identifier' }] }],
  operations: [
    {
      id: 'find',
      capability: 'records.record.find',
      label: 'Find account',
      method: 'GET',
      path: '/accounts',
      query: { no: '{reference}' },
      outputs: { 'Record found': '/found' },
    },
    {
      id: 'make',
      capability: 'records.record.create',
      label: 'Create account',
      method: 'POST',
      path: '/accounts',
      body: { no: '{reference}' },
      outputs: { 'Record id': '/id' },
    },
  ],
  events: [{ name: 'account.changed', entity: 'account' }],
};

test('a manifest XO would accept has no problems; each refusal is said', () => {
  assert.deepEqual(checkManifest(good), []);
  const bad = checkManifest({
    ...good,
    version: 'one',
    operations: [
      { id: 'find', capability: 'records.record.find', label: 'x', method: 'POST', path: 'accounts', outputs: { Nope: '/x' } },
      { id: 'find', capability: 'records.teleport', label: 'x', method: 'GET', path: '/x', outputs: {} },
      {
        id: 'pay',
        capability: 'finance.payment.initiate',
        label: 'Pay',
        method: 'POST',
        path: '/pay',
        body: { to: '{payee}' },
        outputs: {},
      },
    ],
    events: [{ name: 'x', entity: 'ghost' }],
  });
  for (const want of [
    /semantic version/,
    /a read is a GET/,
    /never sends “reference”/,
    /not an output/,
    /starts with \//,
    /declared twice/,
    /not one of XO's capability contracts/,
    /needs "maxAmount"/,
    /no entity is named “ghost”/,
  ])
    assert.ok(
      bad.some((p) => want.test(p)),
      `${want}: ${bad.join(' | ')}`,
    );
});

test('the client sends the application key and reads XO’s errors', async () => {
  const seen: { url: string; auth: string; body?: string }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    seen.push({
      url,
      auth: (init.headers as Record<string, string>)['authorization']!,
      ...(init.body !== undefined ? { body: String(init.body) } : {}),
    });
    if (url.endsWith('/events'))
      return new Response(JSON.stringify({ error: { code: 'XO_INVALID_ARGUMENT', message: 'not declared' } }), { status: 400 });
    return new Response(
      JSON.stringify({ decision: 'd', package: 'p', version: '1', decided: true, answer: { Eligible: 'yes' }, agreement: [] }),
      { status: 200 },
    );
  }) as unknown as typeof fetch;
  const c = new XoAppClient('https://xo.example/', 'xoapp.ws.app_1.k', fake);
  const r = await c.decide('d', { days: 3 });
  assert.equal(r.answer['Eligible'], 'yes');
  assert.equal(seen[0]!.url, 'https://xo.example/apps/v1/decide');
  assert.equal(seen[0]!.auth, 'Bearer xoapp.ws.app_1.k');
  assert.deepEqual(JSON.parse(seen[0]!.body!), { decision: 'd', facts: { days: 3 } });
  await assert.rejects(c.event('nope'), (e: unknown) => e instanceof XoAppError && e.status === 400 && /not declared/.test(e.message));
  assert.throws(() => new XoAppClient('https://xo.example', 'xo_person_key'), /xoapp/);
});
