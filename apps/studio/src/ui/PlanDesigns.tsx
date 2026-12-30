/**
 * ADR 0089 in Studio: a workflow XO planned from a goal, out of the steps it runs itself.
 *
 * Before it is used, a card says what it will do step by step, what XO found in the documents, two or three of the emails it would
 * write today (exactly as they would go), what to check, and what it cannot do. The wording can be changed before approving.
 * Once in use, a run gathers the records, drafts the emails, and waits: the person reads every email and approves or not. Nothing
 * goes while sending is off, and each email goes once.
 */
import { RunDecisions } from './RunDecisions';
import { ConfirmDrafts } from './ConfirmDrafts';
import type { WorkspaceRole } from '../platform/wire';
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type {
  ClassificationView,
  ConstructedRunView,
  DesignReleaseView,
  ConstructedWorkflowView,
  PlanEmailView,
  PlanRunFilingView,
  PlanRunView,
  TableView,
  WorkflowDesignView,
} from '../platform/wire-constructed';
import { Badge, Button, ProblemNotice, Spinner, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { useAutoGrow } from './autogrow';
import { RunActions, RunFacts, runEnded } from './RunControl';
import { ChangeSummary, DesignChanger } from './DesignChanger';
import '../styles/compose.css';
import '../styles/plans.css';
import { formatDateTime } from '../domain/locale';

const sentence = (t: string) => {
  const s = t.trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.!?]$/.test(s) ? '' : '.'}`;
};
const plural = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export function EmailPreview(props: { email: PlanEmailView; status?: string; why?: string }) {
  const e = props.email;
  return (
    <div className="plan-email">
      <dl className="plan-email-head">
        <dt>To</dt>
        <dd>
          {e.to.join(', ')} <span className="plan-for">({e.label})</span>
          {props.status !== undefined ? (
            <span className={`plan-status plan-status-${props.status}`}>
              {statusWords[props.status] ?? props.status}
              {props.why !== undefined && props.status === 'failed' ? `: ${props.why}` : ''}
            </span>
          ) : null}
        </dd>
        <dt>Subject</dt>
        <dd>{e.subject}</dd>
        {e.attachments.length > 0 ? (
          <>
            <dt>Attached</dt>
            <dd>
              {e.attachments.map((a) => (
                <span key={a} className="plan-file">
                  {a}
                </span>
              ))}
            </dd>
          </>
        ) : null}
      </dl>
      <p className="plan-email-body">{e.body}</p>
    </div>
  );
}

/** The first rows of a plan's table, as a plain table. */
export function RowsPreview(props: { table: TableView; caption: string }) {
  const t = props.table;
  if (t.rows.length === 0) return <p className="cmp-hint">No row today.</p>;
  return (
    <div className="plan-table-wrap">
      <table className="plan-table">
        <caption>{props.caption}</caption>
        <thead>
          <tr>
            {t.headers.map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {t.rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j}>{v}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {t.total > t.rows.length ? <p className="cmp-hint">…and {plural(t.total - t.rows.length, 'more row')}.</p> : null}
    </div>
  );
}

const callWords: Readonly<Record<string, string>> = {
  prepared: 'waiting for approval',
  sent: 'sent',
  in_doubt: 'may have been sent: check with the other side',
  uncertain: 'may have been sent: check with the other side',
  failed: 'refused by the other side',
};

const statusWords: Readonly<Record<string, string>> = {
  drafted: 'Waiting for approval',
  not_sent: 'Not sent',
  sent: 'Sent',
  in_doubt: 'May have been sent: check the Sent folder',
  failed: 'Not sent',
  uncertain: 'May have been sent: check the Sent folder',
};

/** One plan XO designed from the goal, for a person to read, adjust and use. */
export function PlanDesignCard(props: {
  workspaceId: string;
  design: WorkflowDesignView;
  first: boolean;
  canManage: boolean;
  onInstalled: (workflowId: string) => void;
}) {
  const { client } = useSession();
  const [d, setD] = useState(props.design);
  const [checked, setChecked] = useState(false);
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(d.email?.subject ?? '');
  const [body, setBody] = useState(d.email?.body ?? '');
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [moreExamples, setMoreExamples] = useState(false);
  const [changing, setChanging] = useState(false);
  const bodyBox = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(bodyBox, body, 320);
  const id = `plan-${d.designId}`;
  const needsCheck = d.warnings.length > 0 && !checked;
  const examples = d.preview ?? [];

  const use = async () => {
    setProblem(undefined);
    const r = await client.approveDesign(props.workspaceId, d.designId, d.digest, d.warnings.length > 0);
    if (!r.ok) return setProblem(r.problem);
    props.onInstalled(r.value);
  };
  // G6: a changed version replaces this card's design until it is approved or the person goes back
  const changed = (next: WorkflowDesignView) => {
    setD(next);
    setChecked(false);
    setChanging(false);
    setSubject(next.email?.subject ?? '');
    setBody(next.email?.body ?? '');
  };
  const back = async () => {
    if (d.edit === undefined) return;
    setProblem(undefined);
    const r = await client.design(props.workspaceId, d.edit.from);
    if (!r.ok) return setProblem(r.problem);
    changed(r.value);
  };
  const reword = async () => {
    setProblem(undefined);
    const r = await client.reviseDesignWording(props.workspaceId, d.designId, subject.trim(), body.trim());
    if (!r.ok) return setProblem(r.problem);
    setD(r.value);
    setEditing(false);
  };

  return (
    <article className="cmp-card" data-first={props.first} aria-labelledby={id}>
      <header className="cmp-card-head">
        <h4 id={id}>{d.name}</h4>
        <span className="cmp-origin">
          {d.origin === 'model' ? 'Planned with your model, checked against your documents' : 'Built by XO from your goal'}
        </span>
      </header>
      {d.edit !== undefined ? <ChangeSummary edit={d.edit} onBack={() => void back()} /> : null}
      <ol className="cmp-steps plan-steps" aria-label="What it does">
        {d.steps.map((s) => (
          <li key={s}>{sentence(s)}</li>
        ))}
      </ol>

      {d.evidence.length > 0 ? (
        <div className="plan-found">
          <p className="plan-found-head">What XO found today</p>
          <ul>
            {d.evidence.map((e) => (
              <li key={e}>{sentence(e)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {(d.parts ?? []).length > 0 ? (
        <div className="plan-found">
          <p className="plan-found-head">Who does each part</p>
          <ul aria-label="Who does each part">
            {d.parts!.map((p, i) => (
              <li key={`${p.title}-${p.by}-${i}`}>
                {sentence(p.title).replace(/\.$/, '')}: <strong>{p.by}</strong>
                {p.version !== undefined ? ` ${p.version}` : ''}
                {p.changes ? ' · changes something, so a person approves every run' : ' · finds out, changes nothing'}
                {p.when !== undefined ? ` · only where “${p.when}”` : ''}
                {p.agreeWith.length > 0 ? ` · only where ${p.agreeWith.join(' and ')} agree; a disagreement goes to a person` : ''}
              </li>
            ))}
          </ul>
          {(d.together ?? []).map((g) => (
            <div key={g.join('|')} className="plan-together">
              <p className="muted small">These run at the same time, neither waiting for the other:</p>
              <ul aria-label="Run at the same time">
                {g.map((t) => (
                  <li key={t}>{sentence(t)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}

      {d.classification !== undefined ? <DoesItNeedAnXo c={d.classification} /> : null}
      {d.release !== undefined && !d.release.released && d.release.gate !== 'off' ? <NotYetReleased r={d.release} /> : null}

      {d.email !== undefined && examples.length > 0 && !editing ? (
        <section className="plan-examples" aria-label="Emails it would send">
          <div className="plan-examples-head">
            <p>
              {examples.length === 1 ? 'The email it would write today' : 'Emails it would write today'}
              {d.email.sends ? ', exactly as they would go' : ' (kept as drafts)'}
            </p>
            <Button variant="quiet" onClick={() => setEditing(true)}>
              Change the wording
            </Button>
          </div>
          <EmailPreview email={examples[0]!} />
          {examples.length > 1 ? (
            moreExamples ? (
              examples.slice(1).map((e) => <EmailPreview key={`${e.label}-${e.subject}`} email={e} />)
            ) : (
              <button type="button" className="cmp-link" onClick={() => setMoreExamples(true)}>
                Show {plural(examples.length - 1, 'more example')}
              </button>
            )
          ) : null}
        </section>
      ) : null}
      {d.email === undefined && d.table !== undefined ? <RowsPreview table={d.table} caption="The rows it would work on today" /> : null}
      {d.alertPreview !== undefined ? (
        <details className="cmp-more">
          <summary>The email it would send you</summary>
          <div className="plan-email">
            <dl className="plan-email-head">
              <dt>Subject</dt>
              <dd>{d.alertPreview.subject}</dd>
            </dl>
            <p className="plan-email-body">{d.alertPreview.body}</p>
          </div>
        </details>
      ) : null}
      {d.email !== undefined && examples.length === 0 && !editing ? (
        <p className="cmp-hint">No email would go today: no record meets the conditions yet.</p>
      ) : null}

      {editing ? (
        <form
          className="plan-wording"
          onSubmit={(e) => {
            e.preventDefault();
            void reword();
          }}
        >
          <p className="cmp-hint">
            Put a record’s value in with its column name in braces, as the list writes it: for example {'{'}
            {examples[0] !== undefined ? 'Name' : 'Column'}
            {'}'}.
          </p>
          <label>
            Subject
            <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} />
          </label>
          <label>
            Wording
            <textarea ref={bodyBox} className="autogrow" rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="cmp-actions">
            <Button type="submit" variant="primary" disabled={subject.trim() === '' || body.trim() === ''}>
              Use this wording
            </Button>
            <Button variant="quiet" onClick={() => setEditing(false)}>
              Keep the old wording
            </Button>
          </div>
        </form>
      ) : null}

      {d.notBuilt.length > 0 ? (
        <div className="cmp-cannot">
          <p>
            <strong>Not possible yet:</strong>
          </p>
          <ul>
            {d.notBuilt.map((n) => (
              <li key={n}>{sentence(n)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {(d.dropped ?? []).length > 0 ? (
        <details className="cmp-more">
          <summary>{plural(d.dropped!.length, 'part')} left out, because your documents do not support it</summary>
          <ul>
            {d.dropped!.map((x) => (
              <li key={x}>{sentence(x)}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {d.modelNote !== undefined ? <p className="cmp-foot">{sentence(d.modelNote)}</p> : null}

      {d.warnings.length > 0 ? (
        <div className="cmp-check" role="note">
          <p>
            <strong>Check first</strong>
          </p>
          <ul>
            {d.warnings.map((w) => (
              <li key={w}>{sentence(w)}</li>
            ))}
          </ul>
          <label className="cmp-ack">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> I have checked these
          </label>
        </div>
      ) : null}
      {changing ? (
        <DesignChanger workspaceId={props.workspaceId} designId={d.designId} onChanged={changed} onClose={() => setChanging(false)} />
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {props.canManage ? (
        <div className="cmp-actions">
          <Button
            variant={props.first ? 'primary' : 'secondary'}
            disabled={needsCheck || editing || changing || d.release?.approvable === false}
            onClick={() => use()}
          >
            {d.edit?.replaces !== undefined ? 'Use this version instead' : 'Use this workflow'}
          </Button>
          {!changing && !editing ? (
            <Button variant="quiet" onClick={() => setChanging(true)}>
              Change it
            </Button>
          ) : null}
          {d.email?.sends === true || d.destination !== undefined ? (
            <span className="cmp-hint">Nothing leaves the workspace until you approve each run.</span>
          ) : null}
        </div>
      ) : (
        <p className="cmp-foot">Someone who manages this workspace chooses the workflow.</p>
      )}
    </article>
  );
}

function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A plan in use: run it, read every email, approve or not, switch sending, and download the run's table. */
const SITUATION_WORDS: Readonly<Record<ClassificationView['situation'], string>> = {
  workflow: 'A workflow is enough',
  xo: 'An installed XO does part of this',
  no_xo: 'No installed XO covers this',
};

/** ADR 0095: whether the goal is a job for an XO, and why, in the factors XO read from the design itself. */
/** Each kind of goal, in a person's words (the platform's GOAL_KIND_WORDS). */
const KIND_WORDS: Readonly<Record<string, string>> = {
  list: 'finding, counting or listing records',
  message: 'writing to each record',
  documents: 'sending each record its own files',
  'missing-documents': 'finding who is missing which documents',
  judgment: 'a model reading each record and deciding',
  alert: 'telling your own people what was found',
  filing: 'filing documents as they arrive',
  'system-change': 'changing another system',
  'follow-up': 'following up those who did not reply',
  composed: 'a workflow composed from your procedures',
};

/** G2j: this kind of goal has not passed its release test here; with the gate enforced it cannot be used yet. */
function NotYetReleased(props: { r: DesignReleaseView }) {
  const held = props.r.kinds.filter((k) => !k.released);
  return (
    <div className="plan-found" role="group" aria-label="Release test">
      <p className="plan-found-head">
        Release test <Badge tone={props.r.approvable ? 'warning' : 'danger'}>{props.r.approvable ? 'Not yet passed' : 'Held'}</Badge>
      </p>
      <p>
        {props.r.approvable
          ? 'XO has not yet passed its test of real goals for this kind of work. Check what it would do closely before using it.'
          : 'This instance uses a kind of work only after XO passes its test of real goals for it. This one has not, so it cannot be used yet.'}
      </p>
      <ul aria-label="Kinds of work not yet released">
        {held.map((k) => (
          <li key={k.kind}>{sentence(KIND_WORDS[k.kind] ?? k.kind)}</li>
        ))}
      </ul>
    </div>
  );
}

function DoesItNeedAnXo(props: { c: ClassificationView }) {
  const c = props.c;
  return (
    <div className="plan-found" role="group" aria-label="Does this need an XO?">
      <p className="plan-found-head">
        Does this need an XO?{' '}
        <Badge tone={c.situation === 'no_xo' ? 'warning' : c.situation === 'xo' ? 'success' : 'neutral'}>
          {SITUATION_WORDS[c.situation]}
        </Badge>
      </p>
      <p>{c.headline}</p>
      <ul aria-label="Why">
        {c.factors.map((f, i) => (
          <li key={`${f.factor}-${i}`}>{/^[a-z0-9]+_/.test(f.says) ? `${f.says}.` : sentence(f.says)}</li>
        ))}
      </ul>
      {c.proposalId !== undefined ? (
        <p className="muted small">
          XO noted this gap{c.seen !== undefined && c.seen > 1 ? `, seen in ${c.seen} goals` : ''}. It can propose an XO for it under
          Settings → What XO can do; nothing is made unless a person asks, and nothing is installed unless a manager approves it.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The approval of changes in other systems (ADR 0093/0094): what each change will do and to which rows, what XO left out and
 * why, and what an installed XO said a person must look at. The words are the run's own approval summary, set out as lists.
 */
export function splitApprovalSummary(summary: string): {
  readonly changes: readonly { readonly head: string; readonly rows: readonly string[] }[];
  readonly leftOut: readonly string[];
  readonly forPerson: readonly string[];
} {
  const body = summary.replace(/^Do these\?\s*/, '');
  const changes: { head: string; rows: string[] }[] = [];
  const leftOut: string[] = [];
  const forPerson: string[] = [];
  // one sentence per change: "<what> through <who>[, where …]: <n rows>: a (…); b (…). Left out: …. For a person: …."
  const items = (list: string) =>
    list
      .replace(/\.$/, '')
      .split(/;\s+(?![^()]*\))/)
      .map((x) => x.trim())
      .filter((x) => x !== '');
  for (const part of body.split(/(?<=\.)\s+(?=(?:Left out|For a person):|[A-Z][a-z]+ [^:]* through )/)) {
    const left = /^Left out:\s*(.*)$/.exec(part);
    const person = /^For a person:\s*(.*)$/.exec(part);
    if (left !== null) leftOut.push(...items(left[1]!));
    else if (person !== null) forPerson.push(...items(person[1]!));
    else {
      const m = /^(.*?):\s*(nothing|\d+ rows?(?: \([^)]*\))?):?\s*(.*)$/.exec(part);
      if (m === null) changes.push({ head: part.replace(/\.$/, ''), rows: [] });
      else changes.push({ head: `${m[1]!}: ${m[2]!}`, rows: m[2] === 'nothing' ? [] : items(m[3]!) });
    }
  }
  return { changes, leftOut, forPerson };
}

function ChangesToApprove(props: { summary: string; onDecide: (action: 'approve' | 'reject') => void }) {
  const s = splitApprovalSummary(props.summary);
  return (
    <div className="plan-approve stack" role="group" aria-label="Approve these changes">
      <p>
        <strong>Read them before they happen.</strong> Approving does exactly what is listed here, and nothing else.
      </p>
      {s.changes.map((c, i) => (
        <div key={`${c.head}-${i}`} className="stack">
          <p>{c.head}</p>
          {c.rows.length > 0 ? (
            <ul aria-label="What will be done">
              {c.rows.map((r, j) => (
                <li key={`${r}-${j}`}>{r}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
      {s.forPerson.length > 0 ? (
        <div className="stack">
          <p>
            <strong>For a person</strong> (an XO said a person must look at these; nothing is done to them)
          </p>
          <ul aria-label="For a person">
            {s.forPerson.map((r, j) => (
              <li key={`${r}-${j}`}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {s.leftOut.length > 0 ? (
        <div className="stack">
          <p>
            <strong>Left out</strong>, and why
          </p>
          <ul aria-label="Left out">
            {s.leftOut.map((r, j) => (
              <li key={`${r}-${j}`}>{r}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="cmp-actions">
        <Button variant="primary" onClick={() => props.onDecide('approve')}>
          Approve
        </Button>
        <Button variant="secondary" onClick={() => props.onDecide('reject')}>
          Don’t do it
        </Button>
      </div>
    </div>
  );
}

export function PlanWorkflow(props: {
  workspaceId: string;
  workflow: ConstructedWorkflowView;
  canManage: boolean;
  /** The caller's role, when known: who may correct an XO's decision (the platform decides; this only offers). */
  role?: WorkspaceRole | undefined;
  startNow?: boolean;
  /** Opens this run at once (Approvals: the run that waits for a person). */
  openRunId?: string;
  /** Only the run and its decision: no starting, pausing or other runs (Approvals shows it this way). */
  decideOnly?: boolean;
  /** After a decision is recorded, so the screen around it can refresh. */
  onDecided?: () => void;
  /** G6: after a changed version was approved in its place, so the list around it can refresh. */
  onReplaced?: () => void;
}) {
  const { client } = useSession();
  const w = props.workflow;
  const [run, setRun] = useState<ConstructedRunView | undefined>(undefined);
  const [emails, setEmails] = useState<PlanRunView | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [sender, setSender] = useState<string | undefined>(undefined);
  const accounts = useLoad(() => client.emailAccounts(props.workspaceId), [props.workspaceId]);
  const senders = (loadedValue(accounts.state) ?? []).filter((a) => a.state === 'active');
  const emailsSomeone = w.sends === true || w.alerts === true;
  const sendingNow = useLoad(
    () =>
      emailsSomeone ? client.planSending(props.workspaceId, w.workflowId) : Promise.resolve({ ok: true as const, value: 'off' as const }),
    [props.workspaceId, w.workflowId],
  );
  const triggers = useLoad(
    () =>
      w.runsOnItsOwn === true
        ? client.planTriggers(props.workspaceId, w.workflowId)
        : Promise.resolve({ ok: true as const, value: undefined }),
    [props.workspaceId, w.workflowId],
  );
  const runs = useLoad(() => client.planRuns(props.workspaceId, w.workflowId), [props.workspaceId, w.workflowId]);
  const waitingRuns = (loadedValue(runs.state) ?? []).filter((r) => r.waiting && r.runId !== run?.runId);
  const auto = loadedValue(triggers.state);
  const open = async (runId: string) => {
    setProblem(undefined);
    const r = await client.constructedRun(props.workspaceId, w.workflowId, runId);
    if (!r.ok) return setProblem(r.problem);
    await show(r.value.run);
  };
  const pause = async (paused: boolean) => {
    setProblem(undefined);
    const r = await client.setPlanPaused(props.workspaceId, w.workflowId, paused);
    if (!r.ok) return setProblem(r.problem);
    triggers.reload();
  };

  const show = async (r: ConstructedRunView | undefined) => {
    setRun(r);
    if (r === undefined) return;
    const m = await client.planRun(props.workspaceId, w.workflowId, r.runId);
    if (m.ok) setEmails(m.value);
  };
  const start = async () => {
    setProblem(undefined);
    setEmails(undefined);
    const r = await client.runConstructed(props.workspaceId, w.workflowId);
    if (!r.ok) return setProblem(r.problem);
    await show(r.value.run);
    runs.reload();
  };
  const decide = async (action: 'approve' | 'reject') => {
    const a = run?.waitingFor[0];
    if (a === undefined || run === undefined) return;
    setProblem(undefined);
    const r = await client.decideConstructed(props.workspaceId, w.workflowId, a.runId, a.approvalId, action, a.digest);
    if (!r.ok) return setProblem(r.problem);
    const again = await client.constructedRun(props.workspaceId, w.workflowId, run.runId);
    await show(again.ok ? again.value.run : r.value.run);
    runs.reload();
    props.onDecided?.();
  };
  const setSending = async (state: 'on' | 'off') => {
    setProblem(undefined);
    const r = await client.setPlanSending(
      props.workspaceId,
      w.workflowId,
      state,
      state === 'on' ? (sender ?? senders[0]?.credentialId) : undefined,
    );
    if (!r.ok) return setProblem(r.problem);
    sendingNow.reload();
    if (run !== undefined) await show(run);
  };
  const download = async () => {
    if (run === undefined) return;
    const r = await client.planReport(props.workspaceId, w.workflowId, run.runId);
    if (!r.ok) return setProblem(r.problem);
    saveText(`${w.name.replace(/[^A-Za-z0-9 _-]+/g, '').trim() || 'table'}.csv`, r.value);
  };

  const { openRunId } = props;
  useEffect(() => {
    if (openRunId !== undefined) void open(openRunId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the run asked for
  }, [openRunId]);

  const waiting = run?.waitingFor[0];
  const drafts = emails?.drafts ?? [];
  const [changing, setChanging] = useState(false);
  const [changedDesign, setChangedDesign] = useState<WorkflowDesignView | undefined>(undefined);
  const sendingOn = (emails?.sending.state ?? loadedValue(sendingNow.state)) === 'on';
  const outcome = typeof run?.outputs?.['outcome'] === 'string' ? (run.outputs['outcome'] as string) : undefined;
  const calls = emails?.calls ?? [];
  const filing = emails?.filing;
  const toFile = filing?.files.filter((f) => f.status === 'prepared') ?? [];
  const leaving = [
    drafts.length > 0 ? plural(drafts.length, 'email') : '',
    calls.length > 0 && w.destination !== undefined ? `${plural(calls.length, 'row')} to ${w.destination}` : '',
    // G2g: the documents for a person's own drive
    toFile.length > 0 && filing !== undefined ? `${plural(toFile.length, 'document')} into ${filing.drive}` : '',
  ].filter((x) => x !== '');
  const onlyFiling = drafts.length === 0 && calls.length === 0 && toFile.length > 0;
  return (
    <div className="plan-run">
      {w.replacedBy !== undefined ? (
        <p className="cmp-hint" role="note">
          A changed version replaced this workflow: it starts no more runs. Runs it had started finish as they were.
        </p>
      ) : null}
      {auto !== undefined && props.decideOnly !== true ? (
        <div className="plan-sending" role="group" aria-label="When it runs">
          <span>
            {auto.paused
              ? 'Automatic runs are paused; it runs only when someone runs it.'
              : `Runs ${[auto.words, auto.onNew ? 'when new documents arrive' : ''].filter((x) => x !== undefined && x !== '').join(', and ')}.`}
            {auto.lastOutcome !== undefined ? ` Last: ${auto.lastOutcome}.` : ''}
          </span>
          <Button variant="quiet" onClick={() => pause(!auto.paused)}>
            {auto.paused ? 'Resume automatic runs' : 'Pause automatic runs'}
          </Button>
        </div>
      ) : null}
      {waitingRuns.length > 0 && props.decideOnly !== true ? (
        <div className="plan-approve" role="group" aria-label="Runs waiting for you">
          <p>
            <strong>{plural(waitingRuns.length, 'run')} waiting for you.</strong>
          </p>
          <div className="cmp-actions">
            {waitingRuns.slice(0, 5).map((r) => (
              <Button key={r.runId} variant="secondary" onClick={() => open(r.runId)}>
                Open the run of {formatDateTime(r.at)}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {props.decideOnly === true || w.replacedBy !== undefined ? null : (
        <div className="cmp-actions">
          <Button variant={run === undefined ? 'primary' : 'secondary'} onClick={() => start()}>
            {run === undefined ? 'Run it now' : 'Run it again'}
          </Button>
          {run !== undefined && w.keepsTable === true ? (
            <Button variant="quiet" onClick={() => download()}>
              Download the table
            </Button>
          ) : null}
          {props.canManage && w.designId !== undefined && !changing && changedDesign === undefined ? (
            <Button variant="quiet" onClick={() => setChanging(true)}>
              Change this workflow
            </Button>
          ) : null}
        </div>
      )}
      {changing && w.designId !== undefined ? (
        <DesignChanger
          workspaceId={props.workspaceId}
          designId={w.designId}
          onChanged={(d) => {
            setChangedDesign(d);
            setChanging(false);
          }}
          onClose={() => setChanging(false)}
        />
      ) : null}
      {changedDesign !== undefined ? (
        <PlanDesignCard
          key={changedDesign.designId}
          workspaceId={props.workspaceId}
          design={changedDesign}
          first
          canManage={props.canManage}
          onInstalled={() => {
            setChangedDesign(undefined);
            props.onReplaced?.();
          }}
        />
      ) : null}
      {run !== undefined && emails === undefined && run.state !== 'completed' ? <Spinner label="Reading the run" /> : null}
      {run !== undefined && emails !== undefined ? (
        <div className="plan-result" aria-label="This run">
          <p className="plan-result-head">
            {`${plural(emails.read, 'row')} read${emails.records !== emails.read ? `, ${emails.records} in the result` : ''}.`}
            {w.sends !== undefined ? ` ${plural(drafts.length, 'email')} drafted.` : ''}
            {emails.alert !== undefined ? ` Your email: ${emails.alert}.` : ''}
            {emails.filed !== undefined && filing === undefined ? ` ${plural(emails.filed, 'document')} filed.` : ''}
            {filing?.summary !== undefined ? ` ${filing.summary}` : ''}
            {emails.alreadySent > 0 ? ` ${plural(emails.alreadySent, 'email')} already sent before, so not drafted again.` : ''}
          </p>
          {waiting?.step?.startsWith('confirm_') === true ? (
            <ConfirmDrafts
              workspaceId={props.workspaceId}
              workflowId={w.workflowId}
              runId={waiting.runId}
              step={waiting.step}
              role={props.role}
              onChanged={async () => {
                const again = await client.constructedRun(props.workspaceId, w.workflowId, run.runId);
                if (again.ok && again.value.run !== undefined) setRun(again.value.run);
              }}
              onDecide={(a) => decide(a)}
            />
          ) : null}
          {waiting !== undefined && waiting.step?.startsWith('confirm_') !== true && leaving.length === 0 ? (
            <ChangesToApprove summary={waiting.summary} onDecide={(a) => void decide(a)} />
          ) : null}
          {waiting !== undefined && waiting.step?.startsWith('confirm_') !== true && leaving.length > 0 ? (
            <div className="plan-approve" role="group" aria-label="Approve what would leave">
              <p>
                <strong>Read them before they go.</strong> Approving {onlyFiling ? 'files' : 'sends'} exactly {leaving.join(' and ')}
                {drafts.length > 0 && !sendingOn ? '; emails go once sending is switched on, and while it is off none goes.' : '.'}
              </p>
              <div className="cmp-actions">
                <Button variant="primary" onClick={() => decide('approve')}>
                  {sendingOn || drafts.length === 0 ? `Approve and ${onlyFiling ? 'file' : 'send'} ${leaving.join(' and ')}` : 'Approve'}
                </Button>
                <Button variant="secondary" onClick={() => decide('reject')}>
                  {onlyFiling ? 'Don’t file' : 'Don’t send'}
                </Button>
              </div>
            </div>
          ) : null}
          {outcome !== undefined ? <p className="plan-outcome">{outcome}</p> : null}
          {run.escalation !== undefined ? <p className="cmp-bad">{run.escalation}</p> : null}
          <RunFacts run={run} />
          {runEnded(run.state) || run.state === 'waiting' ? (
            <RunDecisions
              key={`${run.runId}:${run.state}`}
              workspaceId={props.workspaceId}
              workflowId={w.workflowId}
              runId={run.runId}
              role={props.role}
            />
          ) : null}
          <RunActions
            workspaceId={props.workspaceId}
            workflowId={w.workflowId}
            run={run}
            canManage={props.canManage}
            onRun={(next) => {
              void show(next);
              runs.reload();
            }}
          />
          {filing !== undefined && filing.files.length > 0 ? <FilingList filing={filing} open={waiting !== undefined} /> : null}
          {drafts.length > 0 ? (
            <details className="cmp-more" open={waiting !== undefined}>
              <summary>The {plural(drafts.length, 'email')}</summary>
              <div className="plan-emails">
                {drafts.map((e) => (
                  <EmailPreview
                    key={e.draftId}
                    email={e}
                    status={runEnded(run.state) && e.status === 'drafted' ? 'not_sent' : e.status}
                    {...(e.why !== undefined ? { why: e.why } : {})}
                  />
                ))}
              </div>
            </details>
          ) : null}
          {calls.length > 0 ? (
            <details className="cmp-more" open={waiting !== undefined}>
              <summary>
                {plural(calls.length, 'row')} for {w.destination ?? 'the destination'}
              </summary>
              <ul>
                {calls.map((c, i) => (
                  <li key={`${c.label}-${i}`}>
                    {c.label}: {callWords[c.status] ?? c.status}
                    {c.why !== undefined ? ` (${c.why})` : ''}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {emails.table !== undefined && drafts.length === 0 ? (
            <details className="cmp-more" open={calls.length === 0}>
              <summary>The table</summary>
              <RowsPreview table={emails.table} caption="This run’s rows" />
            </details>
          ) : null}
          {emails.notDrafted.length > 0 ? (
            <details className="cmp-more">
              <summary>{plural(emails.notDrafted.length, 'record')} without an email</summary>
              <ul>
                {emails.notDrafted.map((n) => (
                  <li key={`${n.label}-${n.why}`}>
                    {n.label}: {n.why}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
      {emailsSomeone ? (
        <div className="plan-sending" role="group" aria-label="Sending">
          {sendingOn ? (
            <>
              <span>Emails are sent once approved (alerts at once).</span>
              <Button variant="danger" onClick={() => setSending('off')}>
                Stop sending
              </Button>
            </>
          ) : (
            <>
              <span>Sending is off: no email goes until it is switched on.</span>
              {props.canManage && senders.length > 0 ? (
                <>
                  <label className="small">
                    Send from{' '}
                    <select value={sender ?? senders[0]!.credentialId} onChange={(e) => setSender(e.target.value)}>
                      {senders.map((a) => (
                        <option key={a.credentialId} value={a.credentialId}>
                          {a.accountLabel ?? a.provider}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button variant="secondary" onClick={() => setSending('on')}>
                    Start sending
                  </Button>
                </>
              ) : props.canManage ? (
                <span className="cmp-hint">Connect an email account under Settings to send.</span>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

const FILING_STATUS: Readonly<Record<string, { readonly tone: 'neutral' | 'success' | 'warning' | 'danger'; readonly words: string }>> = {
  prepared: { tone: 'neutral', words: 'Waiting for the approval' },
  filed: { tone: 'success', words: 'Filed' },
  failed: { tone: 'danger', words: 'Not filed' },
  unknown: { tone: 'warning', words: 'Check it in the drive' },
  in_doubt: { tone: 'warning', words: 'Check it in the drive' },
};

/** G2g: each document for the person's own drive: where it goes, and once filed, how it read back and where to open it. */
function FilingList(props: { filing: PlanRunFilingView; open: boolean }) {
  const f = props.filing;
  return (
    <details className="cmp-more" open={props.open}>
      <summary>
        The {plural(f.files.length, 'document')} for {f.drive}
      </summary>
      <ul className="plan-filing" aria-label={`Documents for ${f.drive}`}>
        {f.files.map((d, i) => {
          const s = FILING_STATUS[d.status] ?? { tone: 'neutral' as const, words: d.status };
          return (
            <li key={`${d.folder}/${d.name}/${i}`}>
              <span className="plan-filing-name">
                {d.folder}/{d.filedAs ?? d.name}
              </span>{' '}
              <Badge tone={s.tone}>{s.words}</Badge>
              {d.checked !== undefined ? <span className="small muted"> Read back: {d.checked}.</span> : null}
              {d.why !== undefined ? <span className="small"> {d.why}</span> : null}
              {d.link !== undefined ? (
                <>
                  {' '}
                  <a href={d.link} target="_blank" rel="noopener noreferrer">
                    Open in the drive
                  </a>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
      {f.alreadyFiled > 0 ? <p className="small muted">{plural(f.alreadyFiled, 'document')} filed there before: not filed again.</p> : null}
      {f.notPrepared.length > 0 ? <p className="small">Not filed: {f.notPrepared.map((n) => `${n.name} (${n.why})`).join('; ')}.</p> : null}
    </details>
  );
}
