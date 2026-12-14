import type { SystemMail } from '../lifecycle/system-mail.js';
import { peopleStoreFor } from '../people/people-store.js';

/**
 * V12 — a notice to the one person an event concerns, by mail as well as in the app (where `GET /notifications` shows it to that
 * person only). Today: a waiting step handed to someone (`approval.delegated`). The audit entry carries identity ids only; the
 * address comes from the people store (the address a sign-in method verified), and the mail says what happened and where, never the
 * delegation's reason, a value or a row. Best effort: the delegation stands whether or not the mail goes, and nothing is sent where
 * the instance has no system mail or the person no verified address.
 */
export interface NoticeMailer {
  readonly mail: SystemMail;
  readonly publicBaseUrl?: string;
}

const mailers = new Map<string, NoticeMailer>();

export function setNoticeMailer(dataRootDir: string, m: NoticeMailer | undefined): void {
  if (m === undefined) mailers.delete(dataRootDir);
  else mailers.set(dataRootDir, m);
}

/** The audit events that concern one person, and who (the `detail` field naming them). */
export const PERSONAL_EVENTS: Readonly<Record<string, string>> = Object.freeze({ 'approval.delegated': 'to', 'approval.escalated': 'to' });

export function concerns(entry: { readonly event: string; readonly detail?: Readonly<Record<string, unknown>> }): string | undefined {
  const field = PERSONAL_EVENTS[entry.event];
  if (field === undefined) return undefined;
  const who = entry.detail?.[field];
  return typeof who === 'string' && who.length > 0 ? who : undefined;
}

export async function mailPersonalNotice(
  w: { readonly dataRootDir: string; readonly workspaceId: string; readonly workspaceName?: string },
  entry: { readonly event: string; readonly actor: { readonly identityId: string }; readonly detail?: Readonly<Record<string, unknown>> },
): Promise<boolean> {
  const m = mailers.get(w.dataRootDir);
  const who = concerns(entry);
  if (m === undefined || who === undefined || who === entry.actor.identityId) return false;
  const person = await peopleStoreFor(w.dataRootDir)
    .get(who)
    .catch(() => undefined);
  if (person?.email === undefined) return false;
  const where = (w.workspaceName ?? 'a workspace').replace(/[\r\n]+/g, ' ').slice(0, 120);
  const link = m.publicBaseUrl !== undefined ? `${m.publicBaseUrl.replace(/\/+$/, '')}/workspaces/${w.workspaceId}/inbox` : undefined;
  await m.mail.send({
    to: person.email,
    subject: `A step is waiting for you in ${where}`,
    text: [
      `A step that needs a person's decision was handed to you in "${where}".`,
      '',
      link !== undefined ? `Open your inbox to see it and decide: ${link}` : 'Open XO and look in your inbox to see it and decide.',
      '',
      'Until you decide, the run waits. The person who handed it to you can take it back.',
    ].join('\n'),
  });
  return true;
}
