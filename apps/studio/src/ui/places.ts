import type { Mode } from './session';
import type { Section } from './sectionRoute';

/**
 * S1-3 (plan 3): Studio's eight places. Builder mode adds views inside a place; it never adds a place. Each place lists the
 * screens it holds, in tab order; the first is where the place opens.
 */
export type Place = 'home' | 'goals' | 'inbox' | 'work' | 'sources' | 'knowledge' | 'activity' | 'settings';

export interface PlaceView {
  readonly section: Section;
  readonly label: string;
  readonly builderOnly?: boolean;
  /** Shown only in a workspace that looks after other businesses (ADR 0113). */
  readonly firmOnly?: boolean;
}

export interface PlaceInfo {
  readonly id: Place;
  readonly label: string;
  readonly hint: string;
  readonly views: readonly PlaceView[];
  /** Screens that belong to the place but are reached from inside it (not tabs). */
  readonly also?: readonly Section[];
}

export const PLACES: readonly PlaceInfo[] = [
  { id: 'home', label: 'Home', hint: 'What needs you now', views: [{ section: 'home', label: 'Home' }], also: ['chat', 'explore'] },
  {
    id: 'goals',
    label: 'Goals',
    hint: 'What you want to reach, and what is holding it back',
    views: [
      { section: 'goals', label: 'Goals' },
      { section: 'clients', label: 'Clients', firmOnly: true },
      { section: 'duedates', label: 'Due dates' },
      { section: 'bothsides', label: 'Both sides' },
      { section: 'promises', label: 'Promises' },
      { section: 'followup', label: 'Following up' },
      { section: 'agreed', label: 'Agreed rates' },
      { section: 'proofs', label: 'Proofs' },
      { section: 'results', label: 'Results' },
    ],
  },
  {
    id: 'inbox',
    label: 'Approvals',
    hint: 'Everything waiting for a person',
    views: [
      { section: 'tasks', label: 'Approvals' },
      { section: 'exceptions', label: 'Exceptions' },
      { section: 'questions', label: 'Questions' },
    ],
  },
  {
    id: 'work',
    label: 'Workflows',
    hint: 'Your workflows: start, preview, approve',
    views: [
      { section: 'work', label: 'Workflows' },
      { section: 'sidebyside', label: 'Side by side' },
      { section: 'moving', label: 'Moving over' },
      { section: 'library', label: 'Library' },
      { section: 'processes', label: 'Processes', builderOnly: true },
    ],
    also: ['workflow', 'graph', 'executions'],
  },
  {
    id: 'sources',
    label: 'Sources',
    hint: 'Documents, folders and what XO found in them',
    views: [
      { section: 'connect', label: 'Connections' },
      { section: 'apps', label: 'Apps' },
      { section: 'setup', label: 'Documents and rules' },
      { section: 'contracts', label: 'Contracts', builderOnly: true },
    ],
    also: ['create', 'xo'],
  },
  {
    id: 'knowledge',
    label: 'Knowledge',
    hint: 'What XO knows, and what waits for review',
    // One screen (S1-10): what XO knows, its records and what waits for review. `knowledge` is still an address that opens it.
    views: [
      { section: 'whatxoknows', label: 'What XO knows' },
      { section: 'teammemory', label: 'Team memory' },
      { section: 'finished', label: 'Finished documents' },
      { section: 'companies', label: 'Companies' },
      { section: 'modeluse', label: 'AI models' },
      { section: 'handingover', label: 'Handing over' },
    ],
    also: ['knowledge', 'bringover'],
  },
  {
    id: 'activity',
    label: 'Activity',
    hint: 'What has run, and who did what',
    views: [
      { section: 'activity', label: 'Runs' },
      { section: 'audit', label: 'Audit log' },
    ],
    also: ['run'],
  },
  {
    id: 'settings',
    label: 'Settings',
    hint: 'Workspace, members, connections and appearance',
    views: [
      { section: 'settings', label: 'Settings' },
      { section: 'workspaces', label: 'All workspaces' },
      { section: 'platform', label: 'Platform', builderOnly: true },
    ],
  },
];

const BY_SECTION = new Map<Section, PlaceInfo>();
for (const p of PLACES) for (const s of [...p.views.map((v) => v.section), ...(p.also ?? [])]) BY_SECTION.set(s, p);

export function placeOf(section: Section): PlaceInfo {
  return BY_SECTION.get(section) ?? PLACES[0]!;
}

/** The tabs a place shows in this mode (none when it has only one view). */
export function viewsOf(place: PlaceInfo, mode: Mode, isFirm = false): readonly PlaceView[] {
  const views = place.views.filter((v) => (v.builderOnly !== true || mode === 'builder') && (v.firmOnly !== true || isFirm));
  return views.length > 1 ? views : [];
}
