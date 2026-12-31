/** O2 test fixture: the two-step constructed workflow the failover tests drive, and the context both processes share. */
import type { WorkflowComponent } from '@xo/workflow-ir';
import { checkComponent, type EngineContext } from '../../src/constructed/engine.js';

export const haContext = (dataRootDir: string): EngineContext => ({
  workspace: { workspaceId: 'ws_failover' } as never,
  dataConfig: { dataRootDir } as never,
  env: {},
});

/** A keyed write to another system, then a second write: the first is the one in flight when the active is lost. */
export const haComponent = (): WorkflowComponent =>
  checkComponent({
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [
      {
        id: 'xo',
        kind: 'http',
        operations: [
          { name: 'run_extension', sideEffect: 'write' },
          { name: 'record_decision', sideEffect: 'write' },
        ],
      },
    ],
    workflows: [
      {
        id: 'w',
        version: '1.0.0',
        triggers: [{ id: 'api', kind: 'api' }],
        inputs: { asOf: { type: 'string', required: true } },
        steps: [
          {
            id: 'first',
            type: 'act',
            determinism: 'deterministic',
            timeoutMs: 60_000,
            connector: 'xo',
            operation: 'run_extension',
            sideEffect: 'write',
            idempotencyKey: 'first:{{run.id}}',
            inputs: { asOf: { from: 'input.asOf' } },
            outputs: { n: { type: 'integer' } },
          },
          {
            id: 'second',
            type: 'act',
            determinism: 'deterministic',
            needs: ['first'],
            timeoutMs: 60_000,
            connector: 'xo',
            operation: 'record_decision',
            sideEffect: 'write',
            idempotencyKey: 'second:{{run.id}}',
            inputs: { asOf: { from: 'input.asOf' } },
            outputs: { n: { type: 'integer' } },
          },
        ],
        maxConcurrency: 1,
        runTimeoutMs: 3_600_000,
        cancellation: { onCancel: 'abandon' },
      },
    ],
  } as unknown as WorkflowComponent);
