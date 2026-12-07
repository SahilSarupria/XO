/**
 * Phases 2.1–2.4 — workflow extensions in Studio: set one up from a goal, see each one's dashboard, what waits for a person, the
 * follow-ups and what XO suggests. Everything shown comes from the API; nothing here knows any industry.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type {
  CaseBoard,
  FollowUpPolicy,
  ChaserDraft,
  CompositionView,
  DashboardView,
  ExtensionView,
  SendOutcome,
  TileView,
} from '../platform/wire-ledgers';
import { Badge, Button, ProblemNotice, Skeleton, Spinner, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { StepsAndApprovals } from './StepsAndApprovals';
import { Accounts } from './SendSetup';
import { UnderstandingView } from './Understanding';

const ORIGIN: Readonly<Record<CompositionView['candidates'][number]['from'], string>> = {
  pattern: 'From the installed pack',
  variant: 'A variant of the pack’s design',
  model: 'Adapted to your documents by a model',
  constructed: 'Built by XO from your documents',
};

const money = (n: number, currency: string) =>
  `${currency === 'INR' ? '₹' : `${currency} `}${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const show = (v: unknown, type: string, currency: string): string =>
  v === undefined || v === null ? '' : type === 'money' && typeof v === 'number' ? money(v, currency) : String(v).replace(/_/g, ' ');

/** The extensions of a workspace, and setting a new one up from a goal. */
export function ExtensionsPanel(props: { workspaceId: string; canManage: boolean }) {
  const { client } = useSession();
  const list = useLoad(() => client.extensions(props.workspaceId), [props.workspaceId]);
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [another, setAnother] = useState(false);
  if (list.state.phase === 'error' && list.state.problem.kind === 'not_found') return null;
  const extensions = loadedValue(list.state) ?? [];
  const current = extensions.find((e) => e.extensionId === open);
  const compose = (
    <Compose
      workspaceId={props.workspaceId}
      canManage={props.canManage}
      onInstalled={(id) => {
        list.reload();
        setOpen(id);
        setAnother(false);
      }}
    />
  );
  // with workflows set up, they come first; setting up another is one click away rather than in the way
  const has = extensions.length > 0;
  return (
    <section className="stack" aria-labelledby="ext-h">
      <h3 id="ext-h">{has ? 'Your workflows' : 'Set up from a goal'}</h3>
      {!has ? compose : null}
      {list.state.phase === 'loading' ? <Skeleton label="Loading your extensions" rows={1} /> : null}
      {has ? (
        <ul className="stack" aria-label="Extensions">
          {extensions.map((e) => (
            <li key={e.extensionId} className="card stack">
              <div className="row">
                <strong>{e.name}</strong>
                <span className="muted small">{e.lastRunAt !== undefined ? `last run ${formatWhen(e.lastRunAt)}` : 'not run yet'}</span>
                {e.coverage !== undefined ? (
                  e.coverage.status === 'incomplete' ? (
                    <Badge tone="warning">Incomplete</Badge>
                  ) : e.coverage.status === 'complete' ? (
                    <Badge tone="success">Complete</Badge>
                  ) : null
                ) : e.unrouted > 0 ? (
                  <Badge tone="warning">
                    {e.unrouted === 1 ? '1 document it could not place' : `${e.unrouted} documents it could not place`}
                  </Badge>
                ) : null}
              </div>
              {e.coverage !== undefined && e.coverage.status === 'incomplete' ? <p className="small">{e.coverage.headline}</p> : null}
              <RunButton workspaceId={props.workspaceId} extension={e} onRan={list.reload} />
              <Button variant="quiet" onClick={() => setOpen(open === e.extensionId ? undefined : e.extensionId)}>
                {open === e.extensionId ? 'Close' : `Open ${e.name}`}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {current !== undefined ? <LedgerView workspaceId={props.workspaceId} extension={current} /> : null}
      {has ? (
        another ? (
          <div className="stack card">
            <h4>Set up another workflow from a goal</h4>
            {compose}
          </div>
        ) : (
          <Button variant="secondary" onClick={() => setAnother(true)}>
            Set up another workflow
          </Button>
        )
      ) : null}
      <StepsAndApprovals workspaceId={props.workspaceId} canManage={props.canManage} />
    </section>
  );
}

/** A goal becomes designs XO tested; the one a manager approves is installed. Also opened from the Ask box with the goal filled in. */
export function Compose(props: {
  workspaceId: string;
  canManage: boolean;
  initialGoal?: string;
  onInstalled: (extensionId: string) => void;
}) {
  const { client } = useSession();
  const [goal, setGoal] = useState(props.initialGoal ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [composition, setComposition] = useState<CompositionView | undefined>(undefined);
  const find = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.compose(props.workspaceId, goal.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setComposition(r.value);
  };
  const approve = async (digest: string, unscored: boolean, acknowledgeWarnings = false) => {
    if (composition === undefined) return;
    setBusy(true);
    const r = await client.approveComposition(props.workspaceId, composition.compositionId, digest, unscored, acknowledgeWarnings);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setComposition(undefined);
    setGoal('');
    props.onInstalled(r.value);
  };
  return (
    <div className="stack">
      <label className="stack">
        <span>What do you want XO to do?</span>
        <textarea
          rows={2}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="Create a reconciliation workflow for what our customers owe us"
        />
      </label>
      <div className="row">
        <Button variant="primary" pending={busy} disabled={goal.trim().length < 3} onClick={() => void find()}>
          Find a way to do it
        </Button>
      </div>
      {busy && composition === undefined ? <Spinner label="Composing and testing the designs" /> : null}
      {composition !== undefined ? (
        <div className="stack" aria-label="Designs XO found">
          {composition.modelUnavailable !== undefined ? <p className="muted small">{composition.modelUnavailable}.</p> : null}
          {composition.candidates.map((c) => {
            const usable = c.problems.length === 0 && (c.shadow === undefined || c.shadow.eligible);
            return (
              <div key={c.digest} className="card stack">
                <div className="row">
                  <strong>{c.name}</strong>
                  <span className="muted small">{ORIGIN[c.from]}</span>
                </div>
                {c.construction !== undefined ? <HowBuilt construction={c.construction} /> : null}
                {c.shadow !== undefined ? (
                  <p className="small">
                    On your labelled month: {c.shadow.correct} matched correctly, {c.shadow.falseMatches} wrong, {c.shadow.missed} missed
                    {c.shadow.unrouted > 0 ? `, ${c.shadow.unrouted} documents it could not place` : ''}.
                  </p>
                ) : (
                  <p className="small muted">Not tested on a labelled month of your documents.</p>
                )}
                {c.problems.length > 0 ? <p className="small">It does not hold together: {c.problems.slice(0, 3).join('; ')}.</p> : null}
                {c.shadow !== undefined && !c.shadow.eligible ? (
                  <p className="small">It matched something wrongly, so it cannot be used.</p>
                ) : null}
                {usable && props.canManage ? (
                  <Button
                    variant={c === composition.candidates[0] ? 'primary' : 'secondary'}
                    pending={busy}
                    onClick={() => void approve(c.digest, c.shadow === undefined, (c.construction?.warnings.length ?? 0) > 0)}
                  >
                    {(c.construction?.warnings.length ?? 0) > 0
                      ? 'I checked the points above: use this one'
                      : c.shadow === undefined
                        ? 'Use this one without a test month'
                        : 'Use this one'}
                  </Button>
                ) : null}
              </div>
            );
          })}
          {!props.canManage ? <p className="muted small">Someone who manages this workspace approves a design.</p> : null}
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function RunButton(props: { workspaceId: string; extension: ExtensionView; onRan: () => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const run = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.runExtension(props.workspaceId, props.extension.extensionId);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    // what the run understood comes first, so a run that read nothing is never mistaken for a clean one (ADR 0079)
    setSaid(
      r.value.coverage !== undefined && r.value.coverage.status !== 'complete'
        ? `Read ${r.value.read} documents. ${r.value.coverage.headline}`
        : `Read ${r.value.read} documents, made ${r.value.matched} matches${r.value.replies > 0 ? `, brought in ${r.value.replies} replies` : ''}${r.value.unrouted > 0 ? `; ${r.value.unrouted} it could not place` : ''}.`,
    );
    props.onRan();
  };
  return (
    <div className="stack">
      <Button pending={busy} onClick={() => void run()}>
        Run on new documents
      </Button>
      {said !== undefined ? (
        <p role="status" className="small">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function LedgerView(props: { workspaceId: string; extension: ExtensionView }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const ledgerId = props.extension.ledgerId;
  const [role, setRole] = useState<string | undefined>(undefined);
  const [evidence, setEvidence] = useState<{ title: string; ids: readonly string[] } | undefined>(undefined);
  const dash = useLoad(() => client.ledgerDashboard(ws, ledgerId, role), [ws, ledgerId, role]);
  const exceptions = useLoad(() => client.ledgerExceptions(ws, ledgerId), [ws, ledgerId]);
  const cases = useLoad(() => client.caseBoard(ws, ledgerId), [ws, ledgerId]);
  const suggestions = useLoad(() => client.ledgerSuggestions(ws, ledgerId), [ws, ledgerId]);
  const d = loadedValue(dash.state);
  // never false-green: while what arrived is not all understood, the numbers below are partial and are said to be
  const partial = d?.coverage !== undefined && d.coverage.status !== 'complete';
  return (
    <div className="stack" aria-label={props.extension.name}>
      <UnderstandingView workspaceId={ws} extensionId={props.extension.extensionId} onChanged={dash.reload} />
      {/* the coverage is shown once, above; the numbers below say they are partial while it is incomplete */}
      {partial ? (
        <p role="status" className="small">
          <Badge tone="warning">Partial</Badge> The numbers below cover only what XO understood: see what is missing above.
        </p>
      ) : null}
      {dash.state.phase === 'loading' ? <Skeleton label="Loading the dashboard" rows={2} /> : null}
      {dash.state.phase === 'error' ? <ProblemNotice problem={dash.state.problem} onRetry={dash.reload} /> : null}
      {d !== undefined ? (
        <section className="stack" aria-label="Dashboard">
          <div className="row" role="tablist" aria-label="Views">
            {d.roles.map((r) => (
              <Button
                key={r.role}
                variant={r.role === d.role ? 'secondary' : 'quiet'}
                aria-selected={r.role === d.role}
                role="tab"
                onClick={() => setRole(r.role)}
              >
                {r.title}
              </Button>
            ))}
          </div>
          <div className="stack">
            {d.tiles.map((t, i) => (
              <Tile
                key={`${t.title}-${i}`}
                tile={t}
                currency={d.currency}
                partial={partial}
                onOpen={(title, ids) => setEvidence({ title, ids })}
              />
            ))}
          </div>
          {evidence !== undefined ? (
            <Evidence
              workspaceId={ws}
              ledgerId={ledgerId}
              title={evidence.title}
              ids={evidence.ids}
              currency={d.currency}
              onClose={() => setEvidence(undefined)}
            />
          ) : null}
          <AskForChange workspaceId={ws} ledgerId={ledgerId} onChanged={dash.reload} />
        </section>
      ) : null}
      <section className="stack" aria-labelledby="exc-h">
        <h4 id="exc-h">Waiting for a person</h4>
        {(loadedValue(exceptions.state) ?? []).length === 0 && exceptions.state.phase === 'ready' ? (
          <p className="muted small">Nothing waits for a person.</p>
        ) : null}
        <ul className="stack">
          {(loadedValue(exceptions.state) ?? []).map((e) => (
            <li key={e.id} className="card stack">
              <span>{e.detail}</span>
              {e.suggestion !== undefined && e.receivedId !== undefined ? (
                <>
                  <span className="small muted">XO suggests: {e.suggestion.why}</span>
                  <Button
                    onClick={() =>
                      void client.acceptLedgerMatch(ws, ledgerId, e.receivedId!, e.suggestion!.allocations).then(() => {
                        exceptions.reload();
                        dash.reload();
                      })
                    }
                  >
                    Accept XO’s suggestion
                  </Button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      <Cases
        workspaceId={ws}
        ledgerId={ledgerId}
        board={loadedValue(cases.state)}
        currency={d?.currency ?? ''}
        onChanged={() => {
          cases.reload();
          dash.reload();
        }}
      />
      <section className="stack" aria-labelledby="sug-h">
        <h4 id="sug-h">What XO suggests</h4>
        {(loadedValue(suggestions.state) ?? []).length === 0 && suggestions.state.phase === 'ready' ? (
          <p className="muted small">No suggestion yet: XO suggests only what the work shows.</p>
        ) : null}
        <ul className="stack">
          {(loadedValue(suggestions.state) ?? []).map((s) => (
            <li key={s.id} className="card stack">
              <div className="row">
                <strong>{s.title}</strong>
                {s.status !== 'proposed' ? (
                  <Badge tone={s.status === 'adopted' ? 'success' : 'neutral'}>{s.status === 'adopted' ? 'Adopted' : 'Dismissed'}</Badge>
                ) : null}
              </div>
              <span>{s.action}</span>
              <ul className="small">
                {s.evidence.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
              <span className="small muted">
                About {s.minutesPerMonth} minutes a month: {s.basis}.
              </span>
              {s.status === 'proposed' ? (
                <div className="row">
                  <Button onClick={() => void client.decideSuggestion(ws, ledgerId, s.id, 'adopt').then(suggestions.reload)}>Adopt</Button>
                  <Button
                    variant="quiet"
                    onClick={() => void client.decideSuggestion(ws, ledgerId, s.id, 'dismiss').then(suggestions.reload)}
                  >
                    Dismiss
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Evidence(props: {
  workspaceId: string;
  ledgerId: string;
  title: string;
  ids: readonly string[];
  currency: string;
  onClose: () => void;
}) {
  const { client } = useSession();
  const load = useLoad(
    () => client.ledgerEvidence(props.workspaceId, props.ledgerId, props.ids),
    [props.workspaceId, props.ledgerId, props.ids.join(',')],
  );
  const items = loadedValue(load.state) ?? [];
  return (
    <section className="card stack" aria-label={`Evidence: ${props.title}`}>
      <div className="row">
        <strong>{props.title}</strong>
        <Button variant="quiet" onClick={props.onClose}>
          Close
        </Button>
      </div>
      {load.state.phase === 'loading' ? <Skeleton label="Loading the evidence" rows={2} /> : null}
      {load.state.phase === 'error' ? <ProblemNotice problem={load.state.problem} onRetry={load.reload} /> : null}
      <ul className="stack">
        {items.map((x) => (
          <li key={x.id} className="stack">
            <span>
              <strong>{x.reference}</strong> {x.party} · {money(x.amount, props.currency)} · {x.status.replace(/_/g, ' ')}
            </span>
            <span className="small">{x.because}</span>
            {x.evidence.map((e, i) => (
              <span key={i} className="small muted">
                {e.document}
                {e.where !== undefined ? ` (${e.where})` : ''}
                {e.quote !== undefined ? `: “${e.quote}”` : ''}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Tile(props: { tile: TileView; currency: string; partial?: boolean; onOpen: (title: string, ids: readonly string[]) => void }) {
  const t = props.tile;
  if (t.kind === 'metric')
    return (
      <div className="card stack" aria-label={t.title}>
        <span className="muted small">{t.title}</span>
        {/* a zero over a partial intake is not a result: it says nothing was recorded yet, never "0" */}
        {props.partial === true && t.value === 0 && t.count === 0 ? (
          <strong>— nothing recorded yet</strong>
        ) : (
          <strong>
            {t.format === 'money' ? money(t.value, props.currency) : t.value.toLocaleString('en-IN')}
            {props.partial === true ? ' (so far)' : ''}
          </strong>
        )}
        {t.itemIds.length > 0 ? (
          <Button variant="quiet" onClick={() => props.onOpen(t.title, t.itemIds)}>
            {t.count === 1 ? 'from 1 item' : `from ${t.count} items`}
          </Button>
        ) : (
          <span className="muted small">from no items</span>
        )}
      </div>
    );
  if (t.kind === 'bars') {
    const max = Math.max(1, ...t.bars.map((b) => b.value));
    return (
      <div className="card stack" aria-label={t.title}>
        <span className="muted small">{t.title}</span>
        {t.bars.length === 0 ? <span className="muted small">Nothing to show.</span> : null}
        <ul className="stack">
          {t.bars.map((b) => (
            <li key={b.label} className="row">
              <span>{b.label.replace(/_/g, ' ')}</span>
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-block',
                  height: '0.6em',
                  width: `${Math.round((b.value / max) * 160)}px`,
                  background: 'currentColor',
                  opacity: 0.35,
                }}
              />
              {b.itemIds.length > 0 ? (
                <Button
                  variant="quiet"
                  aria-label={`${b.label.replace(/_/g, ' ')}: show the items`}
                  onClick={() => props.onOpen(`${t.title}: ${b.label.replace(/_/g, ' ')}`, b.itemIds)}
                >
                  {t.format === 'money' ? money(b.value, props.currency) : b.value}
                </Button>
              ) : (
                <span>{t.format === 'money' ? money(b.value, props.currency) : b.value}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="card stack" aria-label={t.title}>
      <span className="muted small">
        {t.title}
        {t.total > t.rows.length ? ` (${t.rows.length} of ${t.total})` : ''}
      </span>
      {t.rows.length === 0 ? (
        <span className="muted small">Nothing here.</span>
      ) : (
        <table>
          <thead>
            <tr>
              {t.columns.map((c) => (
                <th key={c.field} scope="col">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r, i) => (
              <tr key={String(r['id'] ?? i)}>
                {t.columns.map((c) => (
                  <td key={c.field}>{show(r[c.field], c.type, props.currency)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function AskForChange(props: { workspaceId: string; ledgerId: string; onChanged: () => void }) {
  const { client } = useSession();
  const [request, setRequest] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const ask = async () => {
    setBusy(true);
    setProblem(undefined);
    const r = await client.askDashboard(props.workspaceId, props.ledgerId, request.trim());
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setRequest('');
    props.onChanged();
  };
  return (
    <div className="stack">
      <label className="stack">
        <span>Ask for a change to this dashboard</span>
        <input value={request} onChange={(e) => setRequest(e.target.value)} placeholder="Show what is overdue by customer" />
      </label>
      <div className="row">
        <Button pending={busy} disabled={request.trim() === ''} onClick={() => void ask()}>
          Change it
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function Cases(props: { workspaceId: string; ledgerId: string; board: CaseBoard | undefined; currency: string; onChanged: () => void }) {
  const { client } = useSession();
  const [draft, setDraft] = useState<ChaserDraft | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [approved, setApproved] = useState<ReadonlySet<string>>(new Set());
  const [outcomes, setOutcomes] = useState<readonly SendOutcome[] | undefined>(undefined);
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const accounts = useLoad(() => client.emailAccounts(props.workspaceId), [props.workspaceId]);
  const [sender, setSender] = useState<string | undefined>(undefined);
  const cases = props.board?.cases ?? [];
  const sending = props.board?.sending.state ?? 'off';
  const open = cases.filter((c) => c.status !== 'resolved');
  const waiting = open.flatMap((c) => (c.awaiting ?? []).map((d) => ({ caseId: c.caseId, party: c.party, draft: d })));
  const senders = (loadedValue(accounts.state) ?? []).filter((a) => a.state === 'active');
  const toggle = (id: string) =>
    setApproved((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const setSending = async (state: 'on' | 'off') => {
    setBusy(state);
    setProblem(undefined);
    const r = await client.setChaserSending(
      props.workspaceId,
      props.ledgerId,
      state,
      state === 'on' ? (sender ?? senders[0]?.credentialId) : undefined,
    );
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onChanged();
  };
  const send = async () => {
    setBusy('send');
    setProblem(undefined);
    const r = await client.sendChasers(
      props.workspaceId,
      props.ledgerId,
      waiting.filter((w) => approved.has(w.draft.draftId)).map((w) => ({ caseId: w.caseId, draftId: w.draft.draftId })),
    );
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setOutcomes(r.value);
    setApproved(new Set());
    props.onChanged();
  };
  return (
    <section className="stack" aria-labelledby="cases-h">
      <h4 id="cases-h">Follow-ups</h4>
      <FollowUpEditor
        workspaceId={props.workspaceId}
        ledgerId={props.ledgerId}
        policy={props.board?.followUp}
        parties={[...new Set(cases.map((c) => c.party))]}
        onSaved={props.onChanged}
      />
      <div className="row" aria-label="Sending">
        {sending === 'on' ? (
          <>
            <Badge tone="success">Sending approved chasers</Badge>
            <Button variant="danger" pending={busy === 'off'} onClick={() => void setSending('off')}>
              Stop sending
            </Button>
          </>
        ) : (
          <>
            <Badge tone="neutral">Not sending: chasers stay drafts</Badge>
            {senders.length > 0 ? (
              <>
                <label className="small">
                  Send from{' '}
                  <select value={sender ?? senders[0]!.credentialId} onChange={(e) => setSender(e.target.value)}>
                    {senders.map((a) => (
                      <option key={a.credentialId} value={a.credentialId}>
                        {a.accountLabel ?? a.provider}
                      </option>
                    ))}
                  </select>
                </label>
                <Button pending={busy === 'on'} onClick={() => void setSending('on')}>
                  Start sending
                </Button>
              </>
            ) : accounts.state.phase === 'ready' ? (
              // nothing to send from yet: connect an account here, without leaving the follow-ups
              <Accounts
                ws={props.workspaceId}
                accounts={senders}
                chosen={undefined}
                onChoose={setSender}
                reload={accounts.reload}
                allowed
                role={undefined}
                error={undefined}
              />
            ) : null}
          </>
        )}
      </div>
      {open.length === 0 ? <p className="muted small">Nothing to follow up.</p> : null}
      <ul className="stack">
        {open.map((c) => (
          <li key={c.caseId} className="card stack">
            <div className="row">
              <strong>{c.party}</strong>
              <span>{money(c.outstanding, props.currency)}</span>
              <Badge tone="neutral">{c.status.replace(/_/g, ' ')}</Badge>
            </div>
            <span className="small">Next: {c.next}</span>
            {c.query !== undefined ? (
              <div className="stack small" aria-label={`What ${c.party} is asked about`}>
                <span>
                  A formal letter asks {c.party} about {c.query.lines.length} record{c.query.lines.length === 1 ? '' : 's'} that differ from
                  your records{c.query.pattern !== undefined ? '. ' + c.query.pattern : '.'}
                </span>
                <ul className="stack">
                  {c.query.lines.map((l) => (
                    <li key={l.reference}>
                      <strong>{l.reference}</strong>:{' '}
                      {l.kind === 'not_reported'
                        ? `${money(l.expected ?? 0, props.currency)} expected, not on their statement`
                        : `${money(l.expected ?? 0, props.currency)} expected, ${money(l.stated ?? 0, props.currency)} on their statement`}
                      {l.why !== undefined ? <span className="muted"> {l.why}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {c.status === 'needs_chaser' || c.status === 'chase_again' || c.status === 'promise_broken' ? (
              <Button
                onClick={() =>
                  void client.draftChaser(props.workspaceId, props.ledgerId, c.caseId).then((r) => {
                    if (r.ok) {
                      setDraft(r.value);
                      props.onChanged();
                    } else setProblem(r.problem);
                  })
                }
              >
                {c.query !== undefined ? 'Draft the letter' : 'Draft a chaser'}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {waiting.length > 0 ? (
        <div className="stack" aria-label="Chasers to approve">
          <h5>Letters and chasers to approve</h5>
          {waiting.map((w) => (
            <div key={w.draft.draftId} className="card stack">
              <label className="row">
                <input
                  type="checkbox"
                  checked={approved.has(w.draft.draftId)}
                  onChange={() => toggle(w.draft.draftId)}
                  aria-label={`Approve the chaser to ${w.party}`}
                />
                <span className="small muted">To {w.draft.to.join(', ')}</span>
              </label>
              <strong>{w.draft.subject}</strong>
              <pre className="small" style={{ whiteSpace: 'pre-wrap' }}>
                {w.draft.body}
              </pre>
            </div>
          ))}
          <Button
            variant="primary"
            disabled={approved.size === 0 || sending !== 'on'}
            pending={busy === 'send'}
            onClick={() => void send()}
          >
            {sending === 'on' ? `Send ${approved.size} approved` : 'Sending is off'}
          </Button>
          <p className="small muted">
            Each chaser is checked against the ledger again just before it goes; one that is out of date is not sent.
          </p>
        </div>
      ) : draft !== undefined ? (
        <div className="card stack" aria-label="Drafted chaser">
          <span className="small muted">To {draft.to.join(', ')}</span>
          <strong>{draft.subject}</strong>
          <pre className="small" style={{ whiteSpace: 'pre-wrap' }}>
            {draft.body}
          </pre>
        </div>
      ) : null}
      {outcomes !== undefined ? (
        <ul className="small" aria-label="What was sent">
          {outcomes.map((o) => (
            <li key={o.draftId}>{o.outcome === 'sent' ? 'Sent.' : `Not sent (${o.outcome}): ${o.why ?? ''}`}</li>
          ))}
        </ul>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

/** What a design XO built compares, and the evidence for each choice, so a person approves it knowing why (ADR 0080). */
const DEFAULT_SUBJECT = 'Outstanding: {count} items, {currency} {total}';
const DEFAULT_BODY =
  'Hello {party},\n\nOur records show these items are still outstanding:\n{items}\n\nTotal: {currency} {total}.\n\nPlease arrange payment, or tell us if any of these is held up, and quote {case} in your reply.\n\nThank you.';

/**
 * Who chasers go to for each party, what they say and when: the ledger's follow-up policy. A party with no address gets no chaser;
 * its case asks a person instead. Nothing here sends anything.
 */
function FollowUpEditor(props: {
  workspaceId: string;
  ledgerId: string;
  policy: FollowUpPolicy | null | undefined;
  parties: readonly string[];
  onSaved: () => void;
}) {
  const { client } = useSession();
  const p = props.policy ?? undefined;
  const [open, setOpen] = useState(false);
  const known = [...new Set([...props.parties, ...Object.keys(p?.contacts ?? {})])].sort((a, b) => a.localeCompare(b));
  const [contacts, setContacts] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(p?.contacts ?? {}).map(([k, v]) => [k, v.join(', ')])),
  );
  const [extra, setExtra] = useState<string[]>([]);
  const [newParty, setNewParty] = useState('');
  const [subject, setSubject] = useState(p?.subject ?? DEFAULT_SUBJECT);
  const [body, setBody] = useState(p?.body ?? DEFAULT_BODY);
  const [chaseAfter, setChaseAfter] = useState(String(p?.chaseAfterDaysOverdue ?? 0));
  const [rechase, setRechase] = useState(String(p?.rechaseAfterDays ?? 7));
  const [escalateAfter, setEscalateAfter] = useState(String(p?.escalateAfterChasers ?? 2));
  const [escalateTo, setEscalateTo] = useState(p?.escalateTo ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [saved, setSaved] = useState(false);
  const parties = [...known, ...extra.filter((x) => !known.includes(x))];
  const withAddress = Object.values(p?.contacts ?? {}).filter((a) => a.length > 0).length;
  const save = async () => {
    setBusy(true);
    setProblem(undefined);
    const addresses = Object.fromEntries(
      Object.entries(contacts)
        .map(
          ([k, v]) =>
            [
              k,
              v
                .split(/[,;\s]+/)
                .map((x) => x.trim())
                .filter((x) => x !== ''),
            ] as const,
        )
        .filter(([, v]) => v.length > 0),
    );
    const r = await client.setFollowUp(props.workspaceId, props.ledgerId, {
      contacts: addresses,
      subject,
      body,
      chaseAfterDaysOverdue: Number(chaseAfter) || 0,
      rechaseAfterDays: Number(rechase) || 7,
      escalateAfterChasers: Number(escalateAfter) || 2,
      ...(escalateTo.trim() !== '' ? { escalateTo: escalateTo.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setSaved(true);
    setOpen(false);
    props.onSaved();
  };
  return (
    <div className="stack" aria-label="Who chasers go to">
      <div className="row">
        <span className="small">
          {props.policy === null
            ? 'Follow-up is not set up yet: no chasers are drafted until it is.'
            : p === undefined
              ? ''
              : `Chasers go to ${withAddress} part${withAddress === 1 ? 'y' : 'ies'} at the addresses set here; any other party's case asks a person.`}
          {saved ? ' Saved.' : ''}
        </span>
        <Button variant="secondary" onClick={() => setOpen((x) => !x)}>
          {open ? 'Close' : 'Who chasers go to and what they say'}
        </Button>
      </div>
      {open ? (
        <div className="card stack">
          <p className="small muted">
            Write each party’s name exactly as XO shows it. Separate several addresses with commas. Leave a party empty and its overdue
            items ask a person instead.
          </p>
          <table className="small">
            <thead>
              <tr>
                <th>Party</th>
                <th>Addresses</th>
              </tr>
            </thead>
            <tbody>
              {parties.map((party) => (
                <tr key={party}>
                  <td>{party}</td>
                  <td>
                    <input
                      className="input"
                      aria-label={`Addresses for ${party}`}
                      value={contacts[party] ?? ''}
                      onChange={(e) => setContacts((c) => ({ ...c, [party]: e.target.value }))}
                      placeholder="name@company.example"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row">
            <input
              className="input"
              aria-label="Another party"
              value={newParty}
              onChange={(e) => setNewParty(e.target.value)}
              placeholder="Another party, as XO names it"
            />
            <Button
              variant="quiet"
              disabled={newParty.trim() === ''}
              onClick={() => {
                setExtra((x) => [...x, newParty.trim()]);
                setNewParty('');
              }}
            >
              Add party
            </Button>
          </div>
          <label className="stack small">
            <span>Subject</span>
            <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="stack small">
            <span>Message</span>
            <textarea rows={7} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <p className="small muted">
            These fill themselves in: {'{party}'}, {'{items}'}, {'{count}'}, {'{total}'}, {'{currency}'} and {'{case}'}.
          </p>
          <div className="row small">
            <label>
              First chaser{' '}
              <input className="input" style={{ width: '4em' }} value={chaseAfter} onChange={(e) => setChaseAfter(e.target.value)} /> days
              after an item is overdue
            </label>
            <label>
              again every <input className="input" style={{ width: '4em' }} value={rechase} onChange={(e) => setRechase(e.target.value)} />{' '}
              days
            </label>
            <label>
              hand to a person after{' '}
              <input className="input" style={{ width: '4em' }} value={escalateAfter} onChange={(e) => setEscalateAfter(e.target.value)} />{' '}
              chasers
            </label>
          </div>
          <label className="stack small">
            <span>Who it is handed to</span>
            <input
              className="input"
              value={escalateTo}
              onChange={(e) => setEscalateTo(e.target.value)}
              placeholder="the person who approves follow-ups"
            />
          </label>
          <div className="row">
            <Button variant="primary" pending={busy} disabled={subject.trim() === '' || body.trim() === ''} onClick={() => void save()}>
              Save follow-up
            </Button>
          </div>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function HowBuilt(props: { construction: NonNullable<CompositionView['candidates'][number]['construction']> }) {
  const c = props.construction;
  return (
    <div className="stack small" aria-label="How XO built it">
      {c.ledger !== undefined ? (
        <>
          <p>
            Keeps a ledger of what is owed in <strong>{c.reference}</strong> (“{c.amount.reference}”
            {c.party !== undefined ? `, by “${c.party}”` : ''}) and what came in from <strong>{c.reported}</strong> (“{c.amount.reported}”
            on “{c.ledger.receivedDate}”), matched by “{c.key.reported}” to “{c.key.reference}”. Items fall due on {c.ledger.due}.
          </p>
          <p>
            {c.ledger.contacts.length > 0
              ? `Chasers would go to ${c.ledger.contacts.length} of ${c.ledger.parties} parties, only at these addresses, and only after a person approves each one: `
              : 'No addresses were found, so overdue items open cases for a person to follow up.'}
            {c.ledger.contacts.map((x) => `${x.party} (${x.addresses.join(', ')})`).join('; ')}
          </p>
        </>
      ) : (
        <p>
          Checks each <strong>{c.reported}</strong> record against the <strong>{c.reference}</strong>: “{c.key.reported}” matched to “
          {c.key.reference}”, comparing “{c.amount.reported}” with “{c.amount.reference}”
          {c.party !== undefined ? `, and “${c.party}” says whose each record is` : ''}.
        </p>
      )}
      <ul className="muted">
        {c.evidence.map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      {c.warnings.length > 0 ? (
        <div role="alert" className="stack">
          <strong>Check before using it</strong>
          <ul>
            {c.warnings.map((w) => (
              <li key={w}>{w.charAt(0).toUpperCase() + w.slice(1)}.</li>
            ))}
          </ul>
        </div>
      ) : null}
      {c.overruled.length > 0 ? <p>Not followed: {c.overruled.join('; ')}.</p> : null}
      {c.unused.length > 0 ? <p className="muted">Not used: {c.unused.join(', ')}.</p> : null}
      {c.notConstructed.length > 0 ? <p className="muted">Not built: {c.notConstructed.join('; ')}.</p> : null}
    </div>
  );
}
