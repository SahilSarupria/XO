import { useState } from 'react';
import { can, roleLabel, whyNot } from '../domain/access';
import { WORKSPACE_ROLES, type WorkspaceRole } from '../platform/wire';
import type { ApiProblem } from '../platform/client';
import { Badge, Button, EmptyState, loadedValue, ProblemNotice, Skeleton, useLoad, When } from './primitives';
import { Button as KitButton, Dialog, Disclosure, Field, Select, TextField } from './kit';
import { useSession } from './session';
import { InvitePanel } from './InvitePanel';

/**
 * Members and roles. A person joins through an invitation LINK (S1-9) that the inviter hands over: nothing is emailed, because the
 * platform has no mail service, and none is offered or implied. An administrator can still add a person by identity ID, folded
 * away below. Whether the buttons are enabled is only a hint from
 * the caller's role; the platform decides, and a refusal is shown as a permission notice.
 */
export function MembersPanel(props: { workspaceId: string; role: WorkspaceRole | undefined; personal: boolean }) {
  const { client, mode } = useSession();
  const members = useLoad(() => client.listMembers(props.workspaceId), [client, props.workspaceId]);
  const [identityId, setIdentityId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<WorkspaceRole>('viewer');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [removing, setRemoving] = useState<{ identityId: string; name: string } | undefined>();
  const canManage = can(props.role, 'manage');
  const disabledReason = !canManage
    ? whyNot(props.role, 'manage', 'managing members')
    : props.personal
      ? 'A personal workspace is for one person and cannot have members.'
      : undefined;

  async function run(action: () => Promise<{ ok: boolean; problem?: ApiProblem }>) {
    setBusy(true);
    setProblem(undefined);
    const r = await action();
    setBusy(false);
    if (!r.ok && r.problem !== undefined) setProblem(r.problem);
    else members.reload();
    return r.ok;
  }

  const list = loadedValue(members.state);
  const nameOf = (m: { displayName?: string | undefined; identityId: string }) => m.displayName ?? m.identityId;
  const counts =
    list === undefined
      ? ''
      : WORKSPACE_ROLES.filter((r) => list.roleCounts[r] > 0)
          .map((r) => `${list.roleCounts[r]} ${roleLabel(r)}`)
          .join(' · ');
  return (
    <>
      <p className="muted small">
        Roles decide what each person can do here. Studio shows or disables controls to match, but the platform makes the final decision on
        every request.
      </p>
      {members.state.phase === 'loading' ? <Skeleton label="Loading members" rows={3} /> : null}
      {members.state.phase === 'error' ? <ProblemNotice problem={members.state.problem} onRetry={members.reload} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {list !== undefined ? (
        <>
          {counts !== '' ? (
            <p className="small" aria-label="Role counts">
              {counts}
            </p>
          ) : null}
          {list.members.length === 0 ? <EmptyState title="No members yet" /> : null}
          <div className="table members-table" role="table" aria-label="Members">
            <div className="table-head" role="row">
              <span role="columnheader">Person</span>
              <span role="columnheader">Role</span>
              <span role="columnheader">Added</span>
              <span role="columnheader">
                <span className="visually-hidden">Actions</span>
              </span>
            </div>
            {list.members.map((m) => (
              <div key={m.identityId} className="table-row" role="row">
                <span role="cell" className="members-who">
                  <span>{nameOf(m)}</span>
                  {m.displayName !== undefined && mode === 'builder' ? <span className="mono muted small">{m.identityId}</span> : null}
                  {m.isOwner ? <Badge tone="accent">Owner</Badge> : null}
                </span>
                <span role="cell">
                  {m.isOwner ? (
                    roleLabel(m.role)
                  ) : (
                    <span className="k-select members-role">
                      <select
                        className="k-input"
                        aria-label={`Role for ${nameOf(m)}`}
                        value={m.role}
                        disabled={busy || !canManage}
                        title={disabledReason}
                        onChange={(e) =>
                          void run(() => client.changeMemberRole(props.workspaceId, m.identityId, e.target.value as WorkspaceRole))
                        }
                      >
                        {WORKSPACE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {roleLabel(r)}
                          </option>
                        ))}
                      </select>
                    </span>
                  )}
                </span>
                <span role="cell" className="muted small">
                  {m.addedAt !== undefined ? <When iso={m.addedAt} /> : '—'}
                </span>
                <span role="cell">
                  {m.isOwner ? null : (
                    <Button
                      variant="quiet"
                      disabled={busy || !canManage}
                      title={disabledReason}
                      aria-label={`Remove ${nameOf(m)}`}
                      onClick={() => setRemoving({ identityId: m.identityId, name: nameOf(m) })}
                    >
                      Remove
                    </Button>
                  )}
                </span>
              </div>
            ))}
          </div>
          <Dialog
            open={removing !== undefined}
            alert
            title={removing !== undefined ? `Remove ${removing.name}?` : ''}
            onClose={() => setRemoving(undefined)}
            footer={
              <div className="k-dialog-actions">
                <KitButton variant="secondary" onClick={() => setRemoving(undefined)}>
                  Keep them
                </KitButton>
                <KitButton
                  variant="danger"
                  data-autofocus
                  onClick={() => {
                    const r = removing;
                    setRemoving(undefined);
                    if (r !== undefined) void run(() => client.removeMember(props.workspaceId, r.identityId));
                  }}
                >
                  Remove from workspace
                </KitButton>
              </div>
            }
          >
            <p>They lose access to this workspace at once. What they did here stays in its history. You can invite them again later.</p>
          </Dialog>
          {props.personal ? null : <InvitePanel workspaceId={props.workspaceId} role={props.role} />}
          <Disclosure summary="Add a person by identity ID">
            <form
              className="stack"
              aria-label="Add a person by identity ID"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() =>
                  client.addMember(props.workspaceId, {
                    identityId: identityId.trim(),
                    role,
                    ...(displayName.trim() !== '' ? { displayName: displayName.trim() } : {}),
                  }),
                ).then((ok) => {
                  if (ok) {
                    setIdentityId('');
                    setDisplayName('');
                  }
                });
              }}
            >
              <p className="muted small">
                Enter the identity ID the platform gave them. Nothing is sent. Use this to add an administrator.
              </p>
              <div className="members-add">
                <Field label="Identity ID">
                  <TextField
                    value={identityId}
                    onChange={(e) => setIdentityId(e.target.value)}
                    disabled={busy || disabledReason !== undefined}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </Field>
                <Field label="Name" optional>
                  <TextField
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    disabled={busy || disabledReason !== undefined}
                    autoComplete="off"
                  />
                </Field>
                <Field label="Role">
                  <Select
                    value={role}
                    onChange={(e) => setRole(e.target.value as WorkspaceRole)}
                    disabled={busy || disabledReason !== undefined}
                    options={WORKSPACE_ROLES.map((r) => ({ value: r, label: roleLabel(r) }))}
                  />
                </Field>
                <Button
                  variant="primary"
                  type="submit"
                  disabled={busy || disabledReason !== undefined || identityId.trim() === ''}
                  title={disabledReason}
                >
                  Add person
                </Button>
              </div>
            </form>
          </Disclosure>
          {disabledReason !== undefined ? <p className="muted small">{disabledReason}</p> : null}
        </>
      ) : null}
    </>
  );
}
