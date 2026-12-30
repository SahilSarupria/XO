import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

// ---------------------------------------------------------------------------------------------------------------------------
// C9: an application's own contracts, the cases every SDK must agree on, and the catalogue the other SDKs carry

const SDKS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'sdks', 'app');

test('C9: the conformance cases are XO’s answers (the TypeScript SDK runs XO’s own code)', async () => {
  const doc = JSON.parse(await readFile(join(SDKS, 'conformance', 'cases.json'), 'utf8')) as {
    cases: { name: string; manifest: ApplicationManifest; problems: string[] }[];
  };
  assert.ok(doc.cases.length >= 20);
  for (const c of doc.cases) {
    const got = checkManifest(c.manifest);
    if (c.problems.length === 0) assert.deepEqual(got, [], c.name);
    for (const p of c.problems)
      assert.ok(
        got.some((g) => new RegExp(p).test(g)),
        `${c.name}: /${p}/ in ${JSON.stringify(got)}`,
      );
  }
});

test('C9: the catalogue the Python, Java and Go SDKs carry is what XO’s contracts generate', async () => {
  const { catalogueJson, COPIES } = await import('../scripts/generate-catalogue.js');
  const want = catalogueJson();
  for (const rel of COPIES)
    assert.equal(await readFile(join(SDKS, '..', '..', rel), 'utf8'), want, `${rel}: run packages/app-sdk/scripts/generate-catalogue.ts`);
});

// C9: the Python, Java and Go SDKs pass the same cases (each is skipped only where its toolchain is not installed)
const sdkRuns: [string, string, string[], string][] = [
  ['Python', 'python3', ['-m', 'unittest', 'discover', '-s', 'tests'], 'python'],
  ['Java', 'sh', ['./build.sh'], 'java'],
  ['Go', 'go', ['test', './...'], 'go'],
];
for (const [language, cmd, args, dir] of sdkRuns)
  test(`C9: the ${language} SDK passes the cases every SDK agrees on`, async (t) => {
    const { spawnSync } = await import('node:child_process');
    const tool = language === 'Java' ? 'javac' : cmd;
    if (
      spawnSync(tool, ['--version'], { stdio: 'ignore' }).error !== undefined &&
      spawnSync(tool, ['version'], { stdio: 'ignore' }).error !== undefined
    ) {
      t.skip(`${tool} is not installed here`);
      return;
    }
    const r = spawnSync(cmd, args, {
      cwd: join(SDKS, dir),
      encoding: 'utf8',
      timeout: 240_000,
      env: { ...process.env, GOFLAGS: '-count=1' },
    });
    assert.equal(r.status, 0, `${language}: ${r.stdout}\n${r.stderr}`);
  });
