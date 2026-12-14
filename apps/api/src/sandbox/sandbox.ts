/**
 * D7 — sandbox workspaces: one API call gives a developer (or a person trying XO) a workspace with made-up documents and fake
 * connectors, to build and run against without anything leaving it.
 *
 *  - The documents are one of the samples (`config/samples`), stored as ordinary sources.
 *  - Mail a workflow sends is captured in the sandbox's outbox (exactly as it would go: recipients, subject, body, attachments'
 *    names), marked sent with a sandbox Message-ID, and never delivered. No mail credential is needed.
 *  - A call to an integration is captured with its method, path and body, and answered `200` with empty outputs, so a declared
 *    integration can be checked and used; nothing goes to the network.
 *  - A sandbox expires (1 to 30 days, 14 by default): after that the scheduler erases it the way a person's deletion does, with a
 *    deletion certificate in the organization's log.
 *
 * The outbox is the sandbox's own made-up content, kept in its workspace data (never in an audit log), and read by its members.
 */
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';

export const SANDBOX_DAYS = Object.freeze({ default: 14, min: 1, max: 30 });
/** The most captured entries kept and shown. */
export const SANDBOX_OUTBOX_MAX = 2000;

export interface SandboxInfo {
  readonly expiresAt: string;
}

export function isSandbox(w: WorkspaceRecord): boolean {
  return w.sandbox !== undefined;
}

export function sandboxExpired(w: WorkspaceRecord, now: Date): boolean {
  return w.sandbox !== undefined && Date.parse(w.sandbox.expiresAt) <= now.getTime();
}

export type Captured =
  | {
      readonly kind: 'mail';
      readonly at: string;
      readonly messageId: string;
      readonly workflowId: string;
      readonly runId: string;
      readonly to: readonly string[];
      readonly subject: string;
      readonly body: string;
      readonly attachments: readonly string[];
      /** RT11: the Message-ID it answers (a reminder in its thread). */
      readonly inReplyTo?: string;
    }
  | {
      readonly kind: 'call';
      readonly at: string;
      readonly integration: string;
      readonly operation: string;
      readonly method: string;
      readonly path: string;
      readonly query?: Readonly<Record<string, string>>;
      readonly body?: unknown;
    };

const outboxFile = (w: WorkspaceRecord, d: WorkspaceDataConfig) => join(d.dataRootDir, w.workspaceId, 'state', 'sandbox', 'outbox.jsonl');

export async function capture(w: WorkspaceRecord, d: WorkspaceDataConfig, entry: Captured): Promise<void> {
  if (!isSandbox(w)) throw new Error('only a sandbox captures');
  await mkdir(join(d.dataRootDir, w.workspaceId, 'state', 'sandbox'), { recursive: true });
  await appendFile(outboxFile(w, d), `${JSON.stringify(entry)}\n`, 'utf8');
}

export const sandboxMessageId = (): string => `<sandbox.${randomBytes(12).toString('hex')}@sandbox.xo.invalid>`;

/** Newest first, at most `limit` (up to SANDBOX_OUTBOX_MAX). */
export async function readOutbox(w: WorkspaceRecord, d: WorkspaceDataConfig, limit = 200): Promise<{ entries: Captured[]; total: number }> {
  let text = '';
  try {
    text = await readFile(outboxFile(w, d), 'utf8');
  } catch {
    return { entries: [], total: 0 };
  }
  const all: Captured[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      all.push(JSON.parse(line) as Captured);
    } catch {
      // a line cut short by a crash is left out
    }
  }
  return { entries: all.reverse().slice(0, Math.min(limit, SANDBOX_OUTBOX_MAX)), total: all.length };
}
