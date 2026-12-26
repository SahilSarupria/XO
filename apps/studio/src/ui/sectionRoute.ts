import { useCallback, useEffect, useState } from 'react';

/**
 * S1-3 (plan 3, 6.1): Studio's addresses are real paths, so a link can be shared, opened in a new tab, kept through sign-in and
 * sent in a notification: `/w/<workspace>/<place>[/<view>]`. The path only selects a screen; it never grants anything, and an
 * unknown path is Home. Old `#/section` links still work: they are replaced by their path on arrival.
 */
export const SECTIONS = [
  'home',
  'chat',
  'graph',
  'executions',
  'create',
  'xo',
  'workspaces',
  'goals',
  'bothsides',
  'promises',
  'followup',
  'proofs',
  'agreed',
  'results',
  'duedates',
  'clients',
  'exceptions',
  'companies',
  'questions',
  'teammemory',
  'bringover',
  'finished',
  'handingover',
  'modeluse',
  'work',
  'sidebyside',
  'moving',
  'workflow',
  'run',
  'tasks',
  'activity',
  'setup',
  'processes',
  'contracts',
  'platform',
  'library',
  'connect',
  'apps',
  'explore',
  'knowledge',
  'whatxoknows',
  'audit',
  'settings',
] as const;
export type Section = (typeof SECTIONS)[number];

/** Screens that only exist in Builder mode, and the screen each falls back to in User mode. */
export const BUILDER_SECTIONS: Readonly<Partial<Record<Section, Section>>> = {
  processes: 'work',
  contracts: 'setup',
  platform: 'settings',
};
export const isBuilderSection = (s: Section): boolean => s in BUILDER_SECTIONS;

/** Each screen's path under `/w/<workspace>`, grouped by the eight places (Home, Goals, Inbox, Work, Sources, Knowledge, Activity, Settings). */
export const SECTION_PATH: Readonly<Record<Section, string>> = {
  home: 'home',
  chat: 'ask',
  tasks: 'inbox',
  goals: 'goals',
  bothsides: 'goals/both-sides',
  promises: 'goals/promises',
  followup: 'goals/follow-up',
  proofs: 'goals/proofs',
  agreed: 'goals/agreed',
  results: 'goals/results',
  duedates: 'goals/due-dates',
  clients: 'goals/clients',
  exceptions: 'inbox/exceptions',
  companies: 'knowledge/companies',
  questions: 'inbox/questions',
  teammemory: 'knowledge/team-memory',
  bringover: 'knowledge/bring-over',
  finished: 'knowledge/finished',
  handingover: 'knowledge/handing-over',
  modeluse: 'knowledge/ai-models',
  work: 'work',
  sidebyside: 'work/side-by-side',
  moving: 'work/moving-over',
  workflow: 'work/workflow',
  run: 'activity/run',
  library: 'work/library',
  graph: 'work/graph',
  executions: 'work/runs',
  processes: 'work/processes',
  setup: 'sources',
  connect: 'sources/connections',
  apps: 'sources/apps',
  explore: 'everything',
  create: 'sources/new',
  xo: 'sources/xo',
  contracts: 'sources/contracts',
  whatxoknows: 'knowledge',
  knowledge: 'knowledge/search',
  activity: 'activity',
  audit: 'activity/audit',
  settings: 'settings',
  workspaces: 'settings/workspaces',
  platform: 'settings/platform',
};
const BY_PATH = new Map(Object.entries(SECTION_PATH).map(([s, p]) => [p, s as Section]));

/** The tabs of a workflow's own page; the first is the default and has no path segment. */
export const WORKFLOW_PAGE_TABS = ['overview', 'runs', 'learning', 'schedule', 'setup', 'history'] as const;
export type WorkflowPageTab = (typeof WORKFLOW_PAGE_TABS)[number];
const WORKFLOW_PATH = /^\/w\/[^/]+\/work\/(wfl_[0-9a-f]{32})(?:\/(runs|learning|schedule|setup|history))?\/?$/;

/** The workflow a path names (`/w/<ws>/work/<workflowId>[/<tab>]`), if it names one. */
export function workflowRouteOf(pathname: string): { readonly workflowId: string; readonly tab: WorkflowPageTab } | undefined {
  const m = WORKFLOW_PATH.exec(pathname);
  return m === null ? undefined : { workflowId: m[1]!, tab: (m[2] as WorkflowPageTab | undefined) ?? 'overview' };
}

export function workflowPath(workspaceId: string, workflowId: string, tab: WorkflowPageTab = 'overview'): string {
  return `/w/${encodeURIComponent(workspaceId)}/work/${workflowId}${tab === 'overview' ? '' : `/${tab}`}`;
}

const RUN_PATH = /^\/w\/[^/]+\/activity\/runs\/([A-Za-z0-9_-]{1,80})\/?$/;
/** The run a path names (`/w/<ws>/activity/runs/<runId>`), if it names one. */
export function runRouteOf(pathname: string): { readonly runId: string } | undefined {
  const m = RUN_PATH.exec(pathname);
  return m === null ? undefined : { runId: m[1]! };
}
export const runPath = (workspaceId: string, runId: string): string =>
  `/w/${encodeURIComponent(workspaceId)}/activity/runs/${encodeURIComponent(runId)}`;

const CONVERSATION_PATH = /^\/w\/[^/]+\/ask\/(cnv_[0-9a-f]{32})\/?$/;
/** ADR 0095: the conversation a path names (`/w/<ws>/ask/<conversationId>`), so a reload reopens it. */
export function conversationRouteOf(pathname: string): { readonly conversationId: string } | undefined {
  const m = CONVERSATION_PATH.exec(pathname);
  return m === null ? undefined : { conversationId: m[1]! };
}
export const conversationPath = (workspaceId: string, conversationId: string): string =>
  `/w/${encodeURIComponent(workspaceId)}/ask/${conversationId}`;

/** The workspace id in a path, if there is one (`/w/<id>/…`). */
export function workspaceInPath(pathname: string): string | undefined {
  const m = /^\/w\/([^/]+)/.exec(pathname);
  if (m === null) return undefined;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
}

/** The screen a location shows: the path when it names one, else an old `#/section` link, else Home. */
export function sectionOf(loc: { readonly pathname: string; readonly hash: string }): Section {
  if (workflowRouteOf(loc.pathname) !== undefined) return 'workflow';
  if (runRouteOf(loc.pathname) !== undefined) return 'run';
  if (conversationRouteOf(loc.pathname) !== undefined) return 'chat';
  const m = /^\/w\/[^/]+\/(.*?)\/?$/.exec(loc.pathname);
  if (m !== null) return BY_PATH.get(m[1]!) ?? 'home';
  const legacy = loc.hash.replace(/^#\/?/, '').split(/[/?]/)[0] ?? '';
  return (SECTIONS as readonly string[]).includes(legacy) ? (legacy as Section) : 'home';
}

/** @deprecated kept for old callers: the screen an old `#/section` fragment names. */
export function parseSection(hash: string): Section {
  return sectionOf({ pathname: '/', hash });
}

export function pathOf(section: Section, workspaceId: string): string {
  return `/w/${encodeURIComponent(workspaceId)}/${SECTION_PATH[section]}`;
}

/**
 * The current screen, kept in the address bar so refresh, Back/Forward and copied links keep the person's place. On arrival, an
 * old `#/section` link or a bare `/` is replaced by this workspace's path. Presentation only.
 */
export function useSectionRoute(
  workspaceId: string,
): [Section, (s: Section) => void, (s: Section) => void, (workflowId: string, tab?: WorkflowPageTab) => void, (runId: string) => void] {
  const [section, setSection] = useState<Section>(() => sectionOf(window.location));
  const [, bump] = useState(0);
  useEffect(() => {
    const here = sectionOf(window.location);
    const want =
      here === 'workflow' || here === 'run' || conversationRouteOf(window.location.pathname) !== undefined
        ? window.location.pathname
        : pathOf(here, workspaceId);
    if (window.location.pathname !== want || window.location.hash !== '')
      window.history.replaceState(window.history.state, '', `${want}${window.location.search}`);
    const onPop = () => {
      setSection(sectionOf(window.location));
      bump((n) => n + 1);
    };
    // An old `#/section` link followed inside Studio (an old bookmark, a link in a note) goes to that screen's path.
    const onHash = () => {
      if (window.location.hash === '') return;
      const s = sectionOf({ pathname: '/', hash: window.location.hash });
      window.history.replaceState(window.history.state, '', `${pathOf(s, workspaceId)}${window.location.search}`);
      setSection(s);
    };
    window.addEventListener('popstate', onPop);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener('hashchange', onHash);
    };
  }, [workspaceId]);
  const go = useCallback(
    (s: Section) => {
      const to = pathOf(s, workspaceId);
      if (window.location.pathname !== to) window.history.pushState(null, '', to);
      setSection(s);
    },
    [workspaceId],
  );
  const replace = useCallback(
    (s: Section) => {
      window.history.replaceState(null, '', pathOf(s, workspaceId));
      setSection(s);
    },
    [workspaceId],
  );
  /** Open a workflow's own page (or one of its tabs): a real address, so it can be shared and kept through a reload. */
  const openWorkflow = useCallback(
    (workflowId: string, tab: WorkflowPageTab = 'overview') => {
      const to = workflowPath(workspaceId, workflowId, tab);
      if (window.location.pathname !== to) window.history.pushState(null, '', to);
      setSection('workflow');
      bump((n) => n + 1);
    },
    [workspaceId],
  );
  /** Open one run's own page: a real address, so it can be shared and kept through a reload. */
  const openRun = useCallback(
    (runId: string) => {
      const to = runPath(workspaceId, runId);
      if (window.location.pathname !== to) window.history.pushState(null, '', to);
      setSection('run');
      bump((n) => n + 1);
    },
    [workspaceId],
  );
  return [section, go, replace, openWorkflow, openRun];
}
