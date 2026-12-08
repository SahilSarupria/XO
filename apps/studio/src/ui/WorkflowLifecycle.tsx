/**
 * ADR 0088 — a workflow's lifecycle on its own page: where it stands (live, paused, archived, or its first draft's stage), the change
 * being prepared and the steps it goes through, the runs with retry and cancel, the published versions, what it depends on, and
 * who owns it. Every action is the platform's; this only shows what it returns and what the person may do.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { DependenciesView, DraftView, LifecycleDetail, LifecycleState, RunView, VersionView } from '../platform/wire-lifecycle';
import { Button, ProblemNotice, Skeleton, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { State, type DeskTone } from './desk';
import '../styles/lifecycle.css';

export const STATE_LABEL: Readonly<Record<LifecycleState, string>> = {
  draft: 'Draft',
  validated: 'Draft, checked',
  shadow: 'Draft, tried in shadow',
  approved: 'Draft, approved',
  live: 'Live',
  paused: 'Paused',
  archived: 'Archived',
};
export const STATE_TONE: Readonly<Record<LifecycleState, DeskTone>> = {
  draft: 'neutral',
  validated: 'neutral',
  shadow: 'xo',
  approved: 'xo',
  live: 'agree',
  paused: 'person',
  archived: 'neutral',
};

const STEPS = [
  { stage: 'draft', label: 'Edit' },
  { stage: 'validated', label: 'Check' },
  { stage: 'shadow', label: 'Try in shadow' },
  { stage: 'approved', label: 'Approve' },
  { stage: 'published', label: 'Publish' },
] as const;
const order = (s: DraftView['stage']) => ['draft', 'validated', 'shadow', 'approved'].indexOf(s);

const TRIGGER: Readonly<Record<RunView['trigger'], string>> = {
  person: 'Run by a person',
  schedule: 'On the schedule',
  retry: 'Run again',
};
const OUTCOME: Readonly<Record<RunView['status'], { label: string; tone: DeskTone }>> = {
  running: { label: 'Running', tone: 'xo' },
  succeeded: { label: 'Finished', tone: 'agree' },
  failed: { label: 'Failed', tone: 'short' },
  cancelled: { label: 'Cancelled', tone: 'person' },
  interrupted: { label: 'Interrupted', tone: 'person' },
};
const ACTION: Readonly<Record<string, string>> = {
  'draft.started': 'Started a change',
  'draft.edited': 'Edited the change',
  'draft.discarded': 'Discarded the change',
  'draft.validated': 'Checked the change',
  'draft.validation_failed': 'Checked the change: problems found',
  'draft.shadowed': 'Tried the change in shadow',
  'draft.approved': 'Approved the change',
  'version.published': 'Published',
  'version.restored': 'Published an earlier version again',
  paused: 'Paused',
  resumed: 'Resumed',
  archived: 'Archived',
  restored: 'Restored',
  'people.changed': 'Changed who owns and edits it',
  duplicated: 'Made as a copy',
  created_from_template: 'Made from a template',
};

export function WorkflowLifecycle(props: {
  workspaceId: string;
  extensionId: string;
  onChanged: () => void;
  onOpenWorkflow?: (id: string) => void;
}) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const id = props.extensionId;
  const [tick, setTick] = useState(0);
  const life = useLoad(() => client.extensionLifecycle(ws, id), [ws, id, tick]);
  const runs = useLoad(() => client.extensionRuns(ws, id), [ws, id, tick]);
  const versions = useLoad(() => client.extensionVersions(ws, id), [ws, id, tick]);
  const deps = useLoad(() => client.extensionDependencies(ws, id), [ws, id, tick]);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const refresh = () => {
    setTick((t) => t + 1);
    props.onChanged();
  };
  const act = async (key: string, f: () => Promise<{ ok: true; value: unknown } | { ok: false; problem: ApiProblem }>, done?: string) => {
    setBusy(key);
    setProblem(undefined);
    setSaid(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (done !== undefined) setSaid(done);
    refresh();
  };

  // while a run is in progress, look again every few seconds
  const running = loadedValue(runs.state)?.running ?? null;
  useEffect(() => {
    if (running === null) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 3000);
    return () => window.clearInterval(t);
  }, [running]);

  const l = loadedValue(life.state);
  if (l === undefined)
    return life.state.phase === 'error' ? (
      <ProblemNotice problem={life.state.problem} onRetry={life.reload} />
    ) : (
      <Skeleton label="Loading the workflow's lifecycle" rows={3} />
    );
  const lc = l.lifecycle;

  return (
    <div className="lc">
      <StatusStrip l={l} busy={busy} onAct={act} ws={ws} onOpenWorkflow={props.onOpenWorkflow} />
      {said !== undefined ? (
        <p className="lc-said" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}

      <Change l={l} busy={busy} onAct={act} ws={ws} />

      <section className="lc-block" aria-labelledby="lc-runs">
        <div className="lc-block-head">
          <h3 id="lc-runs">Runs</h3>
          <Button variant="quiet" onClick={() => setTick((t) => t + 1)}>
            Refresh
          </Button>
        </div>
        <Runs
          runs={loadedValue(runs.state)?.runs}
          problem={runs.state.phase === 'error' ? runs.state.problem : undefined}
          busy={busy}
          canRun={l.can.edit || l.can.publish}
          onCancel={(r) =>
            void act(`cancel:${r.runId}`, () => client.cancelRun(ws, id, r.runId), 'Cancelling: the run stops before its next document.')
          }
          onRetry={(r) =>
            void act(
              `retry:${r.runId}`,
              () => client.retryRun(ws, id, r.runId),
              'Ran again. Documents the earlier run did not reach were read now.',
            )
          }
        />
      </section>

      <section className="lc-block" aria-labelledby="lc-versions">
        <h3 id="lc-versions">Versions</h3>
        <Versions
          list={loadedValue(versions.state)?.versions}
          live={lc.liveVersion}
          canPublish={l.can.publish && lc.published !== 'archived'}
          busy={busy}
          onRestore={(v) =>
            void act(
              `restore:${v.version}`,
              () => client.restoreVersion(ws, id, v.version),
              `Version ${v.version}'s design is live again, as a new version.`,
            )
          }
        />
      </section>

      <section className="lc-block" aria-labelledby="lc-deps">
        <h3 id="lc-deps">What it depends on</h3>
        <Dependencies d={loadedValue(deps.state)} onOpenWorkflow={props.onOpenWorkflow} />
      </section>

      <section className="lc-block" aria-labelledby="lc-history">
        <h3 id="lc-history">History</h3>
        {l.history.length === 0 ? (
          <p className="desk-note">No changes since it was set up. Owner: {lc.owner}.</p>
        ) : (
          <ol className="lc-history">
            {[...l.history].reverse().map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <span>{ACTION[h.action] ?? h.action}</span>
                {h.version !== undefined ? <span className="lc-muted"> · version {h.version}</span> : null}
                <span className="lc-muted">
                  {' '}
                  by {h.by}, {formatWhen(h.at)}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

type Act = (
  key: string,
  f: () => Promise<{ ok: true; value: unknown } | { ok: false; problem: ApiProblem }>,
  done?: string,
) => Promise<void>;

function StatusStrip(props: {
  l: LifecycleDetail;
  busy: string | undefined;
  onAct: Act;
  ws: string;
  onOpenWorkflow?: ((id: string) => void) | undefined;
}) {
  const { client } = useSession();
  const { l, ws } = props;
  const lc = l.lifecycle;
  const id = l.extensionId;
  const [copying, setCopying] = useState<'duplicate' | 'template' | undefined>();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const sentence =
    lc.published === 'live'
      ? `Version ${lc.liveVersion ?? 1} is live: it runs when you run it and on the schedule.`
      : lc.published === 'paused'
        ? `Paused at version ${lc.liveVersion ?? 1}: it does not run until it is resumed.`
        : lc.published === 'archived'
          ? 'Archived: it does not run and is not changed. Its versions, runs and records are kept.'
          : 'Not published yet: it runs once its first version is checked, tried in shadow, approved and published.';
  return (
    <section className="lc-strip" aria-label="Where this workflow stands">
      <div className="lc-strip-main">
        <State tone={STATE_TONE[lc.state]}>{STATE_LABEL[lc.state]}</State>
        <p>{sentence}</p>
        <p className="lc-muted">
          Owner {lc.owner}
          {lc.editors.length > 0 ? ` · editors ${lc.editors.join(', ')}` : ''}
          {lc.origin !== undefined ? ` · made ${lc.origin.kind === 'duplicate' ? 'as a copy' : 'from a template'}` : ''}
        </p>
      </div>
      <div className="desk-actions">
        {lc.published === 'live' && l.can.publish ? (
          <Button
            pending={props.busy === 'pause'}
            onClick={() =>
              void props.onAct('pause', () => client.setWorkflowState(ws, id, 'pause'), 'Paused. Nothing runs until you resume it.')
            }
          >
            Pause
          </Button>
        ) : null}
        {lc.published === 'paused' && l.can.publish ? (
          <Button
            variant="primary"
            pending={props.busy === 'resume'}
            onClick={() => void props.onAct('resume', () => client.setWorkflowState(ws, id, 'resume'), 'Resumed.')}
          >
            Resume
          </Button>
        ) : null}
        {lc.published === 'archived' && l.can.publish ? (
          <Button
            pending={props.busy === 'restore'}
            onClick={() =>
              void props.onAct('restore', () => client.setWorkflowState(ws, id, 'restore'), 'Restored. It is paused until you resume it.')
            }
          >
            Restore
          </Button>
        ) : null}
        {l.can.edit ? (
          <>
            <Button
              variant="quiet"
              aria-expanded={copying === 'duplicate'}
              onClick={() => setCopying(copying === 'duplicate' ? undefined : 'duplicate')}
            >
              Duplicate
            </Button>
            <Button
              variant="quiet"
              aria-expanded={copying === 'template'}
              onClick={() => setCopying(copying === 'template' ? undefined : 'template')}
            >
              Save as template
            </Button>
          </>
        ) : null}
        {lc.published !== 'archived' && l.can.publish ? (
          <Button
            variant="quiet"
            pending={props.busy === 'archive'}
            onClick={() => void props.onAct('archive', () => client.setWorkflowState(ws, id, 'archive'), 'Archived.')}
          >
            Archive
          </Button>
        ) : null}
      </div>
      {copying !== undefined ? (
        <form
          className="lc-form"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim() || (copying === 'duplicate' ? `${l.name} (copy)` : l.name);
            if (copying === 'duplicate')
              void props.onAct(
                'duplicate',
                async () => {
                  const r = await client.duplicateWorkflow(ws, id, n);
                  if (r.ok) props.onOpenWorkflow?.(r.value.extensionId);
                  return r;
                },
                `Made “${n}”, a copy that runs once it is published.`,
              );
            else void props.onAct('template', () => client.saveAsTemplate(ws, id, n, description), `Saved “${n}” as a template.`);
            setCopying(undefined);
            setName('');
            setDescription('');
          }}
        >
          <label>
            {copying === 'duplicate' ? 'Name of the copy' : 'Template name'}
            <input
              value={name}
              placeholder={copying === 'duplicate' ? `${l.name} (copy)` : l.name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
            />
          </label>
          {copying === 'template' ? (
            <label>
              What it is for (optional)
              <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
            </label>
          ) : null}
          <div className="desk-actions">
            <Button type="submit" variant="primary">
              {copying === 'duplicate' ? 'Make the copy' : 'Save the template'}
            </Button>
            <Button variant="quiet" onClick={() => setCopying(undefined)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Change(props: { l: LifecycleDetail; busy: string | undefined; onAct: Act; ws: string }) {
  const { client } = useSession();
  const { l, ws } = props;
  const id = l.extensionId;
  const d = l.lifecycle.draft;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(d?.name ?? l.name);
  const [goal, setGoal] = useState(d?.goal ?? '');
  const [note, setNote] = useState(d?.note ?? '');
  useEffect(() => {
    setName(d?.name ?? l.name);
    setGoal(d?.goal ?? '');
    setNote(d?.note ?? '');
  }, [d?.name, d?.goal, d?.note, l.name]);
  const archived = l.lifecycle.published === 'archived';
  const save = () =>
    void props.onAct(
      'edit',
      async () => {
        const r = await client.editDraft(ws, id, { name, ...(goal.trim() !== '' ? { goal } : {}), note });
        if (r.ok) setEditing(false);
        return r;
      },
      'Saved. The live version is unchanged until this is published.',
    );

  if (d === undefined)
    return (
      <section className="lc-block" aria-labelledby="lc-change">
        <h3 id="lc-change">Change it</h3>
        <p className="desk-note">
          {archived
            ? 'An archived workflow is not changed. Restore it first.'
            : 'A change is made as a draft beside the live version. It is checked, tried on your documents in shadow (nothing is written), approved, then published as the next version. Runs already made keep the version they ran.'}
        </p>
        {!archived && l.can.edit ? (
          editing ? (
            <EditForm
              name={name}
              goal={goal}
              note={note}
              setName={setName}
              setGoal={setGoal}
              setNote={setNote}
              busy={props.busy === 'edit'}
              onSave={save}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <div className="desk-actions">
              <Button onClick={() => setEditing(true)}>Start a change</Button>
            </div>
          )
        ) : null}
      </section>
    );

  const at = order(d.stage);
  const step = (s: 'validate' | 'shadow' | 'approve' | 'publish', done: string) =>
    void props.onAct(s, () => client.draftStep(ws, id, s), done);
  return (
    <section className="lc-block lc-change" aria-labelledby="lc-change">
      <div className="lc-block-head">
        <h3 id="lc-change">
          {l.lifecycle.published === 'unpublished' ? 'First version' : `Change to version ${d.basedOn ?? l.lifecycle.liveVersion ?? 1}`}
        </h3>
        <span className="lc-muted">
          {d.editedBy}, {formatWhen(d.editedAt)}
        </span>
      </div>
      <ol className="lc-steps" aria-label="Steps to publish">
        {STEPS.map((s, i) => {
          const state = i < at + 1 ? 'done' : i === at + 1 ? 'next' : 'later';
          return (
            <li key={s.stage} data-state={state} aria-current={state === 'next' ? 'step' : undefined}>
              <span className="lc-step-dot" aria-hidden="true" />
              {s.label}
              <span className="visually-hidden">{state === 'done' ? ' (done)' : state === 'next' ? ' (next)' : ''}</span>
            </li>
          );
        })}
      </ol>
      <dl className="lc-draft">
        <div>
          <dt>Name</dt>
          <dd>{d.name}</dd>
        </div>
        {d.goal !== '' ? (
          <div>
            <dt>Goal</dt>
            <dd>{d.goal}</dd>
          </div>
        ) : null}
        {d.note !== undefined ? (
          <div>
            <dt>Why</dt>
            <dd>{d.note}</dd>
          </div>
        ) : null}
      </dl>

      {d.checks !== undefined && (d.checks.problems.length > 0 || d.checks.missing.length > 0) ? (
        <div className="lc-problems" role="alert">
          <p>The check found problems. Fix them and check again:</p>
          <ul>
            {[...d.checks.problems, ...d.checks.missing].map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {d.shadow !== undefined ? (
        <div className="lc-shadow">
          <p>
            <strong>In shadow</strong> the change read {d.shadow.documents} {d.shadow.documents === 1 ? 'document' : 'documents'} beside the
            live version: {d.shadow.same} placed the same
            {d.shadow.different.length > 0 ? `, ${d.shadow.different.length} differently` : ''}
            {d.shadow.newlyPlaced > 0 ? `, ${d.shadow.newlyPlaced} newly placed` : ''}
            {d.shadow.noLongerPlaced > 0 ? `, ${d.shadow.noLongerPlaced} no longer placed` : ''}. Nothing was written.
          </p>
          {d.shadow.different.length > 0 ? (
            <ul className="lc-diff">
              {d.shadow.different.slice(0, 12).map((x) => (
                <li key={x.sourceId}>
                  <span className="lc-file">{x.name}</span>: {x.live ?? 'not placed'} → {x.draft ?? 'not placed'}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {d.approval !== undefined ? (
        <p className="lc-muted">
          Approved by {d.approval.by}, {formatWhen(d.approval.at)}
          {d.approval.self ? ' (who made the change: no one else here may review)' : ''}.
        </p>
      ) : null}

      {editing ? (
        <EditForm
          name={name}
          goal={goal}
          note={note}
          setName={setName}
          setGoal={setGoal}
          setNote={setNote}
          busy={props.busy === 'edit'}
          onSave={save}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="desk-actions">
          {d.stage === 'draft' && l.can.edit ? (
            <Button variant="primary" pending={props.busy === 'validate'} onClick={() => step('validate', 'Checked.')}>
              Check it
            </Button>
          ) : null}
          {d.stage === 'validated' && l.can.edit ? (
            <Button
              variant="primary"
              pending={props.busy === 'shadow'}
              onClick={() => step('shadow', 'Tried in shadow. Nothing was written.')}
            >
              Try it in shadow
            </Button>
          ) : null}
          {d.stage === 'shadow' && l.can.review ? (
            <Button variant="primary" pending={props.busy === 'approve'} onClick={() => step('approve', 'Approved.')}>
              Approve the change
            </Button>
          ) : null}
          {d.stage === 'shadow' && !l.can.review ? <p className="lc-muted">Waiting for someone who may review to approve it.</p> : null}
          {d.stage === 'approved' && l.can.publish ? (
            <Button
              variant="primary"
              pending={props.busy === 'publish'}
              onClick={() => step('publish', 'Published. Runs from now on use the new version.')}
            >
              Publish as the next version
            </Button>
          ) : null}
          {d.stage === 'approved' && !l.can.publish ? <p className="lc-muted">Approved. Waiting for someone who may publish.</p> : null}
          {l.can.edit && !archivedOrNone(l) ? (
            <Button variant="quiet" onClick={() => setEditing(true)}>
              Edit
            </Button>
          ) : null}
          {l.can.edit && l.lifecycle.published !== 'unpublished' ? (
            <Button
              variant="quiet"
              pending={props.busy === 'discard'}
              onClick={() => void props.onAct('discard', () => client.discardDraft(ws, id), 'The change was discarded.')}
            >
              Discard the change
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
const archivedOrNone = (l: LifecycleDetail) => l.lifecycle.published === 'archived';

function EditForm(props: {
  name: string;
  goal: string;
  note: string;
  setName: (s: string) => void;
  setGoal: (s: string) => void;
  setNote: (s: string) => void;
  busy: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className="lc-form"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave();
      }}
    >
      <label>
        Name
        <input value={props.name} onChange={(e) => props.setName(e.target.value)} maxLength={120} required />
      </label>
      <label>
        Goal, in your words
        <textarea value={props.goal} onChange={(e) => props.setGoal(e.target.value)} maxLength={500} rows={2} />
      </label>
      <label>
        Why the change (optional)
        <input value={props.note} onChange={(e) => props.setNote(e.target.value)} maxLength={500} />
      </label>
      <div className="desk-actions">
        <Button type="submit" variant="primary" pending={props.busy}>
          Save the change
        </Button>
        <Button variant="quiet" onClick={props.onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Runs(props: {
  runs: readonly RunView[] | undefined;
  problem: ApiProblem | undefined;
  busy: string | undefined;
  canRun: boolean;
  onCancel: (r: RunView) => void;
  onRetry: (r: RunView) => void;
}) {
  if (props.problem !== undefined) return <ProblemNotice problem={props.problem} />;
  if (props.runs === undefined) return <Skeleton label="Loading runs" rows={2} />;
  if (props.runs.length === 0)
    return <p className="desk-note">No runs yet. Runs appear here with the version they ran and what they did.</p>;
  return (
    <div className="desk-table-wrap">
      <table className="desk-table lc-runs">
        <thead>
          <tr>
            <th scope="col">Started</th>
            <th scope="col">How</th>
            <th scope="col">Version</th>
            <th scope="col">Outcome</th>
            <th scope="col" className="num">
              Read
            </th>
            <th scope="col" className="num">
              Recorded
            </th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.runs.map((r) => (
            <tr key={r.runId}>
              <td>{formatWhen(r.startedAt)}</td>
              <td>
                {TRIGGER[r.trigger]}
                {r.trigger === 'person' ? <span className="lc-muted"> ({r.by})</span> : null}
              </td>
              <td>{r.version}</td>
              <td>
                <State tone={OUTCOME[r.status].tone}>{OUTCOME[r.status].label}</State>
                {r.remaining !== undefined ? <span className="lc-muted"> {r.remaining} left for the next run</span> : null}
                {r.problem !== undefined ? <span className="lc-why">{r.problem}</span> : null}
              </td>
              <td className="num">{r.counts['read'] ?? '—'}</td>
              <td className="num">{r.counts['recorded'] ?? '—'}</td>
              <td>
                {r.status === 'running' && props.canRun ? (
                  <Button variant="quiet" pending={props.busy === `cancel:${r.runId}`} onClick={() => props.onCancel(r)}>
                    Cancel
                  </Button>
                ) : null}
                {(r.status === 'failed' || r.status === 'cancelled' || r.status === 'interrupted') && props.canRun ? (
                  <Button variant="quiet" pending={props.busy === `retry:${r.runId}`} onClick={() => props.onRetry(r)}>
                    {r.status === 'failed' ? 'Retry' : 'Run again'}
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Versions(props: {
  list: readonly VersionView[] | undefined;
  live: number | undefined;
  canPublish: boolean;
  busy: string | undefined;
  onRestore: (v: VersionView) => void;
}) {
  if (props.list === undefined) return <Skeleton label="Loading versions" rows={1} />;
  if (props.list.length === 0) return <p className="desk-note">Nothing is published yet.</p>;
  return (
    <ol className="lc-versions" reversed>
      {[...props.list].reverse().map((v) => (
        <li key={v.version}>
          <div>
            <strong>Version {v.version}</strong> · {v.name}
            {v.version === props.live ? (
              <>
                {' '}
                <State tone="agree">Live</State>
              </>
            ) : null}
            <p className="lc-muted">
              Published by {v.publishedBy}, {formatWhen(v.publishedAt)}. Approved by {v.approvedBy}
              {v.selfApproved ? ' (who made it)' : ''}.{v.from !== undefined ? ` The design of version ${v.from}, again.` : ''}
              {v.note !== undefined ? ` ${v.note}` : ''}
            </p>
          </div>
          {v.version !== props.live && props.canPublish ? (
            <Button variant="quiet" pending={props.busy === `restore:${v.version}`} onClick={() => props.onRestore(v)}>
              Make this live again
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function Dependencies(props: { d: DependenciesView | undefined; onOpenWorkflow?: ((id: string) => void) | undefined }) {
  const d = props.d;
  if (d === undefined) return <Skeleton label="Loading dependencies" rows={1} />;
  const label = (id: string) => d.schemas.find((s) => s.id === id)?.label ?? id;
  return (
    <ul className="lc-deps">
      {d.schemas.map((s) => (
        <li key={s.id}>
          Reads <strong>{s.label ?? s.id}</strong>
          {s.installed ? '' : ' (not installed yet: publishing installs it)'}
          {s.sharedWith.length > 0 ? (
            <span className="lc-muted">
              {' '}
              · also read by {s.sharedWith.map((w) => w.name).join(', ')}, so a change to it reaches them too
            </span>
          ) : null}
        </li>
      ))}
      <li>
        Keeps its records in <strong>{d.ledger.name}</strong>
        {d.ledger.exists ? '' : ' (made when it is first published)'}
      </li>
      {d.reconcile !== undefined ? (
        <li>
          Checks <strong>{label(d.reconcile.reported)}</strong> against <strong>{label(d.reconcile.reference)}</strong>
        </li>
      ) : null}
      {d.followUp !== undefined && d.followUp.parties > 0 ? (
        <li>
          Follows up with {d.followUp.parties} {d.followUp.parties === 1 ? 'party' : 'parties'}
          {d.followUp.needsSendingAccount ? ': sending needs a connected email account, and every message waits for your approval' : ''}
        </li>
      ) : null}
      {d.basedOn !== undefined ? (
        <li>
          Made {d.basedOn.kind === 'duplicate' ? 'as a copy of' : 'from the template'} <strong>{d.basedOn.name ?? d.basedOn.from}</strong>
        </li>
      ) : null}
      {d.derived.length > 0 ? (
        <li>
          Made from it:{' '}
          {d.derived.map((x, i) => (
            <span key={x.id}>
              {i > 0 ? ', ' : ''}
              {x.kind === 'workflow' && props.onOpenWorkflow !== undefined ? (
                <button type="button" className="lc-link" onClick={() => props.onOpenWorkflow?.(x.id)}>
                  {x.name}
                </button>
              ) : (
                x.name
              )}
              {x.kind === 'template' ? ' (template)' : ''}
            </span>
          ))}
        </li>
      ) : null}
    </ul>
  );
}
