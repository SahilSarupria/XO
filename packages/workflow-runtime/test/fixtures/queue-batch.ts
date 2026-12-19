/** RT6 test fixture: a batch whose item makes one slow call (as an outside system would), and the runner options a process uses. */
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConnectorHost, MapVault, type Connector } from '@xo/connectors';
import type { WorkflowComponent } from '@xo/workflow-ir';
import { FsJobQueue, LeaseAuthority, LeasedRunStore, RunStore, WorkflowRunner } from '../../src/index.js';

export const component = (): WorkflowComponent =>
  ({
    formatVersion: '1.0',
    semanticsVersion: '1.0',
    connectors: [{ id: 'sim', kind: 'http', operations: [{ name: 'call', sideEffect: 'write' }] }],
    workflows: [
      {
        id: 'batch',
        version: '1.0.0',
        triggers: [{ id: 't', kind: 'api' }],
        inputs: { items: { type: 'json', required: true, maxBytes: 5_000_000 } },
        forEach: { over: 'items', concurrency: 8, maxItems: 20_000 },
        steps: [
          {
            id: 'do',
            type: 'act',
            determinism: 'deterministic',
            timeoutMs: 10_000,
            connector: 'sim',
            operation: 'call',
            sideEffect: 'write',
            idempotencyKey: 'item:{{item.k}}',
            inputs: { k: { from: 'item.k' } },
          },
        ],
        result: {},
        maxConcurrency: 8,
        runTimeoutMs: 3_600_000,
        cancellation: { onCancel: 'abandon' },
        requiresFeatures: ['for_each'],
      },
    ],
  }) as unknown as WorkflowComponent;

/** The options of one process: its own lease authority over the shared directory (cross-process locks), the shared queue. */
export function processRunner(dir: string, owner: string, callMs: number, queue = true) {
  const c = component();
  const store = new RunStore(join(dir, 'runs'));
  const authority = new LeaseAuthority(join(dir, 'leases'), store, Date.now, { crossProcess: {} });
  const leased = new LeasedRunStore(authority, store);
  const sim: Connector = {
    kind: 'http',
    operations: {
      call: {
        sideEffect: 'write',
        execute: async (a: Record<string, unknown>) => {
          await new Promise((r) => setTimeout(r, callMs));
          // what was done, by whom: a second doing of the same item would show here
          await appendFile(join(dir, `done-${owner}.log`), `${String(a['k'])} ${Date.now()}\n`);
          return { ok: true };
        },
      },
    },
  } as unknown as Connector;
  const runner = new WorkflowRunner({
    component: c,
    workflowId: 'batch',
    store: leased,
    lease: {
      client: authority,
      owner,
      ttlMs: 30_000,
      attach: (id, tok) => leased.attach(id, owner, tok),
      detach: (id) => leased.detach(id),
    },
    connectors: new ConnectorHost({
      component: c,
      policy: { connectors: { sim: { grant: ['call'] } } },
      implementations: { sim },
      vault: new MapVault({}),
    }),
    ...(queue ? { queue: new FsJobQueue(join(dir, 'queue')) } : {}),
  });
  return { runner, queue: new FsJobQueue(join(dir, 'queue')) };
}
