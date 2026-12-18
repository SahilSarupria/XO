/**
 * S5 — data residency by region, India first: the instance's region is checked against the cloud it runs on, every outside service
 * is stated with where it processes and how XO knows, and with XO_DATA_RESIDENCY=enforce the instance does not start outside its
 * country or with a service that would take customer data out of it; workspaces declare only a region in that country.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalFsBlobStore } from '@xo/storage';
import { checkInstanceLocation, type LocationCheck } from '../src/residency/instance-location.js';
import { countryOfHost, processingLocations } from '../src/residency/processing-locations.js';
import { residencyProblems } from '../src/residency/residency.js';
import { startInstance } from '../src/instance/start.js';
import { generateApiKey, hashApiKey } from '../src/auth/api-key.js';
import { settingSpec } from '@xo/instance';
import { REGIONS } from '../src/workspace/regions.js';
import { FsApiKeyStore } from '../src/auth/fs-api-key-store.js';

const silent = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return silent;
  },
} as never;
const MUMBAI: LocationCheck = { verified: true, cloud: 'aws', cloudRegion: 'ap-south-1', country: 'IN' };

test('S5: the cloud metadata services say where the machine is (AWS, Google Cloud, Azure, Oracle), or nothing does', async () => {
  const fake = (answers: Record<string, string>) =>
    (async (url: string, init: { method?: string; headers?: Record<string, string> }) => {
      const key = `${init.method ?? 'GET'} ${url}`;
      const hit = Object.entries(answers).find(([k]) => key.startsWith(k));
      if (hit === undefined) throw new Error('unreachable');
      return { ok: true, text: async () => hit[1] };
    }) as never;
  assert.deepEqual(
    await checkInstanceLocation(
      fake({
        'PUT http://169.254.169.254/latest/api/token': 'tok',
        'GET http://169.254.169.254/latest/meta-data/placement/region': 'ap-south-1',
      }),
    ),
    MUMBAI,
  );
  assert.deepEqual(
    await checkInstanceLocation(
      fake({ 'GET http://metadata.google.internal/computeMetadata/v1/instance/zone': 'projects/1/zones/asia-south1-b' }),
    ),
    {
      verified: true,
      cloud: 'gcp',
      cloudRegion: 'asia-south1',
      country: 'IN',
    },
  );
  assert.deepEqual(await checkInstanceLocation(fake({ 'GET http://169.254.169.254/metadata/instance/compute/location': 'centralindia' })), {
    verified: true,
    cloud: 'azure',
    cloudRegion: 'centralindia',
    country: 'IN',
  });
  assert.deepEqual(
    await checkInstanceLocation(fake({ 'GET http://169.254.169.254/opc/v2/instance/canonicalRegionName': 'ap-hyderabad-1' })),
    {
      verified: true,
      cloud: 'oci',
      cloudRegion: 'ap-hyderabad-1',
      country: 'IN',
    },
  );
  const none = await checkInstanceLocation(fake({}));
  assert.equal(none.verified, false);
});

test('S5: the setting offers exactly the regions workspaces can declare, each with its country', () => {
  const kind = settingSpec('XO_INSTANCE_REGION')?.kind;
  assert.ok(kind !== undefined && kind.type === 'enum');
  assert.deepEqual([...kind.values].sort(), REGIONS.map((r) => r.id).sort());
  assert.ok(REGIONS.every((r) => /^[A-Z]{2}$/.test(r.country)));
});

test('S5: each configured service is stated with where it processes and how XO knows', () => {
  assert.deepEqual(countryOfHost('email-smtp.ap-south-1.amazonaws.com'), { country: 'IN', region: 'ap-south-1' });
  assert.deepEqual(countryOfHost('xo.c9akciq32.ap-south-2.rds.amazonaws.com'), { country: 'IN', region: 'ap-south-2' });
  assert.deepEqual(countryOfHost('asia-south1-aiplatform.googleapis.com'), { country: 'IN', region: 'asia-south1' });
  assert.equal(countryOfHost('smtp.mailhost.example'), undefined);
  const env = {
    XO_INSTANCE_REGION: 'in-mumbai',
    XO_RESIDENCY: 'masked_hosted',
    XO_HOSTED_MODEL_PROVIDERS: 'anthropic',
    ANTHROPIC_API_KEY: 'k',
    OLLAMA_BASE_URL: 'http://ollama:11434',
    XO_SYSTEM_MAIL: 'smtp',
    XO_SYSTEM_MAIL_SMTP_HOST: 'email-smtp.ap-south-1.amazonaws.com',
    XO_KNOWLEDGE_STORE: 'postgres',
    XO_KNOWLEDGE_DATABASE_URL: 'postgres://xo:secret@db.acme.internal:5432/xo',
    XO_BACKUP_STORE: 's3',
    XO_BACKUP_S3_REGION: 'ap-south-1',
    XO_BILLING_PROVIDER: 'razorpay',
  };
  const s = Object.fromEntries(
    processingLocations(env, MUMBAI).map((p) => [p.id, [p.basis, p.country ?? null, p.inCountry, p.customerData]]),
  );
  assert.deepEqual(s, {
    instance: ['endpoint', 'IN', true, true],
    anthropic: ['provider_statement', 'GLOBAL', false, false],
    ollama: ['this_instance', 'IN', true, true],
    mail: ['endpoint', 'IN', true, true],
    'knowledge-database': ['this_instance', 'IN', true, true],
    backups: ['endpoint', 'IN', true, true],
    billing: ['provider_statement', 'IN', true, false],
  });
  const anthropic = processingLocations(env, MUMBAI).find((p) => p.id === 'anthropic')!;
  assert.match(anthropic.receives, /typed requests only/);
  assert.match(anthropic.source ?? '', /platform\.claude\.com/);
  assert.ok(!JSON.stringify(processingLocations(env, MUMBAI)).includes('secret'), 'no credential in the report');
  // a hosted model that may receive data as written (residency open), or mail in the United States, is outside
  assert.deepEqual(residencyProblems({ ...env, XO_DATA_RESIDENCY: 'enforce' }, MUMBAI), []);
  const us = residencyProblems({ ...env, XO_DATA_RESIDENCY: 'enforce', XO_SYSTEM_MAIL: 'postmark' }, MUMBAI);
  assert.equal(us.length, 1);
  assert.match(us[0]!, /Postmark .* processes outside IN/);
  const unknown = residencyProblems({ ...env, XO_DATA_RESIDENCY: 'enforce', XO_SYSTEM_MAIL_SMTP_HOST: 'smtp.mailhost.example' }, MUMBAI);
  assert.match(unknown[0]!, /XO_PROCESSING_LOCATIONS=mail=<COUNTRY>/);
  assert.deepEqual(
    residencyProblems(
      { ...env, XO_DATA_RESIDENCY: 'enforce', XO_SYSTEM_MAIL_SMTP_HOST: 'smtp.mailhost.example', XO_PROCESSING_LOCATIONS: 'mail=IN' },
      MUMBAI,
    ),
    [],
    'the operator states it',
  );
  assert.match(
    residencyProblems(
      { ...env, XO_DATA_RESIDENCY: 'enforce' },
      { verified: true, cloud: 'gcp', cloudRegion: 'us-central1', country: 'US' },
    )[0]!,
    /us-central1 \(US\), not in IN/,
  );
  assert.match(
    residencyProblems({ ...env, XO_DATA_RESIDENCY: 'enforce' }, { verified: false, reason: 'no cloud' })[0]!,
    /XO_INSTANCE_LOCATION_ATTESTED/,
  );
  assert.deepEqual(
    residencyProblems(
      { ...env, XO_DATA_RESIDENCY: 'enforce', XO_INSTANCE_LOCATION_ATTESTED: '1' },
      { verified: false, reason: 'no cloud' },
    ),
    [],
  );
});

async function withRoot<T>(fn: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'xo-s5-'));
  try {
    return await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const envFor = (root: string, extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({
  XO_DATA_DIR: join(root, 'data'),
  XO_TRUST_MODE: 'development',
  XO_SCHEDULER: 'off',
  XO_OCR: 'off',
  XO_AUDIT_ANCHOR_DIR: join(root, 'anchors'),
  XO_INSTANCE_REGION: 'in-mumbai',
  XO_DATA_RESIDENCY: 'enforce',
  ...extra,
});

test('S5: an India-region instance starts only in India, reports it, and keeps workspaces’ regions in India', async () => {
  await withRoot(async (root) => {
    const env = envFor(root);
    const instance = await startInstance({ env, logger: silent, listen: { port: 0, host: '127.0.0.1' }, locate: async () => MUMBAI });
    try {
      const key = generateApiKey();
      const created = await new FsApiKeyStore(new LocalFsBlobStore(env['API_KEYS_DIR']!)).create({
        keyHash: hashApiKey(key),
        identityId: 'owner',
        principalKind: 'service',
        createdAt: new Date().toISOString(),
      });
      assert.ok(created.ok);
      const call = async (method: string, path: string, body?: unknown) => {
        const r = await fetch(`${instance.url}${path}`, {
          method,
          headers: { authorization: `Bearer ${key}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: r.status, json: (await r.json()) as Record<string, unknown> };
      };
      assert.equal((await fetch(`${instance.url}/instance/residency`)).status, 401);
      const report = await call('GET', '/instance/residency');
      assert.equal(report.status, 200);
      assert.equal(report.json['mode'], 'enforce');
      assert.equal(report.json['country'], 'IN');
      assert.deepEqual(report.json['instance'], { ...MUMBAI, attested: false });
      assert.deepEqual(report.json['outside'], []);
      const regions = (await call('GET', '/regions')).json['regions'] as { id: string; country: string }[];
      assert.ok(regions.some((r) => r.id === 'in-mumbai' && r.country === 'IN'));

      assert.equal((await call('POST', '/workspaces', { name: 'EU', region: 'eu-frankfurt' })).status, 400);
      const ws = await call('POST', '/workspaces', { name: 'Claims', region: 'in-hyderabad' });
      assert.equal(ws.status, 201);
      const id = (ws.json as { workspaceId: string }).workspaceId;
      const settings = (await call('GET', `/workspaces/${id}/settings`)).json as {
        effect: { residency: { enforced: boolean; instanceCountry: string } };
      };
      assert.deepEqual([settings.effect.residency.enforced, settings.effect.residency.instanceCountry], [true, 'IN']);
    } finally {
      await instance.stop();
    }
  });
});

test('S5: with enforce, start-up stops on a machine outside the country, or with a service that takes data out of it', async () => {
  await withRoot(async (root) => {
    const start = (extra: Record<string, string>, where: LocationCheck) =>
      startInstance({ env: envFor(root, extra), logger: silent, listen: { port: 0, host: '127.0.0.1' }, locate: async () => where });
    await assert.rejects(
      start({}, { verified: true, cloud: 'aws', cloudRegion: 'us-east-1', country: 'US' }),
      /aws us-east-1 \(US\), not in IN/,
    );
    await assert.rejects(
      start({ XO_SYSTEM_MAIL: 'resend', XO_SYSTEM_MAIL_FROM: 'xo@acme.example', RESEND_API_KEY: 'k' }, MUMBAI),
      /Resend .* processes outside IN/,
    );
    await assert.rejects(start({}, { verified: false, reason: 'no cloud metadata service answered' }), /XO_INSTANCE_LOCATION_ATTESTED=1/);
    const attested = await start({ XO_INSTANCE_LOCATION_ATTESTED: '1' }, { verified: false, reason: 'no cloud metadata service answered' });
    await attested.stop();
  });
});
