/**
 * O2 — high availability as an active instance and standbys on one shared data folder:
 *
 *   - the failover lease: one active at a time; a clean stop hands over at once; an active that cannot renew stops itself BEFORE
 *     the lease lapses, so no standby is active while it may still write;
 *   - the PostgreSQL lease store (when XO_TEST_POSTGRES_URL names a database): one statement decides, by the database's clock;
 *   - a run in flight on a lost active is picked up by the new active at once, its keyed write sent again with the same key, and the
 *     destination sees one effect (two real processes, the first killed with SIGKILL);
 *   - two real API processes (with a database): one serves, the other stands by (503 on /readyz); the active is killed and the
 *     standby serves within the stated time, with what the active had acknowledged; the killed one comes back as a standby.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalFsBlobStore } from '@xo/storage';
import { engineRunner } from '../src/constructed/engine.js';
import { recoverRuns } from '../src/constructed/run-control.js';
import { FsApiKeyStore } from '../src/auth/fs-api-key-store.js';
import { generateApiKey, hashApiKey } from '../src/auth/api-key.js';
import {
  FailoverLease,
  MemoryCoordinationStore,
  PostgresLeaseStore,
  failoverSettings,
  standbyServer,
  takeoverWithinMs,
} from '../src/instance/coordination.js';
import { haComponent, haContext } from './fixtures/o2-workflow.js';
import { withTempDir } from './test-helpers.js';

const API_DIR = fileURLToPath(new URL('..', import.meta.url));
const PG = process.env['XO_TEST_POSTGRES_URL'];
const needsPg = PG === undefined ? 'XO_TEST_POSTGRES_URL is not set' : false;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('the failover lease: one active, a clean stop hands over at once, a standby waits', async () => {
  const store = new MemoryCoordinationStore();
  const a = new FailoverLease(store, { group: 'g', instanceName: 'host-a', leaseMs: 900 });
  const b = new FailoverLease(store, { group: 'g', instanceName: 'host-b', leaseMs: 900 });
  await a.becomeActive();
  assert.equal(a.status().role, 'active');
  a.keepActive(() => assert.fail('a keeps its lease while it renews'));
  let bActive = false;
  const bWaits = b.becomeActive().then(() => (bActive = true));
  await sleep(2_000);
  assert.equal(bActive, false, 'b stands by while a renews (over two lease lengths)');
  assert.equal(b.status().role, 'standby');
  const handedAt = performance.now();
  await a.stop();
  await bWaits;
  assert.ok(performance.now() - handedAt < 600, 'a clean stop hands over within one try');
  assert.equal(b.status().role, 'active');
  assert.equal(b.status().fence, 2, 'a new holder has a larger fence');
  assert.equal(b.status().takeoverWithinMs, takeoverWithinMs(900));
  await b.stop();
});

test('an active that cannot renew stops itself before its lease lapses, so no standby is active while it may still write', async () => {
  const store = new MemoryCoordinationStore();
  let cut = false;
  // a's way to the database is cut (b's is not): its renewals fail
  const aStore = {
    ...store,
    kind: store.kind,
    acquire: (...p: Parameters<typeof store.acquire>) => (cut ? Promise.reject(new Error('connection refused')) : store.acquire(...p)),
    release: store.release.bind(store),
    current: store.current.bind(store),
    close: store.close.bind(store),
  };
  const a = new FailoverLease(aStore, { group: 'g', instanceName: 'host-a', leaseMs: 1_200 });
  const b = new FailoverLease(store, { group: 'g', instanceName: 'host-b', leaseMs: 1_200 });
  await a.becomeActive();
  let lostAt: number | undefined;
  let why = '';
  a.keepActive((w) => {
    lostAt = performance.now();
    why = w;
  });
  await sleep(500);
  cut = true;
  const cutAt = performance.now();
  await b.becomeActive();
  const bAt = performance.now();
  assert.ok(lostAt !== undefined, 'a stopped itself');
  assert.match(why, /could not be renewed in time/);
  assert.ok(lostAt < bAt, `a stopped (${Math.round(lostAt - cutAt)} ms) before b became active (${Math.round(bAt - cutAt)} ms)`);
  assert.ok(bAt - cutAt <= takeoverWithinMs(1_200) + 400, `b took over within the stated time (${Math.round(bAt - cutAt)} ms)`);
  assert.equal(a.status().role, 'stopped');
  await b.stop();
});

test('the settings: on needs a group and a coordination database; the lease is bounded; a standby is alive and not ready', async () => {
  assert.equal(failoverSettings({}), undefined);
  assert.throws(() => failoverSettings({ XO_FAILOVER: 'on', XO_FAILOVER_GROUP: 'prod' }), /coordination database/);
  const s = failoverSettings({
    XO_FAILOVER: 'on',
    XO_FAILOVER_GROUP: 'prod',
    XO_KNOWLEDGE_STORE: 'postgres',
    XO_KNOWLEDGE_DATABASE_URL: 'postgres://k/db',
    XO_FAILOVER_LEASE_SECONDS: '2',
    XO_INSTANCE_NAME: 'eu-1',
  })!;
  assert.deepEqual(s, { group: 'prod', leaseMs: 5_000, instanceName: 'eu-1', connectionString: 'postgres://k/db' });
  assert.equal(takeoverWithinMs(15_000), 20_000);

  const lease = new FailoverLease(new MemoryCoordinationStore(), { group: 'prod', instanceName: 'eu-2', leaseMs: 15_000 });
  const server = standbyServer(() => lease.status());
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as net.AddressInfo).port;
  try {
    assert.equal((await get(port, '/health')).status, 200);
    const ready = await get(port, '/readyz');
    assert.equal(ready.status, 503);
    assert.match(ready.text, /"name":"failover","ok":false/);
    const other = await get(port, '/workspaces');
    assert.equal(other.status, 503);
    assert.equal(other.headers['retry-after'], '20');
  } finally {
    server.close();
  }
});

test(
  'the PostgreSQL lease store: one statement decides by the database clock; ten racing instances, one active',
  { skip: needsPg },
  async () => {
    const name = `test-${Date.now()}`;
    const s = PostgresLeaseStore.connect(PG!);
    try {
      const a = await s.acquire(name, 'a', 400);
      assert.equal(a?.holder, 'a');
      assert.equal(a?.fence, 1);
      assert.equal(await s.acquire(name, 'b', 400), undefined, 'held by a');
      const again = await s.acquire(name, 'a', 400);
      assert.equal(again?.fence, 1, 'renewing keeps the fence');
      assert.equal((await s.current(name))?.holder, 'a');
      await sleep(500);
      assert.equal(await s.current(name), undefined, 'lapsed by the database clock');
      const b = await s.acquire(name, 'b', 10_000);
      assert.deepEqual([b?.holder, b?.fence], ['b', 2]);
      await s.release(name, 'b');
      assert.equal((await s.acquire(name, 'c', 10_000))?.fence, 3, 'a release keeps the fence growing');
      await s.release(name, 'c');

      const racers = Array.from({ length: 10 }, () => PostgresLeaseStore.connect(PG!));
      try {
        const race = `${name}-race`;
        const won = await Promise.all(racers.map((r, i) => r.acquire(race, `r${i}`, 10_000)));
        assert.equal(won.filter((w) => w !== undefined).length, 1, 'exactly one of ten takes it');
      } finally {
        await Promise.all(racers.map((r) => r.close()));
      }
    } finally {
      await s.close();
    }
  },
);

test('a run in flight on a lost active is picked up at once by the new active, and the destination sees one effect', async () => {
  await withTempDir('xo-o2-run-', async (dir) => {
    // the other system: it dedupes on the idempotency key, as a destination that declares keys does
    const seen: string[] = [];
    const effects = new Set<string>();
    const destination = http.createServer((req, res) => {
      const key = String(req.headers['idempotency-key'] ?? '');
      seen.push(key);
      effects.add(key);
      res.end('{}');
    });
    await new Promise<void>((r) => destination.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(destination.address() as net.AddressInfo).port}/effect`;
    const child = spawn(process.execPath, ['--import', 'tsx', join('test', 'fixtures', 'o2-run-child.ts'), dir, url], {
      cwd: API_DIR,
      env: { PATH: process.env['PATH'] ?? '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (out += d.toString()));
    const exited = new Promise<void>((r) => child.on('exit', () => r()));
    try {
      await waitFor(
        () => out.includes('effect sent'),
        30_000,
        () => `the first process to send its effect:\n${out}`,
      );
      child.kill('SIGKILL');
      await exited;
      const killedAt = performance.now();

      const ctx = haContext(dir);
      const after = await engineRunner(ctx, {
        scope: 'constructed/cwf_ha',
        definitionId: 'cwf_ha',
        component: haComponent(),
        operations: {
          run_extension: async (_a, c) => {
            await fetch(url, { method: 'POST', headers: { 'idempotency-key': c.idempotencyKey ?? '' } });
            return { n: 1 };
          },
          record_decision: async () => ({ n: 2 }),
        },
      });
      const sweep = (stoppedOwner?: (o: string) => boolean) =>
        recoverRuns({
          ctx,
          workflowId: 'cwf_ha',
          component: haComponent(),
          runner: after.runner,
          store: after.store,
          authority: after.authority,
          held: async () => false,
          ...(stoppedOwner !== undefined ? { stoppedOwner } : {}),
        });
      assert.deepEqual(await sweep(), [], 'without the failover lease, the dead process’s live run lease is respected');
      const lease = await after.authority.current('run_ha');
      assert.ok(lease !== undefined && lease.owner.startsWith('api-'), 'the killed process still holds a live lease');
      const picked = await sweep((o) => o.startsWith('api-') && o === lease.owner);
      assert.deepEqual(picked, [{ runId: 'run_ha', interrupted: true, steps: ['first'], state: 'completed' }]);
      assert.ok(performance.now() - killedAt < 5_000, 'picked up at once, not when its 60-second lease lapsed');
      assert.equal(seen.length, 2, 'the write was sent again');
      assert.equal(seen[0], seen[1], 'with the same idempotency key');
      assert.equal(effects.size, 1, 'one effect: nothing lost, nothing doubled');
      assert.equal((await after.runner.status('run_ha')).state, 'completed');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      destination.close();
    }
  });
});

test(
  'two API processes on one data folder: one serves, the other stands by and takes over within the stated time',
  { skip: needsPg, timeout: 180_000 },
  async () => {
    await withTempDir('xo-o2-pair-', async (root) => {
      const group = `pair-${Date.now()}`;
      const keysDir = join(root, 'keys');
      const key = generateApiKey();
      const made = await new FsApiKeyStore(new LocalFsBlobStore(keysDir)).create({
        keyHash: hashApiKey(key),
        identityId: 'o2-operator',
        principalKind: 'service',
        createdAt: new Date().toISOString(),
      });
      assert.ok(made.ok);
      const leaseSeconds = 5;
      const envFor = (name: string, port: number): Record<string, string> => ({
        PATH: process.env['PATH'] ?? '',
        HOST: '127.0.0.1',
        PORT: String(port),
        XO_DATA_DIR: join(root, 'shared'),
        API_KEYS_DIR: keysDir,
        XO_FAILOVER: 'on',
        XO_FAILOVER_GROUP: group,
        XO_FAILOVER_LEASE_SECONDS: String(leaseSeconds),
        XO_COORDINATION_DATABASE_URL: PG!,
        XO_INSTANCE_NAME: name,
        XO_INSTANCE_OPERATORS: 'o2-operator',
        XO_LOG_LEVEL: 'info',
        NODE_ENV: 'development',
        XO_TRUST_MODE: 'development',
      });
      const [pa, pb] = [await freePort(), await freePort()];
      const a = launch(envFor('host-a', pa));
      await waitFor(
        () => a.output().includes('listening on'),
        60_000,
        () => `a to serve:\n${a.output()}`,
      );
      const b = launch(envFor('host-b', pb));
      let c: Child | undefined;
      try {
        await waitFor(
          () => b.output().includes('standing by on'),
          60_000,
          () => `b to stand by:\n${b.output()}`,
        );
        assert.equal((await get(pa, '/readyz')).status, 200, 'the active is ready');
        assert.equal((await get(pb, '/readyz')).status, 503, 'the standby is not');
        assert.equal((await get(pb, '/health')).status, 200, 'but alive');
        const avail = await get(pa, '/instance/availability', key);
        assert.equal(avail.status, 200, avail.text);
        const av = JSON.parse(avail.text) as { mode: string; role: string; group: string; takeoverWithinSeconds: number };
        assert.deepEqual([av.mode, av.role, av.group, av.takeoverWithinSeconds], ['failover', 'active', group, 7]);

        // work the active acknowledged is there after it is lost
        const ws = await post(pa, '/workspaces', key, {});
        assert.equal(ws.status, 201, ws.text);
        const workspaceId = (JSON.parse(ws.text) as { workspaceId: string }).workspaceId;

        a.proc.kill('SIGKILL');
        await a.exited;
        const lostAt = performance.now();
        await waitFor(
          () => b.output().includes('listening on'),
          60_000,
          () => `b to take over:\n${b.output()}`,
        );
        const tookOverMs = performance.now() - lostAt;
        await waitForAsync(async () => (await get(pb, '/readyz')).status === 200, 30_000, 'b to be ready');
        const readyMs = performance.now() - lostAt;
        const stated = takeoverWithinMs(leaseSeconds * 1000);
        assert.ok(tookOverMs <= stated + 2_000, `b took the lease in ${Math.round(tookOverMs)} ms (stated ${stated} ms)`);
        process.stdout.write(
          `# O2 failover: lease ${leaseSeconds}s, active again in ${Math.round(tookOverMs)} ms, ready in ${Math.round(readyMs)} ms\n`,
        );
        const got = await get(pb, `/workspaces/${workspaceId}`, key);
        assert.equal(got.status, 200, `the workspace a acknowledged is served by b: ${got.text}`);

        // the lost one comes back as a standby
        c = launch(envFor('host-a', pa));
        await waitFor(
          () => c!.output().includes('standing by on'),
          60_000,
          () => `a to come back as a standby:\n${c!.output()}`,
        );
        assert.equal((await get(pa, '/readyz')).status, 503);
        assert.equal((await get(pb, '/readyz')).status, 200);

        // a clean stop of the active hands over at once
        b.proc.kill('SIGTERM');
        await b.exited;
        const stoppedAt = performance.now();
        await waitFor(
          () => c!.output().includes('listening on'),
          60_000,
          () => `a to take over after a clean stop:\n${c!.output()}`,
        );
        assert.ok(performance.now() - stoppedAt < stated, 'a clean stop hands over sooner than a lost active');
        assert.equal((await get(pa, `/workspaces/${workspaceId}`, key)).status, 200);
      } finally {
        for (const p of [a, b, c]) if (p !== undefined) await stopChild(p);
      }
    });
  },
);

// ---- helpers

interface Child {
  readonly proc: ChildProcess;
  readonly output: () => string;
  readonly exited: Promise<number | null>;
}

function launch(env: Record<string, string>): Child {
  let out = '';
  const proc = spawn(process.execPath, ['--import', 'tsx', join('src', 'index.ts')], {
    cwd: API_DIR,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout?.on('data', (d: Buffer) => (out += d.toString()));
  proc.stderr?.on('data', (d: Buffer) => (out += d.toString()));
  const exited = new Promise<number | null>((resolve) => proc.on('exit', (code) => resolve(code)));
  return { proc, output: () => out, exited };
}

async function stopChild(c: Child): Promise<void> {
  if (c.proc.exitCode === null && c.proc.signalCode === null) {
    c.proc.kill('SIGKILL');
    await c.exited;
  }
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(port));
    });
  });
}

async function waitFor(predicate: () => boolean, ms: number, what: string | (() => string)): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${typeof what === 'string' ? what : what()}`);
    await sleep(50);
  }
}

async function waitForAsync(predicate: () => Promise<boolean>, ms: number, what: string): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await predicate().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

function call(
  port: number,
  method: string,
  path: string,
  key?: string,
  body?: unknown,
): Promise<{ status: number; text: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          ...(key !== undefined ? { authorization: `Bearer ${key}` } : {}),
          ...(data ? { 'content-type': 'application/json', 'content-length': String(data.length) } : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), headers: res.headers }));
      },
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const get = (port: number, path: string, key?: string) => call(port, 'GET', path, key);
const post = (port: number, path: string, key: string, body: unknown) => call(port, 'POST', path, key, body);
