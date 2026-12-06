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
import { CATEGORY_LABEL, type CoverageView, type ExtensionDetail, type QuestionView } from '../platform/wire-understanding';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const GAP_LABEL: Readonly<Record<string, string>> = {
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
              {props.files?.[g.sourceId] !== undefined ? ` — ${props.files[g.sourceId]}` : ''}: {g.why} <em>{g.next}</em>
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
  const rec = d.reconciliation;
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
              busy={busy}
              onConfirm={(schemaId) =>
                void act(`${q.sourceId}:${schemaId}`, () =>
                  client.answerQuestion(props.workspaceId, d.extensionId, q.sourceId, { decision: 'confirm', schemaId }),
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
      {rec !== undefined ? (
        <section className="stack" aria-label="Reconciliation">
          <h4>Reconciliation</h4>
          <p>{rec.coverageLabel}</p>
          {rec.request !== undefined ? (
            <p role="status" className="small">
              <strong>Needed:</strong> {rec.request}
            </p>
          ) : null}
          {rec.relationship.status === 'awaiting_confirmation' ? (
            <div className="stack card" aria-label="How the data relates">
              <p className="small">
                XO proposes how the two datasets relate, from the identifiers they share. Nothing is compared until you confirm.
              </p>
              {rec.relationship.proposals.length === 0 ? <p className="small">They share no identifiers XO could find.</p> : null}
              {rec.relationship.proposals.map((p) => (
                <div key={`${p.referenceColumn}-${p.reportedColumn}`} className="row">
                  <span>
                    {p.referenceColumn.replace(/_/g, ' ')} ↔ {p.reportedColumn.replace(/_/g, ' ')}: {p.matched} shared, {p.onlyInReference}{' '}
                    only in the reference, {p.onlyInReported} only in the reported data
                    {p.ambiguous > 0 ? `, ${p.ambiguous} appear more than once` : ''}
                  </span>
                  <Button
                    pending={busy === 'rel'}
                    onClick={() =>
                      void act('rel', () =>
                        client.confirmRelationship(props.workspaceId, d.extensionId, p.referenceColumn, p.reportedColumn),
                      )
                    }
                  >
                    Confirm this
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
          {rec.counts !== undefined ? (
            <ul className="row" aria-label="Results">
              {Object.entries(rec.counts).map(([k, n]) => (
                <li key={k} className="card small">
                  <strong>{n}</strong> {CATEGORY_LABEL[k] ?? k}
                </li>
              ))}
            </ul>
          ) : null}
          {rec.tolerance !== undefined ? (
            <div className="row small">
              <span>{rec.tolerance.evidence}.</span>
              <Button
                variant="secondary"
                pending={busy === 'tol'}
                onClick={() => void act('tol', () => client.acceptTolerance(props.workspaceId, d.extensionId, rec.tolerance!.tolerance))}
              >
                Accept this tolerance
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

function Question(props: {
  question: QuestionView;
  busy: string | undefined;
  onConfirm: (schemaId: string) => void;
  onSetAside: () => void;
}) {
  const q = props.question;
  return (
    <article className="card stack" aria-label={q.filename}>
      <div className="row">
        <strong>{q.filename}</strong>
        {q.kind === 'drift' ? <Badge tone="warning">Layout changed</Badge> : null}
      </div>
      <p className="small">{q.why}</p>
      {q.proposals.slice(0, 3).map((p, i) => (
        <div key={p.schemaId} className="stack">
          <div className="row">
            <span>
              {i === 0 ? 'Most likely' : 'Or'}: <strong>{p.label}</strong>
            </span>
            {p.strength === 'strong' ? <Badge tone="success">Strong match</Badge> : null}
            <Button
              pending={props.busy === `${q.sourceId}:${p.schemaId}`}
              disabled={p.missing.length > 0}
              onClick={() => props.onConfirm(p.schemaId)}
            >
              Yes, it is this: {p.label}
            </Button>
          </div>
          <ul className="small muted">
            {p.evidence.slice(0, 4).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          {p.missing.length > 0 ? <p className="small">It would still need: {p.missing.join(', ')}.</p> : null}
          <table className="small">
            <thead>
              <tr>
                <th>Reads</th>
                <th>From the column</th>
              </tr>
            </thead>
            <tbody>
              {p.columns
                .filter((c) => c.required || c.header !== undefined)
                .map((c) => (
                  <tr key={`${c.table}.${c.column}`}>
                    <td>{c.label}</td>
                    <td>
                      {c.header !== undefined
                        ? `“${c.header}” (${c.tier === 'alias' ? 'by name' : c.tier === 'words' ? 'similar words' : c.tier === 'shape' ? 'by its values' : c.tier})`
                        : '—'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
      <Button variant="quiet" pending={props.busy === `${q.sourceId}:aside`} onClick={props.onSetAside}>
        It does not belong here
      </Button>
    </article>
  );
}
