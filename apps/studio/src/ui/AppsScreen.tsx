import { useEffect, useState, type FormEvent } from 'react';
import type { ApiProblem, Result } from '../platform/client';
import { useQuery, useQueryCache, wsKey } from '../platform/query';
import type { PlugDetail, PlugField, PlugTool, PlugWire, TriedWire } from '../platform/wire-plugs';
import { bringAddress, broughtAddress } from './address-on-its-way';
import { Icon } from './icons';
import { Banner, Checkbox, ConfirmButton, Disclosure, Field, Select, TextField } from './kit';
import { ART } from './pictures/art';
import { Rows } from './pictures/Picture';
import { Button, formatAgo, loadedValue, ProblemNotice, Skeleton } from './primitives';
import { useSession } from './session';
import '../styles/pictures.css';

const EVERY = [
  { value: 'hour', label: 'Every hour' },
  { value: 'day', label: 'Every day' },
  { value: 'week', label: 'Every week' },
];
/**
 * ADR 0130 — apps. The address an assistant was given plugs the same app in here: sign in once, choose what XO looks up, and each
 * look-up is a file of the workspace that stays up to date. XO only looks things up: nothing here can change anything in an app.
 */
export function AppsScreen(props: { workspaceId: string; canManage: boolean; onAsk: (text: string) => void; go?: (url: string) => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const q = useQuery(wsKey(props.workspaceId, 'plugs'), () => client.plugs(props.workspaceId));
  const all = loadedValue(q.state);
  const [picked, setPicked] = useState<string | undefined>(() => new URLSearchParams(window.location.search).get('app') ?? undefined);
  const [address, setAddress] = useState(broughtAddress);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  useEffect(() => bringAddress(undefined), []);
  const refresh = () => {
    cache?.invalidate(wsKey(props.workspaceId, 'plugs'));
    cache?.invalidate(wsKey(props.workspaceId, 'first-look'));
  };
  const leave = props.go ?? ((url: string) => window.location.assign(url));
  async function signIn(plugId: string) {
    setProblem(undefined);
    const r = await client.plugSignIn(props.workspaceId, plugId);
    if (r.ok) leave(r.value);
    else setProblem(r.problem);
  }
  async function plugIn(e: FormEvent) {
    e.preventDefault();
    if (busy || address.trim() === '') return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.plugIn(props.workspaceId, address.trim(), key.trim() !== '' ? key.trim() : undefined);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setAddress('');
    setKey('');
    refresh();
    setPicked(r.value.plugId);
    if (r.value.state === 'sign_in' && all?.canSignIn !== false) await signIn(r.value.plugId);
  }
  return (
    <main className="page apps">
      <header className="apps-top">
        {ART.apps}
        <div>
          <h1>Apps</h1>
          <p>Plug in what you use. XO looks things up in it and keeps them up to date.</p>
        </div>
      </header>
      {props.canManage ? (
        <form className="apps-add" onSubmit={(e) => void plugIn(e)}>
          <label htmlFor="apps-address">The address you gave Claude or ChatGPT</label>
          <div className="apps-bar">
            <Icon name="plug" size={20} />
            <input
              id="apps-address"
              type="url"
              value={address}
              placeholder="https://mcp.your-app.com/mcp"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setAddress(e.target.value)}
            />
            <Button variant="primary" type="submit" pending={busy} disabled={address.trim() === ''}>
              Plug in
            </Button>
          </div>
          <Disclosure summary="It came with a key">
            <Text label="Key" secret value={key} onChange={setKey} />
          </Disclosure>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {q.state.phase === 'loading' ? <Skeleton label="Loading apps" rows={2} /> : null}
      {q.state.phase === 'error' ? <ProblemNotice problem={q.state.problem} onRetry={q.reload} /> : null}
      {all !== undefined && all.apps.length > 0 ? (
        <ul className="apps-tiles" aria-label="Your apps">
          {all.apps.map((a) => (
            <li key={a.plugId}>
              <button
                type="button"
                aria-pressed={picked === a.plugId}
                onClick={() => setPicked((p) => (p === a.plugId ? undefined : a.plugId))}
              >
                <span className="apps-face" aria-hidden="true">
                  {a.name.charAt(0).toUpperCase()}
                </span>
                <b>{a.name}</b>
                <State app={a} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {picked !== undefined && all !== undefined && all.apps.some((a) => a.plugId === picked) ? (
        <OneApp
          key={picked}
          workspaceId={props.workspaceId}
          plugId={picked}
          canManage={props.canManage}
          canSignIn={all.canSignIn}
          onSignIn={() => void signIn(picked)}
          onAsk={props.onAsk}
          onChanged={refresh}
          onGone={() => {
            setPicked(undefined);
            refresh();
          }}
        />
      ) : null}
    </main>
  );
}
function State(props: { app: PlugWire }) {
  const { app: a } = props;
  const wrong = a.problem !== null || a.lookUps.some((l) => l.problem !== null);
  const [tone, words] =
    a.state !== 'ready'
      ? (['wait', 'Needs a sign-in'] as const)
      : wrong
        ? (['bad', 'Has a problem'] as const)
        : a.lookUps.length === 0
          ? (['off', 'Nothing looked up yet'] as const)
          : (['ok', a.asOf !== null ? `Up to date ${formatAgo(a.asOf)}` : `${a.lookUps.length} kept`] as const);
  return (
    <span className="apps-state" data-tone={tone}>
      {words}
    </span>
  );
}

function OneApp(props: {
  workspaceId: string;
  plugId: string;
  canManage: boolean;
  canSignIn: boolean;
  onSignIn: () => void;
  onAsk: (text: string) => void;
  onChanged: () => void;
  onGone: () => void;
}) {
  const { client } = useSession();
  const { workspaceId: ws, plugId } = props;
  const [app, setApp] = useState<PlugDetail | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [tool, setTool] = useState<string | undefined>();
  const [clientId, setClientId] = useState('');
  const take = (r: Result<PlugDetail>) => {
    if (r.ok) {
      setApp(r.value);
      setProblem(undefined);
    } else setProblem(r.problem);
    return r.ok;
  };
  useEffect(() => {
    let on = true;
    void client.plug(ws, plugId).then((r) => on && take(r));
    return () => {
      on = false;
    };
    // read once for this app; every change answers with the app as it is then
  }, [client, ws, plugId]);
  if (app === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Skeleton label="Opening the app" rows={2} />;
  const chosen = app.tools.find((t) => t.tool === tool);
  return (
    <section className="apps-one" aria-label={app.name}>
      <header>
        <h2>{app.name}</h2>
        <span className="muted small">{app.host}</span>
        {props.canManage ? (
          <span className="apps-one-do">
            {app.state === 'ready' ? (
              <Button variant="quiet" onClick={async () => void (take(await client.plugLookAgain(ws, plugId)) && props.onChanged())}>
                Look again
              </Button>
            ) : null}
            <ConfirmButton
              confirmLabel="Take it out"
              consequence="Its look-ups stop, and what they brought is no longer current. Nothing changes in the app."
              onConfirm={async () => {
                const r = await client.unplug(ws, plugId);
                if (r.ok) props.onGone();
                else setProblem(r.problem);
              }}
            >
              Take out
            </ConfirmButton>
          </span>
        ) : null}
      </header>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {app.problem !== null ? (
        <Banner tone="attention" title="The last look did not work">
          {app.problem}
        </Banner>
      ) : null}
      {app.state === 'sign_in' ? (
        <div className="apps-step">
          <Icon name="key" size={22} />
          <p>
            {props.canSignIn
              ? 'Sign in once, for everybody here. XO sees what you may see there.'
              : 'This XO has no public address, so an app cannot send you back to it. Whoever runs it sets one.'}
          </p>
          {props.canManage && props.canSignIn ? (
            <Button variant="primary" onClick={props.onSignIn}>
              Sign in to {app.name}
            </Button>
          ) : null}
        </div>
      ) : null}
      {app.state === 'needs_client' && props.canManage ? (
        <form
          className="apps-step"
          onSubmit={(e) => {
            e.preventDefault();
            void client.plugClient(ws, plugId, clientId.trim()).then((r) => {
              if (take(r)) props.onSignIn();
            });
          }}
        >
          <Icon name="key" size={22} />
          <Text
            label="Client ID"
            hint={`${app.name} only lets in apps it knows. Get an ID in its developer settings.`}
            value={clientId}
            onChange={setClientId}
          />
          <Button variant="primary" type="submit" disabled={clientId.trim() === ''}>
            Sign in
          </Button>
        </form>
      ) : null}
      {app.lookUps.length > 0 ? (
        <ul className="apps-kept" aria-label="Kept up to date">
          {app.lookUps.map((l) => (
            <li key={l.lookUpId} data-problem={l.problem !== null}>
              <Icon name={l.problem !== null ? 'warn' : 'table'} size={18} />
              <div>
                <b>{l.name}</b>
                <span>{l.problem ?? (l.changedAt !== null ? `Changed ${formatAgo(l.changedAt)}` : 'Not looked up yet')}</span>
              </div>
              <Button variant="quiet" onClick={() => props.onAsk(`Show me ${l.name}`)}>
                Ask about it
              </Button>
              {props.canManage ? (
                <ConfirmButton
                  confirmLabel="Stop it"
                  consequence="What it brought is no longer current."
                  onConfirm={async () => {
                    if (take(await client.dropPlugLookUp(ws, plugId, l.lookUpId))) props.onChanged();
                  }}
                >
                  Stop
                </ConfirmButton>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {app.state === 'ready' && props.canManage ? (
        <>
          <h3>{app.lookUps.length === 0 ? 'What should XO look up?' : 'Look up something else'}</h3>
          <ul className="ask-tiles apps-tools" aria-label="What it offers">
            {app.tools.map((t) => (
              <li key={t.tool}>
                <button
                  type="button"
                  aria-pressed={tool === t.tool}
                  title={t.about ?? undefined}
                  onClick={() => setTool((x) => (x === t.tool ? undefined : t.tool))}
                >
                  <Icon name="search" size={18} />
                  <span>
                    <b>{t.name}</b>
                    {t.about !== null ? <small>{t.about}</small> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {app.tools.length === 0 ? <p className="muted">It offers nothing XO may look up.</p> : null}
          {app.leftOut > 0 ? (
            <p className="muted small">
              {app.leftOut} more would change something in {app.name}. XO leaves those alone.
            </p>
          ) : null}
          {chosen !== undefined ? (
            <LookUp
              key={chosen.tool}
              workspaceId={ws}
              app={app}
              tool={chosen}
              onKept={(next) => {
                setApp(next);
                setTool(undefined);
                props.onChanged();
              }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function LookUp(props: { workspaceId: string; app: PlugDetail; tool: PlugTool; onKept: (a: PlugDetail) => void }) {
  const { client } = useSession();
  const { app, tool: t, workspaceId: ws } = props;
  const [filled, setFilled] = useState<Readonly<Record<string, string>>>({});
  const [onlyReads, setOnlyReads] = useState(false);
  const [seen, setSeen] = useState<TriedWire | undefined>();
  const [name, setName] = useState(t.name);
  const [every, setEvery] = useState(app.every ?? 'day');
  const [part, setPart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const ask = { tool: t.tool, filled, ...(t.reads === 'unsaid' ? { onlyReads } : {}) };
  const need = t.fields.filter((f) => f.needed && (filled[f.name] ?? '').trim() === '');
  const run = async <T,>(f: () => Promise<Result<T>>, then: (v: T) => void) => {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    const r = await f();
    setBusy(false);
    if (r.ok) then(r.value);
    else setProblem(r.problem);
  };
  const first = t.fields.filter((f) => f.needed);
  const rest = t.fields.filter((f) => !f.needed);
  const field = (f: PlugField) => (
    <AField
      key={f.name}
      f={f}
      value={filled[f.name] ?? ''}
      onChange={(v) => (setSeen(undefined), setFilled((x) => ({ ...x, [f.name]: v })))}
    />
  );
  return (
    <div className="apps-look">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => client.tryPlug(ws, app.plugId, ask), setSeen);
        }}
      >
        {first.map(field)}
        {rest.length > 0 ? <Disclosure summary={first.length === 0 ? 'Narrow it down' : 'More'}>{rest.map(field)}</Disclosure> : null}
        {t.reads === 'unsaid' ? (
          <Checkbox
            label={`I know that “${t.name}” only reads and changes nothing in ${app.name}`}
            checked={onlyReads}
            onChange={setOnlyReads}
          />
        ) : null}
        <Button
          variant={seen === undefined ? 'primary' : 'secondary'}
          type="submit"
          pending={busy && seen === undefined}
          disabled={need.length > 0 || (t.reads === 'unsaid' && !onlyReads)}
        >
          Try it
        </Button>
      </form>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {seen !== undefined ? (
        <div className="apps-seen">
          {seen.kind === 'nothing' ? (
            <p>It finds nothing with that.</p>
          ) : (
            <>
              {seen.kind === 'rows' ? (
                <Rows label={`What ${app.name} gave`} columns={seen.columns} rows={seen.rows} />
              ) : (
                <pre>{seen.text}</pre>
              )}
              <form
                className="apps-keep"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(
                    () => client.keepPlugLookUp(ws, app.plugId, { ...ask, name: name.trim(), every, ...(seen.more ? { part } : {}) }),
                    props.onKept,
                  );
                }}
              >
                {seen.more ? (
                  <Checkbox label={`${app.name} holds more than it gives at once. This part is enough`} checked={part} onChange={setPart} />
                ) : null}
                <Text label="Call it" value={name} onChange={setName} />
                <Field label="Look again">
                  <Select value={every} onChange={(e) => setEvery(e.target.value)} options={EVERY} />
                </Field>
                <Button variant="primary" type="submit" pending={busy} disabled={name.trim() === '' || (seen.more && !part)}>
                  Keep it up to date
                </Button>
              </form>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
function AField(props: { f: PlugField; value: string; onChange: (v: string) => void }) {
  const { f } = props;
  const label = f.needed ? f.title : `${f.title} (optional)`;
  const hint =
    f.kind === 'day'
      ? 'A day, or {today}, {today-7}, {month}'
      : f.kind === 'words_list'
        ? 'Separate them with commas'
        : (f.about ?? undefined);
  const more = hint !== undefined ? { hint: hint.slice(0, 160) } : {};
  if (f.kind === 'choice' || f.kind === 'yes_no')
    return (
      <Field label={label}>
        <Select
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          options={[
            { value: '', label: f.usual !== null ? `${f.usual} (as usual)` : 'Any' },
            ...(f.kind === 'yes_no' ? ['yes', 'no'] : f.choices).map((c) => ({ value: c, label: c })),
          ]}
        />
      </Field>
    );
  return (
    <Text label={label} value={props.value} onChange={props.onChange} {...(f.usual !== null ? { placeholder: f.usual } : {})} {...more} />
  );
}
function Text(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  placeholder?: string;
  secret?: boolean;
}) {
  return (
    <Field label={props.label} {...(props.hint !== undefined ? { hint: props.hint } : {})}>
      <TextField
        type={props.secret === true ? 'password' : 'text'}
        autoComplete="off"
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </Field>
  );
}
