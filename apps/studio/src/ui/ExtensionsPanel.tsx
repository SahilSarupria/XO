/**
 * Phases 2.1–2.4 — workflow extensions in Studio: set one up from a goal, see each one's dashboard, what waits for a person, the
 * follow-ups and what XO suggests. Everything shown comes from the API; nothing here knows any industry.
 */
import type { WorkspaceRole } from '../platform/wire';
import { useEffect, useState } from 'react';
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
import { ExtensionPage, WorkflowCard } from './ExtensionPage';
import { State } from './desk';
import { Compose } from './ComposeDesigns';
import { CaseActions, FindReplies, ResolvedCases } from './CaseActions';
import { Disclosure } from './kit';

export { Compose };
import '../styles/lifecycle.css';
import { formatMoney, formatNumber } from '../domain/locale';

const money = (n: number, currency: string) => formatMoney(n, currency);
const show = (v: unknown, type: string, currency: string): string =>
  v === undefined || v === null ? '' : type === 'money' && typeof v === 'number' ? money(v, currency) : String(v).replace(/_/g, ' ');

/** The extensions of a workspace, and setting a new one up from a goal. */
export function ExtensionsPanel(props: {
  workspaceId: string;
  canManage: boolean;
  /** The caller's role, so actions a role does not include are shown as unavailable with why. */
  role?: WorkspaceRole | undefined;
  /** The workflow whose page is open, when the screen around it keeps that (it steps aside while one is open). */
  openId?: string | undefined;
  onOpenId?: (id: string | undefined) => void;
  /** Told how many workflows there are, so a first-run guide is not shown under them. */
  onCount?: (n: number) => void;
  /** Only the workflows: setting up a new one happens elsewhere (the New workflow sheet). */
  listOnly?: boolean;
  /** Changed whenever something outside may have added a workflow: the list is read again. */
  refresh?: number;
}) {
  const { client } = useSession();
  const list = useLoad(() => client.extensions(props.workspaceId), [props.workspaceId]);
  const [own, setOwn] = useState<string | undefined>(undefined);
  const open = props.onOpenId !== undefined ? props.openId : own;
  const [another, setAnother] = useState(false);
  const extensions = loadedValue(list.state) ?? [];
  const { refresh } = props;
  const reloadList = list.reload;
  useEffect(() => {
    if (refresh !== undefined && refresh > 0) reloadList();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when told
  }, [refresh]);
  // workflows built from a goal count too: the first-run guide is not shown under them
  const [built, setBuilt] = useState(0);
  const count = extensions.length;
  const { onCount } = props;
  useEffect(() => {
    if (list.state.phase === 'ready') onCount?.(count + built);
  }, [count, built, list.state.phase, onCount]);
  const setOpen = (id: string | undefined) => {
    if (props.onOpenId !== undefined) props.onOpenId(id);
    else setOwn(id);
    window.scrollTo?.({ top: 0 });
  };
  if (list.state.phase === 'error' && list.state.problem.kind === 'not_found') return null;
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
  const run = (e: ExtensionView) => <RunButton workspaceId={props.workspaceId} extension={e} onRan={list.reload} />;
  if (current !== undefined)
    return (
      <ExtensionPage
        workspaceId={props.workspaceId}
        extension={current}
        canManage={props.canManage}
        role={props.role}
        run={run(current)}
        onBack={() => setOpen(undefined)}
        onChanged={list.reload}
        onOpenWorkflow={(id) => {
          list.reload();
          setOpen(id);
        }}
      />
    );
  // with workflows set up, they come first; setting up another is one click away rather than in the way
  const has = count > 0;
  return (
    <section className="desk" aria-labelledby="ext-h">
      {has || props.listOnly === true ? (
        <h3 id="ext-h" className="visually-hidden">
          Your workflows
        </h3>
      ) : (
        <h3 id="ext-h">Set up from a goal</h3>
      )}
      {!has && props.listOnly !== true ? compose : null}
      {list.state.phase === 'loading' ? <Skeleton label="Loading your extensions" rows={1} /> : null}
      {has ? (
        <ul className="desk" aria-label="Extensions" style={{ listStyle: 'none', padding: 0, margin: 0, gap: 'var(--s-4)' }}>
          {extensions
            .filter((e) => e.lifecycle?.state !== 'archived')
            .map((e) => (
              <li key={e.extensionId}>
                <WorkflowCard workspaceId={props.workspaceId} extension={e} run={run(e)} onOpen={() => setOpen(e.extensionId)} />
              </li>
            ))}
        </ul>
      ) : null}
      {extensions.some((e) => e.lifecycle?.state === 'archived') ? (
        <details className="desk-flow">
          <summary>Archived ({extensions.filter((e) => e.lifecycle?.state === 'archived').length})</summary>
          <ul className="lc-deps">
            {extensions
              .filter((e) => e.lifecycle?.state === 'archived')
              .map((e) => (
                <li key={e.extensionId}>
                  <button type="button" className="lc-link" onClick={() => setOpen(e.extensionId)}>
                    {e.name}
                  </button>
                </li>
              ))}
          </ul>
        </details>
      ) : null}
      {has && props.listOnly !== true ? (
        <Templates
          workspaceId={props.workspaceId}
          onMade={(id) => {
            list.reload();
            setOpen(id);
          }}
        />
      ) : null}
      {has && props.listOnly !== true ? (
        another ? (
          <div className="desk-flow">
            <h3>Set up another workflow from a goal</h3>
            {compose}
          </div>
        ) : (
          <div>
            <Button variant="secondary" onClick={() => setAnother(true)}>
              Set up another workflow
            </Button>
          </div>
        )
      ) : null}
      {/* workflows built from a goal stay listed whether or not other workflows exist (ADR 0095 §WS1 defect) */}
      <StepsAndApprovals
        key={props.refresh ?? 0}
        workspaceId={props.workspaceId}
        canManage={props.canManage}
        onCount={setBuilt}
        form={props.listOnly !== true}
      />
    </section>
  );
}

/** A goal becomes designs XO tested; the one a manager approves is installed. Also opened from the Ask box with the goal filled in. */
/** ADR 0088: start a workflow from a template (the workspace's own, or a proven pattern): a new draft that runs once published. */
export function Templates(props: { workspaceId: string; onMade: (extensionId: string) => void; expanded?: boolean }) {
  const { client } = useSession();
  const list = useLoad(() => client.workflowTemplates(props.workspaceId), [props.workspaceId]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const templates = loadedValue(list.state) ?? [];
  if (templates.length === 0)
    return props.expanded === true && list.state.phase === 'ready' ? (
      <p className="desk-note">No template yet. A workflow you set up can be saved as one from its own page.</p>
    ) : null;
  const use = async (templateId: string) => {
    setBusy(templateId);
    setProblem(undefined);
    const r = await client.useTemplate(props.workspaceId, templateId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onMade(r.value.extensionId);
  };
  const remove = async (templateId: string) => {
    setBusy(`rm:${templateId}`);
    const r = await client.deleteTemplate(props.workspaceId, templateId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    list.reload();
  };
  return (
    <details className="desk-flow" open={props.expanded}>
      <summary>Start from a template ({templates.length})</summary>
      <p className="desk-note">
        A new workflow from a design that already works. It starts as a draft and runs once it is checked, tried and published.
      </p>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <ul className="lc-templates">
        {templates.map((t) => (
          <li key={t.templateId}>
            <h4>{t.name}</h4>
            <p>{t.description ?? t.goal}</p>
            <p className="small muted">{t.builtIn ? 'Proven pattern' : 'Saved in this workspace'}</p>
            <div className="desk-actions">
              <Button pending={busy === t.templateId} onClick={() => use(t.templateId)}>
                Use this
              </Button>
              {!t.builtIn ? (
                <Button variant="quiet" pending={busy === `rm:${t.templateId}`} onClick={() => remove(t.templateId)}>
                  Delete
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </details>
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
  const lc = props.extension.lifecycle;
  if (lc !== undefined && lc.published !== 'live')
    return (
      <p className="small muted">
        {lc.published === 'paused'
          ? 'Paused: resume it to run it.'
          : lc.published === 'archived'
            ? 'Archived: it does not run.'
            : 'Runs once its first version is published.'}
      </p>
    );
  return (
    <div className="stack">
      <Button pending={busy} onClick={() => run()}>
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

/** `section`: one part only (a tab of the workflow's page); none: everything, as one page. */
export function LedgerView(props: {
  workspaceId: string;
  extension: ExtensionView;
  section?: 'payments' | 'waiting' | 'followups' | 'suggestions';
  onChanged?: () => void;
}) {
  const show = (k: NonNullable<typeof props.section>) => props.section === undefined || props.section === k;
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
    <div className="stack" aria-label={props.section === undefined ? props.extension.name : undefined}>
      {props.section === undefined ? (
        <UnderstandingView workspaceId={ws} extensionId={props.extension.extensionId} onChanged={dash.reload} />
      ) : null}
      {/* the coverage is shown once, above; the numbers below say they are partial while it is incomplete */}
      {partial && show('payments') ? (
        <p role="status" className="small">
          <Badge tone="warning">Partial</Badge> The numbers below cover only what XO understood: see what is missing above.
        </p>
      ) : null}
      {dash.state.phase === 'loading' && show('payments') ? <Skeleton label="Loading the dashboard" rows={2} /> : null}
      {dash.state.phase === 'error' && show('payments') ? <ProblemNotice problem={dash.state.problem} onRetry={dash.reload} /> : null}
      {d !== undefined && show('payments') ? (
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
          {d.tiles.every(emptyTile) ? (
            <p className="desk-note">
              Nothing recorded yet. Payments and what is owed show here once XO records a document in this workflow.
            </p>
          ) : (
            <>
              <div className="dash-metrics">
                {d.tiles
                  .filter((t) => t.kind === 'metric')
                  .map((t, i) => (
                    <Tile
                      key={`${t.title}-${i}`}
                      tile={t}
                      currency={d.currency}
                      partial={partial}
                      onOpen={(title, ids) => setEvidence({ title, ids })}
                    />
                  ))}
              </div>
              <div className="stack">
                {d.tiles
                  .filter((t) => t.kind !== 'metric')
                  .map((t, i) => (
                    <Tile
                      key={`${t.title}-${i}`}
                      tile={t}
                      currency={d.currency}
                      partial={partial}
                      onOpen={(title, ids) => setEvidence({ title, ids })}
                    />
                  ))}
              </div>
            </>
          )}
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
          <Disclosure summary="Earlier versions of this dashboard">
            <DashboardVersions workspaceId={ws} ledgerId={ledgerId} current={d.version} onRestored={dash.reload} />
          </Disclosure>
        </section>
      ) : null}
      {show('waiting') ? (
        <section className="stack" aria-labelledby="exc-h">
          <h4 id="exc-h">{props.section === undefined ? 'Waiting for a person' : 'Payments XO could not match'}</h4>
          {(loadedValue(exceptions.state) ?? []).length > 0 ? (
            <MatchAgain
              workspaceId={ws}
              ledgerId={ledgerId}
              onChanged={() => {
                exceptions.reload();
                dash.reload();
                props.onChanged?.();
              }}
            />
          ) : null}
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
      ) : null}
      {show('followups') ? (
        <Cases
          workspaceId={ws}
          ledgerId={ledgerId}
          board={loadedValue(cases.state)}
          currency={d?.currency ?? ''}
          onChanged={() => {
            cases.reload();
            dash.reload();
            props.onChanged?.();
          }}
        />
      ) : null}
      {show('suggestions') ? (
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
                    <Button onClick={() => client.decideSuggestion(ws, ledgerId, s.id, 'adopt').then(suggestions.reload)}>Adopt</Button>
                    <Button variant="quiet" onClick={() => client.decideSuggestion(ws, ledgerId, s.id, 'dismiss').then(suggestions.reload)}>
                      Dismiss
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** Runs the ledger's matching rules again: after a person corrected a document or marked an item, what now matches is matched. */
function MatchAgain(props: { workspaceId: string; ledgerId: string; onChanged: () => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  return (
    <div className="row">
      <Button
        variant="quiet"
        pending={busy}
        onClick={async () => {
          setBusy(true);
          setProblem(undefined);
          setSaid(undefined);
          const r = await client.matchLedger(props.workspaceId, props.ledgerId);
          setBusy(false);
          if (!r.ok) return setProblem(r.problem);
          setSaid(
            r.value.matched === 0
              ? 'Nothing new matched.'
              : `${r.value.matched === 1 ? '1 payment' : `${r.value.matched} payments`} matched by a rule.`,
          );
          props.onChanged();
        }}
      >
        Match again
      </Button>
      {said !== undefined ? (
        <span role="status" className="small muted">
          {said}
        </span>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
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

/** A tile with nothing in it: a zero from no items, no bars, no rows. */
const emptyTile = (t: TileView) =>
  t.kind === 'metric' ? t.value === 0 && t.count === 0 : t.kind === 'bars' ? t.bars.length === 0 : t.rows.length === 0;

function Tile(props: { tile: TileView; currency: string; partial?: boolean; onOpen: (title: string, ids: readonly string[]) => void }) {
  const t = props.tile;
  if (t.kind === 'metric')
    return (
      <div className="dash-metric" aria-label={t.title}>
        <span className="muted small">{t.title}</span>
        {/* a zero over a partial intake is not a result: it says nothing was recorded yet, never "0" */}
        {props.partial === true && t.value === 0 && t.count === 0 ? (
          <strong>— nothing recorded yet</strong>
        ) : (
          <strong>
            {t.format === 'money' ? money(t.value, props.currency) : formatNumber(t.value)}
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
        <Button pending={busy} disabled={request.trim() === ''} onClick={() => ask()}>
          Change it
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

const HOW_WORDS: Readonly<Record<string, string>> = {
  generated: 'made by XO from the ledger',
  written: 'written by a person',
  asked: 'changed on request',
  restored: 'restored',
};

/** Every version of a dashboard, newest first; any earlier one can be made current again (as a new version, so nothing is lost). */
function DashboardVersions(props: { workspaceId: string; ledgerId: string; current: number; onRestored: () => void }) {
  const { client } = useSession();
  // the dashboard's own version changes when a person asks for a change: the list follows it
  const versions = useLoad(
    () => client.dashboardVersions(props.workspaceId, props.ledgerId),
    [props.workspaceId, props.ledgerId, props.current],
  );
  const [busy, setBusy] = useState<number | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const list = [...(loadedValue(versions.state) ?? [])].reverse();
  if (versions.state.phase === 'loading') return <Skeleton label="Loading the versions" rows={2} />;
  if (versions.state.phase === 'error') return <ProblemNotice problem={versions.state.problem} onRetry={versions.reload} />;
  return (
    <div className="stack">
      <ol className="stack" aria-label="Dashboard versions">
        {list.map((v) => (
          <li key={v.version} className="row">
            <span>
              <strong>Version {v.version}</strong>{' '}
              <span className="small muted">
                {HOW_WORDS[v.how] ?? v.how}, {formatWhen(v.at)}
              </span>
            </span>
            {v.version === props.current ? (
              <Badge tone="success">Shown now</Badge>
            ) : (
              <Button
                variant="quiet"
                pending={busy === v.version}
                aria-label={`Restore version ${v.version}`}
                onClick={async () => {
                  setBusy(v.version);
                  setProblem(undefined);
                  const r = await client.restoreDashboard(props.workspaceId, props.ledgerId, v.version);
                  setBusy(undefined);
                  if (!r.ok) return setProblem(r.problem);
                  props.onRestored();
                }}
              >
                Restore
              </Button>
            )}
          </li>
        ))}
      </ol>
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
  const resolved = cases.filter((c) => c.status === 'resolved');
  const [opened, setOpened] = useState<number | undefined>(undefined);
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
  const statusWords: Readonly<Record<string, string>> = {
    needs_chaser: 'Ready to draft',
    awaiting_approval: 'Waiting for your approval',
    awaiting_reply: 'Waiting for their reply',
    chase_again: 'Time to chase again',
    promised: 'They promised to pay',
    held: 'Waiting, for a fair test',
    promise_broken: 'Promise passed',
    paid_claimed: 'They say it is paid',
    disputed: 'They dispute it',
    needs_document: 'They asked for a document',
    needs_person: 'Needs you',
    escalated: 'Escalated',
  };
  // nothing to send from yet: the sending controls are where an account is connected
  const connecting = sending !== 'on' && senders.length === 0 && accounts.state.phase === 'ready';
  return (
    <section className="desk-panel" aria-labelledby="cases-h">
      <div className="desk-head">
        <div>
          <h3 id="cases-h">Follow-ups</h3>
          <p className="desk-lede">
            Letters about records that differ, and chasers for payments overdue. XO drafts them; nothing goes out until you approve it and
            sending is on.
          </p>
        </div>
        <div className="desk-actions" {...(connecting ? {} : { role: 'group', 'aria-label': 'Sending' })}>
          {sending === 'on' ? (
            <>
              <State tone="agree">Sending approved chasers</State>
              <Button variant="danger" pending={busy === 'off'} onClick={() => setSending('off')}>
                Stop sending
              </Button>
            </>
          ) : (
            <>
              <State tone="neutral">Not sending: chasers stay drafts</State>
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
                  <Button pending={busy === 'on'} onClick={() => setSending('on')}>
                    Start sending
                  </Button>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
      {connecting ? (
        // connect an account here, without leaving the follow-ups
        <div className="desk-flow" role="group" aria-label="Sending">
          <h3>Connect the mailbox letters go out from</h3>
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
        </div>
      ) : null}
      <FollowUpEditor
        workspaceId={props.workspaceId}
        ledgerId={props.ledgerId}
        policy={props.board?.followUp}
        parties={[...new Set(cases.map((c) => c.party))]}
        onSaved={props.onChanged}
      />
      <div className="row" role="group" aria-label="Follow-up tools">
        <Button
          variant="quiet"
          pending={busy === 'open'}
          onClick={async () => {
            setBusy('open');
            setProblem(undefined);
            setOpened(undefined);
            const r = await client.openCases(props.workspaceId, props.ledgerId);
            setBusy(undefined);
            if (!r.ok) return setProblem(r.problem);
            setOpened(r.value.changes);
            props.onChanged();
          }}
        >
          Open cases for what is overdue
        </Button>
        {opened !== undefined ? (
          <span role="status" className="small muted">
            {opened === 0
              ? 'Every overdue item already has a case.'
              : opened === 1
                ? '1 case opened or added to.'
                : `${opened} cases opened or added to.`}
          </span>
        ) : null}
      </div>
      <Disclosure summary="Look for replies in emails">
        <FindReplies workspaceId={props.workspaceId} ledgerId={props.ledgerId} onChanged={props.onChanged} />
      </Disclosure>
      {open.length === 0 ? <p className="desk-note">Nothing to follow up.</p> : null}
      {open.length > 0 ? (
        <ul className="desk-needs" aria-label="Follow-up cases">
          {open.map((c) => (
            <li key={c.caseId} className="desk-need">
              <span className="desk-need-mark" data-tone={c.status === 'awaiting_reply' ? 'open' : undefined} aria-hidden="true" />
              <div className="desk-case-head">
                <strong>
                  {c.party}: {c.query !== undefined ? 'a letter about records that differ' : 'a chaser for a payment overdue'}
                </strong>
                <span className="desk-case-amount">{money(c.outstanding, props.currency)}</span>
                <State tone={c.status === 'awaiting_approval' || c.status === 'needs_person' ? 'person' : 'neutral'}>
                  {statusWords[c.status] ?? c.status.replace(/_/g, ' ')}
                </State>
              </div>
              <span className="desk-need-why">Next: {c.next}</span>
              {c.query !== undefined ? (
                <div className="desk-need-why" aria-label={`What ${c.party} is asked about`}>
                  <p className="desk-note">
                    It asks about {c.query.lines.length} record{c.query.lines.length === 1 ? '' : 's'} that differ from your records.
                    Roundings and records with nothing due are left out, so the amount can differ from the total by a paisa or two.
                  </p>
                  <div className="desk-table-wrap">
                    <table className="desk-table">
                      <thead>
                        <tr>
                          <th scope="col">Record</th>
                          <th scope="col" className="num">
                            Ours
                          </th>
                          <th scope="col" className="num">
                            Theirs
                          </th>
                          <th scope="col">Why it differs</th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.query.lines.map((l) => (
                          <tr key={l.reference}>
                            <td className="who">{l.reference}</td>
                            <td className="num">{money(l.expected ?? 0, props.currency)}</td>
                            <td className="num">{l.kind === 'not_reported' ? 'not on it' : money(l.stated ?? 0, props.currency)}</td>
                            <td className="quiet">{l.why ?? ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : null}
              {c.status === 'needs_chaser' || c.status === 'chase_again' || c.status === 'promise_broken' ? (
                <span className="desk-need-next">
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
                </span>
              ) : null}
              <CaseActions
                workspaceId={props.workspaceId}
                ledgerId={props.ledgerId}
                c={c}
                escalateTo={props.board?.followUp?.escalateTo}
                onChanged={props.onChanged}
              />
            </li>
          ))}
        </ul>
      ) : null}
      {waiting.length > 0 ? (
        <section className="desk-panel" aria-label="Chasers to approve">
          <h3>Letters and chasers to approve</h3>
          {waiting.map((w) => (
            <article key={w.draft.draftId} className={`desk-letter${approved.has(w.draft.draftId) ? ' is-approved' : ''}`}>
              <label className="desk-letter-approve">
                <input
                  type="checkbox"
                  checked={approved.has(w.draft.draftId)}
                  onChange={() => toggle(w.draft.draftId)}
                  aria-label={`Approve the chaser to ${w.party}`}
                />
                <span>Approve</span>
              </label>
              <dl className="desk-letter-head">
                <dt>To</dt>
                <dd>{w.draft.to.join(', ')}</dd>
                <dt>Subject</dt>
                <dd>
                  <strong>{w.draft.subject}</strong>
                </dd>
              </dl>
              <span className="visually-hidden">To {w.draft.to.join(', ')}</span>
              <div className="desk-letter-body">{w.draft.body}</div>
            </article>
          ))}
          <div className="desk-actions">
            <Button variant="primary" disabled={approved.size === 0 || sending !== 'on'} pending={busy === 'send'} onClick={() => send()}>
              {sending === 'on' ? `Send ${approved.size} approved` : 'Sending is off'}
            </Button>
          </div>
          <p className="desk-note">
            Each one is checked again just before it goes; one that is out of date is not sent, and is drafted again.
          </p>
        </section>
      ) : draft !== undefined ? (
        <article className="desk-letter" aria-label="Drafted chaser">
          <dl className="desk-letter-head">
            <dt>To</dt>
            <dd>{draft.to.join(', ')}</dd>
            <dt>Subject</dt>
            <dd>
              <strong>{draft.subject}</strong>
            </dd>
          </dl>
          <span className="visually-hidden">To {draft.to.join(', ')}</span>
          <div className="desk-letter-body">{draft.body}</div>
        </article>
      ) : null}
      {outcomes !== undefined ? (
        <ul className="desk-note" aria-label="What was sent">
          {outcomes.map((o) => (
            <li key={o.draftId}>{o.outcome === 'sent' ? 'Sent.' : `Not sent (${o.outcome}): ${o.why ?? ''}`}</li>
          ))}
        </ul>
      ) : null}
      {resolved.length > 0 ? (
        <Disclosure summary={`Resolved (${resolved.length})`}>
          <ResolvedCases
            workspaceId={props.workspaceId}
            ledgerId={props.ledgerId}
            cases={resolved}
            money={(n) => money(n, props.currency)}
            onChanged={props.onChanged}
          />
        </Disclosure>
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
            <Button variant="primary" pending={busy} disabled={subject.trim() === '' || body.trim() === ''} onClick={() => save()}>
              Save follow-up
            </Button>
          </div>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        </div>
      ) : null}
    </div>
  );
}
