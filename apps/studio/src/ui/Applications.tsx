/**
 * ADR 0093/0094 — applications that describe themselves to XO, and the versions of how XO understands the business.
 *
 * A manager attaches an application by its address and key; what it can do arrives not checked, and is checked under Integrations
 * like anything else. Each application shows what its data is in the business's own lists, which of its operations are checked,
 * which workflows wait for a check or must be designed again, and the workflows its events start. When the application changes,
 * XO shows what would change and which workflows that touches; a manager applies it, and anything that changed is checked again.
 * The application's own key for XO is shown once, when it is attached or given a new one.
 *
 * Kept versions are signed copies of what XO was told and shown about the business: kept here, downloaded as a file, and taken
 * into another workspace for review (nothing in one is used until someone approves it).
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { ApplicationDetail, ApplicationView, ImportOutcomeView } from '../platform/wire-applications';
import { Badge, Button, ProblemNotice, loadedValue, useLoad, When } from './primitives';
import { Banner, Disclosure, Field, Select, TextArea, TextField } from './kit';
import { useSession } from './session';

export function Applications(props: { workspaceId: string; canManage: boolean; onChange: () => void }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.applications(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [shownKey, setShownKey] = useState<{ name: string; key: string } | undefined>();
  const apps = loadedValue(list.state) ?? [];
  const changed = () => {
    list.reload();
    props.onChange();
  };
  return (
    <section className="stack" aria-labelledby="apps-h">
      <div>
        <h3 id="apps-h">Applications</h3>
        <p className="muted small">
          An application that describes itself to XO: what it keeps, what it can do and what it tells XO. What it can do arrives not
          checked; each one is checked before XO uses it.
        </p>
      </div>
      {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}
      {list.state.phase === 'ready' && apps.length === 0 ? <p className="muted small">No application yet.</p> : null}
      {apps.length > 0 ? (
        <ul className="ys-list" aria-label="Applications">
          {apps.map((a) => (
            <li key={a.applicationId}>
              <Application
                a={a}
                ws={ws}
                canManage={props.canManage}
                onChange={changed}
                onProblem={setProblem}
                onKey={(key) => setShownKey({ name: a.name, key })}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {shownKey !== undefined ? (
        <Banner tone="positive" title={`The key ${shownKey.name} uses to ask XO`}>
          <code className="ys-key">{shownKey.key}</code>
          <p className="small">Copy it into {shownKey.name} now: XO shows it this once.</p>
        </Banner>
      ) : null}
      {props.canManage ? (
        list.state.phase === 'ready' ? (
          <Disclosure summary="Attach an application" defaultOpen={apps.length === 0}>
            <Attach
              ws={ws}
              onAttached={(name, key) => {
                setShownKey({ name, key });
                changed();
              }}
              onProblem={setProblem}
            />
          </Disclosure>
        ) : null
      ) : (
        <p className="muted small">Someone who manages this workspace attaches applications.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

const names = (xs: readonly { name: string }[]) => xs.map((x) => `“${x.name}”`).join(', ');

function Application(props: {
  a: ApplicationView;
  ws: string;
  canManage: boolean;
  onChange: () => void;
  onProblem: (p: ApiProblem) => void;
  onKey: (key: string) => void;
}) {
  const { client } = useSession();
  const a = props.a;
  const detail = useLoad(
    () => client.applicationDetail(props.ws, a.applicationId),
    [client, props.ws, a.applicationId, a.version, a.pending?.digest],
  );
  const workflows = useLoad(() => client.constructedWorkflows(props.ws), [client, props.ws]);
  const d: ApplicationDetail | undefined = loadedValue(detail.state)?.detail;
  const [confirmDetach, setConfirmDetach] = useState(false);
  const run = (p: Promise<{ ok: true } | { ok: false; problem: ApiProblem }>): void =>
    void p.then((r) => {
      if (!r.ok) return props.onProblem(r.problem);
      detail.reload();
      props.onChange();
    });
  const wfName = (id: string) => (loadedValue(workflows.state) ?? []).find((w) => w.workflowId === id)?.name ?? id;
  return (
    <article className="ys-card stack" aria-label={`Application: ${a.name}`}>
      <header className="ys-card-head">
        <div>
          <h4>
            {a.name} <Badge tone="neutral">{a.version}</Badge>
          </h4>
          <p className="muted small">
            {a.operations.length} {a.operations.length === 1 ? 'thing it can do' : 'things it can do'} · tells XO about{' '}
            {a.events.length === 0 ? 'nothing' : a.events.join(', ')}
          </p>
        </div>
      </header>
      {a.description !== undefined ? <p className="muted small">{a.description}</p> : null}
      {d !== undefined ? (
        <>
          <ul className="ys-ops" aria-label={`What ${a.name} can do`}>
            {d.operations.map((o) => (
              <li key={o.id} className="ys-op ys-op-head">
                <span>{o.label}</span>
                <Badge tone={o.checked ? 'success' : 'warning'}>{o.checked ? 'Checked' : 'Not checked'}</Badge>
              </li>
            ))}
          </ul>
          {d.entityMap.length > 0 ? (
            <p className="muted small" aria-label={`How ${a.name}’s data maps`}>
              {d.entityMap
                .map((m) => `Its ${m.entity} records are your “${m.list}”${m.key !== undefined ? `, matched by “${m.key}”` : ''}`)
                .join('. ')}
              .
            </p>
          ) : null}
          {d.waitingForCheck.length > 0 ? (
            <p className="small">
              {names(d.waitingForCheck)} {d.waitingForCheck.length === 1 ? 'stops' : 'stop'} before {a.name} until what changed is checked
              under Your systems → Integrations.
            </p>
          ) : null}
          {d.needsRedesign.length > 0 ? (
            <p className="small">
              {names(d.needsRedesign)} used something {a.name} no longer offers: design {d.needsRedesign.length === 1 ? 'it' : 'them'}{' '}
              again.
            </p>
          ) : null}
        </>
      ) : null}
      {a.pending !== undefined ? (
        <div role="status" className="stack ys-pending">
          <strong>
            {a.name} {a.pending.version} is ready
          </strong>
          <p className="muted small">
            {[
              a.pending.added.length > 0 ? `new: ${a.pending.added.join(', ')}` : '',
              a.pending.changed.length > 0 ? `changed: ${a.pending.changed.join(', ')} (to be checked again)` : '',
              a.pending.removed.length > 0 ? `gone: ${a.pending.removed.join(', ')}` : '',
            ]
              .filter((x) => x !== '')
              .join(' · ') || 'nothing XO uses changed'}
          </p>
          {d !== undefined ? (
            <p className="muted small">
              {d.affects.length === 0 ? 'No workflow uses what changes.' : `Workflows it touches: ${names(d.affects)}.`}
            </p>
          ) : null}
          {props.canManage ? (
            <Button variant="primary" onClick={() => run(client.upgradeApplication(props.ws, a.applicationId, a.pending!.digest))}>
              Apply {a.pending.version}
            </Button>
          ) : null}
        </div>
      ) : null}
      {d !== undefined && a.events.length > 0 && (d.subscriptionList.length > 0 || props.canManage) ? (
        <div className="stack">
          <p className="small">When {a.name} says so, XO starts:</p>
          {d.subscriptionList.length === 0 ? <p className="muted small">Nothing yet.</p> : null}
          <ul aria-label={`What ${a.name}’s events start`}>
            {d.subscriptionList.map((s) => (
              <li key={`${s.event}-${s.workflowId}`}>
                “{wfName(s.workflowId)}” on {s.event}{' '}
                {props.canManage ? (
                  <Button
                    variant="quiet"
                    onClick={() => run(client.unsubscribeApplication(props.ws, a.applicationId, s.event, s.workflowId))}
                  >
                    Stop
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {props.canManage ? (
            <Subscribe
              events={a.events}
              workflows={(loadedValue(workflows.state) ?? [])
                .filter((w) => w.replacedBy === undefined)
                .map((w) => ({ id: w.workflowId, name: w.name }))}
              onAdd={(event, workflowId) => run(client.subscribeApplication(props.ws, a.applicationId, event, workflowId))}
            />
          ) : null}
        </div>
      ) : null}
      {props.canManage ? (
        <div className="row ys-actions">
          <Button variant="quiet" onClick={() => run(client.syncApplication(props.ws, a.applicationId))}>
            Look for changes
          </Button>
          <Button
            variant="quiet"
            onClick={() =>
              void client
                .rotateApplicationKey(props.ws, a.applicationId)
                .then((r) => (r.ok ? props.onKey(r.value) : props.onProblem(r.problem)))
            }
          >
            Give it a new key
          </Button>
          {confirmDetach ? (
            <>
              <span className="small">Detach {a.name}? Workflows that use it stop before it.</span>
              <Button variant="danger" onClick={() => run(client.detachApplication(props.ws, a.applicationId))}>
                Detach
              </Button>
              <Button variant="quiet" onClick={() => setConfirmDetach(false)}>
                Keep it
              </Button>
            </>
          ) : (
            <Button variant="quiet" onClick={() => setConfirmDetach(true)}>
              Detach…
            </Button>
          )}
        </div>
      ) : null}
    </article>
  );
}

function Subscribe(props: {
  events: readonly string[];
  workflows: readonly { id: string; name: string }[];
  onAdd: (event: string, workflowId: string) => void;
}) {
  const [event, setEvent] = useState(props.events[0] ?? '');
  const [wf, setWf] = useState('');
  if (props.workflows.length === 0) return <p className="muted small">Approve a workflow first to start it from here.</p>;
  return (
    <div className="ys-subscribe" role="group" aria-label="Start a workflow on an event">
      <Field label="On">
        <Select value={event} onChange={(e) => setEvent(e.target.value)} options={props.events.map((e) => ({ value: e, label: e }))} />
      </Field>
      <Field label="Start">
        <Select
          value={wf}
          onChange={(e) => setWf(e.target.value)}
          options={[{ value: '', label: 'Choose a workflow' }, ...props.workflows.map((w) => ({ value: w.id, label: w.name }))]}
        />
      </Field>
      <Button variant="secondary" disabled={wf === '' || event === ''} onClick={() => props.onAdd(event, wf)}>
        Add
      </Button>
    </div>
  );
}

function Attach(props: { ws: string; onAttached: (name: string, key: string) => void; onProblem: (p: ApiProblem) => void }) {
  const { client } = useSession();
  const [url, setUrl] = useState('');
  const [header, setHeader] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="stack"
      aria-label="Attach an application"
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void client
          .attachApplication(props.ws, {
            url: url.trim(),
            auth: header.trim() !== '' ? { kind: 'header', header: header.trim() } : { kind: 'bearer' },
            ...(key !== '' ? { key } : {}),
          })
          .then((r) => {
            setBusy(false);
            if (!r.ok) return props.onProblem(r.problem);
            setUrl('');
            setKey('');
            setHeader('');
            props.onAttached(r.value.application.name, r.value.appKey);
          });
      }}
    >
      <div className="ys-grid">
        <div className="ys-wide">
          <Field label="Its address">
            <TextField
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://app.example.com/api"
              required
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </div>
        <Field label="The header its key goes in" hint="Leave it empty for a bearer key.">
          <TextField value={header} onChange={(e) => setHeader(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Its key">
          <TextField type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
        </Field>
      </div>
      <div className="row">
        <Button variant="primary" type="submit" disabled={busy || url.trim() === ''}>
          Attach
        </Button>
      </div>
    </form>
  );
}

function download(name: string, base64: string): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** A chosen file's bytes (FileReader, so every browser Studio supports reads it). */
function readFile(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as ArrayBuffer);
    r.onerror = () => reject(r.error ?? new Error('the file could not be read'));
    r.readAsArrayBuffer(file);
  });
}

function toBase64(buf: ArrayBuffer): string {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Settings → Data and residency: signed copies of how XO understands the business, kept, downloaded and taken in. */
export function KeptVersions(props: { workspaceId: string; canManage: boolean }) {
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <>
      <KeptVersionsList ws={props.workspaceId} canManage={props.canManage} onProblem={setProblem} />
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </>
  );
}

function KeptVersionsList(props: { ws: string; canManage: boolean; onProblem: (p: ApiProblem) => void }) {
  const { client } = useSession();
  const versions = useLoad(() => client.organisationSnapshots(props.ws), [client, props.ws]);
  const kept = loadedValue(versions.state) ?? [];
  const [file, setFile] = useState<File | undefined>();
  const [publicKey, setPublicKey] = useState('');
  const [outcome, setOutcome] = useState<ImportOutcomeView | undefined>();
  return (
    <section className="stack kv" aria-labelledby="versions-h">
      <div>
        <h3 id="versions-h">Kept versions of how XO understands the business</h3>
        <p className="muted small">
          A signed copy of what XO has been told and shown about the business, kept here and never shared: your rules, what your lists are,
          your workflows’ goals, and which applications and expertise you use. It holds no key, address, file name or record.
        </p>
      </div>
      {versions.state.phase === 'error' ? <ProblemNotice problem={versions.state.problem} onRetry={versions.reload} /> : null}
      {versions.state.phase === 'ready' && kept.length === 0 ? <p className="muted small">No version kept yet.</p> : null}
      {kept.length > 0 ? (
        <ul className="kv-list" aria-label="Kept versions">
          {kept.map((s) => (
            <li key={s.version} className="kv-row">
              <div className="kv-main">
                <span>
                  <strong>{s.version}</strong>{' '}
                  <span className="muted small">
                    kept <When iso={s.createdAt} />
                  </span>
                </span>
                <span className="muted small">
                  {count(s.contents['statements'] ?? 0, 'thing said', 'things said')} ·{' '}
                  {count(s.contents['policies'] ?? 0, 'rule', 'rules')} · {count(s.contents['workflows'] ?? 0, 'workflow', 'workflows')} ·{' '}
                  {count(s.contents['applications'] ?? 0, 'application', 'applications')}
                  {s.sameAs !== undefined ? ` · the same as ${s.sameAs}` : ''}
                </span>
              </div>
              {props.canManage ? (
                <Button
                  variant="quiet"
                  aria-label={`Download ${s.version}`}
                  onClick={() =>
                    void client
                      .organisationSnapshotArchive(props.ws, s.version)
                      .then((r) => (r.ok ? download(`organisation-${s.version}.xo`, r.value) : props.onProblem(r.problem)))
                  }
                >
                  Download
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {props.canManage ? (
        <>
          <div className="row">
            <Button
              variant="secondary"
              onClick={() =>
                void client.takeOrganisationSnapshot(props.ws).then((r) => (r.ok ? versions.reload() : props.onProblem(r.problem)))
              }
            >
              Keep a version now
            </Button>
          </div>
          {kept[0]?.publicKeyPem !== undefined ? (
            <Disclosure summary="The key another workspace uses to check these versions are yours">
              <pre className="ys-pre">{kept[0].publicKeyPem}</pre>
            </Disclosure>
          ) : null}
          <Disclosure summary="Take in a kept version">
            <form
              className="stack"
              aria-label="Take in a kept version"
              onSubmit={(e) => {
                e.preventDefault();
                if (file === undefined) return;
                void readFile(file).then((buf) =>
                  client.importOrganisationSnapshot(props.ws, toBase64(buf), publicKey).then((r) => {
                    if (!r.ok) return props.onProblem(r.problem);
                    setOutcome(r.value);
                    setFile(undefined);
                  }),
                );
              }}
            >
              <p className="muted small">
                What it holds waits for review under What XO knows; nothing in it is used until someone approves it.
              </p>
              <Field label="The file">
                <TextField type="file" accept=".xo" onChange={(e) => setFile(e.target.files?.[0])} />
              </Field>
              <Field label="The key of the workspace it came from" hint="To check it is theirs." optional>
                <TextArea rows={3} value={publicKey} onChange={(e) => setPublicKey(e.target.value)} spellCheck={false} />
              </Field>
              <div className="row">
                <Button variant="primary" type="submit" disabled={file === undefined}>
                  Take it in for review
                </Button>
              </div>
            </form>
          </Disclosure>
          {outcome !== undefined ? (
            <div role="status" className="stack" aria-label="What was taken in">
              <p className="small">
                {outcome.version} of {outcome.fromThisWorkspace ? 'this workspace' : 'another workspace'} (
                {outcome.signature === 'verified' ? 'checked: it is theirs' : 'not checked: no key was given'}): {outcome.proposed}{' '}
                {outcome.proposed === 1 ? 'thing said' : 'things said'} and {outcome.policiesProposed}{' '}
                {outcome.policiesProposed === 1 ? 'rule' : 'rules'} wait for review under What XO knows; nothing is used until someone
                approves it.
                {outcome.alreadyHeld > 0 ? ` ${outcome.alreadyHeld} were already known here.` : ''}
              </p>
              {outcome.applications.length + outcome.integrations.length + outcome.packages.length > 0 ? (
                <p className="muted small">
                  Set up again here, with this workspace’s own keys:{' '}
                  {[...outcome.applications, ...outcome.integrations, ...outcome.packages.map((p) => `${p} (from the Library)`)].join(', ')}
                  .
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
