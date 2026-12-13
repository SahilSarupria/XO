// S4: a sealed blob store seals every write, opens it only under its own key and key path, reads blobs from before sealing,
// and reseals after a rotation.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ErrorCode } from '@xo/errors';
import { isSealed, SealedBlobStore, sealedKeyId, type DataKey, type DataKeyring } from '../src/index.js';

const dirs: string[] = [];
after(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true });
});

function ring(): DataKeyring & { keys: Map<string, DataKey>; activeId: string; revoke(id: string): void } {
  const keys = new Map<string, DataKey>();
  const k1 = { id: 'dk_one', key: randomBytes(32) };
  keys.set(k1.id, k1);
  return {
    keys,
    activeId: k1.id,
    async active() {
      return keys.get(this.activeId)!;
    },
    async byId(id: string) {
      return keys.get(id);
    },
    revoke(id: string) {
      keys.delete(id);
    },
  };
}

describe('S4: SealedBlobStore', () => {
  it('seals on disk, reads back the plain bytes, and refuses a tampered or moved blob', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-sealed-'));
    dirs.push(dir);
    const r = ring();
    const s = new SealedBlobStore(dir, async () => r, 'ws_1/sources');
    assert.ok((await s.put('a/doc.txt', 'Tarquin Vellodi owes 45,000')).ok);
    const raw = await readFile(join(dir, 'a/doc.txt'));
    assert.ok(isSealed(raw) && !raw.includes(Buffer.from('Vellodi')));
    assert.equal(
      new TextDecoder().decode(
        (await s.get('a/doc.txt')).ok ? ((await s.get('a/doc.txt')) as { value: Uint8Array }).value : new Uint8Array(),
      ),
      'Tarquin Vellodi owes 45,000',
    );
    // moved to another key path: refused (the path is bound in)
    await rename(join(dir, 'a/doc.txt'), join(dir, 'a/other.txt'));
    const moved = await s.get('a/other.txt');
    assert.equal(moved.ok, false);
    // tampered: refused
    await s.put('b.txt', 'hello');
    const b = await readFile(join(dir, 'b.txt'));
    b[b.length - 1] ^= 1;
    await writeFile(join(dir, 'b.txt'), b);
    const t = await s.get('b.txt');
    assert.ok(!t.ok && t.error.code === ErrorCode.SERIALIZATION_INTEGRITY_FAILED);
  });

  it('reads a blob from before sealing as it is, and seals it on its next write', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-sealed-'));
    dirs.push(dir);
    await writeFile(join(dir, 'legacy.json'), '{"a":1}');
    const r = ring();
    const s = new SealedBlobStore(dir, async () => r, 'ws_1/state');
    const g = await s.get('legacy.json');
    assert.ok(g.ok && new TextDecoder().decode(g.value) === '{"a":1}');
    await s.replace('legacy.json', '{"a":2}');
    assert.ok(isSealed(await readFile(join(dir, 'legacy.json'))));
  });

  it('after a rotation old blobs still open; reseal moves them to the new key; a revoked key locks the data', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'xo-sealed-'));
    dirs.push(dir);
    const r = ring();
    const s = new SealedBlobStore(dir, async () => r, 'ws_1/sources');
    await s.put('x', 'one');
    await s.putIfAbsent('y', 'two');
    const k2 = { id: 'dk_two', key: randomBytes(32) };
    r.keys.set(k2.id, k2);
    r.activeId = k2.id;
    assert.equal(new TextDecoder().decode(((await s.get('x')) as { value: Uint8Array }).value), 'one');
    assert.deepEqual(await s.reseal(), { resealed: 2, unchanged: 0 });
    assert.equal(sealedKeyId(await readFile(join(dir, 'x'))), 'dk_two');
    r.revoke('dk_two');
    const locked = await s.get('x');
    assert.ok(!locked.ok && locked.error.code === ErrorCode.ENCRYPTION_KEY_REVOKED);
    const w = await s.put('z', 'three');
    assert.ok(!w.ok && w.error.code === ErrorCode.ENCRYPTION_KEY_REVOKED);
  });
});
