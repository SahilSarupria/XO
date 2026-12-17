/**
 * The sections of a workflow's page (Workflows → a workflow): who stands where (by party), what needs a person, every record.
 * Each section is a view of the same extension detail; every action is the one the platform already offers.
 */
import { Fragment, useState } from 'react';
import type { ExtensionDetail, PartyView, ReconciliationView } from '../platform/wire-understanding';
import { CATEGORY_LABEL } from '../platform/wire-understanding';
import { Button, ProblemNotice } from './primitives';
import type { ApiProblem } from '../platform/client';
import { GAP_LABEL, Question, ResultsList } from './Understanding';
import { Chevron, PositionBar, State, moneyMinor, plural, type BarSegment } from './desk';
import { ReplayLine } from './LearningPanel';

type ColumnMaps = Record<string, Record<string, string>>;

/** Short: lower on their side, or missing from it with something due. A record the reference shows nothing due on is not short. */
const isShort = (x: { category: string; expected?: number }) =>
  x.category === 'underpaid' || (x.category === 'missing_from_reported' && (x.expected ?? 0) !== 0);

/** A party's records as bar segments: agree, short, higher, disputed (held), and not yet reconciled. */
export function segmentsOf(p: PartyView): BarSegment[] {
  if (!p.reconciled) return [{ tone: 'open', n: p.records, label: 'not yet reconciled' }];
  const disputed = p.differences.filter((x) => x.disputed !== undefined);
  const open = p.differences.filter((x) => x.disputed === undefined);
  return [
    { tone: 'agree', n: p.matched, label: 'agree' },
    { tone: 'short', n: open.filter(isShort).length, label: 'short' },
    { tone: 'higher', n: open.filter((x) => x.category === 'overpaid').length, label: 'higher' },
    { tone: 'held', n: disputed.length, label: 'disputed' },
    { tone: 'only', n: open.filter((x) => !isShort(x) && x.category !== 'overpaid').length, label: 'only on one side, nothing due' },
  ];
}

/** Each party with what its documents say and where it stands against the reference. */
export function PartyTable(props: {
  parties: readonly PartyView[];
  referenceName: string;
  /** What a party is called ("Supplier"), from the pack. */
  partyLabel: string;
  currency?: string;
  busy: string | undefined;
  onDispute: (decision: 'dispute' | 'clear', key: string, why: string) => void;
}) {
  const reconciled = props.parties.filter((p) => p.reconciled);
  const placed = [...props.parties.filter((p) => !p.reconciled)].sort((a, b) => b.reportedTotal - a.reportedTotal);
  const [open, setOpen] = useState<string | undefined>(reconciled.find((p) => p.differences.length > 0)?.party);
  const row = (p: PartyView) => {
    const short = p.differences.filter(isShort).length;
    const higher = p.differences.filter((x) => x.category === 'overpaid').length;
    const expandable = p.reconciled && p.differences.length > 0;
    return (
      <Fragment key={p.party}>
        <tr>
          <td>
            {expandable ? (
              <button
                type="button"
                className="desk-row-toggle who"
                aria-expanded={open === p.party}
                onClick={() => setOpen(open === p.party ? undefined : p.party)}
              >
                <Chevron />
                {p.party}
              </button>
            ) : (
              <span className="who">{p.party}</span>
            )}
          </td>
          <td>
            {p.reconciled ? (
              p.differences.length === 0 ? (
                <State tone="agree">All agree</State>
              ) : (
                <State tone={p.disputed > 0 ? 'person' : 'short'}>{plural(p.differences.length, 'record differs', 'records differ')}</State>
              )
            ) : (
              <State tone="neutral">No reference yet</State>
            )}
          </td>
          <td className="num">{p.records}</td>
          <td className="num">{moneyMinor(p.reportedTotal, props.currency)}</td>
          <td className="num">{p.reconciled ? p.matched : <span className="quiet">—</span>}</td>
          <td className="num" data-tone={p.shortTotal > 0 ? 'short' : undefined}>
            {p.reconciled ? (
              p.shortTotal > 0 ? (
                `${moneyMinor(p.shortTotal, props.currency)} (${short})`
              ) : (
                moneyMinor(0, props.currency)
              )
            ) : (
              <span className="quiet">—</span>
            )}
          </td>
          <td className="num" data-tone={p.overTotal > 0 ? 'higher' : undefined}>
            {p.reconciled ? (
              p.overTotal > 0 ? (
                `${moneyMinor(p.overTotal, props.currency)} (${higher})`
              ) : (
                moneyMinor(0, props.currency)
              )
            ) : (
              <span className="quiet">—</span>
            )}
          </td>
          <td className="barcell">
            <PositionBar segments={segmentsOf(p)} size="thin" label={`${p.party}'s records`} />
          </td>
        </tr>
        {expandable && open === p.party ? (
          <tr className="desk-detail">
            <td colSpan={8}>
              <Differences
                party={p}
                busy={props.busy}
                onDispute={props.onDispute}
                {...(props.currency !== undefined ? { currency: props.currency } : {})}
              />
            </td>
          </tr>
        ) : null}
      </Fragment>
    );
  };
  return (
    <div className="desk-table-wrap">
      <table className="desk-table" aria-label={`By ${props.partyLabel.toLowerCase()}`}>
        <thead>
          <tr>
            <th scope="col">{props.partyLabel}</th>
            <th scope="col">Where it stands</th>
            <th scope="col" className="num">
              Records
            </th>
            <th scope="col" className="num">
              Their total
            </th>
            <th scope="col" className="num">
              Agree
            </th>
            <th scope="col" className="num">
              Short
            </th>
            <th scope="col" className="num">
              Higher
            </th>
            <th scope="col">
              <span className="visually-hidden">Position</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {reconciled.length > 0 ? (
            <tr className="desk-group-row">
              <td colSpan={8}>Checked against {props.referenceName}</td>
            </tr>
          ) : null}
          {reconciled.map(row)}
          {placed.length > 0 ? (
            <tr className="desk-group-row">
              <td colSpan={8}>Read and totalled; nothing to check them against until their reference arrives</td>
            </tr>
          ) : null}
          {placed.map(row)}
        </tbody>
      </table>
    </div>
  );
}

function Differences(props: {
  party: PartyView;
  currency?: string;
  busy: string | undefined;
  onDispute: (decision: 'dispute' | 'clear', key: string, why: string) => void;
}) {
  const [disputing, setDisputing] = useState<string | undefined>(undefined);
  const [why, setWhy] = useState('');
  const p = props.party;
  const currency = props.currency;
  return (
    <div aria-label={`Differences for ${p.party}`}>
      {p.pattern !== undefined ? <p className="desk-pattern">{p.pattern}</p> : null}
      <ul className="desk-diffs">
        {p.differences.map((x) => (
          <li key={`${x.key}-${x.category}`} className="desk-diff">
            <div>
              <div className="desk-diff-ref">
                {x.reference.split(' / ')[0]}
                {x.reference.includes(' / ') ? (
                  <span className="desk-diff-detail">{x.reference.split(' / ').slice(1).join(' / ')}</span>
                ) : null}
              </div>
              <DiffState x={x} />
            </div>
            <div className="desk-diff-why">
              {x.reason ?? x.sentence ?? ''}
              {x.disputed !== undefined ? (
                <div className="desk-dispute">
                  <span>
                    {x.disputed.from === 'reply' ? 'Disputed by their reply' : 'Disputed by you'}: {x.disputed.why}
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
                </div>
              ) : disputing === x.key ? (
                <div className="desk-dispute">
                  <input
                    className="input"
                    aria-label={`Why ${x.reference} is disputed`}
                    placeholder="Why you dispute it"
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
                  <Button variant="quiet" onClick={() => setDisputing(undefined)}>
                    Cancel
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="desk-diff-act">
              <span className="num" style={{ textAlign: 'right' }}>
                <span className="desk-figure-sub">Ours</span> {x.expected !== undefined ? moneyMinor(x.expected, currency) : '—'}
                <br />
                <span className="desk-figure-sub">Theirs</span> {x.reported !== undefined ? moneyMinor(x.reported, currency) : '—'}
              </span>
              {x.disputed === undefined && disputing !== x.key ? (
                <Button variant="quiet" onClick={() => setDisputing(x.key)}>
                  Dispute this record
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function DiffState(props: { x: PartyView['differences'][number] }) {
  const x = props.x;
  if (x.disputed !== undefined) return <State tone="person">Disputed</State>;
  if (x.kind === 'rounding') return <State tone="neutral">Rounding</State>;
  if (x.category === 'missing_from_reported' && (x.expected ?? 0) === 0) return <State tone="neutral">Nothing due</State>;
  if (x.category === 'missing_from_reported') return <State tone="short">Missing on their side</State>;
  if (x.category === 'underpaid') return <State tone="short">Theirs lower</State>;
  if (x.category === 'overpaid') return <State tone="higher">Theirs higher</State>;
  return <State tone="neutral">{CATEGORY_LABEL[x.category] ?? x.category}</State>;
}

/** Everything that waits for a person, first: XO's questions, the relationship, documents XO could not use. */
export function NeedsPanel(props: {
  d: ExtensionDetail;
  /** Where to ask what confirming a question would do (ADR 0084). */
  replay?: { workspaceId: string; extensionId: string };
  busy: string | undefined;
  problem: ApiProblem | undefined;
  onAnswer: (sourceId: string, schemaId: string, columnMaps?: ColumnMaps) => void;
  onSetAside: (sourceId: string) => void;
  /** A document the workflow could not record or place: use its reading as it is, or set it aside as not part of this work. */
  onDecideDocument?: (sourceId: string, decision: 'accept_reading' | 'not_relevant') => void;
  /** `relationship`: a further relationship's id (G16); absent for the workflow's first. */
  onRelationship: (referenceColumn: string, reportedColumn: string, relationship?: string) => void;
  onTolerance: (tolerance: number, relationship?: string) => void;
}) {
  const d = props.d;
  const rec = d.reconciliation;
  // every relationship the workflow reconciles, its first first: each is decided on its own
  const recs = [...(rec !== undefined ? [rec] : []), ...d.alsoReconciliations];
  const named = recs.length > 1;
  // a document XO already asks about above is not listed again below
  const asked = new Set(d.questions.map((q) => q.sourceId));
  const gaps = d.coverage.gaps.filter(
    (g) => g.kind !== 'awaiting_reference' && g.kind !== 'awaiting_confirmation' && !asked.has(g.sourceId),
  );
  const nothing =
    gaps.length === 0 &&
    d.questions.length === 0 &&
    recs.every((r) => r.relationship.status !== 'awaiting_confirmation' && r.tolerance === undefined);
  const titled = (r: ReconciliationView, words: string) =>
    named && r.relationshipName !== undefined ? `${r.relationshipName}: ${words}` : words;
  return (
    <div className="desk-panel">
      {props.problem !== undefined ? <ProblemNotice problem={props.problem} /> : null}
      {nothing ? <p className="desk-note">Nothing waits for you. XO will ask here when a document needs a decision.</p> : null}
      {recs
        .filter((r) => r.request !== undefined)
        .map((r) => (
          <p key={`req-${r.relationshipId ?? 'main'}`} className="desk-need-request" role="status">
            <strong>Needed:</strong> {titled(r, r.request!)}
          </p>
        ))}
      {d.questions.length > 0 ? (
        <section className="desk-panel" aria-label="XO asks">
          <h3>What these documents are</h3>
          <p className="desk-note">
            The first time XO sees a layout, a person confirms what it is. XO remembers the answer for the next one.
          </p>
          {d.questions.map((q) => (
            <Fragment key={q.sourceId}>
              <Question
                question={q}
                {...(d.reconcileRoles !== undefined ? { roles: d.reconcileRoles } : {})}
                busy={props.busy}
                onConfirm={(schemaId, columnMaps) => props.onAnswer(q.sourceId, schemaId, columnMaps)}
                onSetAside={() => props.onSetAside(q.sourceId)}
              />
              {props.replay !== undefined && q.proposals[0] !== undefined ? (
                <ReplayLine
                  workspaceId={props.replay.workspaceId}
                  extensionId={props.replay.extensionId}
                  sourceId={q.sourceId}
                  schemaId={q.proposals[0].schemaId}
                />
              ) : null}
            </Fragment>
          ))}
        </section>
      ) : null}
      {recs
        .filter((r) => r.relationship.status === 'awaiting_confirmation')
        .map((r) => (
          <section key={`rel-${r.relationshipId ?? 'main'}`} className="desk-panel" aria-label={titled(r, 'How the data relates')}>
            <h3>{titled(r, `How ${r.reportedName} relates to ${r.referenceName}`)}</h3>
            <p className="desk-note">XO proposes this from the identifiers they share. Nothing is compared until you confirm.</p>
            {r.relationship.proposals.length === 0 ? <p className="desk-note">They share no identifiers XO could find.</p> : null}
            <ul className="desk-needs">
              {r.relationship.proposals.map((p) => (
                <li key={`${p.referenceColumn}-${p.reportedColumn}`} className="desk-need">
                  <span className="desk-need-mark" aria-hidden="true" />
                  <strong>
                    {p.referenceColumn === p.reportedColumn
                      ? `${p.referenceColumn.replace(/_/g, ' ')} in both`
                      : `${p.referenceColumn.replace(/_/g, ' ')} ↔ ${p.reportedColumn.replace(/_/g, ' ')}`}
                    : {p.matched} shared
                  </strong>
                  <span className="desk-need-why">
                    {p.onlyInReference} only in {r.referenceName}, {p.onlyInReported} only in {r.reportedName}
                    {p.ambiguous > 0 ? `, ${p.ambiguous} appear more than once` : ''}.
                  </span>
                  <span className="desk-need-next">
                    <Button
                      pending={props.busy === `rel:${r.relationshipId ?? 'main'}`}
                      onClick={() => props.onRelationship(p.referenceColumn, p.reportedColumn, r.relationshipId)}
                    >
                      Confirm this
                    </Button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      {gaps.length > 0 ? (
        <section className="desk-panel" aria-label="Documents XO could not use">
          <h3>Documents XO could not use fully</h3>
          <ul className="desk-needs" aria-label="What is missing">
            {gaps.map((g) => (
              <li key={`${g.sourceId}-${g.kind}`} className="desk-need">
                <span className="desk-need-mark" aria-hidden="true" />
                <strong>
                  {g.filename ?? 'A document'} <span className="desk-figure-sub">{GAP_LABEL[g.kind] ?? g.kind}</span>
                </strong>
                <span className="desk-need-why">{g.why}</span>
                {/* a reason that already says what to do needs no second line saying it again */}
                {/set it aside|accept the reading/i.test(g.why) ? null : <span className="desk-need-next">{g.next}</span>}
                {props.onDecideDocument !== undefined && (g.kind === 'not_recorded' || g.kind === 'unplaced' || g.kind === 'unreadable') ? (
                  <span className="desk-need-next" role="group" aria-label={`Decide on ${g.filename ?? 'this document'}`}>
                    {/* a reading XO has can be used as it is; a document it could not read has no reading to use */}
                    {g.kind === 'not_recorded' && !/^could not be read/i.test(g.why) ? (
                      <Button
                        pending={props.busy === `${g.sourceId}:accept`}
                        onClick={() => props.onDecideDocument!(g.sourceId, 'accept_reading')}
                      >
                        Use the reading as it is
                      </Button>
                    ) : null}
                    <Button
                      variant="quiet"
                      pending={props.busy === `${g.sourceId}:not_relevant`}
                      onClick={() => props.onDecideDocument!(g.sourceId, 'not_relevant')}
                    >
                      Not part of this work
                    </Button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {d.layoutsApplied > 0 ? (
        <p className="desk-note">
          {d.layoutsApplied === 1 ? '1 document was' : `${d.layoutsApplied} documents were`} placed by a layout a person confirmed before.
        </p>
      ) : null}
      {recs
        .filter((r) => r.tolerance !== undefined)
        .map((r) => (
          <section key={`tol-${r.relationshipId ?? 'main'}`} className="desk-panel" aria-label={titled(r, 'Rounding')}>
            <h3>{titled(r, 'Rounding')}</h3>
            <p className="desk-note">{r.tolerance!.evidence}.</p>
            <div>
              <Button
                pending={props.busy === `tol:${r.relationshipId ?? 'main'}`}
                onClick={() => props.onTolerance(r.tolerance!.tolerance, r.relationshipId)}
              >
                Accept this tolerance
              </Button>
            </div>
          </section>
        ))}
    </div>
  );
}

/** Every record, by result, each pointing at its rows: for each relationship the workflow reconciles (G16). */
export function RecordsPanel(props: { d: ExtensionDetail; workspaceId: string }) {
  const rec = props.d.reconciliation;
  const recs = [...(rec !== undefined ? [rec] : []), ...props.d.alsoReconciliations];
  if (recs.every((r) => r.counts === undefined))
    return (
      <p className="desk-note">
        No records are compared yet. They appear here once the documents and {rec?.referenceName ?? 'the reference'} are related.
      </p>
    );
  return (
    <div className="desk-panel">
      {recs.map((r) => (
        <RelationshipRecords
          key={r.relationshipId ?? 'main'}
          rec={r}
          {...(recs.length > 1 ? { title: r.relationshipName ?? `${r.reportedName} against ${r.referenceName}` } : {})}
          workspaceId={props.workspaceId}
          extensionId={props.d.extensionId}
        />
      ))}
    </div>
  );
}

function RelationshipRecords(props: { rec: ReconciliationView; title?: string; workspaceId: string; extensionId: string }) {
  const rec = props.rec;
  const body =
    rec.counts === undefined ? (
      <p className="desk-note">{rec.coverageLabel}</p>
    ) : (
      <>
        <p className="desk-note">{rec.coverageLabel}</p>
        {rec.sinceLast !== undefined ? <p className="desk-note">{rec.sinceLast}</p> : null}
        <ul className="desk-counts" aria-label="Results">
          {Object.entries(rec.counts)
            .filter(([, n]) => n > 0)
            .map(([k, n]) => (
              <li key={k}>
                <strong>{n}</strong> {CATEGORY_LABEL[k] ?? k}
              </li>
            ))}
        </ul>
        <ResultsList
          workspaceId={props.workspaceId}
          extensionId={props.extensionId}
          {...(rec.relationshipId !== undefined ? { relationshipId: rec.relationshipId } : {})}
        />
        {rec.held.length > 0 || rec.duplicates.length > 0 ? (
          <section className="desk-panel" aria-label="Rows and files left out">
            <h3>Left out, and why</h3>
            <ul className="desk-needs">
              {rec.held.map((h) => (
                <li key={`h-${h.filename}`} className="desk-need">
                  <span className="desk-need-mark" data-tone="open" aria-hidden="true" />
                  <strong>{h.filename}</strong>
                  <span className="desk-need-why">{h.what}.</span>
                </li>
              ))}
              {rec.duplicates.map((h) => (
                <li key={`d-${h.filename}`} className="desk-need">
                  <span className="desk-need-mark" data-tone="open" aria-hidden="true" />
                  <strong>{h.filename}</strong>
                  <span className="desk-need-why">Has the same records as {h.sameAs}, so it is counted once.</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </>
    );
  if (props.title === undefined) return body;
  return (
    <section className="desk-panel" aria-label={props.title}>
      <h3>{props.title}</h3>
      {body}
    </section>
  );
}
