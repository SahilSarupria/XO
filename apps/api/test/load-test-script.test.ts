/**
 * O12 — the load test script (`scripts/load-test.mjs --local`) starts an instance the way `npm run dev` does, drives workspaces,
 * sources and runs through it over HTTP, and writes a report with the capacity at the latency target. Run small here; the
 * published numbers come from the reference host (docs/operations/LOAD_TEST.md).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const built = existsSync(join(root, 'apps/api/dist/index.js'));

test(
  'O12: a small local load test completes every run and reports capacity, phases and every operation',
  { skip: built ? false : 'build the API first (npm run build)' },
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'xo-load-test-'));
    try {
      const port = String(4300 + Math.floor(Math.random() * 600));
      const r = spawnSync(
        process.execPath,
        [
          'scripts/load-test.mjs',
          '--local',
          '--port',
          port,
          '--workspaces',
          '2',
          '--sources',
          '2',
          '--ramp',
          '1,2',
          '--runs-per-level',
          '3',
          '--json',
          join(dir, 'r.json'),
          '--out',
          join(dir, 'r.md'),
        ],
        { cwd: root, encoding: 'utf8', timeout: 240_000 },
      );
      assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
      const x = JSON.parse(readFileSync(join(dir, 'r.json'), 'utf8')) as {
        phases: { name: string; done: number; count: number }[];
        levels: { concurrency: number; completed: number; runs: number; requestP95Ms: number }[];
        capacity: { runsPerHour: number } | null;
        operations: { op: string; n: number }[];
        errors: Record<string, number>;
      };
      assert.deepEqual(x.errors, {});
      for (const p of x.phases) assert.equal(p.done, p.count, p.name);
      assert.deepEqual(
        x.levels.map((l) => [l.concurrency, l.completed]),
        [
          [1, 3],
          [2, 3],
        ],
      );
      assert.ok(x.capacity !== null && x.capacity.runsPerHour > 0);
      for (const op of ['create workspace', 'upload source', 'compile source', 'start run', 'approve step', 'read workflow'])
        assert.ok(
          x.operations.some((o) => o.op === op && o.n > 0),
          op,
        );
      assert.match(readFileSync(join(dir, 'r.md'), 'utf8'), /## Capacity/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
