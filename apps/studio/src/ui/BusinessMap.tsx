/**
 * G-5 — "Your business": what XO read about how the work runs (the processes in the workspace's documents, who does each step,
 * what each touches and how often), the automation ideas ranked from them with their reasons, and what was not looked at.
 * An idea is a question for a person: making it a workflow goes through the one compose path and lands as a draft workflow;
 * a decisions idea is tried in shadow first (each record decided by reviewed rules, nothing done with it).
 */
import { useState } from 'react';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { CandidateView, DecisionRunView, ProcessView } from '../platform/wire-business';
import { Banner, CountSummary, DataTable, Disclosure, Field, Select, type Column } from './kit';
import { Badge, Button, EmptyState, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const RISK_TONE = { low: 'success', medium: 'warning', high: 'danger' } as const;
const RISK_WORDS = { low: 'Low risk', medium: 'Some risk', high: 'High risk' } as const;
const DECISION_WORDS: Readonly<Record<string, string>> = {
  approve: 'Approved',
  deny: 'Refused',
  escalate: 'To a person',
  decided: 'Decided',
};
const EFFECT_WORDS: Readonly<Record<string, string>> = {
  read: 'only reads',
  human: 'a person does it',
  write: 'changes a record',
  irreversible: 'cannot be undone',
  none: '',
  unknown: 'effect not known',
};
const STEPS_SHOWN = 6;
const WHO: Readonly<Record<string, string>> = { human: 'a person', person: 'a person', system: 'XO', xo: 'XO' };
/** K16: why a list or kind of documents is linked: the process's words that name it, and who said they mean it. */
const namedBy = (words: readonly string[], from: string): string => {
  const said = words.map((w) => `“${w}”`).join(', ');
  return from === 'confirmed'
    ? `your word ${said}, as a person confirmed`
    : from === 'learned'
      ? `your word ${said}, learned from an approved workflow`
      : from === 'guessed'
        ? `${said}, as XO guessed; confirm it under How XO sees your business`
        : `${said}, from its file name`;
};

const howOften = (n: number | null) =>
  n === null ? 'How often: not known' : n < 1 ? `About ${Math.max(1, Math.round(n * 7))} a week` : `About ${Math.round(n)} a day`;
const sentence = (s: string) => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));

export function BusinessMap(props: {
  workspaceId: string;
  role?: WorkspaceRole | undefined;
  onOpenWorkflow: (workflowId: string) => void;
  /** Where the rules XO read from documents are reviewed (Sources, Rules). */
  onOpenRules?: (() => void) | undefined;
}) {
  const { client } = useSession();
  const map = useLoad(() => client.businessMap(props.workspaceId), [props.workspaceId]);
  const readings = useLoad(() => client.ruleReadings(props.workspaceId), [props.workspaceId]);
  const m = loadedValue(map.state);
  const rulesWaiting = (loadedValue(readings.state) ?? []).reduce((n, r) => n + (r.open ?? 0), 0);
  const canAuthor = can(props.role, 'author');
  const steps = m?.processes.flatMap((p) => p.steps) ?? [];
  const ready = m?.candidates.filter((c) => c.composable).length ?? 0;
  return (
    <div className="bm">
      <header className="bm-head">
        <h2>Your business</h2>
        <p className="muted">
          How your work runs, as XO read it from your documents and connections, and what of it could run by itself. Each idea is a question
          for you: nothing runs until you make it a workflow and set it up.
        </p>
      </header>
      {map.state.phase === 'loading' ? <Skeleton label="Reading how your work runs" rows={4} /> : null}
      {map.state.phase === 'error' ? <ProblemNotice problem={map.state.problem} onRetry={map.reload} /> : null}
      {m !== undefined && m.processes.length === 0 ? (
        <EmptyState title="XO has not read a process yet">
          <p>
            Add a procedure, a manual or a checklist under Sources, then analyse it. XO reads its steps, who does them and what they touch,
            and suggests what could run by itself.
          </p>
        </EmptyState>
      ) : null}
      {m !== undefined && m.processes.length > 0 ? (
        <dl className="bm-stats" aria-label="At a glance">
          <div>
            <dt>Processes read</dt>
            <dd>{m.processes.length}</dd>
          </div>
          <div>
            <dt>Steps understood</dt>
            <dd>
              {steps.filter((s) => s.understood).length}
              <span className="bm-stat-of"> of {steps.length}</span>
            </dd>
          </div>
          <div>
            <dt>Ready to build</dt>
            <dd>
              {ready}
              <span className="bm-stat-of"> of {m.candidates.length}</span>
            </dd>
          </div>
          <div data-attention={rulesWaiting > 0 || undefined}>
            <dt>Rule sentences waiting for you</dt>
            <dd>
              {rulesWaiting === 0 ? <span className="bm-stat-none">None</span> : rulesWaiting}
              {rulesWaiting > 0 && props.onOpenRules !== undefined ? (
                <button type="button" className="k-link bm-stat-link" onClick={props.onOpenRules}>
                  Review
                </button>
              ) : null}
            </dd>
          </div>
        </dl>
      ) : null}
      {m !== undefined && m.candidates.length > 0 ? (
        <section className="bm-section" aria-labelledby="bm-cand">
          <div className="bm-section-head">
            <h3 id="bm-cand">What could run by itself</h3>
            <span className="small muted">Most frequent and best understood first; riskier ones lower.</span>
          </div>
          <ol className="bm-ideas">
            {m.candidates.map((c) => (
              <IdeaCard
                key={c.candidateId}
                workspaceId={props.workspaceId}
                c={c}
                process={m.processes.find((p) => p.processId === c.processId)}
                canAuthor={canAuthor}
                onOpenWorkflow={props.onOpenWorkflow}
                onOpenRules={props.onOpenRules}
              />
            ))}
          </ol>
        </section>
      ) : null}
      {m !== undefined && m.processes.length > 0 ? (
        <section className="bm-section" aria-labelledby="bm-proc">
          <div className="bm-section-head">
            <h3 id="bm-proc">How your work runs</h3>
          </div>
          {m.processes.map((p) => (
            <ProcessCard key={p.processId} p={p} />
          ))}
        </section>
      ) : null}
      {m !== undefined && (m.unplaced.length > 0 || m.notScanned.length > 0) ? (
        <aside className="bm-footnote" aria-labelledby="bm-not">
          <h3 id="bm-not">Not looked at yet</h3>
          <ul>
            {m.unplaced.map((u) => (
              <li key={`${u.connectionId}:${u.proposalId}`}>{u.label}: no process mentions it.</li>
            ))}
            {m.notScanned.map((n) => (
              <li key={n}>{sentence(n)}.</li>
            ))}
          </ul>
        </aside>
      ) : null}
    </div>
  );
}

function IdeaCard(props: {
  workspaceId: string;
  c: CandidateView;
  process: ProcessView | undefined;
  canAuthor: boolean;
  onOpenWorkflow: (workflowId: string) => void;
  onOpenRules?: (() => void) | undefined;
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
  const tryable = c.composable && c.kind === 'decisions' && c.decisions !== undefined && props.canAuthor;
  return (
    <li className="bm-idea" aria-label={c.title} data-ready={c.composable || undefined}>
      <span className="bm-rank" aria-label={`Rank ${c.rank}`}>
        {c.rank}
      </span>
      <div className="bm-idea-body">
        <div className="bm-idea-title">
          <h4>{c.title}</h4>
          <Badge tone="neutral">{c.kind === 'decisions' ? 'Decisions on a table' : 'Workflow'}</Badge>
          <Badge tone={RISK_TONE[c.risk.level]}>{RISK_WORDS[c.risk.level]}</Badge>
        </div>
        <p className="bm-idea-meta">
          <span title={c.actions.basis}>{howOften(c.actions.perDay)}</span>
          {props.process !== undefined && props.process.title !== c.title ? <span>From {props.process.title}</span> : null}
        </p>
        {c.goal.trim() !== '' && c.goal.trim().toLowerCase() !== c.title.trim().toLowerCase() ? (
          <p className="bm-idea-goal">
            <span>The goal XO would set:</span> {c.goal}
          </p>
        ) : null}
        {c.composable ? (
          <p className="bm-ready">
            <span aria-hidden="true">✓</span> Ready to build: XO understood every step it needs.
          </p>
        ) : (
          <div className="bm-needs">
            <p>Before it can be built</p>
            <ul>
              {c.blockers.map((b) => (
                <li key={b}>{sentence(b)}</li>
              ))}
            </ul>
            {props.onOpenRules !== undefined && props.canAuthor ? (
              <button type="button" className="k-link" onClick={props.onOpenRules}>
                Review its steps and rules
              </button>
            ) : null}
          </div>
        )}
        {c.risk.reasons.length > 0 ? (
          <Disclosure summary="Why this risk">
            <ul className="small">
              {c.risk.reasons.map((r) => (
                <li key={r}>{sentence(r)}</li>
              ))}
            </ul>
          </Disclosure>
        ) : null}
        {tryable ? (
          <form
            className="bm-try"
            aria-label={`Try ${c.title} in shadow`}
            onSubmit={(e) => {
              e.preventDefault();
              void compose();
            }}
          >
            <p className="small">
              Which column of {c.decisions!.table?.label ?? 'the table'} gives each fact the rules read. XO suggested these from the
              headers; a fact with no column sends the record to a person.
            </p>
            <div className="bm-try-fields">
              {c.decisions!.columns.map((col) => (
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
            </div>
            <div className="row">
              <Button type="submit" variant="primary" pending={busy}>
                Decide each record, in shadow
              </Button>
              <span className="small muted">Nothing is done with the decisions.</span>
            </div>
          </form>
        ) : null}
        {question !== undefined ? <Banner tone="attention" title={question} /> : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {run !== undefined ? <DecisionRunResult run={run} /> : null}
      </div>
      {c.composable && c.kind === 'workflow' && props.canAuthor ? (
        <div className="bm-idea-actions">
          <Button variant="primary" pending={busy} onClick={() => void compose()}>
            Make this a workflow
          </Button>
          <span className="small muted">A draft you set up and preview first.</span>
        </div>
      ) : null}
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
  const [all, setAll] = useState(false);
  const understood = p.steps.filter((s) => s.understood).length;
  const shown = all ? p.steps : p.steps.slice(0, STEPS_SHOWN);
  return (
    <article className="bm-process" aria-label={p.title}>
      <header className="bm-process-head">
        <div>
          <h4>{p.title}</h4>
          <p className="small muted">How often: {p.howOften.charAt(0).toLowerCase() + p.howOften.slice(1).replace(/\.$/, '')}.</p>
        </div>
        <div className="bm-process-score">
          <span className="bm-process-n">
            {understood}/{p.steps.length}
          </span>
          <span className="small muted">steps understood</span>
          <span className="bm-meter" aria-hidden="true">
            <span style={{ width: `${p.steps.length === 0 ? 0 : Math.round((understood / p.steps.length) * 100)}%` }} />
          </span>
        </div>
      </header>
      <ol className="bm-steps" aria-label={`Steps of ${p.title}`}>
        {shown.map((s, i) => (
          <li key={`${s.capabilityId}-${i}`} data-understood={s.understood || undefined}>
            <span className="bm-step-mark" aria-hidden="true">
              {s.understood ? '✓' : '?'}
            </span>
            <div className="bm-step-text">
              <span>
                {s.name} {s.understood ? null : <Badge tone="warning">Not understood</Badge>}
              </span>
              <span className="bm-step-meta">
                {[
                  s.who !== null
                    ? `${WHO[s.who.role.toLowerCase()] ?? s.who.role}${
                        s.who.inOrganisation !== undefined
                          ? s.who.inOrganisation.value !== undefined
                            ? ` (${s.who.inOrganisation.people} in ${s.who.inOrganisation.list})`
                            : ` (${s.who.inOrganisation.list})`
                          : ''
                      }`
                    : undefined,
                  EFFECT_WORDS[s.effect] ?? s.effect.replace(/_/g, ' '),
                  // the process's own title is the first heading of every step: said once, above
                  s.section.filter((h, i) => !(i === 0 && h === p.title)).join(' › ') || undefined,
                  s.pages.length > 0 ? `page ${s.pages.join(', ')}` : undefined,
                ]
                  .filter((x) => x !== undefined && x !== '')
                  .join(' · ')}
              </span>
            </div>
          </li>
        ))}
      </ol>
      {p.steps.length > STEPS_SHOWN ? (
        <button type="button" className="k-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>
          {all ? 'Show fewer steps' : `Show all ${p.steps.length} steps`}
        </button>
      ) : null}
      {p.people.length > 0 || p.touches.length > 0 || p.lists.length > 0 || p.documentKinds.length > 0 || p.rules !== undefined ? (
        <dl className="bm-process-facts">
          {p.lists.length > 0 || p.documentKinds.length > 0 ? (
            <div>
              <dt>Works on</dt>
              <dd>
                <ul>
                  {[
                    ...p.lists.map((l) => ({ ...l, kind: 'list' as const })),
                    ...p.documentKinds.map((d) => ({ ...d, kind: 'docs' as const })),
                  ].map((x) => (
                    <li key={`${x.kind}:${x.name}`}>
                      {x.name} · {x.count} {x.kind === 'list' ? 'records' : 'files'}
                      {x.kind === 'docs' && x.belongTo !== undefined ? `, each ${x.belongTo} record’s own` : ''}
                      <span className="small muted"> · {namedBy(x.words, x.from)}</span>
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null}
          {p.people.length > 0 ? (
            <div>
              <dt>People</dt>
              <dd>{p.people.join(', ')}</dd>
            </div>
          ) : null}
          {p.touches.length > 0 ? (
            <div>
              <dt>Works with</dt>
              <dd>
                <ul>
                  {p.touches.map((t) => (
                    <li key={`${t.connectionId}:${t.proposalId}`}>
                      {t.label}
                      {t.thing !== undefined ? ` (${t.thing})` : ''}
                      {t.items !== null ? ` · ${t.items} ${t.itemNoun ?? 'items'}` : ''}
                      {t.cadence !== null ? ` · about ${Math.round(t.cadence.perDay * 10) / 10} a day` : ''}
                    </li>
                  ))}
                </ul>
              </dd>
            </div>
          ) : null}
          {p.rules !== undefined ? (
            <div>
              <dt>Decided by</dt>
              <dd>Reviewed rules reading {p.rules.inputs.map((x) => x.replace(/_/g, ' ')).join(', ')}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
    </article>
  );
}
