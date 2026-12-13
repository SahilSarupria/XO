// S12 (production-readiness register): the instance enforces default retention, a workspace sets its own within the instance's
// maximum, and a test ages data past the limit and sees it removed, while unfinished runs and anything kept on purpose stay.
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { TestServer, withTempDir } from './test-helpers.js';
import { effectiveRetention, instanceRetention, sweepWorkspaceRetention } from '../src/protection/retention.js';

const DAY = 86_400_000;
const WS = 'ws_0123456789abcdef0123456789abcdef';

async function age(path: string, days: number): Promise<void> {
  const t = new Date(Date.now() - days * DAY);
  const s = await stat(path);
  if (s.isDirectory()) for (const e of await readdir(path)) await age(join(path, e), days);
  await utimes(path, t, t);
}

async function put(path: string, text: string, daysOld: number): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, text);
  await age(path, daysOld);
}

const journal = (runId: string, finished: boolean) =>
  [
    JSON.stringify({ seq: 1, type: 'run_started', data: { runId } }),
    JSON.stringify({ seq: 2, type: 'run_state', data: { state: 'waiting_approval' } }),
    ...(finished ? [JSON.stringify({ seq: 3, type: 'run_finished', data: { state: 'completed' } })] : []),
  ].join('\n');

test('S12: the sweep removes finished runs, previews and conversations past their limits; unfinished and recent ones stay', async () => {
  await withTempDir('xo-s12-unit-', async (root) => {
    const ws = join(root, WS);
    const g = join(ws, 'generated-runs', 'gwf_aaaaaaaaaaaaaaaaaaaaaaaa');
    const old = 'run_11111111111111111111111111111111';
    const oldOpen = 'run_22222222222222222222222222222222';
    const recent = 'run_33333333333333333333333333333333';
    await put(join(g, old, 'journal.jsonl'), journal(old, true), 400);
    await put(join(g, 'meta', `${old}.json`), '{"to":"asha@example.com"}', 400);
    await put(join(g, 'manifests', `${old}.json`), '{}', 400);
    await put(join(g, 'leases', `${old}.lease.json`), '{}', 400);
    await put(join(g, oldOpen, 'journal.jsonl'), journal(oldOpen, false), 400);
    await put(join(g, recent, 'journal.jsonl'), journal(recent, true), 10);
    await put(join(g, 'batch', 'previews', 'pvw_old.json'), '{}', 40);
    await put(join(g, 'batch', 'previews', 'pvw_new.json'), '{}', 2);
    // a constructed workflow: per-run dir under runs/, shared logs with runId lines
    const c = join(ws, 'engine', 'constructed', 'cwf_bbbbbbbbbbbbbbbbbbbbbbbb');
    await put(join(c, 'runs', old, 'journal.jsonl'), journal(old, true), 400);
    await put(join(c, 'batches', `${old}.json`), `{"runId":"${old}"}`, 400);
    await put(
      join(c, 'messages.jsonl'),
      [`{"type":"drafted","runId":"${old}","to":"asha@example.com"}`, `{"type":"drafted","runId":"${recent}"}`].join('\n'),
      400,
    );
    await put(join(c, 'runs', recent, 'journal.jsonl'), journal(recent, true), 1);
    await put(join(ws, 'state', 'chats', 'cht_old.json'), '{"messages":["hello"]}', 200);
    await put(join(ws, 'state', 'chats', 'cht_new.json'), '{}', 5);
    await put(join(ws, 'sources', 'src_x', 'metadata.json'), '{}', 4000); // kept on purpose: sources are never swept
    await put(join(ws, 'audit', 'entries', '000000000001.json'), '{}', 4000); // nor audit
    // a directory's own time is when its entries last changed: age the run directories as their files were
    for (const [p, d] of [
      [join(g, old), 400],
      [join(g, oldOpen), 400],
      [join(c, 'runs', old), 400],
    ] as const)
      await age(p, d);

    const limits = effectiveRetention(instanceRetention({}), undefined);
    assert.deepEqual(limits, { runs: 365, previews: 30, conversations: 180 });
    const dry = await sweepWorkspaceRetention(root, WS, limits, new Date(), true);
    assert.deepEqual(dry.removed, {
      runs: { items: 2, files: 6 },
      previews: { items: 1, files: 1 },
      conversations: { items: 1, files: 1 },
    });
    assert.ok((await stat(join(g, old))).isDirectory(), 'a dry run removes nothing');

    const r = await sweepWorkspaceRetention(root, WS, limits, new Date());
    assert.equal(r.keptUnfinished, 1, 'the old run still waiting is kept');
    await assert.rejects(stat(join(g, old)));
    await assert.rejects(stat(join(g, 'meta', `${old}.json`)));
    await assert.rejects(stat(join(g, 'leases', `${old}.lease.json`)));
    await assert.rejects(stat(join(c, 'runs', old)));
    await assert.rejects(stat(join(c, 'batches', `${old}.json`)));
    assert.ok((await stat(join(g, oldOpen))).isDirectory());
    assert.ok((await stat(join(g, recent))).isDirectory());
    assert.ok((await stat(join(c, 'runs', recent))).isDirectory());
    const messages = await readFile(join(c, 'messages.jsonl'), 'utf8');
    assert.ok(!messages.includes(old) && !messages.includes('asha@'), 'the run’s lines left the shared log');
    assert.ok(messages.includes(recent), 'other runs’ lines stay');
    await assert.rejects(stat(join(g, 'batch', 'previews', 'pvw_old.json')));
    assert.ok((await stat(join(g, 'batch', 'previews', 'pvw_new.json'))).isFile());
    await assert.rejects(stat(join(ws, 'state', 'chats', 'cht_old.json')));
    assert.ok((await stat(join(ws, 'state', 'chats', 'cht_new.json'))).isFile());
    assert.ok((await stat(join(ws, 'sources', 'src_x', 'metadata.json'))).isFile());
    assert.ok((await stat(join(ws, 'audit', 'entries', '000000000001.json'))).isFile());
  });
});

test('S12: instance defaults, a maximum, and per-workspace limits; invalid configuration fails start-up', async () => {
  assert.deepEqual(instanceRetention({ XO_RETENTION_RUNS_DAYS: '90' }).defaults.runs, 90);
  const capped = instanceRetention({ XO_RETENTION_MAX_DAYS: '60' });
  assert.deepEqual(capped.defaults, { runs: 60, previews: 30, conversations: 60 }, 'defaults never exceed the maximum');
  assert.deepEqual(effectiveRetention(capped, { runs: 7, conversations: 900 }), { runs: 7, previews: 30, conversations: 60 });
  assert.throws(() => instanceRetention({ XO_RETENTION_RUNS_DAYS: 'forever' }), /XO_RETENTION_RUNS_DAYS/);
  await assert.rejects(TestServer.start({ env: { XO_RETENTION_PREVIEWS_DAYS: '0' } }), /XO_RETENTION_PREVIEWS_DAYS/);
});

test('S12: through the API: a workspace sets its limits, sees them in effect, and a sweep removes an aged chat and is audited', async () => {
  await withTempDir('xo-s12-api-', async (dir) => {
    const server = await TestServer.start({ workspaceDataDir: join(dir, 'd'), env: { XO_RETENTION_MAX_DAYS: '400' } });
    try {
      const ws = (await server.request('POST', '/workspaces', {})).json<{ workspaceId: string }>().workspaceId;
      const chat = await server.request('POST', `/workspaces/${ws}/chats`, {});
      assert.equal(chat.status, 201, chat.bodyText);
      // over the instance maximum is not a refusal at save time (the maximum can change), but it is capped in effect
      const put1 = await server.request('PUT', `/workspaces/${ws}/settings`, { retention: { conversations: 30, runs: 9000 } });
      assert.equal(put1.status, 200, put1.bodyText);
      assert.equal((await server.request('PUT', `/workspaces/${ws}/settings`, { retention: { forever: 1 } })).status, 400);
      const view = (await server.request('GET', `/workspaces/${ws}/retention`)).json<{ effective: Record<string, number> }>();
      assert.deepEqual(view.effective, { runs: 400, previews: 30, conversations: 30 });

      await age(join(dir, 'd', ws, 'state', 'chats'), 31);
      const dry = await server.request('POST', `/workspaces/${ws}/retention/sweep`, { dryRun: true });
      assert.equal(dry.status, 200, dry.bodyText);
      assert.equal(dry.json<{ report: { removed: { conversations: { items: number } } } }>().report.removed.conversations.items, 1);
      assert.equal((await readdir(join(dir, 'd', ws, 'state', 'chats'))).length, 1, 'the dry run removed nothing');

      const real = await server.request('POST', `/workspaces/${ws}/retention/sweep`, {});
      assert.equal(real.status, 200, real.bodyText);
      assert.equal((await readdir(join(dir, 'd', ws, 'state', 'chats'))).length, 0);
      const log = await server.request('GET', `/workspaces/${ws}/audit/events?event=retention.swept`);
      assert.equal(log.status, 200, log.bodyText);
      assert.equal(log.json<{ events: unknown[] }>().events.length, 1);
      const last = (await server.request('GET', `/workspaces/${ws}/retention`)).json<{ lastSweep: { removed: unknown } }>();
      assert.ok(last.lastSweep !== null);
      // back to the instance default
      assert.equal(
        (await server.request('PUT', `/workspaces/${ws}/settings`, { retention: { conversations: null, runs: null } })).status,
        200,
      );
      assert.deepEqual(
        (await server.request('GET', `/workspaces/${ws}/retention`)).json<{ effective: Record<string, number> }>().effective,
        { runs: 365, previews: 30, conversations: 180 },
      );
    } finally {
      await server.stop();
    }
  });
});
