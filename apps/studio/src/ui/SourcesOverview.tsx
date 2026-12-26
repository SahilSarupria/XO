/**
 * Sources: where XO reads documents from, and what it made of each one. One lane per connection; in it, each file with what it
 * became in a workflow (its role, and whose it is), or why it could not be used. Ways to add a source come after what is there.
 * Read-only throughout: nothing here changes where the files live.
 */
import { useRef, useState } from 'react';
import type { SourceConnectionOptions, SourceConnectionSummary } from '../platform/wire-sources';
import type { ExtensionDetail } from '../platform/wire-understanding';
import type { WorkspaceRole } from '../platform/wire';
import { Button, ProblemNotice, Skeleton, formatBytes, formatWhen, loadedValue, useLoad } from './primitives';
import { Icon } from './icons';
import { useSession } from './session';
import { driveUnavailableLine } from '../domain/sourceConnections';
import { CalendarGlyph, Figure, FolderGlyph, MailGlyph, State, UploadGlyph, plural, type DeskTone } from './desk';
import { WorkSignalsPanel } from './WorkSignals';
import { FolderRootsNote } from './FolderRootsNote';

type Go = (
  r:
    | { kind: 'detail'; id: string }
    | { kind: 'add-server-folder' }
    | { kind: 'add-computer' }
    | { kind: 'add-mailbox' }
    | { kind: 'add-calendar' }
    | { kind: 'add-drive'; provider: SourceConnectionOptions['drives'][number]['provider'] },
) => void;

/** What a file became: from every workflow's reading of it. */
interface Use {
  readonly tone: DeskTone;
  readonly what: string;
  readonly detail?: string;
}

function usesOf(details: readonly ExtensionDetail[]): Map<string, Use> {
  const out = new Map<string, Use>();
  for (const d of details) {
    const party = new Map<string, string>();
    for (const p of d.reconciliation?.parties ?? []) for (const id of p.sourceIds) party.set(id, p.party);
    for (const [id, p] of Object.entries(d.placed))
      out.set(id, {
        tone: d.reconciliation?.parties.find((x) => x.sourceIds.includes(id))?.reconciled === true ? 'agree' : 'xo',
        what: p.label,
        detail:
          d.reconcileRoles?.reference === p.schemaId
            ? `${d.name}: what ${d.reconciliation?.reportedName ?? 'the other documents'} ${d.reconciliation?.reportedName === undefined ? 'are' : 'is'} checked against`
            : `${d.name}${party.has(id) ? `, from ${party.get(id)!}` : ''}`,
      });
    for (const g of d.coverage.gaps) {
      if (g.kind === 'unreadable')
        out.set(g.sourceId, {
          tone: 'person',
          what: g.why.startsWith('It has no text') ? 'A scan XO cannot read yet' : 'XO could not open it',
          detail: d.name,
        });
      else if (g.kind === 'awaiting_confirmation' || g.kind === 'unplaced')
        out.set(g.sourceId, { tone: 'person', what: 'Waiting for you to say what it is', detail: d.name });
      else if (g.kind === 'not_recorded' && out.has(g.sourceId))
        out.set(g.sourceId, {
          ...out.get(g.sourceId)!,
          tone: 'person',
          detail: `${out.get(g.sourceId)!.detail ?? d.name}; some rows wait for you`,
        });
    }
    for (const x of d.reconciliation?.duplicates ?? [])
      out.set(`file:${x.filename}`, { tone: 'neutral', what: 'The same records as another file', detail: `${x.sameAs}: counted once` });
  }
  return out;
}

const KIND_LINE: Readonly<Record<string, string>> = {
  local_folder: 'Folder on this computer',
  agent_folder: 'Folder on another computer',
  microsoft_drive: 'OneDrive or SharePoint folder',
  google_drive: 'Google Drive folder',
  mailbox: 'Mailbox',
  calendar: 'Calendar',
};

function syncLine(c: SourceConnectionSummary): string {
  const how =
    c.sync.mode === 'interval'
      ? c.sync.everyMinutes % 60 === 0
        ? `checks every ${c.sync.everyMinutes / 60 === 1 ? 'hour' : `${c.sync.everyMinutes / 60} hours`}`
        : `checks every ${c.sync.everyMinutes} minutes`
      : 'checks when you ask';
  return `${KIND_LINE[c.kind] ?? 'Connected source'}, read-only. XO ${how}${c.lastSync !== undefined ? `; last checked ${formatWhen(c.lastSync.at)}` : ''}.`;
}

function freshness(c: SourceConnectionSummary): { tone: DeskTone; label: string } {
  if (c.paused) return { tone: 'neutral', label: 'Paused' };
  if (c.freshness.state === 'current') return { tone: 'agree', label: 'Up to date' };
  if (c.freshness.state === 'needs_attention') return { tone: 'person', label: 'Needs attention' };
  return { tone: 'neutral', label: c.freshness.state.replace(/_/g, ' ') };
}

export function SourcesOverview(props: { ws: string; role: WorkspaceRole | undefined; options: SourceConnectionOptions; go: Go }) {
  const { client } = useSession();
  const list = useLoad(() => client.listSourceConnections(props.ws), [props.ws]);
  const exts = useLoad(() => client.extensions(props.ws), [props.ws]);
  const sources = useLoad(() => client.listSources(props.ws), [props.ws]);
  const [tick, setTick] = useState(0);
  const details = useLoad(async () => {
    const all = loadedValue(exts.state) ?? [];
    const out: ExtensionDetail[] = [];
    for (const e of all) {
      const r = await client.extensionDetail(props.ws, e.extensionId);
      if (r.ok) out.push(r.value);
    }
    return { ok: true as const, value: out };
  }, [props.ws, exts.state.phase, tick]);
  const connections = (loadedValue(list.state) ?? []).filter((c) => c.retiredAt === undefined);
  const uses = usesOf(loadedValue(details.state) ?? []);
  const fromConnections = new Set<string>();
  // a connection's files are shown unless there are many; a person can open or close each
  const [detailed, setDetailed] = useState<Record<string, boolean>>({});
  const files = connections.reduce((n, c) => n + c.files, 0);
  const uploads = loadedValue(sources.state) ?? [];
  const used = [...uses.values()].filter((u) => u.tone === 'agree' || u.tone === 'xo').length;
  const needs = [...uses.values()].filter((u) => u.tone === 'person').length;
  // as for adding a connection anywhere in Studio: only a workspace's administrator
  const canAdd = props.role === undefined || props.role === 'admin';
  const input = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string | undefined>(undefined);
  const upload = async (list: FileList | null) => {
    if (list === null) return;
    // a folder brings everything in it: hidden system files are left out (XO keeps the folder each file was in)
    for (const f of [...list].filter((x) => !x.name.startsWith('.') && !/^(?:thumbs\.db|desktop\.ini)$/i.test(x.name))) {
      setUploading(f.name);
      await client.uploadSource(props.ws, f);
    }
    setUploading(undefined);
    sources.reload();
    setTick((t) => t + 1);
  };
  return (
    <div className="desk">
      <header className="desk-head">
        <div>
          <h2>Sources</h2>
          <p className="desk-lede">
            Where XO reads your documents from, and what it made of each one. XO only reads: nothing changes where your files live.
          </p>
        </div>
        {canAdd ? (
          <div className="desk-actions">
            <Button onClick={() => input.current?.click()} pending={uploading !== undefined}>
              {uploading !== undefined ? `Uploading ${uploading}` : 'Upload files'}
            </Button>
            <Button variant="secondary" onClick={() => folderInput.current?.click()} disabled={uploading !== undefined}>
              Upload a folder
            </Button>
            {props.options.localFolder.available ? (
              <Button variant="primary" onClick={() => props.go({ kind: 'add-server-folder' })}>
                Connect a folder
              </Button>
            ) : null}
            <input
              ref={input}
              type="file"
              multiple
              hidden
              aria-label="Files to upload"
              onChange={(e) => {
                void upload(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={folderInput}
              type="file"
              multiple
              hidden
              aria-label="Folder to upload"
              {...{ webkitdirectory: '', directory: '' }}
              onChange={(e) => {
                void upload(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
        ) : null}
      </header>

      {list.state.phase === 'loading' ? <Skeleton label="Loading your sources" rows={3} /> : null}
      {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}

      {connections.length > 0 ? (
        <div className="desk-figures" aria-label="Sources at a glance">
          <Figure label={connections.length === 1 ? 'connected source' : 'connected sources'} value={connections.length} />
          <Figure label="documents" value={Math.max(files, uploads.length)} />
          <Figure label="read into a workflow" value={used} tone={used > 0 ? 'agree' : undefined} />
          <Figure
            label="need you"
            value={needs}
            tone={needs > 0 ? 'person' : undefined}
            sub={needs > 0 ? 'see the files marked below' : 'nothing waits'}
          />
        </div>
      ) : null}

      {connections.map((c) => {
        const f = freshness(c);
        const open = detailed[c.connectionId] ?? c.files <= 40;
        return (
          <section key={c.connectionId} className="desk-lane" aria-labelledby={`lane-${c.connectionId}`}>
            <div className="desk-lane-head">
              <div className="desk-lane-title">
                <span className="desk-lane-icon">
                  {c.kind === 'mailbox' ? (
                    <MailGlyph />
                  ) : c.kind === 'calendar' ? (
                    <CalendarGlyph />
                  ) : c.kind === 'app' ? (
                    <Icon name="plug" />
                  ) : (
                    <FolderGlyph />
                  )}
                </span>
                <div>
                  <h3 id={`lane-${c.connectionId}`}>{c.displayName}</h3>
                  <p className="desk-lane-meta">{syncLine(c)}</p>
                </div>
              </div>
              <div className="desk-actions">
                <State tone={f.tone}>{f.label}</State>
                <Button variant="quiet" onClick={() => setDetailed((d) => ({ ...d, [c.connectionId]: !open }))} aria-expanded={open}>
                  {open ? 'Hide files' : `Show ${plural(c.files, 'file', 'files')}`}
                </Button>
                <Button onClick={() => props.go({ kind: 'detail', id: c.connectionId })}>Open {c.displayName}</Button>
              </div>
            </div>
            {open ? <LaneFiles ws={props.ws} id={c.connectionId} uses={uses} seen={fromConnections} /> : null}
          </section>
        );
      })}

      <WorkSignalsPanel ws={props.ws} role={props.role} />

      {list.state.phase === 'ready' && connections.length === 0 ? (
        <div className="desk-flow">
          <h3>Nothing is connected to this workspace yet.</h3>
          <p className="desk-note">
            Connect the folder your documents are saved in, or the mailbox they arrive in. XO reads what is there now and keeps up with what
            arrives, and your workflows pick each new document up.
          </p>
        </div>
      ) : null}

      {canAdd ? (
        <section className="desk-panel" aria-labelledby="add-h">
          <h3 id="add-h">Add a source</h3>
          <div className="desk-add" role="group" aria-label="Connect a folder or drive">
            <div className="desk-add-item">
              <strong>A folder on this computer</strong>
              <p>The folder your documents are saved in. XO reads it now and checks it again on a schedule.</p>
              {props.options.localFolder.available ? (
                <Button aria-label="Connect a folder on this computer" onClick={() => props.go({ kind: 'add-server-folder' })}>
                  Connect a folder
                </Button>
              ) : (
                <span className="desk-unavailable">
                  <FolderRootsNote />
                </span>
              )}
            </div>
            <div className="desk-add-item">
              <strong>A folder on another computer</strong>
              <p>Someone's laptop or office PC. A small XO agent there sends the folder to XO.</p>
              <Button aria-label="Connect another computer's folder" onClick={() => props.go({ kind: 'add-computer' })}>
                Connect another computer
              </Button>
            </div>
            <div className="desk-add-item">
              <strong>A mailbox</strong>
              <p>Documents and replies that arrive by email. XO never sends, marks or deletes mail there.</p>
              {props.options.mailboxes.some((m) => m.available) ? (
                <Button onClick={() => props.go({ kind: 'add-mailbox' })}>Connect a mailbox</Button>
              ) : (
                <span className="desk-unavailable">Not set up on this XO yet; ask its administrator.</span>
              )}
            </div>
            {props.options.calendars.length > 0 ? (
              <div className="desk-add-item">
                <strong>A calendar</strong>
                <p>
                  The meetings that repeat, who they are with, and the dates in them. XO only reads: it never adds, changes or answers an
                  event.
                </p>
                {props.options.calendars.some((m) => m.available) ? (
                  <Button onClick={() => props.go({ kind: 'add-calendar' })}>Connect a calendar</Button>
                ) : (
                  <span className="desk-unavailable">Not set up on this XO yet; ask its administrator.</span>
                )}
              </div>
            ) : null}
            {props.options.drives
              .filter((d) => d.available)
              .map((d) => (
                <div key={d.provider} className="desk-add-item">
                  <strong>{d.displayName}</strong>
                  <p>One folder, read-only, through an account you connect.</p>
                  <Button onClick={() => props.go({ kind: 'add-drive', provider: d.provider })}>Connect {d.displayName}</Button>
                </div>
              ))}
            <div className="desk-add-item">
              <strong>Files from your computer</strong>
              <p>A one-off document: XO reads it like any other, and keeps it in this workspace.</p>
              <Button onClick={() => input.current?.click()}>
                <UploadGlyph /> Upload files
              </Button>
            </div>
            {props.options.drives.some((d) => !d.available) ? (
              <ul className="desk-add-later" aria-label="Not set up here">
                {props.options.drives
                  .filter((d) => !d.available)
                  .map((d) => (
                    <li key={d.provider}>{driveUnavailableLine(d.reason, d.displayName)}</li>
                  ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : (
        <p className="desk-note">Your role lets you see the sources, not add them.</p>
      )}
    </div>
  );
}

function LaneFiles(props: { ws: string; id: string; uses: ReadonlyMap<string, Use>; seen: Set<string> }) {
  const { client } = useSession();
  const load = useLoad(() => client.getSourceConnection(props.ws, props.id), [props.ws, props.id]);
  if (load.state.phase === 'loading') return <Skeleton label="Loading the files" rows={3} />;
  if (load.state.phase === 'error') return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  const items = [...load.state.value.items].sort((a, b) => {
    const ua = a.sourceId !== undefined ? props.uses.get(a.sourceId) : undefined;
    const ub = b.sourceId !== undefined ? props.uses.get(b.sourceId) : undefined;
    const rank = (u: Use | undefined) => (u?.tone === 'person' ? 0 : u === undefined ? 2 : 1);
    return rank(ua) - rank(ub) || a.name.localeCompare(b.name);
  });
  return (
    <div className="desk-table-wrap">
      <table className="desk-table" aria-label="Files">
        <thead>
          <tr>
            <th scope="col">File</th>
            <th scope="col">What XO made of it</th>
            <th scope="col" className="num">
              Size
            </th>
            <th scope="col" className="num">
              Changed
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((it) => {
            const u = props.uses.get(`file:${it.name}`) ?? (it.sourceId !== undefined ? props.uses.get(it.sourceId) : undefined);
            const ext = it.name.includes('.') ? it.name.slice(it.name.lastIndexOf('.') + 1) : '';
            if (it.sourceId !== undefined) props.seen.add(it.sourceId);
            return (
              <tr key={it.key}>
                <td>
                  <span className="desk-file">
                    <span className="desk-mark" data-tone={u?.tone} aria-hidden="true" />
                    <span className="desk-ext">{ext}</span>
                    <span className="desk-file-name">{it.name}</span>
                  </span>
                </td>
                <td>
                  {u !== undefined ? (
                    <span className="desk-role">
                      <span>{u.what}</span>
                      {u.detail !== undefined ? <small>{u.detail}</small> : null}
                    </span>
                  ) : (
                    <span className="quiet">Not used by a workflow yet</span>
                  )}
                </td>
                <td className="num quiet">{formatBytes(it.sizeBytes)}</td>
                <td className="num quiet">{formatWhen(it.modifiedAt)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
