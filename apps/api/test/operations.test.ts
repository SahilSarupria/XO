/**
 * P-5 — operating one instance: the metrics scrape (strict exposition format, the recovery gauges), request ids in responses and
 * logs, the off-site schedule, the start-up refusals, and that the alert rules only name series the instance exports.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FsObjectStore, createInstance, listOffsiteBackups, pushBackup, readOpsStatus, restoreDrill } from '@xo/instance';
import { startInstance } from '../src/instance/start.js';
import { InstanceMetrics } from '../src/instance/metrics.js';
import { offsitePlanFromEnv, registerRecoveryGauges, startOffsiteSchedule } from '../src/instance/offsite-schedule.js';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const lines: Record<string, unknown>[] = [];
const capture = {
  debug() {},
  info(message: string, fields?: Record<string, unknown>) {
    lines.push({ message, ...fields });
  },
  warn() {},
  error(message: string, fields?: Record<string, unknown>) {
    lines.push({ level: 'error', message, ...fields });
  },
  child() {
    return capture;
  },
} as never;

/** Prometheus text exposition 0.0.4, checked strictly: every sample belongs to a declared family, every family is declared once. */
function parseExposition(text: string): Map<string, { type: string; samples: { labels: string; value: number }[] }> {
  const families = new Map<string, { type: string; samples: { labels: string; value: number }[] }>();
  const help = new Set<string>();
  assert.ok(text.endsWith('\n'), 'ends with a newline');
  for (const line of text.slice(0, -1).split('\n')) {
    let m: RegExpExecArray | null;
    if ((m = /^# HELP ([a-zA-Z_:][a-zA-Z0-9_:]*) .+$/.exec(line)) !== null) {
      assert.ok(!help.has(m[1]!), `HELP ${m[1]} twice`);
      help.add(m[1]!);
    } else if ((m = /^# TYPE ([a-zA-Z_:][a-zA-Z0-9_:]*) (counter|gauge|histogram|summary|untyped)$/.exec(line)) !== null) {
      assert.ok(!families.has(m[1]!), `TYPE ${m[1]} twice`);
      families.set(m[1]!, { type: m[2]!, samples: [] });
    } else if (
      (m = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{(?:[a-zA-Z_][a-zA-Z0-9_]*="(?:[^"\\\n]|\\.)*",?)*\})? (-?[0-9.e+-]+|NaN|\+Inf|-Inf)$/.exec(
        line,
      )) !== null
    ) {
      const name = m[1]!;
      const family = families.get(name) ?? families.get(name.replace(/_(bucket|sum|count)$/, ''));
      assert.ok(family !== undefined, `sample ${name} has no TYPE before it`);
      family.samples.push({ labels: m[2] ?? '', value: Number(m[3]) });
    } else assert.fail(`not exposition format: ${JSON.stringify(line)}`);
  }
  return families;
}

test('P-5: the scrape is valid exposition format; the recovery gauges appear once a backup and a drill have run, read fresh from disk', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xo-p5-ops-'));
  try {
    const data = join(root, 'data');
    const storeDir = join(root, 'store');
    const env: NodeJS.ProcessEnv = {
      XO_DATA_DIR: data,
      XO_TRUST_MODE: 'development',
      XO_SCHEDULER: 'off',
      XO_OCR: 'off',
      XO_METRICS_TOKEN: 'scrape-token-p5',
      XO_AUDIT_ANCHOR_DIR: join(root, 'anchors'),
      XO_BACKUP_STORE: `file://${storeDir}`,
      XO_BACKUP_INTERVAL_HOURS: '0',
      XO_RESTORE_DRILL_INTERVAL_HOURS: '0',
    };
    const instance = await startInstance({ env, logger: capture, listen: { port: 0, host: '127.0.0.1' } });
    try {
      const scrape = async () => {
        const r = await fetch(`${instance.url}/metrics`, { headers: { authorization: 'Bearer scrape-token-p5' } });
        assert.equal(r.status, 200);
        return parseExposition(await r.text());
      };
      const before = await scrape();
      assert.equal(before.get('xo_http_requests_total')?.type, 'counter');
      assert.equal(before.get('xo_http_request_duration_seconds')?.type, 'histogram');
      assert.equal(before.has('xo_backup_last_success_timestamp_seconds'), false, 'no backup yet: the gauge is absent, not zero');

      // what `xo instance offsite push` and `… drill` do, against the same data folder while the instance runs
      const store = new FsObjectStore(storeDir);
      await pushBackup({ dataDir: data, store, xoVersion: '0.1.0' });
      assert.equal((await restoreDrill({ store, recordIn: data })).ok, true);
      await new Promise((r) => setTimeout(r, 5_100)); // the gauges re-read the status at most every 5 s
      const after = await scrape();
      const ts = after.get('xo_backup_last_success_timestamp_seconds')?.samples[0]?.value ?? 0;
      assert.ok(Math.abs(ts - Date.now() / 1000) < 120, 'the backup time is now');
      assert.equal(after.get('xo_backup_last_attempt_ok')?.samples[0]?.value, 1);
      assert.equal(after.get('xo_restore_drill_last_attempt_ok')?.samples[0]?.value, 1);
      assert.ok((after.get('xo_restore_drill_last_success_timestamp_seconds')?.samples[0]?.value ?? 0) > 0);
    } finally {
      await instance.stop();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('P-5: every response carries a request id, also in its log line; a safe proxy id is kept, an unsafe one replaced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xo-p5-rid-'));
  try {
    const env: NodeJS.ProcessEnv = {
      XO_DATA_DIR: join(root, 'data'),
      XO_TRUST_MODE: 'development',
      XO_SCHEDULER: 'off',
      XO_OCR: 'off',
      XO_AUDIT_ANCHOR_DIR: join(root, 'anchors'),
    };
    const instance = await startInstance({ env, logger: capture, listen: { port: 0, host: '127.0.0.1' } });
    try {
      const own = await fetch(`${instance.url}/workspaces`);
      const id = own.headers.get('x-request-id') ?? '';
      assert.match(id, /^req_[0-9a-f]{16}$/);
      const kept = await fetch(`${instance.url}/workspaces`, { headers: { 'x-request-id': 'edge-7f3a:42' } });
      assert.equal(kept.headers.get('x-request-id'), 'edge-7f3a:42');
      const bad = await fetch(`${instance.url}/workspaces`, { headers: { 'x-request-id': 'a"b <script>' } });
      assert.match(bad.headers.get('x-request-id') ?? '', /^req_/);
      await new Promise((r) => setTimeout(r, 50));
      const logged = lines.filter((l) => l['message'] === 'request');
      assert.ok(logged.some((l) => l['requestId'] === id && l['route'] === '/workspaces' && typeof l['status'] === 'number'));
      assert.ok(logged.some((l) => l['requestId'] === 'edge-7f3a:42'));
      assert.ok(!logged.some((l) => String(l['requestId']).includes('<')));
    } finally {
      await instance.stop();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('P-5: the schedule backs up, drills and refreshes the gauges, never overlapping; it stops cleanly', async () => {
  const root = await mkdtemp(join(tmpdir(), 'xo-p5-sched-'));
  try {
    const data = join(root, 'data');
    await createInstance(data, { xoVersion: '0.1.0' });
    const key = randomBytes(32);
    const plan = offsitePlanFromEnv({
      XO_BACKUP_STORE: `file://${join(root, 'store')}`,
      XO_BACKUP_ENCRYPTION_KEY: key.toString('base64'),
      XO_BACKUP_KEEP: '2',
    })!;
    assert.equal(plan.backupEveryMs, 24 * 3_600_000);
    assert.equal(plan.drillEveryMs, 168 * 3_600_000);
    const metrics = new InstanceMetrics({ version: 't' });
    const refresh = registerRecoveryGauges(metrics, data);
    const stop = startOffsiteSchedule({
      plan: { ...plan, backupEveryMs: 150, drillEveryMs: 400 },
      dataDir: data,
      xoVersion: '0.1.0',
      logger: capture,
      refresh,
      firstBackupAfterMs: 10,
      firstDrillAfterMs: 300,
    });
    await new Promise((r) => setTimeout(r, 2_000));
    stop();
    await new Promise((r) => setTimeout(r, 300));
    const backups = await listOffsiteBackups(plan.store);
    assert.ok(backups.length >= 1 && backups.length <= 2, `kept ${backups.length}`);
    assert.ok(
      backups.every((b) => b.key.endsWith('.xoenc')),
      'encrypted',
    );
    assert.equal((await readOpsStatus(data, 'restore-drill')).last?.ok, true);
    assert.match(metrics.render(), /xo_restore_drill_last_attempt_ok 1/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('P-5: configurations that cannot work stop start-up, naming the setting', async () => {
  assert.equal(offsitePlanFromEnv({}), undefined);
  assert.throws(
    () =>
      offsitePlanFromEnv({
        NODE_ENV: 'production',
        XO_BACKUP_STORE: 's3://b-1/x',
        XO_BACKUP_S3_ACCESS_KEY_ID: 'a',
        XO_BACKUP_S3_SECRET_ACCESS_KEY: 's',
      }),
    /XO_BACKUP_ENCRYPTION_KEY in production/,
  );
  assert.throws(
    () => offsitePlanFromEnv({ XO_BACKUP_STORE: 'file:///tmp/x', XO_BACKUP_INTERVAL_HOURS: 'daily' }),
    /XO_BACKUP_INTERVAL_HOURS/,
  );
  assert.throws(() => offsitePlanFromEnv({ XO_BACKUP_STORE: 'file:///tmp/x', XO_BACKUP_ENCRYPTION_KEY: 'c2hvcnQ=' }), /32 bytes/);
  const root = await mkdtemp(join(tmpdir(), 'xo-p5-refuse-'));
  try {
    await assert.rejects(
      startInstance({
        env: {
          XO_TRUST_MODE: 'development',
          XO_SCHEDULER: 'off',
          XO_OCR: 'off',
          XO_BACKUP_STORE: `file://${root}`,
          WORKSPACE_DATA_DIR: join(root, 'w'),
        },
        logger: capture,
        listen: { port: 0, host: '127.0.0.1' },
      }),
      /XO_BACKUP_STORE needs XO_DATA_DIR/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('P-5: the alert rules name only series the instance exports, and each runbook link lands on a section of the SLO document', async () => {
  const rules = await readFile(join(REPO, 'deploy/monitoring/alerts.yml'), 'utf8');
  const slo = await readFile(join(REPO, 'docs/operations/SLO.md'), 'utf8');
  const metrics = new InstanceMetrics({ version: 't' });
  metrics.observeRequest('GET', '/workspaces', 200, 0.01);
  const dir = await mkdtemp(join(tmpdir(), 'xo-p5-rules-'));
  try {
    await createInstance(join(dir, 'd'), { xoVersion: 't' });
    const store = new FsObjectStore(join(dir, 's'));
    await pushBackup({ dataDir: join(dir, 'd'), store, xoVersion: 't' });
    await restoreDrill({ store, recordIn: join(dir, 'd') });
    registerRecoveryGauges(metrics, join(dir, 'd'));
    const exported = new Set([...metrics.render().matchAll(/^# TYPE (\S+) /gm)].map((m) => m[1]!));
    const used = new Set([...rules.matchAll(/\b((?:xo|process|nodejs)_[a-z_]+?)(?:_bucket|_sum|_count)?\b(?=[{\s)])/g)].map((m) => m[1]!));
    assert.ok(used.size >= 6, `found ${[...used].join(', ')}`);
    for (const name of used) assert.ok(exported.has(name), `alerts.yml uses ${name}, which /metrics does not export`);
    const anchors = new Set(
      [...slo.matchAll(/^#{2,4} (.+)$/gm)].map((m) =>
        m[1]!
          .toLowerCase()
          .replace(/[^a-z0-9 -]/g, '')
          .trim()
          .replace(/ /g, '-'),
      ),
    );
    const runbooks = [...rules.matchAll(/runbook: docs\/operations\/SLO\.md#([a-z0-9-]+)/g)].map((m) => m[1]!);
    assert.ok(runbooks.length >= 8);
    for (const a of runbooks) assert.ok(anchors.has(a), `runbook #${a} has no section in SLO.md`);
    assert.equal((rules.match(/- alert: /g) ?? []).length, runbooks.length, 'every alert has a runbook');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
