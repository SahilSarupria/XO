import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { nextStep, summarize } from '../domain/review';
import type { StartTarget } from '../domain/start';
import { recordedNotes, standaloneExecutions } from '../domain/work';
import type { Compilation, Workspace } from '../platform/wire';
import { Home } from './home/Home';
import { ForgeSidebar } from './ForgeSidebar';
import {
  ActivitySection,
  ConnectSection,
  WhatXoKnows,
  KnowledgeSection,
  ContextSection,
  TasksSection,
  GoalsScreen,
  BothSidesScreen,
  PromisesScreen,
  FollowUpScreen,
  AgreedScreen,
  HandingOverScreen,
  DueDatesScreen,
  ClientsScreen,
  ExceptionsScreen,
  CompaniesScreen,
  QuestionsScreen,
  TeamMemoryScreen,
  BringOverScreen,
  SideBySideScreen,
  ProofsScreen,
  ResultsScreen,
  ModelUseScreen,
  WorkSection,
  ProcessesSection,
  ContractsSection,
  PlatformSection,
  WorkspacesSection,
  ReviewSection,
  XosSection,
  LibraryScreen,
  AuditScreen,
  ChatScreen,
  CreateXo,
  XoInspector,
  SettingsScreen,
  FinishedScreen,
  AppsScreen,
  ExploreScreen,
  MovingScreen,
  WorkflowEditor,
} from './screens';
import { preloadScreens } from './lazyScreen';
import { OpenCompany } from './open-company';
import { OpenCompare } from './open-compare';
import {
  Badge,
  Button,
  EmptyState,
  formatWhen,
  ProblemNotice,
  Section as PageSection,
  Skeleton,
  SubNav,
  loadedValue,
  useLoad,
} from './primitives';
import { useSession } from './session';
import {
  BUILDER_SECTIONS,
  conversationPath,
  conversationRouteOf,
  isBuilderSection,
  pathOf,
  runRouteOf,
  useSectionRoute,
  workflowRouteOf,
  type Section,
} from './sectionRoute';
import { WorkflowPage } from './WorkflowPage';
import { Icon, type IconName } from './icons';
import { ErrorBoundary } from './ErrorBoundary';
import { useReporter } from './reporter';
import { useQuery, useQueryCache, wsKey } from '../platform/query';
import { StopBanner } from './StopBanner';
import { LimitBanner } from './LimitBanner';
import { RunPage } from './RunPage';
import { KnowledgeScreen } from './KnowledgeScreen';
import { useInboxWatch } from './useInboxWatch';
import { PLACES, placeOf, viewsOf, type Place } from './places';
import { Sheet, Tabs, tabPanelProps } from './kit';
import { HelpCentre } from './HelpCentre';
import type { Tab as SettingsTab } from './SettingsScreen';
import { can, roleLabel } from '../domain/access';
import { useChat } from './useChat';
import { xoItems, type XoSubject } from '../domain/xo';
import { CommandPalette, isPaletteShortcut, type PaletteCommand } from './CommandPalette';
import { appliedTheme, useTheme } from './theme';
import { AskDock, type DockProps } from './AskDock';
import { BringFiles } from './chat/attachments';
import { handOver } from '../arrivals/handover';
import type { AskActions } from './AskTurns';
import { askPlaceholder, PLACE_SECTION } from '../domain/ask';
import type { AskPlace } from '../platform/wire-ask';
import type { BothSidesStart } from './BothSidesScreen';
import type { ProofStart } from './ProofsScreen';
import { WorkspaceMenu } from './WorkspaceMenu';
import { bringAddress } from './address-on-its-way';
import type { SeeActions } from './pictures/AskCards';
import type { AskMore } from '../platform/client';
import type { FrameLayout } from './AppChrome';
import { BusinessMap } from './BusinessMap';
import { RuleReadings } from './RuleReadings';
import { tr } from '../i18n/tr';

type View = Section;

const PLACE_ICON: Readonly<Record<Place, IconName>> = {
  home: 'home',
  goals: 'goal',
  inbox: 'inbox',
  work: 'work',
  sources: 'xos',
  knowledge: 'search',
  activity: 'activity',
  settings: 'settings',
};
type SetupView = 'xos' | 'documents' | 'rules';

const PAGE_LABEL: Record<View, string> = {
  home: 'Home',
  chat: 'Chat',
  workflow: 'Workflow',
  run: 'Run',
  graph: 'Workflow',
  executions: 'Executions',
  create: 'Create XO',
  xo: 'XO',
  workspaces: 'Workspaces',
  goals: 'Goals',
  bothsides: 'Both sides',
  promises: 'Promises',
  followup: 'Following up',
  proofs: 'Proofs',
  agreed: 'Agreed rates',
  results: 'Results',
  duedates: 'Due dates',
  clients: 'Clients',
  exceptions: 'Exceptions',
  companies: 'Companies',
  questions: 'Questions',
  teammemory: 'Team memory',
  bringover: 'Bring it with you',
  finished: 'Finished documents',
  handingover: 'Handing over',
  modeluse: 'AI models',
  work: 'Workflows',
  sidebyside: 'Side by side',
  moving: 'Moving over',
  tasks: 'Approvals',
  activity: 'Activity',
  setup: 'My XOs',
  processes: 'Processes',
  contracts: 'Contracts',
  platform: 'Platform',
  library: 'Library',
  connect: 'Connect',
  apps: 'Apps',
  explore: 'Everything XO does',
  knowledge: 'Knowledge',
  whatxoknows: 'What XO knows',
  audit: 'Audit log',
  settings: 'Settings',
};

export function WorkspaceView(props: {
  workspace: Workspace;
  workspaces: readonly Workspace[];
  onSelectWorkspace: (workspaceId: string) => void;
  onNewWorkspace: () => void;
  onShowChooser?: () => void;
  /** The signed-in person's address, shown at the foot of the sidebar and used to greet them. */
  email?: string | undefined;
  /** The Settings tab to start on (the workspace screen's Members and Settings choices). */
  initialSettingsTab?: SettingsTab | undefined;
  frame: (parts: {
    nav: ReactNode;
    rail: ReactNode;
    content: ReactNode;
    layout: FrameLayout;
    bottomBar?: (more: { open: boolean; toggle: () => void }) => ReactNode;
  }) => ReactNode;
}) {
  const { client, mode, setMode, signOut } = useSession();
  const ws = props.workspace.workspaceId;
  const [view, setView, replaceView, openWorkflow, openRun] = useSectionRoute(ws);
  const [setupView, setSetupView] = useState<SetupView>('documents');
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(props.initialSettingsTab ?? 'General');
  /** What Both sides opens on, when a goal sent the person there; a visit from the sidebar starts at the list. */
  const [proofStart, setProofStart] = useState<ProofStart | undefined>(undefined);
  const [promisesOf, setPromisesOf] = useState<string | undefined>(undefined);
  const [agreedOf, setAgreedOf] = useState<string | undefined>(undefined);
  const [companyOf, setCompanyOf] = useState<string | undefined>(undefined);
  const [bothSidesStart, setBothSidesStart] = useState<BothSidesStart | undefined>(undefined);
  const [deskToOpen, setDeskToOpen] = useState<string | undefined>(undefined);
  // M6: the help centre opens beside the work; `helpArticle` undefined with `helpOpen` true is the list of topics
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpArticle, setHelpArticle] = useState<string | undefined>();
  const clearDeskToOpen = useCallback(() => setDeskToOpen(undefined), []);
  const [pickedCompilation, setPickedCompilation] = useState<string | undefined>();
  /** A Builder-only screen that was asked for in User mode: explained on Home instead of silently dropped. */
  const [blocked, setBlocked] = useState<Section | undefined>();
  const [focusedCapability, setFocusedCapability] = useState<string | undefined>();
  const previousMode = useRef(mode);
  const [selectedWorkflow, setSelectedWorkflow] = useState<string | undefined>();
  const [wfSettings, setWfSettings] = useState(false);
  const [xoSubject, setXoSubject] = useState<XoSubject | undefined>();
  /** Where an XO's own page was opened from: it shows that place's tabs and goes back there. */
  const [xoFrom, setXoFrom] = useState<'library' | 'sources'>('sources');
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const askFocus = () => {
    // On Home the box is already on screen: ⌘J takes the cursor to it. Elsewhere it opens the conversation.
    if (view !== 'home' && view !== 'chat') setDrawerOpen(true);
    setFocusTick((n) => n + 1);
  };
  const [theme, setThemeChoice] = useTheme();
  const reporter = useReporter();
  // S1-3: the other places' chunks load when the browser is idle after the first screen, so moving between places does not wait.
  useEffect(() => {
    const w = window as Window & { requestIdleCallback?: (cb: () => void) => number };
    const run = () => void preloadScreens().catch(() => undefined);
    if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run);
    else setTimeout(run, 1500);
  }, []);
  const queries = useQueryCache();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPaletteShortcut(e)) {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if (e.key.toLowerCase() === 'j' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setDrawerOpen((o) => !o);
        setFocusTick((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const [selectedRun, setSelectedRun] = useState<string | undefined>();

  // S1-3: every read goes through the session's cache (platform/query.ts), keyed under `ws/<id>/`, so screens that show the same
  // thing share one request and one answer, and a change anywhere refreshes them all (refreshAll invalidates the prefix).
  const sources = useQuery(wsKey(ws, 'sources'), () => client.listSources(ws));
  // Sources opens on the connected folders and mailboxes when the workspace has any, otherwise on its uploaded documents
  const connections = useQuery(wsKey(ws, 'source-connections'), () => client.listSourceConnections(ws));
  const sourcesHome: Section = (loadedValue(connections.state) ?? []).some((c) => c.retiredAt === undefined) ? 'connect' : 'setup';
  const compilations = useQuery(wsKey(ws, 'compilations'), () => client.listCompilations(ws));
  const executions = useQuery(wsKey(ws, 'executions'), () => client.listExecutions(ws));
  const workflows = useQuery(wsKey(ws, 'workflows'), () => client.listWorkflows(ws));
  const runs = useQuery(wsKey(ws, 'runs'), () => client.listWorkflowRuns(ws));
  // S1-0 (F1): runs on the workflow runtime, across workflows, for Home and Activity; and what waits for a person there, for the
  // Inbox count. Optional reads: a failure leaves them out and Home says it is partial.
  const runtimeRuns = useQuery(wsKey(ws, 'runtime-runs?limit=50'), () => client.listWorkspaceRuns(ws, { limit: 50 }));
  const controlInbox = useQuery(wsKey(ws, 'control-inbox'), () => client.controlInbox(ws));
  // ADR 0095: workflows built from a goal that wait for a person (optional: an older platform simply has none)
  const planWaiting = useQuery(wsKey(ws, 'plan-waiting'), () => client.planWaiting(ws));
  const planRuns = useQuery(wsKey(ws, 'plan-runs-recent'), () => client.recentPlanRuns(ws));
  // Mode, triggers, limit, sign-off and the workspace pause. Optional: a platform that does not report them, or a failed read, leaves the page as it was.
  const controls = useQuery(wsKey(ws, 'controls'), () => client.getWorkflowControls(ws));
  const entities = useQuery(wsKey(ws, 'workflow-entities'), () => client.listWorkflowEntities(ws, { limit: 50 }));
  // One long request per workspace watches the inbox; a change refreshes every screen showing it (paused while the tab is hidden).
  useInboxWatch(ws, loadedValue(controlInbox.state)?.etag);

  const succeeded: Compilation[] = useMemo(
    () =>
      compilations.state.phase === 'ready'
        ? compilations.state.value.filter((c) => c.status === 'succeeded').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [compilations.state],
  );
  const activeCompilation = succeeded.find((c) => c.compilationId === pickedCompilation) ?? succeeded[0];

  const caps = useQuery(wsKey(ws, `capabilities/${activeCompilation?.compilationId ?? 'none'}`), () =>
    activeCompilation === undefined
      ? Promise.resolve({ ok: true as const, value: [] })
      : client.getCapabilities(ws, activeCompilation.compilationId),
  );

  // Mode is presentation. The workspace is never touched; only a screen that does not exist in the new mode is replaced.
  useEffect(() => {
    const was = previousMode.current;
    previousMode.current = mode;
    if (mode === 'builder') setBlocked(undefined);
    if (mode === 'user' && isBuilderSection(view)) {
      if (was === 'builder') replaceView(BUILDER_SECTIONS[view] ?? 'home');
      else {
        setBlocked(view);
        replaceView('home');
      }
    }
  }, [mode, view, replaceView]);
  useEffect(() => {
    if (blocked !== undefined && view !== 'home' && view !== blocked) setBlocked(undefined);
  }, [view, blocked]);

  // Run history is what the Executions screen is for, so opening it re-reads the platform's records. A failed refresh keeps
  // the last good list (see platform/query.ts), so the screen never goes blank.
  useEffect(() => {
    if (view !== 'executions') return;
    runs.reload();
    executions.reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on arrival at the screen only
  }, [view]);

  /** Start work / Home shortcuts. They only select a screen; the API decides what is permitted there. */
  function goToTarget(target: StartTarget) {
    if (target === 'documents' || target === 'rules') {
      setSetupView(target);
      setView('setup');
    } else if (target === 'graph' || target === 'executions' || target === 'create') setView(target);
    else setView(target === 'workflows' ? 'work' : 'tasks');
  }

  function openModelSettings() {
    setDrawerOpen(false);
    setSettingsTab('Models and runtime');
    setView('settings');
  }
  const latestDocument = [...(loadedValue(sources.state) ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    ?.originalFilename;
  const xoList = xoItems(succeeded, loadedValue(sources.state) ?? []);

  /** After any change: everything this workspace shows is read again, on every screen at once. */
  function refreshAll() {
    if (queries !== undefined) queries.invalidate(wsKey(ws, ''));
    else
      [sources, compilations, executions, workflows, runs, runtimeRuns, controlInbox, planWaiting, planRuns, caps, controls].forEach((q) =>
        q.reload(),
      );
  }

  // Render the fresh value, or the last good one after a failed refresh. A failure is never turned into "empty".
  const capList = loadedValue(caps.state);
  const summary = capList !== undefined ? summarize(capList) : undefined;
  const runList = loadedValue(runs.state) ?? [];
  const execList = loadedValue(executions.state) ?? [];
  const workflowList = loadedValue(workflows.state) ?? [];
  const step = nextStep({
    sources: loadedValue(sources.state)?.length ?? 0,
    succeededCompilations: succeeded.length,
    summary,
    executions: execList.length,
  });
  const notes = recordedNotes(execList);
  const standalonePending = standaloneExecutions(execList, runList).filter(
    (e) => e.status === 'waiting_for_human' && e.humanTask?.status === 'pending',
  ).length;
  const runtimeRunList = loadedValue(runtimeRuns.state)?.runs ?? [];
  const control = loadedValue(controlInbox.state);
  const runtimeWaiting =
    control === undefined
      ? 0
      : control.batches.length +
        control.steps.length +
        control.attention.length +
        control.standing.proposals.filter((p) => !p.preparedByYou).length;
  const planWaitingList = loadedValue(planWaiting.state) ?? [];
  const planRunList = loadedValue(planRuns.state) ?? [];
  const taskCount =
    runList.filter((r) => r.status === 'waiting_for_human' || r.status === 'interrupted').length +
    standalonePending +
    runtimeWaiting +
    planWaitingList.length;

  const firstError = [sources.state, compilations.state, workflows.state, runs.state, executions.state, caps.state].find(
    (s) => s.phase === 'error',
  );
  // Emptiness may only be claimed when the lists it depends on actually loaded.
  const decisionsUnknown = runs.state.phase === 'error' || executions.state.phase === 'error';
  const allStates = [sources.state, compilations.state, workflows.state, runs.state, executions.state, caps.state, runtimeRuns.state];
  // Home summarises all of them: until each has answered, nothing may be claimed; if one failed, Home says it is partial.
  const homeLoading = allStates.some((s) => s.phase === 'loading');
  const homeIncomplete = allStates.some((s) => s.phase === 'error');
  const capsFailed = caps.state.phase === 'error' && caps.state.stale === undefined;

  // S1-3: seven places; Builder mode adds views inside them (tabs), never places.
  // an XO's page belongs to where it was opened: the Library (installed XOs) or Sources (XOs built from documents)
  const shownAs: Section = view === 'xo' ? (xoFrom === 'library' ? 'library' : 'setup') : view === 'bringover' ? 'teammemory' : view;
  const place = placeOf(shownAs);
  // ADR 0113: Clients is a tab only where there are some to look after
  const inGoals = place.id === 'goals';
  const practice = useLoad(
    () => (inGoals ? client.practiceHere(ws) : Promise.resolve({ ok: true as const, value: { firm: null, letIn: [] } })),
    [client, ws, inGoals],
  );
  const isHome = view === 'home' || view === 'chat';
  const dueMine = useLoad(
    () => (isHome ? client.dutiesMine(ws) : Promise.resolve({ ok: true as const, value: undefined })),
    [client, ws, isHome],
  );
  const attention = useLoad(
    () => (isHome ? client.companyAttention(ws) : Promise.resolve({ ok: true as const, value: undefined })),
    [client, ws, isHome],
  );
  /** ADR 0122: words a workflow is to be set up from, said on another page. */
  const [startGoal, setStartGoal] = useState<string | undefined>();
  // ADR 0124: the workflow somebody wants compared, chosen on another page
  const [toCompare, setToCompare] = useState<string | undefined>();
  const compare = useCallback(
    (workflowId: string) => {
      setToCompare(workflowId);
      setView('sidebyside');
    },
    [setView],
  );
  const openCompany = (company: string) => {
    setCompanyOf(company);
    setView('companies');
  };
  const isFirm = view === 'clients' || (loadedValue(practice.state)?.firm ?? null) !== null;
  const placeTabs = viewsOf(place, mode, isFirm);
  const countFor = (p: Place): { count?: number; countLabel?: string } =>
    p === 'inbox'
      ? { count: taskCount, countLabel: 'need attention' }
      : p === 'sources'
        ? { count: summary?.readyForReview, countLabel: 'ready for review' }
        : {};
  // S1-3: on a phone, the four places used most, and More for the rest (the drawer, with Sources, Knowledge, Settings and the
  // workspace menu). Counts come with words, as in the sidebar.
  const BOTTOM: readonly Place[] = ['home', 'inbox', 'work', 'activity'];
  const bottomBar = (more: { open: boolean; toggle: () => void }) => (
    <nav className="bottom-bar" aria-label={tr('Main places')}>
      {BOTTOM.map((id) => {
        const p = PLACES.find((x) => x.id === id)!;
        const c = countFor(id);
        return (
          <button
            key={id}
            type="button"
            className="bottom-item"
            aria-current={place.id === id && !more.open ? 'page' : undefined}
            onClick={() => setView(id === 'sources' ? sourcesHome : p.views[0]!.section)}
          >
            <Icon name={PLACE_ICON[id]} />
            <span className="bottom-label">{tr(p.label)}</span>
            {c.count !== undefined && c.count > 0 ? (
              <span className="bottom-count">
                {c.count}
                <span className="visually-hidden"> {c.countLabel}</span>
              </span>
            ) : null}
          </button>
        );
      })}
      <button
        type="button"
        className="bottom-item"
        aria-expanded={more.open}
        aria-controls="sidebar"
        aria-current={!more.open && !BOTTOM.includes(place.id) ? 'page' : undefined}
        onClick={more.toggle}
      >
        <Icon name="menu" />
        <span className="bottom-label">{tr('More')}</span>
      </button>
    </nav>
  );

  const rail = (
    <>
      <RailButton current={place.id === 'home'} label={tr('Home')} icon="home" onSelect={() => setView('home')} />
      <RailButton current={place.id === 'work'} label={tr('Work')} icon="work" onSelect={() => setView('work')} />
      <RailButton current={place.id === 'sources'} label={tr('Sources')} icon="xos" onSelect={() => setView(sourcesHome)} />
    </>
  );

  // S1-3b: the Ask box knows where the person is, so "this workflow" means the one on screen.
  const onWorkflowPage = view === 'graph' || view === 'executions';
  // S1-12: on a workflow's own page, "this workflow" is that one (the platform checks the id against this workspace's workflows).
  const pageWorkflowId = view === 'workflow' ? workflowRouteOf(window.location.pathname)?.workflowId : undefined;
  const pageWorkflow = loadedValue(entities.state)?.workflows.find((w) => w.workflowId === pageWorkflowId);
  const askedWorkflow =
    pageWorkflow !== undefined
      ? { workflowId: pageWorkflow.workflowId, name: pageWorkflow.name }
      : onWorkflowPage
        ? workflowList.find((w) => w.workflowId === selectedWorkflow)
        : undefined;
  // Ask XO answers about the seven places it knows; on Goals it answers as it does on Home.
  const askPlace: AskPlace = place.id === 'goals' ? 'home' : place.id;
  const chat = useChat(
    ws,
    true,
    {
      place: askPlace,
      ...(askedWorkflow !== undefined ? { workflowId: askedWorkflow.workflowId } : {}),
      ...(view === 'executions' && selectedRun !== undefined ? { runId: selectedRun } : {}),
    },
    (answer) => {
      if (answer.kind === 'analyse') refreshAll();
    },
  );
  /** ADR 0132: a card in the chat opens a screen: the chat closes and the screen is there. */
  const openSection = (s: Section, tab?: SettingsTab) => {
    setDrawerOpen(false);
    if (tab !== undefined) setSettingsTab(tab);
    setView(s);
  };
  const askInChat = (text: string, more?: AskMore) => {
    setDrawerOpen(true);
    void chat.send(text, [], [], more);
  };
  const [draft, setDraft] = useState({ text: '', n: 0 });
  const fillAsk = (text: string) => {
    if (view !== 'home' && view !== 'chat') setView('home');
    setDraft((d) => ({ text, n: d.n + 1 }));
  };
  const see: SeeActions = {
    workspaceId: ws,
    canAuthor: can(props.workspace.role, 'author'),
    canManage: can(props.workspace.role, 'manage'),
    role: props.workspace.role,
    ask: askInChat,
    fill: fillAsk,
    look: chat.look,
    open: openSection,
    plug: (host) => {
      // the address itself was never kept in the conversation: it is taken from what was just typed, in this window
      const at = /https:\/\/[^\s<>"“”]+/i.exec(chat.typed())?.[0]?.replace(/[.,;!?)]+$/, '');
      bringAddress(at !== undefined && at.includes(host) ? at : undefined);
      openSection('apps');
    },
    plans: loadedValue(planWaiting.state) ?? [],
    onDecided: refreshAll,
  };
  /** A download from Claude or ChatGPT dropped into the chat is brought over. */
  const bringFiles = (files: readonly File[]) => {
    handOver(ws, files);
    openSection('bringover');
  };
  const askActions: AskActions = {
    see,
    onGo: (target) => {
      setDrawerOpen(false);
      if (target.workflowId !== undefined) {
        setSelectedWorkflow(target.workflowId);
        if (target.runId !== undefined) setSelectedRun(target.runId);
        setView(target.runId !== undefined ? 'executions' : 'graph');
      } else setView(PLACE_SECTION[target.place as AskPlace] ?? 'home');
    },
    compose: {
      workspaceId: ws,
      canManage: props.workspace.role === undefined || props.workspace.role === 'admin',
      onInstalled: () => {
        setDrawerOpen(false);
        setView('work');
      },
    },
    onCreateWorkflow: async (goal, compilationId) => {
      const made = await client.createWorkflowFromGoal(ws, { goal, compilationId });
      if (!made.ok || made.value === null) return false;
      refreshAll();
      setSelectedWorkflow(made.value.workflowId);
      setDrawerOpen(false);
      setView('graph');
      return true;
    },
  };

  const dock: DockProps = {
    placeholder: askPlaceholder(askPlace, askedWorkflow?.name),
    actions: askActions,
    draft,
    open: drawerOpen || view === 'chat',
    onOpenChange: (o) => {
      setDrawerOpen(o);
      if (!o && view === 'chat') setView('home');
    },
    focusTick,
    chat,
    xos: chat.attachable,
    onOpenSettings: openModelSettings,
  };

  // ADR 0095: the open conversation is in the address (`/w/<ws>/ask/<id>`), so a reload, Back or a copied link reopens it
  const routedConversation = useRef(conversationRouteOf(window.location.pathname)?.conversationId);
  useEffect(() => {
    const id = routedConversation.current;
    routedConversation.current = undefined;
    if (id !== undefined) chat.select(id);
    // once, on arrival
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const chatOpen = drawerOpen || view === 'chat';
  // A4: moving from one conversation to another is a step Back returns from; opening the first, or leaving one, is not
  const shownConversation = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!chatOpen) return;
    const want = chat.activeId !== undefined ? conversationPath(ws, chat.activeId) : pathOf(view === 'chat' ? 'chat' : view, ws);
    const was = shownConversation.current;
    shownConversation.current = chat.activeId;
    if (chat.activeId !== undefined && window.location.pathname !== want) {
      if (was !== undefined && was !== chat.activeId) window.history.pushState(null, '', `${want}${window.location.search}`);
      else window.history.replaceState(window.history.state, '', `${want}${window.location.search}`);
    } else if (chat.activeId === undefined && conversationRouteOf(window.location.pathname) !== undefined)
      window.history.replaceState(window.history.state, '', `${want}${window.location.search}`);
  }, [chatOpen, chat.activeId, ws, view]);
  // A4: Back (or Forward) to a conversation's address opens that conversation again, in the panel, highlighted in the sidebar
  useEffect(() => {
    const onPop = () => {
      const r = conversationRouteOf(window.location.pathname);
      if (r === undefined) return;
      shownConversation.current = r.conversationId;
      if (r.conversationId !== chat.activeId) chat.select(r.conversationId);
      setDrawerOpen(true);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [chat]);
  const chatList = chat.list;
  const goChat = (id?: string) => {
    if (id === undefined) chat.startNew();
    else chat.select(id);
    setDrawerOpen(true);
    if (view !== 'home' && view !== 'chat') setView('home');
  };
  const NAV: readonly { id: string; label: string; icon: IconName; sections: readonly Section[]; go: Section; tag?: string }[] = [
    { id: 'home', label: 'Home', icon: 'home', sections: ['home', 'chat'], go: 'home' },
    {
      id: 'goals',
      label: 'Goals',
      icon: 'goal',
      sections: ['goals', 'bothsides', 'promises', 'followup', 'agreed', 'proofs', 'results', 'duedates', 'clients'],
      go: 'goals',
    },
    {
      id: 'work',
      label: 'Workflows',
      icon: 'work',
      sections: ['work', 'sidebyside', 'moving', 'workflow', 'graph', 'executions', 'processes'],
      go: 'work',
    },
    { id: 'tasks', label: 'Approvals', icon: 'inbox', sections: ['tasks', 'exceptions', 'questions'], go: 'tasks' },
    {
      id: 'setup',
      label: 'Sources',
      icon: 'database',
      sections: ['setup', 'connect', 'apps', 'contracts', 'create', 'xo'],
      go: sourcesHome,
    },
    {
      id: 'know',
      label: 'Knowledge',
      icon: 'book',
      sections: ['whatxoknows', 'knowledge', 'teammemory', 'bringover', 'finished', 'companies', 'modeluse', 'handingover'],
      go: 'whatxoknows',
    },
    { id: 'xos', label: 'XOs', icon: 'xos', sections: ['library'], go: 'library' },
    // the Activity place (its runs and the audit log) is this item's; Workflows does not claim it too, so one item is lit
    { id: 'audit', label: 'Audit log', icon: 'shield', sections: ['audit', 'activity', 'run'], go: 'audit', tag: 'Preview' },
    { id: 'settings', label: 'Settings', icon: 'settings', sections: ['settings', 'workspaces', 'platform'], go: 'settings' },
  ];
  const nav = (
    <ForgeSidebar
      email={props.email}
      onHelp={() => {
        setHelpArticle(undefined);
        setHelpOpen(true);
      }}
      switcher={
        <WorkspaceMenu
          name={props.workspace.name ?? 'Untitled workspace'}
          workspaces={props.workspaces.map((w) => ({
            id: w.workspaceId,
            name: w.name ?? 'Untitled workspace',
            ...(w.role !== undefined ? { role: roleLabel(w.role) } : {}),
            ...(w.kind !== undefined ? { kind: w.kind === 'team' ? 'Team' : 'Personal' } : {}),
          }))}
          activeId={ws}
          mode={mode}
          settingsCurrent={false}
          onSelectWorkspace={(id) => {
            props.onSelectWorkspace(id);
            setView('home');
          }}
          onManage={() => setView('workspaces')}
          onNew={props.onNewWorkspace}
          onChooser={props.onShowChooser}
          onSettings={() => setView('settings')}
          onMode={setMode}
          onSignOut={signOut}
        />
      }
      chats={{
        state: chatList.phase,
        threads: chatList.phase === 'loading' ? [] : (chatList.threads ?? []),
        activeId: chat.activeId,
        showing: (view === 'home' || view === 'chat') && drawerOpen,
        onOpen: (id) => goChat(id),
        onNew: () => goChat(),
        onDelete: (id) => void chat.remove(id),
      }}
      onEverything={() => openSection('explore')}
      everything={view === 'explore'}
      items={NAV.map((n) => ({
        id: n.id,
        label: tr(n.label),
        icon: n.icon,
        current: n.sections.includes(shownAs) && !((view === 'home' || view === 'chat') && drawerOpen),
        ...(n.id === 'tasks' ? { count: taskCount, countLabel: tr('need attention') } : {}),
        ...(n.tag !== undefined ? { tag: tr(n.tag) } : {}),
        onSelect: () => {
          setDrawerOpen(false);
          setView(n.go);
        },
      }))}
    />
  );

  // One line on every screen when something is stopped (S1-8). Wraps every frame so no screen can miss it.
  const stoppedNames = new Map((loadedValue(entities.state)?.workflows ?? []).map((w) => [w.workflowId, w.name] as const));
  const frame: typeof props.frame = (parts) =>
    props.frame({
      ...parts,
      content: (
        <>
          <StopBanner
            workspaceId={ws}
            names={stoppedNames}
            onOpen={() => {
              setSettingsTab('Operations');
              setView('settings');
            }}
          />
          <LimitBanner
            workspaceId={ws}
            orgId={props.workspace.orgId}
            onOpen={() => {
              setSettingsTab('Organization');
              setView('settings');
            }}
          />
          {parts.content}
        </>
      ),
    });

  if (view === 'graph' || view === 'executions') {
    const wf =
      workflowList.find((w) => w.workflowId === selectedWorkflow) ??
      workflowList.find((w) => w.compilationId === activeCompilation?.compilationId) ??
      workflowList[0];
    return (
      <>
        {frame({
          nav,
          rail,
          layout: 'bare',
          content: (
            <main className="immersive">
              <Suspense fallback={<Skeleton label="Loading" />}>
                {wf === undefined ? (
                  <div className="page narrow">
                    {workflows.state.phase === 'loading' ? (
                      <Skeleton label="Loading workflows" />
                    ) : (
                      <EmptyState title="No workflow to show yet">
                        Add a document and let XO analyse it. The processes it finds can be opened here.
                      </EmptyState>
                    )}
                    <div className="row">
                      <Button variant="secondary" onClick={() => setView('work')}>
                        Back to Workflows
                      </Button>
                    </div>
                  </div>
                ) : (
                  <WorkflowEditor
                    key={wf.workflowId}
                    workspaceId={ws}
                    role={props.workspace.role}
                    workflows={workflowList}
                    workflow={wf}
                    onSelectWorkflow={setSelectedWorkflow}
                    caps={capList}
                    executions={execList}
                    runs={runList}
                    xos={xoList}
                    tab={view === 'executions' ? 'executions' : wfSettings ? 'settings' : 'editor'}
                    initialRunId={selectedRun}
                    onTab={(t) => {
                      if (t === 'executions') setView('executions');
                      else {
                        setWfSettings(t === 'settings');
                        setView('graph');
                      }
                    }}
                    onBack={() => setView('work')}
                    onChanged={refreshAll}
                    goToTasks={() => setView('tasks')}
                    goToActivity={() => setView('activity')}
                  />
                )}
              </Suspense>
            </main>
          ),
        })}
        <AskDock variant="floating" {...dock} />
        {drawerOpen ? null : (
          <button type="button" className="askdock-launch" aria-label="Ask XO" onClick={askFocus}>
            Ask XO <kbd className="cmdbar-kbd">⌘J</kbd>
          </button>
        )}
      </>
    );
  }

  const notices = (
    <>
      {firstError?.phase === 'error' ? (
        <>
          <ProblemNotice problem={firstError.problem} onRetry={refreshAll} />
          {firstError.stale !== undefined ? <p className="muted small">Showing what was loaded earlier.</p> : null}
        </>
      ) : null}

      {blocked !== undefined && mode === 'user' ? (
        <div className="notice notice-info" role="status">
          <p>
            {PAGE_LABEL[blocked]} is part of Builder mode, so you are on Home. Builder mode adds technical views; it does not change what
            you are allowed to do.
          </p>
          <div className="row">
            <Button
              variant="secondary"
              onClick={() => {
                const target = blocked;
                setMode('builder');
                setBlocked(undefined);
                replaceView(target);
              }}
            >
              Switch to Builder mode
            </Button>
            <Button variant="quiet" onClick={() => setBlocked(undefined)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
  const pageContent = (
    <main className="page">
      <header className="page-head">
        {/* S1-3: the page is named for the place; the workspace's name is on the sidebar card. */}
        <h1>{tr(place.label)}</h1>
        <AskDock variant="bar" {...dock} />
      </header>

      {notices}
      {placeTabs.length > 0 ? (
        <Tabs
          label={tr(place.label)}
          idBase="place"
          items={placeTabs.map((v) => ({ id: v.section, label: tr(v.label) }))}
          current={placeTabs.some((v) => v.section === shownAs) ? shownAs : placeTabs[0]!.section}
          onSelect={(id) => setView(id as Section)}
        />
      ) : null}
      <div
        {...(placeTabs.length > 0
          ? tabPanelProps('place', placeTabs.some((v) => v.section === shownAs) ? shownAs : placeTabs[0]!.section)
          : {})}
        className={placeTabs.length > 0 ? 'place-panel k-tabpanel' : 'place-panel'}
      >
        <ErrorBoundary resetKey={view} onError={(e, c) => reporter?.report('render', e, c)} onHome={() => setView('home')}>
          <Suspense fallback={<Skeleton label="Loading" />}>
            {view === 'workspaces' ? (
              <WorkspacesSection
                workspaces={props.workspaces}
                activeId={ws}
                onSelect={(id) => {
                  props.onSelectWorkspace(id);
                  setView('home');
                }}
                onNew={props.onNewWorkspace}
              />
            ) : null}
            {view === 'workflow' && workflowRouteOf(window.location.pathname) !== undefined ? (
              <WorkflowPage
                key={workflowRouteOf(window.location.pathname)!.workflowId}
                workspaceId={ws}
                workflowId={workflowRouteOf(window.location.pathname)!.workflowId}
                tab={workflowRouteOf(window.location.pathname)!.tab}
                onTab={(t) => openWorkflow(workflowRouteOf(window.location.pathname)!.workflowId, t)}
                role={props.workspace.role}
                caps={capList}
                onBack={() => setView('work')}
                onChanged={refreshAll}
                goToInbox={() => setView('tasks')}
                goToActivity={() => setView('activity')}
                goToSources={() => setView('setup')}
              />
            ) : null}
            {view === 'goals' ? (
              <GoalsScreen
                workspaceId={ws}
                canSet={can(props.workspace.role, 'author')}
                onBothSides={(to) => {
                  setBothSidesStart(to);
                  setView('bothsides');
                }}
                onProof={(of) => {
                  setProofStart(of);
                  setView('proofs');
                }}
                onPromises={(ledgerId) => {
                  setPromisesOf(ledgerId);
                  setView('promises');
                }}
                onAgreed={(ledgerId) => {
                  setAgreedOf(ledgerId);
                  setView('agreed');
                }}
                onWorkflows={() => setView('work')}
                onAi={() => setView('modeluse')}
                onDueDates={() => setView('duedates')}
              />
            ) : null}
            {view === 'bothsides' ? (
              <BothSidesScreen
                workspaceId={ws}
                canAsk={can(props.workspace.role, 'author')}
                canDecide={can(props.workspace.role, 'review')}
                canManage={can(props.workspace.role, 'manage')}
                myName={(props.email ?? '').split('@')[0]!.replace(/[._]+/g, ' ')}
                {...(bothSidesStart !== undefined ? { start: bothSidesStart } : {})}
              />
            ) : null}
            {view === 'promises' ? (
              <PromisesScreen
                workspaceId={ws}
                canRecord={can(props.workspace.role, 'author')}
                {...(promisesOf !== undefined ? { ledgerId: promisesOf } : {})}
              />
            ) : null}
            {view === 'followup' ? (
              <FollowUpScreen
                workspaceId={ws}
                canDecide={can(props.workspace.role, 'review')}
                canEnd={can(props.workspace.role, 'author')}
              />
            ) : null}
            {view === 'agreed' ? (
              <AgreedScreen
                workspaceId={ws}
                canRecord={can(props.workspace.role, 'author')}
                canSend={can(props.workspace.role, 'review')}
                {...(agreedOf !== undefined ? { ledgerId: agreedOf } : {})}
              />
            ) : null}
            {view === 'results' ? (
              <ResultsScreen
                workspaceId={ws}
                canAccept={can(props.workspace.role, 'review')}
                canClose={can(props.workspace.role, 'manage')}
                onAgreed={() => setView('agreed')}
              />
            ) : null}
            {view === 'teammemory' ? (
              <TeamMemoryScreen workspaceId={ws} canWrite={can(props.workspace.role, 'author')} onBring={() => setView('bringover')} />
            ) : null}
            {view === 'bringover' ? (
              <BringOverScreen
                workspaceId={ws}
                onMemory={() => setView('teammemory')}
                onGoal={(goal) => {
                  setStartGoal(goal);
                  setView('work');
                }}
                onCompare={compare}
                onFinished={() => setView('finished')}
                onMoving={() => setView('moving')}
              />
            ) : null}
            {view === 'finished' ? (
              <FinishedScreen workspaceId={ws} canWrite={can(props.workspace.role, 'author')} onBring={() => setView('bringover')} />
            ) : null}
            {view === 'apps' ? (
              <AppsScreen workspaceId={ws} canManage={can(props.workspace.role, 'manage')} onAsk={(t) => askInChat(t)} />
            ) : null}
            {view === 'explore' ? <ExploreScreen onOpen={openSection} onAsk={(t) => askInChat(t)} onFill={fillAsk} /> : null}
            {view === 'moving' ? (
              <MovingScreen
                workspaceId={ws}
                canWrite={can(props.workspace.role, 'author')}
                onBring={() => setView('bringover')}
                onGoal={(goal) => {
                  setStartGoal(goal);
                  setView('work');
                }}
                onCompare={compare}
                onSides={() => setView('sidebyside')}
              />
            ) : null}
            {view === 'sidebyside' ? (
              <SideBySideScreen
                workspaceId={ws}
                canAct={can(props.workspace.role, 'author')}
                start={toCompare}
                onStarted={() => setToCompare(undefined)}
                onWork={() => setView('work')}
                onAssistant={() => {
                  setSettingsTab('Your assistant');
                  setView('settings');
                }}
              />
            ) : null}
            {view === 'questions' ? (
              <QuestionsScreen
                workspaceId={ws}
                canAnswer={can(props.workspace.role, 'review')}
                canManage={can(props.workspace.role, 'manage')}
              />
            ) : null}
            {view === 'exceptions' ? (
              <ExceptionsScreen
                workspaceId={ws}
                canDecide={can(props.workspace.role, 'review')}
                canManage={can(props.workspace.role, 'manage')}
                onRules={() => setView('whatxoknows')}
              />
            ) : null}
            {view === 'companies' ? (
              <CompaniesScreen
                workspaceId={ws}
                canSettle={can(props.workspace.role, 'review')}
                canWrite={can(props.workspace.role, 'author')}
                {...(companyOf !== undefined ? { company: companyOf } : {})}
                onCompany={setCompanyOf}
              />
            ) : null}
            {view === 'duedates' ? (
              <DueDatesScreen
                workspaceId={ws}
                canKeep={can(props.workspace.role, 'author')}
                canAnswer={can(props.workspace.role, 'review')}
              />
            ) : null}
            {view === 'clients' ? (
              <ClientsScreen
                workspaceId={ws}
                canManage={can(props.workspace.role, 'manage')}
                canOffer={can(props.workspace.role, 'review')}
                onOpen={(id) => {
                  props.onSelectWorkspace(id);
                  setView('home');
                }}
              />
            ) : null}
            {view === 'handingover' ? <HandingOverScreen workspaceId={ws} canWrite={can(props.workspace.role, 'author')} /> : null}
            {view === 'proofs' ? (
              <ProofsScreen
                workspaceId={ws}
                canMake={can(props.workspace.role, 'review')}
                canEnd={can(props.workspace.role, 'author')}
                {...(proofStart !== undefined ? { start: proofStart } : {})}
                onAsk={(ask) => {
                  setBothSidesStart(ask !== undefined ? { ask } : {});
                  setView('bothsides');
                }}
              />
            ) : null}
            {view === 'modeluse' ? (
              <ModelUseScreen
                workspaceId={ws}
                canDecide={can(props.workspace.role, 'review')}
                canManage={can(props.workspace.role, 'manage')}
              />
            ) : null}
            {view === 'work' ? (
              <WorkSection
                startGoal={startGoal}
                onGoalTaken={() => setStartGoal(undefined)}
                entities={loadedValue(entities.state)?.workflows}
                onOpenWorkflowPage={(id) => openWorkflow(id)}
                openDesk={deskToOpen}
                onDeskOpened={clearDeskToOpen}
                workspaceId={ws}
                compilation={activeCompilation}
                workflows={workflowList}
                caps={capList}
                capsFailed={capsFailed}
                runs={runList}
                runtimeRuns={runtimeRunList}
                controls={loadedValue(controls.state)}
                role={props.workspace.role}
                onChanged={refreshAll}
                goToSetup={() => {
                  setSetupView('rules');
                  setView('setup');
                }}
                goToTasks={() => setView('tasks')}
                goToActivity={() => setView('activity')}
                onOpenGraph={(id) => {
                  setSelectedWorkflow(id);
                  setWfSettings(false);
                  setView('graph');
                }}
              />
            ) : null}
            {view === 'tasks' ? (
              <TasksSection
                workspaceId={ws}
                runs={runList}
                executions={execList}
                caps={capList ?? []}
                notes={notes}
                incomplete={decisionsUnknown}
                role={props.workspace.role}
                planWaiting={planWaitingList}
                onOpenWork={() => setView('work')}
                onOpenActivity={() => setView('activity')}
                onOpenBusiness={() => goToTarget('rules')}
                onChanged={refreshAll}
              />
            ) : null}
            {view === 'connect' ? (
              <ConnectSection workspaceId={ws} {...(props.workspace.role !== undefined ? { role: props.workspace.role } : {})} />
            ) : null}
            {view === 'whatxoknows' || view === 'knowledge' ? (
              <KnowledgeScreen
                key={view}
                initial={view === 'knowledge' ? 'records' : 'known'}
                known={<WhatXoKnows workspaceId={ws} {...(props.workspace.role !== undefined ? { role: props.workspace.role } : {})} />}
                business={
                  <BusinessMap
                    workspaceId={ws}
                    role={props.workspace.role}
                    onOpenWorkflow={(id) => openWorkflow(id)}
                    onOpenRules={() => goToTarget('rules')}
                  />
                }
                records={<KnowledgeSection />}
              />
            ) : null}
            {view === 'run' ? (
              <RunPage
                workspaceId={ws}
                runId={runRouteOf(window.location.pathname)?.runId ?? ''}
                role={props.workspace.role}
                onBack={() => setView('activity')}
                onOpenTasks={() => setView('tasks')}
              />
            ) : null}
            {view === 'activity' ? (
              executions.state.phase === 'loading' ? (
                <Skeleton label="Loading activity" />
              ) : executions.state.phase === 'error' && executions.state.stale === undefined ? null : (
                <ActivitySection
                  workspaceId={ws}
                  role={props.workspace.role}
                  executions={execList}
                  runs={runList}
                  notes={notes}
                  caps={capList ?? []}
                  activeCompilationId={activeCompilation?.compilationId}
                  incomplete={decisionsUnknown}
                  onOpenTasks={() => setView('tasks')}
                  onOpenRun={openRun}
                  onChanged={refreshAll}
                />
              )
            ) : null}
            {view === 'setup' ? (
              <>
                <SubNav
                  label="Sources views"
                  current={setupView}
                  items={[
                    { id: 'documents', label: 'Documents', onSelect: () => setSetupView('documents') },
                    {
                      id: 'rules',
                      label: 'Rules',
                      count: summary?.readyForReview,
                      countLabel: 'ready for review',
                      onSelect: () => setSetupView('rules'),
                    },
                    { id: 'xos', label: 'XOs', onSelect: () => setSetupView('xos') },
                  ]}
                />
                {mode === 'user' ? (
                  <p className="muted small seg-caption">
                    Documents are what you gave XO. Rules are what XO worked out from them, shown with the evidence. Only you can approve a
                    rule.
                  </p>
                ) : null}
                {setupView === 'xos' ? (
                  <PageSection
                    id="xos-list-h"
                    title="My XOs"
                    lede="XOs built from your documents."
                    actions={
                      <Button variant="primary" onClick={() => setView('create')}>
                        + Create XO
                      </Button>
                    }
                  >
                    {xoList.length === 0 ? (
                      <EmptyState title="No XOs yet">Analyse a document to make your first XO.</EmptyState>
                    ) : (
                      <ul className="list">
                        {xoList.map((x) => (
                          <li key={x.id} className="card">
                            <div className="card-main">
                              <h3>{x.label}</h3>
                              <p className="muted small">Analysed {formatWhen(x.at)}</p>
                            </div>
                            <div className="card-actions">
                              <Button
                                variant="secondary"
                                aria-label={`Open ${x.label}`}
                                onClick={() => {
                                  setXoSubject({ kind: 'analysis', id: x.id });
                                  setXoFrom('sources');
                                  setView('xo');
                                }}
                              >
                                Open
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </PageSection>
                ) : setupView === 'documents' ? (
                  <ContextSection
                    workspaceId={ws}
                    role={props.workspace.role}
                    sources={sources.state}
                    compilations={compilations.state.phase === 'ready' ? compilations.state.value : []}
                    onChanged={refreshAll}
                    onAnalysed={(c) => {
                      setPickedCompilation(c.compilationId);
                      refreshAll();
                      setSetupView('rules');
                    }}
                  />
                ) : (
                  <>
                    <RuleReadings workspaceId={ws} role={props.workspace.role} onChanged={refreshAll} />
                    <ReviewSection
                      workspaceId={ws}
                      compilation={activeCompilation}
                      compilations={succeeded}
                      onPickCompilation={setPickedCompilation}
                      caps={caps.state}
                      executions={execList}
                      onChanged={refreshAll}
                      goToContext={() => setSetupView('documents')}
                    />
                  </>
                )}
              </>
            ) : null}
            {view === 'processes' && mode === 'builder' ? (
              <ProcessesSection
                state={workflows.state}
                reload={workflows.reload}
                onOpenContract={(id) => {
                  setFocusedCapability(id);
                  setView('contracts');
                }}
              />
            ) : null}
            {view === 'contracts' && mode === 'builder' ? (
              <ContractsSection
                caps={caps.state}
                workspaceId={ws}
                compilationId={activeCompilation?.compilationId}
                role={props.workspace.role}
                onChanged={refreshAll}
                workflows={workflowList}
                focus={focusedCapability}
                goToSources={() => goToTarget('rules')}
                goToProcesses={() => setView('processes')}
              />
            ) : null}
            {view === 'create' ? (
              <CreateXo
                workspaceId={ws}
                role={props.workspace.role}
                sources={sources.state}
                compilations={succeeded}
                onChanged={refreshAll}
                goTo={goToTarget}
                onTestInChat={askFocus}
                onOpenXo={(id) => {
                  setXoSubject({ kind: 'analysis', id });
                  setXoFrom('sources');
                  setView('xo');
                }}
              />
            ) : null}
            {view === 'xo' ? (
              xoSubject === undefined ? (
                <EmptyState title="No XO selected">
                  <Button variant="secondary" onClick={() => setView(xoFrom === 'library' ? 'library' : 'setup')}>
                    {xoFrom === 'library' ? 'Back to the Library' : 'Back to My XOs'}
                  </Button>
                </EmptyState>
              ) : (
                <XoInspector
                  workspaceId={ws}
                  subject={xoSubject}
                  backTo={xoFrom === 'library' ? 'the Library' : 'My XOs'}
                  compilations={succeeded}
                  sources={loadedValue(sources.state) ?? []}
                  onBack={() => {
                    if (xoFrom === 'library') {
                      setView('library');
                      return;
                    }
                    setSetupView('xos');
                    setView('setup');
                  }}
                  goTo={goToTarget}
                />
              )
            ) : null}
            {view === 'library' ? (
              <LibraryScreen
                workspace={props.workspace}
                goTo={goToTarget}
                onOpenPackage={(id) => {
                  setXoSubject({ kind: 'package', id });
                  setXoFrom('library');
                  setView('xo');
                }}
                mine={xoList}
                onOpenMine={(id) => {
                  setXoSubject({ kind: 'analysis', id });
                  setXoFrom('library');
                  setView('xo');
                }}
              />
            ) : null}
            {view === 'audit' ? (
              <AuditScreen
                workspace={props.workspace}
                onManageMembers={() => {
                  setSettingsTab('Members');
                  setView('settings');
                }}
              />
            ) : null}
            {view === 'settings' ? (
              <SettingsScreen
                key={settingsTab}
                workspace={props.workspace}
                initialTab={settingsTab}
                onWorkspaceGone={props.onShowChooser}
                onConnect={() => setView('connect')}
              />
            ) : null}
            {view === 'platform' && mode === 'builder' ? (
              <>
                <XosSection
                  analyses={succeeded}
                  sourceCount={loadedValue(sources.state)?.length ?? 0}
                  summary={summary}
                  next={step}
                  goTo={goToTarget}
                />
                <PlatformSection />
              </>
            ) : null}
          </Suspense>
        </ErrorBoundary>
      </div>
    </main>
  );
  const homeContent = (
    <ErrorBoundary resetKey={view} onError={(e, c) => reporter?.report('render', e, c)} onHome={() => setView('home')}>
      <Suspense fallback={<Skeleton label="Loading" />}>
        <Home
          workspaceId={ws}
          email={props.email}
          canAudit={can(props.workspace.role, 'audit')}
          compilation={activeCompilation}
          workflows={workflowList}
          caps={capList}
          runs={runList}
          runtimeRuns={runtimeRunList}
          planWaiting={planWaitingList}
          planRuns={planRunList}
          standalonePending={standalonePending}
          next={step}
          role={props.workspace.role}
          onSeeBusiness={() => setView('whatxoknows')}
          incomplete={homeIncomplete}
          loading={homeLoading}
          sources={loadedValue(sources.state) ?? []}
          compilations={loadedValue(compilations.state) ?? []}
          readyForReview={summary?.readyForReview ?? 0}
          latestDocument={latestDocument}
          goTo={goToTarget}
          onOpenDesk={(id) => {
            setDeskToOpen(id);
            goToTarget('workflows');
          }}
          dock={dock}
          notices={notices}
          onCloseChat={() => {
            setDrawerOpen(false);
            if (view === 'chat') setView('home');
            else if (conversationRouteOf(window.location.pathname) !== undefined) replaceView(view);
          }}
          onOpenRun={(r) => {
            setSelectedWorkflow(r.workflowId);
            setSelectedRun(r.workflowExecutionId);
            setView('executions');
          }}
          goToActivity={() => setView('activity')}
          due={loadedValue(dueMine.state)}
          onDueDates={() => setView('duedates')}
          onClients={() => setView('clients')}
          attention={loadedValue(attention.state)}
          onCompany={openCompany}
          onExceptions={() => setView('exceptions')}
          onQuestions={() => setView('questions')}
          onOwnWord={() => setView('promises')}
          onTeamMemory={() => setView('teammemory')}
          onBring={() => setView('bringover')}
          onSides={() => setView('sidebyside')}
          onFinished={() => setView('finished')}
          onMoving={() => setView('moving')}
        />
      </Suspense>
    </ErrorBoundary>
  );
  const content = (
    <OpenCompany.Provider value={openCompany}>
      <OpenCompare.Provider value={can(props.workspace.role, 'author') ? compare : undefined}>
        {isHome ? homeContent : pageContent}
      </OpenCompare.Provider>
    </OpenCompany.Provider>
  );
  const commands: PaletteCommand[] = [
    { id: 'home', label: 'Go to Home', run: () => setView('home') },
    { id: 'ask', label: 'Ask XO', hint: '⌘J', run: askFocus },
    { id: 'chat', label: 'Open full chat', run: () => setView('chat') },
    { id: 'goals', label: 'Go to Goals', run: () => setView('goals') },
    { id: 'bothsides', label: 'Go to Both sides', run: () => setView('bothsides') },
    { id: 'promises', label: 'Go to Promises', run: () => setView('promises') },
    { id: 'followup', label: 'Go to Following up', run: () => setView('followup') },
    { id: 'proofs', label: 'Go to Proofs', run: () => setView('proofs') },
    { id: 'agreed', label: 'Go to Agreed rates', run: () => setView('agreed') },
    { id: 'results', label: 'Go to Results', run: () => setView('results') },
    { id: 'questions', label: 'Go to Questions', run: () => setView('questions') },
    { id: 'teammemory', label: 'Go to Team memory', run: () => setView('teammemory') },
    { id: 'bringover', label: 'Bring what Claude or ChatGPT knows', run: () => setView('bringover') },
    { id: 'finished', label: 'Go to Finished documents', run: () => setView('finished') },
    { id: 'explore', label: 'Everything XO does', run: () => setView('explore') },
    { id: 'apps', label: 'Go to Apps', run: () => setView('apps') },
    { id: 'moving', label: 'Go to Moving over', run: () => setView('moving') },
    { id: 'sidebyside', label: 'Go to Side by side', run: () => setView('sidebyside') },
    { id: 'exceptions', label: 'Go to Exceptions', run: () => setView('exceptions') },
    { id: 'companies', label: 'Go to Companies', run: () => setView('companies') },
    { id: 'duedates', label: 'Go to Due dates', run: () => setView('duedates') },
    { id: 'clients', label: 'Go to Clients', run: () => setView('clients') },
    { id: 'handingover', label: 'Go to Handing over', run: () => setView('handingover') },
    { id: 'modeluse', label: 'Go to AI models', run: () => setView('modeluse') },
    { id: 'work', label: 'Go to Workflows', run: () => setView('work') },
    { id: 'setup', label: 'Go to Sources', run: () => setView(sourcesHome) },
    { id: 'knowledge', label: 'Go to Knowledge', run: () => setView('whatxoknows') },
    { id: 'create', label: 'Create XO', run: () => setView('create') },
    { id: 'tasks', label: 'Go to Approvals', run: () => setView('tasks') },
    { id: 'executions', label: 'Go to Executions', run: () => setView('executions') },
    { id: 'library', label: 'Go to Library', run: () => setView('library') },
    { id: 'activity', label: 'Go to Activity', run: () => setView('activity') },
    { id: 'audit', label: 'Go to Audit log', hint: 'Preview', run: () => setView('audit') },
    { id: 'settings', label: 'Go to Settings', run: () => setView('settings') },
    {
      id: 'help',
      label: 'Open help',
      run: () => {
        setHelpArticle(undefined);
        setHelpOpen(true);
      },
    },
    {
      id: 'theme',
      label: appliedTheme(theme) === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
      run: () => setThemeChoice(appliedTheme(theme) === 'dark' ? 'light' : 'dark'),
    },
  ];
  return (
    <>
      <BringFiles.Provider value={can(props.workspace.role, 'author') ? bringFiles : undefined}>
        {frame({ nav, rail, content, layout: 'standard', bottomBar })}
      </BringFiles.Provider>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      <Sheet open={helpOpen} title="Help" description="Short articles on using XO, in plain words." onClose={() => setHelpOpen(false)}>
        <HelpCentre article={helpArticle} onOpen={setHelpArticle} />
        <p className="small muted">
          <a href={helpArticle === undefined ? '/help' : `/help/${helpArticle}`} target="_blank" rel="noreferrer">
            Open help in its own page
          </a>
        </p>
      </Sheet>
    </>
  );
}

function RailButton(props: { current: boolean; label: string; icon: IconName; onSelect: () => void }) {
  return (
    <button
      type="button"
      className="rail-btn"
      aria-label={props.label}
      title={props.label}
      aria-current={props.current ? 'page' : undefined}
      onClick={props.onSelect}
    >
      <Icon name={props.icon} />
    </button>
  );
}
