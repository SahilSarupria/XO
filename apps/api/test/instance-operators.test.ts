/**
 * S8 — changing the instance's operators through the API: only an operator reaches the routes, a change takes effect at once on
 * every operator route, operators named in XO_INSTANCE_OPERATORS change only with the setting, the last one stays, and every change
 * is in the instance audit before it takes effect (an audit outage refuses it).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NonProductionAuditSink, type AuditEvent } from '@xo/audit';
import { TestServer, withTempDir } from './test-helpers.js';

class RefusingSink extends NonProductionAuditSink {
  refuse = false;
  override async append(draft: Parameters<NonProductionAuditSink['append']>[0]): ReturnType<NonProductionAuditSink['append']> {
    if (this.refuse && draft.type.startsWith('instance.operator.'))
      return { ok: false, error: new Error('audit sink down'), indeterminate: false } as never;
    return super.append(draft);
  }
}

test('S8: an operator adds and removes operators; the change reaches every operator route at once; the setting’s stay', async () => {
  await withTempDir('xo-s8-ops-', async (dir) => {
    const sink = new RefusingSink();
    const server = await TestServer.start({ workspaceDataDir: dir, auditSink: sink, env: { XO_INSTANCE_OPERATORS: 'test-identity' } });
    try {
      const two = await server.issueAdditionalIdentity('usr_ops2');
      const other = await server.issueAdditionalIdentity('usr_someone');
      const as = (k: { apiKey: string }) => ({ authorization: `Bearer ${k.apiKey}` });

      for (const [m, p, b] of [
        ['GET', '/instance/operators', undefined],
        ['POST', '/instance/operators', { identityId: 'usr_someone' }],
        ['DELETE', '/instance/operators/usr_ops2', undefined],
      ] as const)
        assert.equal((await server.request(m, p, b, as(other))).status, 404, `${m} ${p}: anyone else is told nothing is here`);

      assert.deepEqual((await server.request('GET', '/instance/operators')).json(), {
        operators: [{ identityId: 'test-identity', source: 'setting' }],
      });
      assert.equal((await server.request('GET', '/instance/organizations', undefined, as(two))).status, 404);

      assert.equal((await server.request('POST', '/instance/operators', { identityId: 'not an id!' })).status, 400);
      const added = await server.request('POST', '/instance/operators', { identityId: 'usr_ops2' });
      assert.equal(added.status, 201, added.bodyText);
      assert.equal(added.json<{ operator: { addedBy: string } }>().operator.addedBy, 'test-identity');
      assert.equal((await server.request('POST', '/instance/operators', { identityId: 'usr_ops2' })).status, 409);
      assert.equal((await server.request('POST', '/instance/operators', { identityId: 'test-identity' })).status, 409);

      // at once, on the routes that were there before
      assert.equal((await server.request('GET', '/instance/organizations', undefined, as(two))).status, 200);
      assert.equal((await server.request('GET', '/instance/deletion-certificates', undefined, as(two))).status, 200);
      const listed = (await server.request('GET', '/instance/operators', undefined, as(two))).json<{
        operators: { identityId: string; source: string }[];
      }>();
      assert.deepEqual(
        listed.operators.map((o) => [o.identityId, o.source]),
        [
          ['test-identity', 'setting'],
          ['usr_ops2', 'added'],
        ],
      );

      // the setting's operator is changed only with the setting
      const named = await server.request('DELETE', '/instance/operators/test-identity', undefined, as(two));
      assert.equal(named.status, 412);
      assert.match(named.bodyText, /XO_INSTANCE_OPERATORS/);
      assert.equal((await server.request('DELETE', '/instance/operators/usr_nobody')).status, 404);

      // an audit outage refuses the change and changes nothing
      sink.refuse = true;
      assert.equal((await server.request('POST', '/instance/operators', { identityId: 'usr_someone' })).status, 503);
      assert.equal((await server.request('DELETE', '/instance/operators/usr_ops2')).status, 503);
      sink.refuse = false;
      assert.equal((await server.request('GET', '/instance/operators', undefined, as(other))).status, 404);
      assert.equal((await server.request('GET', '/instance/operators', undefined, as(two))).status, 200);

      const removed = await server.request('DELETE', '/instance/operators/usr_ops2');
      assert.equal(removed.status, 200, removed.bodyText);
      assert.equal((await server.request('GET', '/instance/organizations', undefined, as(two))).status, 404);

      const events = sink.events().filter((e: AuditEvent) => e.type.startsWith('instance.operator.'));
      assert.deepEqual(
        events.map((e) => [e.type, e.outcome, e.target?.kind, e.target?.id]),
        [
          ['instance.operator.added', 'attempted', 'identity', 'usr_ops2'],
          ['instance.operator.added', 'completed', 'identity', 'usr_ops2'],
          ['instance.operator.removed', 'attempted', 'identity', 'usr_ops2'],
          ['instance.operator.removed', 'completed', 'identity', 'usr_ops2'],
        ],
      );
      assert.ok(events.every((e) => e.actor.id === 'test-identity'));
    } finally {
      await server.stop();
    }
  });
});

test('S8: the last operator cannot be removed, and an unreadable operators file admits no one it does not name', async () => {
  await withTempDir('xo-s8-last-', async (dir) => {
    await mkdir(join(dir, '_instance'), { recursive: true });
    const file = join(dir, '_instance', 'operators.json');
    await writeFile(
      file,
      JSON.stringify({ operators: [{ identityId: 'test-identity', addedBy: 'host', addedAt: '2026-12-01T00:00:00.000Z' }] }),
    );
    const server = await TestServer.start({ workspaceDataDir: dir, env: {} });
    try {
      assert.equal((await server.request('GET', '/instance/operators')).status, 200, 'an added operator is an operator');
      const last = await server.request('DELETE', '/instance/operators/test-identity');
      assert.equal(last.status, 412);
      assert.match(last.bodyText, /last instance operator/);
      await writeFile(file, '{ not json');
      assert.equal((await server.request('GET', '/instance/operators')).status, 404, 'fails closed');
    } finally {
      await server.stop();
    }
  });
});
