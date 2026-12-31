/**
 * ADR 0092 — what XO can do for this workspace, and the systems a manager declares so it can do more. Each capability says its
 * state here (can do now, declared but not checked, needs something connected, not possible here) and why. An integration's
 * address and key are sealed when it is declared and never shown again; each of its operations is checked before XO uses it:
 * a read by one live call with a sample, a change by confirming the exact request XO would send (nothing is sent).
 */
import type { WorkspaceRole } from '../platform/wire';
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { GoalNeedsView } from '../platform/wire-business';
import type { CapabilityState, CapabilityView, CheckOutcome, IntegrationView } from '../platform/wire-capabilities';
import { Applications } from './Applications';
import { ConnectSystem } from './ConnectSystem';
import { OpenApiImport } from './OpenApiImport';
import { XoProposals } from './XoProposals';
import { InstalledXos } from './InstalledXos';
import { ActionMenu, Disclosure, Field, Select, TextArea, TextField } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const STATE_LABEL: Record<CapabilityState, string> = {
  authorized: 'Can do now',
  unverified: 'Declared, not checked',
  available: 'Needs a connection',
  unavailable: 'Not possible here',
};
const STATE_TONE = { authorized: 'success', unverified: 'warning', available: 'neutral', unavailable: 'neutral' } as const;
const FAMILY_LABEL: Record<string, string> = {
  data: 'Lists and rows',
  documents: 'Documents',
  communication: 'Messages',
  finance: 'Money',
  people: 'People',
  records: 'Records in other systems',
  decisions: 'Judgments and decisions',
  orchestration: 'When work runs',
  monitoring: 'Watching and reporting',
};
const SYSTEMS = ['crm', 'accounting', 'payments', 'documents', 'messaging', 'signing', 'storage', 'webhook', 'chat', 'any'] as const;
const SYSTEM_WORDS: Record<(typeof SYSTEMS)[number], string> = {
  crm: 'Customer records (CRM)',
  accounting: 'Accounting',
  payments: 'Payments',
  documents: 'Documents',
  messaging: 'Messaging',
  signing: 'Signing',
  storage: 'File storage',
  webhook: 'A webhook',
  chat: 'Chat',
  any: 'Something else',
};

export function Capabilities(props: { workspaceId: string; canManage: boolean; role?: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const caps = useLoad(() => client.capabilities(ws), [client, ws]);
  const [show, setShow] = useState<CapabilityState | 'all'>('all');
  const view = loadedValue(caps.state);
  const shown = (view?.capabilities ?? []).filter((c) => show === 'all' || c.state === show);
  const families = [...new Set(shown.map((c) => c.family))];
  return (
    <section className="stack cap" aria-labelledby="cap-h">
      <InstalledXos workspaceId={ws} role={props.role} />
      <XoProposals workspaceId={ws} />
      <GoalNeeds workspaceId={ws} />
      <div>
        <h3 id="cap-h">What XO can do here</h3>
        <p className="muted small">
          XO plans a goal from these: it works out what the goal needs first, then which of them can do it. Anything that changes another
          system is approved by a person, every run, before it happens.
        </p>
      </div>
      {view === undefined ? (
        caps.state.phase === 'error' ? (
          <ProblemNotice problem={caps.state.problem} onRetry={caps.reload} />
        ) : (
          <Skeleton label="Reading what XO can do" />
        )
      ) : (
        <>
          <div className="cap-chips" role="group" aria-label="Show">
            {(['all', 'authorized', 'unverified', 'available', 'unavailable'] as const)
              .filter((s) => s === 'all' || s === show || view.counts[s] > 0)
              .map((s) => (
                <button key={s} type="button" className="cap-chip" aria-pressed={show === s} onClick={() => setShow(s)}>
                  {s === 'all' ? `All (${view.capabilities.length})` : `${STATE_LABEL[s]} (${view.counts[s]})`}
                </button>
              ))}
          </div>
          {families.map((f) => {
            const rows = shown.filter((c) => c.family === f);
            const notes = new Set(rows.map((c) => noteOf(c)));
            const shared = rows.length > 1 && notes.size === 1 ? [...notes][0] : undefined;
            return (
              <div key={f} className="cap-group">
                <h4 className="cap-family">{FAMILY_LABEL[f] ?? f}</h4>
                {shared !== undefined && shared !== '' ? <p className="muted small cap-shared">{shared}</p> : null}
                <ul className="cap-list" aria-label={FAMILY_LABEL[f] ?? f}>
                  {rows.map((c) => (
                    <li key={c.id}>
                      <Capability c={c} note={shared === undefined} />
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}

/**
 * Settings → Your systems: the systems a manager declares so XO can do more (each operation checked before XO uses it), and the
 * applications that describe themselves to XO.
 */
export function YourSystems(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const caps = useLoad(() => client.capabilities(ws), [client, ws]);
  const list = useLoad(() => client.integrations(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const view = loadedValue(caps.state);
  const integrations = loadedValue(list.state) ?? [];
  const reload = () => {
    caps.reload();
    list.reload();
  };
  return (
    <div className="stack ys">
      <section className="stack" aria-labelledby="int-h">
        <div>
          <h3 id="int-h">Integrations</h3>
          <p className="muted small">
            Another system XO may use: its address, its key, and for each thing it does, the request XO sends. XO keeps the address and key
            sealed and checks each operation before using it.
          </p>
        </div>
        {list.state.phase === 'loading' ? <Skeleton label="Loading integrations" rows={2} /> : null}
        {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}
        {list.state.phase === 'ready' && integrations.length === 0 ? <p className="muted small">No integration yet.</p> : null}
        {integrations.length > 0 ? (
          <ul className="ys-list" aria-label="Integrations">
            {integrations.map((i) => (
              <li key={i.integrationId}>
                <Integration
                  i={i}
                  ws={ws}
                  canManage={props.canManage}
                  capabilities={view?.capabilities ?? []}
                  onChange={reload}
                  onProblem={setProblem}
                />
              </li>
            ))}
          </ul>
        ) : null}
        {props.canManage ? (
          list.state.phase === 'ready' ? (
            <>
              <Disclosure summary="Connect a system you use" defaultOpen={integrations.length === 0}>
                <ConnectSystem workspaceId={ws} onConnected={reload} />
              </Disclosure>
              <Disclosure summary="Import a system from its OpenAPI document">
                <OpenApiImport workspaceId={ws} onAdded={reload} />
              </Disclosure>
              <Disclosure summary="Declare any other system by hand">
                <Declare ws={ws} onAdded={reload} onProblem={setProblem} />
              </Disclosure>
            </>
          ) : null
        ) : (
          <p className="muted small">Someone who manages this workspace declares integrations.</p>
        )}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </section>
      <Applications workspaceId={ws} canManage={props.canManage} onChange={reload} />
    </div>
  );
}

/** What stands behind a capability, in words: XO's own steps need no name; another provider is named. */
function noteOf(c: CapabilityView): string {
  if (c.best === undefined) return '';
  const why = c.best.why.charAt(0).toUpperCase() + c.best.why.slice(1);
  if (c.best.providerName === 'XO') return why === 'XO does this itself' ? 'Built into XO.' : why;
  return `${c.best.providerName}: ${c.best.why}`;
}

function Capability(props: { c: CapabilityView; note: boolean }) {
  const c = props.c;
  const note = props.note ? noteOf(c) : '';
  return (
    <div className="cap-row" aria-label={`Capability: ${c.title}`}>
      <div className="cap-row-main">
        <span className="cap-title">{c.title}</span>
        {c.sideEffect !== 'none' ? (
          <span className="cap-effect small" data-effect={c.sideEffect}>
            {c.sideEffect === 'irreversible' ? 'cannot be undone' : 'changes something'} · approved every run
          </span>
        ) : null}
        {note !== '' ? <span className="muted small">{note}</span> : null}
      </div>
      <Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge>
    </div>
  );
}

function Declare(props: { ws: string; onAdded: () => void; onProblem: (p: ApiProblem | undefined) => void }) {
  const [kind, setKind] = useState<'http' | 'database'>('http');
  return (
    <div className="stack">
      <Field label="How XO reaches it">
        <Select
          value={kind}
          onChange={(e) => setKind(e.target.value as 'http' | 'database')}
          options={[
            { value: 'http', label: 'Its API, over https' },
            { value: 'database', label: 'Its database (PostgreSQL or SQLite)' },
          ]}
        />
      </Field>
      {kind === 'http' ? <DeclareHttp {...props} /> : <DeclareDatabase {...props} />}
    </div>
  );
}

/**
 * C11: a database of the business's own. XO writes to it only through statements declared next, one row at a time, each tried and
 * rolled back before anyone approves it.
 */
function DeclareDatabase(props: { ws: string; onAdded: () => void; onProblem: (p: ApiProblem | undefined) => void }) {
  const { client } = useSession();
  const [name, setName] = useState('');
  const [system, setSystem] = useState<string>('crm');
  const [engine, setEngine] = useState<'postgres' | 'sqlite'>('postgres');
  const [connection, setConnection] = useState('');
  return (
    <form
      className="stack"
      aria-label="Declare a database"
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          props.onProblem(undefined);
          const r = await client.addIntegration(props.ws, {
            name: name.trim(),
            system,
            database: { engine, connection: connection.trim() },
          });
          if (!r.ok) return props.onProblem(r.problem);
          setName('');
          setConnection('');
          props.onAdded();
        })();
      }}
    >
      <p className="muted small">
        XO changes one row at a time, only through statements you declare next, and tries each change and rolls it back before anyone
        approves it. Connect as a database user that may change only the tables XO should.
      </p>
      <div className="ys-grid">
        <Field label="Name people will use">
          <TextField value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />
        </Field>
        <Field label="What kind of system">
          <Select
            value={system}
            onChange={(e) => setSystem(e.target.value)}
            options={SYSTEMS.map((x) => ({ value: x, label: SYSTEM_WORDS[x] }))}
          />
        </Field>
        <Field label="Database">
          <Select
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'postgres' | 'sqlite')}
            options={[
              { value: 'postgres', label: 'PostgreSQL' },
              { value: 'sqlite', label: 'SQLite file on this instance' },
            ]}
          />
        </Field>
        <Field
          label={engine === 'postgres' ? 'Connection string (kept sealed, never shown again)' : 'The file’s name'}
          hint={
            engine === 'postgres'
              ? 'postgres://user:password@host:5432/database?sslmode=require'
              : 'A file in the instance’s database folder.'
          }
        >
          <TextField
            value={connection}
            onChange={(e) => setConnection(e.target.value)}
            type={engine === 'postgres' ? 'password' : 'text'}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      </div>
      <div className="row">
        <Button type="submit" variant="primary" disabled={name.trim().length < 2 || connection.trim() === ''}>
          Declare database
        </Button>
      </div>
    </form>
  );
}

function DeclareHttp(props: { ws: string; onAdded: () => void; onProblem: (p: ApiProblem | undefined) => void }) {
  const { client } = useSession();
  const [name, setName] = useState('');
  const [system, setSystem] = useState<string>('crm');
  const [url, setUrl] = useState('');
  const [auth, setAuth] = useState<'bearer' | 'header' | 'none'>('bearer');
  const [header, setHeader] = useState('X-Api-Key');
  const [key, setKey] = useState('');
  return (
    <form
      className="stack"
      aria-label="Declare an integration"
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          props.onProblem(undefined);
          const r = await client.addIntegration(props.ws, {
            name: name.trim(),
            system,
            url: url.trim(),
            auth: auth === 'header' ? { kind: 'header', header } : { kind: auth },
            ...(auth !== 'none' ? { key } : {}),
          });
          if (!r.ok) return props.onProblem(r.problem);
          setName('');
          setUrl('');
          setKey('');
          props.onAdded();
        })();
      }}
    >
      <div className="ys-grid">
        <Field label="Name people will use">
          <TextField value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoComplete="off" />
        </Field>
        <Field label="What kind of system">
          <Select
            value={system}
            onChange={(e) => setSystem(e.target.value)}
            options={SYSTEMS.map((x) => ({ value: x, label: SYSTEM_WORDS[x] }))}
          />
        </Field>
        <div className="ys-wide">
          <Field label="Its https address" hint="The paths of what it does go under it.">
            <TextField
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              type="url"
              placeholder="https://"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </div>
        <Field label="How its key is sent">
          <Select
            value={auth}
            onChange={(e) => setAuth(e.target.value as 'bearer' | 'header' | 'none')}
            options={[
              { value: 'bearer', label: 'Authorization: Bearer' },
              { value: 'header', label: 'A header of its own' },
              { value: 'none', label: 'No key' },
            ]}
          />
        </Field>
        {auth === 'header' ? (
          <Field label="Header name">
            <TextField value={header} onChange={(e) => setHeader(e.target.value)} autoComplete="off" spellCheck={false} />
          </Field>
        ) : null}
        {auth !== 'none' ? (
          <div className={auth === 'header' ? 'ys-wide' : undefined}>
            <Field label="Key (kept sealed, never shown again)">
              <TextField value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" />
            </Field>
          </div>
        ) : null}
      </div>
      <div className="row">
        <Button
          type="submit"
          variant="primary"
          disabled={name.trim().length < 2 || !url.trim().startsWith('http') || (auth !== 'none' && key.length < 8)}
        >
          Declare integration
        </Button>
      </div>
    </form>
  );
}

function Integration(props: {
  i: IntegrationView;
  ws: string;
  canManage: boolean;
  capabilities: readonly CapabilityView[];
  onChange: () => void;
  onProblem: (p: ApiProblem | undefined) => void;
}) {
  const { client } = useSession();
  const i = props.i;
  const titleOf = (id: string) => props.capabilities.find((c) => c.id === id)?.title ?? id;
  return (
    <article className="ys-card" aria-label={`Integration: ${i.name}`}>
      <header className="ys-card-head">
        <div>
          <h4>{i.name}</h4>
          <p className="muted small">
            {i.system} ·{' '}
            {i.database !== undefined ? `${i.database.engine === 'postgres' ? 'PostgreSQL' : 'SQLite'} · ${i.database.where}` : i.host}
          </p>
        </div>
        {props.canManage ? (
          <ActionMenu
            label={`More for ${i.name}`}
            items={[
              {
                id: 'remove',
                label: 'Remove…',
                tone: 'danger',
                confirm: {
                  title: `Remove ${i.name}?`,
                  consequence: 'XO stops using it at once. Workflows that use it stop before the step that needs it.',
                  confirmLabel: `Remove ${i.name}`,
                },
                onSelect: () =>
                  void (async () => {
                    const r = await client.removeIntegration(props.ws, i.integrationId);
                    if (!r.ok) return props.onProblem(r.problem);
                    props.onChange();
                  })(),
              },
            ]}
          />
        ) : null}
      </header>
      {i.operations.length === 0 ? <p className="muted small">No operations declared yet.</p> : null}
      {i.operations.length > 0 ? (
        <ul className="ys-ops" aria-label={`Operations of ${i.name}`}>
          {i.operations.map((o) => (
            <li key={o.operationId} className="ys-op">
              <div className="ys-op-head">
                <span>
                  {o.label}{' '}
                  <span className="muted small">
                    ({titleOf(o.capability)} ·{' '}
                    {o.statement !== undefined ? (
                      <code>{o.statement.length > 80 ? `${o.statement.slice(0, 80)}…` : o.statement}</code>
                    ) : (
                      <>
                        <code>{o.method}</code> {o.path}
                      </>
                    )}
                    )
                  </span>
                </span>
                <Badge tone={o.checked !== undefined ? 'success' : 'warning'}>{o.checked !== undefined ? 'Checked' : 'Not checked'}</Badge>
              </div>
              {props.canManage && o.checked === undefined ? (
                <Check
                  ws={props.ws}
                  integrationId={i.integrationId}
                  operationId={o.operationId}
                  inputs={props.capabilities.find((c) => c.id === o.capability)?.inputs ?? []}
                  onDone={props.onChange}
                  onProblem={props.onProblem}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {props.canManage ? (
        <Disclosure summary="Declare an operation" defaultOpen={i.operations.length === 0}>
          {i.database !== undefined ? (
            <AddStatement
              ws={props.ws}
              integrationId={i.integrationId}
              engine={i.database.engine}
              capabilities={props.capabilities}
              onAdded={props.onChange}
              onProblem={props.onProblem}
            />
          ) : (
            <AddOperation
              ws={props.ws}
              integrationId={i.integrationId}
              capabilities={props.capabilities}
              onAdded={props.onChange}
              onProblem={props.onProblem}
            />
          )}
        </Disclosure>
      ) : null}
    </article>
  );
}

function Check(props: {
  ws: string;
  integrationId: string;
  operationId: string;
  inputs: readonly { readonly name: string; readonly required: boolean }[];
  onDone: () => void;
  onProblem: (p: ApiProblem | undefined) => void;
}) {
  const { client } = useSession();
  const [sample, setSample] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<CheckOutcome | undefined>();
  const send = async (confirm?: string) => {
    props.onProblem(undefined);
    const r = await client.checkIntegrationOperation(props.ws, props.integrationId, props.operationId, sample, confirm);
    if (!r.ok) return props.onProblem(r.problem);
    setOutcome(r.value);
    if (r.value.verified) props.onDone();
  };
  return (
    <form
      className="stack ys-check-form"
      aria-label="Check this operation"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="ys-check">
        {props.inputs.map((inp) => (
          <Field key={inp.name} label={`Sample ${inp.name}`} optional={!inp.required}>
            <TextField
              value={sample[inp.name] ?? ''}
              onChange={(e) => setSample({ ...sample, [inp.name]: e.target.value })}
              autoComplete="off"
            />
          </Field>
        ))}
        <Button type="submit" variant="secondary">
          Check
        </Button>
      </div>
      {outcome !== undefined && !outcome.verified ? (
        <div className="stack ys-request" aria-label="The request XO would send">
          <p className="small">{outcome.why}</p>
          <pre className="ys-pre">{outcome.request}</pre>
          {outcome.preview !== undefined ? (
            <p className="small" role="status" aria-label="What it would do">
              <Badge tone={outcome.preview.ok ? 'success' : 'warning'}>
                {outcome.preview.ok ? 'Tried and rolled back' : 'Would not work'}
              </Badge>{' '}
              With this sample it {outcome.preview.words}
              {outcome.preview.returned !== undefined && Object.keys(outcome.preview.returned).length > 0
                ? `, and would give back ${Object.entries(outcome.preview.returned)
                    .map(([k, v]) => `${k} ${String(v)}`)
                    .join(', ')}`
                : ''}
              . Nothing was changed.
            </p>
          ) : null}
          <div className="row">
            <Button variant="primary" onClick={() => void send(outcome.digest)}>
              {outcome.preview !== undefined ? 'This is the statement the database expects' : 'This is the request the system expects'}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}

function AddOperation(props: {
  ws: string;
  integrationId: string;
  capabilities: readonly CapabilityView[];
  onAdded: () => void;
  onProblem: (p: ApiProblem | undefined) => void;
}) {
  const { client } = useSession();
  const external = props.capabilities.filter(
    (c) =>
      ['records', 'finance'].includes(c.family) ||
      ['documents.file.find', 'documents.file.create', 'documents.signature.request', 'communication.text.send'].includes(c.id),
  );
  const [capability, setCapability] = useState(external[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [path, setPath] = useState('/');
  const [fields, setFields] = useState('{}');
  const [outputs, setOutputs] = useState('{}');
  const chosen = props.capabilities.find((c) => c.id === capability);
  const reads = chosen?.sideEffect === 'none';
  return (
    <form
      className="stack"
      aria-label="Declare an operation"
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          props.onProblem(undefined);
          let parsedFields: unknown;
          let parsedOutputs: unknown;
          try {
            parsedFields = JSON.parse(fields);
            parsedOutputs = JSON.parse(outputs);
          } catch {
            return props.onProblem({ kind: 'rejected', message: 'Fields and outputs are JSON objects, like {"ref": "{reference}"}.' });
          }
          const r = await client.putIntegrationOperation(props.ws, props.integrationId, {
            capability,
            label: label.trim(),
            method: reads ? 'GET' : 'POST',
            path,
            ...(reads ? { query: parsedFields } : { body: parsedFields }),
            outputs: parsedOutputs,
          });
          if (!r.ok) return props.onProblem(r.problem);
          setLabel('');
          props.onAdded();
        })();
      }}
    >
      <div className="ys-grid">
        <div className="ys-wide">
          <Field
            label="What it does"
            hint={
              chosen !== undefined
                ? `Inputs: ${chosen.inputs.map((x) => `{${x.name}}${x.required ? '' : ' (optional)'}`).join(', ')}. Outputs: ${chosen.outputs.join(', ')}.`
                : undefined
            }
          >
            <Select
              value={capability}
              onChange={(e) => setCapability(e.target.value)}
              options={external.map((c) => ({ value: c.id, label: c.title }))}
            />
          </Field>
        </div>
        <Field label="Your name for it">
          <TextField value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} autoComplete="off" />
        </Field>
        <Field label={`Path (${reads ? 'GET' : 'POST'})`}>
          <TextField value={path} onChange={(e) => setPath(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label={reads ? 'Query fields' : 'Body fields'} hint="JSON; an input goes in braces, like {reference}.">
          <TextArea value={fields} onChange={(e) => setFields(e.target.value)} rows={3} spellCheck={false} />
        </Field>
        <Field label="Where each output is in the answer" hint="JSON pointers, one for each output.">
          <TextArea value={outputs} onChange={(e) => setOutputs(e.target.value)} rows={3} spellCheck={false} />
        </Field>
      </div>
      <div className="row">
        <Button type="submit" variant="secondary" disabled={label.trim() === '' || !path.startsWith('/')}>
          Declare operation
        </Button>
      </div>
    </form>
  );
}

/**
 * C11: an operation of a database: the statement it runs (? for each value in SQLite, $1, $2… in PostgreSQL), what each value is,
 * and where each output is in the row it returns.
 */
function AddStatement(props: {
  ws: string;
  integrationId: string;
  engine: 'postgres' | 'sqlite';
  capabilities: readonly CapabilityView[];
  onAdded: () => void;
  onProblem: (p: ApiProblem | undefined) => void;
}) {
  const { client } = useSession();
  const records = props.capabilities.filter((c) => c.family === 'records');
  const [capability, setCapability] = useState(records[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [sql, setSql] = useState('');
  const [params, setParams] = useState('');
  const [outputs, setOutputs] = useState('{}');
  const [maxRows, setMaxRows] = useState('1');
  const chosen = props.capabilities.find((c) => c.id === capability);
  const reads = chosen?.sideEffect === 'none';
  const mark = props.engine === 'postgres' ? '$1, $2…' : '?';
  return (
    <form
      className="stack"
      aria-label="Declare a statement"
      onSubmit={(e) => {
        e.preventDefault();
        void (async () => {
          props.onProblem(undefined);
          let parsedOutputs: unknown;
          try {
            parsedOutputs = JSON.parse(outputs);
          } catch {
            return props.onProblem({ kind: 'rejected', message: 'Outputs are a JSON object, like {"Record id": "/id"}.' });
          }
          const r = await client.putIntegrationOperation(props.ws, props.integrationId, {
            capability,
            label: label.trim(),
            statement: {
              sql: sql.trim(),
              params: params
                .split(',')
                .map((x) => x.trim())
                .filter((x) => x !== ''),
              ...(!reads && Number(maxRows) > 1 ? { maxRows: Number(maxRows) } : {}),
            },
            outputs: parsedOutputs,
          });
          if (!r.ok) return props.onProblem(r.problem);
          setLabel('');
          setSql('');
          props.onAdded();
        })();
      }}
    >
      <div className="ys-grid">
        <div className="ys-wide">
          <Field
            label="What it does"
            hint={
              chosen !== undefined
                ? `Inputs: ${chosen.inputs.map((x) => `{${x.name}}${x.required ? '' : ' (optional)'}`).join(', ')}. Outputs: ${chosen.outputs.join(', ')}.`
                : undefined
            }
          >
            <Select
              value={capability}
              onChange={(e) => setCapability(e.target.value)}
              options={records.map((c) => ({ value: c.id, label: c.title }))}
            />
          </Field>
        </div>
        <Field label="Your name for it">
          <TextField value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} autoComplete="off" />
        </Field>
        {!reads ? (
          <Field label="Most rows one change may touch" hint="XO refuses, and rolls back, a change that would touch more.">
            <TextField value={maxRows} onChange={(e) => setMaxRows(e.target.value)} inputMode="numeric" autoComplete="off" />
          </Field>
        ) : null}
        <div className="ys-wide">
          <Field
            label={reads ? 'The SELECT it runs' : 'The INSERT, UPDATE or DELETE it runs'}
            hint={`${mark} for each value; ${reads ? 'the first row it finds is read' : 'an UPDATE or DELETE says which rows (WHERE); RETURNING gives back what it made'}.`}
          >
            <TextArea value={sql} onChange={(e) => setSql(e.target.value)} rows={3} spellCheck={false} />
          </Field>
        </div>
        <Field label="Its values, in order" hint='Inputs in braces or constants, by commas: {reference}, {name}, json:"active"'>
          <TextField value={params} onChange={(e) => setParams(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Where each output is" hint='Columns of the row it returns: {"Record id": "/id"}; or "succeeded".'>
          <TextArea value={outputs} onChange={(e) => setOutputs(e.target.value)} rows={2} spellCheck={false} />
        </Field>
      </div>
      <div className="row">
        <Button type="submit" variant="secondary" disabled={label.trim() === '' || sql.trim() === ''}>
          Declare statement
        </Button>
      </div>
    </form>
  );
}

/**
 * ADR 0092 — before anything is built: what a goal needs, read from its own words (and, for a clause XO's words cannot read, a
 * checked proposal from the workspace's model), and which of the means here meets each. Nothing is built or connected.
 */
function GoalNeeds(props: { workspaceId: string }) {
  const { client } = useSession();
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [found, setFound] = useState<GoalNeedsView | undefined>();
  const stateWords = (s: string) => (s in STATE_LABEL ? STATE_LABEL[s as CapabilityState] : s);
  const tone = (s: string) => (s in STATE_TONE ? STATE_TONE[s as CapabilityState] : 'neutral');
  return (
    <section className="stack cap-try" aria-labelledby="needs-h">
      <div>
        <h3 id="needs-h">What would a goal need?</h3>
        <p className="muted small">Nothing is built or connected: XO only says what it would need and what it has.</p>
      </div>
      <form
        className="cap-try-form"
        aria-label="What would a goal need"
        onSubmit={(e) => {
          e.preventDefault();
          if (goal.trim().length < 3) return;
          setBusy(true);
          setProblem(undefined);
          void client.goalNeeds(props.workspaceId, goal.trim()).then((r) => {
            setBusy(false);
            if (!r.ok) return setProblem(r.problem);
            setFound(r.value);
          });
        }}
      >
        <Field label="The goal, in your words">
          <TextArea
            value={goal}
            rows={2}
            maxLength={2000}
            placeholder="e.g. Email each member whose payment is late and update their status in the CRM"
            onChange={(e) => setGoal(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" pending={busy} disabled={goal.trim().length < 3}>
          Show what it needs
        </Button>
      </form>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {found !== undefined ? (
        <div className="stack">
          {found.rows !== undefined ? (
            <p className="small">
              It is about your {found.rows.list}
              {found.rows.columns.length > 0
                ? ` (${found.rows.columns.slice(0, 8).join(', ')}${found.rows.columns.length > 8 ? '…' : ''})`
                : ''}
              .
            </p>
          ) : null}
          <ol className="cap-needs" aria-label="What it needs">
            {found.needs.map((n, i) => (
              <li key={`${n.clause}-${i}`}>
                <span>
                  “{n.clause}”{n.byModel ? <span className="small muted"> — read by the model, checked</span> : null}
                </span>
                {n.chosen !== undefined ? (
                  <span className="small">
                    <Badge tone="success">Can do now</Badge> {n.chosen.title}
                    {n.chosen.providerName !== undefined ? ` through ${n.chosen.providerName}` : ''}
                  </span>
                ) : n.candidates[0] !== undefined ? (
                  <span className="small">
                    <Badge tone={tone(n.candidates[0].state)}>{stateWords(n.candidates[0].state)}</Badge> {n.candidates[0].title}
                    {n.candidates[0].gaps.length > 0 ? ` — ${n.candidates[0].gaps.join('; ')}` : ''}
                    {n.alternative !== undefined ? `. Meanwhile: ${n.alternative.title}` : ''}
                  </span>
                ) : (
                  <span className="small">
                    <Badge tone="neutral">Nothing here does this</Badge> {n.proposed ?? ''}
                  </span>
                )}
              </li>
            ))}
          </ol>
          {found.unread.length > 0 ? (
            <p className="small muted">
              Not read as a need: {found.unread.map((u) => `“${u}”`).join(', ')}. Say it another way to include it.
            </p>
          ) : null}
          {found.refused.length > 0 ? (
            <ul className="small muted" aria-label="Proposals not kept">
              {found.refused.map((r) => (
                <li key={r.clause}>
                  “{r.clause}”: the model’s proposal was not kept ({r.why})
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
