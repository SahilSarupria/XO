/**
 * D3 — the CLI does workspace work through the instance's API, under its permissions and audit; and the instance's residency rules
 * govern the CLI's own model calls (a hosted provider is refused under strict_local before anything is sent).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiCommand, wsCommand } from '../../cli/src/commands/workspace/index.js';
import { resolveProvider } from '../../cli/src/commands/runtime/provider-factory.js';
import { TestServer, withTempDir } from './test-helpers.js';

const parsed = (positionals: string[], flags: Record<string, string | boolean> = {}, flagLists: Record<string, string[]> = {}) => ({
  command: undefined,
  positionals,
  flags,
  flagLists,
});

test('D3: list, upload, workflows, run, tasks, approve and explain from the command line', async () => {
  await withTempDir('xo-d3-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), workspacesDir: join(dir, 'w') });
    try {
      const lines: string[] = [];
      const errors: string[] = [];
      const io = {
        env: { XO_API_URL: server.baseUrl, XO_API_KEY: server.apiKey },
        out: (s: string) => lines.push(s),
        err: (s: string) => errors.push(s),
      };
      const take = () => lines.splice(0, lines.length).join('\n');

      // any operation through `xo api`
      assert.equal(await apiCommand(parsed(['POST', '/organizations'], { body: '{"name":"Firm"}' }), io), 0, errors.join());
      const org = (JSON.parse(take()) as { orgId: string }).orgId;
      assert.equal(await apiCommand(parsed(['POST', `/organizations/${org}/sandboxes`], { body: '{}' }), io), 0, errors.join());
      const ws = (JSON.parse(take()) as { workspace: { workspaceId: string } }).workspace.workspaceId;
      const wio = { ...io, env: { ...io.env, XO_WORKSPACE: ws } };

      assert.equal(await wsCommand(parsed(['list']), wio), 0);
      assert.match(take(), new RegExp(ws));
      const file = join(await mkdtemp(join(tmpdir(), 'xo-d3-src-')), 'clients.csv');
      await writeFile(file, 'Client,Email\nAsha Rao,asha@a.example\nRavi Shah,ravi@a.example\n');
      assert.equal(await wsCommand(parsed(['upload', file]), wio), 0, errors.join());
      assert.match(take(), /added clients\.csv as /);
      assert.equal(await wsCommand(parsed(['sources']), wio), 0);
      assert.match(take(), /clients\.csv/);

      // a workflow designed and approved (through `xo api`), then run, found in the tasks and approved from the command line
      await apiCommand(
        parsed(['POST', `/workspaces/${ws}/workflow-designs`], { body: JSON.stringify({ goal: 'Email every client a reminder' }) }),
        wio,
      );
      const d = (JSON.parse(take()) as { designs: { designId: string; digest: string }[] }).designs[0]!;
      await apiCommand(
        parsed(['POST', `/workspaces/${ws}/workflow-designs/${d.designId}/approve`], {
          body: JSON.stringify({ digest: d.digest, acknowledgeWarnings: true }),
        }),
        wio,
      );
      const wf = (JSON.parse(take()) as { workflow: { workflowId: string } }).workflow.workflowId;
      assert.equal(await wsCommand(parsed(['workflows']), wio), 0);
      assert.match(take(), new RegExp(wf));
      assert.equal(await wsCommand(parsed(['run', wf], { json: true }), wio), 0, errors.join());
      const run = (JSON.parse(take()) as { run: { runId: string; state: string; waitingFor: { approvalId: string; digest: string }[] } })
        .run;
      assert.equal(run.state, 'waiting');
      assert.equal(await wsCommand(parsed(['tasks']), wio), 0);
      assert.match(take(), new RegExp(run.waitingFor[0]!.approvalId));
      assert.equal(await wsCommand(parsed(['approve', wf, run.runId, run.waitingFor[0]!.approvalId], { digest: 'f'.repeat(64) }), wio), 1);
      assert.match(errors.pop() ?? '', /HTTP 412/);
      assert.equal(
        await wsCommand(parsed(['approve', wf, run.runId, run.waitingFor[0]!.approvalId], { digest: run.waitingFor[0]!.digest }), wio),
        0,
        errors.join(),
      );
      assert.match(take(), /run completed/);
      assert.equal(await wsCommand(parsed(['explain', wf, run.runId]), wio), 0, errors.join());
      assert.equal((await apiCommand(parsed(['GET', `/workspaces/${ws}/sandbox`]), wio), JSON.parse(take()) as { total: number }).total, 2);

      // without a key, or with a wrong one: said, nothing done
      assert.equal(await wsCommand(parsed(['list']), { ...wio, env: { XO_API_URL: server.baseUrl } }), 2);
      assert.equal(await wsCommand(parsed(['list']), { ...wio, env: { ...wio.env, XO_API_KEY: 'xo_wrong' } }), 1);
      assert.match(errors.pop() ?? '', /HTTP 401/);
    } finally {
      await server.stop();
    }
  });
});

test('D3: the residency rules govern the CLI’s own model calls: a hosted provider is refused under strict_local', async () => {
  const p = resolveProvider({ provider: 'anthropic', apiKey: 'sk-test' }, {});
  assert.equal(p.ok, true);
  if (!p.ok) return;
  await assert.rejects(
    p.value.complete({ model: 'claude-x', messages: [{ role: 'user', content: 'hello' }] } as Parameters<typeof p.value.complete>[0]),
    /resid|local|hosted|not allowed|refus/i,
  );
  assert.equal(resolveProvider({ provider: 'ollama' }, { XO_RESIDENCY: 'nonsense' }).ok, false);
});
