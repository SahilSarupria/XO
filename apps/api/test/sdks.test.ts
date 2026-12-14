/** D2 — the TypeScript and Python clients are generated from the OpenAPI document, kept in step with it, and work against XO. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { XoApiError, XoClient } from '../../../sdks/typescript/src/index.js';
import { TestServer } from './test-helpers.js';

const API = join(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = join(API, '..', '..');

test('D2: the committed clients are exactly what the OpenAPI document generates', () => {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/generate-sdks.ts', '--check'], { cwd: API, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('D2: the TypeScript client works against XO, and an error carries XO’s code', async () => {
  const server = await TestServer.start();
  try {
    const xo = new XoClient({ baseUrl: server.baseUrl, apiKey: server.apiKey });
    const { workspaceId } = await xo.postWorkspaces<{ workspaceId: string }>(undefined, {});
    assert.match(workspaceId, /^ws_/);
    const listed = await xo.listWorkspaces<{ workspaces: { workspaceId: string }[] }>();
    assert.ok(listed.workspaces.some((w) => w.workspaceId === workspaceId));
    const wfs = await xo.listWorkspacesConstructedWorkflows<{ workflows: unknown[] }>(workspaceId);
    assert.deepEqual(wfs.workflows, []);
    await assert.rejects(
      xo.listWorkspacesConstructedWorkflows('ws_doesnotexist0000000000'),
      (e: unknown) => e instanceof XoApiError && e.status === 404 && e.code.length > 0,
    );
    const bad = new XoClient({ baseUrl: server.baseUrl, apiKey: 'xo_wrong' });
    await assert.rejects(bad.listWorkspaces(), (e: unknown) => e instanceof XoApiError && e.status === 401);
  } finally {
    await server.stop();
  }
});

test(
  'D2: the Python client works against XO with the standard library only',
  { skip: spawnSync('python3', ['--version']).status !== 0 },
  async () => {
    const server = await TestServer.start();
    try {
      const script = [
        'import sys',
        `sys.path.insert(0, ${JSON.stringify(join(ROOT, 'sdks', 'python'))})`,
        'from xo_client import XoClient, XoApiError',
        'xo = XoClient(sys.argv[1], sys.argv[2])',
        'ws = xo.post_workspaces(body={})["workspaceId"]',
        'assert any(w["workspaceId"] == ws for w in xo.list_workspaces()["workspaces"])',
        'assert xo.list_workspaces_constructed_workflows(ws)["workflows"] == []',
        'try:',
        '    XoClient(sys.argv[1], "xo_wrong").list_workspaces()',
        '    raise SystemExit("no error")',
        'except XoApiError as e:',
        '    assert e.status == 401, e.status',
        'print("ok", ws)',
      ].join('\n');
      // the request runs while this process serves it: spawn asynchronously
      const { spawn } = await import('node:child_process');
      const out = await new Promise<{ code: number | null; text: string }>((resolve) => {
        const p = spawn('python3', ['-I', '-c', script, server.baseUrl, server.apiKey]);
        let text = '';
        p.stdout.on('data', (d) => (text += d));
        p.stderr.on('data', (d) => (text += d));
        p.on('close', (code) => resolve({ code, text }));
      });
      assert.equal(out.code, 0, out.text);
      assert.match(out.text, /^ok ws_/);
    } finally {
      await server.stop();
    }
  },
);

test('D6: the sample program (the quickstart as code) runs against XO to the end', async () => {
  const server = await TestServer.start();
  try {
    const { spawn } = await import('node:child_process');
    const out = await new Promise<{ code: number | null; text: string }>((resolve) => {
      const p = spawn(process.execPath, [join(ROOT, 'sdks', 'samples', 'reminders', 'index.mjs')], {
        env: { ...process.env, XO_API_URL: server.baseUrl, XO_API_KEY: server.apiKey },
      });
      let text = '';
      p.stdout.on('data', (d) => (text += d));
      p.stderr.on('data', (d) => (text += d));
      p.on('close', (code) => resolve({ code, text }));
    });
    assert.equal(out.code, 0, out.text);
    assert.match(out.text, /Sent 2 emails to the sandbox's outbox/);
  } finally {
    await server.stop();
  }
});
