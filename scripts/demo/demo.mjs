#!/usr/bin/env node
// XO demo: one command starts XO (API + Studio), PolicyDesk (a fictional policy application), and seeds a workspace with the
// Insurance Renewal Specialist XO, so everything in ADR 0093–0095 can be tried in Studio without writing code.
//
//   npm run demo            start (seeds on first run)       npm run demo -- --fresh    forget the demo's data first
//
// Demonstration only: fictional data, development settings (unsigned packages, private addresses allowed). Never production.
// Everything it keeps lives in ./.xo-dev/demo (git-ignored).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const dir = join(root, '.xo-dev', 'demo');
const isWin = process.platform === 'win32';
const npx = isWin ? 'npx.cmd' : 'npx';
const npm = isWin ? 'npm.cmd' : 'npm';
const HOST = '127.0.0.1';
const API_PORT = Number(process.env.DEMO_API_PORT ?? 4100);
const STUDIO_PORT = Number(process.env.DEMO_STUDIO_PORT ?? 5180);
const DESK_PORT = Number(process.env.DEMO_DESK_PORT ?? 4610);
const API = `http://${HOST}:${API_PORT}`;
const DESK = `http://${HOST}:${DESK_PORT}`;

if (process.argv.includes('--fresh')) rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const up = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok;
  } catch {
    return false;
  }
};
const waitFor = async (url, what) => {
  for (let i = 0; i < 80; i++) {
    if (await up(url)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`${what} did not start (${url})`);
};

const kids = [];
let stopping = false;
const stop = (code = 0) => {
  stopping = true;
  for (const k of kids) k.kill();
  setTimeout(() => process.exit(code), 300);
};
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
const start = (tag, cmd, args, opts) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: isWin, ...opts });
  const out = (s) =>
    s.on('data', (d) => {
      for (const l of String(d).split(/\r?\n/)) if (l.trim() !== '') console.log(`${tag.padEnd(8)}${l}`);
    });
  out(child.stdout);
  out(child.stderr);
  child.on('exit', (code) => {
    if (!stopping) {
      console.log(`${tag} stopped (exit ${code}); stopping the demo.`);
      stop(1);
    }
  });
  kids.push(child);
  return child;
};

async function main() {
  console.log('XO demo — fictional data, development settings\n');
  if (spawnSync(npx, ['tsc', '-b', 'apps/api/tsconfig.json'], { cwd: root, stdio: 'inherit', shell: isWin }).status !== 0)
    throw new Error('building the API failed');

  const keyFile = join(dir, 'access-key.txt');
  if (!existsSync(keyFile)) {
    const r = spawnSync(npm, ['run', '--silent', 'keys', '-w', '@xo/api', '--', 'issue', 'demo-user', '--kind', 'human', '--dir', join(dir, 'keys')], {
      cwd: root,
      encoding: 'utf8',
      shell: isWin,
    });
    const key = `${r.stdout ?? ''}${r.stderr ?? ''}`.match(/xoak_[A-Za-z0-9_-]+/)?.[0];
    if (key === undefined) throw new Error(`could not create the demo access key\n${r.stdout}${r.stderr}`);
    writeFileSync(keyFile, `${key}\n`, { mode: 0o600 });
  }
  const key = readFileSync(keyFile, 'utf8').trim();

  start('desk', process.execPath, ['scripts/demo/policydesk.mjs', '--port', String(DESK_PORT)], { cwd: root });
  await waitFor(`${DESK}/`, 'PolicyDesk');

  const env = {
    ...process.env,
    PORT: String(API_PORT),
    HOST,
    API_KEYS_DIR: join(dir, 'keys'),
    WORKSPACES_DIR: join(dir, 'workspaces'),
    WORKSPACE_DATA_DIR: join(dir, 'workspace-data'),
    XO_TRUST_MODE: 'development',
    // PolicyDesk runs on this computer over plain HTTP: allowed only because this is development (refused in production)
    XO_ALLOW_PRIVATE_SYSTEMS: 'true',
    XO_SOURCE_FOLDER_ROOTS: '',
    XO_API_URL: API,
  };
  start('api', process.execPath, ['run-api.mjs'], { cwd: join(root, 'apps/api'), env });
  await waitFor(`${API}/health`, 'the XO API');

  const marker = join(dir, 'seeded.json');
  if (!existsSync(marker)) {
    console.log('\nSeeding the demo workspace:');
    const r = spawnSync(npx, ['tsx', 'scripts/demo/seed.ts', '--api', API, '--key', key, '--desk', DESK], {
      cwd: root,
      encoding: 'utf8',
      shell: isWin,
    });
    process.stdout.write(r.stdout ?? '');
    if (r.status !== 0) throw new Error(`seeding failed\n${r.stderr}`);
    writeFileSync(marker, r.stdout.trim().split('\n').pop() ?? '{}');
  } else {
    // PolicyDesk forgets XO's address when it restarts: give it again (the key is kept in the seed's marker)
    const seeded = JSON.parse(readFileSync(marker, 'utf8'));
    if (typeof seeded.appKey === 'string')
      await fetch(`${DESK}/admin/xo`, { method: 'POST', body: JSON.stringify({ url: API, key: seeded.appKey }) });
  }

  start('studio', npx, ['vite', '--port', String(STUDIO_PORT), '--strictPort', '--host', HOST], {
    cwd: join(root, 'apps/studio'),
    env: { ...env, XO_API_URL: API },
  });
  await waitFor(`http://${HOST}:${STUDIO_PORT}/`, 'Studio');
  console.log(
    `\n${'─'.repeat(64)}\n  Studio      http://localhost:${STUDIO_PORT}/?dev=1\n  Access key  ${key}\n              (paste into "Access key" at the bottom of the sign-in page)\n  PolicyDesk  ${DESK}  (fictional; its buttons send XO events)\n  Try         docs/DEMO.md\n  Stop        Ctrl+C\n${'─'.repeat(64)}\n`,
  );
}

main().catch((e) => {
  console.error(`\ndemo: ${e.message}`);
  stop(1);
});
