import { FirstValue } from './FirstValue';
import { howXoReads } from '../../domain/sourceReading';
import { formatWhen } from '../primitives';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Progress } from '../../domain/review';
import {
  describeRun,
  isActiveRun,
  pendingTasks,
  recoverableRuns,
  runtimeRunBucket,
  runtimeRunWords,
  startReadiness,
  tidyName,
  workflowBusy,
} from '../../domain/work';
import type { StartTarget } from '../../domain/start';
import type { Capability, Compilation, Source, Workflow, WorkflowRun, WorkspaceRole } from '../../platform/wire';
import type { AuditEntry } from '../../platform/wire-studio';
import type { WorkspaceRunView } from '../../platform/wire-workflows';
import type { PlanWaitingView, RecentPlanRunView } from '../../platform/wire-constructed';
import { formatAgo, loadedValue, When } from '../primitives';
import { eventWords } from '../../domain/auditWords';
import { useQuery, wsKey } from '../../platform/query';
import type { BusinessMapView } from '../../platform/wire-business';
import type { ExtensionView } from '../../platform/wire-ledgers';
import { ChatLog, ChatProblem, LIFECYCLE_WORDS } from '../ChatScreen';
import { AnswerCard, AskTurns, type AskActions } from '../AskTurns';
import { runTitle } from '../RunCard';
import type { DockProps } from '../AskDock';
import { useSession } from '../session';
import { ForgeLogo } from '../signin/icons';
import { firstNameOf } from '../workspaces/parts';
import { Composer, type Mode } from './Composer';
import { HomePictures } from '../pictures/Board';
import { Shelf } from '../drafts/Shelf';
import { News } from '../ways/Told';
import { Asked } from '../gather/PeopleCard';
import { Standing } from '../placing/PlacingCard';
import { OnTheWay } from '../roads/RoadCard';
import { ToDecide } from '../choices/ChoiceCard';
import { AskedForPrice } from '../sums/SumCard';
import { FromMeetings } from '../meetings/MeetingCard';
import { ToGoThrough } from '../routines/RoutineCard';
import { KeptPaper } from '../prints/PrintCard';
import { ToldUs } from '../voices/PileCard';
import { KeptTrackOf } from '../tracks/TrackCard';
import { Jobs } from '../whole/Lanes';
import { LateFiles } from '../lists/EveryTime';
import { LatePapers } from '../papers/Growing';
import { Icon } from '../icons';
import type { ViewWire } from '../../platform/wire-pictures';
import { useHomeSnap } from './snap';
import { G, Pill, Sparkle, greetingFor, type Tone } from './parts';
import { tr } from '../../i18n/tr';
import { sentence, whenInWords } from '../../domain/duty-words';
import { formatDate } from '../../domain/locale';
import { accountEnds } from '../../domain/company-words';
import type { CompanyAttentionView, MineView } from '../../platform/wire-lasting';

export interface HomeProps {
  readonly workspaceId: string;
  readonly email: string | undefined;
  /** The audit log is read only where this person's role may read it. */
  readonly canAudit: boolean;
  readonly compilation: Compilation | undefined;
  readonly workflows: readonly Workflow[];
  readonly caps: readonly Capability[] | undefined;
  readonly runs: readonly WorkflowRun[];
  readonly runtimeRuns: readonly WorkspaceRunView[];
  readonly standalonePending: number;
  /** ADR 0095: runs of workflows built from a goal that wait for a person. */
  readonly planWaiting?: readonly PlanWaitingView[];
  /** G10: the latest runs of workflows built from a goal. */
  readonly planRuns?: readonly RecentPlanRunView[];
  readonly next: Progress;
  /** The caller's role here: answering XO's questions needs authoring. */
  readonly role?: WorkspaceRole | undefined;
  /** U2: opens how XO sees the business (What XO knows). */
  readonly onSeeBusiness?: () => void;
  /** Part of the workspace's activity could not be loaded: Home must not say "nothing to do". */
  readonly incomplete: boolean;
  /** First load still in progress: nothing may be claimed. */
  readonly loading: boolean;
  readonly sources: readonly Source[];
  readonly compilations: readonly Compilation[];
  readonly readyForReview: number;
  readonly latestDocument: string | undefined;
  readonly goTo: (target: StartTarget) => void;
  /** Opens one desk (a workflow set up from a goal) on the Workflows page. */
  readonly onOpenDesk?: (extensionId: string) => void;
  readonly onOpenRun: (run: WorkflowRun) => void;
  readonly goToActivity: () => void;
  /** ADR 0112: what is due for this person, and for a firm, late at its clients. */
  readonly due?: MineView | undefined;
  readonly onDueDates?: () => void;
  readonly onClients?: () => void;
  /** ADR 0116, 0115: accounts nobody has confirmed, and rows a rule left for a person. */
  readonly attention?: CompanyAttentionView | undefined;
  readonly onCompany?: (company: string) => void;
  readonly onExceptions?: () => void;
  /** ADR 0118, 0119: what other companies asked a person here, and what we said we would do. */
  readonly onQuestions?: () => void;
  readonly onOwnWord?: () => void;
  /** ADR 0121, 0122: what waits to be remembered, and bringing what another assistant learned. */
  readonly onTeamMemory?: () => void;
  readonly onBring?: () => void;
  /** ADR 0124: work XO does beside a person until they let it take over. */
  readonly onSides?: () => void;
  /** ADR 0127, 0128: finished documents that are not true any more, and subscriptions to decide about. */
  readonly onFinished?: () => void;
  readonly onMoving?: () => void;
  /** Ask XO's state, shared with every other screen. */
  readonly dock: DockProps;
  /** The thread's closing: also leaves the address `/chat` when the chat was opened from there. */
  readonly onCloseChat: () => void;
  /** Problems and notices that belong at the top of the screen (a failed load with Retry, a Builder-only screen asked for). */
  readonly notices?: ReactNode;
}

/** Ways to start that fit any business; the workspace's own ideas (from its business map) come first when there are some. */
const GENERAL_STARTERS: readonly Starter[] = [
  { label: 'What needs my attention today?', ask: 'What needs my attention today?' },
  { label: 'What could XO take off my plate?', ask: 'What work could XO take off my plate, from what it has read so far?' },
  { label: 'What did XO understand from my documents?', ask: 'What did XO understand from my documents?' },
];
interface Starter {
  readonly label: string;
  readonly ask: string;
}
/** U2: the first goal to suggest — the best one XO found in the business, else a general one. */
function firstSuggestion(map: BusinessMapView | undefined): { label: string; ask: string; fromBusiness: boolean } | undefined {
  const best = (map?.candidates ?? []).filter((c) => c.composable).sort((a, b) => a.rank - b.rank)[0];
  // the general starters are questions, not goals that run: with nothing found, the person says what they want done
  return best === undefined ? undefined : { label: `Automate “${best.title}”`, ask: best.goal, fromBusiness: true };
}

function startersFrom(map: BusinessMapView | undefined): readonly Starter[] {
  const ideas = (map?.candidates ?? [])
    .filter((c) => c.composable)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 2)
    .map((c) => ({ label: `Automate “${c.title}”`, ask: c.goal }));
  return [...ideas, ...GENERAL_STARTERS].slice(0, 3);
}

interface Need {
  readonly key: string;
  readonly title: string;
  readonly sub: string;
  readonly action: string;
  readonly go: () => void;
}
interface Row {
  readonly key: string;
  readonly name: string;
  readonly tone: Tone;
  readonly pill: string;
  readonly sub: string;
  readonly progress?: number;
  readonly action: string;
  readonly go: () => void;
}

function useAudit(workspaceId: string, enabled: boolean): { events: readonly AuditEntry[]; state: 'loading' | 'ready' | 'error' } {
  const { client } = useSession();
  const [s, setS] = useState<{ events: readonly AuditEntry[]; state: 'loading' | 'ready' | 'error' }>({ events: [], state: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void client.listAudit(workspaceId, { limit: 3 }).then((r) => {
      if (live) setS(r.ok ? { events: r.value.events, state: 'ready' } : { events: [], state: 'error' });
    });
    return () => {
      live = false;
    };
  }, [client, workspaceId, enabled]);
  return s;
}

/**
 * Home (design: XO Forge Home). Closed: the greeting, the box you ask XO in, and below it your workspace (what needs you, what
 * is running, what XO knows, what XO wants to learn, what was recorded). Open: the conversation in the content area, with the
 * same box docked at the bottom. Everything shown is something the platform reports; nothing is a made-up figure.
 */
export function Home(props: HomeProps) {
  const { dock } = props;
  const [mode, setMode] = useState<Mode>('ask');
  const hero = useRef<HTMLElement>(null);
  const dash = useRef<HTMLElement>(null);
  // one snapped move between the chat and the dashboard, each way (snap.ts)
  const snap = useHomeSnap({ enabled: !dock.open && !props.loading, dash, topOffset: 56 });
  const [away, setAway] = useState(false);
  const audit = useAudit(props.workspaceId, props.canAudit);
  const { client } = useSession();
  const desks = loadedValue(useQuery(wsKey(props.workspaceId, 'extensions'), () => client.extensions(props.workspaceId)).state) ?? [];
  const map = loadedValue(useQuery(wsKey(props.workspaceId, 'business-map'), () => client.businessMap(props.workspaceId)).state);
  const starters = useMemo(() => startersFrom(map), [map]);

  // The top bar and the floating box appear once the greeting has scrolled out of view.
  useEffect(() => {
    const el = hero.current;
    if (el === null || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setAway(e !== undefined && !e.isIntersecting), {
      threshold: 0,
      rootMargin: '-64px 0px 0px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [props.loading, dock.open]);

  const name = firstNameOf(props.email);
  const rt = props.runtimeRuns;
  const model = useMemo(() => buildModel(props, desks), [props, desks]);

  // What the box may offer from an answer card depends on how careful XO was asked to be. Nothing here runs anything: a chat
  // answer only ever opens a screen or prepares a proposal, and the person approves on that screen.
  const actions: AskActions = mode === 'ask' ? dock.actions : { onGo: dock.actions.onGo, onCreateWorkflow: () => Promise.resolve(false) };

  const send = (text: string) => void dock.chat.send(text, []).then(() => undefined);
  const startWith = (text: string) => {
    dock.onOpenChange(true);
    send(text);
  };
  // ADR 0131: a picture on Home opens in the chat, to go on from there
  const see = (title: string, view: ViewWire) => dock.actions.see?.ask(title, { view });
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  const focusAsk = () => {
    snap.toChat();
    document.querySelector<HTMLTextAreaElement>('.hm-input')?.focus();
  };

  const composer = (
    <Composer
      open={dock.open}
      onOpenChange={dock.onOpenChange}
      chat={dock.chat}
      xos={dock.xos}
      mode={mode}
      onMode={setMode}
      focusTick={dock.focusTick}
      {...(dock.draft !== undefined ? { draft: dock.draft } : {})}
    />
  );

  if (props.loading) {
    return (
      <main className="hm" aria-busy="true">
        <h1 className="visually-hidden">Home</h1>
        <section className="hm-hero" aria-label="Loading your workspace">
          <div className="hm-skel" style={{ width: 52, height: 52, borderRadius: 14 }} />
          <div className="hm-skel" style={{ width: 340, height: 40, marginTop: 8 }} />
          <div className="hm-skel" style={{ width: 240, height: 18 }} />
          <div className="hm-skel" style={{ width: 'min(800px, 100%)', height: 150, borderRadius: 18, marginTop: 12 }} />
          <p className="visually-hidden" role="status">
            Loading your workspace
          </p>
        </section>
      </main>
    );
  }

  const { needs, rows, running } = model;
  const resumable = !dock.open && dock.chat.thread !== undefined;

  return (
    <main className="hm" data-open={dock.open} data-away={away && !dock.open}>
      <h1 className="visually-hidden">Home</h1>
      {props.notices !== undefined ? <div className="hm-notices">{props.notices}</div> : null}

      {dock.open ? (
        <section id="askdock-panel" className="hm-chat" role="dialog" aria-label="Ask XO conversation">
          <header className="hm-chat-head">
            <button type="button" className="hm-back" onClick={props.onCloseChat}>
              <G name="back" size={18} />
              Home
            </button>
            <h2>{dock.chat.thread?.title ?? 'New chat'}</h2>
            <span className="hm-chat-meta">
              {needs.length > 0 ? (
                <span className="hm-need-flag">
                  <span className="hm-dot hm-pulse" aria-hidden="true" />
                  {needs.length} need you
                </span>
              ) : null}
              <span className="hm-private">Private to you</span>
            </span>
          </header>
          <div className="hm-chat-body">
            <div className="hm-col">
              {dock.chat.problem !== undefined ? <ChatProblem problem={dock.chat.problem} onOpenSettings={dock.onOpenSettings} /> : null}
              {dock.chat.thread === undefined && !dock.chat.loadingThread && dock.chat.asked.length === 0 && !dock.chat.sending ? (
                <div className="hm-empty">
                  <Sparkle size={56} />
                  <h2>What should XO do?</h2>
                  <p>Describe an outcome, ask a question or check a decision. XO shows its plan and waits for you before it acts.</p>
                  <ul className="bare-list">
                    {starters.map((s) => (
                      <li key={s.label}>
                        <button type="button" className="hm-starter" title={s.ask} onClick={() => send(s.ask)}>
                          {s.label}
                          <G name="send" size={16} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <ChatLog
                  thread={dock.chat.thread}
                  loading={dock.chat.loadingThread}
                  sending={dock.chat.sending}
                  {...(dock.chat.pending !== undefined ? { pending: dock.chat.pending } : {})}
                  renderCard={(card, _id, asked) => (
                    <AnswerCard asked={asked} answer={card} actions={actions} onChoose={(t) => void dock.chat.send(t, [])} />
                  )}
                  onRate={dock.chat.rate}
                  onDecideRole={dock.chat.decideRole}
                  onFollowUp={(t) => void dock.chat.send(t, [])}
                />
              )}
              <AskTurns
                turns={dock.chat.asked}
                actions={actions}
                onDismiss={dock.chat.dismissAsked}
                onChoose={(t) => void dock.chat.send(t, [])}
              />
              {dock.chat.workflows.length > 0 ? (
                <section className="hm-cardbox" aria-label="Workflows from this conversation">
                  <header>
                    <h3>Workflows from this conversation</h3>
                  </header>
                  <ul className="bare-list" aria-label="Workflows from this conversation">
                    {dock.chat.workflows.map((w) => (
                      <li key={w.workflowId} className="hm-row">
                        <div className="hm-row-text">
                          <p className="hm-row-title">
                            {w.name} · <span className="hm-row-sub">{LIFECYCLE_WORDS[w.lifecycle]}</span>
                          </p>
                        </div>
                        {w.pendingApprovals > 0 ? <Pill tone="wait">{w.pendingApprovals} to approve</Pill> : null}
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
            </div>
          </div>
        </section>
      ) : null}

      {/* ADR 0095: the top bar hangs from a sticky anchor of no height, so its appearing never moves the page (it used to push
          everything down 56px mid-glide, and the glide landed off the dashboard's top, then jumped) */}
      <div className="hm-top-anchor">
        {away && !dock.open ? (
          <div className="hm-top" role="region" aria-label="Where things stand">
            <span className="hm-top-title">Home</span>
            <span className="hm-top-sub">{props.workspaceId.length > 0 ? 'Your workspace' : ''}</span>
            <span className="hm-top-pills">
              <Counts needs={needs.length} running={running} learn={props.readyForReview} />
            </span>
          </div>
        ) : null}
      </div>

      <section ref={hero} className="hm-hero" aria-label="Home">
        <div className="hm-hero-intro" aria-hidden={dock.open || undefined}>
          <span className="hm-logo">
            <ForgeLogo size={44} />
          </span>
          <h2 className="hm-greet">{greetingFor(new Date(), name)}</h2>
        </div>
        {composer}
        {dock.open ? null : (
          <>
            {model.firstRun ? (
              <div className="hm-step1" role="region" aria-label={tr('Step {n} of {total}', { n: 1, total: 4 })}>
                <p className="hm-step-n">{tr('Step {n} of {total}', { n: 1, total: 4 })}</p>
                <h2>{tr('Start by connecting something XO can learn from')}</h2>
                <p>
                  {tr(
                    'Your procedures, a spreadsheet you work from or a shared drive works well. XO reads it and keeps the evidence for everything it finds.',
                  )}
                </p>
                <button type="button" className="hm-primary" onClick={() => props.goTo('documents')}>
                  {tr('Connect a source')}
                  <G name="send" size={16} stroke={2.2} />
                </button>
                {props.onBring !== undefined ? (
                  <button type="button" className="hm-second" onClick={props.onBring}>
                    {tr('Bring what Claude or ChatGPT knows about your work')}
                  </button>
                ) : null}
              </div>
            ) : (
              <ul className="hm-starters bare-list" aria-label="Ways to start">
                {starters.slice(0, 2).map((s) => (
                  <li key={s.label}>
                    <button type="button" className="hm-starter-chip" title={s.ask} onClick={() => startWith(s.ask)}>
                      {s.label}
                    </button>
                  </li>
                ))}
                {dock.actions.see !== undefined ? (
                  <li>
                    <button type="button" className="hm-starter-chip" onClick={() => dock.actions.see?.open('explore')}>
                      <Icon name="library" size={16} />
                      {tr('Everything XO does')}
                    </button>
                  </li>
                ) : null}
              </ul>
            )}
            {!model.firstRun && !props.incomplete && needs.length > 0 ? (
              <button type="button" className="hm-waiting" onClick={() => startWith('What needs my attention today?')}>
                <span className="hm-waiting-stack" aria-hidden="true">
                  <i />
                  <i />
                  <i>{needs.length}</i>
                </span>
                <span>
                  <b>
                    {needs.length} {needs.length === 1 ? 'thing needs you' : 'things need you'}
                  </b>
                  <small>{needs[0]!.title}</small>
                </span>
                <span className="hm-waiting-go">Decide</span>
              </button>
            ) : null}
            {model.firstRun ? null : (
              <div className="hm-pictures">
                {dock.actions.see !== undefined ? <News see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <Jobs see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <KeptPaper see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <ToldUs see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <KeptTrackOf see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <ToGoThrough see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <FromMeetings see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <OnTheWay see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <AskedForPrice see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <ToDecide see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <Standing see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <Asked see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <LateFiles see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <LatePapers see={dock.actions.see} /> : null}
                {dock.actions.see !== undefined ? <Shelf see={dock.actions.see} /> : null}
                <HomePictures
                  workspaceId={props.workspaceId}
                  canAuthor={dock.actions.see?.canAuthor === true}
                  onPick={see}
                  onAsk={focusAsk}
                />
              </div>
            )}
            {props.incomplete || model.firstRun ? null : (
              <div className="hm-glance">
                {running > 0 || props.readyForReview > 0 ? (
                  <Counts needs={0} running={running} learn={props.readyForReview} onJump={jump} />
                ) : null}
                {resumable ? (
                  <button type="button" className="hm-resume" onClick={() => dock.onOpenChange(true)}>
                    Resume: {dock.chat.thread?.title}
                  </button>
                ) : null}
              </div>
            )}
            <button type="button" className="hm-nudge" onClick={snap.toDash}>
              {tr('Your workspace')}
              <G name="down" size={18} />
            </button>
          </>
        )}
      </section>

      {dock.open ? null : (
        <section ref={dash} id="sec-home" className="hm-dash" aria-labelledby="hm-dash-h">
          <h2 id="hm-dash-h">{tr('Your workspace')}</h2>
          <p className="hm-dash-sub">{tr('Everything here updates as you work in the chat above.')}</p>
          {props.incomplete ? (
            <p className="hm-warn" role="status">
              Part of this workspace’s activity could not be loaded. This page may not show everything that needs you: use Retry above, or
              open Audit log.
            </p>
          ) : null}
          <div className="hm-cols">
            <div className="hm-left">
              {model.firstValue ? (
                <FirstValue
                  workspaceId={props.workspaceId}
                  role={props.role}
                  hasSources={props.sources.length > 0}
                  hasRun={false}
                  suggestion={firstSuggestion(map)}
                  onConnect={() => props.goTo('documents')}
                  onSeeBusiness={() => (props.onSeeBusiness !== undefined ? props.onSeeBusiness() : props.goTo('documents'))}
                  onStart={(ask) => (ask === '' ? focusAsk() : startWith(ask))}
                />
              ) : null}
              <Card
                id="sec-needs"
                title={tr('Needs you')}
                badge={needs.length}
                empty={
                  props.incomplete
                    ? undefined
                    : needs.length === 0
                      ? tr('Nothing needs you right now. XO will put anything that does here.')
                      : undefined
                }
              >
                {needs.slice(0, 5).map((n) => (
                  <div key={n.key} className="hm-row">
                    <div className="hm-row-text">
                      <p className="hm-row-title">{n.title}</p>
                      <p className="hm-row-sub">{n.sub}</p>
                    </div>
                    <button type="button" className="hm-btn" onClick={n.go}>
                      {n.action}
                    </button>
                  </div>
                ))}
              </Card>
              <Card
                id="sec-work"
                title="Workflows"
                empty={
                  rows.length === 0 && !props.incomplete
                    ? 'No workflows yet. Ask XO for an outcome above and it will show its plan first.'
                    : undefined
                }
                action={
                  <button type="button" className="hm-link" onClick={() => props.goTo('workflows')}>
                    See all
                  </button>
                }
              >
                {rows.slice(0, 5).map((r) => (
                  <div key={r.key} className="hm-row hm-row-wf">
                    <div className="hm-row-text">
                      <p className="hm-row-title">
                        {r.name} <Pill tone={r.tone}>{r.pill}</Pill>
                      </p>
                      <p className="hm-row-sub">{r.sub}</p>
                      {r.progress !== undefined ? (
                        <div
                          className="hm-bar"
                          role="progressbar"
                          aria-label={`${r.name} progress`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(r.progress * 100)}
                        >
                          <span style={{ width: `${Math.round(r.progress * 100)}%` }} />
                        </div>
                      ) : null}
                    </div>
                    <button type="button" className="hm-btn" onClick={r.go}>
                      {r.action}
                    </button>
                  </div>
                ))}
              </Card>
            </div>
            <div className="hm-right">
              <Card
                id="sec-know"
                title="What XO knows"
                action={
                  <button type="button" className="hm-link" onClick={() => props.goTo('documents')}>
                    Manage sources
                  </button>
                }
                empty={props.sources.length === 0 ? 'No sources yet' : undefined}
                emptyTag={props.sources.length === 0 ? 'Empty' : undefined}
              >
                {props.sources.slice(0, 5).map((s) => {
                  const k = knowledgeOf(s, props.compilations);
                  return (
                    <div key={s.sourceId} className="hm-row hm-row-src">
                      <p className="hm-row-title hm-clamp" title={s.originalFilename}>
                        {s.originalFilename}
                      </p>
                      <Pill tone={k.tone}>{k.label}</Pill>
                    </div>
                  );
                })}
              </Card>
              <Card id="sec-learn" title="XO wants to learn">
                {props.readyForReview > 0 ? (
                  <div className="hm-proposal">
                    <p className="hm-row-title">
                      {props.readyForReview === 1 ? 'A rule XO found is' : `${props.readyForReview} rules XO found are`} ready for your
                      review
                    </p>
                    <p className="hm-row-sub">
                      {props.latestDocument !== undefined ? `From ${props.latestDocument}.` : 'From your sources.'} Each one shows where it
                      came from.
                    </p>
                    <button type="button" className="hm-btn" onClick={() => props.goTo('rules')}>
                      Review
                    </button>
                  </div>
                ) : (
                  <p className="hm-empty-line">Nothing is waiting for review.</p>
                )}
                <p className="hm-foot">Nothing is added until a person approves it.</p>
              </Card>
              <Card id="sec-rec" title="Recorded">
                {!props.canAudit ? <p className="hm-empty-line">The record is not available to your role.</p> : null}
                {props.canAudit && audit.state === 'loading' ? <p className="hm-empty-line">Loading…</p> : null}
                {props.canAudit && audit.state === 'error' ? <p className="hm-empty-line">The record could not be loaded.</p> : null}
                {props.canAudit && audit.state === 'ready' && audit.events.length === 0 ? (
                  <p className="hm-empty-line">Nothing has been recorded yet.</p>
                ) : null}
                {audit.events.map((e) => (
                  <div key={e.seq} className="hm-rec">
                    <span className="hm-lock">
                      <G name="lock" size={14} />
                    </span>
                    <div>
                      <p className="hm-row-title">
                        {eventWords(e.event)}
                        {e.target?.label !== undefined ? ` · ${e.target.label}` : ''}
                      </p>
                      <p className="hm-row-sub">
                        <When iso={e.at} />
                      </p>
                    </div>
                  </div>
                ))}
              </Card>
            </div>
          </div>
        </section>
      )}

      {away && !dock.open ? (
        <button type="button" className="hm-float" onClick={focusAsk}>
          <span>Ask XO anything…</span>
          <kbd>⌘J</kbd>
          <span className="hm-float-send" aria-hidden="true">
            <G name="send" size={16} stroke={2.2} />
          </span>
        </button>
      ) : null}
    </main>
  );
}

function Counts(props: { needs: number; running: number; learn: number; onJump?: (id: string) => void }) {
  const items: readonly { id: string; n: number; text: string; tone: 'ember' | 'teal' | 'lilac' }[] = [
    { id: 'sec-needs', n: props.needs, text: 'need you', tone: 'ember' },
    { id: 'sec-work', n: props.running, text: 'running', tone: 'teal' },
    { id: 'sec-learn', n: props.learn, text: 'to learn', tone: 'lilac' },
  ];
  return (
    <>
      {items
        .filter((i) => i.n > 0 || props.onJump === undefined)
        .map((i) => (
          <button
            key={i.id}
            type="button"
            className="hm-count"
            data-tone={i.tone}
            disabled={props.onJump === undefined}
            onClick={() => props.onJump?.(i.id)}
          >
            <span className={`hm-dot${i.n > 0 ? ' hm-pulse' : ''}`} aria-hidden="true" />
            {i.n} {i.text}
          </button>
        ))}
    </>
  );
}

function Card(props: {
  id: string;
  title: string;
  badge?: number;
  action?: ReactNode;
  empty?: string | undefined;
  emptyTag?: string | undefined;
  children?: ReactNode;
}) {
  const kids = Array.isArray(props.children) ? props.children.flat().filter(Boolean) : props.children;
  const has = Array.isArray(kids) ? kids.length > 0 : kids !== undefined && kids !== null && kids !== false;
  return (
    <section id={props.id} className="hm-cardbox" aria-labelledby={`${props.id}-h`}>
      <header>
        <h3 id={`${props.id}-h`}>{props.title}</h3>
        {props.badge !== undefined && props.badge > 0 ? <span className="hm-badge">{props.badge}</span> : null}
        <span className="hm-spacer" />
        {props.emptyTag !== undefined ? <span className="hm-tag">{props.emptyTag}</span> : null}
        {props.action}
      </header>
      {props.empty !== undefined && !has ? <p className="hm-empty-line">{props.empty}</p> : props.children}
    </section>
  );
}

function knowledgeOf(s: Source, comps: readonly Compilation[]): { tone: Tone; label: string } {
  const mine = comps.filter((c) => c.sourceId === s.sourceId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const c = mine[0];
  // U6: how XO reads it, not whether it was "analysed" (a list is read as rows the moment it arrives)
  const r = howXoReads(s.originalFilename, c);
  return { tone: r.tone === 'success' ? 'ok' : r.tone === 'danger' ? 'bad' : c?.status === 'running' ? 'wait' : 'off', label: r.label };
}

/** The first sentence of an approval summary, without its "Do these?" opening: what would be done. */
function firstSentence(summary: string): string {
  const s = summary.replace(/^Do these\?\s*/, '');
  const end = s.search(/:\s*(?:nothing|\d+ rows?)/);
  return (end > 0 ? s.slice(0, end) : s).slice(0, 140);
}

function deskRow(d: ExtensionView, p: HomeProps): Row {
  const paused = d.lifecycle?.published === 'paused';
  const pill = paused ? 'Paused' : d.unrouted > 0 ? 'Needs you' : d.lastRunAt !== undefined ? 'Up to date' : 'Ready';
  const tone: Tone = paused ? 'pause' : d.unrouted > 0 ? 'wait' : 'ok';
  return {
    key: `desk-${d.extensionId}`,
    name: tidyName(d.name, 60),
    tone,
    pill,
    sub:
      d.unrouted > 0
        ? `${d.unrouted === 1 ? 'A document' : `${d.unrouted} documents`} XO could not place`
        : d.lastRunAt !== undefined
          ? `Brought up to date ${formatAgo(d.lastRunAt)}`
          : 'Not brought up to date yet',
    action: 'Open',
    go: () => (p.onOpenDesk !== undefined ? p.onOpenDesk(d.extensionId) : p.goTo('workflows')),
  };
}

/** The states a run of a workflow built from a goal ends in. */
const PLAN_DONE = new Set(['completed', 'succeeded', 'failed', 'cancelled', 'rejected', 'compensated']);

function buildModel(
  p: HomeProps,
  desks: readonly ExtensionView[],
): { needs: Need[]; rows: Row[]; running: number; firstRun: boolean; firstValue: boolean } {
  const rt = p.runtimeRuns;
  const plans = p.planRuns ?? [];
  const rtWaiting = rt.filter((r) => r.pendingApprovals > 0);
  const rtActive = rt.filter((r) => runtimeRunBucket(r) === 'running');
  const rtFailed = rt.filter((r) => runtimeRunBucket(r) === 'failed').slice(0, 3);
  const waiting = pendingTasks(p.runs);
  const interrupted = recoverableRuns(p.runs);
  const inProgress = p.runs.filter((r) => isActiveRun(r) && r.status !== 'waiting_for_human' && r.status !== 'interrupted');
  const recentLegacy = p.runs.filter((r) => !isActiveRun(r)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const recentFailed = recentLegacy.slice(0, 3).filter((r) => r.status === 'failed');
  const here = p.workflows.filter((w) => p.compilation !== undefined && w.compilationId === p.compilation.compilationId);
  const busy = (w: Workflow) => workflowBusy(w, p.runs, rt);
  const blocked = here.filter((w) => w.executable && startReadiness(w, p.caps).needApproval.length > 0 && !busy(w));

  const needs: Need[] = [];
  // ADR 0116: money that could go to the wrong place comes before everything else
  for (const a of (p.attention?.accounts ?? []).slice(0, 3))
    needs.push({
      key: `account-${a.companyId}-${a.shown}`,
      title: `Is this ${a.company}’s account?`,
      sub: `A paper names one ${accountEnds(a.shown)}${a.was !== null ? `, not the usual one ${accountEnds(a.was)}` : ''}. Confirm it before anybody pays.`,
      action: `Open ${a.company}`,
      go: () => p.onCompany?.(a.company),
    });
  const asked = p.attention?.questions ?? [];
  if (asked.length > 0) {
    const who = [...new Set(asked.map((q) => q.company))];
    needs.push({
      key: 'asked',
      title: asked.length === 1 ? `${who[0]!} asked you something` : `${asked.length} questions from other companies`,
      sub:
        asked.length === 1
          ? 'XO could not answer it from your records.'
          : `From ${who.slice(0, 3).join(', ')}${who.length > 3 ? ` and ${who.length - 3} more` : ''}.`,
      action: 'Answer',
      go: () => p.onQuestions?.(),
    });
  }
  for (const w of (p.attention?.words.late ?? []).slice(0, 3))
    needs.push({
      key: `word-${w.wordId}`,
      title: `You told ${w.company}: ${w.what}`,
      sub: `That was for ${formatDate(w.by)}${w.with !== null ? `. Kept by ${w.with.name ?? (w.with.here ? 'a colleague' : 'nobody here now')}` : ''}.`,
      action: 'Open',
      go: () => p.onOwnWord?.(),
    });
  const wordsSoon = p.attention?.words.soon ?? [];
  if (wordsSoon.length > 0)
    needs.push({
      key: 'words-soon',
      title:
        wordsSoon.length === 1
          ? `You told ${wordsSoon[0]!.company}: ${wordsSoon[0]!.what}`
          : `${wordsSoon.length} things you said you would do`,
      sub: wordsSoon.length === 1 ? `By ${formatDate(wordsSoon[0]!.by)}.` : 'In the next three days.',
      action: 'Open',
      go: () => p.onOwnWord?.(),
    });
  const rows_ = p.attention?.rows ?? 0;
  if (rows_ > 0)
    needs.push({
      key: 'rule-rows',
      title: rows_ === 1 ? 'A row waits because of your rule' : `${rows_} rows wait because of your rules`,
      sub: 'Say go ahead or no, and why. XO shows what was decided before.',
      action: 'Decide',
      go: () => p.onExceptions?.(),
    });
  for (const r of rtWaiting)
    needs.push({ key: `rt-${r.runId}`, title: tidyName(r.name, 70), sub: runtimeRunWords(r), action: 'Review', go: () => p.goTo('tasks') });
  for (const r of waiting)
    needs.push({
      key: r.workflowExecutionId,
      title: runTitle(r),
      sub: describeRun(r).summary,
      action: 'Review',
      go: () => p.goTo('tasks'),
    });
  for (const r of p.planWaiting ?? [])
    needs.push({
      key: `plan-${r.runId}-${r.approvalId}`,
      title: tidyName(r.name, 70),
      sub: firstSentence(r.summary),
      action: 'Review',
      // a waiting run of a workflow built from a goal is decided in Approvals, like every other
      go: () => p.goTo('tasks'),
    });
  if (p.standalonePending > 0)
    needs.push({
      key: 'standalone',
      title: p.standalonePending === 1 ? 'A decision is waiting' : `${p.standalonePending} decisions are waiting`,
      sub: 'Steps XO will not take until you decide.',
      action: 'Review',
      go: () => p.goTo('tasks'),
    });
  for (const r of interrupted)
    needs.push({
      key: `int-${r.workflowExecutionId}`,
      title: runTitle(r),
      sub: `Stopped — can be continued. ${describeRun(r).summary}`,
      action: 'Review',
      go: () => p.goTo('tasks'),
    });
  for (const r of rtFailed)
    needs.push({
      key: `f-${r.runId}`,
      title: tidyName(r.name, 70),
      sub: runtimeRunWords(r),
      action: 'See what happened',
      go: p.goToActivity,
    });
  for (const r of recentFailed)
    needs.push({
      key: `lf-${r.workflowExecutionId}`,
      title: runTitle(r),
      sub: describeRun(r).summary,
      action: 'See what happened',
      go: p.goToActivity,
    });
  // ADR 0112: work that comes back. What is late is named; what is only near is one line.
  for (const d of (p.due?.late ?? []).slice(0, 3))
    needs.push({
      key: `due-${d.dutyId}-${d.period}`,
      title: d.title,
      sub: `${sentence(whenInWords(d.days))}, was due ${formatDate(d.due)}${
        d.with === null ? '' : d.with.here ? `. Kept by ${d.with.name ?? 'a colleague'}` : '. Nobody here keeps it now'
      }.`,
      action: 'Open due dates',
      go: () => p.onDueDates?.(),
    });
  const soon = p.due?.soon ?? [];
  if (soon.length > 0)
    needs.push({
      key: 'due-soon',
      title: soon.length === 1 ? soon[0]!.title : `${soon.length} things are due in the next seven days`,
      sub:
        soon.length === 1
          ? `${sentence(whenInWords(soon[0]!.days))}, by ${formatDate(soon[0]!.due)}.`
          : `The first is ${soon[0]!.title}, by ${formatDate(soon[0]!.due)}.`,
      action: 'Open due dates',
      go: () => p.onDueDates?.(),
    });
  const toRemember = p.attention?.toRemember ?? 0;
  if (toRemember > 0)
    needs.push({
      key: 'to-remember',
      title: toRemember === 1 ? 'An assistant suggested something to remember' : `Assistants suggested ${toRemember} things to remember`,
      sub: 'Nobody uses it until a person accepts it.',
      action: 'Look',
      go: () => p.onTeamMemory?.(),
    });
  const inDoubt = p.attention?.inDoubt ?? 0;
  if (inDoubt > 0)
    needs.push({
      key: 'in-doubt',
      title:
        inDoubt === 1
          ? 'Something your team remembers may not be true any more'
          : `${inDoubt} things your team remembers may not be true any more`,
      sub: 'Say so in one tap. Until then, assistants are told it is in doubt.',
      action: 'Look',
      go: () => p.onTeamMemory?.(),
    });
  const { wrong, waiting: handedOver } = p.attention?.finished ?? { wrong: [], waiting: 0 };
  if (wrong.length > 0) {
    const figures = wrong.reduce((n, d) => n + d.figures, 0);
    needs.push({
      key: 'finished-wrong',
      title:
        wrong.length === 1 ? `“${wrong[0]!.title}” is not right any more` : `${wrong.length} finished documents are not right any more`,
      sub: `${figures === 1 ? 'One figure' : `${figures} figures`} changed where ${figures === 1 ? 'it' : 'they'} came from.`,
      action: 'Put it right',
      go: () => p.onFinished?.(),
    });
  }
  if (handedOver > 0)
    needs.push({
      key: 'finished-waiting',
      title: handedOver === 1 ? 'An assistant handed over a finished document' : `Assistants handed over ${handedOver} finished documents`,
      sub: 'Nobody else is shown it until a person here keeps it.',
      action: 'Look',
      go: () => p.onFinished?.(),
    });
  for (const r of p.attention?.renewing ?? [])
    needs.push({
      key: `renewing-${r.name}`,
      title: `${r.name} renews soon`,
      sub: `Say so by ${formatDate(r.decideBy)} if it is not to go on.`,
      action: 'See what is still there',
      go: () => p.onMoving?.(),
    });
  const { ready, toSay } = p.attention?.sides ?? { ready: [], toSay: [] };
  if (ready.length > 0)
    needs.push({
      key: 'side-ready',
      title: ready.length === 1 ? `XO has matched you in “${ready[0]!}”` : `XO has matched you in ${ready.length} kinds of work`,
      sub: 'As often in a row as you asked for. You decide whether it takes over.',
      action: 'Decide',
      go: () => p.onSides?.(),
    });
  if (toSay.length > 0)
    needs.push({
      key: 'side-say',
      title: toSay.length === 1 ? `Two results differ in “${toSay[0]!}”` : `Two results differ in ${toSay.length} kinds of work`,
      sub: 'Say who was right.',
      action: 'Look',
      go: () => p.onSides?.(),
    });
  const quiet = p.attention?.quiet ?? [];
  if (quiet.length > 0)
    needs.push({
      key: 'quiet',
      title: quiet.length === 1 ? `${quiet[0]!.company} has gone quiet` : `${quiet.length} companies have gone quiet`,
      sub:
        quiet.length === 1
          ? `Something usually comes ${quiet[0]!.every ?? 'often'}. Nothing has since ${formatDate(quiet[0]!.last)}.`
          : `${quiet
              .slice(0, 3)
              .map((x) => x.company)
              .join(', ')}${quiet.length > 3 ? ` and ${quiet.length - 3} more` : ''}: their work used to come, and stopped.`,
      action: quiet.length === 1 ? `Open ${quiet[0]!.company}` : 'Open companies',
      go: () => p.onCompany?.(quiet.length === 1 ? quiet[0]!.company : ''),
    });
  const theirs = p.due?.clients ?? null;
  if (theirs !== null && theirs.late > 0)
    needs.push({
      key: 'due-clients',
      title: `${theirs.late === 1 ? '1 due date is' : `${theirs.late} due dates are`} late at ${theirs.clients === 1 ? '1 client' : `${theirs.clients} clients`}`,
      sub: 'Of the ones they took from you.',
      action: 'Open clients',
      go: () => p.onClients?.(),
    });
  if (blocked.length > 0)
    needs.push({
      key: 'approval',
      title: blocked.length === 1 ? 'A workflow needs your approval first' : `${blocked.length} workflows need your approval first`,
      sub: 'XO will not run these steps until you approve them.',
      action: 'Review and approve',
      go: () => p.goTo('rules'),
    });

  const rows: Row[] = [
    ...desks.filter((d) => d.unrouted > 0).map((d) => deskRow(d, p)),
    ...rtWaiting.map((r): Row => ({
      key: r.runId,
      name: tidyName(r.name, 60),
      tone: 'wait',
      pill: 'Waiting',
      sub: runtimeRunWords(r),
      action: 'Review',
      go: () => p.goTo('tasks'),
    })),
    ...rtActive.map((r): Row => ({
      key: r.runId,
      name: tidyName(r.name, 60),
      tone: 'run',
      pill: 'Running',
      sub: runtimeRunWords(r),
      action: 'Open',
      go: p.goToActivity,
    })),
    ...inProgress.map((r): Row => {
      const total = r.steps.length;
      const done = r.steps.filter((s) => s.status === 'succeeded').length;
      return {
        key: r.workflowExecutionId,
        name: runTitle(r),
        tone: 'run',
        pill: 'Running',
        sub: `${done} of ${total} steps finished`,
        progress: total > 0 ? done / total : 0,
        action: 'Open',
        go: () => p.onOpenRun(r),
      };
    }),
    ...waiting.map((r): Row => {
      const total = r.steps.length;
      const done = r.steps.filter((s) => s.status === 'succeeded').length;
      return {
        key: `w-${r.workflowExecutionId}`,
        name: runTitle(r),
        tone: 'wait',
        pill: 'Waiting',
        sub: describeRun(r).summary,
        progress: total > 0 ? done / total : 0,
        action: 'Review',
        go: () => p.goTo('tasks'),
      };
    }),
    ...recentLegacy.slice(0, 3).map((r): Row => ({
      key: `r-${r.workflowExecutionId}`,
      name: runTitle(r),
      tone: r.status === 'failed' ? 'bad' : 'ok',
      pill: r.status === 'failed' ? 'Did not complete' : describeRun(r).label,
      sub: describeRun(r).summary,
      action: 'Open',
      go: () => p.onOpenRun(r),
    })),
    // G10: runs of workflows built from a goal, finished lately (those waiting for a person are under "needs you")
    ...plans
      .filter((r) => PLAN_DONE.has(r.state))
      .slice(0, 3)
      .map((r): Row => ({
        key: `pr-${r.runId}`,
        name: tidyName(r.name, 60),
        tone: r.state === 'failed' ? 'bad' : r.state === 'completed' || r.state === 'succeeded' ? 'ok' : 'pause',
        pill:
          r.state === 'failed'
            ? 'Did not complete'
            : r.state === 'completed' || r.state === 'succeeded'
              ? 'Done'
              : r.state === 'rejected'
                ? 'Declined'
                : 'Cancelled',
        sub: `Ran ${formatWhen(r.at)}${r.trigger === 'schedule' ? ', on its schedule' : r.trigger === 'event' ? ', on an event' : ''}`,
        action: 'Open',
        go: () => p.goTo('workflows'),
      })),
    ...desks.filter((d) => d.unrouted === 0).map((d) => deskRow(d, p)),
  ];
  // workflows with nothing running or waiting still belong here: the card is about workflows, not only their activity
  const shown = new Set(rows.map((r) => r.name));
  for (const w of here.length > 0 ? here : p.workflows) {
    if (busy(w) || shown.has(tidyName(w.name, 60))) continue;
    const needsApproval = w.executable && startReadiness(w, p.caps).needApproval.length > 0;
    rows.push({
      key: `wf-${w.compilationId}-${w.workflowId}`,
      name: tidyName(w.name, 60),
      tone: needsApproval ? 'wait' : w.executable ? 'ok' : 'pause',
      pill: needsApproval ? 'Needs approval' : w.executable ? 'Ready' : 'Suggested',
      sub: needsApproval
        ? 'Approve its steps before it can run.'
        : w.executable
          ? 'Ready to start whenever you are.'
          : 'XO found this in your documents. Open it to see what it would do.',
      action: 'Open',
      go: () => p.goTo('workflows'),
    });
  }
  const planRunning = plans.filter((r) => !PLAN_DONE.has(r.state) && r.waiting === 0).length;
  const noRuns = !p.incomplete && p.runs.length === 0 && rt.length === 0 && plans.length === 0 && desks.length === 0;
  const firstRun = noRuns && p.sources.length === 0;
  // U2: the first-value path stays until the first run, not only until the first source
  return { needs, rows, running: inProgress.length + rtActive.length + planRunning, firstRun, firstValue: noRuns && !p.loading };
}
