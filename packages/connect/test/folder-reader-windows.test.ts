// UW-12a on Windows: there is no O_NOFOLLOW, so a file is read through the path-checked fallback. The fallback is exported so it is
// exercised here on every platform, with the same refusals `readFolderItem` makes (link, hard link, gone, outside, too large).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FolderError, listFolder, readFolderItemPathChecked, type FolderItem } from '../src/index.js';

const EXT = new Set(['.pdf', '.xlsx', '.csv', '.txt']);

async function withDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'xo-scn-win-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const refusedWith = (code: FolderError['code']) => (e: unknown) => e instanceof FolderError && e.code === code;

test('readFolderItemPathChecked reads every listed file, nested ones included, byte for byte', async () => {
  await withDir(async (root) => {
    await mkdir(join(root, 'statements'), { recursive: true });
    await writeFile(join(root, 'a.txt'), 'alpha');
    await writeFile(join(root, 'statements', 'b.csv'), 'x,y\n1,2\n');
    const listing = await listFolder(root, EXT);
    assert.equal(listing.items.length, 2);
    const got = new Map<string, string>();
    for (const item of listing.items) got.set(item.key, new TextDecoder().decode(await readFolderItemPathChecked(root, item)));
    assert.deepEqual([...got].sort(), [
      ['a.txt', 'alpha'],
      ['statements/b.csv', 'x,y\n1,2\n'],
    ]);
  });
});

test('readFolderItemPathChecked refuses a file swapped for a link, a hard-linked file, a missing file and a path out of the folder', async () => {
  await withDir(async (root) => {
    await writeFile(join(root, 'a.txt'), 'alpha');
    const [item] = (await listFolder(root, EXT)).items as [FolderItem];
    const outside = join(tmpdir(), `xo-win-target-${process.pid}.txt`);
    try {
      await rm(join(root, item.key));
      await writeFile(outside, 'not yours');
      await symlink(outside, join(root, item.key));
      await assert.rejects(readFolderItemPathChecked(root, item), refusedWith('outside_scope'));

      await rm(join(root, item.key));
      await writeFile(join(root, 'twin.txt'), 'twin');
      await link(join(root, 'twin.txt'), join(root, item.key));
      await assert.rejects(readFolderItemPathChecked(root, item), refusedWith('outside_scope'));

      await rm(join(root, item.key));
      await rm(join(root, 'twin.txt'));
      await assert.rejects(readFolderItemPathChecked(root, item), refusedWith('item_missing'));

      await assert.rejects(readFolderItemPathChecked(root, { ...item, key: '../etc/passwd' }), refusedWith('outside_scope'));
    } finally {
      await rm(outside, { force: true });
    }
  });
});

test('readFolderItemPathChecked refuses a link in a parent folder, a directory in place of a file, and a file past the size limit', async () => {
  await withDir(async (root) => {
    const elsewhere = join(root, '..', `xo-win-elsewhere-${process.pid}`);
    await mkdir(elsewhere, { recursive: true });
    try {
      await writeFile(join(elsewhere, 'c.txt'), 'secret');
      await symlink(elsewhere, join(root, 'alias'), 'dir');
      const viaAlias: FolderItem = { key: 'alias/c.txt', name: 'c.txt', extension: '.txt', sizeBytes: 6, modifiedAt: new Date().toISOString() };
      await assert.rejects(readFolderItemPathChecked(root, viaAlias), refusedWith('outside_scope'));

      await mkdir(join(root, 'dir.txt'));
      const dirItem: FolderItem = { key: 'dir.txt', name: 'dir.txt', extension: '.txt', sizeBytes: 0, modifiedAt: new Date().toISOString() };
      await assert.rejects(readFolderItemPathChecked(root, dirItem), refusedWith('outside_scope'));

      await writeFile(join(root, 'big.txt'), 'x'.repeat(100));
      const big: FolderItem = { key: 'big.txt', name: 'big.txt', extension: '.txt', sizeBytes: 5, modifiedAt: new Date().toISOString() };
      await assert.rejects(
        readFolderItemPathChecked(root, big, { maxFiles: 10, maxDepth: 4, maxFileBytes: 50, maxTotalBytes: 1e9 }),
        refusedWith('item_changed'),
      );
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});
