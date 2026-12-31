/**
 * O2 test fixture: an API process driving a constructed run, killed in the middle of a step. It starts run `run_ha` of the shared
 * two-step workflow (see o2-failover.test.ts), sends the first step's write to the destination with its idempotency key, then hangs
 * as if the machine were lost before the step settled. The test kills this process with SIGKILL.
 *
 *   node --import tsx test/fixtures/o2-run-child.ts <dataRootDir> <destinationUrl>
 */
import { engineRunner } from '../../src/constructed/engine.js';
import { haComponent, haContext } from './o2-workflow.js';

const [dataRootDir, destination] = process.argv.slice(2);
if (dataRootDir === undefined || destination === undefined) throw new Error('usage: o2-run-child.ts <dataRootDir> <destinationUrl>');

const ctx = haContext(dataRootDir);
const { runner } = await engineRunner(ctx, {
  scope: 'constructed/cwf_ha',
  definitionId: 'cwf_ha',
  component: haComponent(),
  operations: {
    run_extension: async (_a, c) => {
      await fetch(destination, { method: 'POST', headers: { 'idempotency-key': c.idempotencyKey ?? '' } });
      process.stdout.write('effect sent\n');
      // the machine is lost here: the step never settles
      await new Promise(() => undefined);
      return { n: 1 };
    },
    record_decision: async () => ({ n: 2 }),
  },
});
void runner.start({ inputs: { asOf: '2026-01-01' }, runId: 'run_ha' });
