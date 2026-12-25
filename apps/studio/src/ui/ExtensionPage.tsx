/**
 * A workflow on the Workflows screen: its card in the list, and its own page. The page leads with where things stand (one
 * sentence, the position bar, the figures), then tabs for who stands where, what needs a person, every record, the letters
 * and chasers, the payments, and how it is set up. Nothing here decides anything: every action is the platform's own.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { ExtensionView } from '../platform/wire-ledgers';
import type { ExtensionDetail } from '../platform/wire-understanding';
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { LearningPanel } from './LearningPanel';
import { Figure, PositionBar, State, moneyMinor, plural, type BarSegment } from './desk';
import { PartyTable, NeedsPanel, RecordsPanel, segmentsOf } from './ExtensionSections';
import { LedgerView } from './ExtensionsPanel';
import { RememberedLayouts } from './Understanding';
import { StepsAndApprovals } from './StepsAndApprovals';
import { STATE_LABEL, STATE_TONE, WorkflowLifecycle } from './WorkflowLifecycle';
import { DeskProgress } from './DeskProgress';
import { PilotPanel } from './PilotPanel';
import { Icon } from './icons';

/** A goal as written, as a sentence: capital first, full stop last. */
const sentence = (t: string) => {
  const s = t.trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};

type Tab = 'overview' | 'needs' | 'records' | 'followups' | 'payments' | 'progress' | 'pilot' | 'learning' | 'lifecycle' | 'setup';

/** What the figures and the bar say, from the extension's detail and its cases. */
/** "Supplier" → "suppliers", "Party" → "parties", "Branch" → "branches". */
function pluralOf(label: string): string {
  const w = label.toLowerCase();
  if (/[^aeiou]y$/.test(w)) return `${w.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(w)) return `${w}es`;
  return `${w}s`;
}

export function standing(d: ExtensionDetail | undefined, lettersWaiting: number) {
  const rec = d?.reconciliation;
  const parties = rec?.parties ?? [];
  const segs: Record<BarSegment['tone'], number> = { agree: 0, short: 0, higher: 0, held: 0, only: 0, open: 0 };
  for (const p of parties) for (const s of segmentsOf(p)) segs[s.tone] += s.n;
  const needs =
    (d?.questions.length ?? 0) +
    (d?.coverage.gaps.filter((g) => g.kind !== 'awaiting_reference' && g.kind !== 'awaiting_confirmation').length ?? 0) +
    [...(rec !== undefined ? [rec] : []), ...(d?.alsoReconciliations ?? [])].filter(
      (r) => r.relationship.status === 'awaiting_confirmation',
    ).length;
  return {
    segments: [
      { tone: 'agree', n: segs.agree, label: 'agree' },
      { tone: 'short', n: segs.short, label: 'short' },
      { tone: 'higher', n: segs.higher, label: 'higher' },
      { tone: 'held', n: segs.held, label: 'disputed' },
      { tone: 'only', n: segs.only, label: 'on one side only, nothing due' },
      { tone: 'open', n: segs.open, label: 'waiting for a reference' },
    ] as BarSegment[],
    short: parties.reduce((a, p) => a + p.shortTotal, 0),
    higher: parties.reduce((a, p) => a + p.overTotal, 0),
    shortRecords: segs.short,
    higherRecords: segs.higher,
    reconciled: rec?.records.reconciled ?? 0,
    reported: rec?.records.reported ?? 0,
    parties: parties.length,
    partiesReconciled: parties.filter((p) => p.reconciled).length,
    needs,
    letters: lettersWaiting,
  };
}

const waitingLetters = (board: { cases: readonly { status: string; awaiting?: readonly unknown[] }[] } | undefined) =>
  (board?.cases ?? []).filter((c) => c.status !== 'resolved').reduce((n, c) => n + (c.awaiting?.length ?? 0), 0);

/** The list's card: what the workflow is for, where it stands, and the way in. */
export function WorkflowCard(props: { workspaceId: string; extension: ExtensionView; onOpen: () => void; run: React.ReactNode }) {
  const { client } = useSession();
  const e = props.extension;
  const detail = useLoad(() => client.extensionDetail(props.workspaceId, e.extensionId), [props.workspaceId, e.extensionId, e.lastRunAt]);
  const board = useLoad(() => client.caseBoard(props.workspaceId, e.ledgerId), [props.workspaceId, e.ledgerId, e.lastRunAt]);
  const d = loadedValue(detail.state);
  const s = standing(d, waitingLetters(loadedValue(board.state)));
  return (
    <article className="desk-flow" aria-labelledby={`flow-${e.extensionId}`}>
      <div className="desk-flow-top">
        <div>
          <h3 id={`flow-${e.extensionId}`}>{e.name}</h3>
          {e.goal !== '' ? <p className="desk-flow-goal">{sentence(e.goal)}</p> : null}
        </div>
        <div className="desk-flow-states">
          {e.lifecycle !== undefined && e.lifecycle.state !== 'live' ? (
            <State tone={STATE_TONE[e.lifecycle.state]}>{STATE_LABEL[e.lifecycle.state]}</State>
          ) : null}
          {e.lifecycle?.draft !== undefined && e.lifecycle.published !== 'unpublished' ? <State tone="xo">Change in progress</State> : null}
          {e.coverage?.status === 'incomplete' ? <State tone="person">Incomplete</State> : null}
          {e.coverage?.status === 'complete' ? <State tone="agree">Complete</State> : null}
          {s.needs > 0 ? <State tone="person">Needs you: {s.needs}</State> : <State tone="neutral">Nothing waits for you</State>}
        </div>
      </div>
      {/* incomplete is said before any number */}
      {d?.reconciliation !== undefined && e.coverage !== undefined ? <p className="desk-flow-status">{e.coverage.headline}</p> : null}
      {d?.reconciliation !== undefined ? <PositionBar segments={s.segments} legend label="Records" /> : null}
      {d?.reconciliation !== undefined ? (
        <dl className="desk-flow-numbers">
          <div>
            <dt>records reconciled</dt>
            <dd>
              {s.reconciled} of {s.reported}
            </dd>
          </div>
          <div>
            <dt>short of {d.reconciliation.referenceName}</dt>
            <dd>{moneyMinor(s.short, d.reconciliation.currency)}</dd>
          </div>
          <div>
            <dt>higher than {d.reconciliation.referenceName}</dt>
            <dd>{moneyMinor(s.higher, d.reconciliation.currency)}</dd>
          </div>
          <div>
            <dt>{s.letters === 1 ? 'letter to approve' : 'letters to approve'}</dt>
            <dd>{s.letters}</dd>
          </div>
        </dl>
      ) : (
        <p className="desk-note">{e.coverage?.headline ?? 'Not run yet.'}</p>
      )}
      <div className="desk-flow-foot">
        <span>
          {e.lifecycle?.liveVersion !== undefined ? `Version ${e.lifecycle.liveVersion} · ` : ''}
          {e.lastRunAt !== undefined ? `Last run ${formatWhen(e.lastRunAt)}` : 'Not run yet'}
        </span>
        <div className="desk-actions">
          {props.run}
          <Button variant="primary" onClick={props.onOpen} data-wf-open={e.extensionId}>
            Open {e.name}
          </Button>
        </div>
      </div>
    </article>
  );
}

export function ExtensionPage(props: {
  workspaceId: string;
  extension: ExtensionView;
  canManage: boolean;
  role?: WorkspaceRole | undefined;
  run: React.ReactNode;
  onBack: () => void;
  /** ADR 0088: something about the workflow changed (a version, its state): the list reloads. */
  onChanged?: () => void;
  onOpenWorkflow?: (extensionId: string) => void;
}) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const e = props.extension;
  const [chosen, setTab] = useState<Tab | undefined>(undefined);
  const [tick, setTick] = useState(0);
  const detail = useLoad(() => client.extensionDetail(ws, e.extensionId), [ws, e.extensionId, e.lastRunAt, tick]);
  const board = useLoad(() => client.caseBoard(ws, e.ledgerId), [ws, e.ledgerId, e.lastRunAt, tick]);
  const [current, setCurrent] = useState<ExtensionDetail | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const d = current ?? loadedValue(detail.state);
  const s = standing(d, waitingLetters(loadedValue(board.state)));
  const act = async (key: string, f: () => ReturnType<typeof client.extensionDetail>) => {
    setBusy(key);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setCurrent(r.value);
    setTick((t) => t + 1);
  };
  const rec = d?.reconciliation;
  // an XO without document understanding still has the workflow's payments, follow-ups and setup
  const unread = detail.state.phase === 'error' && detail.state.problem.kind === 'not_found';
  // a workflow that reconciles opens on where each party stands; one that tracks payments opens on its payments
  // ... unless nothing is reconciled yet and something waits for a person: then it opens on what needs you
  const tab: Tab =
    chosen ?? (s.needs > 0 && (rec === undefined || s.reported === 0) ? 'needs' : rec !== undefined ? 'overview' : 'payments');
  const payments = { id: 'payments' as const, label: 'Payments' };
  const tabs: { id: Tab; label: string; count?: number; tone?: 'xo' }[] = [
    ...(rec !== undefined ? [{ id: 'overview' as const, label: `By ${rec.partyLabel.toLowerCase()}` }] : [payments]),
    { id: 'needs', label: 'Needs you', ...(s.needs > 0 ? { count: s.needs } : {}) },
    ...(rec !== undefined ? [{ id: 'records' as const, label: 'Records' }] : []),
    { id: 'followups', label: 'Letters and chasers', ...(s.letters > 0 ? { count: s.letters, tone: 'xo' as const } : {}) },
    ...(rec !== undefined ? [payments] : []),
    { id: 'progress', label: 'How it is going' },
    { id: 'pilot', label: 'Pilot' },
    { id: 'learning', label: 'What XO learned' },
    {
      id: 'lifecycle',
      label: 'Versions and runs',
      ...(e.lifecycle?.draft !== undefined ? { count: 1, tone: 'xo' as const } : {}),
    },
    { id: 'setup', label: 'Setup' },
  ];
  return (
    <div className="desk" aria-label={e.name}>
      <button type="button" className="desk-back" onClick={props.onBack}>
        <Icon name="back" size={16} /> Workflows
      </button>
      <header className="desk-head">
        <div>
          <h2>
            {e.name}{' '}
            {e.lifecycle !== undefined && e.lifecycle.state !== 'live' ? (
              <State tone={STATE_TONE[e.lifecycle.state]}>{STATE_LABEL[e.lifecycle.state]}</State>
            ) : null}
          </h2>
          <p className="desk-lede">
            {e.goal !== '' ? sentence(e.goal) : 'A workflow XO runs on your documents.'}
            {e.lastRunAt !== undefined ? ` Last run ${formatWhen(e.lastRunAt)}.` : ''}
          </p>
        </div>
        <div className="desk-actions">{props.run}</div>
      </header>
      {d === undefined && !unread ? (
        detail.state.phase === 'error' ? (
          <ProblemNotice problem={detail.state.problem} onRetry={detail.reload} />
        ) : (
          <Skeleton label="Loading where things stand" rows={3} />
        )
      ) : (
        <>
          {d !== undefined ? (
            <p className="desk-status" role="status">
              {d.coverage.headline}
            </p>
          ) : null}
          {rec !== undefined ? (
            <>
              <PositionBar segments={s.segments} legend label="Records" />
              <div className="desk-figures" aria-label="Figures">
                <Figure
                  label="records reconciled"
                  value={`${s.reconciled} of ${s.reported}`}
                  sub={`${s.partiesReconciled} of ${s.parties} ${pluralOf(rec.partyLabel)}`}
                />
                <Figure label="agree" value={s.segments[0]!.n} tone="agree" sub="exactly" />
                <Figure
                  label={`short of ${rec.referenceName}`}
                  value={moneyMinor(s.short, rec?.currency)}
                  tone="short"
                  sub={plural(s.shortRecords, 'record', 'records')}
                />
                <Figure
                  label={`higher than ${rec.referenceName}`}
                  value={moneyMinor(s.higher, rec?.currency)}
                  tone="higher"
                  sub={plural(s.higherRecords, 'record', 'records')}
                />
                <Figure
                  label={s.letters === 1 ? 'letter to approve' : 'letters to approve'}
                  value={s.letters}
                  tone={s.letters > 0 ? 'person' : undefined}
                  sub="nothing is sent before you approve"
                />
              </div>
            </>
          ) : null}
          <div className="desk-tabs" role="tablist" aria-label="Workflow views">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                className="desk-tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => setTab(t.id)}
              >
                {t.label}
                {t.count !== undefined ? (
                  <span className="desk-count" data-tone={t.tone}>
                    {t.count}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="desk-panel">
            {problem !== undefined && tab !== 'needs' ? <ProblemNotice problem={problem} /> : null}
            {tab === 'overview' ? (
              <>
                {rec !== undefined && rec.parties.length > 0 ? (
                  <PartyTable
                    parties={rec.parties}
                    referenceName={rec.referenceName}
                    partyLabel={rec.partyLabel}
                    {...(rec.currency !== undefined ? { currency: rec.currency } : {})}
                    busy={busy}
                    onDispute={(decision, key, why) =>
                      void act(`dispute:${key}`, () => client.disputeRecord(ws, e.extensionId, decision, key, why))
                    }
                  />
                ) : (
                  <p className="desk-note">
                    {rec?.coverageLabel ??
                      'Nothing is reconciled yet. Run the workflow on your documents, and answer what XO asks under Needs you.'}
                  </p>
                )}
                {/* G16: each further relationship the workflow reconciles, by sender, under its own name */}
                {(d?.alsoReconciliations ?? []).map((r) => (
                  <section key={r.relationshipId} className="desk-panel" aria-label={r.relationshipName ?? r.relationshipId}>
                    <h3>{r.relationshipName ?? `${r.reportedName} against ${r.referenceName}`}</h3>
                    {r.parties.length > 0 ? (
                      <PartyTable
                        parties={r.parties}
                        referenceName={r.referenceName}
                        partyLabel={r.partyLabel}
                        {...(r.currency !== undefined ? { currency: r.currency } : {})}
                        busy={busy}
                        onDispute={(decision, key, why) =>
                          void act(`dispute:${r.relationshipId}:${key}`, () =>
                            client.disputeRecord(ws, e.extensionId, decision, key, why, r.relationshipId),
                          )
                        }
                      />
                    ) : (
                      <p className="desk-note">{r.coverageLabel}</p>
                    )}
                  </section>
                ))}
              </>
            ) : null}
            {tab === 'needs' ? (
              <>
                {d !== undefined ? (
                  <NeedsPanel
                    d={d}
                    replay={{ workspaceId: ws, extensionId: e.extensionId }}
                    busy={busy}
                    problem={problem}
                    onAnswer={(sourceId, schemaId, columnMaps) =>
                      void act(`${sourceId}:${schemaId}`, () =>
                        client.answerQuestion(ws, e.extensionId, sourceId, {
                          decision: 'confirm',
                          schemaId,
                          ...(columnMaps !== undefined ? { columnMaps } : {}),
                        }),
                      )
                    }
                    onSetAside={(sourceId) =>
                      void act(`${sourceId}:aside`, () => client.answerQuestion(ws, e.extensionId, sourceId, { decision: 'set_aside' }))
                    }
                    onDecideDocument={(sourceId, decision) =>
                      void act(`${sourceId}:${decision === 'accept_reading' ? 'accept' : 'not_relevant'}`, () =>
                        client.decideWaitingDocument(ws, e.extensionId, sourceId, decision),
                      )
                    }
                    onRelationship={(a, b, rel) =>
                      void act(`rel:${rel ?? 'main'}`, () => client.confirmRelationship(ws, e.extensionId, a, b, rel))
                    }
                    onTolerance={(t, rel) => void act(`tol:${rel ?? 'main'}`, () => client.acceptTolerance(ws, e.extensionId, t, rel))}
                  />
                ) : null}
                <LedgerView workspaceId={ws} extension={e} section="waiting" onChanged={() => setTick((t) => t + 1)} />
              </>
            ) : null}
            {tab === 'records' && d !== undefined ? <RecordsPanel d={d} workspaceId={ws} /> : null}
            {tab === 'followups' ? (
              <LedgerView workspaceId={ws} extension={e} section="followups" onChanged={() => setTick((t) => t + 1)} />
            ) : null}
            {tab === 'payments' ? <LedgerView workspaceId={ws} extension={e} section="payments" /> : null}
            {tab === 'progress' ? <DeskProgress workspaceId={ws} ledgerId={e.ledgerId} /> : null}
            {tab === 'pilot' ? <PilotPanel workspaceId={ws} ledgerId={e.ledgerId} ledgerName={e.name} role={props.role} /> : null}
            {tab === 'learning' ? (
              <LearningPanel
                workspaceId={ws}
                extensionId={e.extensionId}
                schemaIds={[
                  ...new Set([
                    ...Object.values(d?.placed ?? {}).map((x) => x.schemaId),
                    ...(d?.reconcileRoles !== undefined ? [d.reconcileRoles.reference, d.reconcileRoles.reported] : []),
                  ]),
                ]}
                refresh={tick}
              />
            ) : null}
            {tab === 'lifecycle' ? (
              <WorkflowLifecycle
                workspaceId={ws}
                extensionId={e.extensionId}
                onChanged={() => {
                  setTick((t) => t + 1);
                  props.onChanged?.();
                }}
                {...(props.onOpenWorkflow !== undefined ? { onOpenWorkflow: props.onOpenWorkflow } : {})}
              />
            ) : null}
            {tab === 'setup' ? (
              <>
                <LedgerView workspaceId={ws} extension={e} section="suggestions" />
                <StepsAndApprovals workspaceId={ws} canManage={props.canManage} />
                <RememberedLayouts workspaceId={ws} />
              </>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
