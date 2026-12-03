/**
 * S1-9 — invitation links (`…/invitations`, `POST /invitations/accept`). The link's token is returned once, when it is made; it is
 * never listed. Everything is checked; a field that breaks the contract makes the whole answer a problem.
 */
import { WireParseError, arr, obj, optStr, str } from './wire';

export type InvitationState = 'pending' | 'used' | 'revoked' | 'declined' | 'expired';
const STATES: readonly string[] = ['pending', 'used', 'revoked', 'declined', 'expired'];

export interface InvitationView {
  readonly invitationId: string;
  readonly role: string;
  readonly state: InvitationState;
  readonly createdBy: string;
  /** Set on an invitation addressed to an email. */
  readonly email?: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly usedAt?: string;
}

function parseOne(v: unknown, path: string): InvitationView {
  const o = obj(v, path);
  const state = str(o['state'], `${path}.state`);
  if (!STATES.includes(state)) throw new WireParseError(`${path}.state`, STATES.join(', '));
  const usedAt = optStr(o['usedAt'], `${path}.usedAt`);
  const email = optStr(o['email'], `${path}.email`);
  return {
    ...(email !== undefined ? { email } : {}),
    invitationId: str(o['invitationId'], `${path}.invitationId`),
    role: str(o['role'], `${path}.role`),
    state: state as InvitationState,
    createdBy: str(o['createdBy'], `${path}.createdBy`),
    createdAt: str(o['createdAt'], `${path}.createdAt`),
    expiresAt: str(o['expiresAt'], `${path}.expiresAt`),
    ...(usedAt !== undefined ? { usedAt } : {}),
  };
}

export const parseInvitationList = (v: unknown): InvitationView[] =>
  arr(obj(v, 'body')['invitations'], 'invitations').map((x, i) => parseOne(x, `invitations[${i}]`));
export const parseInvitationMade = (v: unknown): { invitation: InvitationView; token: string } => {
  const o = obj(v, 'body');
  return { invitation: parseOne(o['invitation'], 'invitation'), token: str(o['token'], 'token') };
};
export const parseInvitation = (v: unknown): InvitationView => parseOne(obj(v, 'body')['invitation'], 'invitation');
export const parseJoined = (v: unknown): { workspaceId: string; role: string } => {
  const o = obj(v, 'body');
  return { workspaceId: str(o['workspaceId'], 'workspaceId'), role: str(o['role'], 'role') };
};
export const parseInvitationSent = (v: unknown): { invitation: InvitationView; emailed: boolean } => {
  const o = obj(v, 'body');
  return { invitation: parseOne(o['invitation'], 'invitation'), emailed: o['emailed'] === true };
};

/** Who is signed in (`GET /me`). `email` is only ever one a sign-in method verified. */
export interface Me {
  readonly identityId: string;
  readonly email?: string;
  readonly emailsInvitations: boolean;
}
export const parseMe = (v: unknown): Me => {
  const o = obj(v, 'body');
  const email = optStr(o['email'], 'email');
  return {
    identityId: str(o['identityId'], 'identityId'),
    ...(email !== undefined ? { email } : {}),
    emailsInvitations: o['emailsInvitations'] === true,
  };
};

/** An invitation addressed to the signed-in person (`GET /me/invitations`). */
export interface MyInvitation {
  readonly invitationId: string;
  readonly workspaceId: string;
  readonly workspaceName?: string;
  readonly role: string;
  readonly inviterEmail?: string;
}
export const parseMyInvitations = (v: unknown): MyInvitation[] =>
  arr(obj(v, 'body')['invitations'], 'invitations').map((x, i) => {
    const o = obj(x, `invitations[${i}]`);
    const workspaceName = optStr(o['workspaceName'], 'workspaceName');
    const inviterEmail = optStr(o['inviterEmail'], 'inviterEmail');
    return {
      invitationId: str(o['invitationId'], 'invitationId'),
      workspaceId: str(o['workspaceId'], 'workspaceId'),
      role: str(o['role'], 'role'),
      ...(workspaceName !== undefined ? { workspaceName } : {}),
      ...(inviterEmail !== undefined ? { inviterEmail } : {}),
    };
  });
