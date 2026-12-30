/**
 * Settings > Connected accounts (ADR 0036, UW-9): every account this workspace is connected with — which provider and account,
 * what XO may do with it, whether it still works — and, for someone who manages the workspace, revoking it (at the provider when
 * the provider allows, and XO's copy always) or giving a new app password. XO never shows a secret.
 */
import { useEffect, useRef, useState } from 'react';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { ConnectedAccount } from '../platform/wire-privacy';
import type { DriveProvider } from '../platform/wire-sources';
import { Banner, ConfirmButton, DataTable, Field, TextField } from './kit';
import { Badge, Button, EmptyState, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { ScopesNote } from './ScopesNote';
import { useSession } from './session';

const CAPABILITY_WORDS: Readonly<Record<string, string>> = {
  'message.send': 'send email',
  'message.read': 'read email',
  'files.read': 'read files',
  'forms.read': 'read form responses',
  'files.write': 'file documents into the drive',
  'calendar.read': 'read calendars',
};
const PROVIDER_WORDS: Readonly<Record<string, string>> = { google: 'Google', microsoft: 'Microsoft', zoho: 'Zoho' };
const STATE_TONE = { active: 'success', revoked: 'neutral', expired: 'warning' } as const;
const STATE_WORDS: Readonly<Record<string, string>> = { active: 'Working', revoked: 'Revoked', expired: 'Needs connecting again' };
const REVOCATION_WORDS: Readonly<Record<string, string>> = {
  performed: 'The provider confirmed it no longer lets XO in.',
  not_available: 'The provider offers no way for XO to revoke it there: remove XO from the account’s security settings too.',
  failed: 'The provider did not confirm: remove XO from the account’s security settings too.',
  not_applicable: 'There was nothing to revoke at the provider.',
};

const who = (a: ConnectedAccount): string => a.accountLabel ?? a.username ?? a.host ?? a.credentialId;

export function ConnectedAccounts(props: { workspace: Workspace }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const accounts = useLoad(() => client.connectedAccounts(ws), [client, ws]);
  const manage = can(props.workspace.role, 'manage');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [note, setNote] = useState<string | undefined>(undefined);
  const [rotating, setRotating] = useState<string | undefined>(undefined);
  const [password, setPassword] = useState('');
  if (accounts.state.phase === 'loading') return <Skeleton label="Loading connected accounts" rows={3} />;
  if (accounts.state.phase === 'error' && loadedValue(accounts.state) === undefined)
    return <ProblemNotice problem={accounts.state.problem} onRetry={accounts.reload} />;
  const list = loadedValue(accounts.state)!;
  const revoke = async (a: ConnectedAccount) => {
    setBusy(a.credentialId);
    setProblem(undefined);
    const r = await client.revokeConnectedAccount(ws, a.credentialId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setNote(`${who(a)} is disconnected and XO’s copy of its access is destroyed. ${REVOCATION_WORDS[r.value.providerRevocation] ?? ''}`);
    accounts.reload();
  };
  const rotate = async (a: ConnectedAccount) => {
    setBusy(a.credentialId);
    setProblem(undefined);
    const r = await client.rotateConnectedAccount(ws, a.credentialId, password);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setNote(`${who(a)} now uses the new app password.`);
    setRotating(undefined);
    setPassword('');
    accounts.reload();
  };
  return (
    <div className="stack">
      <p className="small">
        The accounts XO uses for this workspace: to send email, read a mailbox or a drive. XO keeps their access encrypted and never shows
        it. Revoking one stops every workflow that uses it.
      </p>
      {list.length === 0 ? (
        <EmptyState title="No account is connected">
          Connect one where it is needed: sending email, or adding a mailbox or drive in Sources.
        </EmptyState>
      ) : (
        <DataTable
          caption="Connected accounts"
          rowKey={(a) => a.credentialId}
          rows={list}
          columns={[
            { id: 'who', header: 'Account', primary: true, cell: (a) => who(a), sortValue: (a) => who(a) },
            { id: 'provider', header: 'Provider', cell: (a) => PROVIDER_WORDS[a.provider] ?? a.provider },
            { id: 'may', header: 'XO may', cell: (a) => a.capabilities.map((c) => CAPABILITY_WORDS[c] ?? c).join(', ') || '—' },
            {
              id: 'state',
              header: 'State',
              cell: (a) => (
                <Badge tone={STATE_TONE[a.state as keyof typeof STATE_TONE] ?? 'neutral'}>{STATE_WORDS[a.state] ?? a.state}</Badge>
              ),
              sortValue: (a) => a.state,
            },
            { id: 'since', header: 'Connected', cell: (a) => formatWhen(a.createdAt), sortValue: (a) => a.createdAt },
          ]}
          rowAction={(a) =>
            !manage || a.state === 'revoked' ? null : (
              <div className="row">
                {a.kind === 'basic' ? (
                  <Button variant="quiet" onClick={() => setRotating(rotating === a.credentialId ? undefined : a.credentialId)}>
                    New app password
                  </Button>
                ) : null}
                <ConfirmButton
                  variant="danger"
                  consequence={`XO stops using ${who(a)} and destroys its access. Workflows that use it stop until another account is connected.`}
                  confirmLabel={`Revoke ${who(a)}`}
                  onConfirm={() => void revoke(a)}
                >
                  Revoke
                </ConfirmButton>
              </div>
            )
          }
        />
      )}
      {rotating !== undefined
        ? (() => {
            const a = list.find((x) => x.credentialId === rotating)!;
            return (
              <form
                className="stack"
                aria-label="Give a new app password"
                onSubmit={(e) => {
                  e.preventDefault();
                  void rotate(a);
                }}
              >
                <Field
                  label={`New app password for ${who(a)}`}
                  hint="Make it in the mail provider’s security settings. XO checks it before keeping it."
                >
                  <TextField type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                </Field>
                <div className="row">
                  <Button type="submit" disabled={password === ''} pending={busy === a.credentialId}>
                    Use the new password
                  </Button>
                  <Button variant="quiet" onClick={() => setRotating(undefined)}>
                    Cancel
                  </Button>
                </div>
              </form>
            );
          })()
        : null}
      {note !== undefined ? (
        <Banner tone="info" title="Done.">
          <p className="small">{note}</p>
        </Banner>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {manage ? (
        <FileIntoDrive
          ws={ws}
          filing={list.filter((a) => a.state === 'active' && a.capabilities.includes('files.write'))}
          onCheck={accounts.reload}
        />
      ) : null}
    </div>
  );
}

const DRIVE_NAME: Readonly<Record<DriveProvider, string>> = { google: 'Google Drive', microsoft: 'OneDrive' };
const CONSENT_POLL_MS = 4000;

/**
 * G2g: a drive a workflow may file its documents into: a sign-in with the `files.write` permission. The workflow files there only
 * after a person approves which documents go where, in folders XO makes, and reads each file back.
 */
function FileIntoDrive(props: { ws: string; filing: readonly ConnectedAccount[]; onCheck: () => void }) {
  const { client } = useSession();
  const providers = useLoad(() => client.oauthProviders(props.ws), [client, props.ws]);
  const [consent, setConsent] = useState<{ provider: DriveProvider; authorizationUrl: string; expiresAt: string } | undefined>(undefined);
  const [starting, setStarting] = useState<DriveProvider | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const before = useRef(props.filing.length);
  const check = useRef(props.onCheck);
  check.current = props.onCheck;
  // while the person is at the provider, look for the new sign-in now and then; stop once it is here
  useEffect(() => {
    if (consent === undefined) return;
    if (props.filing.length > before.current) {
      setConsent(undefined);
      return;
    }
    const t = setInterval(() => check.current(), CONSENT_POLL_MS);
    return () => clearInterval(t);
  }, [consent, props.filing.length]);
  const offered = (loadedValue(providers.state) ?? []).filter(
    (p): p is typeof p & { provider: DriveProvider } =>
      (p.provider === 'google' || p.provider === 'microsoft') && p.configured && p.capabilities.some((c) => c.capability === 'files.write'),
  );
  const start = async (provider: DriveProvider) => {
    setProblem(undefined);
    setStarting(provider);
    const r = await client.startFilingConsent(props.ws, provider);
    setStarting(undefined);
    if (!r.ok) return setProblem(r.problem);
    before.current = props.filing.length;
    setConsent({ provider, ...r.value });
  };
  return (
    <section className="stack" aria-labelledby="file-into-drive">
      <h3 id="file-into-drive">File documents into a drive</h3>
      <p className="small">
        A workflow can file the documents it works on into your own Google Drive or OneDrive. It files only after a person approves which
        documents go into which folder, makes its own folders there, and reads each file back to check it arrived as sent. On Google Drive
        XO sees only the folders and files it made; on OneDrive the permission covers your own files, and XO only adds what it files.
      </p>
      {props.filing.length > 0 ? (
        <ul aria-label="Drives workflows can file into" className="small">
          {props.filing.map((a) => (
            <li key={a.credentialId}>
              {DRIVE_NAME[a.provider as DriveProvider] ?? a.provider} of {who(a)}
            </li>
          ))}
        </ul>
      ) : null}
      {providers.state.phase === 'loading' ? <Skeleton label="Loading the drives XO can connect" rows={1} /> : null}
      {providers.state.phase === 'error' ? <ProblemNotice problem={providers.state.problem} onRetry={providers.reload} /> : null}
      {providers.state.phase === 'ready' && offered.length === 0 ? (
        <p className="muted small">No drive provider is set up on this XO, so none can be connected yet.</p>
      ) : null}
      {consent === undefined ? (
        <div className="row">
          {offered.map((p) => (
            <Button key={p.provider} onClick={() => void start(p.provider)} pending={starting === p.provider}>
              Connect {DRIVE_NAME[p.provider]} for filing
            </Button>
          ))}
        </div>
      ) : (
        <div className="stack">
          <a className="btn btn-primary" href={consent.authorizationUrl} target="_blank" rel="noopener noreferrer">
            Open {DRIVE_NAME[consent.provider]} to allow filing
          </a>
          <ScopesNote workspaceId={props.ws} provider={consent.provider} capability="files.write" />
          <p className="muted small" role="status">
            Waiting for you to allow it. This page carries on by itself once you have; the link works until {formatWhen(consent.expiresAt)}.
          </p>
          <div className="row">
            <Button variant="quiet" onClick={props.onCheck}>
              I have allowed it
            </Button>
            <Button variant="quiet" onClick={() => setConsent(undefined)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
