/**
 * ADR 0088 — the lifecycle of a workflow, as Studio reads it: its state, people, draft, versions, runs, dependencies and templates.
 * Mirrors apps/api/src/extensions/lifecycle.ts and routes/lifecycle-routes.ts.
 */
import { WireParseError, arr, bool, num, obj, optStr, str, strArr } from './wire';

export const STATES = ['draft', 'validated', 'shadow', 'approved', 'live', 'paused', 'archived'] as const;
export type LifecycleState = (typeof STATES)[number];
export type DraftStage = 'draft' | 'validated' | 'shadow' | 'approved';

export interface ShadowView {
  readonly documents: number;
  readonly same: number;
  readonly newlyPlaced: number;
  readonly noLongerPlaced: number;
  readonly different: readonly { readonly sourceId: string; readonly name: string; readonly live?: string; readonly draft?: string }[];
}
export interface DraftView {
  readonly stage: DraftStage;
  readonly name: string;
  readonly goal: string;
  readonly editedBy: string;
  readonly editedAt: string;
  readonly basedOn?: number;
  readonly checks?: { readonly problems: readonly string[]; readonly missing: readonly string[] };
  readonly shadow?: ShadowView;
  readonly approval?: { readonly by: string; readonly at: string; readonly self: boolean };
  readonly note?: string;
}
export interface LifecycleSummary {
  readonly state: LifecycleState;
  readonly published: 'unpublished' | 'live' | 'paused' | 'archived';
  readonly owner: string;
  readonly editors: readonly string[];
  readonly liveVersion?: number;
  readonly versionCount: number;
  readonly draft?: DraftView;
  readonly origin?: { readonly kind: 'duplicate' | 'template'; readonly from: string };
}
export interface LifecycleDetail {
  readonly extensionId: string;
  readonly name: string;
  readonly lifecycle: LifecycleSummary;
  readonly history: readonly { readonly at: string; readonly by: string; readonly action: string; readonly version?: number }[];
  readonly running: string | null;
  readonly can: { readonly edit: boolean; readonly review: boolean; readonly publish: boolean; readonly manage: boolean };
}

const STAGES: readonly string[] = ['draft', 'validated', 'shadow', 'approved'];
const PUBLISHED: readonly string[] = ['unpublished', 'live', 'paused', 'archived'];

function parseDraft(v: unknown, p: string): DraftView {
  const o = obj(v, p);
  const stage = str(o['stage'], `${p}.stage`);
  if (!STAGES.includes(stage)) throw new WireParseError(`${p}.stage`, STAGES.join(' | '));
  const checks = o['checks'] === undefined ? undefined : obj(o['checks'], `${p}.checks`);
  const shadow = o['shadow'] === undefined ? undefined : obj(o['shadow'], `${p}.shadow`);
  const approval = o['approval'] === undefined ? undefined : obj(o['approval'], `${p}.approval`);
  const note = optStr(o['note'], `${p}.note`);
  return {
    stage: stage as DraftStage,
    name: str(o['name'], `${p}.name`),
    goal: typeof o['goal'] === 'string' ? o['goal'] : '',
    editedBy: str(o['editedBy'], `${p}.editedBy`),
    editedAt: str(o['editedAt'], `${p}.editedAt`),
    ...(typeof o['basedOn'] === 'number' ? { basedOn: o['basedOn'] } : {}),
    ...(checks !== undefined
      ? {
          checks: {
            problems: strArr(checks['problems'], `${p}.checks.problems`),
            missing: strArr(checks['missing'], `${p}.checks.missing`),
          },
        }
      : {}),
    ...(shadow !== undefined
      ? {
          shadow: {
            documents: num(shadow['documents'], `${p}.shadow.documents`),
            same: num(shadow['same'], `${p}.shadow.same`),
            newlyPlaced: num(shadow['newlyPlaced'], `${p}.shadow.newlyPlaced`),
            noLongerPlaced: num(shadow['noLongerPlaced'], `${p}.shadow.noLongerPlaced`),
            different: arr(shadow['different'], `${p}.shadow.different`).map((d, i) => {
              const x = obj(d, `${p}.shadow.different[${i}]`);
              const live = optStr(x['live'], 'live');
              const draft = optStr(x['draft'], 'draft');
              return {
                sourceId: str(x['sourceId'], 'sourceId'),
                name: str(x['name'], 'name'),
                ...(live !== undefined ? { live } : {}),
                ...(draft !== undefined ? { draft } : {}),
              };
            }),
          },
        }
      : {}),
    ...(approval !== undefined
      ? { approval: { by: str(approval['by'], 'by'), at: str(approval['at'], 'at'), self: bool(approval['self'], 'self') } }
      : {}),
    ...(note !== undefined ? { note } : {}),
  };
}

export function parseLifecycleSummary(v: unknown, p = 'lifecycle'): LifecycleSummary {
  const o = obj(v, p);
  const state = str(o['state'], `${p}.state`);
  if (!(STATES as readonly string[]).includes(state)) throw new WireParseError(`${p}.state`, STATES.join(' | '));
  const published = str(o['published'], `${p}.published`);
  if (!PUBLISHED.includes(published)) throw new WireParseError(`${p}.published`, PUBLISHED.join(' | '));
  const origin = o['origin'] === undefined ? undefined : obj(o['origin'], `${p}.origin`);
  return {
    state: state as LifecycleState,
    published: published as LifecycleSummary['published'],
    owner: str(o['owner'], `${p}.owner`),
    editors: strArr(o['editors'], `${p}.editors`),
    ...(typeof o['liveVersion'] === 'number' ? { liveVersion: o['liveVersion'] } : {}),
    versionCount: num(o['versionCount'], `${p}.versionCount`),
    ...(o['draft'] !== undefined ? { draft: parseDraft(o['draft'], `${p}.draft`) } : {}),
    ...(origin !== undefined
      ? { origin: { kind: origin['kind'] === 'template' ? 'template' : 'duplicate', from: str(origin['from'], `${p}.origin.from`) } }
      : {}),
  };
}

/** A lifecycle change answers `{ extensionId, name, lifecycle }`. */
export function parseLifecycleChange(v: unknown): { extensionId: string; name: string; lifecycle: LifecycleSummary; version?: number } {
  const o = obj(v, 'body');
  return {
    extensionId: str(o['extensionId'], 'extensionId'),
    name: str(o['name'], 'name'),
    lifecycle: parseLifecycleSummary(o['lifecycle']),
    ...(typeof o['version'] === 'number' ? { version: o['version'] } : {}),
  };
}

export function parseLifecycleDetail(v: unknown): LifecycleDetail {
  const o = obj(v, 'body');
  const can = obj(o['can'], 'can');
  return {
    extensionId: str(o['extensionId'], 'extensionId'),
    name: str(o['name'], 'name'),
    lifecycle: parseLifecycleSummary(o['lifecycle']),
    history: arr(o['history'], 'history').map((h, i) => {
      const x = obj(h, `history[${i}]`);
      return {
        at: str(x['at'], 'at'),
        by: str(x['by'], 'by'),
        action: str(x['action'], 'action'),
        ...(typeof x['version'] === 'number' ? { version: x['version'] } : {}),
      };
    }),
    running: typeof o['running'] === 'string' ? o['running'] : null,
    can: { edit: can['edit'] === true, review: can['review'] === true, publish: can['publish'] === true, manage: can['manage'] === true },
  };
}

export interface VersionView {
  readonly version: number;
  readonly name: string;
  readonly goal: string;
  readonly publishedAt: string;
  readonly publishedBy: string;
  readonly approvedBy: string;
  readonly selfApproved: boolean;
  readonly from?: number;
  readonly note?: string;
}
export function parseVersions(v: unknown): { liveVersion: number | null; versions: VersionView[] } {
  const o = obj(v, 'body');
  return {
    liveVersion: typeof o['liveVersion'] === 'number' ? o['liveVersion'] : null,
    versions: arr(o['versions'], 'versions').map((x, i) => {
      const e = obj(x, `versions[${i}]`);
      const note = optStr(e['note'], 'note');
      return {
        version: num(e['version'], 'version'),
        name: str(e['name'], 'name'),
        goal: typeof e['goal'] === 'string' ? e['goal'] : '',
        publishedAt: str(e['publishedAt'], 'publishedAt'),
        publishedBy: str(e['publishedBy'], 'publishedBy'),
        approvedBy: str(e['approvedBy'], 'approvedBy'),
        selfApproved: e['selfApproved'] === true,
        ...(typeof e['from'] === 'number' ? { from: e['from'] } : {}),
        ...(note !== undefined ? { note } : {}),
      };
    }),
  };
}

export const RUN_STATUSES = ['running', 'succeeded', 'failed', 'cancelled', 'interrupted'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export interface RunView {
  readonly runId: string;
  readonly version: number;
  readonly trigger: 'person' | 'schedule' | 'retry';
  readonly by: string;
  readonly asOf: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly status: RunStatus;
  readonly retryOf?: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly remaining?: number;
  readonly problem?: string;
}
export function parseRun(v: unknown, p = 'run'): RunView {
  const e = obj(v, p);
  const status = str(e['status'], `${p}.status`);
  if (!(RUN_STATUSES as readonly string[]).includes(status)) throw new WireParseError(`${p}.status`, RUN_STATUSES.join(' | '));
  const trig = str(e['trigger'], `${p}.trigger`);
  const finishedAt = optStr(e['finishedAt'], 'finishedAt');
  const retryOf = optStr(e['retryOf'], 'retryOf');
  const problem = optStr(e['problem'], 'problem');
  const counts: Record<string, number> = {};
  if (e['counts'] !== undefined)
    for (const [k, n] of Object.entries(obj(e['counts'], `${p}.counts`))) if (typeof n === 'number') counts[k] = n;
  return {
    runId: str(e['runId'], `${p}.runId`),
    version: num(e['version'], `${p}.version`),
    trigger: trig === 'schedule' ? 'schedule' : trig === 'retry' ? 'retry' : 'person',
    by: str(e['by'], `${p}.by`),
    asOf: str(e['asOf'], `${p}.asOf`),
    startedAt: str(e['startedAt'], `${p}.startedAt`),
    status: status as RunStatus,
    counts,
    ...(finishedAt !== undefined ? { finishedAt } : {}),
    ...(retryOf !== undefined ? { retryOf } : {}),
    ...(typeof e['remaining'] === 'number' ? { remaining: e['remaining'] } : {}),
    ...(problem !== undefined ? { problem } : {}),
  };
}
export function parseRuns(v: unknown): { runs: RunView[]; running: string | null } {
  const o = obj(v, 'body');
  return {
    runs: arr(o['runs'], 'runs').map((r, i) => parseRun(r, `runs[${i}]`)),
    running: typeof o['running'] === 'string' ? o['running'] : null,
  };
}

export interface DependenciesView {
  readonly schemas: readonly {
    readonly id: string;
    readonly label?: string;
    readonly installed: boolean;
    readonly sharedWith: readonly { readonly extensionId: string; readonly name: string }[];
  }[];
  readonly ledger: { readonly name: string; readonly exists: boolean };
  readonly followUp?: { readonly parties: number; readonly needsSendingAccount: boolean };
  readonly reconcile?: { readonly reference: string; readonly reported: string };
  readonly derived: readonly { readonly kind: 'workflow' | 'template'; readonly id: string; readonly name: string }[];
  readonly basedOn?: { readonly kind: 'duplicate' | 'template'; readonly from: string; readonly name?: string };
}
export function parseDependencies(v: unknown): DependenciesView {
  const d = obj(obj(v, 'body')['dependencies'], 'dependencies');
  const ledger = obj(d['ledger'], 'ledger');
  const fu = d['followUp'] === undefined ? undefined : obj(d['followUp'], 'followUp');
  const rc = d['reconcile'] === undefined ? undefined : obj(d['reconcile'], 'reconcile');
  const bo = d['basedOn'] === undefined ? undefined : obj(d['basedOn'], 'basedOn');
  return {
    schemas: arr(d['schemas'], 'schemas').map((s, i) => {
      const x = obj(s, `schemas[${i}]`);
      const label = optStr(x['label'], 'label');
      return {
        id: str(x['id'], 'id'),
        ...(label !== undefined ? { label } : {}),
        installed: x['installed'] === true,
        sharedWith: arr(x['sharedWith'], 'sharedWith').map((w) => {
          const y = obj(w, 'sharedWith[]');
          return { extensionId: str(y['extensionId'], 'extensionId'), name: str(y['name'], 'name') };
        }),
      };
    }),
    ledger: { name: str(ledger['name'], 'ledger.name'), exists: ledger['exists'] === true },
    ...(fu !== undefined
      ? { followUp: { parties: num(fu['parties'], 'parties'), needsSendingAccount: fu['needsSendingAccount'] === true } }
      : {}),
    ...(rc !== undefined ? { reconcile: { reference: str(rc['reference'], 'reference'), reported: str(rc['reported'], 'reported') } } : {}),
    derived: arr(d['derived'], 'derived').map((x) => {
      const y = obj(x, 'derived[]');
      return {
        kind: y['kind'] === 'template' ? ('template' as const) : ('workflow' as const),
        id: str(y['id'], 'id'),
        name: str(y['name'], 'name'),
      };
    }),
    ...(bo !== undefined
      ? {
          basedOn: {
            kind: bo['kind'] === 'template' ? ('template' as const) : ('duplicate' as const),
            from: str(bo['from'], 'from'),
            ...(typeof bo['name'] === 'string' ? { name: bo['name'] } : {}),
          },
        }
      : {}),
  };
}

export interface TemplateView {
  readonly templateId: string;
  readonly name: string;
  readonly goal: string;
  readonly description?: string;
  readonly builtIn: boolean;
}
export function parseTemplates(v: unknown): TemplateView[] {
  return arr(obj(v, 'body')['templates'], 'templates').map((x, i) => {
    const t = obj(x, `templates[${i}]`);
    const d = optStr(t['description'], 'description');
    return {
      templateId: str(t['templateId'], 'templateId'),
      name: str(t['name'], 'name'),
      goal: typeof t['goal'] === 'string' ? t['goal'] : '',
      builtIn: t['builtIn'] === true,
      ...(d !== undefined ? { description: d } : {}),
    };
  });
}
