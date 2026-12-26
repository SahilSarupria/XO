/**
 * ADR 0094 — the expertise installed here: each installed XO, what it decides (from its own rules) and what it judges (with this
 * workspace's model and its knowledge), how many safety rules it brings, and the workflows using it with the version each was
 * approved with. A person can try its decisions over facts they type; when two XOs answer the same question, whether they
 * agree is shown, never settled.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { DecisionTryView, InstalledXoView } from '../platform/wire-applications';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { NextXoVersion } from './NextXoVersion';
import type { WorkspaceRole } from '../platform/wire';

export function InstalledXos(props: { workspaceId: string; role?: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.installedXos(ws), [client, ws]);
  const xos = loadedValue(list.state);
  return (
    <section className="stack" aria-labelledby="xos-h">
      <h3 id="xos-h">Expertise installed here</h3>
      <p className="muted small">
        XOs installed from the Library. What one decides comes from its own rules; what it judges is answered by this workspace’s model with
        the XO’s knowledge. Your organisation’s rules come first, then the XO’s safety rules.
      </p>
      {xos === undefined ? (
        list.state.phase === 'error' ? (
          <ProblemNotice problem={list.state.problem} onRetry={list.reload} />
        ) : (
          <Skeleton label="Reading the installed XOs" />
        )
      ) : xos.length === 0 ? (
        <p className="muted small">No installed XO decides or judges anything yet. Install one from the Library.</p>
      ) : (
        <>
          <ul className="stack" aria-label="Installed XOs">
            {xos.map((x) => (
              <li key={x.name}>
                <InstalledXo x={x} workspaceId={ws} role={props.role} />
              </li>
            ))}
          </ul>
          <TryDecisions ws={ws} xos={xos} />
        </>
      )}
    </section>
  );
}

function InstalledXo(props: { x: InstalledXoView; workspaceId: string; role?: WorkspaceRole | undefined }) {
  const x = props.x;
  const stale = x.workflows.filter((w) => !w.current);
  return (
    <div className="stack" aria-label={`XO: ${x.name}`}>
      <div>
        <strong>{x.name}</strong> <Badge tone="neutral">{x.version}</Badge>{' '}
        <span className="muted small">
          {x.safetyRules === 0 ? 'no safety rules' : x.safetyRules === 1 ? '1 safety rule' : `${x.safetyRules} safety rules`}
        </span>
      </div>
      {x.decisions.length > 0 ? (
        <ul aria-label={`What ${x.name} decides`}>
          {x.decisions.map((d) => (
            <li key={d.decision}>
              Decides: {d.title} <span className="muted small">from {d.facts.map((f) => f.name.replace(/_/g, ' ')).join(', ')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {x.judgments.length > 0 ? (
        <ul aria-label={`What ${x.name} judges`}>
          {x.judgments.map((j) => (
            <li key={j.judgment}>
              Judges with your model: {j.title}{' '}
              <span className="muted small">from {j.facts.map((f) => f.name.replace(/_/g, ' ')).join(', ')}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {x.workflows.length > 0 ? (
        <p className="muted small">
          Used by {x.workflows.map((w) => `“${w.name}”`).join(', ')}
          {stale.length > 0
            ? `. ${stale.map((w) => `“${w.name}” was approved with ${w.approvedWith} and stops before this step until it is designed again`).join('; ')}.`
            : '.'}
        </p>
      ) : null}
      {x.decisions.length > 0 ? (
        <details className="cmp-more">
          <summary>Corrections and its next version</summary>
          <NextXoVersion workspaceId={props.workspaceId} name={x.name} role={props.role} />
        </details>
      ) : null}
    </div>
  );
}

function TryDecisions(props: { ws: string; xos: readonly InstalledXoView[] }) {
  const { client } = useSession();
  const all = props.xos.flatMap((x) => x.decisions.map((d) => ({ ...d, xo: x.name })));
  const [chosen, setChosen] = useState<readonly string[]>(all.length > 0 ? [all[0]!.decision] : []);
  const [facts, setFacts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<DecisionTryView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (all.length === 0) return null;
  const needed = [
    ...new Map(
      all
        .filter((d) => chosen.includes(d.decision))
        .flatMap((d) => d.facts)
        .map((f) => [f.name, f]),
    ).values(),
  ];
  return (
    <form
      className="stack"
      aria-label="Try a decision"
      onSubmit={(e) => {
        e.preventDefault();
        setProblem(undefined);
        void client.tryDecisions(props.ws, chosen, facts).then((r) => (r.ok ? setResult(r.value) : setProblem(r.problem)));
      }}
    >
      <h4>Try a decision</h4>
      <fieldset>
        <legend className="small">Ask</legend>
        {all.map((d) => (
          <label key={d.decision} className="row">
            <input
              type="checkbox"
              checked={chosen.includes(d.decision)}
              onChange={(e) => setChosen(e.target.checked ? [...chosen, d.decision] : chosen.filter((c) => c !== d.decision))}
            />
            {d.xo}: {d.title}
          </label>
        ))}
      </fieldset>
      {needed.map((f) => (
        <label key={f.name}>
          {f.name.replace(/_/g, ' ')} <span className="muted small">{f.description}</span>
          <input
            value={facts[f.name] ?? ''}
            inputMode={f.type === 'number' ? 'decimal' : 'text'}
            onChange={(e) => setFacts({ ...facts, [f.name]: e.target.value })}
          />
        </label>
      ))}
      <Button variant="primary" type="submit" disabled={chosen.length === 0}>
        Ask
      </Button>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {result !== undefined ? (
        <div role="status" className="stack" aria-label="What they answered">
          {result.results.map((r) => (
            <div key={r.decision}>
              <strong>
                {r.package} {r.version}
              </strong>
              :{' '}
              {r.withheld !== undefined
                ? r.withheld
                : Object.entries(r.answer)
                    .filter(([k]) => k !== 'Decided by')
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(' · ')}
              {r.answer['Decided by'] !== undefined && r.withheld === undefined ? (
                <span className="muted small"> ({r.answer['Decided by']})</span>
              ) : null}
            </div>
          ))}
          {result.agreement.map((a) => (
            <p key={a.answer} className={a.agree ? 'muted small' : 'small'}>
              {a.agree
                ? `They agree on “${a.answer}”.`
                : `They disagree on “${a.answer}” (${Object.entries(a.values)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(', ')}): a workflow leaves such a record for a person.`}
            </p>
          ))}
        </div>
      ) : null}
    </form>
  );
}
