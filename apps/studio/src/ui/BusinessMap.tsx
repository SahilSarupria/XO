/**
 * G-5 — "Your business": what XO read about how the work runs (the processes in the workspace's documents, who does each step,
 * what each touches and how often), the automation candidates ranked from them with their reasons, and what was not looked at.
 * A candidate is a question for a person: making it a workflow goes through the one compose path and lands as a draft workflow;
 * a decisions candidate is tried in shadow first (each record decided by reviewed rules, nothing done with it).
 */
import { useState } from 'react';
import type { WorkspaceRole } from '../platform/wire';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { CandidateView, DecisionRunView, ProcessView } from '../platform/wire-business';
import { Banner, CountSummary, DataTable, Disclosure, Field, Select, type Column } from './kit';
import { Badge, Button, EmptyState, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { RuleReadings } from './RuleReadings';
import { useSession } from './session';

const RISK_TONE = { low: 'success', medium: 'warning', high: 'danger' } as const;
const RISK_WORDS = { low: 'Low risk', medium: 'Some risk', high: 'High risk' } as const;
const DECISION_WORDS: Readonly<Record<string, string>> = {
  approve: 'Approved',
  deny: 'Refused',
  escalate: 'To a person',
  decided: 'Decided',
};
const perDay = (n: number | null, basis: string) =>
  n === null ? `How often is not known (${basis}).` : `About ${n < 1 ? n.toFixed(1) : Math.round(n)} a day (${basis}).`;

export function BusinessMap(props: {
  workspaceId: string;
  role?: WorkspaceRole | undefined;
  onOpenWorkflow: (workflowId: string) => void;
}) {
  const { client } = useSession();
  const map = useLoad(() => client.businessMap(props.workspaceId), [props.workspaceId]);
  const m = loadedValue(map.state);
  const canAuthor = can(props.role, 'author');
  return (
    <div className="stack business-map">
      <header className="stack">
        <h2>Your business</h2>
        <p className="muted">
          What XO read about how your work runs, from your documents and connections. Each idea below is a question for you: nothing runs
          until you make it a workflow and set it up.
        </p>
      </header>
      {map.state.phase === 'loading' ? <Skeleton label="Reading how your work runs" rows={4} /> : null}
      {map.state.phase === 'error' ? <ProblemNotice problem={map.state.problem} onRetry={map.reload} /> : null}
      {m !== undefined && m.processes.length === 0 ? (
        <EmptyState title="XO has not read a process yet">
          <p>
            Add a procedure, a manual or a checklist under Sources, Documents and rules. XO reads its steps, who does them and what they
            touch, and suggests what could run by itself.
          </p>
        </EmptyState>
      ) : null}
      {m !== undefined && m.candidates.length > 0 ? (
        <section className="stack" aria-labelledby="bm-cand">
          <h3 id="bm-cand">What could run by itself</h3>
          <p className="small muted">Ranked by how often it happens and how much of it XO understood; the riskier ones lower.</p>
          <ol className="bm-candidates">
            {m.candidates.map((c) => (
              <CandidateCard
                key={c.candidateId}
                workspaceId={props.workspaceId}
                c={c}
                process={m.processes.find((p) => p.processId === c.processId)}
                canAuthor={canAuthor}
                onOpenWorkflow={props.onOpenWorkflow}
              />
            ))}
          </ol>
        </section>
      ) : null}
      {m !== undefined && m.processes.length > 0 ? (
        <section className="stack" aria-labelledby="bm-proc">
          <h3 id="bm-proc">How your work runs</h3>
          {m.processes.map((p) => (
            <ProcessCard key={p.processId} p={p} />
          ))}
        </section>
      ) : null}
      {m !== undefined && (m.unplaced.length > 0 || m.notScanned.length > 0) ? (
        <section className="stack" aria-labelledby="bm-not">
          <h3 id="bm-not">Not looked at yet</h3>
          {m.unplaced.length > 0 ? (
            <>
              <p className="small muted">Records in your connections no process mentions:</p>
              <ul>
                {m.unplaced.map((u) => (
                  <li key={`${u.connectionId}:${u.proposalId}`}>{u.label}</li>
                ))}
              </ul>
            </>
          ) : null}
          {m.notScanned.length > 0 ? (
            <>
              <p className="small muted">What XO did not read, and why:</p>
              <ul>
                {m.notScanned.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      ) : null}
      <RuleReadings workspaceId={props.workspaceId} role={props.role} onChanged={map.reload} />
    </div>
  );
}

function CandidateCard(props: {
  workspaceId: string;
  c: CandidateView;
  process: ProcessView | undefined;
  canAuthor: boolean;
  onOpenWorkflow: (workflowId: string) => void;
}) {
  const { client } = useSession();
  const c = props.c;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [question, setQuestion] = useState<string | undefined>(undefined);
  const [run, setRun] = useState<DecisionRunView | undefined>(undefined);
  const [columns, setColumns] = useState<Record<string, string | null>>(() =>
    Object.fromEntries((c.decisions?.columns ?? []).map((x) => [x.input, x.column])),
  );
  const table = props.process?.touches.find(
    (t) => t.connectionId === c.decisions?.table?.connectionId && t.proposalId === c.decisions?.table?.proposalId,
  );
  const compose = async () => {
    setBusy(true);
    setProblem(undefined);
    setQuestion(undefined);
    const r = await client.composeCandidate(props.workspaceId, c.candidateId, c.kind === 'decisions' ? columns : undefined);
    if (!r.ok) {
      setBusy(false);
      return setProblem(r.problem);
    }
    if (r.value.kind === 'decisions') {
      setBusy(false);
      return setRun(r.value.run);
    }
    if (r.value.kind === 'question') {
      setBusy(false);
      return setQuestion(r.value.question);
    }
    const w = await client.workflowFromDefinition(props.workspaceId, r.value.definitionId, c.title.slice(0, 120));
    setBusy(false);
    if (!w.ok) return setProblem(w.problem);
    if (w.value === null) return setQuestion('XO composed it, but could not make it a workflow. Try again from the chat on Home.');
    props.onOpenWorkflow(w.value.workflowId);
  };
  return (
    <li className="bm-candidate stack" aria-label={c.title}>
      <div className="row bm-candidate-head">
        <span className="bm-rank" aria-label={`Rank ${c.rank}`}>
          {c.rank}
        </span>
        <strong>{c.title}</strong>
        <Badge tone="neutral">{c.kind === 'decisions' ? 'Decisions on a table' : 'Workflow'}</Badge>
        <Badge tone={RISK_TONE[c.risk.level]}>{RISK_WORDS[c.risk.level]}</Badge>
      </div>
      <p className="small">{perDay(c.actions.perDay, c.actions.basis)}</p>
      <p className="small muted">{c.goal}</p>
      {c.risk.reasons.length > 0 ? (
        <Disclosure summary="Why this risk">
          <ul>
            {c.risk.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {!c.composable ? (
        <div className="stack">
          <p className="small">Before it can be built:</p>
          <ul className="small">
            {c.blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {c.composable && c.kind === 'decisions' && c.decisions !== undefined && props.canAuthor ? (
        <form
          className="stack"
          aria-label={`Try ${c.title} in shadow`}
          onSubmit={(e) => {
            e.preventDefault();
            void compose();
          }}
        >
          <p className="small">
            Which column of {c.decisions.table?.label ?? 'the table'} gives each fact the rules read. XO suggested these from the headers; a
            fact with no column sends the record to a person.
          </p>
          {c.decisions.columns.map((col) => (
            <Field key={col.input} label={col.input.replace(/_/g, ' ')}>
              <Select
                value={columns[col.input] ?? ''}
                onChange={(e) => setColumns((prev) => ({ ...prev, [col.input]: e.target.value === '' ? null : e.target.value }))}
                options={[
                  { value: '', label: 'No column' },
                  ...(table?.columns ?? (col.column !== null ? [col.column] : [])).map((h) => ({ value: h, label: h })),
                ]}
              />
            </Field>
          ))}
          <div className="row">
            <Button type="submit" variant="primary" pending={busy}>
              Decide each record, in shadow
            </Button>
          </div>
        </form>
      ) : null}
      {c.composable && c.kind === 'workflow' && props.canAuthor ? (
        <div className="row">
          <Button variant="primary" pending={busy} onClick={() => void compose()}>
            Make this a workflow
          </Button>
          <span className="small muted">It becomes a draft you set up and preview before anything runs.</span>
        </div>
      ) : null}
      {question !== undefined ? <Banner tone="attention" title={question} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {run !== undefined ? <DecisionRunResult run={run} /> : null}
    </li>
  );
}

type Decision = DecisionRunView['decisions'][number];

/** A shadow decision run: what the rules would decide for each record, by which rules, or why a person would decide it. */
export function DecisionRunResult(props: { run: DecisionRunView }) {
  const r = props.run;
  const columns: readonly Column<Decision>[] = [
    { id: 'row', header: 'Row', cell: (d) => String(d.row), sortValue: (d) => d.row },
    {
      id: 'decision',
      header: 'Decision',
      primary: true,
      cell: (d) => DECISION_WORDS[d.decision] ?? d.decision,
      sortValue: (d) => d.decision,
    },
    { id: 'target', header: 'To', cell: (d) => d.target ?? '—' },
    {
      id: 'why',
      header: 'Why',
      cell: (d) =>
        d.missing.length > 0 ? `${d.reason ?? ''} (${d.missing.map((x) => x.replace(/_/g, ' ')).join(', ')})` : (d.reason ?? '—'),
    },
    { id: 'rules', header: 'Rules', cell: (d) => <span className="small muted">{d.rules.join(', ') || '—'}</span> },
  ];
  return (
    <section className="stack" aria-label="Decision run">
      <Banner tone="info" title={`Decided ${r.rows === 1 ? '1 record' : `${r.rows} records`} of ${r.table}, in shadow`}>
        Nothing was done with these decisions: they show what the reviewed rules would decide.
      </Banner>
      <CountSummary
        counts={Object.entries(r.byDecision).map(([k, n]) => ({
          n,
          one: (DECISION_WORDS[k] ?? k).toLowerCase(),
          many: (DECISION_WORDS[k] ?? k).toLowerCase(),
          status: k === 'escalate' ? ('attention' as const) : k === 'deny' ? ('failed' as const) : ('done' as const),
        }))}
      />
      <DataTable caption={`What the rules decide for ${r.table}`} columns={columns} rows={r.decisions} rowKey={(d) => String(d.row)} />
    </section>
  );
}

function ProcessCard(props: { p: ProcessView }) {
  const p = props.p;
  const understood = p.steps.filter((s) => s.understood).length;
  return (
    <Disclosure summary={`${p.title} — ${understood} of ${p.steps.length} steps understood`}>
      <div className="stack">
        <p className="small">{p.howOften}</p>
        {p.people.length > 0 ? <p className="small">People: {p.people.join(', ')}</p> : null}
        <ol className="bm-steps" aria-label={`Steps of ${p.title}`}>
          {p.steps.map((s, i) => (
            <li key={`${s.capabilityId}-${i}`}>
              <span>{s.name}</span> {s.understood ? null : <Badge tone="warning">Not understood</Badge>}
              <span className="small muted">
                {s.who !== null ? ` · ${s.who.role}` : ''}
                {s.effect !== '' ? ` · ${s.effect.replace(/_/g, ' ')}` : ''}
                {s.section.length > 0 ? ` · ${s.section.join(' › ')}` : ''}
                {s.pages.length > 0 ? ` · page ${s.pages.join(', ')}` : ''}
              </span>
            </li>
          ))}
        </ol>
        {p.touches.length > 0 ? (
          <div className="stack">
            <p className="small">What it touches:</p>
            <ul className="small">
              {p.touches.map((t) => (
                <li key={`${t.connectionId}:${t.proposalId}`}>
                  {t.label}
                  {t.items !== null ? ` — ${t.items} ${t.itemNoun ?? 'items'}` : ''}
                  {t.cadence !== null ? `, about ${Math.round(t.cadence.perDay * 10) / 10} a day` : ''}
                  {t.sharedWords.length > 0 ? <span className="muted"> (shares: {t.sharedWords.slice(0, 6).join(', ')})</span> : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {p.rules !== undefined ? (
          <p className="small">Decided by reviewed rules that read: {p.rules.inputs.map((x) => x.replace(/_/g, ' ')).join(', ')}.</p>
        ) : null}
      </div>
    </Disclosure>
  );
}
