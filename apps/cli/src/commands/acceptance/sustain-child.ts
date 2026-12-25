/**
 * E11 row 9: run in its own process by `measure.ts`. Drives the deterministic decision workflow at a paced rate for a number of
 * seconds, journaling to disk, and prints one JSON line: its own peak resident memory, the cores it used (CPU time over wall time),
 * the rate it kept, the runs it made and how many started late. Arguments: seconds, rate, and "low" for low-resource mode.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { decideCase, runnerFor, seeded } from './measure.js';

const [secondsArg, rateArg, mode] = process.argv.slice(2);
const seconds = Number(secondsArg);
const rate = Number(rateArg);
if (!(seconds > 0) || !(rate > 0)) {
  process.stderr.write('usage: sustain-child <seconds> <rate> [low]\n');
  process.exit(2);
}
const dir = await mkdtemp(join(tmpdir(), 'xo-sustain-'));
try {
  const runner = runnerFor('bench_decide', join(dir, 'runs'), { lowResource: mode === 'low' });
  const rand = seeded(9);
  let maxRss = process.memoryUsage().rss;
  const sampler = setInterval(() => (maxRss = Math.max(maxRss, process.memoryUsage().rss)), 250);
  const cpu0 = process.cpuUsage();
  const t0 = performance.now();
  const total = Math.round(seconds * rate);
  let late = 0;
  for (let i = 0; i < total; i++) {
    const due = t0 + (i * 1000) / rate;
    const wait = due - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    else if (wait < -1000 / rate) late++;
    await runner.start({ runId: `s-${i}`, inputs: decideCase(rand) });
  }
  const wallMs = performance.now() - t0;
  const cpu = process.cpuUsage(cpu0);
  clearInterval(sampler);
  maxRss = Math.max(maxRss, process.memoryUsage().rss);
  const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
  process.stdout.write(
    `${JSON.stringify({
      maxRssMb: round(maxRss / 1024 / 1024, 1),
      cores: round((cpu.user + cpu.system) / 1000 / wallMs, 3),
      achievedRate: round(total / (wallMs / 1000), 1),
      runs: total,
      late,
    })}\n`,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}
