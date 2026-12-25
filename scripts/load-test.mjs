#!/usr/bin/env node
// O12 — load test: how many workspaces, sources and runs an hour one XO instance carries, at a stated latency. No dependencies.
//
//   node scripts/load-test.mjs --local [--workspaces 20] [--sources 3] [--ramp 1,2,4,8,16] [--runs-per-level 40] [--target-p95-ms 1000]
//   node scripts/load-test.mjs --url https://xo.example.com --key xoak_... [--keys k1,k2,…] [same options]
//
// --local builds nothing: it starts apps/api (built with `npm run build`) on this computer exactly as `npm run dev` does, in a
// fresh data directory with its own access key and the per-client rate limit off, and stops it at the end; it also samples the
// server process's memory and CPU. --url targets a running instance (the reference host); give several --keys to spread the load
// over clients, because each access key is limited per minute (a 429 is reported as throttled, not as a failure of capacity).
//
// What it does, in this order, and measures for every request (status and time):
//   1. creates the workspaces;
//   2. uploads and compiles the sources in each (a small procedure each, every one different), approves the first one's
//      capabilities, makes a workflow from it and checks it is ready;
//   3. at each concurrency of the ramp, drives runs to completion: starts a run, approves each of its steps as a person would,
//      and reads the workflow, as Studio does.
// It reports throughput (workspaces, sources and completed runs an hour) at each concurrency, request latency percentiles per
// operation, errors by status, and the highest concurrency whose p95 stayed within the target: the capacity at that latency.
// Writes Markdown and JSON with --out / --json. Exit 0 when nothing failed, 1 otherwise.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, tmpdir, totalmem, arch } from 'node:os';
import { join, dirname } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    url: { type: 'string' },
    key: { type: 'string' },
    keys: { type: 'string' },
    local: { type: 'boolean', default: false },
    port: { type: 'string', default: '4187' },
    workspaces: { type: 'string', default: '20' },
    sources: { type: 'string', default: '3' },
    ramp: { type: 'string', default: '1,2,4,8,16' },
    'runs-per-level': { type: 'string', default: '40' },
    'target-p95-ms': { type: 'string', default: '1000' },
    out: { type: 'string' },
    json: { type: 'string' },
  },
});
const int = (name, min) => {
  const n = Number(values[name]);
  if (!Number.isInteger(n) || n < min) {
    console.error(`--${name} is a whole number of at least ${min}`);
    process.exit(2);
  }
  return n;
};
const W = int('workspaces', 1);
const S = int('sources', 1);
const PER_LEVEL = int('runs-per-level', 1);
const TARGET = int('target-p95-ms', 1);
const RAMP = values.ramp.split(',').map((x) => Number(x));
if (RAMP.length === 0 || RAMP.some((x) => !Number.isInteger(x) || x < 1)) {
  console.error('--ramp is a list of whole numbers, e.g. 1,2,4,8');
  process.exit(2);
}
if (!values.local && (values.url === undefined || (values.key === undefined && values.keys === undefined))) {
  console.error('usage: node scripts/load-test.mjs --local [...] | --url <instance url> --key <access key> [--keys k1,k2] [...]');
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const quantile = (xs, q) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
};

// ---- the instance under test ----------------------------------------------------------------------------------------------------
let server;
let base;
let keys;
let dataDir;
async function waitFor(url, ms = 60_000) {
  const until = Date.now() + ms;
  for (;;) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // not up yet
    }
    if (server !== undefined && server.exitCode !== null) throw new Error('the server stopped before it answered');
    if (Date.now() > until) throw new Error(`${url} did not answer within ${ms / 1000} s`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
async function startLocal() {
  if (!existsSync(join(root, 'apps/api/dist/index.js'))) throw new Error('build first: npm run build');
  dataDir = mkdtempSync(join(tmpdir(), 'xo-load-'));
  const issued = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/manage-keys.ts', 'issue', 'load-user', '--kind', 'human', '--dir', join(dataDir, 'keys')],
    {
      cwd: join(root, 'apps/api'),
      encoding: 'utf8',
    },
  );
  const key = `${issued.stdout ?? ''}${issued.stderr ?? ''}`.match(/xoak_[A-Za-z0-9_-]+/)?.[0];
  if (key === undefined) throw new Error(`could not issue an access key: ${issued.stderr}`);
  const port = values.port;
  server = spawn(process.execPath, ['run-api.mjs'], {
    cwd: join(root, 'apps/api'),
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      PORT: port,
      HOST: '127.0.0.1',
      API_KEYS_DIR: join(dataDir, 'keys'),
      WORKSPACES_DIR: join(dataDir, 'workspaces'),
      WORKSPACE_DATA_DIR: join(dataDir, 'workspace-data'),
      XO_TRUST_MODE: 'development',
      XO_SOURCE_FOLDER_ROOTS: '',
      XO_API_CLIENT_RATE_LIMIT_PER_MINUTE: '0',
    },
  });
  let err = '';
  server.stderr.on('data', (c) => (err = (err + c.toString()).slice(-4000)));
  server.on('exit', (code) => {
    if (code !== 0 && code !== null && !stopping) console.error(`the server stopped (exit ${code}):\n${err}`);
  });
  base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/health`);
  keys = [key];
}
let stopping = false;
function stopLocal() {
  stopping = true;
  if (server !== undefined) server.kill('SIGTERM');
  if (dataDir !== undefined) rmSync(dataDir, { recursive: true, force: true });
}

// server memory and CPU, from /proc (Linux, --local only)
const samples = [];
let sampler;
function sampleServer() {
  if (server === undefined || platform() !== 'linux') return;
  const tick = Number(spawnSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }).stdout.trim()) || 100;
  const read = () => {
    try {
      const stat = readFileSync(`/proc/${server.pid}/stat`, 'utf8').split(') ')[1].split(' ');
      const status = readFileSync(`/proc/${server.pid}/status`, 'utf8');
      const rssKb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
      samples.push({ at: performance.now(), cpuS: (Number(stat[11]) + Number(stat[12])) / tick, rssMb: rssKb / 1024 });
    } catch {
      // the process ended
    }
  };
  read();
  sampler = setInterval(read, 500);
}

// ---- requests, timed -----------------------------------------------------------------------------------------------------------
const timings = new Map(); // operation -> ms[]
const errors = new Map(); // `${operation} ${status}` -> count
let throttled = 0;
let next = 0;
async function call(op, method, path, body, raw) {
  const key = keys[next++ % keys.length];
  const t = performance.now();
  let status = 0;
  let text = '';
  try {
    const r = await fetch(`${base}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(raw ? { 'content-type': 'application/octet-stream' } : body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: raw ? body : JSON.stringify(body) } : {}),
    });
    status = r.status;
    text = await r.text();
  } catch (e) {
    text = String(e);
  }
  const ms = performance.now() - t;
  if (!timings.has(op)) timings.set(op, []);
  timings.get(op).push(ms);
  if (status === 429) throttled++;
  if (status < 200 || status >= 300) {
    const k = `${op} ${status || 'network'}`;
    errors.set(k, (errors.get(k) ?? 0) + 1);
    return { ok: false, status, text };
  }
  return { ok: true, status, json: text === '' ? {} : JSON.parse(text) };
}
async function pool(n, items, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

const procedure = (w, s) =>
  `# Procedure ${w}-${s}\n\n| Step | What to do | Done when | Owner |\n|---|---|---|---|\n| 1 | Check request ${w}-${s} against the register. | The request matches the register. | Desk lead |\n| 2 | Record the outcome of request ${w}-${s}. | The outcome is recorded. | Desk lead |\n`;

// ---- the load ----------------------------------------------------------------------------------------------------------------
const phases = [];
const phase = async (name, count, fn) => {
  const t = performance.now();
  const done = await fn();
  const s = (performance.now() - t) / 1000;
  phases.push({ name, count, done, seconds: round(s, 2), perHour: s > 0 ? Math.round((done / s) * 3600) : null });
};

async function run() {
  const health = await fetch(`${base}/health`)
    .then((r) => r.json())
    .catch(() => ({}));
  const workspaces = [];
  await phase('workspaces created', W, async () => {
    await pool(
      Math.max(...RAMP),
      Array.from({ length: W }, (_, i) => i),
      async (i) => {
        const r = await call('create workspace', 'POST', '/workspaces', { name: `load-${i}` });
        if (r.ok) workspaces.push({ id: r.json.workspaceId, i });
      },
    );
    return workspaces.length;
  });
  const ready = [];
  let compiled = 0;
  await phase('sources uploaded and compiled (and each workspace’s workflow made ready)', W * S, async () => {
    await pool(Math.max(...RAMP), workspaces, async (w) => {
      const b = `/workspaces/${w.id}`;
      let first;
      for (let s = 0; s < S; s++) {
        const up = await call('upload source', 'POST', `${b}/sources?filename=procedure-${s}.md`, Buffer.from(procedure(w.i, s)), true);
        if (!up.ok) continue;
        const c = await call('compile source', 'POST', `${b}/sources/${up.json.sourceId}/compile`);
        if (!c.ok) continue;
        compiled++;
        if (first === undefined) first = c.json.compilationId;
      }
      if (first === undefined) return;
      const inv = await call('read capabilities', 'GET', `${b}/compilations/${first}/capability-inventory`);
      for (const cap of inv.ok ? inv.json.inventory.capabilities : [])
        await call('approve capability', 'POST', `${b}/compilations/${first}/capabilities/${encodeURIComponent(cap.capabilityId)}/approve`);
      const wf = await call('make workflow', 'POST', `${b}/workflow-entities`, {
        compilationId: first,
        name: `Procedure ${w.i}`,
        goal: { text: `Handle request ${w.i}` },
      });
      if (!wf.ok) return;
      const id = wf.json.workflow.workflowId;
      const r = await call('check readiness', 'POST', `${b}/workflow-entities/${id}/readiness`, {});
      if (r.ok) ready.push({ b, wf: `${b}/workflow-entities/${id}` });
    });
    return compiled;
  });
  if (ready.length === 0) throw new Error('no workflow became ready: see the errors below');

  const levels = [];
  for (const c of RAMP) {
    const before = new Map([...timings].map(([k, v]) => [k, v.length]));
    const runLatency = [];
    let completed = 0;
    const t = performance.now();
    await pool(
      c,
      Array.from({ length: PER_LEVEL }, (_, i) => ready[i % ready.length]),
      async (w) => {
        const t0 = performance.now();
        const s = await call('start run', 'POST', `${w.wf}/runs`, { input: {} });
        if (!s.ok) return;
        const runId = s.json.runId;
        for (let step = 0; step < 6; step++) {
          const d = await call('read workflow', 'GET', w.wf);
          if (!d.ok) return;
          const run = d.json.runs.find((r) => r.runId === runId);
          if (run !== undefined && run.state === 'completed') {
            completed++;
            runLatency.push(performance.now() - t0);
            return;
          }
          const ap = d.json.pendingApprovals.find((a) => a.runId === runId);
          if (ap === undefined) {
            await new Promise((r) => setTimeout(r, 50));
            continue;
          }
          await call('approve step', 'POST', `${w.wf}/runs/${runId}/approvals/${ap.approvalId}`, { action: 'approve' });
        }
      },
    );
    const s = (performance.now() - t) / 1000;
    const level = [...timings].flatMap(([k, v]) => v.slice(before.get(k) ?? 0));
    levels.push({
      concurrency: c,
      runs: PER_LEVEL,
      completed,
      seconds: round(s, 2),
      runsPerHour: Math.round((completed / s) * 3600),
      requestP50Ms: round(quantile(level, 0.5)),
      requestP95Ms: round(quantile(level, 0.95)),
      requestP99Ms: round(quantile(level, 0.99)),
      runP95Ms: round(quantile(runLatency, 0.95)),
    });
  }
  return { health, workspaces: workspaces.length, ready: ready.length, levels };
}

function report(r) {
  const c = cpus();
  const loadHost = {
    cpu: c[0]?.model.trim() ?? 'unknown',
    cores: c.length,
    memoryGb: round(totalmem() / 1024 ** 3),
    node: process.version,
    system: `${platform()} ${release()} ${arch()}`,
  };
  const within = r.levels.filter((l) => l.requestP95Ms !== null && l.requestP95Ms <= TARGET && l.completed === l.runs);
  const capacity = within.sort((a, b) => b.runsPerHour - a.runsPerHour)[0];
  const ops = [...timings].map(([op, v]) => ({
    op,
    n: v.length,
    p50: round(quantile(v, 0.5)),
    p95: round(quantile(v, 0.95)),
    p99: round(quantile(v, 0.99)),
  }));
  const cpuUse =
    samples.length > 1 ? round((samples.at(-1).cpuS - samples[0].cpuS) / ((samples.at(-1).at - samples[0].at) / 1000), 2) : null;
  const server = samples.length > 0 ? { maxRssMb: round(Math.max(...samples.map((s) => s.rssMb))), meanCores: cpuUse } : null;
  return {
    at: new Date().toISOString(),
    target: values.local ? 'a local instance started by the load test (same start-up as npm run dev), rate limit off' : base,
    version: r.health?.version ?? null,
    loadHost,
    config: { workspaces: W, sourcesEach: S, ramp: RAMP, runsPerLevel: PER_LEVEL, targetP95Ms: TARGET, clients: keys.length },
    phases,
    levels: r.levels,
    capacity:
      capacity === undefined
        ? null
        : { concurrency: capacity.concurrency, runsPerHour: capacity.runsPerHour, requestP95Ms: capacity.requestP95Ms },
    operations: ops,
    errors: Object.fromEntries(errors),
    throttled,
    server,
  };
}

function markdown(x) {
  const L = [
    `# Load test, ${x.at.slice(0, 10)}`,
    '',
    `Target: ${x.target}${x.version ? ` (version ${x.version})` : ''}. Load generated from ${x.loadHost.cpu}, ${x.loadHost.cores} cores, ${x.loadHost.memoryGb} GB, Node ${x.loadHost.node}, ${x.loadHost.system}.`,
    '',
    `Configuration: ${x.config.workspaces} workspaces, ${x.config.sourcesEach} sources each, ${x.config.runsPerLevel} runs at each concurrency of ${x.config.ramp.join(', ')}, ${x.config.clients} ${x.config.clients === 1 ? 'client' : 'clients'}; latency target p95 ≤ ${x.config.targetP95Ms} ms.`,
    '',
    '## Capacity',
    '',
    x.capacity === null
      ? `No concurrency kept every request's p95 within ${x.config.targetP95Ms} ms with every run completed.`
      : `**${x.capacity.runsPerHour} completed runs an hour** at concurrency ${x.capacity.concurrency}, request p95 ${x.capacity.requestP95Ms} ms (target ${x.config.targetP95Ms} ms).`,
    '',
    '| Phase | Asked | Done | Seconds | An hour |',
    '| --- | --- | --- | --- | --- |',
    ...x.phases.map((p) => `| ${p.name} | ${p.count} | ${p.done} | ${p.seconds} | ${p.perHour ?? '—'} |`),
    '',
    '## Runs at each concurrency',
    '',
    '| Concurrency | Runs | Completed | Seconds | Runs an hour | Request p50 / p95 / p99 ms | Run p95 ms |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...x.levels.map(
      (l) =>
        `| ${l.concurrency} | ${l.runs} | ${l.completed} | ${l.seconds} | ${l.runsPerHour} | ${l.requestP50Ms} / ${l.requestP95Ms} / ${l.requestP99Ms} | ${l.runP95Ms ?? '—'} |`,
    ),
    '',
    'A run is started, each of its two steps approved as a person would, and its workflow read as Studio does, until it completes.',
    '',
    '## Requests',
    '',
    '| Operation | Requests | p50 ms | p95 ms | p99 ms |',
    '| --- | --- | --- | --- | --- |',
    ...x.operations.map((o) => `| ${o.op} | ${o.n} | ${o.p50} | ${o.p95} | ${o.p99} |`),
    '',
    `Errors: ${
      Object.keys(x.errors).length === 0
        ? 'none'
        : Object.entries(x.errors)
            .map(([k, n]) => `${k}: ${n}`)
            .join('; ')
    }. Throttled (429, the per-client limit): ${x.throttled}.`,
    ...(x.server === null
      ? []
      : ['', `Server process: ${x.server.maxRssMb} MB resident at most, ${x.server.meanCores} cores on average over the test.`]),
    '',
  ];
  return L.join('\n');
}

try {
  if (values.local) await startLocal();
  else {
    base = values.url.replace(/\/+$/, '');
    keys = (values.keys ?? values.key).split(',').filter((k) => k !== '');
    await waitFor(`${base}/health`, 15_000);
  }
  sampleServer();
  const r = await run();
  if (sampler !== undefined) clearInterval(sampler);
  const x = report(r);
  const md = markdown(x);
  if (values.out !== undefined) writeFileSync(values.out, md);
  if (values.json !== undefined) writeFileSync(values.json, `${JSON.stringify(x, null, 2)}\n`);
  console.log(md);
  process.exitCode = Object.keys(x.errors).filter((k) => !k.endsWith(' 429')).length === 0 ? 0 : 1;
} catch (e) {
  console.error(`load test stopped: ${e.message}`);
  if (errors.size > 0) console.error([...errors].map(([k, n]) => `  ${k}: ${n}`).join('\n'));
  process.exitCode = 1;
} finally {
  if (sampler !== undefined) clearInterval(sampler);
  if (values.local) stopLocal();
}
