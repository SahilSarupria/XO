/**
 * X4 — other XO servers' catalogues, from the Library: connect one (with the token its organisation gave you), search it by what
 * you need done, bring an XO in and install it (with the XOs it needs), see and take newer versions of what is installed, and
 * publish this workspace's XOs to it. Everything brought in is checked by this server before it is added; installing is the
 * ordinary install, with its recorded versions.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { HostedRegistry, RemoteXo } from '../platform/wire-registries';
import type { LibraryItem } from '../platform/wire-studio';
import { Badge, Button, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';
import { Disclosure } from './kit';

export function OtherRegistries(props: { workspace: Workspace; local: readonly LibraryItem[]; onChanged: () => void }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const registries = useLoad(() => client.hostedRegistries(ws), [client, ws]);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const manages = can(props.workspace.role, 'manage');
  const list = loadedValue(registries.state) ?? [];

  if (registries.state.phase === 'loading') return <Skeleton label="Loading other registries" rows={1} />;
  // a server without hosted-registry support says nothing here
  if (registries.state.phase === 'error')
    return registries.state.problem.status === 404 ? null : (
      <ProblemNotice problem={registries.state.problem} onRetry={registries.reload} />
    );

  const connect = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.connectHostedRegistry(ws, url.trim(), token.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setUrl('');
    setToken('');
    registries.reload();
  };

  return (
    <section className="starters" aria-labelledby="other-registries-h">
      <h3 id="other-registries-h" className="starters-h">
        Other XO registries
      </h3>
      <p className="muted small">
        Another organization’s XO server can share its catalogue with you. XO checks everything it brings in before it is added here, and
        you install it as any XO in this library.
      </p>
      {list.map((r) => (
        <RegistryCard
          key={r.registryId}
          workspace={props.workspace}
          registry={r}
          local={props.local}
          onChanged={props.onChanged}
          onRemoved={registries.reload}
        />
      ))}
      {manages ? (
        <Disclosure summary="Connect a catalogue">
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              void connect();
            }}
          >
            <label className="small">
              Its address{' '}
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://xo.partner.example/registry/v1/catalogues/…"
                aria-label="Catalogue address"
              />
            </label>
            <label className="small">
              Token (if it is private){' '}
              <input
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                aria-label="Registry token"
                autoComplete="off"
              />
            </label>
            <div className="row">
              <Button type="submit" variant="primary" disabled={url.trim() === ''} pending={busy}>
                Connect
              </Button>
            </div>
          </form>
        </Disclosure>
      ) : list.length === 0 ? (
        <p className="muted small">{whyNot(props.workspace.role, 'manage', 'connecting another registry')}</p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function RegistryCard(props: {
  workspace: Workspace;
  registry: HostedRegistry;
  local: readonly LibraryItem[];
  onChanged: () => void;
  onRemoved: () => void;
}) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const r = props.registry;
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState<string | undefined>(undefined);
  const found = useLoad(
    () =>
      query === undefined
        ? Promise.resolve({ ok: true as const, value: [] as RemoteXo[] })
        : client.hostedRegistryXos(ws, r.registryId, query),
    [client, ws, r.registryId, query],
  );
  const updates = useLoad(() => client.registryUpdates(ws, r.registryId), [client, ws, r.registryId]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [done, setDone] = useState<string | undefined>();
  const [publishing, setPublishing] = useState('');
  const authors = can(props.workspace.role, 'author');
  const manages = can(props.workspace.role, 'manage');

  const bringIn = async (name: string, version: string, verb: 'installed' | 'updated') => {
    setBusy(`${name}@${version}`);
    setProblem(undefined);
    setDone(undefined);
    const got = await client.fetchFromRegistry(ws, r.registryId, name, version);
    if (!got.ok) {
      setBusy(undefined);
      return setProblem(got.problem);
    }
    const inst = await client.installPackage(ws, got.value.root.packageId);
    setBusy(undefined);
    if (!inst.ok) return setProblem(inst.problem);
    const with_ = got.value.dependencies.filter((d) => d.state === 'fetched');
    setDone(`${name} ${version} is ${verb}${with_.length > 0 ? `, with ${with_.map((d) => `${d.name} ${d.version}`).join(', ')}` : ''}.`);
    found.reload();
    updates.reload();
    props.onChanged();
  };
  const publish = async () => {
    setBusy('publish');
    setProblem(undefined);
    setDone(undefined);
    const item = props.local.find((i) => i.id === publishing);
    const p = await client.publishToRegistry(ws, r.registryId, publishing);
    setBusy(undefined);
    if (!p.ok) return setProblem(p.problem);
    setDone(
      p.value.alreadyPublished
        ? `${item?.name ?? 'It'} was already in ${r.name}.`
        : `${item?.name ?? 'It'} ${item?.version ?? ''} is published to ${r.name}.`,
    );
    setPublishing('');
  };
  const remove = async () => {
    setBusy('remove');
    const x = await client.disconnectHostedRegistry(ws, r.registryId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    props.onRemoved();
  };

  const results = loadedValue(found.state) ?? [];
  const ups = loadedValue(updates.state) ?? [];
  return (
    <div className="xoi-card stack" role="region" aria-label={`Registry ${r.name}`}>
      <div className="row between">
        <h4>{r.name}</h4>
        <Badge tone="neutral">{r.visibility === 'public' ? 'Public' : 'Private'}</Badge>
      </div>
      <p className="small muted mono">{r.url}</p>
      {ups.length > 0 ? (
        <ul className="bare-list small" aria-label={`Updates from ${r.name}`}>
          {ups.map((u) => (
            <li key={u.name} className="row">
              <span>
                {u.name} {u.installed} → <strong>{u.available}</strong>
              </span>
              {authors ? (
                <Button pending={busy === `${u.name}@${u.available}`} onClick={() => void bringIn(u.name, u.available, 'updated')}>
                  Update
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft.trim());
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="What do you need done?"
          aria-label={`Search ${r.name}`}
        />
        <Button variant="quiet" type="submit">
          Search
        </Button>
      </form>
      {found.state.phase === 'error' ? <ProblemNotice problem={found.state.problem} onRetry={found.reload} /> : null}
      {query !== undefined && found.state.phase !== 'loading' && results.length === 0 && found.state.phase !== 'error' ? (
        <p className="muted small">Nothing in {r.name} matches that.</p>
      ) : null}
      {results.length > 0 ? (
        <ul className="bare-list stack" aria-label={`Found in ${r.name}`}>
          {results.map((x) => (
            <li key={x.id} className="row between">
              <span>
                <strong>{x.name}</strong> <span className="mono small">{x.version}</span>
                {x.summary !== null ? <span className="small muted"> — {x.summary}</span> : null}
                {x.needs.length > 0 ? <span className="small muted"> · needs {x.needs.join(', ')}</span> : null}
                {!x.signed ? <span className="small muted"> · not signed</span> : null}
              </span>
              {authors ? (
                <Button
                  aria-label={`Bring in and install ${x.name} ${x.version}`}
                  pending={busy === `${x.name}@${x.version}`}
                  onClick={() => void bringIn(x.name, x.version, 'installed')}
                >
                  {x.here ? 'Install' : 'Bring in and install'}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {manages && r.withToken && props.local.length > 0 ? (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void publish();
          }}
        >
          <label className="small">
            Publish{' '}
            <select value={publishing} onChange={(e) => setPublishing(e.target.value)} aria-label={`XO to publish to ${r.name}`}>
              <option value="">choose an XO</option>
              {props.local.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} {i.version}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={publishing === ''} pending={busy === 'publish'}>
            Publish to {r.name}
          </Button>
        </form>
      ) : null}
      {done !== undefined ? (
        <p className="small" role="status">
          {done}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {manages ? (
        <div className="row">
          <Button variant="quiet" pending={busy === 'remove'} onClick={() => void remove()}>
            Disconnect {r.name}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
