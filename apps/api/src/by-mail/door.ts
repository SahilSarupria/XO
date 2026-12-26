/** ADR 0129 — where a mailbox tells whoever answers for XO that messages came. Kept apart, so that reading mail depends on no answer. */
import { readDoc } from '../state/json-doc.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface Where {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
}
export const BY_MAIL_SETTINGS = 'by-mail/settings.json';
export const BY_MAIL_EVERY_MINUTES = 2;
type Answers = (c: Where, connectionId: string, sourceIds: readonly string[]) => Promise<void>;

const doors = new Map<string, Answers>();
export const setMailDoor = (dataRootDir: string, a: Answers): void => void doors.set(dataRootDir, a);
/** A sync never fails for an answer that did. */
export async function mailArrived(c: Where, connectionId: string, sourceIds: readonly string[]): Promise<void> {
  try {
    await doors.get(c.dataConfig.dataRootDir)?.(c, connectionId, sourceIds);
  } catch (e) {
    process.stderr.write(`[xo-api] messages to XO in ${c.workspace.workspaceId} could not be answered: ${(e as Error).message}\n`);
  }
}
/** The mailbox XO is written to, while that is switched on or waits for its first message. */
export async function askedMailbox(c: Where): Promise<string | undefined> {
  const s = await readDoc<{ connectionId?: string; on?: boolean; proof?: unknown }>(
    workspaceStateStore(c.workspace, c.dataConfig),
    BY_MAIL_SETTINGS,
  ).catch(() => undefined);
  return s?.on === true || (s !== undefined && s.proof === undefined) ? s.connectionId : undefined;
}
