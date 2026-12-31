/**
 * C10 — a system described by an OpenAPI document. XO reads the document and proposes each operation as one of its own contracts,
 * or says why none fits. A manager takes the operations they want; they become an ordinary integration, and each is still checked
 * under Integrations before XO uses it. Nothing is kept from the document until the manager adds the integration.
 */
import { useState } from 'react';
import { textOf } from '../domain/fileText';
import type { ApiProblem } from '../platform/client';
import type { OpenApiOperationView, OpenApiProposalsView } from '../platform/wire-capabilities';
import { Checkbox, Field, TextArea, TextField } from './kit';
import { Badge, Button, ProblemNotice } from './primitives';
import { useSession } from './session';

const MAX_BYTES = 2_000_000;
const AUTH_WORDS: Readonly<Record<OpenApiProposalsView['auth'], string>> = {
  bearer: 'a token sent as a bearer credential',
  header: 'a key sent in a header',
  oauth2: 'OAuth (XO asks for a token with the client id you give)',
  none: 'no sign-in',
};

export function OpenApiImport(props: { workspaceId: string; onAdded: () => void }) {
  const { client } = useSession();
  const [document, setDocument] = useState('');
  const [read, setRead] = useState<OpenApiProposalsView | undefined>();
  const [take, setTake] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [added, setAdded] = useState<string | undefined>();
  const tooBig = new Blob([document]).size > MAX_BYTES;

  async function readDocument() {
    setBusy(true);
    setProblem(undefined);
    setAdded(undefined);
    const r = await client.openApiProposals(props.workspaceId, document);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setRead(r.value);
    setName(r.value.title);
    // everything XO can take is chosen to begin with; the manager unticks what they do not want
    setTake(new Set(r.value.operations.filter((o) => o.takeable).map((o) => o.key)));
  }

  async function addIntegration() {
    if (read === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.importOpenApi(props.workspaceId, {
      document,
      take: [...take],
      ...(name.trim() !== '' ? { name: name.trim() } : {}),
      ...(read.auth === 'oauth2' ? { clientId: clientId.trim() } : {}),
      ...((read.auth === 'bearer' || read.auth === 'header') && key !== '' ? { key } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setAdded(
      `${r.value.name} is added with ${take.size} ${take.size === 1 ? 'operation' : 'operations'}. Check each under Integrations before XO uses it.`,
    );
    setRead(undefined);
    setDocument('');
    setKey('');
    props.onAdded();
  }

  const takeable = read?.operations.filter((o) => o.takeable) ?? [];
  const ready = read !== undefined && take.size > 0 && (read.auth !== 'oauth2' || clientId.trim() !== '');

  return (
    <div className="stack">
      <p className="muted small">
        Paste or choose the system’s OpenAPI document (JSON or YAML, at most 2 MB). XO proposes each operation as something it knows how to
        do, or says why it cannot; you choose which to add.
      </p>
      {added !== undefined ? (
        <p className="notice notice-success" role="status">
          {added}
        </p>
      ) : null}
      {read === undefined ? (
        <form
          className="stack"
          aria-label="OpenAPI document"
          onSubmit={(e) => {
            e.preventDefault();
            if (document.trim() !== '' && !tooBig) void readDocument();
          }}
        >
          <Field label="The document" error={tooBig ? 'The document is larger than 2 MB.' : undefined}>
            <TextArea rows={8} value={document} spellCheck={false} onChange={(e) => setDocument(e.target.value)} />
          </Field>
          <Field label="Or choose a file" optional>
            <input
              type="file"
              accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f !== undefined) setDocument(await textOf(f));
              }}
            />
          </Field>
          <div className="row">
            <Button type="submit" variant="primary" disabled={document.trim() === '' || tooBig || busy} pending={busy}>
              Read the document
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="stack"
          aria-label="What to add from the document"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready) void addIntegration();
          }}
        >
          <p className="small">
            <strong>{read.title}</strong> at {read.url}, signed in with {AUTH_WORDS[read.auth]}
            {read.auth === 'header' && read.header !== undefined ? ` (${read.header})` : ''}.
          </p>
          <p className="small muted">
            {takeable.length} of {read.operations.length} {read.operations.length === 1 ? 'operation' : 'operations'} can be added as they
            are.
          </p>
          <fieldset className="k-fieldset">
            <legend className="k-label">Operations</legend>
            <ul className="ys-list" aria-label="Operations in the document">
              {read.operations.map((o) => (
                <li key={o.key}>
                  <Operation
                    o={o}
                    checked={take.has(o.key)}
                    onChange={(on) =>
                      setTake((t) => {
                        const next = new Set(t);
                        if (on) next.add(o.key);
                        else next.delete(o.key);
                        return next;
                      })
                    }
                  />
                </li>
              ))}
            </ul>
          </fieldset>
          <Field label="Name in XO">
            <TextField value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </Field>
          {read.auth === 'oauth2' ? (
            <Field label="Client id" hint="The client id this system gave you for XO.">
              <TextField value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </Field>
          ) : null}
          {read.auth === 'bearer' || read.auth === 'header' ? (
            <Field label={read.auth === 'header' ? 'Key' : 'Token'} optional hint="Kept encrypted; XO never shows it again.">
              <TextField type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
            </Field>
          ) : null}
          <div className="row">
            <Button type="submit" variant="primary" disabled={!ready || busy} pending={busy}>
              Add the integration
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setRead(undefined);
                setProblem(undefined);
              }}
              disabled={busy}
            >
              Use another document
            </Button>
          </div>
        </form>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function Operation(props: { o: OpenApiOperationView; checked: boolean; onChange: (on: boolean) => void }) {
  const o = props.o;
  return (
    <div className="stack">
      <Checkbox
        label={`${o.key}${o.summary !== '' ? `: ${o.summary}` : ''}`}
        checked={props.checked}
        disabled={!o.takeable}
        onChange={(on) => props.onChange(on)}
      />
      <span className="small muted">
        {o.contract !== undefined ? <Badge tone="neutral">{o.contract}</Badge> : null} {o.why}
        {o.missing.length > 0 ? ` Missing: ${o.missing.join(', ')}.` : ''}
      </span>
    </div>
  );
}
