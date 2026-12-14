#!/usr/bin/env node
/**
 * O13 — moves the workspaces created before organizations into one, so they are metered and governed like every other.
 * Not an HTTP route: it moves workspaces between owners' organizations, which only the instance's operator may decide.
 *
 * Usage:
 *   node --import tsx scripts/adopt-workspaces.ts [--dry-run] [--into <orgId>] [--data-dir <dir>] [--workspaces-dir <dir>]
 *
 * Without `--into`, each workspace goes into its owner's personal organization. `--dry-run` lists what would move and the storage
 * it would add to each organization, and changes nothing. The directories default to the server's (XO_WORKSPACE_DATA_DIR,
 * XO_WORKSPACES_DIR, as `loadConfig` reads them).
 */
import { LocalFsBlobStore } from '@xo/storage';
import { loadConfig } from '../src/config.js';
import { adoptLegacyWorkspaces } from '../src/organizations/adopt.js';
import { FsWorkspaceStore } from '../src/workspace/fs-workspace-store.js';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const config = loadConfig();
const dataRootDir = flag('data-dir') ?? config.workspaceDataDir;
const workspacesDir = flag('workspaces-dir') ?? config.workspacesDir;
const dryRun = args.includes('--dry-run');
const into = flag('into');

const moves = await adoptLegacyWorkspaces(
  { dataConfig: { dataRootDir } as never, workspaceStore: new FsWorkspaceStore(new LocalFsBlobStore(workspacesDir)) },
  { dryRun, ...(into !== undefined ? { into } : {}), by: `operator:${process.env['USER'] ?? 'unknown'}` },
);
if (moves.length === 0) console.log('every workspace already belongs to an organization');
for (const m of moves)
  console.log(
    `${m.moved ? 'moved' : 'would move'} ${m.workspaceId} -> ${m.orgId}  (${(m.storageBytes / 1_048_576).toFixed(1)} MiB${
      m.membersAdded.length > 0 ? `, ${m.membersAdded.length} new member(s) of the organization` : ''
    })`,
  );
