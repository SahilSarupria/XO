/**
 * What stands between a compiled document and a start, with what a reviewer can do about each: pages XO could not read (rely on
 * the source anyway, with why), sentences it could not read as rules (not a rule, or the rule it states), places where the
 * documents disagree (which prevails, and why), other items to look at (acknowledged with a note), and data that changed shape
 * since it was read. Each decision is recorded with who made it; the pre-start check is then run again by the platform.
 */
import { useState } from 'react';
import { can } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { CompletenessView, RulingDecision, SourceQualityView } from '../platform/wire-gates';
import { Banner, Field, TextArea, TextField } from './kit';
import { Badge, Button, ProblemNotice, Skeleton, loadedValue, useLoad } from './primitives';
import { useSession } from './session';
import { itemWords } from '../domain/readinessWords';

type Dim = CompletenessView['dimensions'][number];
const HEADINGS: Readonly<Record<Dim['id'], string>> = {
  structure: 'The steps do not fit together',
  'source-coverage': 'Pages XO could not read',
  'unparsed-sentences': 'Sentences XO could not read as rules',
  conflicts: 'Where the documents disagree',
  'review-items': 'Other things to look at',
};

export function PreStartFixes(props: {
  workspaceId: string;
  compilationId: string;
  role: WorkspaceRole | undefined;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const ws = props.workspaceId;
  const cid = props.compilationId;
  const done = useLoad(() => client.completeness(ws, cid), [ws, cid]);
  const quality = useLoad(() => client.sourceQuality(ws, cid), [ws, cid]);
  const drift = useLoad(() => client.dataDrift(ws, cid), [ws, cid]);
  const c = loadedValue(done.state);
  const q = loadedValue(quality.state);
  const d = loadedValue(drift.state);
  const reviewer = can(props.role, 'review');
  const changed = () => {
    done.reload();
    quality.reload();
    props.onChanged();
  };
  if (done.state.phase === 'loading') return <Skeleton label="Finding what is still open" rows={3} />;
  if (done.state.phase === 'error') return <ProblemNotice problem={done.state.problem} onRetry={done.reload} />;
  if (c === undefined) return null;
  const open = c.dimensions.filter((x) => !x.complete);
  return (
    <section className="stack" aria-label="What is still open">
      {open.length === 0 && (d === undefined || d.status === 'none') ? (
        <Banner tone="positive" title="Nothing is left open">
          Every page was read or relied on, and every item has a ruling.
        </Banner>
      ) : null}
      {!reviewer && open.length > 0 ? <p className="small muted">A reviewer decides these; you can see them.</p> : null}
      {open.map((dim) => (
        <section key={dim.id} className="stack" aria-label={HEADINGS[dim.id]}>
          <h4>
            {HEADINGS[dim.id]} <Badge tone="warning">{dim.open.length} open</Badge>
            {dim.closed > 0 ? <span className="small muted"> · {dim.closed} decided</span> : null}
          </h4>
          {dim.id === 'structure' ? (
            <p className="small">Change the document so its steps connect, then add it again: XO compiles it anew.</p>
          ) : dim.id === 'source-coverage' ? (
            <Waivers workspaceId={ws} compilationId={cid} quality={q} reviewer={reviewer} onChanged={changed} />
          ) : (
            <ul className="stack ps-items">
              {dim.open.map((item) => (
                <Ruling
                  key={item.ref}
                  workspaceId={ws}
                  compilationId={cid}
                  dim={dim.id}
                  item={item}
                  reviewer={reviewer}
                  onChanged={changed}
                />
              ))}
            </ul>
          )}
        </section>
      ))}
      {c.staleRulings.length > 0 ? (
        <p className="small muted">
          {c.staleRulings.length === 1
            ? 'One earlier ruling no longer applies'
            : `${c.staleRulings.length} earlier rulings no longer apply`}
          : the text it ruled on changed.
        </p>
      ) : null}
      {d !== undefined && d.status !== 'none' ? (
        <section className="stack" aria-label="Data that changed shape">
          <h4>
            The data it reads has changed shape{' '}
            <Badge tone={d.status === 'blocking' ? 'danger' : 'warning'}>
              {d.status === 'blocking' ? 'Stops a start' : 'Worth a look'}
            </Badge>
          </h4>
          {d.sources.map((s) => (
            <div key={s.sourceName} className="stack">
              <p className="small">
                <strong>{s.sourceName}</strong>
              </p>
              <ul className="small">
                {s.differences.map((x, i) => (
                  <li key={`${x.header}-${i}`}>
                    {x.message}
                    {x.renamedTo !== undefined ? ` (perhaps now “${x.renamedTo}”)` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
      {drift.state.phase === 'error' ? <ProblemNotice problem={drift.state.problem} onRetry={drift.reload} /> : null}
    </section>
  );
}

function Waivers(props: {
  workspaceId: string;
  compilationId: string;
  quality: SourceQualityView | undefined;
  reviewer: boolean;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const [reason, setReason] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const sources = (props.quality?.sources ?? []).filter((s) => s.unwaived.length > 0);
  if (props.quality === undefined) return <Skeleton label="Loading what could not be read" rows={1} />;
  return (
    <ul className="stack ps-items">
      {sources.map((s) => (
        <li key={s.digestSha256} className="stack" aria-label={s.name}>
          <strong>{s.name}</strong>
          <ul className="small">
            {s.unwaived.map((f) => (
              <li key={f.key}>{itemWords(f.detail)}</li>
            ))}
          </ul>
          {props.reviewer ? (
            <form
              className="stack"
              aria-label={`Rely on ${s.name} anyway`}
              onSubmit={(e) => {
                e.preventDefault();
                const why = (reason[s.digestSha256] ?? '').trim();
                if (why === '') return;
                setBusy(s.digestSha256);
                setProblem(undefined);
                void client
                  .waiveSourceFindings(
                    props.workspaceId,
                    props.compilationId,
                    s.digestSha256,
                    s.unwaived.map((f) => f.key),
                    why,
                  )
                  .then((r) => {
                    setBusy(undefined);
                    if (!r.ok) return setProblem(r.problem);
                    props.onChanged();
                  });
              }}
            >
              <Field label="Why it can be relied on anyway" hint="For this version of the document only, and only for a start.">
                <TextArea
                  value={reason[s.digestSha256] ?? ''}
                  rows={2}
                  maxLength={1000}
                  onChange={(e) => setReason((prev) => ({ ...prev, [s.digestSha256]: e.target.value }))}
                />
              </Field>
              <div className="row">
                <Button type="submit" pending={busy === s.digestSha256} disabled={(reason[s.digestSha256] ?? '').trim() === ''}>
                  Rely on it anyway
                </Button>
              </div>
            </form>
          ) : null}
        </li>
      ))}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </ul>
  );
}

function Ruling(props: {
  workspaceId: string;
  compilationId: string;
  dim: Dim['id'];
  item: { ref: string; detail: string };
  reviewer: boolean;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const [kind, setKind] = useState<RulingDecision['kind'] | undefined>(undefined);
  const [note, setNote] = useState('');
  const [condition, setCondition] = useState('');
  const [outcome, setOutcome] = useState('');
  const [prevails, setPrevails] = useState<'a' | 'b'>('a');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const decision: RulingDecision | undefined =
    kind === 'not-operational'
      ? { kind, ...(note.trim() !== '' ? { note: note.trim() } : {}) }
      : kind === 'confirm-rule'
        ? condition.trim() !== '' && outcome.trim() !== ''
          ? { kind, condition: condition.trim(), outcome: outcome.trim() }
          : undefined
        : kind === 'resolve-conflict'
          ? note.trim().length >= 10
            ? { kind, prevails, rationale: note.trim() }
            : undefined
          : kind === 'acknowledge'
            ? note.trim() !== ''
              ? { kind, note: note.trim() }
              : undefined
            : undefined;
  const choices: readonly { kind: RulingDecision['kind']; label: string }[] =
    props.dim === 'conflicts'
      ? [{ kind: 'resolve-conflict', label: 'Say which prevails' }]
      : props.dim === 'unparsed-sentences'
        ? [
            { kind: 'not-operational', label: 'It states no rule' },
            { kind: 'confirm-rule', label: 'It states a rule' },
          ]
        : [
            { kind: 'acknowledge', label: 'Looked at it' },
            { kind: 'not-operational', label: 'Not part of the work' },
          ];
  return (
    <li className="stack ps-item">
      <p className="small">{itemWords(props.item.detail)}</p>
      {props.reviewer ? (
        <div className="row" role="group" aria-label={`Decide: ${itemWords(props.item.detail).slice(0, 80)}`}>
          {choices.map((c) => (
            <Button
              key={c.kind}
              variant="quiet"
              aria-expanded={kind === c.kind}
              onClick={() => setKind(kind === c.kind ? undefined : c.kind)}
            >
              {c.label}
            </Button>
          ))}
        </div>
      ) : null}
      {kind !== undefined ? (
        <form
          className="stack"
          aria-label="Record the ruling"
          onSubmit={(e) => {
            e.preventDefault();
            if (decision === undefined) return;
            setBusy(true);
            setProblem(undefined);
            void client.recordRuling(props.workspaceId, props.compilationId, props.item.ref, decision).then((r) => {
              setBusy(false);
              if (!r.ok) return setProblem(r.problem);
              props.onChanged();
            });
          }}
        >
          {kind === 'confirm-rule' ? (
            <>
              <Field label="When" hint="The condition, as the sentence states it.">
                <TextField value={condition} maxLength={500} onChange={(e) => setCondition(e.target.value)} />
              </Field>
              <Field label="Then" hint="What happens.">
                <TextField value={outcome} maxLength={500} onChange={(e) => setOutcome(e.target.value)} />
              </Field>
            </>
          ) : null}
          {kind === 'resolve-conflict' ? (
            <fieldset className="stack">
              <legend className="small">Which prevails</legend>
              <label className="small">
                <input type="radio" name={`prevails-${props.item.ref}`} checked={prevails === 'a'} onChange={() => setPrevails('a')} /> The
                first
              </label>
              <label className="small">
                <input type="radio" name={`prevails-${props.item.ref}`} checked={prevails === 'b'} onChange={() => setPrevails('b')} /> The
                second
              </label>
            </fieldset>
          ) : null}
          {kind !== 'confirm-rule' ? (
            <Field
              label={kind === 'resolve-conflict' ? 'Why' : 'Note'}
              optional={kind === 'not-operational'}
              hint={kind === 'resolve-conflict' ? 'At least 10 characters: it is kept with the ruling.' : undefined}
            >
              <TextArea value={note} rows={2} maxLength={1000} onChange={(e) => setNote(e.target.value)} />
            </Field>
          ) : null}
          <div className="row">
            <Button type="submit" pending={busy} disabled={decision === undefined}>
              Record the ruling
            </Button>
          </div>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </li>
  );
}
