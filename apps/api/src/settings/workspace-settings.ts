import { ErrorCode, XoError } from '@xo/errors';
import { SUPPORTED_PROVIDER_IDS } from '../routes/runtime/provider-factory.js';
import { isKnownRegion } from '../workspace/regions.js';
import { RETENTION_CATEGORIES, type RetentionCategory } from '../protection/retention.js';

/**
 * Per-workspace configuration, one JSON document with an optimistic-concurrency `revision`.
 *
 * Every field here is either ENFORCED by this server (and says where), or it is rejected at save time — a setting the
 * server cannot honor is never silently stored as if it were in effect. `describeEffect()` in settings-routes reports
 * which is which, per section, so a UI can show "enforced" vs "declared" truthfully.
 */

export const RUNTIME_LOCATIONS = ['this_computer', 'private_server', 'cloud'] as const;
export type RuntimeLocation = (typeof RUNTIME_LOCATIONS)[number];

/** Providers that run on the caller's own machine. Everything else sends prompts off-box and is refused in air-gapped mode. */
export const LOCAL_PROVIDER_IDS: ReadonlySet<string> = new Set(['ollama']);

export interface ModelChoice {
  readonly provider: string;
  readonly model: string;
}

/**
 * ADR 0055 — whether workflows in this workspace may use model steps (classify, summarise, draft, read), and how. `off` (the
 * default): a model step escalates. `local`: only a model on this instance's own network, which may see the step's real inputs.
 * `hosted_tokenised`: a contracted hosted model the residency policy allows typed requests to, which sees protected values only as
 * the workflow vault's placeholders. `dailyCalls` caps the model calls all of this workspace's model steps make in a UTC day.
 */
export const MODEL_STEP_MODES = ['off', 'local', 'hosted_tokenised'] as const;
export type ModelStepMode = (typeof MODEL_STEP_MODES)[number];
export interface ModelStepSettings {
  readonly mode: ModelStepMode;
  readonly dailyCalls: number;
}
export const DEFAULT_MODEL_STEP_DAILY_CALLS = 200;
export const MAX_MODEL_STEP_DAILY_CALLS = 100_000;

export interface WorkspaceSettings {
  readonly revision: number;
  readonly runtime: { readonly location: RuntimeLocation };
  readonly model: { readonly primary: ModelChoice | null; readonly fallback: ModelChoice | null };
  /** Blocks every outbound network call made on this workspace's behalf (URL import, off-box model providers). */
  readonly airGapped: boolean;
  readonly trust: {
    /** Registry publish and XO install refuse packages that carry no signatures. */
    readonly requireSignedPackages: boolean;
    /** PX-7: a workflow starts only with a current readiness certificate (READY or READY with declared conditions). */
    readonly requireReadinessCertificate?: boolean;
    /**
     * X12: an XO is installed and used only with an author's and a different reviewer's signatures, each by a key registered with
     * this workspace (`/signing-keys`) and in force (a rotated key only after its delay).
     */
    readonly requireAuthorAndReviewer?: boolean;
  };
  /** ADR 0055: absent means off. */
  readonly modelSteps?: ModelStepSettings;
  readonly notifications: {
    readonly onEscalation: boolean;
    readonly onRunFailure: boolean;
    readonly onWorkflowComplete: boolean;
  };
  /** S12: this workspace's retention, per category, in days (absent: the instance default). Enforced by the retention sweep. */
  readonly retention?: Partial<Record<RetentionCategory, number>>;
  /** RT11: the workspace's own holidays (YYYY-MM-DD), skipped by waits counted in working days, beside Saturday and Sunday. */
  readonly holidays?: readonly string[];
  readonly updatedAt?: string;
  readonly updatedBy?: string;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  revision: 0,
  runtime: { location: 'this_computer' },
  model: { primary: null, fallback: null },
  airGapped: false,
  trust: { requireSignedPackages: false },
  notifications: { onEscalation: true, onRunFailure: true, onWorkflowComplete: false },
};

function invalid(message: string): never {
  throw new XoError(ErrorCode.INVALID_ARGUMENT, message);
}

function obj(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalid(`"${where}" must be an object`);
  return value as Record<string, unknown>;
}

function rejectUnknown(o: Record<string, unknown>, allowed: readonly string[], where: string): void {
  for (const key of Object.keys(o)) if (!allowed.includes(key)) invalid(`unknown field "${key}" in ${where}`);
}

function bool(o: Record<string, unknown>, key: string, where: string): boolean | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') invalid(`"${where}.${key}" must be a boolean`);
  return v;
}

function parseModelChoice(value: unknown, where: string): ModelChoice | null {
  if (value === null) return null;
  const o = obj(value, where);
  rejectUnknown(o, ['provider', 'model'], where);
  const provider = o['provider'];
  const model = o['model'];
  if (typeof provider !== 'string' || !(SUPPORTED_PROVIDER_IDS as readonly string[]).includes(provider)) {
    invalid(`"${where}.provider" must be one of: ${SUPPORTED_PROVIDER_IDS.join(', ')}`);
  }
  if (typeof model !== 'string' || model.trim().length === 0 || model.length > 120 || /[\s]/.test(model)) {
    invalid(`"${where}.model" must be a non-empty model id (no whitespace, at most 120 characters)`);
  }
  return { provider, model: model.trim() };
}

export interface SettingsPatch {
  readonly expectedRevision?: number;
  readonly runtime?: { readonly location: RuntimeLocation };
  readonly model?: { readonly primary?: ModelChoice | null; readonly fallback?: ModelChoice | null };
  readonly airGapped?: boolean;
  readonly region?: string;
  readonly trust?: {
    readonly requireSignedPackages?: boolean;
    readonly requireReadinessCertificate?: boolean;
    readonly requireAuthorAndReviewer?: boolean;
  };
  readonly notifications?: { readonly onEscalation?: boolean; readonly onRunFailure?: boolean; readonly onWorkflowComplete?: boolean };
  readonly modelSteps?: { readonly mode?: ModelStepMode; readonly dailyCalls?: number };
  /** S12: a category set to null goes back to the instance default. */
  readonly retention?: Partial<Record<RetentionCategory, number | null>>;
  /** RT11: replaces the holiday list (an empty list clears it). */
  readonly holidays?: readonly string[];
}

/** Parses an untrusted PUT body. Unknown fields anywhere are rejected, not ignored. */
export function parseSettingsPatch(body: unknown, availableLocations: readonly RuntimeLocation[]): SettingsPatch {
  const o = obj(body, 'body');
  rejectUnknown(
    o,
    ['expectedRevision', 'runtime', 'model', 'airGapped', 'region', 'trust', 'notifications', 'modelSteps', 'retention', 'holidays'],
    'settings',
  );
  const patch: { -readonly [K in keyof SettingsPatch]: SettingsPatch[K] } = {};

  if (o['expectedRevision'] !== undefined) {
    if (typeof o['expectedRevision'] !== 'number' || !Number.isInteger(o['expectedRevision']) || o['expectedRevision'] < 0) {
      invalid('"expectedRevision" must be a non-negative integer');
    }
    patch.expectedRevision = o['expectedRevision'];
  }
  if (o['runtime'] !== undefined) {
    const r = obj(o['runtime'], 'runtime');
    rejectUnknown(r, ['location'], 'runtime');
    const location = r['location'];
    if (typeof location !== 'string' || !(RUNTIME_LOCATIONS as readonly string[]).includes(location)) {
      invalid(`"runtime.location" must be one of: ${RUNTIME_LOCATIONS.join(', ')}`);
    }
    if (!availableLocations.includes(location as RuntimeLocation)) {
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        `runtime location "${location}" is not available on this deployment (available: ${availableLocations.join(', ')})`,
      );
    }
    patch.runtime = { location: location as RuntimeLocation };
  }
  if (o['model'] !== undefined) {
    const m = obj(o['model'], 'model');
    rejectUnknown(m, ['primary', 'fallback'], 'model');
    patch.model = {
      ...(m['primary'] !== undefined ? { primary: parseModelChoice(m['primary'], 'model.primary') } : {}),
      ...(m['fallback'] !== undefined ? { fallback: parseModelChoice(m['fallback'], 'model.fallback') } : {}),
    };
  }
  const air = bool(o, 'airGapped', 'settings');
  if (air !== undefined) patch.airGapped = air;
  if (o['region'] !== undefined) {
    if (!isKnownRegion(o['region'])) invalid('"region" must be one of the ids from GET /regions');
    patch.region = o['region'];
  }
  if (o['trust'] !== undefined) {
    const t = obj(o['trust'], 'trust');
    rejectUnknown(t, ['requireSignedPackages', 'requireReadinessCertificate', 'requireAuthorAndReviewer'], 'trust');
    const req = bool(t, 'requireSignedPackages', 'trust');
    const cert = bool(t, 'requireReadinessCertificate', 'trust');
    const pair = bool(t, 'requireAuthorAndReviewer', 'trust');
    patch.trust = {
      ...(req !== undefined ? { requireSignedPackages: req } : {}),
      ...(cert !== undefined ? { requireReadinessCertificate: cert } : {}),
      ...(pair !== undefined ? { requireAuthorAndReviewer: pair } : {}),
    };
  }
  if (o['notifications'] !== undefined) {
    const n = obj(o['notifications'], 'notifications');
    rejectUnknown(n, ['onEscalation', 'onRunFailure', 'onWorkflowComplete'], 'notifications');
    const a = bool(n, 'onEscalation', 'notifications');
    const b = bool(n, 'onRunFailure', 'notifications');
    const c = bool(n, 'onWorkflowComplete', 'notifications');
    patch.notifications = {
      ...(a !== undefined ? { onEscalation: a } : {}),
      ...(b !== undefined ? { onRunFailure: b } : {}),
      ...(c !== undefined ? { onWorkflowComplete: c } : {}),
    };
  }
  if (o['modelSteps'] !== undefined) {
    const m = obj(o['modelSteps'], 'modelSteps');
    rejectUnknown(m, ['mode', 'dailyCalls'], 'modelSteps');
    const mode = m['mode'];
    if (mode !== undefined && (typeof mode !== 'string' || !(MODEL_STEP_MODES as readonly string[]).includes(mode)))
      invalid(`"modelSteps.mode" must be one of: ${MODEL_STEP_MODES.join(', ')}`);
    const daily = m['dailyCalls'];
    if (daily !== undefined && (typeof daily !== 'number' || !Number.isInteger(daily) || daily < 1 || daily > MAX_MODEL_STEP_DAILY_CALLS))
      invalid(`"modelSteps.dailyCalls" must be a whole number from 1 to ${MAX_MODEL_STEP_DAILY_CALLS}`);
    patch.modelSteps = {
      ...(mode !== undefined ? { mode: mode as ModelStepMode } : {}),
      ...(daily !== undefined ? { dailyCalls: daily as number } : {}),
    };
  }
  if (o['retention'] !== undefined) {
    const r = obj(o['retention'], 'retention');
    rejectUnknown(r, RETENTION_CATEGORIES, 'retention');
    const out: Partial<Record<RetentionCategory, number | null>> = {};
    for (const c of RETENTION_CATEGORIES) {
      const v = r[c];
      if (v === undefined) continue;
      if (v !== null && (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 36_500))
        invalid(`"retention.${c}" must be a whole number of days (1 to 36500), or null for the instance default`);
      out[c] = v as number | null;
    }
    patch.retention = out;
  }
  if (o['holidays'] !== undefined) {
    const h = o['holidays'];
    if (!Array.isArray(h) || h.length > 200) invalid('"holidays" is a list of at most 200 dates (YYYY-MM-DD)');
    const days = new Set<string>();
    for (const d of h as unknown[]) {
      if (
        typeof d !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(d) ||
        Number.isNaN(Date.parse(`${d}T00:00:00Z`)) ||
        new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d
      )
        invalid(`"holidays": ${JSON.stringify(d)} is not a date (YYYY-MM-DD)`);
      days.add(d as string);
    }
    patch.holidays = [...days].sort();
  }
  return patch;
}

/** Applies a validated patch and re-checks the cross-field rules on the RESULT (so order of fields in the body never matters). */
export function applySettingsPatch(current: WorkspaceSettings, patch: SettingsPatch, updatedBy: string, now: Date): WorkspaceSettings {
  const next: WorkspaceSettings = {
    ...withoutModelSteps(current),
    revision: current.revision + 1,
    runtime: patch.runtime ?? current.runtime,
    model: {
      primary: patch.model?.primary !== undefined ? patch.model.primary : current.model.primary,
      fallback: patch.model?.fallback !== undefined ? patch.model.fallback : current.model.fallback,
    },
    airGapped: patch.airGapped ?? current.airGapped,
    trust: {
      requireSignedPackages: patch.trust?.requireSignedPackages ?? current.trust.requireSignedPackages,
      ...((patch.trust?.requireReadinessCertificate ?? current.trust.requireReadinessCertificate) === true
        ? { requireReadinessCertificate: true }
        : {}),
      ...((patch.trust?.requireAuthorAndReviewer ?? current.trust.requireAuthorAndReviewer) === true
        ? { requireAuthorAndReviewer: true }
        : {}),
    },
    ...modelStepsOf(current, patch),
    notifications: {
      onEscalation: patch.notifications?.onEscalation ?? current.notifications.onEscalation,
      onRunFailure: patch.notifications?.onRunFailure ?? current.notifications.onRunFailure,
      onWorkflowComplete: patch.notifications?.onWorkflowComplete ?? current.notifications.onWorkflowComplete,
    },
    ...retentionOf(current, patch),
    ...((patch.holidays ?? current.holidays ?? []).length > 0 ? { holidays: patch.holidays ?? current.holidays } : {}),
    updatedAt: now.toISOString(),
    updatedBy,
  };
  if (next.airGapped && next.modelSteps?.mode === 'hosted_tokenised')
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'air-gapped mode forbids hosted model steps; set modelSteps.mode to "local" or "off", or turn air-gapped mode off',
    );
  if (next.airGapped) {
    for (const [slot, choice] of [
      ['primary', next.model.primary],
      ['fallback', next.model.fallback],
    ] as const) {
      if (choice !== null && !LOCAL_PROVIDER_IDS.has(choice.provider)) {
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          `air-gapped mode forbids the off-box provider "${choice.provider}" as the ${slot} model; choose a local provider (${[...LOCAL_PROVIDER_IDS].join(', ')}) or turn air-gapped mode off`,
        );
      }
    }
  }
  return next;
}

/** ADR 0055: the model-step settings after a patch; omitted while they are the default (off), so older settings read unchanged. */
function modelStepsOf(current: WorkspaceSettings, patch: SettingsPatch): { modelSteps?: ModelStepSettings } {
  const mode = patch.modelSteps?.mode ?? current.modelSteps?.mode ?? 'off';
  const dailyCalls = patch.modelSteps?.dailyCalls ?? current.modelSteps?.dailyCalls ?? DEFAULT_MODEL_STEP_DAILY_CALLS;
  if (mode === 'off' && dailyCalls === DEFAULT_MODEL_STEP_DAILY_CALLS) return {};
  return { modelSteps: { mode, dailyCalls } };
}

function withoutModelSteps(s: WorkspaceSettings): Omit<WorkspaceSettings, 'modelSteps' | 'retention' | 'holidays'> {
  const { modelSteps: _dropped, retention: _r, holidays: _h, ...rest } = s;
  void _r;
  void _h;
  return rest;
}

/** S12: the retention after a patch; omitted when every category is the instance default. */
function retentionOf(current: WorkspaceSettings, patch: SettingsPatch): { retention?: Partial<Record<RetentionCategory, number>> } {
  const next: Partial<Record<RetentionCategory, number>> = { ...current.retention };
  for (const [k, v] of Object.entries(patch.retention ?? {}) as [RetentionCategory, number | null][]) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return Object.keys(next).length === 0 ? {} : { retention: next };
}
