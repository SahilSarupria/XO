/**
 * X8 — what people said an installed XO should have decided. When a person overrides an XO's decision on a row and says what the
 * outcome should have been, the facts the XO saw (from the run's own explanation of that row), what it said and what it should have
 * said are kept here, per workspace. They are the material a next version is proposed from; nothing here changes any XO.
 *
 * Workspace data, like the run records it comes from: the facts are the row's, read by the XO step.
 */
import { randomBytes } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface XoCorrection {
  readonly correctionId: string;
  readonly package: string;
  readonly version: string;
  readonly treeId: string;
  readonly workflowId: string;
  readonly runId: string;
  readonly row: number;
  /** The facts the XO decided on, by the decision's input names, as the row gave them. */
  readonly facts: Readonly<Record<string, string>>;
  /** What the XO said (its outcome), and what the person said it should have been. */
  readonly was: string;
  readonly shouldBe: string;
  readonly note?: string;
  readonly by: string;
  readonly at: string;
}

const fileOf = (w: WorkspaceRecord, dc: WorkspaceDataConfig) => join(dc.dataRootDir, w.workspaceId, 'learning', 'xo-corrections.jsonl');

export async function recordCorrection(
  w: WorkspaceRecord,
  dc: WorkspaceDataConfig,
  c: Omit<XoCorrection, 'correctionId'>,
): Promise<XoCorrection> {
  const full: XoCorrection = { correctionId: `cor_${randomBytes(10).toString('hex')}`, ...c };
  const f = fileOf(w, dc);
  await mkdir(join(f, '..'), { recursive: true });
  await appendFile(f, `${JSON.stringify(full)}\n`);
  return full;
}

/** The corrections of one XO (any version), the latest for each row of each run standing, newest last. */
export async function correctionsOf(w: WorkspaceRecord, dc: WorkspaceDataConfig, pkg: string, since?: string): Promise<XoCorrection[]> {
  const text = await readFile(fileOf(w, dc), 'utf8').catch(() => '');
  const by = new Map<string, XoCorrection>();
  for (const l of text.split('\n')) {
    if (l.trim() === '') continue;
    const c = JSON.parse(l) as XoCorrection;
    if (c.package !== pkg || (since !== undefined && c.at < since)) continue;
    by.set(`${c.runId}.${c.row}.${c.treeId}`, c);
  }
  return [...by.values()].sort((a, b) => a.at.localeCompare(b.at));
}
