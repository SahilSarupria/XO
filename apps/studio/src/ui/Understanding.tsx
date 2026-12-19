/**
 * Understanding workstream (ADR 0079) — what XO understood about a workflow's documents, in Studio:
 *
 * - a coverage banner before any number: complete, or incomplete with every gap, why, and what to do next (never a zero shown as a
 *   result when something was not understood);
 * - each question XO asks about a document: the roles it could be, best first, with the evidence and the column each one would
 *   read; a person confirms one or sets the document aside;
 * - how the reference and the reported data relate (proposed from their overlap, with counts) for a person to confirm;
 * - the reconciliation's counts, labelled with their coverage, the reference still needed, and a proposed tolerance to accept.
 *
 * Every word shown about the documents comes from the API and the pack; nothing here knows any industry.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import {
  CATEGORY_LABEL,
  type CoverageView,
  type ExtensionDetail,
  type PartyView,
  type ProposalView,
  type QuestionView,
  type ResultView,
} from '../platform/wire-understanding';
import { Disclosure } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { formatNumber } from '../domain/locale';

export const GAP_LABEL: Readonly<Record<string, string>> = {
  unreadable: 'Could not be opened',
  unplaced: 'Not recognised',
  awaiting_confirmation: 'Waiting for you to confirm',
  not_recorded: 'Read, not recorded',
  awaiting_reference: 'No reference to check against',
};

/** The banner every result sits under. */
export function CoverageBanner(props: { coverage: CoverageView; files?: Readonly<Record<string, string>> }) {
  const c = props.coverage;
  const tone = c.status === 'complete' ? 'success' : 'warning';
  return (
    <section className="stack" aria-label="What XO understood" role={c.status === 'complete' ? undefined : 'alert'}>
      <div className="row">
        <Badge tone={tone}>{c.status === 'complete' ? 'Complete' : c.status === 'empty' ? 'Nothing yet' : 'Incomplete'}</Badge>
        <span>{c.headline}</span>
      </div>
      {c.gaps.length > 0 ? (
        <ul className="stack small" aria-label="What is missing">
          {c.gaps.map((g) => (
            <li key={`${g.sourceId}-${g.kind}`}>
              <strong>{GAP_LABEL[g.kind] ?? g.kind}</strong>
              {(g.filename ?? props.files?.[g.sourceId]) !== undefined ? ` — ${g.filename ?? props.files![g.sourceId]}` : ''}: {g.why}{' '}
              <em>{g.next}</em>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/** One extension's understanding: coverage, questions, relationship and results. Renders nothing for an API without it. */
export function UnderstandingView(props: { workspaceId: string; extensionId: string; onChanged?: () => void }) {
  const { client } = useSession();
  const detail = useLoad(() => client.extensionDetail(props.workspaceId, props.extensionId), [props.workspaceId, props.extensionId]);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [current, setCurrent] = useState<ExtensionDetail | undefined>(undefined);
  if (detail.state.phase === 'error' && detail.state.problem.kind === 'not_found') return null;
  const d = current ?? loadedValue(detail.state);
  const act = async (key: string, f: () => ReturnType<typeof client.extensionDetail>) => {
    setBusy(key);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setCurrent(r.value);
    props.onChanged?.();
  };
  if (d === undefined) return detail.state.phase === 'loading' ? <Skeleton label="Loading what XO understood" rows={1} /> : null;
  const files = Object.fromEntries(d.questions.map((q) => [q.sourceId, q.filename]));
  // every relationship the workflow reconciles, its first first (G16)
  const all = [...(d.reconciliation !== undefined ? [d.reconciliation] : []), ...d.alsoReconciliations];
  return (
    <div className="stack" aria-label="Understanding">
      <CoverageBanner coverage={d.coverage} files={files} />
      {d.layoutsApplied > 0 ? (
        <p className="small muted">
          {d.layoutsApplied === 1 ? '1 document was' : `${d.layoutsApplied} documents were`} placed by a layout a person confirmed before.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {d.questions.length > 0 ? (
        <section className="stack" aria-label="XO asks">
          <h4>XO asks</h4>
          {d.questions.map((q) => (
            <Question
              key={q.sourceId}
              question={q}
              {...(d.reconcileRoles !== undefined ? { roles: d.reconcileRoles } : {})}
              busy={busy}
              onConfirm={(schemaId, columnMaps) =>
                void act(`${q.sourceId}:${schemaId}`, () =>
                  client.answerQuestion(props.workspaceId, d.extensionId, q.sourceId, {
                    decision: 'confirm',
                    schemaId,
                    ...(columnMaps !== undefined ? { columnMaps } : {}),
                  }),
                )
              }
              onSetAside={() =>
                void act(`${q.sourceId}:aside`, () =>
                  client.answerQuestion(props.workspaceId, d.extensionId, q.sourceId, { decision: 'set_aside' }),
                )
              }
            />
          ))}
        </section>
      ) : null}
      {all.map((r) => (
        <section key={r.relationshipId ?? 'main'} className="stack" aria-label={r.relationshipName ?? 'Reconciliation'}>
          <h4>{all.length > 1 ? (r.relationshipName ?? 'Reconciliation') : 'Reconciliation'}</h4>
          <p>{r.coverageLabel}</p>
          {r.sinceLast !== undefined ? <p className="small muted">{r.sinceLast}</p> : null}
          {r.request !== undefined ? (
            <p role="status" className="small">
              <strong>Needed:</strong> {r.request}
            </p>
          ) : null}
          {r.relationship.status === 'awaiting_confirmation' ? (
            <div className="stack card" aria-label="How the data relates">
              <p className="small">
                XO proposes how the two datasets relate, from the identifiers they share. Nothing is compared until you confirm.
              </p>
              {r.relationship.proposals.length === 0 ? <p className="small">They share no identifiers XO could find.</p> : null}
              {r.relationship.proposals.map((p) => (
                <div key={`${p.referenceColumn}-${p.reportedColumn}`} className="row">
                  <span>
                    {p.referenceColumn.replace(/_/g, ' ')} ↔ {p.reportedColumn.replace(/_/g, ' ')}: {p.matched} shared, {p.onlyInReference}{' '}
                    only in the reference, {p.onlyInReported} only in the reported data
                    {p.ambiguous > 0 ? `, ${p.ambiguous} appear more than once` : ''}
                  </span>
                  <Button
                    pending={busy === `rel:${r.relationshipId ?? 'main'}`}
                    onClick={() =>
                      void act(`rel:${r.relationshipId ?? 'main'}`, () =>
                        client.confirmRelationship(props.workspaceId, d.extensionId, p.referenceColumn, p.reportedColumn, r.relationshipId),
                      )
                    }
                  >
                    Confirm this
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          {r.counts !== undefined ? (
            <ul className="row" aria-label="Results">
              {Object.entries(r.counts).map(([k, n]) => (
                <li key={k} className="card small">
                  <strong>{n}</strong> {CATEGORY_LABEL[k] ?? k}
                </li>
              ))}
            </ul>
          ) : null}
          {r.counts !== undefined ? (
            <ResultsList
              workspaceId={props.workspaceId}
              extensionId={d.extensionId}
              {...(r.relationshipId !== undefined ? { relationshipId: r.relationshipId } : {})}
            />
          ) : null}
          {r.parties.length > 0 ? (
            <BySender
              parties={r.parties}
              busy={busy}
              onDispute={(decision, key, why) =>
                void act(`dispute:${r.relationshipId ?? 'main'}:${key}`, () =>
                  client.disputeRecord(props.workspaceId, d.extensionId, decision, key, why, r.relationshipId),
                )
              }
            />
          ) : null}
          {r.held.length > 0 || r.duplicates.length > 0 ? (
            <div className="stack" aria-label="Rows and files left out">
              <h5>Left out, and why</h5>
              <ul className="stack small">
                {r.held.map((h) => (
                  <li key={`h-${h.filename}`}>
                    <strong>{h.filename}</strong>: {h.what}.
                  </li>
                ))}
                {r.duplicates.map((h) => (
                  <li key={`d-${h.filename}`}>
                    <strong>{h.filename}</strong> has the same records as {h.sameAs}: counted once.
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {r.tolerance !== undefined ? (
            <div className="row small">
              <span>{r.tolerance.evidence}.</span>
              <Button
                variant="secondary"
                pending={busy === `tol:${r.relationshipId ?? 'main'}`}
                onClick={() =>
                  act(`tol:${r.relationshipId ?? 'main'}`, () =>
                    client.acceptTolerance(props.workspaceId, d.extensionId, r.tolerance!.tolerance, r.relationshipId),
                  )
                }
              >
                Accept this tolerance
              </Button>
            </div>
          ) : null}
        </section>
      ))}
      <RememberedLayouts workspaceId={props.workspaceId} />
    </div>
  );
}

type ColumnMaps = Record<string, Record<string, string>>;

export function Question(props: {
  question: QuestionView;
  roles?: ExtensionDetail['reconcileRoles'];
  busy: string | undefined;
  onConfirm: (schemaId: string, columnMaps?: ColumnMaps) => void;
  onSetAside: () => void;
}) {
  const q = props.question;
  return (
    <article className="card stack q-card" aria-label={q.filename}>
      <div className="row">
        <h4 className="q-file">{q.filename}</h4>
        {q.kind === 'drift' ? <Badge tone="warning">Layout changed</Badge> : null}
      </div>
      <p className="small muted">{q.why}</p>
      {q.proposals.slice(0, 3).map((p, i) => (
        <Proposal
          key={p.schemaId}
          question={q}
          proposal={p}
          first={i === 0}
          busy={props.busy}
          onConfirm={props.onConfirm}
          {...(props.roles !== undefined ? { roles: props.roles } : {})}
        />
      ))}
      <div className="q-foot">
        <Button variant="quiet" pending={props.busy === `${q.sourceId}:aside`} onClick={props.onSetAside}>
          It does not belong here
        </Button>
      </div>
    </article>
  );
}

const TIER_WORDS: Readonly<Record<string, string>> = {
  alias: 'by name',
  words: 'similar words',
  shape: 'by its values',
  model: 'suggested by a model',
};

/** One role XO proposes, the columns it would read, and (when a person chooses) their own choice of column for each. */
function Proposal(props: {
  question: QuestionView;
  proposal: ProposalView;
  first: boolean;
  roles?: ExtensionDetail['reconcileRoles'];
  busy: string | undefined;
  onConfirm: (schemaId: string, columnMaps?: ColumnMaps) => void;
}) {
  const q = props.question;
  const p = props.proposal;
  const [choosing, setChoosing] = useState(false);
  const shown = p.columns.filter((c) => c.required || c.header !== undefined || choosing);
  const [chosen, setChosen] = useState<Record<string, string>>(() =>
    Object.fromEntries(p.columns.filter((c) => c.header !== undefined).map((c) => [`${c.table}.${c.column}`, c.header!])),
  );
  const canChoose = q.documentTables.length > 0;
  const missingRequired = p.columns.filter((c) => c.required && c.fromIssuer !== true && (chosen[`${c.table}.${c.column}`] ?? '') === '');
  const maps = (): ColumnMaps => {
    const out: ColumnMaps = {};
    for (const c of p.columns) {
      const h = chosen[`${c.table}.${c.column}`];
      if (h === undefined || h === '') continue;
      (out[c.table] ??= {})[c.column] = h;
    }
    return out;
  };
  return (
    <div className="q-proposal" data-first={props.first || undefined}>
      <div className="q-proposal-head">
        <span className="q-proposal-title">
          <span className="muted">{props.first ? 'Most likely' : 'Or'}</span> <strong>{p.label}</strong>
        </span>
        {p.strength === 'strong' ? <Badge tone="success">Strong match</Badge> : null}
        {props.roles?.reference === p.schemaId ? <Badge tone="accent">What the others are checked against</Badge> : null}
        {props.roles?.reported === p.schemaId ? <Badge tone="neutral">Checked against {props.roles.referenceName}</Badge> : null}
        {!choosing ? (
          <Button
            pending={props.busy === `${q.sourceId}:${p.schemaId}`}
            disabled={p.missing.length > 0}
            onClick={() => props.onConfirm(p.schemaId)}
          >
            Yes, it is this: {p.label}
          </Button>
        ) : null}
        {canChoose && !choosing ? (
          <Button variant="quiet" onClick={() => setChoosing(true)}>
            Choose the columns myself
          </Button>
        ) : null}
      </div>
      {p.description !== undefined ? <p className="small muted">{p.description}</p> : null}
      {p.missing.length > 0 && !choosing ? (
        <p className="small">
          It would still need: {p.missing.join(', ')}.{canChoose ? ' Choose the columns yourself to say where they are.' : ''}
        </p>
      ) : null}
      <table className="q-map" aria-label={choosing ? `Columns for ${p.label}` : undefined}>
        <thead>
          <tr>
            <th>Reads</th>
            <th>From the column</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((c) => {
            const k = `${c.table}.${c.column}`;
            const headers = q.documentTables[c.documentTable]?.headers ?? [];
            return (
              <tr key={k}>
                <td>
                  {c.label}
                  {c.required ? '' : ' (if there is one)'}
                </td>
                <td>
                  {choosing ? (
                    <select
                      aria-label={`Column for ${c.label}`}
                      value={chosen[k] ?? ''}
                      onChange={(e) => setChosen((x) => ({ ...x, [k]: e.target.value }))}
                    >
                      <option value="">{c.fromIssuer === true ? 'From the file name' : c.required ? 'Choose a column' : 'None'}</option>
                      {headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  ) : c.header !== undefined ? (
                    `“${c.header}” (${TIER_WORDS[c.tier ?? ''] ?? c.tier})`
                  ) : c.fromIssuer === true ? (
                    'From the file name: no column names it'
                  ) : (
                    '—'
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {choosing ? (
        <div className="row">
          <Button
            variant="primary"
            pending={props.busy === `${q.sourceId}:${p.schemaId}`}
            disabled={missingRequired.length > 0}
            onClick={() => props.onConfirm(p.schemaId, maps())}
          >
            Use these columns: {p.label}
          </Button>
          <Button variant="quiet" onClick={() => setChoosing(false)}>
            Cancel
          </Button>
          {missingRequired.length > 0 ? (
            <span className="small muted">Still to choose: {missingRequired.map((c) => c.label).join(', ')}.</span>
          ) : null}
        </div>
      ) : null}
      {p.evidence.length > 0 ? (
        <Disclosure summary="Why XO thinks so">
          <ul className="small muted">
            {p.evidence.slice(0, 4).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

const money = (minor: number | undefined): string =>
  minor === undefined ? '—' : formatNumber(minor / 100, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Each reconciled record, to check by hand against the documents: which document and row each side came from. */
/**
 * Every sender, reconciled or not. A sender whose reference is missing is placed with its totals, so nothing it sent is lost; one
 * that was reconciled shows what agrees, what differs, and why each difference is what it is.
 */
function BySender(props: {
  parties: readonly PartyView[];
  busy: string | undefined;
  onDispute: (decision: 'dispute' | 'clear', key: string, why: string) => void;
}) {
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [disputing, setDisputing] = useState<string | undefined>(undefined);
  const [why, setWhy] = useState('');
  const reconciled = props.parties.filter((p) => p.reconciled);
  const placed = props.parties.filter((p) => !p.reconciled);
  return (
    <div className="stack" aria-label="By sender">
      <h5>By sender</h5>
      <ul className="stack">
        {reconciled.map((p) => (
          <li key={p.party} className="card stack">
            <div className="row">
              <strong>{p.party}</strong>
              <Badge tone={p.differences.length === 0 ? 'success' : 'warning'}>Reconciled</Badge>
              <span className="small">
                {p.records} records: {p.matched} agree, {p.differences.length} differ
                {p.shortTotal > 0 ? `; ${money(p.shortTotal)} short` : ''}
                {p.overTotal > 0 ? `; ${money(p.overTotal)} more than expected` : ''}
                {p.disputed > 0 ? `; ${p.disputed} disputed` : ''}
              </span>
            </div>
            {p.pattern !== undefined ? <p className="small">{p.pattern}</p> : null}
            {p.differences.length > 0 ? (
              <>
                <Button variant="secondary" onClick={() => setOpen(open === p.party ? undefined : p.party)}>
                  {open === p.party ? 'Hide the differences' : 'Why each differs'}
                </Button>
                {open === p.party ? (
                  <ul className="stack small" aria-label={`Differences for ${p.party}`}>
                    {p.differences.map((x) => (
                      <li key={`${x.reference}-${x.category}`} className="stack">
                        <span>
                          <strong>{x.reference}</strong>: {x.sentence ?? CATEGORY_LABEL[x.category] ?? x.category}
                        </span>
                        {x.disputed !== undefined ? (
                          <span className="row">
                            <Badge tone="danger">Disputed</Badge>
                            <span>
                              {x.disputed.from === 'reply' ? 'By their reply' : 'By you'}: {x.disputed.why}
                            </span>
                            {x.disputed.from === 'person' ? (
                              <Button
                                variant="quiet"
                                pending={props.busy === `dispute:${x.key}`}
                                onClick={() => props.onDispute('clear', x.key, 'cleared')}
                              >
                                Clear the dispute
                              </Button>
                            ) : null}
                          </span>
                        ) : disputing === x.key ? (
                          <span className="row">
                            <input
                              className="input"
                              aria-label={`Why ${x.reference} is disputed`}
                              value={why}
                              onChange={(e) => setWhy(e.target.value)}
                            />
                            <Button
                              variant="danger"
                              disabled={why.trim() === ''}
                              pending={props.busy === `dispute:${x.key}`}
                              onClick={() => {
                                props.onDispute('dispute', x.key, why.trim());
                                setDisputing(undefined);
                                setWhy('');
                              }}
                            >
                              Mark disputed
                            </Button>
                          </span>
                        ) : (
                          <Button variant="quiet" onClick={() => setDisputing(x.key)}>
                            Dispute this record
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : null}
          </li>
        ))}
        {placed.map((p) => (
          <li key={p.party} className="card stack">
            <div className="row">
              <strong>{p.party}</strong>
              <Badge tone="neutral">Placed, not yet reconciled</Badge>
              <span className="small">
                {p.records} records, {money(p.reportedTotal)} in all, from {p.documents.join(', ')}
              </span>
            </div>
            <span className="small muted">Nothing to check these against yet: add the reference that covers {p.party}.</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ResultsList(props: { workspaceId: string; extensionId: string; relationshipId?: string }) {
  const { client } = useSession();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState('');
  const results = useLoad(
    () =>
      open
        ? client.extensionResults(props.workspaceId, props.extensionId, props.relationshipId)
        : Promise.resolve({ ok: true as const, value: [] as ResultView[] }),
    [props.workspaceId, props.extensionId, props.relationshipId, open],
  );
  const sources = useLoad(
    () => (open ? client.listSources(props.workspaceId) : Promise.resolve({ ok: true as const, value: [] })),
    [props.workspaceId, open],
  );
  const names = new Map((loadedValue(sources.state) ?? []).map((x) => [x.sourceId, x.originalFilename]));
  const where = (rows: ResultView['reference']) =>
    rows.length === 0 ? '—' : rows.map((r) => `${names.get(r.sourceId) ?? r.sourceId}, row ${r.row}`).join('; ');
  if (!open)
    return (
      <div className="row">
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Check each result
        </Button>
      </div>
    );
  const all = loadedValue(results.state) ?? [];
  const list = category === '' ? all : all.filter((r) => r.category === category);
  return (
    <div className="stack" aria-label="Each result">
      <div className="row">
        <label className="small">
          Show{' '}
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Which results">
            <option value="">All ({all.length})</option>
            {Object.entries(CATEGORY_LABEL).map(([k, label]) => (
              <option key={k} value={k}>
                {label} ({all.filter((r) => r.category === k).length})
              </option>
            ))}
          </select>
        </label>
        <Button variant="quiet" onClick={() => setOpen(false)}>
          Hide
        </Button>
      </div>
      {results.state.phase === 'loading' ? <Skeleton label="Loading the results" rows={2} /> : null}
      {results.state.phase === 'error' ? <ProblemNotice problem={results.state.problem} onRetry={results.reload} /> : null}
      <div className="table-scroll">
        <table className="small">
          <thead>
            <tr>
              <th>Identifier</th>
              <th>Result</th>
              <th>Expected</th>
              <th>Reported</th>
              <th>Difference</th>
              <th>In the reference</th>
              <th>In the reported data</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 500).map((r, i) => (
              <tr key={`${r.key}:${i}`}>
                <td>
                  {r.key}
                  {r.party !== undefined ? <span className="muted"> · {r.party}</span> : null}
                </td>
                <td>{CATEGORY_LABEL[r.category] ?? r.category}</td>
                <td>{money(r.expected)}</td>
                <td>{money(r.reported)}</td>
                <td>{money(r.difference)}</td>
                <td>{where(r.reference)}</td>
                <td>{where(r.reportedRows)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {list.length > 500 ? <p className="small muted">Showing the first 500 of {list.length}.</p> : null}
    </div>
  );
}

/** The layouts a person confirmed: XO applies each to documents that look like it, until someone tells it to forget. */
export function RememberedLayouts(props: { workspaceId: string }) {
  const { client } = useSession();
  const layouts = useLoad(() => client.rememberedLayouts(props.workspaceId), [props.workspaceId]);
  const [forgetting, setForgetting] = useState<string | undefined>(undefined);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const list = loadedValue(layouts.state) ?? [];
  if (list.length === 0) return null;
  const forget = async (claimId: string) => {
    setBusy(true);
    const r = await client.forgetLayout(props.workspaceId, claimId, reason.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setForgetting(undefined);
    setReason('');
    layouts.reload();
  };
  return (
    <section className="stack" aria-label="Layouts XO remembers">
      <h4>Layouts XO remembers</h4>
      <p className="small muted">
        A layout a person confirmed is applied to documents that look like it. Forget one and its documents are asked about again.
      </p>
      <ul className="stack">
        {list.map((l) => (
          <li key={l.claimId} className="card stack">
            {l.sourceName !== undefined ? <strong className="small">Laid out like {l.sourceName}</strong> : null}
            <span className="small">{l.text}</span>
            <span className="small muted">
              {l.headers} column{l.headers === 1 ? '' : 's'} · confirmed {formatWhen(l.recordedAt)}
            </span>
            {forgetting === l.claimId ? (
              <div className="row">
                <label className="small">
                  Why forget it?{' '}
                  <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Why forget it?" />
                </label>
                <Button variant="danger" pending={busy} disabled={reason.trim() === ''} onClick={() => forget(l.claimId)}>
                  Forget this layout
                </Button>
                <Button variant="quiet" onClick={() => setForgetting(undefined)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button variant="quiet" onClick={() => setForgetting(l.claimId)}>
                Forget…
              </Button>
            )}
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
