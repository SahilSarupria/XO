/**
 * X6 — checking the scores catalogues show. In a workspace: an XO's standing score in another registry and how far it can be trusted
 * (self-reported, reproduced by an independent runner, or certified after a challenge), its whole history, and a challenge with a
 * task set of your own; for a server that is a verified runner, the challenges waiting to be re-run and each re-run step by step.
 * In an organisation: how far a re-measured score may differ, the verified runners, every challenge (ending one whose set is
 * invalid) and each challenger's record.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { can } from '../domain/access';
import { textOf } from '../domain/fileText';
import type { ApiProblem } from '../platform/client';
import type { Workspace } from '../platform/wire';
import type { ChallengeView, HostedRegistry, RemoteXo, ScoreStatus, ScoreSummary, VerificationJob } from '../platform/wire-registries';
import { Banner, ConfirmButton, DataTable, Disclosure, Field, TextArea, TextField } from './kit';
import { Badge, Button, formatWhen, loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const pct = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`;
const STATUS_WORDS: Readonly<Record<ScoreStatus, string>> = {
  standing: 'Standing',
  challenged: 'Being challenged',
  overturned: 'Overturned',
  superseded: 'Replaced by a newer score',
  evidence: 'Independent re-run',
};
const STATE_WORDS = {
  open: 'Waiting for a runner',
  running: 'Being re-run',
  upheld: 'Upheld',
  rejected: 'Rejected',
  invalid: 'Ended: set invalid',
} as const;
const STATE_TONE = { open: 'neutral', running: 'neutral', upheld: 'warning', rejected: 'success', invalid: 'neutral' } as const;
const JOB_WORDS = {
  fetching: 'Bringing the XO in',
  running_original: 'Re-running the claimed tasks',
  running_challenger: 'Running the challenger’s set',
  reporting: 'Sending the signed results',
  decided: 'Decided',
  failed: 'Did not finish',
} as const;

/** How far a score can be trusted, in words. */
export function trustWords(s: ScoreSummary): string {
  if (s.kind === 'revision') return `Certified by ${s.signedBy ?? 'a verified runner'} after a challenge`;
  if (s.certified) return `Certified by ${s.signedBy ?? 'a verified runner'}`;
  if (s.reproduced > 0)
    return `Self-reported, reproduced by ${s.reproduced === 1 ? 'an independent runner' : `${s.reproduced} independent runners`}`;
  return 'Self-reported';
}

/** An XO's standing scores, one line per model. */
export function ScoreLine(props: { scores: readonly ScoreSummary[] }) {
  if (props.scores.length === 0) return null;
  return (
    <ul className="bare-list small" aria-label="Published scores">
      {props.scores.map((s) => (
        <li key={s.entryId}>
          <strong>{pct(s.withXo)}</strong> with it{s.alone !== null ? `, ${pct(s.alone)} alone` : ''} on {s.model} · {trustWords(s)}
          {s.status === 'challenged' ? (
            <>
              {' '}
              <Badge tone="warning">Being challenged</Badge>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** An XO's scores in a catalogue in full, and a challenge to one that stands. */
export function ScoreDetails(props: { workspace: Workspace; registry: HostedRegistry; xo: RemoteXo }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const scores = useLoad(
    () => client.remoteScores(ws, props.registry.registryId, props.xo.id),
    [client, ws, props.registry.registryId, props.xo.id],
  );
  const s = loadedValue(scores.state);
  if (scores.state.phase === 'loading' && s === undefined) return <Skeleton label="Loading its scores" rows={2} />;
  if (scores.state.phase === 'error') return <ProblemNotice problem={scores.state.problem} onRetry={scores.reload} />;
  if (s === undefined) return null;
  const standing = s.current.filter((e) => e.status === 'standing');
  return (
    <div className="stack" aria-label={`Scores of ${props.xo.name}`}>
      {s.history.length === 0 ? <p className="small muted">No score has been published for it yet.</p> : null}
      {s.history.length > 0 ? (
        <ul className="bare-list stack small" aria-label={`Score history of ${props.xo.name}`}>
          {s.history.map((e) => (
            <li key={e.entryId}>
              <span className="row">
                <strong>{pct(e.withXo)}</strong>
                <span>
                  {e.kind === 'rerun'
                    ? `re-run of ${e.suiteOrigin === 'challenger' ? 'the challenger’s set' : 'its own suite'} on ${e.model}, by ${e.signedBy ?? 'a runner'}`
                    : `on ${e.model} (${e.tasks} tasks) · ${trustWords(e)}`}
                </span>
                <Badge tone={e.status === 'overturned' ? 'warning' : e.status === 'standing' ? 'success' : 'neutral'}>
                  {STATUS_WORDS[e.status]}
                </Badge>
              </span>
              {e.history.length > 1 ? <span className="muted"> {e.history[e.history.length - 1]!.why}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {s.challenges.length > 0 ? (
        <ul className="bare-list stack small" aria-label={`Challenges to ${props.xo.name}`}>
          {s.challenges.map((c) => (
            <li key={c.challengeId}>
              <span className="row">
                <span>
                  {c.challenger} challenged the claim of {pct(c.claimed)} with {c.tasks} tasks
                </span>
                <Badge tone={STATE_TONE[c.state]}>{STATE_WORDS[c.state]}</Badge>
              </span>
              {c.outcome !== undefined ? <span className="muted"> {capital(c.outcome.why)}.</span> : null}
              {c.invalid !== undefined ? <span className="muted"> {c.invalid.reason}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="small muted">
        A re-measured score may differ from the claim by up to {pct(s.tolerancePoints).replace('%', ' points')} before the claim is revised.
      </p>
      {standing.length > 0 && can(props.workspace.role, 'author') ? (
        <ChallengeForm workspace={props.workspace} registry={props.registry} xo={props.xo} standing={standing} onDone={scores.reload} />
      ) : null}
    </div>
  );
}

/** A disclosure whose content is made (and loads) only once it is opened. */
export function LazyDisclosure(props: { summary: ReactNode; children: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="k-disclosure" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="k-disclosure-summary">{props.summary}</summary>
      <div className="k-disclosure-body">{open ? props.children() : null}</div>
    </details>
  );
}

const capital = (t: string) => (t === '' ? t : t[0]!.toUpperCase() + t.slice(1));

function ChallengeForm(props: {
  workspace: Workspace;
  registry: HostedRegistry;
  xo: RemoteXo;
  standing: readonly ScoreSummary[];
  onDone: () => void;
}) {
  const { client } = useSession();
  const [entryId, setEntryId] = useState(props.standing[0]!.entryId);
  const [taskSet, setTaskSet] = useState<{ name: string; value: unknown } | undefined>(undefined);
  const [fileProblem, setFileProblem] = useState<string | undefined>(undefined);
  const [methodology, setMethodology] = useState('');
  const [challenger, setChallenger] = useState(props.workspace.name ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  const read = async (file: File | undefined) => {
    setFileProblem(undefined);
    setTaskSet(undefined);
    if (file === undefined) return;
    if (file.size > 4 * 1024 * 1024) return setFileProblem('The task set is larger than 4 MB.');
    try {
      const value = JSON.parse(await textOf(file)) as unknown;
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return setFileProblem('The file is not a test suite (a JSON object with items).');
      setTaskSet({ name: file.name, value });
    } catch {
      setFileProblem('The file is not JSON.');
    }
  };
  const submit = async () => {
    if (taskSet === undefined) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.challengeScore(props.workspace.workspaceId, props.registry.registryId, {
      packageId: props.xo.id,
      entryId,
      taskSet: taskSet.value,
      methodology: methodology.trim(),
      ...(challenger.trim() !== '' ? { challenger: challenger.trim() } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setDone(`Your challenge is open. An independent runner will re-run the claim and your ${r.value.tasks} tasks on ${r.value.model}.`);
    props.onDone();
  };
  return (
    <Disclosure summary="Challenge this score">
      <form
        className="stack"
        aria-label={`Challenge the score of ${props.xo.name}`}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="small muted">
          Bring cases of your own, with the answer each should get, in the test-suite format. Only the verified runners see them. If the XO
          scores well below its claim on them, or the claim does not reproduce, the score is revised.
        </p>
        {props.standing.length > 1 ? (
          <label className="small">
            The score{' '}
            <select value={entryId} onChange={(e) => setEntryId(e.target.value)} aria-label="The score to challenge">
              {props.standing.map((s) => (
                <option key={s.entryId} value={s.entryId}>
                  {pct(s.withXo)} on {s.model}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Field
          label="Your task set"
          hint="A JSON test suite: { items: [{ id, category, input, expected }] }, at least 5 tasks."
          error={fileProblem}
        >
          <TextField type="file" accept="application/json,.json" onChange={(e) => void read(e.target.files?.[0])} />
        </Field>
        <Field label="How the cases were made and checked">
          <TextArea value={methodology} onChange={(e) => setMethodology(e.target.value)} rows={3} maxLength={2000} />
        </Field>
        <Field label="Challenged by">
          <TextField value={challenger} maxLength={80} onChange={(e) => setChallenger(e.target.value)} />
        </Field>
        <div className="row">
          <Button type="submit" variant="primary" disabled={taskSet === undefined || methodology.trim().length < 10} pending={busy}>
            Open the challenge
          </Button>
        </div>
        {done !== undefined ? (
          <p className="small" role="status">
            {done}
          </p>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </form>
    </Disclosure>
  );
}

/** For a connection made with a runner token: the challenges waiting, and this workspace's re-runs of them. */
export function RunnerPanel(props: { workspace: Workspace; registry: HostedRegistry }) {
  const { client } = useSession();
  const ws = props.workspace.workspaceId;
  const open = useLoad(() => client.registryChallenges(ws, props.registry.registryId, 'open'), [client, ws, props.registry.registryId]);
  const jobs = useLoad(() => client.verifications(ws), [client, ws]);
  const mine = (loadedValue(jobs.state) ?? []).filter((j) => j.registryId === props.registry.registryId);
  const going = mine.some((j) => j.state !== 'decided' && j.state !== 'failed');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  useEffect(() => {
    if (!going) return;
    const t = setInterval(() => {
      jobs.reload();
      open.reload();
    }, 3000);
    return () => clearInterval(t);
  }, [going, jobs, open]);
  const rerun = async (c: ChallengeView) => {
    setBusy(c.challengeId);
    setProblem(undefined);
    const r = await client.verifyChallenge(ws, props.registry.registryId, c.challengeId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    jobs.reload();
    open.reload();
  };
  const waiting = loadedValue(open.state) ?? [];
  return (
    <section className="stack" aria-label={`Re-runs for ${props.registry.name}`}>
      <h5>As a verified runner</h5>
      {open.state.phase === 'error' ? <ProblemNotice problem={open.state.problem} onRetry={open.reload} /> : null}
      {waiting.length === 0 && open.state.phase !== 'loading' ? <p className="small muted">No challenge is waiting to be re-run.</p> : null}
      {waiting.length > 0 ? (
        <ul className="bare-list stack small" aria-label={`Challenges waiting in ${props.registry.name}`}>
          {waiting.map((c) => (
            <li key={c.challengeId} className="row between">
              <span>
                {c.name} {c.version}: {c.challenger} disputes {pct(c.claimed)} on {c.model} with {c.tasks} tasks
              </span>
              {can(props.workspace.role, 'author') ? (
                <Button aria-label={`Re-run the challenge to ${c.name}`} pending={busy === c.challengeId} onClick={() => void rerun(c)}>
                  Re-run independently
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {mine.length > 0 ? (
        <ul className="bare-list stack small" aria-label={`Your re-runs for ${props.registry.name}`}>
          {mine.map((j) => (
            <JobLine key={j.challengeId} job={j} />
          ))}
        </ul>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function JobLine(props: { job: VerificationJob }) {
  const j = props.job;
  return (
    <li>
      <span className="row">
        <span>
          {j.name} {j.version} on {j.model}
        </span>
        <Badge tone={j.state === 'failed' ? 'warning' : j.state === 'decided' ? 'success' : 'neutral'}>{JOB_WORDS[j.state]}</Badge>
      </span>
      {j.outcome !== undefined ? (
        <span className="muted">
          {' '}
          Claimed {pct(j.outcome.claimed)}; re-measured {j.outcome.original !== null ? pct(j.outcome.original) : '—'} on its own tasks and{' '}
          {j.outcome.challenger !== null ? pct(j.outcome.challenger) : '—'} on the challenger’s set: the challenge is {j.outcome.state}.
        </span>
      ) : null}
      {j.error !== undefined ? <span className="muted"> {j.error}</span> : null}
    </li>
  );
}

/** This server's signing key, to give a catalogue's owners who want it as a verified runner. */
export function BeARunner(props: { workspace: Workspace }) {
  return <LazyDisclosure summary="Re-run other organizations’ scores">{() => <SigningKey workspace={props.workspace} />}</LazyDisclosure>;
}

function SigningKey(props: { workspace: Workspace }) {
  const { client } = useSession();
  const key = useLoad(() => client.signingKey(props.workspace.workspaceId), [client, props.workspace.workspaceId]);
  const k = loadedValue(key.state);
  return (
    <div className="stack">
      <p className="small muted">
        A catalogue’s owners can make this server one of their verified runners: it then re-runs scores others challenge, on your model, and
        signs what it measured. Give them this server’s signing key; they give you a runner token to connect with.
      </p>
      {key.state.phase === 'error' ? <ProblemNotice problem={key.state.problem} onRetry={key.reload} /> : null}
      {k !== undefined ? (
        <>
          <pre className="mono small" aria-label="This server’s signing key">
            {k.publicKeyPem}
          </pre>
          <div className="row">
            <Button variant="quiet" onClick={() => void navigator.clipboard?.writeText(k.publicKeyPem)}>
              Copy the key
            </Button>
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The organisation's score checks. */
export function OrgScoreChecks(props: { orgId: string }) {
  const { client } = useSession();
  const v = useLoad(() => client.orgVerification(props.orgId), [client, props.orgId]);
  const s = loadedValue(v.state);
  const [tolerance, setTolerance] = useState<string | undefined>(undefined);
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  if (v.state.phase === 'loading' && s === undefined) return <Skeleton label="Loading the score checks" rows={2} />;
  if (v.state.phase === 'error') return <ProblemNotice problem={v.state.problem} onRetry={v.reload} />;
  if (s === undefined) return null;
  const t = tolerance ?? String(s.tolerancePoints);
  const tn = Number(t);
  const tOk = Number.isFinite(tn) && tn >= 0.5 && tn <= 20 && Math.round(tn * 10) === tn * 10;
  const act = async (key: string, fn: () => Promise<{ ok: boolean; problem?: ApiProblem }>) => {
    setBusy(key);
    setProblem(undefined);
    const r = await fn();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setTolerance(undefined);
    v.reload();
  };
  return (
    <div className="stack" aria-label="Score checks">
      <p className="small muted">
        Anyone who reads the catalogue can challenge a published score with cases of their own. A verified runner — a server you give a
        runner token, made with its signing key, under XO catalogue — re-runs the claim and the challenger’s cases on the same model.
      </p>
      {s.runners.length === 0 ? (
        <Banner tone="info" title="No verified runner yet">
          Challenges wait until a runner re-runs them. Make a runner token under XO catalogue with the runner server’s signing key.
        </Banner>
      ) : (
        <p className="small">Verified runners: {s.runners.map((r) => r.label).join(', ')}.</p>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          if (tOk) void act('tol', () => client.setScoreTolerance(props.orgId, tn));
        }}
      >
        <Field label="A re-measured score may differ by (points)" error={tOk ? undefined : 'From 0.5 to 20, in tenths.'}>
          <TextField inputMode="decimal" value={t} onChange={(e) => setTolerance(e.target.value)} />
        </Field>
        <Button type="submit" disabled={!tOk || tn === s.tolerancePoints} pending={busy === 'tol'}>
          Save
        </Button>
      </form>
      {s.challenges.length === 0 ? (
        <p className="small muted">No score has been challenged.</p>
      ) : (
        <DataTable<ChallengeView>
          caption="Challenges to the catalogue’s scores, newest first"
          rows={s.challenges}
          rowKey={(c) => c.challengeId}
          columns={[
            { id: 'xo', header: 'XO', cell: (c) => `${c.name} ${c.version}`, primary: true, sortValue: (c) => c.name },
            { id: 'by', header: 'Challenged by', cell: (c) => c.challenger, sortValue: (c) => c.challenger },
            { id: 'claim', header: 'Claimed', cell: (c) => `${pct(c.claimed)} on ${c.model}`, sortValue: (c) => c.claimed },
            {
              id: 'found',
              header: 'Re-measured',
              cell: (c) =>
                c.outcome !== undefined ? `${pct(c.outcome.original)} own tasks · ${pct(c.outcome.challenger)} their set` : '—',
            },
            {
              id: 'state',
              header: 'State',
              cell: (c) => <Badge tone={STATE_TONE[c.state]}>{STATE_WORDS[c.state]}</Badge>,
              sortValue: (c) => c.state,
            },
            { id: 'when', header: 'Opened', cell: (c) => formatWhen(c.openedAt), sortValue: (c) => c.openedAt },
          ]}
          rowAction={(c) =>
            c.state === 'open' || c.state === 'running' ? (
              <span className="row">
                <input
                  aria-label={`What is wrong with the set challenging ${c.name}`}
                  value={reason[c.challengeId] ?? ''}
                  maxLength={500}
                  placeholder="What is wrong with the set"
                  onChange={(e) => setReason({ ...reason, [c.challengeId]: e.target.value })}
                />
                <ConfirmButton
                  consequence="The challenge ends and the score stands as it was. The challenge and your reason stay in the record."
                  confirmLabel="End the challenge"
                  disabledReason={(reason[c.challengeId] ?? '').trim().length < 5 ? 'Say what is wrong with the set first.' : undefined}
                  onConfirm={() =>
                    void act(`inv:${c.challengeId}`, () =>
                      client.invalidateChallenge(props.orgId, c.challengeId, (reason[c.challengeId] ?? '').trim()),
                    )
                  }
                >
                  The set is invalid
                </ConfirmButton>
              </span>
            ) : null
          }
        />
      )}
      {s.challengers.length > 0 ? (
        <DataTable
          caption="Each challenger’s record"
          rows={s.challengers}
          rowKey={(r) => r.challenger}
          columns={[
            { id: 'who', header: 'Challenger', cell: (r) => r.challenger, primary: true, sortValue: (r) => r.challenger },
            { id: 'n', header: 'Challenges', cell: (r) => String(r.challenges), sortValue: (r) => r.challenges },
            { id: 'up', header: 'Upheld', cell: (r) => String(r.upheld), sortValue: (r) => r.upheld },
            { id: 'rej', header: 'Rejected', cell: (r) => String(r.rejected), sortValue: (r) => r.rejected },
            { id: 'inv', header: 'Invalid', cell: (r) => String(r.invalid), sortValue: (r) => r.invalid },
          ]}
        />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
