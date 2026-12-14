import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { EmergencyStopView } from '../platform/wire-control';
import { useGuardedAction } from './actions';
import { Button, formatWhen, loadedValue, ProblemNotice, Skeleton } from './primitives';
import { useQuery, wsKey } from '../platform/query';
import { useSession } from './session';
import { Banner, Field, Select, TextField } from './kit';
import { Icon } from './icons';

const SCOPE_WORDS = { workflow: 'A workflow', connector: 'A connection', capability: 'One thing a connection does' } as const;
const TARGET_HINT = {
  workflow: 'Which workflow',
  connector: 'Which connection',
  capability: 'Which one',
} as const;

/** What a stop is on, in words: a workflow by its name, a connection or one of its actions as the platform names it. */
/** XO's own operations (ADR 0082): what a workflow on the engine does itself. */
const XO_STEPS: readonly { value: string; label: string }[] = [
  { value: 'xo.run_extension', label: 'XO: bring a workflow up to date' },
  { value: 'xo.draft_chasers', label: 'XO: draft chasers' },
  { value: 'xo.send_chasers', label: 'XO: send chasers' },
  { value: 'xo.record_decision', label: 'XO: record an approval’s outcome' },
];

const labelOf = (s: { scope: EmergencyStopView['scope']; target: string }, names: ReadonlyMap<string, string>): string =>
  s.scope === 'workflow'
    ? (names.get(s.target) ?? 'A workflow')
    : (XO_STEPS.find((x) => x.value === s.target)?.label ??
      (s.target === 'xo' ? 'XO itself (its own steps)' : s.target.replace('.', ': ').replace(/_/g, ' ')));

const whatItStops = (s: EmergencyStopView, label: string): string =>
  s.scope === 'workflow'
    ? `${label} cannot start or continue any run.`
    : s.scope === 'connector'
      ? `Nothing in this workspace can use ${label}.`
      : `${label} cannot be used by any run.`;

/**
 * UW-12b (ADR 0052) — emergency stops, under Settings → Operations. A stop is immediate and holds until released; anyone who can
 * manage the workspace may engage or release one. The instance-wide stop belongs to whoever runs the deployment and is shown here
 * read-only. Engaging and releasing each ask for confirmation, say what they do, and need a recent sign-in (the platform checks).
 */
export function EmergencyStops(props: { workspaceId: string; role?: WorkspaceRole }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  // The same cache entry as the banner on every screen, so engaging or releasing a stop changes both at once.
  const load = useQuery(wsKey(ws, 'emergency-stops'), () => client.listEmergencyStops(ws));
  const v = loadedValue(load.state);
  const { mode } = useSession();
  // What can be stopped is picked from lists the platform gives, never typed: workflows by name, connections and what they do.
  const entities = useQuery(wsKey(ws, 'workflow-entities'), () => client.listWorkflowEntities(ws, { limit: 50 }));
  const bindings = useQuery(wsKey(ws, 'connector-bindings'), () => client.getBindings(ws));
  // ADR 0082: workflows set up from a goal (extensions) and workflows XO built (approvals, procedures) run on the same engine and
  // stop the same way; so does XO's own connector, whatever is bound
  const extensions = useQuery(wsKey(ws, 'extensions'), () => client.extensions(ws));
  const constructed = useQuery(wsKey(ws, 'constructed-workflows'), () => client.constructedWorkflows(ws));
  const workflowList = [
    ...(loadedValue(entities.state)?.workflows ?? []).filter((w) => !w.archived).map((w) => ({ workflowId: w.workflowId, name: w.name })),
    ...(loadedValue(extensions.state) ?? []).map((e) => ({ workflowId: e.extensionId, name: e.name })),
    ...(loadedValue(constructed.state) ?? []).map((w) => ({ workflowId: w.workflowId, name: w.name })),
  ];
  const names = new Map(workflowList.map((w) => [w.workflowId, w.name]));
  const bound = loadedValue(bindings.state)?.bindings ?? [];
  const options: Record<EmergencyStopView['scope'], readonly { value: string; label: string }[]> = {
    workflow: workflowList.map((w) => ({ value: w.workflowId, label: w.name })),
    connector: [
      ...[...new Set(bound.map((b) => b.connector))].map((c) => ({ value: c, label: c })),
      { value: 'xo', label: 'XO itself (its own steps)' },
    ],
    capability: [
      ...[...new Set(bound.map((b) => `${b.connector}.${b.operation}`))].map((c) => ({
        value: c,
        label: labelOf({ scope: 'capability', target: c }, names),
      })),
      ...XO_STEPS.map((x) => ({ value: x.value, label: x.label })),
    ],
  };
  const manage = can(props.role, 'manage');
  const [scope, setScope] = useState<EmergencyStopView['scope']>('workflow');
  const [target, setTarget] = useState('');
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState<
    { action: 'engage' | 'release'; scope: string; target: string; label: string } | undefined
  >();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const { run, busy } = useGuardedAction();
  const confirm = () =>
    void run(async () => {
      if (confirming === undefined) return;
      setProblem(undefined);
      const r =
        confirming.action === 'engage'
          ? await client.engageEmergencyStop(ws, confirming.scope, confirming.target, reason)
          : await client.releaseEmergencyStop(ws, confirming.scope, confirming.target);
      if (!r.ok) {
        setProblem(r.problem);
        setConfirming(undefined);
        return;
      }
      setNote(confirming.action === 'engage' ? `Stopped: ${confirming.label}.` : `Released: ${confirming.label}.`);
      setConfirming(undefined);
      setTarget('');
      setReason('');
      load.reload();
    });
  if (load.state.phase === 'error' && v === undefined) return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  if (v === undefined) return <Skeleton label="Loading emergency stops" />;
  const scopeOptions = (Object.keys(SCOPE_WORDS) as (keyof typeof SCOPE_WORDS)[]).map((k) => ({ value: k, label: SCOPE_WORDS[k] }));
  const targetOptions = [
    { value: '', label: options[scope].length === 0 ? 'Nothing to pick yet' : 'Choose one' },
    ...options[scope].map((o) => ({ value: o.value, label: o.label })),
  ];
  return (
    <section className="es stack" aria-label="Emergency stops">
      <div>
        <h3>Emergency stops</h3>
        <p className="muted small">A stop works at once and holds until someone releases it. Runs that are already waiting stay waiting.</p>
      </div>
      {v.instance !== undefined ? (
        <Banner tone="danger" title="Stopped by whoever runs XO">
          Everything on this XO is stopped by whoever runs it{v.instance.reason !== undefined ? `: ${v.instance.reason}` : ''}. You cannot
          change this here.
        </Banner>
      ) : null}
      {v.workspacePaused ? <Banner tone="attention" title="This workspace is also paused from Workflows." /> : null}
      {v.stops.length === 0 ? (
        <p className="es-none small">
          <Icon name="check" /> Nothing is stopped.
        </p>
      ) : (
        <ul className="es-stops" aria-label="Stops in place">
          {v.stops.map((s) => (
            <li key={`${s.scope}:${s.target}`} className="es-stop">
              <div className="es-stop-text">
                <p className="small">
                  <strong>
                    {SCOPE_WORDS[s.scope]}: {labelOf(s, names)}
                  </strong>{' '}
                  {whatItStops(s, labelOf(s, names))}
                </p>
                <p className="muted small">
                  Stopped by {mode === 'builder' ? s.by : 'a colleague'} {s.at !== '' ? formatWhen(s.at) : ''}
                  {s.reason !== undefined ? `: ${s.reason}` : ''}.
                </p>
              </div>
              <Button
                onClick={() => setConfirming({ action: 'release', scope: s.scope, target: s.target, label: labelOf(s, names) })}
                disabled={!manage}
                title={manage ? undefined : whyNot(props.role, 'manage', 'releasing a stop')}
              >
                Release
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="es-form" role="group" aria-label="Stop something">
        <Field label="What to stop">
          <Select
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as EmergencyStopView['scope']);
              setTarget('');
            }}
            options={scopeOptions}
          />
        </Field>
        <Field label={TARGET_HINT[scope]}>
          <Select
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            disabled={options[scope].length === 0}
            options={targetOptions}
          />
        </Field>
        <Field label="Why" optional>
          <TextField value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
        </Field>
        <Button
          variant="danger"
          onClick={() =>
            setConfirming({
              action: 'engage',
              scope,
              target: target.trim(),
              label: options[scope].find((o) => o.value === target)?.label ?? target.trim(),
            })
          }
          disabled={!manage || target.trim() === ''}
          title={manage ? undefined : whyNot(props.role, 'manage', 'stopping work')}
        >
          Stop it
        </Button>
      </div>
      {confirming !== undefined ? (
        <div className="es-confirm" role="group" aria-label="Confirm" data-action={confirming.action}>
          <p className="small">
            {confirming.action === 'engage'
              ? `This stops ${confirming.label} now. Nothing that depends on it will start or continue until you release it.`
              : `This lets ${confirming.label} work again. Runs that were refused are not restarted.`}
          </p>
          <div className="row">
            <Button variant={confirming.action === 'engage' ? 'danger' : 'primary'} onClick={confirm} pending={busy}>
              {confirming.action === 'engage' ? 'Yes, stop it' : 'Yes, release it'}
            </Button>
            <Button variant="quiet" onClick={() => setConfirming(undefined)} disabled={busy}>
              Not now
            </Button>
          </div>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {note !== undefined ? <Banner tone="positive" title={note} /> : null}
    </section>
  );
}
