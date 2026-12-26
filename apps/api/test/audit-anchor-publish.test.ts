// UW-1 — the built-in anchor sink appends and flushes each anchor through one write-capable handle (Windows rejects fsync on a
// read-only handle with EPERM). Platform-neutral behaviour is pinned here; the Windows flush itself needs a Windows run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileAuditAnchorSink, type AuditAnchor } from '../src/audit/anchor.js';

const anchor = (seq: number): AuditAnchor => ({
  scope: 'workspace:ws_test',
  seq,
  hash: `h${seq}`,
  anchoredAt: '2026-01-01T00:00:00.000Z',
});

test('FileAuditAnchorSink.publish appends one JSON line per anchor, in order, and list reads them back', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-anchor-publish-'));
  try {
    const sink = new FileAuditAnchorSink(join(dir, 'anchors'));
    assert.deepEqual(await sink.list('workspace:ws_test'), []);
    await sink.publish(anchor(1));
    await sink.publish(anchor(2));
    await sink.publish(anchor(3));
    const listed = await sink.list('workspace:ws_test');
    assert.deepEqual(
      listed.map((a) => a.seq),
      [1, 2, 3],
    );
    const text = await readFile(join(dir, 'anchors', 'workspace__ws_test.anchors.jsonl'), 'utf8');
    assert.equal(text.split('\n').filter((l) => l !== '').length, 3);
    assert.ok(text.endsWith('\n'), 'every line, including the last, is newline-terminated');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('FileAuditAnchorSink.publish keeps anchors of different scopes in separate files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'xo-anchor-publish-'));
  try {
    const sink = new FileAuditAnchorSink(dir);
    await sink.publish(anchor(1));
    await sink.publish({ ...anchor(7), scope: 'workspace:ws_other' });
    assert.deepEqual(
      (await sink.list('workspace:ws_test')).map((a) => a.seq),
      [1],
    );
    assert.deepEqual(
      (await sink.list('workspace:ws_other')).map((a) => a.seq),
      [7],
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
