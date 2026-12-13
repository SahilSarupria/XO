/**
 * ADR 0092 — what XO can do for this workspace, and the systems a manager declares so it can do more. Each capability says its
 * state here (can do now, declared but not checked, needs something connected, not possible here) and why. An integration's
 * address and key are sealed when it is declared and never shown again; each of its operations is checked before XO uses it:
 * a read by one live call with a sample, a change by confirming the exact request XO would send (nothing is sent).
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { GoalNeedsView } from '../platform/wire-business';
import type { CapabilityState, CapabilityView, CheckOutcome, IntegrationView } from '../platform/wire-capabilities';
import { Applications } from './Applications';
import { XoProposals } from './XoProposals';
import { InstalledXos } from './InstalledXos';
import { Field, TextArea } from './kit';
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

export function Capabilities(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const caps = useLoad(() => client.capabilities(ws), [client, ws]);
  const list = useLoad(() => client.integrations(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [show, setShow] = useState<CapabilityState | 'all'>('all');
  const view = loadedValue(caps.state);
  const integrations = loadedValue(list.state) ?? [];
  const reload = () => {
    caps.reload();
    list.reload();
  };
  const shown = (view?.capabilities ?? []).filter((c) => show === 'all' || c.state === show);
  const families = [...new Set(shown.map((c) => c.family))];
  return (
    <section className="stack" aria-labelledby="cap-h">
      <InstalledXos workspaceId={ws} />
      <XoProposals workspaceId={ws} />
      <GoalNeeds workspaceId={ws} />
      <h3 id="cap-h">What XO can do here</h3>
      <p className="muted small">
        XO plans a goal from these: it works out what the goal needs first, then which of them can do it. Anything that changes another
        system is approved by a person, every run, before it happens.
      </p>
      {view === undefined ? (
        caps.state.phase === 'error' ? (
          <ProblemNotice problem={caps.state.problem} onRetry={caps.reload} />
        ) : (
          <Skeleton label="Reading what XO can do" />
        )
      ) : (
        <>
          <div className="row" role="group" aria-label="Show">
            {(['all', 'authorized', 'unverified', 'available', 'unavailable'] as const).map((s) => (
              <Button key={s} variant={show === s ? 'secondary' : 'quiet'} onClick={() => setShow(s)}>
                {s === 'all' ? `All (${view.capabilities.length})` : `${STATE_LABEL[s]} (${view.counts[s]})`}
              </Button>
            ))}
          </div>
          {families.map((f) => (
            <div key={f} className="stack">
              <h4>{FAMILY_LABEL[f] ?? f}</h4>
              <ul className="stack" aria-label={FAMILY_LABEL[f] ?? f}>
                {shown
                  .filter((c) => c.family === f)
                  .map((c) => (
                    <li key={c.id}>
                      <Capability c={c} />
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </>
      )}

      <h3 id="int-h">Integrations</h3>
      <p className="muted small">
        Another system XO may use: its address, its key, and for each thing it does, the request XO sends. XO keeps the address and key
        sealed and checks each operation before using it.
      </p>
      {integrations.length === 0 ? <p className="muted small">No integration yet.</p> : null}
      <ul className="stack" aria-label="Integrations">
        {integrations.map((i) => (
          <li key={i.integrationId} className="stack">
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
      {props.canManage ? (
        <Declare ws={ws} onAdded={reload} onProblem={setProblem} />
      ) : (
        <p className="muted small">Someone who manages this workspace declares integrations.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <Applications workspaceId={ws} canManage={props.canManage} onChange={reload} />
    </section>
  );
}

function Capability(props: { c: CapabilityView }) {
  const c = props.c;
  return (
    <div aria-label={`Capability: ${c.title}`}>
      <strong>{c.title}</strong> <Badge tone={STATE_TONE[c.state]}>{STATE_LABEL[c.state]}</Badge>{' '}
      {c.sideEffect !== 'none' ? (
        <span className="muted small">
          {c.sideEffect === 'irreversible' ? 'cannot be undone' : 'changes something'} · approved every run
        </span>
      ) : null}
      {c.best !== undefined ? (
        <p className="muted small">
          {c.best.providerName}: {c.best.why}
        </p>
      ) : null}
    </div>
  );
}

function Declare(props: { ws: string; onAdded: () => void; onProblem: (p: ApiProblem | undefined) => void }) {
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
      <label className="stack">
        <span>Name people will use</span>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
      </label>
      <label className="stack">
        <span>What kind of system</span>
        <select value={system} onChange={(e) => setSystem(e.target.value)}>
          {SYSTEMS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className="stack">
        <span>Its https address (the paths go under it)</span>
        <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" placeholder="https://" />
      </label>
      <label className="stack">
        <span>How its key is sent</span>
        <select value={auth} onChange={(e) => setAuth(e.target.value as 'bearer' | 'header' | 'none')}>
          <option value="bearer">Authorization: Bearer</option>
          <option value="header">A header of its own</option>
          <option value="none">No key</option>
        </select>
      </label>
      {auth === 'header' ? (
        <label className="stack">
          <span>Header name</span>
          <input value={header} onChange={(e) => setHeader(e.target.value)} />
        </label>
      ) : null}
      {auth !== 'none' ? (
        <label className="stack">
          <span>Key (kept sealed, never shown again)</span>
          <input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" />
        </label>
      ) : null}
      <div className="row">
        <Button
          type="submit"
          variant="secondary"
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
    <div aria-label={`Integration: ${i.name}`}>
      <strong>{i.name}</strong>{' '}
      <span className="muted small">
        {i.system} · {i.host}
      </span>{' '}
      {props.canManage ? (
        <Button
          variant="quiet"
          onClick={() =>
            void (async () => {
              const r = await client.removeIntegration(props.ws, i.integrationId);
              if (!r.ok) return props.onProblem(r.problem);
              props.onChange();
            })()
          }
        >
          Remove {i.name}
        </Button>
      ) : null}
      {i.operations.length === 0 ? <p className="muted small">No operations declared yet.</p> : null}
      <ul className="stack" aria-label={`Operations of ${i.name}`}>
        {i.operations.map((o) => (
          <li key={o.operationId}>
            <span>
              {o.label}{' '}
              <span className="muted small">
                ({titleOf(o.capability)} · {o.method} {o.path})
              </span>{' '}
              <Badge tone={o.checked !== undefined ? 'success' : 'warning'}>{o.checked !== undefined ? 'Checked' : 'Not checked'}</Badge>
            </span>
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
      {props.canManage ? (
        <AddOperation
          ws={props.ws}
          integrationId={i.integrationId}
          capabilities={props.capabilities}
          onAdded={props.onChange}
          onProblem={props.onProblem}
        />
      ) : null}
    </div>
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
      className="stack"
      aria-label="Check this operation"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {props.inputs.map((inp) => (
        <label key={inp.name} className="stack">
          <span>
            Sample {inp.name}
            {inp.required ? '' : ' (optional)'}
          </span>
          <input value={sample[inp.name] ?? ''} onChange={(e) => setSample({ ...sample, [inp.name]: e.target.value })} />
        </label>
      ))}
      <div className="row">
        <Button type="submit" variant="secondary">
          Check
        </Button>
      </div>
      {outcome !== undefined && !outcome.verified ? (
        <div className="stack" aria-label="The request XO would send">
          <p className="small">{outcome.why}</p>
          <pre className="small">{outcome.request}</pre>
          <Button variant="primary" onClick={() => void send(outcome.digest)}>
            This is the request the system expects
          </Button>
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
      <label className="stack">
        <span>What it does</span>
        <select value={capability} onChange={(e) => setCapability(e.target.value)}>
          {external.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>
      </label>
      {chosen !== undefined ? (
        <p className="muted small">
          Inputs: {chosen.inputs.map((x) => `{${x.name}}${x.required ? '' : ' (optional)'}`).join(', ')}. Outputs:{' '}
          {chosen.outputs.join(', ')}.
        </p>
      ) : null}
      <label className="stack">
        <span>Your name for it</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />
      </label>
      <label className="stack">
        <span>Path ({reads ? 'GET' : 'POST'})</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} />
      </label>
      <label className="stack">
        <span>{reads ? 'Query fields' : 'Body fields'} (JSON, inputs in braces)</span>
        <textarea value={fields} onChange={(e) => setFields(e.target.value)} rows={3} />
      </label>
      <label className="stack">
        <span>Where each output is in the answer (JSON pointers)</span>
        <textarea value={outputs} onChange={(e) => setOutputs(e.target.value)} rows={3} />
      </label>
      <div className="row">
        <Button type="submit" variant="quiet" disabled={label.trim() === '' || !path.startsWith('/')}>
          Declare operation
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
    <section className="stack" aria-labelledby="needs-h">
      <h3 id="needs-h">What would a goal need?</h3>
      <form
        className="stack"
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
        <Field label="The goal, in your words" hint="Nothing is built or connected: XO only says what it would need and what it has.">
          <TextArea value={goal} rows={2} maxLength={2000} onChange={(e) => setGoal(e.target.value)} />
        </Field>
        <div className="row">
          <Button type="submit" pending={busy} disabled={goal.trim().length < 3}>
            Show what it needs
          </Button>
        </div>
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
          <ol className="stack" aria-label="What it needs">
            {found.needs.map((n, i) => (
              <li key={`${n.clause}-${i}`} className="stack">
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
