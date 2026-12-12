/**
 * ADR 0094 — the organisation's own rules over what XO decides and does. A rule outranks every installed XO's: when it holds
 * for a record, XO does not act on that record (and says which rule, and why); when it cannot be checked for a record, XO does
 * not act either. Managers state and retire rules; everyone can read them.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { PolicyView } from '../platform/wire-applications';
import { Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const KINDS: Readonly<Record<string, string>> = {
  data: 'working with lists',
  documents: 'documents',
  communication: 'sending messages',
  finance: 'moving or recording money',
  people: 'people',
  records: 'changing records in other systems',
  decisions: 'decisions and judgments',
  monitoring: 'watching and reporting',
};

const appliesText = (p: PolicyView, titles: ReadonlyMap<string, string>): string =>
  p.applies.kind === 'any'
    ? 'anything XO decides or does'
    : p.applies.kind === 'family'
      ? (KINDS[p.applies.id ?? ''] ?? p.applies.id ?? '')
      : `“${titles.get(p.applies.id ?? '') ?? p.applies.id}”`;

export function OrganisationRules(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.policies(ws), [client, ws]);
  const caps = useLoad(() => client.capabilities(ws), [client, ws]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const policies = loadedValue(list.state);
  const things = (loadedValue(caps.state)?.capabilities ?? []).filter((c) => c.family !== 'orchestration');
  const titles = new Map(things.map((c) => [c.id, c.title]));
  return (
    <section className="stack" aria-labelledby="rules-h">
      <h3 id="rules-h">Your organisation’s rules</h3>
      <p className="muted small">
        A rule says what XO must not do, for which records, and why. It comes before anything an installed XO decides: a record a rule
        covers is left out and the rule is named. If a rule cannot be checked for a record, XO leaves the record out too.
      </p>
      {policies === undefined ? (
        list.state.phase === 'error' ? (
          <ProblemNotice problem={list.state.problem} onRetry={list.reload} />
        ) : (
          <Skeleton label="Reading your rules" />
        )
      ) : policies.length === 0 ? (
        <p className="muted small">No rule yet.</p>
      ) : (
        <ul className="stack" aria-label="Rules">
          {policies.map((p) => (
            <li key={p.policyId} aria-label={`Rule: ${p.name}`}>
              <strong>{p.name}</strong>: XO does not do {appliesText(p, titles)} when <code>{p.when}</code>, because {p.because}.
              {p.from !== undefined || p.until !== undefined ? (
                <span className="muted small">
                  {' '}
                  In force{p.from !== undefined ? ` from ${p.from}` : ''}
                  {p.until !== undefined ? ` until ${p.until}` : ''}.
                </span>
              ) : null}{' '}
              <span className="muted small">({p.basis})</span>{' '}
              {props.canManage ? (
                <Button
                  variant="quiet"
                  onClick={() => void client.retirePolicy(ws, p.policyId).then((r) => (r.ok ? list.reload() : setProblem(r.problem)))}
                >
                  Retire
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {props.canManage ? (
        <NewRule ws={ws} things={things.map((c) => ({ id: c.id, title: c.title }))} onSaved={list.reload} onProblem={setProblem} />
      ) : (
        <p className="muted small">Someone who manages this workspace sets rules.</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function NewRule(props: {
  ws: string;
  things: readonly { id: string; title: string }[];
  onSaved: () => void;
  onProblem: (p: ApiProblem) => void;
}) {
  const { client } = useSession();
  const [name, setName] = useState('');
  const [scope, setScope] = useState('any');
  const [when, setWhen] = useState('');
  const [because, setBecause] = useState('');
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  const applies =
    scope === 'any'
      ? { kind: 'any' }
      : scope.startsWith('kind:')
        ? { kind: 'family', id: scope.slice(5) }
        : { kind: 'capability', id: scope.slice(6) };
  return (
    <form
      className="stack"
      aria-label="Add a rule"
      onSubmit={(e) => {
        e.preventDefault();
        void client
          .statePolicy(props.ws, {
            name: name.trim(),
            applies,
            when: when.trim(),
            because: because.trim(),
            ...(from !== '' ? { from } : {}),
            ...(until !== '' ? { until } : {}),
          })
          .then((r) => {
            if (!r.ok) return props.onProblem(r.problem);
            setName('');
            setWhen('');
            setBecause('');
            setFrom('');
            setUntil('');
            props.onSaved();
          });
      }}
    >
      <h4>Add a rule</h4>
      <label>
        Its name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
      </label>
      <label>
        XO must not do
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="any">anything</option>
          {Object.entries(KINDS).map(([id, label]) => (
            <option key={id} value={`kind:${id}`}>
              anything about {label}
            </option>
          ))}
          {props.things.map((t) => (
            <option key={t.id} value={`thing:${t.id}`}>
              {t.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        When
        <input value={when} onChange={(e) => setWhen(e.target.value)} placeholder="claims_last_year > 3" maxLength={500} required />
        <span className="muted small">
          Name a column with its words joined by underscores, in lower case. Compare with &gt;, &lt;, ==, and join with &amp;&amp; or ||.
        </span>
      </label>
      <label>
        Because
        <input value={because} onChange={(e) => setBecause(e.target.value)} maxLength={300} required />
      </label>
      <div className="row">
        <label>
          In force from
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          Until
          <input type="date" value={until} onChange={(e) => setUntil(e.target.value)} />
        </label>
      </div>
      <Button variant="primary" type="submit" disabled={name.trim() === '' || when.trim() === '' || because.trim() === ''}>
        Add the rule
      </Button>
    </form>
  );
}
