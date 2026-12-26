import { useState } from 'react';
import { dutyInWords, keptInWords, periodInWords, sentence, whenInWords } from '../domain/duty-words';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { DutyView, OccurrenceState, OccurrenceView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { DutyForm } from './DutyForm';
import { Button, ConfirmButton, Disclosure, EmptyState, Field, Select, StatusPill, TextField, type Status } from './kit';
import { Offers } from './Offers';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0112 — work that comes back every month, quarter or year: when it is due, who keeps it, and what shows it was done. The days are
 * the ones people here give; XO fills in none of its own and says so.
 */
export function DueDatesScreen(props: { workspaceId: string; canKeep: boolean; canAnswer: boolean }) {
  const { client } = useSession();
  const got = useLoad(() => client.duties(props.workspaceId), [client, props.workspaceId]);
  const firms = useLoad(() => client.advisers(props.workspaceId), [client, props.workspaceId]);
  const [adding, setAdding] = useState(false);
  const all = loadedValue(got.state);
  if (all === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at what is due" rows={4} />
    );
  const book = loadedValue(firms.state);
  const live = all.filter((d) => d.endedAt === null);
  const ended = all.filter((d) => d.endedAt !== null);
  const now = live
    .flatMap((d) => d.occurrences.filter((o) => o.state === 'late' || o.state === 'due_soon').map((o) => ({ d, o })))
    .sort((a, b) => a.o.due.localeCompare(b.o.due));
  const reload = () => {
    got.reload();
    firms.reload();
  };
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Work that comes back every month, quarter or year: when it is due, who keeps it, and what shows it was done. You give the days. XO
          does not know the rules of any office, and fills in none itself.
        </p>
        {props.canKeep && !adding && all.length > 0 ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Add a due date
          </Button>
        ) : null}
      </div>
      {adding ? (
        <DutyForm
          label="Add a due date"
          save="Add it"
          onSave={(d) => client.addDuty(props.workspaceId, d)}
          onClose={() => setAdding(false)}
          onDone={() => {
            setAdding(false);
            reload();
          }}
        />
      ) : null}
      {book !== undefined ? <Offers workspaceId={props.workspaceId} canAnswer={props.canAnswer} book={book} onChanged={reload} /> : null}
      {all.length === 0 && !adding ? (
        <EmptyState
          title="No due dates yet"
          {...(props.canKeep
            ? {
                action: (
                  <Button variant="primary" onClick={() => setAdding(true)}>
                    Add a due date
                  </Button>
                ),
              }
            : {})}
        >
          A return, a renewal, a report somebody waits for. XO reminds whoever keeps it and holds on to what shows it was done.
        </EmptyState>
      ) : null}
      {now.length > 0 ? (
        <section className="goal" aria-label="Late or due this week">
          <h2 className="goal-title follow-name">Late or due this week</h2>
          <ul className="goal-holds">
            {now.map(({ d, o }) => (
              <DueRow key={`${d.dutyId}-${o.period}`} {...props} duty={d} due={o} onChanged={got.reload} />
            ))}
          </ul>
        </section>
      ) : live.length > 0 ? (
        <p className="goal-words">Nothing is late, and nothing is due in the next seven days.</p>
      ) : null}
      {live.map((d) => (
        <Duty key={d.dutyId} {...props} duty={d} onChanged={got.reload} />
      ))}
      {ended.length > 0 ? (
        <Disclosure summary={ended.length === 1 ? '1 that no longer comes back' : `${formatNumber(ended.length)} that no longer come back`}>
          <ul className="goal-holds">
            {ended.map((d) => (
              <li key={d.dutyId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{d.terms.title}</strong>
                  </p>
                  <p className="goal-hold-why">
                    Ended on {formatDate(d.endedAt!)}. {keptInWords(d.kept)}.
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

type Acting = { workspaceId: string; canKeep: boolean; duty: DutyView; onChanged: () => void };

/** One that needs doing: what it is, by when, and the way to say it is done. */
function DueRow(props: Acting & { due: OccurrenceView }) {
  const [doing, setDoing] = useState<'done' | 'other' | undefined>();
  const { duty: d, due: o } = props;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{d.terms.title}</strong>
          <StatusPill status={o.state === 'late' ? 'failed' : 'attention'} label={sentence(whenInWords(o.days))} />
        </p>
        <p className="goal-hold-why">
          For {periodInWords(o)}, by {formatDate(o.due)}. {d.keptBy.me ? 'You keep it' : `Kept by ${calledInWords(d.keptBy)}`}.
          {o.moved !== null ? ` The day was moved: ${o.moved.why}.` : ''}
        </p>
        {d.terms.note !== null ? <p className="goal-hold-why">{d.terms.note}</p> : null}
      </div>
      {!props.canKeep ? null : doing === undefined ? (
        <div className="goal-acts">
          <Button variant="secondary" size="sm" onClick={() => setDoing('done')}>
            It is done
          </Button>
          <Button variant="quiet" size="sm" onClick={() => setDoing('other')}>
            Something else
          </Button>
        </div>
      ) : doing === 'done' ? (
        <DoneForm {...props} onClose={() => setDoing(undefined)} />
      ) : (
        <OtherForm {...props} onClose={() => setDoing(undefined)} />
      )}
    </li>
  );
}

function useAct(onChanged: () => void) {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = (fn: () => Promise<Result<unknown>>, after?: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      after?.();
      onChanged();
    });
  return { act, busy, problem };
}

function DoneForm(props: Acting & { due: OccurrenceView; onClose: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const needs = props.duty.terms.document;
  const sources = useLoad(
    () => (needs !== null ? client.listSources(props.workspaceId) : Promise.resolve({ ok: true as const, value: [] })),
    [client, props.workspaceId, needs !== null],
  );
  const [source, setSource] = useState('');
  const [on, setOn] = useState('');
  const [note, setNote] = useState('');
  return (
    <form
      className="due-form"
      aria-label={`${props.duty.terms.title}, done`}
      onSubmit={(e) => {
        e.preventDefault();
        if (needs !== null && source === '') return;
        act(
          () =>
            client.dutyDone(props.workspaceId, props.duty.dutyId, {
              period: props.due.period,
              ...(on !== '' ? { on } : {}),
              ...(source !== '' ? { sourceId: source } : {}),
              ...(needs === null && note.trim() !== '' ? { note: note.trim() } : {}),
            }),
          props.onClose,
        );
      }}
    >
      {needs !== null ? (
        <Field
          label="The document that shows it"
          hint={
            needs.length > 0
              ? `It must say ${needs.map((w) => `“${w}”`).join(' and ')}. Not in the list? Add it under Sources first.`
              : 'Not in the list? Add it under Sources first.'
          }
        >
          <Select
            value={source}
            onChange={(e) => setSource(e.target.value)}
            options={[
              { value: '', label: 'Choose a document' },
              ...(loadedValue(sources.state) ?? []).map((s) => ({ value: s.sourceId, label: s.originalFilename })),
            ]}
          />
        </Field>
      ) : (
        <Field label="What shows it" optional hint="A number, or who you handed it to.">
          <TextField value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} />
        </Field>
      )}
      <Field label="When was it done?" optional hint="Empty means today.">
        <TextField type="date" value={on} onChange={(e) => setOn(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button
          type="submit"
          variant="primary"
          loading={busy}
          disabledReason={needs !== null && source === '' ? 'Choose the document that shows it.' : undefined}
        >
          Save
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function OtherForm(props: Acting & { due: OccurrenceView; onClose: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const [what, setWhat] = useState<'move' | 'not-needed'>('move');
  const [to, setTo] = useState('');
  const [why, setWhy] = useState('');
  const missing = what === 'move' && to === '' ? 'Say the new day.' : why.trim() === '' ? 'Say why.' : undefined;
  return (
    <form
      className="due-form"
      aria-label={`${props.duty.terms.title}, something else`}
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined) return;
        const base = { period: props.due.period, why: why.trim() };
        act(
          () =>
            client.dutyMark(
              props.workspaceId,
              props.duty.dutyId,
              what === 'move' ? { act: 'move', to, ...base } : { act: 'not-needed', ...base },
            ),
          props.onClose,
        );
      }}
    >
      <Field label="What happened?">
        <Select
          value={what}
          onChange={(e) => setWhat(e.target.value as 'move' | 'not-needed')}
          options={[
            { value: 'move', label: 'The day was moved' },
            { value: 'not-needed', label: 'It is not needed this time' },
          ]}
        />
      </Field>
      {what === 'move' ? (
        <Field label="The new day">
          <TextField type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      ) : null}
      <Field label="Why?" hint="It stays on record.">
        <TextField value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          Save
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const SAID: Readonly<Record<OccurrenceState, { label: string; status: Status }>> = {
  done: { label: 'On time', status: 'done' },
  done_late: { label: 'Done late', status: 'attention' },
  not_needed: { label: 'Not needed', status: 'draft' },
  late: { label: 'Late', status: 'failed' },
  due_soon: { label: 'Due soon', status: 'waiting' },
  ahead: { label: 'Ahead', status: 'draft' },
};

/** One due date: how it has been kept, and everything about it that can change. */
function Duty(props: Acting) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const [changing, setChanging] = useState(false);
  const d = props.duty;
  const id = `duty-${d.dutyId}`;
  const next = d.occurrences.find((o) => o.state === 'due_soon' || o.state === 'ahead');
  const past = d.occurrences.filter((o) => o.state !== 'ahead' && o.state !== 'due_soon');
  if (changing)
    return (
      <DutyForm
        label={`Change ${d.terms.title}`}
        save="Save the change"
        was={d.terms}
        onSave={(t) => client.changeDuty(props.workspaceId, d.dutyId, t)}
        onClose={() => setChanging(false)}
        onDone={() => {
          setChanging(false);
          props.onChanged();
        }}
      />
    );
  return (
    <article className="goal" aria-labelledby={id}>
      <div className="goal-top">
        <div>
          <h2 id={id} className="goal-title">
            {d.terms.title}
          </h2>
          <p className="goal-from">
            {dutyInWords(d.terms)}. {d.keptBy.me ? 'You keep it' : `Kept by ${calledInWords(d.keptBy)}`}
            {d.from !== null ? `, suggested by ${d.from}` : ''}.
          </p>
        </div>
      </div>
      {!d.keptBy.me && !d.keptBy.here ? (
        <p className="goal-words">Whoever kept it is no longer here, so nobody is reminded. Somebody has to take it over.</p>
      ) : null}
      {past.length > 0 ? (
        <div className="due-kept">
          <ol className="due-strip" aria-label={`How it was kept, oldest first`}>
            {past.slice(-12).map((o) => (
              <li key={o.period} data-state={o.state} title={`${periodInWords(o)}: ${SAID[o.state].label.toLowerCase()}`}>
                <span className="visually-hidden">
                  {periodInWords(o)}: {SAID[o.state].label.toLowerCase()}
                </span>
              </li>
            ))}
          </ol>
          <p className="goal-words">{keptInWords(d.kept)}.</p>
        </div>
      ) : null}
      {next !== undefined ? (
        <p className="goal-words">
          Next: {periodInWords(next)}, by {formatDate(next.due)}.
        </p>
      ) : null}
      {past.length > 0 ? (
        <Disclosure summary="Every one, and what shows it">
          <ul className="goal-holds">
            {[...past].reverse().map((o) => (
              <li key={o.period}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{periodInWords(o)}</strong>
                    <StatusPill {...SAID[o.state]} />
                  </p>
                  <p className="goal-hold-why">
                    Due {formatDate(o.due)}
                    {o.done !== null
                      ? `, done ${formatDate(o.done.on)}. Shown by ${o.done.document ?? (o.done.note !== null ? `a person: ${o.done.note}` : 'a person’s word')}`
                      : ''}
                    {o.notNeeded !== null ? `. Not needed: ${o.notNeeded}` : ''}
                    {o.moved !== null ? `. The day was moved: ${o.moved.why}` : ''}.
                  </p>
                </div>
                {props.canKeep && (o.done !== null || o.notNeeded !== null) ? (
                  <Button
                    variant="quiet"
                    size="sm"
                    loading={busy}
                    onClick={() => act(() => client.dutyMark(props.workspaceId, d.dutyId, { act: 'unmark', period: o.period }))}
                  >
                    That was a mistake
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {props.canKeep ? (
        <div className="goal-acts">
          {!d.keptBy.me ? (
            <Button
              variant={d.keptBy.here ? 'quiet' : 'secondary'}
              loading={busy}
              onClick={() => act(() => client.dutyMark(props.workspaceId, d.dutyId, { act: 'keep' }))}
            >
              I keep this from now on
            </Button>
          ) : null}
          <Button variant="quiet" onClick={() => setChanging(true)}>
            Change it
          </Button>
          <ConfirmButton
            variant="quiet"
            consequence="XO stops reminding anybody about it. What was kept stays on record."
            confirmLabel="End it"
            onConfirm={() => act(() => client.dutyMark(props.workspaceId, d.dutyId, { act: 'end' }))}
          >
            It does not come back
          </ConfirmButton>
        </div>
      ) : null}
    </article>
  );
}
