import { StandingApprovalsList } from './StandingApprovals';
import { EmergencyStops } from './EmergencyStops';
import { useState, type ReactNode } from 'react';
import { can, roleLabel, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { RuntimeStatus, SettingsView } from '../platform/wire-studio';
import { MembersPanel } from './MembersPanel';
import { DailyBrief } from './DailyBrief';
import { VoiceSettings } from './Voice';
import { Destinations } from './Destinations';
import { Capabilities, YourSystems } from './Capabilities';
import { KeptVersions } from './Applications';
import { OrganizationPanel } from './OrganizationPanel';
import { PrivacyPanel } from './PrivacyPanel';
import { AssistantPanel } from './AssistantPanel';
import { ByMailPanel } from './ByMailPanel';
import { FirmsPanel } from './FirmsPanel';
import { TakeoutPanel } from './TakeoutPanel';
import { ConnectedAccounts } from './ConnectedAccounts';
import { Banner, Button, Checkbox, Field, RadioGroup, Select, SideTabs, TextField, tabPanelProps } from './kit';
import { Badge, loadedValue, ProblemNotice, Skeleton, useLoad, When } from './primitives';
import { useSession, type Mode } from './session';
import { useTheme, type Theme } from './theme';
import { tr } from '../i18n/tr';
import { formatDate, formatNumber, useLocale, type Formats, type Language } from '../domain/locale';

export const SETTINGS_TABS = [
  'General',
  'Members',
  'Your assistant',
  'XO by email',
  'Firms and clients',
  'Organization',
  'Privacy and data',
  'Connected accounts',
  'Models and runtime',
  'Data and residency',
  'Trust and signing',
  'Notifications',
  'Destinations',
  'What XO can do',
  'Your systems',
  'Standing approvals',
  'Operations',
] as const;
export type Tab = (typeof SETTINGS_TABS)[number];
/** The sections, grouped the way people look for them: this workspace, its data, what XO may do, and the organisation. */
const GROUPS: readonly { label: string; tabs: readonly Tab[] }[] = [
  { label: 'Workspace', tabs: ['General', 'Members', 'Your assistant', 'XO by email', 'Firms and clients', 'Notifications', 'Operations'] },
  { label: 'Data and privacy', tabs: ['Privacy and data', 'Data and residency', 'Connected accounts', 'Destinations'] },
  { label: 'What XO may do', tabs: ['Models and runtime', 'What XO can do', 'Your systems', 'Standing approvals', 'Trust and signing'] },
  { label: 'Organization', tabs: ['Organization'] },
];

const LOCATIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: 'this_computer', label: 'This computer' },
  { id: 'private_server', label: 'Private server' },
  { id: 'cloud', label: 'Cloud' },
];

const STATUS_TONE = { online: 'success', degraded: 'warning', offline: 'danger' } as const;

/**
 * Settings. Everything here is read from and saved to the platform. The platform reports, for each setting, whether it
 * is ENFORCED or only DECLARED, and this screen repeats that wording instead of improving on it: residency is a
 * declaration, "require signed packages" is a presence check (nothing verifies signatures), and runtime location can
 * only be one the deployment offers. Saving is guarded by the revision the screen loaded, so a change made elsewhere is
 * reported rather than overwritten.
 */
export function SettingsScreen(props: { workspace: Workspace; initialTab?: Tab; onWorkspaceGone?: () => void; onConnect?: () => void }) {
  const [tab, setTab] = useState<Tab>(props.initialTab ?? 'General');
  return (
    <section className="section" aria-labelledby="settings-h">
      <h2 id="settings-h" className="visually-hidden">
        Settings
      </h2>
      <div className="settings">
        <SideTabs
          label="Settings sections"
          idBase="st"
          groups={GROUPS.map((g) => ({ label: tr(g.label), items: g.tabs.map((t) => ({ id: t, label: tr(t) })) }))}
          current={tab}
          onSelect={(t) => setTab(t as Tab)}
        />
        <div {...tabPanelProps('st', tab)} className="settings-body">
          <h2 className="settings-title">{tr(tab)}</h2>
          {tab === 'General' ? <GeneralTab workspace={props.workspace} /> : null}
          {tab === 'Members' ? (
            <MembersPanel
              workspaceId={props.workspace.workspaceId}
              role={props.workspace.role}
              personal={props.workspace.kind === 'personal'}
            />
          ) : null}
          {tab === 'Your assistant' ? <AssistantPanel workspaceId={props.workspace.workspaceId} /> : null}
          {tab === 'XO by email' ? <ByMailPanel workspaceId={props.workspace.workspaceId} onConnect={props.onConnect} /> : null}
          {tab === 'Firms and clients' ? (
            <FirmsPanel
              workspaceId={props.workspace.workspaceId}
              canManage={can(props.workspace.role, 'manage')}
              canAnswer={can(props.workspace.role, 'review')}
            />
          ) : null}
          {tab === 'Organization' ? <OrganizationPanel /> : null}
          {tab === 'Privacy and data' ? (
            <>
              <PrivacyPanel
                workspace={props.workspace}
                {...(props.onWorkspaceGone !== undefined ? { onWorkspaceGone: props.onWorkspaceGone } : {})}
              />
              {can(props.workspace.role, 'manage') ? <TakeoutPanel workspaceId={props.workspace.workspaceId} /> : null}
            </>
          ) : null}
          {tab === 'Connected accounts' ? <ConnectedAccounts workspace={props.workspace} /> : null}
          {tab === 'Models and runtime' ? <ModelsTab workspace={props.workspace} /> : null}
          {tab === 'Data and residency' ? (
            <>
              <ResidencyTab workspace={props.workspace} />
              <KeptVersions workspaceId={props.workspace.workspaceId} canManage={can(props.workspace.role, 'manage')} />
            </>
          ) : null}
          {tab === 'Trust and signing' ? <TrustTab workspace={props.workspace} /> : null}
          {tab === 'Notifications' ? <NotificationsTab workspace={props.workspace} /> : null}
          {tab === 'Destinations' ? (
            <Destinations workspaceId={props.workspace.workspaceId} canManage={can(props.workspace.role, 'manage')} />
          ) : null}
          {tab === 'What XO can do' ? (
            <Capabilities
              workspaceId={props.workspace.workspaceId}
              canManage={can(props.workspace.role, 'manage')}
              role={props.workspace.role}
            />
          ) : null}
          {tab === 'Your systems' ? (
            <YourSystems workspaceId={props.workspace.workspaceId} canManage={can(props.workspace.role, 'manage')} />
          ) : null}
          {tab === 'Standing approvals' ? (
            <StandingApprovalsList workspaceId={props.workspace.workspaceId} role={props.workspace.role} />
          ) : null}
          {tab === 'Operations' ? (
            <EmergencyStops
              workspaceId={props.workspace.workspaceId}
              {...(props.workspace.role !== undefined ? { role: props.workspace.role } : {})}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** U10: the language Studio speaks and how it writes numbers and dates, for this person on this device. */
function LanguageAndFormats() {
  const [locale, setLocale] = useLocale();
  // each choice shows what it looks like, written in that choice
  const example = (formats: Formats) => {
    const c = { ...locale, formats };
    return `${formatNumber(1234567, {}, c)} · ${formatDate('2026-12-19T12:00:00.000Z', {}, c)}`;
  };
  return (
    <>
      <h3>{tr('Language and formats')}</h3>
      <RadioGroup
        legend={tr('Language')}
        value={locale.language}
        onChange={(language) => setLocale({ language })}
        options={(['en', 'hi'] as const satisfies readonly Language[]).map((l) => ({
          value: l,
          // each language named in itself, so a person can find their own
          label: l === 'hi' ? 'हिंदी (Hindi)' : 'English',
        }))}
      />
      <RadioGroup
        legend={tr('Numbers and dates')}
        value={locale.formats}
        onChange={(formats) => setLocale({ formats })}
        options={(['indian', 'device'] as const satisfies readonly Formats[]).map((f) => ({
          value: f,
          label: tr(f === 'indian' ? 'Indian ({example})' : 'As this device writes them ({example})', { example: example(f) }),
        }))}
      />
      <p className="muted small">
        {tr('Hindi covers the main screens so far; anything not yet translated stays in English. Your choice is kept on this device.')}
      </p>
    </>
  );
}

function GeneralTab(props: { workspace: Workspace }) {
  const { mode, setMode } = useSession();
  const [theme, setTheme] = useTheme();
  const modes: readonly Mode[] = ['user', 'builder'];
  const w = props.workspace;
  return (
    <>
      <h3>{tr('Detail level')}</h3>
      <p className="muted small">
        {tr('User mode keeps to plain language. Builder mode adds technical screens. Neither changes what you are allowed to do.')}
      </p>
      <RadioGroup
        legend={tr('Detail level')}
        value={mode}
        onChange={(m) => setMode(m)}
        options={modes.map((m) => ({ value: m, label: m === 'user' ? tr('User mode') : tr('Builder mode') }))}
      />
      <h3>{tr('Appearance')}</h3>
      <RadioGroup
        legend={tr('Theme')}
        value={theme}
        onChange={(t) => setTheme(t)}
        options={(['dark', 'light', 'system'] as const satisfies readonly Theme[]).map((t) => ({
          value: t,
          label: t === 'system' ? tr('Match this device') : t === 'dark' ? tr('Dark theme (default)') : tr('Light theme'),
        }))}
      />
      <LanguageAndFormats />
      <VoiceSettings />
      <h3>Workspace</h3>
      <dl className="xoi-dl">
        <div className="xoi-dl-row">
          <dt>Name</dt>
          <dd>{w.name ?? 'Untitled workspace'}</dd>
        </div>
        {w.kind !== undefined ? (
          <div className="xoi-dl-row">
            <dt>Type</dt>
            <dd>{w.kind === 'personal' ? 'Personal (one person)' : 'Team'}</dd>
          </div>
        ) : null}
        {w.memberCount !== undefined ? (
          <div className="xoi-dl-row">
            <dt>Members</dt>
            <dd>{w.memberCount}</dd>
          </div>
        ) : null}
        <div className="xoi-dl-row">
          <dt>Declared region</dt>
          <dd>{w.regionLabel ?? w.region ?? 'Not set'}</dd>
        </div>
        {w.role !== undefined ? (
          <div className="xoi-dl-row">
            <dt>Your role</dt>
            <dd>{roleLabel(w.role)}</dd>
          </div>
        ) : null}
      </dl>
    </>
  );
}

/** Shared load + save wiring for the tabs that edit platform settings. */
function useSettingsEditor(workspace: Workspace) {
  const { client } = useSession();
  const view = useLoad(() => client.getSettings(workspace.workspaceId), [client, workspace.workspaceId]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const canEdit = can(workspace.role, 'manage');
  const current = loadedValue(view.state);

  async function save(patch: Record<string, unknown>) {
    if (current === undefined) return;
    setSaving(true);
    setProblem(undefined);
    setNotice(undefined);
    const r = await client.updateSettings(workspace.workspaceId, { expectedRevision: current.settings.revision, ...patch });
    setSaving(false);
    if (r.ok) {
      setNotice('Saved.');
      view.reload();
      return;
    }
    if (r.problem.reason === 'stale_revision') {
      setNotice('These settings were changed by someone else, so nothing was saved. The latest values are shown; make your change again.');
      view.reload();
      return;
    }
    setProblem(r.problem);
  }
  return {
    view,
    current,
    problem,
    saving,
    notice,
    canEdit,
    save,
    editHint: canEdit ? undefined : whyNot(workspace.role, 'manage', 'changing settings'),
  };
}

function Feedback(props: { ed: ReturnType<typeof useSettingsEditor> }) {
  const { ed } = props;
  return (
    <>
      {ed.view.state.phase === 'loading' ? <Skeleton label="Loading settings" rows={3} /> : null}
      {ed.view.state.phase === 'error' ? <ProblemNotice problem={ed.view.state.problem} onRetry={ed.view.reload} /> : null}
      {ed.problem !== undefined ? <ProblemNotice problem={ed.problem} /> : null}
      {ed.notice !== undefined ? <Banner tone="info" title={ed.notice} /> : null}
    </>
  );
}

function SaveRow(props: {
  ed: ReturnType<typeof useSettingsEditor>;
  dirty: boolean;
  onSave: () => void;
  /** Why the changes cannot be saved as they are (a value out of range, say). */
  blockedReason?: string | undefined;
}) {
  return (
    <div className="save-row" data-dirty={props.dirty || undefined}>
      {props.dirty && props.blockedReason === undefined && props.ed.editHint === undefined ? (
        <span className="small">Not saved yet.</span>
      ) : null}
      <Button
        variant="primary"
        onClick={props.onSave}
        loading={props.ed.saving}
        disabledReason={props.ed.editHint ?? props.blockedReason ?? (props.dirty ? undefined : 'Nothing has changed yet.')}
      >
        {props.ed.saving ? 'Saving…' : 'Save changes'}
      </Button>
    </div>
  );
}

function RuntimeStatusCard(props: { workspaceId: string }) {
  const { client } = useSession();
  const status = useLoad(() => client.getRuntimeStatus(props.workspaceId), [client, props.workspaceId]);
  const s: RuntimeStatus | undefined = loadedValue(status.state);
  return (
    <section className="xoi-card rt-status" aria-labelledby="runtime-status-h">
      <div className="rt-status-head">
        <h3 id="runtime-status-h">Runtime status</h3>
        {s !== undefined ? (
          <Badge tone={STATUS_TONE[s.status]}>{s.status === 'online' ? 'Online' : s.status === 'degraded' ? 'Degraded' : 'Offline'}</Badge>
        ) : null}
        <span className="rt-status-spacer" />
        <Button variant="quiet" size="sm" onClick={status.reload}>
          Check again
        </Button>
      </div>
      {status.state.phase === 'loading' ? <Skeleton label="Checking the runtime" rows={2} /> : null}
      {status.state.phase === 'error' ? <ProblemNotice problem={status.state.problem} onRetry={status.reload} /> : null}
      {s !== undefined ? (
        <>
          <p className="small">
            {s.mountedPackages} {s.mountedPackages === 1 ? 'XO' : 'XOs'} installed · {s.capabilityCount}{' '}
            {s.capabilityCount === 1 ? 'step it can do' : 'steps it can do'} · checked <When iso={s.checkedAt} />
          </p>
          <p className="muted small">
            “Online” means this server answered and the workspace runtime started. It does not say a model is reachable.
            {s.modelUsable ? ' A model is selected and has credentials on the server.' : ' No usable model is selected for this workspace.'}
          </p>
          {s.warnings.length > 0 ? (
            <ul className="bare-list stack" aria-label="Runtime warnings">
              {s.warnings.map((w) => (
                <li key={w}>
                  <Banner tone="attention" title="The server reports">
                    {w}
                  </Banner>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function ModelsTab(props: { workspace: Workspace }) {
  const ed = useSettingsEditor(props.workspace);
  return (
    <>
      <RuntimeStatusCard workspaceId={props.workspace.workspaceId} />
      <Feedback ed={ed} />
      {ed.current !== undefined ? <ModelsForm key={ed.current.settings.revision} view={ed.current} ed={ed} /> : null}
    </>
  );
}

function ModelsForm(props: { view: SettingsView; ed: ReturnType<typeof useSettingsEditor> }) {
  const { settings, effect } = props.view;
  const [location, setLocation] = useState(settings.runtimeLocation);
  const [primary, setPrimary] = useState(settings.primary ?? { provider: '', model: '' });
  const [fallback, setFallback] = useState(settings.fallback ?? { provider: '', model: '' });
  const [airGapped, setAirGapped] = useState(settings.airGapped);
  const [stepMode, setStepMode] = useState<string>(settings.modelSteps.mode);
  const [dailyCalls, setDailyCalls] = useState(String(settings.modelSteps.dailyCalls));
  const calls = Number(dailyCalls);
  const callsValid = Number.isInteger(calls) && calls >= 1 && calls <= 100_000;
  const choice = (c: { provider: string; model: string }) => (c.provider === '' ? null : { provider: c.provider, model: c.model.trim() });
  const dirty =
    location !== settings.runtimeLocation ||
    airGapped !== settings.airGapped ||
    JSON.stringify(choice(primary)) !== JSON.stringify(settings.primary) ||
    JSON.stringify(choice(fallback)) !== JSON.stringify(settings.fallback) ||
    stepMode !== settings.modelSteps.mode ||
    dailyCalls !== String(settings.modelSteps.dailyCalls);
  const off = !props.ed.canEdit || props.ed.saving;
  const modelField = (label: string, value: { provider: string; model: string }, set: (v: { provider: string; model: string }) => void) => (
    <div className="field-row">
      <Field label={`${label} provider`}>
        <Select
          value={value.provider}
          disabled={off}
          onChange={(e) => set({ ...value, provider: e.target.value })}
          options={[
            { value: '', label: 'None' },
            ...effect.providers.map((p) => ({
              value: p.id,
              label: `${p.id}${p.local ? ' (runs locally)' : ''}${p.configured ? '' : ' — no credentials on the server'}${
                p.allowedByResidency === false ? ' — not allowed: this XO keeps data on its own server' : ''
              }`,
            })),
          ]}
        />
      </Field>
      <Field label={`${label} model`}>
        <TextField
          value={value.model}
          disabled={off || value.provider === ''}
          onChange={(e) => set({ ...value, model: e.target.value })}
          autoComplete="off"
        />
      </Field>
    </div>
  );
  return (
    <>
      <RadioGroup
        legend="Where XOs run"
        value={location}
        onChange={(v) => setLocation(v)}
        disabled={off}
        options={LOCATIONS.map((l) => {
          const available = effect.availableLocations.includes(l.id);
          return { value: l.id, label: available ? l.label : `${l.label} · not offered by this deployment`, disabled: !available };
        })}
      />
      <h3>Model</h3>
      <p className="muted small">
        Used by Ask XO. Studio never asks for or stores a key: a provider works only if the server has its credentials.
      </p>
      {modelField('Primary', primary, setPrimary)}
      {modelField('Fallback', fallback, setFallback)}
      <Checkbox
        label="Air-gapped mode"
        hint="Blocks importing from a link and any model that runs off this machine. Only a local model can be selected while it is on. It does not stop the platform software itself from being reached by the network."
        checked={airGapped}
        disabled={off}
        onChange={setAirGapped}
      />
      <h3>Steps that ask a model</h3>
      <p className="muted small">
        Some steps can ask the model for help: reading a manual's rules, for example. What the model proposes is always checked, and a
        person decides what was not certain. Off, those steps go to a person instead.
      </p>
      <RadioGroup
        legend="Steps may ask a model"
        value={stepMode}
        onChange={(v) => setStepMode(v)}
        disabled={off}
        options={[
          { value: 'off', label: 'Off' },
          { value: 'local', label: 'Only a model that runs on this server' },
          {
            value: 'hosted_tokenised',
            label: airGapped ? 'A hosted model · not while air-gapped' : 'A hosted model, sent text with protected values replaced',
            disabled: airGapped,
          },
        ]}
      />
      <div className="narrow-field">
        <Field
          label="At most this many model calls a day"
          hint="Across every step of this workspace. Past it, a step that would ask a model goes to a person until the next day."
          error={callsValid ? undefined : 'A whole number from 1 to 100,000.'}
        >
          <TextField
            type="number"
            min={1}
            max={100000}
            value={dailyCalls}
            disabled={off || stepMode === 'off'}
            onChange={(e) => setDailyCalls(e.target.value)}
          />
        </Field>
      </div>
      <SaveRow
        ed={props.ed}
        dirty={dirty}
        blockedReason={
          !callsValid
            ? 'Correct the number of model calls a day first.'
            : airGapped && stepMode === 'hosted_tokenised'
              ? 'A hosted model cannot be used while air-gapped.'
              : undefined
        }
        onSave={() =>
          void props.ed.save({
            runtime: { location },
            model: { primary: choice(primary), fallback: choice(fallback) },
            airGapped,
            ...(stepMode !== settings.modelSteps.mode || dailyCalls !== String(settings.modelSteps.dailyCalls)
              ? { modelSteps: { mode: stepMode, dailyCalls: calls } }
              : {}),
          })
        }
      />
    </>
  );
}

function ResidencyTab(props: { workspace: Workspace }) {
  const { client } = useSession();
  const ed = useSettingsEditor(props.workspace);
  const regions = useLoad(() => client.listRegions(), [client]);
  return (
    <>
      <Feedback ed={ed} />
      {ed.current !== undefined ? (
        <ResidencyForm
          key={ed.current.settings.revision}
          view={ed.current}
          ed={ed}
          regions={loadedValue(regions.state) ?? []}
          regionsProblem={regions.state.phase === 'error' ? regions.state.problem : undefined}
        />
      ) : null}
    </>
  );
}

function ResidencyForm(props: {
  view: SettingsView;
  ed: ReturnType<typeof useSettingsEditor>;
  regions: readonly { id: string; label: string; country?: string }[];
  regionsProblem: ApiProblem | undefined;
}) {
  const [region, setRegion] = useState(props.view.settings.region ?? '');
  // S5: an instance that keeps data in one country offers only that country's regions
  const country = props.view.effect.residencyCountry;
  const offered = country === null ? props.regions : props.regions.filter((r) => r.country === country);
  return (
    <>
      <h3>Data residency</h3>
      <p className="muted small">{props.view.effect.residencyNote}</p>
      {props.regionsProblem !== undefined ? <ProblemNotice problem={props.regionsProblem} /> : null}
      <div className="narrow-select">
        <Field label="Required region">
          <Select
            value={region}
            disabled={!props.ed.canEdit || props.ed.saving}
            onChange={(e) => setRegion(e.target.value)}
            options={[{ value: '', label: 'Not set' }, ...offered.map((r) => ({ value: r.id, label: r.label }))]}
          />
        </Field>
      </div>
      <SaveRow
        ed={props.ed}
        dirty={region !== (props.view.settings.region ?? '') && region !== ''}
        onSave={() => void props.ed.save({ region })}
      />
    </>
  );
}

function TrustTab(props: { workspace: Workspace }) {
  const ed = useSettingsEditor(props.workspace);
  return (
    <>
      <Feedback ed={ed} />
      {ed.current !== undefined ? <TrustForm key={ed.current.settings.revision} view={ed.current} ed={ed} /> : null}
    </>
  );
}

function TrustForm(props: { view: SettingsView; ed: ReturnType<typeof useSettingsEditor> }) {
  const [required, setRequired] = useState(props.view.settings.requireSignedPackages);
  return (
    <>
      <Checkbox
        label="Require packages to carry a signature"
        checked={required}
        disabled={!props.ed.canEdit || props.ed.saving}
        onChange={setRequired}
      />
      <Banner tone="attention" title="What requiring a signature does">
        {props.view.effect.signedPackagesNote}
      </Banner>
      <SaveRow
        ed={props.ed}
        dirty={required !== props.view.settings.requireSignedPackages}
        onSave={() => void props.ed.save({ trust: { requireSignedPackages: required } })}
      />
      <h3>Not available on this server</h3>
      <Row
        label="Verifying who signed a package"
        status="Not available"
        note="XO does not check signatures or know whose key is whose, so a signed package is not shown as verified anywhere in Studio."
      />
      <Row label="Compiler attestation" status="Not available" note="This platform has no compiler-attestation facility." />
    </>
  );
}

function Row(props: { label: string; status: string; note: ReactNode }) {
  return (
    <div className="xoi-card">
      <div className="row between">
        <strong>{props.label}</strong>
        <Badge tone="neutral">{props.status}</Badge>
      </div>
      <p className="muted small">{props.note}</p>
    </div>
  );
}

function NotificationsTab(props: { workspace: Workspace }) {
  const ed = useSettingsEditor(props.workspace);
  return (
    <>
      <p className="muted small">
        The workspace’s notifications appear in Studio, in Approvals, and by email when this XO sends mail: a step waiting for a decision
        goes to those who may take it, a failed run or a finished workflow to the admins, never to the person who did it, and at most one of
        each kind every ten minutes. Your own daily brief, below, comes by email too.
      </p>
      <Feedback ed={ed} />
      {ed.current !== undefined ? <NotificationsForm key={ed.current.settings.revision} view={ed.current} ed={ed} /> : null}
      <DailyBrief workspaceId={props.workspace.workspaceId} />
    </>
  );
}

function NotificationsForm(props: { view: SettingsView; ed: ReturnType<typeof useSettingsEditor> }) {
  const n = props.view.settings.notifications;
  const [v, setV] = useState(n);
  const off = !props.ed.canEdit || props.ed.saving;
  const items: ReadonlyArray<[keyof typeof n, string]> = [
    ['onEscalation', 'When something needs a person to decide'],
    ['onRunFailure', 'When a run fails'],
    ['onWorkflowComplete', 'When a process finishes'],
  ];
  return (
    <>
      {items.map(([key, label]) => (
        <Checkbox key={key} label={label} checked={v[key]} disabled={off} onChange={(c) => setV({ ...v, [key]: c })} />
      ))}
      <SaveRow ed={props.ed} dirty={JSON.stringify(v) !== JSON.stringify(n)} onSave={() => void props.ed.save({ notifications: v })} />
    </>
  );
}
