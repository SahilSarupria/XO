import type { MyInvitation } from '../../platform/wire-invites';
import { roleLabel } from '../../domain/access';
import type { WorkspaceRole } from '../../platform/wire';
import { Avatar, firstNameOf } from './parts';

/** The invitations addressed to the signed-in person, above the list. */
export function Invitations(props: {
  invitations: readonly MyInvitation[];
  onAccept: (i: MyInvitation) => void;
  onDecline: (i: MyInvitation) => void;
}) {
  const n = props.invitations.length;
  if (n === 0) return null;
  return (
    <section className="wk-banner" aria-label="Invitations">
      <b>{n === 1 ? 'You’ve been invited to a workspace' : `You’ve been invited to ${n} workspaces`}</b>
      {props.invitations.map((i) => {
        const name = i.workspaceName ?? 'Untitled workspace';
        return (
          <div key={i.invitationId} className="wk-inv">
            <Avatar name={name} size="sm" />
            <div>
              <b>{name}</b>
              <div className="wk-di">
                {inviterName(i.inviterEmail)} invited you as {roleLabel(i.role as WorkspaceRole)}
              </div>
            </div>
            <span className="wk-inv-actions">
              <button type="button" className="wk-btn wk-pri" aria-label={`Accept invitation to ${name}`} onClick={() => props.onAccept(i)}>
                Accept
              </button>
              <button
                type="button"
                className="wk-btn wk-txt"
                aria-label={`Decline invitation to ${name}`}
                onClick={() => props.onDecline(i)}
              >
                Decline
              </button>
            </span>
          </div>
        );
      })}
    </section>
  );
}

export const inviterName = (email: string | undefined): string => firstNameOf(email) ?? email ?? 'Someone';
