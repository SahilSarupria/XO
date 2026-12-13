/**
 * G-3b — the rules XO read from a manual, for a person to finish. The document's own wording gives some rules; the workspace's
 * governed model proposes others, each checked (its quote verbatim, its numbers in the quote, its names declared). What neither
 * could settle stays open with its reasons, and approvals stay held until a person accepts, edits or rejects each open sentence.
 * An edit is checked like a model's proposal: a refused one comes back with why.
 */
import { useState } from 'react';
import type { WorkspaceRole } from '../platform/wire';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { ClauseProposalView, ProposedStepView, RuleReadingView } from '../platform/wire-business';
import { Banner, DataTable, Disclosure, Field, Select, TextArea, TextField, type Column } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, When, loadedValue, useLoad } from './primitives';
import { MatchingRunForm, MatchingRunList } from './MatchingRuns';
import { useSession } from './session';

const READABLE = /\.(md|markdown|txt|docx)$/i;
const ORIGIN_WORDS: Readonly<Record<string, string>> = {
  pattern: 'From the wording',
  model: 'Proposed by the model, checked',
  operator: 'Decided by a person',
};
const DECISIONS = ['approve', 'deny', 'escalate'] as const;

export function RuleReadings(props: { workspaceId: string; role?: WorkspaceRole | undefined; onChanged?: () => void }) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const list = useLoad(() => client.ruleReadings(ws), [ws]);
  const sources = useLoad(() => client.listSources(ws), [ws]);
  const readable = (loadedValue(sources.state) ?? []).filter((s) => READABLE.test(s.originalFilename));
  const [sourceId, setSourceId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [open, setOpen] = useState<string | undefined>(undefined);
  const [lastRun, setLastRun] = useState<{ runId: string; tick: number } | undefined>(undefined);
  const canAuthor = can(props.role, 'author');
  const readings = loadedValue(list.state) ?? [];
  const chosen = sourceId !== '' ? sourceId : (readable[0]?.sourceId ?? '');
  // nothing read yet and nothing that could be: the section stays out of the way
  if (readings.length === 0 && readable.length === 0 && list.state.phase !== 'error')
    return <MatchingRunList workspaceId={ws} refresh={lastRun?.tick} openRunId={lastRun?.runId} />;
  return (
    <section className="rr" aria-labelledby="rr-h">
      <div className="rr-head">
        <div>
          <h3 id="rr-h">Decision rules from your manuals</h3>
          <p className="muted small">
            Who approves what, what is escalated, what is refused. What XO could not read for sure waits for you here, and approvals stay
            held until you have decided each sentence.
          </p>
        </div>
        {canAuthor && readable.length > 0 ? (
          <form
            className="rr-read"
            aria-label="Read the rules of a document"
            onSubmit={(e) => {
              e.preventDefault();
              if (chosen === '') return;
              setBusy(true);
              setProblem(undefined);
              void client.readRules(ws, chosen).then((r) => {
                setBusy(false);
                if (!r.ok) return setProblem(r.problem);
                list.reload();
                setOpen(r.value.readingId);
                props.onChanged?.();
              });
            }}
          >
            <Field label="Document">
              <Select
                value={chosen}
                onChange={(e) => setSourceId(e.target.value)}
                options={readable.map((s) => ({ value: s.sourceId, label: s.originalFilename }))}
              />
            </Field>
            <Button type="submit" pending={busy}>
              Read its rules
            </Button>
          </form>
        ) : null}
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {list.state.phase === 'loading' ? <Skeleton label="Loading the rule readings" rows={2} /> : null}
      {list.state.phase === 'error' ? <ProblemNotice problem={list.state.problem} onRetry={list.reload} /> : null}
      {readings.length > 0 ? (
        <ul className="list" aria-label="Rule readings">
          {readings.map((r) => (
            <li key={r.readingId} className="card rr-card" data-open={(r.open ?? 0) > 0 || undefined}>
              <div className="card-main">
                <div className="row between">
                  <h4>{r.title}</h4>
                  {r.open === null ? (
                    <Badge tone="neutral">Its document can no longer be read</Badge>
                  ) : r.open === 0 ? (
                    <Badge tone="success">Every sentence decided</Badge>
                  ) : (
                    <Badge tone="warning">{r.open === 1 ? '1 sentence to decide' : `${r.open} sentences to decide`}</Badge>
                  )}
                </div>
                <p className="muted small">
                  Read <When iso={r.createdAt} />
                  {r.acceptedFromModel > 0
                    ? ` · ${r.acceptedFromModel} rule${r.acceptedFromModel === 1 ? '' : 's'} proposed by the model and checked`
                    : ''}
                  {r.updatedAt !== r.createdAt ? (
                    <>
                      {' '}
                      · last decided <When iso={r.updatedAt} />
                    </>
                  ) : null}
                </p>
                {open === r.readingId ? (
                  <ReadingPanel
                    workspaceId={ws}
                    readingId={r.readingId}
                    canAuthor={canAuthor}
                    onChanged={() => {
                      list.reload();
                      props.onChanged?.();
                    }}
                    onRun={(runId) => setLastRun((prev) => ({ runId, tick: (prev?.tick ?? 0) + 1 }))}
                  />
                ) : null}
              </div>
              {r.open !== null ? (
                <div className="card-actions">
                  <Button
                    variant={open !== r.readingId && (r.open ?? 0) > 0 ? 'primary' : 'secondary'}
                    aria-expanded={open === r.readingId}
                    onClick={() => setOpen(open === r.readingId ? undefined : r.readingId)}
                  >
                    {open === r.readingId ? 'Close' : (r.open ?? 0) > 0 ? 'Decide them' : 'Open'}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <MatchingRunList workspaceId={ws} refresh={lastRun?.tick} openRunId={lastRun?.runId} />
    </section>
  );
}

type Rule = RuleReadingView['rules'][number];

function ReadingPanel(props: {
  workspaceId: string;
  readingId: string;
  canAuthor: boolean;
  onChanged: () => void;
  onRun: (runId: string) => void;
}) {
  const { client } = useSession();
  const reading = useLoad(() => client.ruleReading(props.workspaceId, props.readingId), [props.workspaceId, props.readingId]);
  const [current, setCurrent] = useState<RuleReadingView | undefined>(undefined);
  const [refused, setRefused] = useState<readonly { sentence: string; reasons: readonly string[] }[]>([]);
  const r = current ?? loadedValue(reading.state);
  if (reading.state.phase === 'loading' && r === undefined) return <Skeleton label="Loading the reading" rows={3} />;
  if (reading.state.phase === 'error') return <ProblemNotice problem={reading.state.problem} onRetry={reading.reload} />;
  if (r === undefined) return null;
  const columns: readonly Column<Rule>[] = [
    { id: 'id', header: 'Rule', primary: true, cell: (x) => x.id },
    {
      id: 'what',
      header: 'What it does',
      cell: (x) =>
        x.set !== undefined
          ? Object.entries(x.set)
              .map(([k, v]) => `${k} = ${v}`)
              .join('; ')
          : `${x.when !== undefined && x.when !== null ? `when ${x.when}: ` : ''}${x.outcome?.decision ?? ''}${x.outcome?.target !== undefined ? ` to ${x.outcome.target}` : ''}`,
    },
    { id: 'origin', header: 'From', cell: (x) => ORIGIN_WORDS[x.origin] ?? x.origin },
    { id: 'sentence', header: 'Sentence', cell: (x) => <span className="small muted">{x.sentence ?? '—'}</span> },
  ];
  const decided = (next: RuleReadingView, refusedNow: readonly { sentence: string; reasons: readonly string[] }[]) => {
    setCurrent(next);
    setRefused(refusedNow);
    props.onChanged();
  };
  return (
    <article className="rr-panel" aria-label="Rule reading">
      <p className="small muted">
        {r.recognizedSentences} of {r.decisionSentences} decision sentences read from the wording
        {r.acceptedFromModel > 0 ? `, ${r.acceptedFromModel} more proposed by the model and checked` : ''}
        {r.ledger.accepted + r.ledger.rejected > 0 ? `, ${r.ledger.accepted + r.ledger.rejected} decided by a person` : ''}.
      </p>
      {r.treeProblems.length > 0 ? (
        <Banner tone="danger" title="The rules do not yet form one decision">
          <ul>
            {r.treeProblems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {r.open.length > 0 ? (
        <ol className="rr-open" aria-label="Sentences to decide">
          {r.open.map((o) => (
            <OpenSentence
              key={o.sentence}
              workspaceId={props.workspaceId}
              readingId={r.readingId}
              item={o}
              canAuthor={props.canAuthor}
              refused={refused.find((x) => x.sentence === o.sentence)?.reasons}
              onDecided={decided}
            />
          ))}
        </ol>
      ) : (
        <Banner tone="positive" title="Every decision sentence is decided">
          Compiling this document uses these rules, and nothing is held for them.
        </Banner>
      )}
      {!r.heldApprovals && r.treeBuilt && r.inputs.length > 0 && props.canAuthor ? (
        <Disclosure summary="Try these rules on payments, in shadow">
          <MatchingRunForm
            workspaceId={props.workspaceId}
            readingId={r.readingId}
            inputs={r.inputs}
            onRun={(run) => props.onRun(run.runId)}
          />
        </Disclosure>
      ) : null}
      {r.rules.length > 0 ? (
        <Disclosure summary={r.rules.length === 1 ? 'The rule XO read' : `The ${r.rules.length} rules XO read`}>
          <DataTable caption="Rules read from this document" columns={columns} rows={r.rules} rowKey={(x) => x.id} />
        </Disclosure>
      ) : null}
    </article>
  );
}

function stepWords(s: ProposedStepView): string {
  if (s.kind === 'assign')
    return `sets ${Object.entries(s.set ?? {})
      .map(([k, v]) => `${k} = ${v}`)
      .join('; ')}`;
  return `${s.when !== undefined ? `when ${s.when}: ` : ''}${s.decision ?? ''}${s.target !== undefined ? ` to ${s.target}` : ''}${s.reason !== undefined ? ` (${s.reason})` : ''}`;
}

function OpenSentence(props: {
  workspaceId: string;
  readingId: string;
  item: RuleReadingView['open'][number];
  canAuthor: boolean;
  refused: readonly string[] | undefined;
  onDecided: (r: RuleReadingView, refused: readonly { sentence: string; reasons: readonly string[] }[]) => void;
}) {
  const { client } = useSession();
  const o = props.item;
  const p = o.proposal;
  const [form, setForm] = useState<'reject' | 'edit' | undefined>(undefined);
  const [note, setNote] = useState('');
  const [step, setStep] = useState<ProposedStepView>(p?.step ?? { kind: 'gate', when: '', decision: 'escalate', reason: '' });
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const decide = async (
    key: string,
    d:
      | { sentence: string; action: 'accept' }
      | { sentence: string; action: 'reject'; note?: string }
      | { sentence: string; action: 'edit'; proposal: ClauseProposalView },
  ) => {
    setBusy(key);
    setProblem(undefined);
    const r = await client.decideRuleReading(props.workspaceId, props.readingId, [d]);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    props.onDecided(r.value.reading, r.value.refused);
  };
  const editable = step.kind !== 'assign';
  return (
    <li className="rr-sentence">
      <blockquote className="evidence">
        <span className="evidence-label">What your document says{o.section !== '' ? ` · ${o.section}` : ''}</span>
        {o.sentence}
      </blockquote>
      <div className="rr-why">
        <span className="rr-why-label">Why XO could not settle it</span>
        <ul>
          {o.reasons.map((x) => (
            <li key={x}>{x.charAt(0).toUpperCase() + x.slice(1)}</li>
          ))}
        </ul>
      </div>
      {p !== undefined ? (
        <div className="rr-proposal">
          <span className="rr-why-label">The model proposed</span>
          <code>{[p.step, ...(p.more ?? [])].map(stepWords).join('; then ')}</code>
          {p.facts.length > 0 ? (
            <span className="small muted">reading {p.facts.map((f) => f.name.replace(/_/g, ' ')).join(', ')}</span>
          ) : null}
        </div>
      ) : null}
      {props.refused !== undefined ? (
        <Banner tone="danger" title="That edit was refused">
          <ul>
            {props.refused.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {props.canAuthor ? (
        <div className="row" role="group" aria-label="Decide this sentence">
          {p !== undefined ? (
            <Button pending={busy === 'accept'} onClick={() => void decide('accept', { sentence: o.sentence, action: 'accept' })}>
              Accept the proposal
            </Button>
          ) : null}
          {p !== undefined && editable ? (
            <Button variant="quiet" aria-expanded={form === 'edit'} onClick={() => setForm(form === 'edit' ? undefined : 'edit')}>
              Edit it
            </Button>
          ) : null}
          <Button variant="quiet" aria-expanded={form === 'reject'} onClick={() => setForm(form === 'reject' ? undefined : 'reject')}>
            It states no rule
          </Button>
        </div>
      ) : null}
      {form === 'reject' ? (
        <form
          className="stack"
          aria-label="It states no rule"
          onSubmit={(e) => {
            e.preventDefault();
            void decide('reject', { sentence: o.sentence, action: 'reject', ...(note.trim() !== '' ? { note: note.trim() } : {}) });
          }}
        >
          <Field label="Why" optional hint="Kept with the reading.">
            <TextArea value={note} rows={2} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="row">
            <Button type="submit" pending={busy === 'reject'}>
              Record it
            </Button>
          </div>
        </form>
      ) : null}
      {form === 'edit' && p !== undefined ? (
        <form
          className="stack"
          aria-label="Edit the proposed rule"
          onSubmit={(e) => {
            e.preventDefault();
            // an escalation names who it goes to; any other decision names no one
            const { target, ...rest } = step;
            const edited: ProposedStepView = step.decision === 'escalate' && target !== undefined ? { ...rest, target } : rest;
            void decide('edit', { sentence: o.sentence, action: 'edit', proposal: { ...p, step: edited } });
          }}
        >
          <Field label="When" hint="An expression over the facts it reads, with the numbers the sentence states.">
            <TextField value={step.when ?? ''} onChange={(e) => setStep({ ...step, when: e.target.value })} />
          </Field>
          <Field label="Decision">
            <Select
              value={step.decision ?? 'escalate'}
              onChange={(e) => setStep({ ...step, decision: e.target.value })}
              options={[...new Set([...DECISIONS, ...(step.decision !== undefined ? [step.decision] : [])])].map((d) => ({
                value: d,
                label: d,
              }))}
            />
          </Field>
          {step.decision === 'escalate' ? (
            <Field label="To whom" hint="As the sentence names them.">
              <TextField value={step.target ?? ''} onChange={(e) => setStep({ ...step, target: e.target.value })} />
            </Field>
          ) : null}
          <Field label="Reason code">
            <TextField value={step.reason ?? ''} onChange={(e) => setStep({ ...step, reason: e.target.value })} />
          </Field>
          <div className="row">
            <Button type="submit" variant="primary" pending={busy === 'edit'}>
              Check and accept the edit
            </Button>
          </div>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </li>
  );
}
