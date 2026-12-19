/** RT6: one worker process. Arguments: the shared directory, its name, the call's duration in ms, how many jobs at once. */
import { processRunner } from './queue-batch.js';
import { runQueueWorker } from '../../src/index.js';

const [dir, name, callMs, concurrency] = process.argv.slice(2);
const { runner, queue } = processRunner(dir!, name!, Number(callMs), true);
const done = await runQueueWorker({
  queue,
  runnerFor: () => runner,
  worker: name!,
  concurrency: Number(concurrency),
  idleMs: 20,
  stopWhenIdleMs: 1500,
});
process.stdout.write(JSON.stringify({ worker: name, done }) + '\n');
