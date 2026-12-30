import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem, Result } from '../platform/client';
import type {
  CalendarAccount,
  CalendarProtocol,
  DirectoryEntry,
  DriveAccount,
  DriveFolder,
  DriveProvider,
  MailAccount,
  MailboxProbe,
  MailProviderSuggestion,
  MailProtocol,
  Pairing,
  SourceConnectionDetail,
  SourceConnectionOptions,
  SourceConnectionSummary,
} from '../platform/wire-sources';
import { MAIL_PROTOCOLS } from '../platform/wire-sources';
import type { WorkspaceRole } from '../platform/wire';
import {
  CALENDAR_PROTOCOL_LABEL,
  KIND_LABEL,
  MAIL_PROTOCOL_LABEL,
  suggestedCalendarProtocol,
  PROVIDER_LABEL,
  mailServerHint,
  suggestedMailProtocol,
  agentCommands,
  agentLine,
  driveUnavailableLine,
  freshnessView,
  plural,
  scheduleLine,
  syncReportLines,
} from '../domain/sourceConnections';
import { Badge, Button, ProblemNotice, Skeleton, Spinner, formatBytes, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { SourcesOverview } from './SourcesOverview';
import { FolderRootsNote } from './FolderRootsNote';
import { Card } from './kit';
import { ScopesNote } from './ScopesNote';
import { formatDate } from '../domain/locale';

type Route =
  | { readonly kind: 'list' }
  | { readonly kind: 'add-server-folder' }
  | { readonly kind: 'add-drive'; readonly provider: DriveProvider }
  | { readonly kind: 'add-computer' }
  | { readonly kind: 'add-mailbox' }
  | { readonly kind: 'add-calendar' }
  | { readonly kind: 'detail'; readonly id: string; readonly pairing?: Pairing };

/** What to OFFER by role; the server decides every action again. An unknown role (older server) offers everything. */
const may = (role: WorkspaceRole | undefined, need: 'manage' | 'author'): boolean =>
  role === undefined || role === 'admin' || (need === 'author' && role === 'publisher');

/**
 * UW-12a — the workspace's folders and drives (docs/SOURCE_CONNECTIONS.md): a folder on the XO server, OneDrive or SharePoint, Google
 * Drive, or a folder on someone's own computer through the XO agent. Hidden entirely on a server that does not offer source connections.
 */
export function WorkspaceSources(props: { readonly ws: string; readonly role?: WorkspaceRole; readonly absent?: ReactNode }) {
  const { client } = useSession();
  const [route, setRoute] = useState<Route>({ kind: 'list' });
  const options = useLoad(() => client.sourceConnectionOptions(props.ws), [props.ws]);
  if (options.state.phase === 'error' && options.state.problem.kind === 'not_found') return <>{props.absent ?? null}</>;
  if (options.state.phase === 'loading') return <Skeleton label="Loading folders and drives" rows={1} />;
  if (options.state.phase === 'error') return <ProblemNotice problem={options.state.problem} onRetry={options.reload} />;
  const opts = options.state.value;
  const back = () => setRoute({ kind: 'list' });
  return (
    <div className="sc-panel" aria-label="Folders, drives and mailboxes">
      {route.kind === 'list' ? <SourcesOverview ws={props.ws} role={props.role} options={opts} go={setRoute} /> : null}
      {route.kind === 'list' ? <ConnectDirectory ws={props.ws} /> : null}
      {route.kind === 'add-server-folder' ? (
        <AddServerFolder ws={props.ws} onDone={(id) => setRoute({ kind: 'detail', id })} onCancel={back} />
      ) : null}
      {route.kind === 'add-drive' ? (
        <AddDrive ws={props.ws} provider={route.provider} onDone={(id) => setRoute({ kind: 'detail', id })} onCancel={back} />
      ) : null}
      {route.kind === 'add-mailbox' ? (
        <AddMailbox ws={props.ws} options={opts} onDone={(id) => setRoute({ kind: 'detail', id })} onCancel={back} />
      ) : null}
      {route.kind === 'add-calendar' ? (
        <AddCalendar ws={props.ws} options={opts} onDone={(id) => setRoute({ kind: 'detail', id })} onCancel={back} />
      ) : null}
      {route.kind === 'add-computer' ? (
        <AddComputer ws={props.ws} onDone={(id, pairing) => setRoute({ kind: 'detail', id, pairing })} onCancel={back} />
      ) : null}
      {route.kind === 'detail' ? (
        <ConnectionDetail
          ws={props.ws}
          id={route.id}
          role={props.role}
          options={opts}
          {...(route.pairing !== undefined ? { pairing: route.pairing } : {})}
          onBack={back}
        />
      ) : null}
    </div>
  );
}

// -- list ----------------------------------------------------------------------------------------------------------------------

function ConnectionList(props: { ws: string; role: WorkspaceRole | undefined; options: SourceConnectionOptions; go: (r: Route) => void }) {
  const { client } = useSession();
  const list = useLoad(() => client.listSourceConnections(props.ws), [props.ws]);
  const canAdd = may(props.role, 'manage');
  return (
    <div className="stack">
      <h3>Folders, drives and mailboxes</h3>
      <p className="muted">
        XO keeps these in step with the workspace: new and changed files and new mail arrive as new versions, and nothing is ever changed
        where they live.
      </p>
      {list.state.phase === 'loading' ? <Skeleton label="Loading connected folders" rows={2} /> : null}
      {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}
      {list.state.phase === 'ready' && list.state.value.length === 0 ? (
        <p className="muted">Nothing is connected to this workspace yet.</p>
      ) : null}
      {list.state.phase === 'ready' && list.state.value.length > 0 ? (
        <ul className="connect-list" aria-label="Connected folders and drives">
          {list.state.value.map((c) => (
            <ConnectionRow key={c.connectionId} c={c} onOpen={() => props.go({ kind: 'detail', id: c.connectionId })} />
          ))}
        </ul>
      ) : null}
      {canAdd ? (
        <div className="sc-add" role="group" aria-label="Connect a folder or drive">
          <div className="card connect-add-card">
            <strong>A folder on this computer</strong>
            <p className="muted">
              A folder on the computer XO runs on, such as the one you download statements into. XO reads it now and again each time you
              sync it.
            </p>
            {props.options.localFolder.available ? (
              <Button variant="primary" onClick={() => props.go({ kind: 'add-server-folder' })}>
                Connect a folder on this computer
              </Button>
            ) : (
              <p className="small">
                <FolderRootsNote />
              </p>
            )}
          </div>
          <div className="card connect-add-card">
            <strong>A folder on another computer</strong>
            <p className="muted">
              Someone's own laptop or office PC, when XO runs elsewhere. The XO agent on that computer sends the folder to XO.
            </p>
            <Button onClick={() => props.go({ kind: 'add-computer' })}>Connect another computer's folder</Button>
          </div>
          {props.options.mailboxes.some((m) => m.available) ? (
            <div className="card connect-add-card">
              <strong>A mailbox</strong>
              <p className="muted">
                Statements, advices and replies that arrive by email, with their attachments. Read-only: XO never sends, marks or deletes
                mail here.
              </p>
              <Button onClick={() => props.go({ kind: 'add-mailbox' })}>Connect a mailbox</Button>
            </div>
          ) : null}
          {props.options.calendars.some((m) => m.available) ? (
            <div className="card connect-add-card">
              <strong>A calendar</strong>
              <p className="muted">
                Meetings that repeat, who they are with, and the dates in them. Read-only: XO never adds, changes or answers an event.
              </p>
              <Button onClick={() => props.go({ kind: 'add-calendar' })}>Connect a calendar</Button>
            </div>
          ) : null}
          {props.options.drives.map((d) => (
            <div key={d.provider} className="card connect-add-card">
              <strong>{d.displayName}</strong>
              <p className="muted">Read-only access to one folder, through an account you connect.</p>
              {d.available ? (
                <Button onClick={() => props.go({ kind: 'add-drive', provider: d.provider })}>Connect {d.displayName}</Button>
              ) : (
                <p className="small">{driveUnavailableLine(d.reason, d.displayName)}</p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">Your role lets you see connected folders, not add them.</p>
      )}
      <ConnectDirectory ws={props.ws} />
    </div>
  );
}

const CATEGORY_TITLE: Readonly<Record<DirectoryEntry['category'], string>> = {
  documents: 'Documents XO reads',
  mail_in: 'Mailboxes XO reads',
  mail_out: 'Sending mail',
  actions: 'Systems a workflow step can use',
  people: 'Who leads which team',
};

/** Phase 1.1 (ADR 0068): everything XO can connect to, what it does there, what it never does, and what is connected. */
function ConnectDirectory(props: { ws: string }) {
  const { client } = useSession();
  const dir = useLoad(() => client.connectDirectory(props.ws), [props.ws]);
  if (dir.state.phase === 'error' && dir.state.problem.kind === 'not_found') return null;
  return (
    <details className="card sc-directory k-disclosure">
      <summary className="k-disclosure-summary">Everything XO can connect to</summary>
      {dir.state.phase === 'loading' ? <Skeleton label="Loading the list" rows={2} /> : null}
      {dir.state.phase === 'error' ? <ProblemNotice problem={dir.state.problem} onRetry={dir.reload} /> : null}
      {dir.state.phase === 'ready'
        ? (['documents', 'mail_in', 'mail_out', 'actions', 'people'] as const).map((cat) => {
            const entries = (loadedValue(dir.state) ?? []).filter((e) => e.category === cat);
            return (
              <section key={cat} className="stack" aria-label={CATEGORY_TITLE[cat]}>
                <h4>{CATEGORY_TITLE[cat]}</h4>
                <ul className="connect-list">
                  {entries.map((e) => (
                    <li key={e.id} className="connect-row">
                      <div className="stack">
                        <strong>{e.name}</strong>
                        <span className="small">{e.does}</span>
                        <span className="small muted">Never: {e.never.replace(/^./, (c) => c.toLowerCase())}</span>
                        {e.examples.length > 0 ? <span className="small muted">For example {e.examples.join(', ')}.</span> : null}
                        {!e.available ? <span className="small">{e.missingText.join(' ')}</span> : null}
                      </div>
                      <div className="connect-row-end">
                        {e.connected !== undefined && e.connected > 0 ? (
                          <Badge tone="success">{plural(e.connected, 'connected', 'connected')}</Badge>
                        ) : null}
                        {!e.available ? <Badge tone="neutral">Not set up here</Badge> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })
        : null}
    </details>
  );
}

function ConnectionRow(props: { c: SourceConnectionSummary; onOpen: () => void }) {
  const f = freshnessView(props.c.freshness);
  return (
    <li className="card connect-row">
      <div>
        <strong>{props.c.displayName}</strong>
        <p className="muted">
          {KIND_LABEL[props.c.kind]} · {plural(props.c.files, 'file')}
        </p>
      </div>
      <div className="connect-row-end">
        <Badge tone={f.tone}>{f.label}</Badge>
        <Button onClick={props.onOpen} aria-label={`Open ${props.c.displayName}`}>
          Open
        </Button>
      </div>
    </li>
  );
}

// -- add: a folder on this computer (the one XO runs on) ----------------------------------------------------------------------

function AddServerFolder(props: { ws: string; onDone: (id: string) => void; onCancel: () => void }) {
  const { client } = useSession();
  const [root, setRoot] = useState('');
  const [at, setAt] = useState<string | undefined>(undefined);
  const listing = useLoad(() => client.browseLocalFolders(props.ws, at), [props.ws, at]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const here = loadedValue(listing.state);
  const connect = async (path: string) => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.createSourceConnection(props.ws, { kind: 'local_folder', root: path.trim() });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onDone(r.value.connection.connectionId);
  };
  return (
    <div className="stack">
      <h3>Connect a folder on this computer</h3>
      <p className="muted small">
        Choose the folder, then connect it. XO only reads it: nothing in it is changed, moved or deleted. It must be inside a folder this XO
        is allowed to read.
      </p>
      <div className="stack" role="group" aria-label="Choose a folder">
        {here?.path !== undefined ? (
          <div className="row">
            <strong className="small">{here.path}</strong>
            <span className="muted small">
              {here.readableFiles} file{here.readableFiles === 1 ? '' : 's'} XO can read here
            </span>
          </div>
        ) : (
          <p className="small">Folders XO may read:</p>
        )}
        <div className="row">
          {here?.parent !== undefined ? (
            <Button variant="quiet" onClick={() => setAt(here.parent)}>
              Up one folder
            </Button>
          ) : null}
          {here?.path !== undefined ? (
            <Button variant="primary" pending={busy} onClick={() => connect(here.path!)}>
              Connect this folder
            </Button>
          ) : null}
        </div>
        {listing.state.phase === 'loading' ? <Spinner label="Listing folders" /> : null}
        {listing.state.phase === 'error' ? <ProblemNotice problem={listing.state.problem} onRetry={listing.reload} /> : null}
        {here !== undefined && here.folders.length === 0 ? <p className="muted small">No folders inside this one.</p> : null}
        {here !== undefined && here.folders.length > 0 ? (
          <ul className="connect-list" aria-label="Folders">
            {here.folders.map((f) => (
              <li key={f.path}>
                <Button variant="quiet" onClick={() => setAt(f.path)}>
                  {f.name}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <details>
        <summary className="small">Or type the folder’s path</summary>
        <label htmlFor="sc-root">Folder path</label>
        <input
          id="sc-root"
          className="input"
          value={root}
          onChange={(e) => setRoot(e.target.value)}
          placeholder="/Users/you/Documents/Brokerage April"
          autoComplete="off"
        />
        <Button pending={busy} disabled={root.trim().length === 0} onClick={() => connect(root)}>
          Connect folder
        </Button>
      </details>
      {busy ? <Spinner label="Reading the folder" /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// -- add: a drive --------------------------------------------------------------------------------------------------------------

const CONSENT_POLL_MS = 4000;

function AddDrive(props: { ws: string; provider: DriveProvider; onDone: (id: string) => void; onCancel: () => void }) {
  const { client } = useSession();
  const name = props.provider === 'microsoft' ? 'OneDrive or SharePoint' : 'Google Drive';
  const accounts = useLoad(() => client.driveAccounts(props.ws), [props.ws]);
  const [consent, setConsent] = useState<{ authorizationUrl: string; expiresAt: string } | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [account, setAccount] = useState<string | undefined>(undefined);
  const mine: DriveAccount[] =
    accounts.state.phase === 'ready' ? accounts.state.value.filter((a) => a.provider === props.provider && a.state === 'active') : [];
  const chosen = account ?? (mine.length === 1 ? mine[0]!.credentialId : undefined);

  // While the person is at the provider, look for the new account now and then.
  const reload = useRef(accounts.reload);
  reload.current = accounts.reload;
  useEffect(() => {
    if (consent === undefined || mine.length > 0) return;
    const t = setInterval(() => reload.current(), CONSENT_POLL_MS);
    return () => clearInterval(t);
  }, [consent, mine.length]);

  const start = async () => {
    setProblem(undefined);
    const r = await client.startDriveConsent(props.ws, props.provider);
    if (!r.ok) return setProblem(r.problem);
    setConsent(r.value);
  };

  return (
    <div className="stack">
      <h3>Connect {name}</h3>
      {accounts.state.phase === 'loading' ? <Skeleton label="Loading connected accounts" rows={1} /> : null}
      {accounts.state.phase === 'error' ? <ProblemNotice problem={accounts.state.problem} onRetry={accounts.reload} /> : null}
      {accounts.state.phase === 'ready' && mine.length === 0 ? (
        <div className="stack">
          <p>
            First connect a {PROVIDER_LABEL[props.provider]} account. XO asks only to read files; it cannot change, share or delete
            anything.
          </p>
          {consent === undefined ? (
            <Button variant="primary" onClick={() => start()}>
              Connect a {PROVIDER_LABEL[props.provider]} account
            </Button>
          ) : (
            <div className="stack">
              <a className="btn btn-primary" href={consent.authorizationUrl} target="_blank" rel="noopener noreferrer">
                Open {PROVIDER_LABEL[props.provider]} to allow read-only access
              </a>
              <ScopesNote
                workspaceId={props.ws}
                provider={props.provider}
                capability={props.provider === 'google' ? ['files.read', 'forms.read'] : 'files.read'}
              />
              <p className="muted small" role="status">
                Waiting for you to allow access. This page carries on by itself once you have; the link works until{' '}
                {formatWhen(consent.expiresAt)}.
              </p>
              <Button variant="quiet" onClick={accounts.reload}>
                I have allowed access
              </Button>
            </div>
          )}
        </div>
      ) : null}
      {mine.length > 1 ? (
        <fieldset className="stack">
          <legend>Which account?</legend>
          {mine.map((a) => (
            <label key={a.credentialId}>
              <input type="radio" name="sc-account" checked={chosen === a.credentialId} onChange={() => setAccount(a.credentialId)} />{' '}
              {a.accountLabel ?? a.credentialId}
            </label>
          ))}
        </fieldset>
      ) : null}
      {chosen !== undefined ? <FolderBrowser ws={props.ws} provider={props.provider} credentialId={chosen} onDone={props.onDone} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function FolderBrowser(props: { ws: string; provider: DriveProvider; credentialId: string; onDone: (id: string) => void }) {
  const { client } = useSession();
  const [trail, setTrail] = useState<readonly DriveFolder[]>([]);
  const parent = trail.at(-1)?.ref;
  const folders = useLoad(
    () => client.driveFolders(props.ws, props.provider, props.credentialId, parent),
    [props.ws, props.provider, props.credentialId, parent],
  );
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const connect = async (f: DriveFolder) => {
    setBusy(f.ref);
    setProblem(undefined);
    const r = await client.createSourceConnection(props.ws, {
      kind: props.provider === 'microsoft' ? 'microsoft_drive' : 'google_drive',
      credentialId: props.credentialId,
      folder: f.ref,
    });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onDone(r.value.connection.connectionId);
  };
  return (
    <div className="stack">
      <nav aria-label="Where you are in the drive" className="row">
        <Button variant="quiet" onClick={() => setTrail([])} disabled={trail.length === 0}>
          Drives
        </Button>
        {trail.map((f, i) => (
          <Button key={f.ref} variant="quiet" onClick={() => setTrail(trail.slice(0, i + 1))} disabled={i === trail.length - 1}>
            / {f.name}
          </Button>
        ))}
      </nav>
      {folders.state.phase === 'loading' ? <Spinner label="Listing folders" /> : null}
      {folders.state.phase === 'error' ? <ProblemNotice problem={folders.state.problem} onRetry={folders.reload} /> : null}
      {folders.state.phase === 'ready' && folders.state.value.length === 0 ? <p className="muted">No folders here.</p> : null}
      {folders.state.phase === 'ready' && folders.state.value.length > 0 ? (
        <ul className="connect-list" aria-label="Folders">
          {folders.state.value.map((f) => (
            <li key={f.ref} className="card connect-row">
              <strong>{f.name}</strong>
              <div className="connect-row-end">
                <Button onClick={() => setTrail([...trail, f])} aria-label={`Look inside ${f.name}`}>
                  Look inside
                </Button>
                <Button variant="primary" pending={busy === f.ref} onClick={() => connect(f)} aria-label={`Connect ${f.name}`}>
                  Connect this folder
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {busy !== undefined ? <Spinner label="Reading the folder" /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

// -- add: a mailbox (Phase 1.1, ADR 0068) ----------------------------------------------------------------------------------------

const firstOfLastMonth = (): string => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
};

function AddMailbox(props: { ws: string; options: SourceConnectionOptions; onDone: (id: string) => void; onCancel: () => void }) {
  const { client } = useSession();
  const offered = props.options.mailboxes.filter((m) => m.available).map((m) => m.protocol);
  const [address, setAddress] = useState('');
  const [protocol, setProtocol] = useState<MailProtocol | undefined>(undefined);
  const [credentialId, setCredentialId] = useState<string | undefined>(undefined);
  const [since, setSince] = useState(firstOfLastMonth());
  const [port, setPort] = useState<number | undefined>(undefined);
  const [folders, setFolders] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
  // The instance knows more than the address (where a company domain's mail is delivered); until it answers, the address decides.
  const domain = valid ? (address.trim().split('@')[1] ?? '').toLowerCase() : '';
  const server = useLoad<MailProviderSuggestion | undefined>(
    async () => (domain === '' ? { ok: true as const, value: undefined } : client.mailProvider(props.ws, address.trim())),
    [props.ws, domain],
  );
  const serverSuggestion = server.state.phase === 'ready' ? server.state.value : undefined;
  const fromServer = serverSuggestion?.basis === 'unknown' ? undefined : MAIL_PROTOCOLS.find((p) => p === serverSuggestion?.protocol);
  const suggested = valid ? (fromServer ?? suggestedMailProtocol(address.trim())) : undefined;
  const chosen = protocol ?? (suggested !== undefined && offered.includes(suggested) ? suggested : offered[0]);

  const connect = async () => {
    if (chosen === undefined || credentialId === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.createSourceConnection(props.ws, {
      kind: 'mailbox',
      mailbox: {
        protocol: chosen,
        credentialId,
        address: address.trim(),
        ...(port !== undefined ? { port } : {}),
        folders: chosen === 'pop3' ? [] : folders,
        since,
      },
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onDone(r.value.connection.connectionId);
  };

  return (
    <div className="stack">
      <h3>Connect a mailbox</h3>
      <p className="muted">
        XO reads the messages that arrive here, with their attachments, from the date you choose. It never sends, marks as read, moves or
        deletes anything in the mailbox.
      </p>
      <label className="stack">
        <span>Email address</span>
        <input
          type="email"
          autoComplete="off"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            setCredentialId(undefined);
          }}
          placeholder="accounts@yourcompany.in"
        />
      </label>
      {valid && serverSuggestion !== undefined ? (
        <div className="stack" aria-label="About this mailbox">
          <p className="small">
            {serverSuggestion.basis === 'unknown'
              ? 'XO could not tell who runs this mailbox.'
              : `This looks like ${serverSuggestion.provider}.`}
          </p>
          <ul className="small">
            {serverSuggestion.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {valid ? (
        <fieldset className="stack">
          <legend>How XO reads it</legend>
          {offered.map((p) => (
            <label key={p}>
              <input
                type="radio"
                name="mb-protocol"
                checked={chosen === p}
                onChange={() => {
                  setProtocol(p);
                  setCredentialId(undefined);
                }}
              />{' '}
              {p === 'imap' || p === 'pop3'
                ? `With the mailbox password (${MAIL_PROTOCOL_LABEL[p]})`
                : `Sign in to ${MAIL_PROTOCOL_LABEL[p]}`}
              {p === suggested ? <span className="muted small"> — usual for this address</span> : null}
            </label>
          ))}
        </fieldset>
      ) : null}
      {valid && chosen !== undefined && credentialId === undefined ? (
        chosen === 'imap' || chosen === 'pop3' ? (
          <MailPassword
            key={`${chosen}:${address.trim().toLowerCase()}`}
            ws={props.ws}
            address={address.trim()}
            protocol={chosen}
            {...(serverSuggestion?.protocol === chosen && serverSuggestion.host !== undefined
              ? { serverHint: { host: serverSuggestion.host, port: serverSuggestion.port ?? (chosen === 'imap' ? 993 : 995) } }
              : {})}
            onSaved={(id, p) => {
              setCredentialId(id);
              setPort(p);
            }}
          />
        ) : (
          <MailSignIn ws={props.ws} protocol={chosen} onChosen={setCredentialId} />
        )
      ) : null}
      {credentialId !== undefined && chosen !== undefined ? (
        <div className="stack">
          {chosen === 'imap' ? (
            <ImapFolders ws={props.ws} credentialId={credentialId} {...(port !== undefined ? { port } : {})} onChange={setFolders} />
          ) : null}
          {chosen === 'microsoft_graph' || chosen === 'gmail_api' ? (
            <div className="stack">
              <label className="stack">
                <span>{chosen === 'gmail_api' ? 'Labels to read (label ids, comma separated)' : 'Folders to read (comma separated)'}</span>
                <input
                  value={folders.join(', ')}
                  onChange={(e) =>
                    setFolders(
                      e.target.value
                        .split(',')
                        .map((x) => x.trim())
                        .filter(Boolean),
                    )
                  }
                  placeholder={chosen === 'gmail_api' ? 'INBOX' : 'inbox'}
                />
              </label>
              <span className="muted small">Leave empty to read the inbox.</span>
            </div>
          ) : null}
          {chosen === 'pop3' ? <p className="muted small">POP3 reads the inbox only, and XO leaves every message on the server.</p> : null}
          <label className="stack">
            <span>Read mail received from</span>
            <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
          </label>
          <Button variant="primary" pending={busy} onClick={() => connect()}>
            Connect this mailbox
          </Button>
          {busy ? <Spinner label="Reading the mailbox" /> : null}
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// -- add: a calendar (K2) ---------------------------------------------------------------------------------------------------------

function AddCalendar(props: { ws: string; options: SourceConnectionOptions; onDone: (id: string) => void; onCancel: () => void }) {
  const { client } = useSession();
  const offered = props.options.calendars.filter((m) => m.available).map((m) => m.protocol);
  const [address, setAddress] = useState('');
  const [protocol, setProtocol] = useState<CalendarProtocol | undefined>(undefined);
  const [credentialId, setCredentialId] = useState<string | undefined>(undefined);
  const [since, setSince] = useState(firstOfLastMonth());
  const [calendars, setCalendars] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.trim());
  const suggested = valid ? suggestedCalendarProtocol(address.trim()) : undefined;
  const chosen = protocol ?? (suggested !== undefined && offered.includes(suggested) ? suggested : offered[0]);
  const connect = async () => {
    if (chosen === undefined || credentialId === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.createSourceConnection(props.ws, {
      kind: 'calendar',
      calendar: { protocol: chosen, credentialId, address: address.trim(), calendars, since },
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onDone(r.value.connection.connectionId);
  };
  return (
    <div className="stack">
      <h3>Connect a calendar</h3>
      <p className="muted">
        XO reads the events changed since the date you choose: each one once, a repeating meeting with how it repeats. It never adds,
        changes, accepts or declines anything in the calendar.
      </p>
      <label className="stack">
        <span>Email address of the calendar</span>
        <input
          type="email"
          autoComplete="off"
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            setCredentialId(undefined);
          }}
          placeholder="accounts@yourcompany.in"
        />
      </label>
      {valid && offered.length > 1 ? (
        <fieldset className="stack">
          <legend>Which calendar</legend>
          {offered.map((p) => (
            <label key={p}>
              <input
                type="radio"
                name="cal-protocol"
                checked={chosen === p}
                onChange={() => {
                  setProtocol(p);
                  setCredentialId(undefined);
                }}
              />{' '}
              {CALENDAR_PROTOCOL_LABEL[p]}
              {p === suggested ? <span className="muted small"> — usual for this address</span> : null}
            </label>
          ))}
        </fieldset>
      ) : null}
      {valid && chosen !== undefined && credentialId === undefined ? (
        <CalendarSignIn key={chosen} ws={props.ws} protocol={chosen} onChosen={setCredentialId} />
      ) : null}
      {credentialId !== undefined && chosen !== undefined ? (
        <div className="stack">
          <label className="stack">
            <span>Calendars to read (ids, comma separated)</span>
            <input
              value={calendars.join(', ')}
              onChange={(e) =>
                setCalendars(
                  e.target.value
                    .split(',')
                    .map((x) => x.trim())
                    .filter(Boolean),
                )
              }
              placeholder={chosen === 'google_calendar' ? 'primary' : 'your main calendar'}
            />
          </label>
          <span className="muted small">Leave empty to read the main calendar.</span>
          <label className="stack">
            <span>Read events changed from</span>
            <input type="date" value={since} onChange={(e) => setSince(e.target.value)} />
          </label>
          <Button variant="primary" pending={busy} onClick={() => connect()}>
            Connect this calendar
          </Button>
          {busy ? <Spinner label="Reading the calendar" /> : null}
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function CalendarSignIn(props: { ws: string; protocol: CalendarProtocol; onChosen: (credentialId: string) => void }) {
  const { client } = useSession();
  const provider: DriveProvider = props.protocol === 'microsoft_graph' ? 'microsoft' : 'google';
  const accounts = useLoad(() => client.calendarAccounts(props.ws), [props.ws]);
  const [consent, setConsent] = useState<{ authorizationUrl: string; expiresAt: string } | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const mine: CalendarAccount[] =
    accounts.state.phase === 'ready' ? accounts.state.value.filter((a) => a.protocol === props.protocol && a.state === 'active') : [];
  const reload = useRef(accounts.reload);
  reload.current = accounts.reload;
  useEffect(() => {
    if (consent === undefined || mine.length > 0) return;
    const t = setInterval(() => reload.current(), CONSENT_POLL_MS);
    return () => clearInterval(t);
  }, [consent, mine.length]);
  const start = async () => {
    setProblem(undefined);
    const r = await client.startCalendarConsent(props.ws, provider);
    if (!r.ok) return setProblem(r.problem);
    setConsent(r.value);
  };
  return (
    <div className="stack">
      {mine.map((a) => (
        <Button key={a.credentialId} onClick={() => props.onChosen(a.credentialId)}>
          Use {a.accountLabel ?? a.credentialId}
        </Button>
      ))}
      {consent === undefined ? (
        <Button variant={mine.length === 0 ? 'primary' : 'quiet'} onClick={() => start()}>
          Sign in to {CALENDAR_PROTOCOL_LABEL[props.protocol]}
        </Button>
      ) : (
        <div className="stack">
          <a className="btn btn-primary" href={consent.authorizationUrl} target="_blank" rel="noopener noreferrer">
            Open {PROVIDER_LABEL[provider]} to allow read-only access to the calendar
          </a>
          <ScopesNote workspaceId={props.ws} provider={provider} capability="calendar.read" />
          <p className="muted small" role="status">
            Waiting for you to allow access. This page carries on by itself once you have; the link works until{' '}
            {formatWhen(consent.expiresAt)}.
          </p>
        </div>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function MailPassword(props: {
  ws: string;
  address: string;
  protocol: 'imap' | 'pop3';
  serverHint?: { readonly host: string; readonly port: number };
  onSaved: (credentialId: string, port: number | undefined) => void;
}) {
  const { client } = useSession();
  const accounts = useLoad(() => client.mailAccounts(props.ws), [props.ws]);
  const hint = props.serverHint ?? mailServerHint(props.address, props.protocol);
  const [host, setHost] = useState(hint?.host ?? '');
  const [port, setPort] = useState(String(hint?.port ?? (props.protocol === 'imap' ? 993 : 995)));
  const [username, setUsername] = useState(props.address);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const existing: MailAccount[] =
    accounts.state.phase === 'ready'
      ? accounts.state.value.filter((a) => a.protocol === props.protocol && a.state === 'active' && a.username === props.address)
      : [];
  const portNumber = /^\d{1,5}$/.test(port) ? Number(port) : undefined;
  const save = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.addMailPassword(props.ws, { provider: props.protocol, username: username.trim(), host: host.trim(), password });
    setBusy(false);
    setPassword('');
    if (!r.ok) return setProblem(r.problem);
    props.onSaved(r.value, portNumber === (props.protocol === 'imap' ? 993 : 995) ? undefined : portNumber);
  };
  return (
    <div className="stack">
      {existing.map((a) => (
        <Button key={a.credentialId} onClick={() => props.onSaved(a.credentialId, undefined)}>
          Use the saved password for {a.username}
        </Button>
      ))}
      <label className="stack">
        <span>Mail server</span>
        <input
          value={host}
          onChange={(e) => setHost(e.target.value)}
          placeholder={props.protocol === 'imap' ? 'imap.example.com' : 'pop.example.com'}
        />
      </label>
      <span className="muted small">
        Your mail provider's {MAIL_PROTOCOL_LABEL[props.protocol]} server, as its help pages give it. XO connects over a secure connection
        only.
      </span>
      <label className="stack">
        <span>Port</span>
        <input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} />
      </label>
      <label className="stack">
        <span>User name</span>
        <input autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
      </label>
      <label className="stack">
        <span>Password (or app password)</span>
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      </label>
      <span className="muted small">Kept sealed on the XO server, used only to read this mailbox, and never shown again.</span>
      <Button
        variant="primary"
        pending={busy}
        disabled={host.trim() === '' || password === '' || portNumber === undefined}
        onClick={() => save()}
      >
        Save and continue
      </Button>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function MailSignIn(props: { ws: string; protocol: 'microsoft_graph' | 'gmail_api'; onChosen: (credentialId: string) => void }) {
  const { client } = useSession();
  const provider: DriveProvider = props.protocol === 'microsoft_graph' ? 'microsoft' : 'google';
  const accounts = useLoad(() => client.mailAccounts(props.ws), [props.ws]);
  const [consent, setConsent] = useState<{ authorizationUrl: string; expiresAt: string } | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const mine: MailAccount[] =
    accounts.state.phase === 'ready' ? accounts.state.value.filter((a) => a.protocol === props.protocol && a.state === 'active') : [];
  const reload = useRef(accounts.reload);
  reload.current = accounts.reload;
  useEffect(() => {
    if (consent === undefined || mine.length > 0) return;
    const t = setInterval(() => reload.current(), CONSENT_POLL_MS);
    return () => clearInterval(t);
  }, [consent, mine.length]);
  const start = async () => {
    setProblem(undefined);
    const r = await client.startMailConsent(props.ws, provider);
    if (!r.ok) return setProblem(r.problem);
    setConsent(r.value);
  };
  return (
    <div className="stack">
      {mine.map((a) => (
        <Button key={a.credentialId} onClick={() => props.onChosen(a.credentialId)}>
          Use {a.accountLabel ?? a.credentialId}
        </Button>
      ))}
      {consent === undefined ? (
        <Button variant={mine.length === 0 ? 'primary' : 'quiet'} onClick={() => start()}>
          Sign in to {MAIL_PROTOCOL_LABEL[props.protocol]}
        </Button>
      ) : (
        <div className="stack">
          <a className="btn btn-primary" href={consent.authorizationUrl} target="_blank" rel="noopener noreferrer">
            Open {PROVIDER_LABEL[provider]} to allow read-only access to mail
          </a>
          <ScopesNote workspaceId={props.ws} provider={provider} capability="mail.read" />
          <p className="muted small" role="status">
            Waiting for you to allow access. This page carries on by itself once you have; the link works until{' '}
            {formatWhen(consent.expiresAt)}.
          </p>
        </div>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function ImapFolders(props: { ws: string; credentialId: string; port?: number; onChange: (folders: readonly string[]) => void }) {
  const { client } = useSession();
  const list = useLoad(() => client.mailFolders(props.ws, props.credentialId, props.port), [props.ws, props.credentialId, props.port]);
  const [picked, setPicked] = useState<readonly string[]>(['INBOX']);
  const toggle = (f: string) => {
    const next = picked.includes(f) ? picked.filter((x) => x !== f) : [...picked, f];
    setPicked(next);
    props.onChange(next);
  };
  useEffect(() => props.onChange(picked), []); // eslint-disable-line react-hooks/exhaustive-deps
  if (list.state.phase === 'loading') return <Spinner label="Signing in and listing folders" />;
  if (list.state.phase === 'error') return <ProblemNotice problem={list.state.problem} onRetry={list.reload} />;
  return (
    <fieldset className="stack">
      <legend>Folders to read</legend>
      {list.state.value.map((f) => (
        <label key={f}>
          <input type="checkbox" checked={picked.includes(f)} onChange={() => toggle(f)} /> {f}
        </label>
      ))}
    </fieldset>
  );
}

// -- add: a folder on a computer -----------------------------------------------------------------------------------------------

function AddComputer(props: { ws: string; onDone: (id: string, pairing: Pairing) => void; onCancel: () => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const create = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.createSourceConnection(props.ws, { kind: 'agent_folder' });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    if (r.value.pairing === undefined) return setProblem({ kind: 'malformed', message: 'XO did not return a pairing code.' });
    props.onDone(r.value.connection.connectionId, r.value.pairing);
  };
  return (
    <div className="stack">
      <h3>Connect a folder on a computer</h3>
      <p>
        Use this when the folder is on someone's own computer and XO runs elsewhere. You get a one-time code; on that computer, the XO agent
        pairs with it and then sends the folder to XO. It only reads the folder, and it only connects out to XO, so nothing on that computer
        needs opening up.
      </p>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="row">
        <Button variant="primary" pending={busy} onClick={() => create()}>
          Get a pairing code
        </Button>
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function PairingSteps(props: { pairing: Pairing; serverAddress: string | undefined }) {
  const cmd = agentCommands(props.serverAddress, props.pairing.code);
  return (
    <section className="card sc-pairing" aria-label="Pair the computer">
      <h4>On the computer with the folder</h4>
      <ol>
        <li>Install the XO command-line tool on it.</li>
        <li>
          Pair the folder (the code works once, until {formatWhen(props.pairing.expiresAt)}):
          <pre>
            <code>{cmd.pair}</code>
          </pre>
        </li>
        <li>
          Keep it running, also after a restart:
          <pre>
            <code>{cmd.start}</code>
          </pre>
        </li>
      </ol>
      <p className="small">
        Pairing code: <strong className="sc-code">{props.pairing.code}</strong>
      </p>
      {props.serverAddress === undefined ? (
        <p className="muted small">
          Replace &lt;this XO address&gt; with the address the computer uses to reach XO. Your administrator can set it once
          (XO_PUBLIC_BASE_URL) so it is filled in here.
        </p>
      ) : null}
    </section>
  );
}

// -- detail --------------------------------------------------------------------------------------------------------------------

const PAIRING_POLL_MS = 5000;
const SCHEDULES: readonly { label: string; sync: { mode: 'manual' } | { mode: 'interval'; everyMinutes: number } }[] = [
  { label: 'When someone asks', sync: { mode: 'manual' } },
  { label: 'Every 15 minutes', sync: { mode: 'interval', everyMinutes: 15 } },
  { label: 'Every hour', sync: { mode: 'interval', everyMinutes: 60 } },
  { label: 'Every day', sync: { mode: 'interval', everyMinutes: 1440 } },
];

function ConnectionDetail(props: {
  ws: string;
  id: string;
  role: WorkspaceRole | undefined;
  options: SourceConnectionOptions;
  pairing?: Pairing;
  onBack: () => void;
}) {
  const { client } = useSession();
  const load = useLoad(() => client.getSourceConnection(props.ws, props.id), [props.ws, props.id]);
  const [current, setCurrent] = useState<SourceConnectionDetail | undefined>(undefined);
  const [pairing, setPairing] = useState<Pairing | undefined>(props.pairing);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [confirmRetire, setConfirmRetire] = useState(false);
  const [probe, setProbe] = useState<MailboxProbe | undefined>(undefined);
  // The newest of what was loaded and what the last action answered.
  const loaded = loadedValue(load.state);
  const c = current === undefined ? loaded : loaded === undefined || current.revision > loaded.revision ? current : loaded;

  // A folder on a computer: keep looking until the agent pairs and has sent the folder.
  const waiting = c?.kind === 'agent_folder' && (c.agent?.paired !== true || c.lastSync === undefined) && c.retiredAt === undefined;
  const reload = useRef(load.reload);
  reload.current = load.reload;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => reload.current(), PAIRING_POLL_MS);
    return () => clearInterval(t);
  }, [waiting]);
  useEffect(() => {
    if (c?.agent?.paired === true) setPairing(undefined);
  }, [c?.agent?.paired]);

  if (c === undefined)
    return load.state.phase === 'error' ? (
      <div className="stack">
        <ProblemNotice problem={load.state.problem} onRetry={load.reload} />
        <Button variant="quiet" onClick={props.onBack}>
          Back to folders and drives
        </Button>
      </div>
    ) : (
      <Skeleton label="Loading the connection" rows={3} />
    );

  const act = async (
    name: string,
    run: () => Promise<Result<SourceConnectionDetail | { connection: SourceConnectionDetail; pairing?: Pairing }>>,
  ) => {
    setBusy(name);
    setProblem(undefined);
    const r = await run();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if ('connection' in r.value) {
      setCurrent(r.value.connection);
      if (r.value.pairing !== undefined) setPairing(r.value.pairing);
    } else setCurrent(r.value);
  };
  const f = freshnessView(c.freshness);
  const retired = c.retiredAt !== undefined;
  const manage = may(props.role, 'manage') && !retired;
  const author = may(props.role, 'author') && !retired;
  const unpaired = c.kind === 'agent_folder' && c.agent?.paired !== true;

  return (
    <div className="stack">
      <Button variant="quiet" onClick={props.onBack}>
        Back to folders and drives
      </Button>
      <h3>{c.displayName}</h3>
      <p className="muted">
        {KIND_LABEL[c.kind]} · {c.kind === 'calendar' ? plural(c.files, 'event') : plural(c.files, 'file')} · read-only
      </p>
      {c.calendar !== undefined ? (
        <p className="small">
          {CALENDAR_PROTOCOL_LABEL[c.calendar.protocol]}, {c.calendar.address}:{' '}
          {c.calendar.calendars.length === 0 ? 'the main calendar' : c.calendar.calendars.join(', ')}, events changed from{' '}
          {formatDate(c.calendar.since)}. XO never adds, changes or answers an event.
        </p>
      ) : null}
      <p>
        <Badge tone={f.tone}>{f.label}</Badge> {f.detail !== undefined ? <span className="small">{f.detail}</span> : null}
      </p>
      {c.kind === 'agent_folder' ? <p role="status">{agentLine(c)}</p> : null}
      {!retired ? <p className="small">{scheduleLine(c)}</p> : null}
      {!retired && c.notifications !== undefined && c.notifications.why !== 'this kind of connection has no change notifications' ? (
        <p className="small" aria-label="Changes as they happen">
          {c.notifications.state === 'live'
            ? `${c.kind === 'mailbox' ? 'New mail reaches' : 'New and changed files reach'} XO moments after they arrive: ${c.kind === 'google_drive' ? 'Google' : 'Microsoft'} tells XO of each change${
                c.notifications.lastNotifiedAt !== undefined ? `, most recently ${formatDate(c.notifications.lastNotifiedAt)}` : ''
              }.`
            : c.notifications.state === 'failing'
              ? `XO could not ask to be told of changes as they happen (${c.notifications.why ?? 'not opened'}); it syncs on the schedule meanwhile and asks again soon.`
              : c.notifications.why !== undefined && c.notifications.why !== 'paused'
                ? `XO hears of changes only when it syncs: ${c.notifications.why}.`
                : null}
        </p>
      ) : null}
      {pairing !== undefined && unpaired ? <PairingSteps pairing={pairing} serverAddress={props.options.agent.serverAddress} /> : null}
      {unpaired && pairing === undefined && manage ? (
        <p className="small">The pairing code is shown once. If it was lost or has expired, make a new one.</p>
      ) : null}
      {c.lastSync !== undefined ? (
        <div className="stack" aria-label="Last sync">
          {syncReportLines(c.lastSync).map((l) => (
            <p key={l} className="small">
              {l}
            </p>
          ))}
        </div>
      ) : null}

      {probe !== undefined ? (
        <p role="status" className="small">
          {probe.ok
            ? `Connected. ${probe.messages}${probe.more ? '+' : ''} ${probe.messages === 1 ? 'message' : 'messages'} in the last seven days${
                probe.newest !== undefined ? `, the newest on ${formatDate(probe.newest)}` : ''
              }. Took ${(probe.elapsedMs / 1000).toFixed(1)} s.`
            : `Not connected: ${probe.problem}`}
        </p>
      ) : null}
      <div className="row" role="group" aria-label="Actions">
        {author && !c.paused && !unpaired ? (
          <Button
            variant="primary"
            pending={busy === 'sync'}
            onClick={() => act('sync', () => client.syncSourceConnection(props.ws, c.connectionId))}
          >
            Sync now
          </Button>
        ) : null}
        {author && c.kind === 'mailbox' ? (
          <Button
            pending={busy === 'probe'}
            onClick={() =>
              void (async () => {
                setBusy('probe');
                setProbe(undefined);
                const r = await client.probeMailbox(props.ws, c.connectionId);
                setBusy(undefined);
                if (!r.ok) return setProblem(r.problem);
                setProbe(r.value);
              })()
            }
          >
            Test the connection
          </Button>
        ) : null}
        {manage ? (
          <Button
            pending={busy === 'pause'}
            onClick={() => act('pause', () => client.changeSourceConnection(props.ws, c.connectionId, c.paused ? 'resume' : 'pause'))}
          >
            {c.paused ? 'Resume' : 'Pause'}
          </Button>
        ) : null}
        {manage && c.kind === 'agent_folder' ? (
          <Button pending={busy === 'pair'} onClick={() => act('pair', () => client.pairSourceAgent(props.ws, c.connectionId))}>
            {unpaired ? 'Make a new pairing code' : 'Pair a different computer'}
          </Button>
        ) : null}
        {manage && !confirmRetire ? (
          <Button variant="danger" onClick={() => setConfirmRetire(true)}>
            Retire
          </Button>
        ) : null}
      </div>
      {c.kind !== 'agent_folder' && manage ? (
        <label className="row">
          Sync{' '}
          <select
            aria-label="How often XO syncs"
            value={c.sync.mode === 'manual' ? 'manual' : String(c.sync.everyMinutes)}
            onChange={(e) => {
              const s = SCHEDULES.find((x) => (x.sync.mode === 'manual' ? 'manual' : String(x.sync.everyMinutes)) === e.target.value);
              if (s !== undefined) void act('schedule', () => client.scheduleSourceConnection(props.ws, c.connectionId, s.sync));
            }}
          >
            {SCHEDULES.map((s) => (
              <option key={s.label} value={s.sync.mode === 'manual' ? 'manual' : String(s.sync.everyMinutes)}>
                {s.label}
              </option>
            ))}
            {c.sync.mode === 'interval' &&
            !SCHEDULES.some(
              (s) => s.sync.mode === 'interval' && s.sync.everyMinutes === (c.sync as { everyMinutes: number }).everyMinutes,
            ) ? (
              <option value={String(c.sync.everyMinutes)}>Every {c.sync.everyMinutes} minutes</option>
            ) : null}
          </select>
        </label>
      ) : null}
      {confirmRetire ? (
        <div className="card stack" role="alertdialog" aria-label="Retire this connection?">
          <p>
            XO stops syncing {c.displayName} and retires every version it holds. Knowledge that cites them is held for review. Nothing is
            changed where the files live{c.kind === 'agent_folder' ? ', and the agent on the computer stops' : ''}.
          </p>
          <div className="row">
            <Button
              variant="danger"
              pending={busy === 'retire'}
              onClick={() =>
                void act('retire', () => client.changeSourceConnection(props.ws, c.connectionId, 'retire')).then(() =>
                  setConfirmRetire(false),
                )
              }
            >
              Retire it
            </Button>
            <Button variant="quiet" onClick={() => setConfirmRetire(false)}>
              Keep it
            </Button>
          </div>
        </div>
      ) : null}
      {busy !== undefined && busy !== 'sync' ? <Spinner label="Working" /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}

      {c.proposals.length > 0 ? <Proposals ws={props.ws} connection={c} canDecide={author} onDecided={() => load.reload()} /> : null}

      {c.items.length > 0 ? (
        <details>
          <summary>{plural(c.items.length, 'file')}</summary>
          <ul className="connect-history" aria-label="Files">
            {c.items.slice(0, 200).map((i) => (
              <li key={i.key} className="small">
                {i.key} · {formatBytes(i.sizeBytes)} · {formatWhen(i.modifiedAt)}
              </li>
            ))}
          </ul>
          {c.items.length > 200 ? <p className="muted small">and {c.items.length - 200} more</p> : null}
        </details>
      ) : null}
    </div>
  );
}

function Proposals(props: { ws: string; connection: SourceConnectionDetail; canDecide: boolean; onDecided: () => void }) {
  const { client } = useSession();
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const decide = async (proposalId: string, decision: 'confirmed' | 'rejected') => {
    setProblem(undefined);
    setBusy(proposalId);
    const r = await client.decideSourceRole(props.ws, props.connection.connectionId, proposalId, decision);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onDecided();
  };
  const waiting = props.connection.proposals.filter((p) => p.status === 'proposed').length;
  return (
    <section className="stack" aria-labelledby="sc-found-h">
      <h4 id="sc-found-h">What XO found</h4>
      <p className="muted small" role="status">
        {waiting === 0
          ? 'You have answered everything XO found here.'
          : `${plural(waiting, 'thing')} ${waiting === 1 ? 'is' : 'are'} waiting for you to say whether XO has it right. XO uses nothing until you do.`}
      </p>
      <ul className="connect-list">
        {props.connection.proposals.map((p) => (
          <li key={p.proposalId}>
            <Card>
              <div className="stack">
                <strong>Looks like {p.label}</strong>
                <ul className="small">
                  {p.basis.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
                {p.status === 'confirmed' ? (
                  <p className="small">
                    You confirmed this{p.changedSinceDecision ? '. The file has changed since, so check it again' : ''}.
                  </p>
                ) : null}
                {p.status === 'rejected' ? <p className="small">You said this is not right. XO will not use it.</p> : null}
                {p.status === 'proposed' && props.canDecide ? (
                  <div className="row">
                    <Button variant="primary" pending={busy === p.proposalId} onClick={() => decide(p.proposalId, 'confirmed')}>
                      Yes, that is right
                    </Button>
                    <Button disabled={busy !== undefined} onClick={() => decide(p.proposalId, 'rejected')}>
                      No, that is not right
                    </Button>
                  </div>
                ) : null}
                {p.status === 'proposed' && !props.canDecide ? <p className="small">An editor or admin can answer this.</p> : null}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
