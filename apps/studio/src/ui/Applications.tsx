/**
 * ADR 0093 — applications that describe themselves to XO, and the versions of how XO understands the business.
 *
 * A manager attaches an application by its address and key; what it can do arrives not checked, and is checked under Integrations
 * like anything else. When the application changes, XO shows what would change and a manager applies it; anything that changed
 * must be checked again. The application's own key for XO is shown once, when it is attached.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { ApplicationView } from '../platform/wire-applications';
import { Badge, Button, ProblemNotice, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

export function Applications(props: { workspaceId: string; canManage: boolean; onChange: () => void }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.applications(ws), [client, ws]);
  const versions = useLoad(() => client.organisationSnapshots(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [shownKey, setShownKey] = useState<{ name: string; key: string } | undefined>();
  const apps = loadedValue(list.state) ?? [];
  const kept = loadedValue(versions.state) ?? [];
  const changed = () => {
    list.reload();
    props.onChange();
  };
  return (
    <section className="stack" aria-labelledby="apps-h">
      <h3 id="apps-h">Applications</h3>
      <p className="muted small">
        An application that describes itself to XO: what it keeps, what it can do and what it tells XO. What it can do arrives not checked;
        check each one under Integrations before XO uses it.
      </p>
      {apps.length === 0 ? <p className="muted small">No application yet.</p> : null}
      <ul className="stack" aria-label="Applications">
        {apps.map((a) => (
          <li key={a.applicationId}>
            <Application a={a} ws={ws} canManage={props.canManage} onChange={changed} onProblem={setProblem} />
          </li>
        ))}
      </ul>
      {shownKey !== undefined ? (
        <div role="status" className="stack">
          <strong>The key {shownKey.name} uses to ask XO</strong>
          <code>{shownKey.key}</code>
          <p className="muted small">Copy it into {shownKey.name} now: XO shows it this once.</p>
        </div>
      ) : null}
      {props.canManage ? (
        <Attach
          ws={ws}
          onAttached={(name, key) => {
            setShownKey({ name, key });
            changed();
          }}
          onProblem={setProblem}
        />
      ) : (
        <p className="muted small">Someone who manages this workspace attaches applications.</p>
      )}

      <h3 id="versions-h">Kept versions of how XO understands the business</h3>
      <p className="muted small">
        A signed copy of what XO has been told and shown about the business, kept here and never shared. Another workspace can take it in
        for review; nothing in it is used there until someone approves it.
      </p>
      <ul className="stack" aria-label="Kept versions">
        {kept.map((s) => (
          <li key={s.version}>
            <strong>{s.version}</strong> <span className="muted small">{new Date(s.createdAt).toLocaleString()}</span>{' '}
            <span className="muted small">
              {s.contents['statements'] ?? 0} things said · {s.contents['workflows'] ?? 0} workflows · {s.contents['applications'] ?? 0}{' '}
              applications
            </span>
          </li>
        ))}
      </ul>
      {props.canManage ? (
        <Button
          variant="secondary"
          onClick={() => void client.takeOrganisationSnapshot(ws).then((r) => (r.ok ? versions.reload() : setProblem(r.problem)))}
        >
          Keep a version now
        </Button>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function Application(props: {
  a: ApplicationView;
  ws: string;
  canManage: boolean;
  onChange: () => void;
  onProblem: (p: ApiProblem) => void;
}) {
  const { client } = useSession();
  const a = props.a;
  const run = (p: Promise<{ ok: true } | { ok: false; problem: ApiProblem }>): void =>
    void p.then((r) => (r.ok ? props.onChange() : props.onProblem(r.problem)));
  return (
    <div className="stack" aria-label={`Application: ${a.name}`}>
      <div>
        <strong>{a.name}</strong> <Badge tone="neutral">{a.version}</Badge>{' '}
        <span className="muted small">
          {a.operations.length} things it can do · tells XO about {a.events.length === 0 ? 'nothing' : a.events.join(', ')}
        </span>
      </div>
      {a.description !== undefined ? <p className="muted small">{a.description}</p> : null}
      {a.pending !== undefined ? (
        <div role="status" className="stack">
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
          {props.canManage ? (
            <Button variant="primary" onClick={() => run(client.upgradeApplication(props.ws, a.applicationId, a.pending!.digest))}>
              Apply {a.pending.version}
            </Button>
          ) : null}
        </div>
      ) : null}
      {props.canManage ? (
        <div className="row">
          <Button variant="quiet" onClick={() => run(client.syncApplication(props.ws, a.applicationId))}>
            Look for changes
          </Button>
          <Button variant="quiet" onClick={() => run(client.detachApplication(props.ws, a.applicationId))}>
            Detach
          </Button>
        </div>
      ) : null}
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
      <label>
        Its address
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://app.example.com/api" required />
      </label>
      <label>
        The header its key goes in (leave empty for a bearer key)
        <input value={header} onChange={(e) => setHeader(e.target.value)} />
      </label>
      <label>
        Its key
        <input type="password" value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" />
      </label>
      <Button variant="primary" type="submit" disabled={busy || url.trim() === ''}>
        Attach
      </Button>
    </form>
  );
}
