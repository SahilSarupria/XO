import { useContext, useState } from 'react';
import { datesInWords, formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { CourseState, GoalAction, GoalView, HoldingView, MeasureView, UnitView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, EmptyState, Field, Select, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { OpenCompany } from './open-company';
import { useSession } from './session';

/**
 * ADR 0102 — goals XO keeps until they are reached. One card per goal: the number now, the way from where it started to the target,
 * and who or what is holding it back, each with the one thing to do next.
 */
export function inUnit(value: number, unit: UnitView): string {
  if (unit.kind === 'money') return formatMoney(Math.abs(value) >= 1000 ? Math.round(value) : value, unit.currency);
  if (unit.kind === 'percent') return `${formatNumber(value, { maximumFractionDigits: 1 })}%`;
  return `${formatNumber(value, { maximumFractionDigits: 1 })} ${unit.noun}`;
}

const STATE: Readonly<Record<CourseState, { label: string; status: 'done' | 'running' | 'attention' | 'failed' | 'draft' }>> = {
  reached: { label: 'Reached', status: 'done' },
  on_course: { label: 'On course', status: 'running' },
  behind: { label: 'Behind', status: 'attention' },
  not_moving: { label: 'Not moving', status: 'attention' },
  slipped: { label: 'Slipped back', status: 'attention' },
  missed: { label: 'Missed', status: 'failed' },
  too_early: { label: 'Too early to say', status: 'draft' },
  no_reading: { label: 'Not measured', status: 'draft' },
};

const FIRST: readonly CourseState[] = ['missed', 'slipped', 'not_moving', 'behind', 'on_course', 'too_early', 'no_reading', 'reached'];

export interface GoalLinks {
  /** Opens Both sides: on a request, or ready to ask a company about a ledger's lines. */
  readonly onBothSides: (to: { requestId?: string; ask?: { ledgerId: string; party: string } }) => void;
  /** Opens what companies promised to pay, on one ledger. */
  readonly onPromises: (ledgerId?: string) => void;
  readonly onAgreed: (ledgerId?: string) => void;
  /** Opens a proof for someone outside, on one company's lines. */
  readonly onProof: (of: { ledgerId?: string; party: string }) => void;
  readonly onWorkflows: () => void;
  readonly onAi: () => void;
  readonly onDueDates: () => void;
}

const ACT: Readonly<Record<GoalAction, string>> = {
  ask: 'Ask them',
  remind: 'Open the request',
  take_answers: 'Read their answers',
  find_payment: 'See what they said',
  settle_dispute: 'See what they said',
  follow_up: 'Open workflows',
  open_run: 'Open workflows',
  approve_rules: 'See what XO learned',
  measure: 'Enter the number',
  promised: 'See the promise',
  prove: 'Make a proof',
  ask_agreed: 'See the lines',
  due_date: 'Open due dates',
  own_word: 'See what we said',
  company: 'Open the company',
};

export function GoalsScreen(props: { workspaceId: string; canSet: boolean } & GoalLinks) {
  const { client } = useSession();
  const goals = useLoad(() => client.keptGoals(props.workspaceId), [client, props.workspaceId]);
  const [setting, setSetting] = useState(false);
  const list = loadedValue(goals.state);
  // What needs a person comes first.
  const open = (list ?? []).filter((g) => g.open).sort((a, b) => FIRST.indexOf(a.state) - FIRST.indexOf(b.state));
  const past = (list ?? []).filter((g) => !g.open);
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Say what you want to reach. XO measures it every day from your own records, and shows what is holding it back.
        </p>
        {props.canSet && !setting && open.length > 0 ? (
          <Button variant="primary" onClick={() => setSetting(true)}>
            Set a goal
          </Button>
        ) : null}
      </div>
      {setting ? (
        <SetGoal
          workspaceId={props.workspaceId}
          onClose={() => setSetting(false)}
          onSet={() => {
            setSetting(false);
            goals.reload();
          }}
        />
      ) : null}
      {goals.state.phase === 'error' ? <ProblemNotice problem={goals.state.problem} onRetry={goals.reload} /> : null}
      {goals.state.phase === 'loading' && list === undefined ? <Skeleton label="Loading goals" rows={3} /> : null}
      {list !== undefined && open.length === 0 && !setting ? (
        <EmptyState
          title="No goal is set"
          action={
            props.canSet ? (
              <Button variant="primary" onClick={() => setSetting(true)}>
                Set a goal
              </Button>
            ) : undefined
          }
        >
          A goal starts from the number as it is today, so what changes from here can be shown.
        </EmptyState>
      ) : null}
      {open.map((g) => (
        <GoalCard
          key={g.goalId}
          workspaceId={props.workspaceId}
          goalId={g.goalId}
          initial={g}
          canSet={props.canSet}
          onChanged={goals.reload}
          links={props}
        />
      ))}
      {past.length > 0 ? (
        <section aria-labelledby="past-goals">
          <h2 id="past-goals" className="goals-sub">
            Closed
          </h2>
          <ul className="goals-past">
            {past.map((g) => (
              <li key={g.goalId}>
                <StatusPill
                  status={g.closed?.reached === true ? 'done' : 'draft'}
                  label={g.closed?.reached === true ? 'Reached' : 'Closed'}
                />
                <span className="goals-past-title">{g.title}</span>
                {g.result !== null ? (
                  <span className="goals-num">
                    {inUnit(g.result.from, g.unit)} to {inUnit(g.result.to, g.unit)} in{' '}
                    {g.result.days === 1 ? '1 day' : `${g.result.days} days`}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function GoalCard(props: {
  workspaceId: string;
  goalId: string;
  initial: GoalView;
  canSet: boolean;
  onChanged: () => void;
  links: GoalLinks;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const one = useLoad(() => client.keptGoal(props.workspaceId, props.goalId), [client, props.workspaceId, props.goalId]);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [value, setValue] = useState('');
  const g = loadedValue(one.state) ?? props.initial;
  const first = g.readings[0];
  const now = g.readings.at(-1);
  const act = (fn: () => Promise<{ ok: true } | { ok: false; problem: ApiProblem }>, after: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      after();
    });
  const typed = Number(value.replace(/[,\s]/g, ''));
  const openCompany = useContext(OpenCompany);
  const follow = (h: HoldingView) => {
    const L = props.links;
    if (h.action === 'ask') {
      if (g.ledgerId !== null) L.onBothSides({ ask: { ledgerId: g.ledgerId, party: h.what } });
      else L.onBothSides({});
    } else if (h.action === 'ask_agreed') L.onAgreed(h.ref ?? undefined);
    else if (h.action === 'due_date') L.onDueDates();
    else if (h.action === 'own_word') L.onPromises(undefined);
    else if (h.action === 'company') openCompany?.(h.what);
    else if (h.action === 'prove') L.onProof({ ...(h.ref !== null ? { ledgerId: h.ref } : {}), party: h.what });
    else if (h.action === 'promised') L.onPromises(h.ref ?? undefined);
    else if (h.ref !== null && h.ref.startsWith('bs_')) L.onBothSides({ requestId: h.ref });
    else if (h.action === 'approve_rules') L.onAi();
    else L.onWorkflows();
  };
  return (
    <article className="goal" aria-labelledby={`goal-${g.goalId}`} data-state={g.state}>
      <div className="goal-top">
        <div>
          <h2 id={`goal-${g.goalId}`} className="goal-title">
            {g.title}
          </h2>
          <p className="goal-from">
            {g.byHand ? 'A number you enter' : `Measured by XO: ${g.measuredFrom}`}
            {g.moved > 0 ? `. The target was changed ${g.moved === 1 ? 'once' : `${g.moved} times`}` : ''}
          </p>
        </div>
        <StatusPill status={STATE[g.state].status} label={STATE[g.state].label} />
      </div>
      <p className="goal-now">{now !== undefined ? inUnit(now.value, g.unit) : 'Not measured'}</p>
      <Way goal={g} />
      <p className="goal-words">{g.inWords}</p>
      {g.readings.length > 1 && first !== undefined ? <Trend goal={g} /> : null}
      {g.holdingBack.length > 0 ? (
        <section aria-label="What is holding it back">
          <h3 className="goals-sub">What is holding it back</h3>
          <ul className="goal-holds">
            {g.holdingBack.map((h) => (
              <li key={`${h.what}-${h.why}`}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{h.what}</strong>
                    {h.amount !== null ? (
                      <span className="goals-num">{g.unit.kind === 'money' ? inUnit(h.amount, g.unit) : formatNumber(h.amount)}</span>
                    ) : null}
                  </p>
                  <p className="goal-hold-why">
                    {h.why.charAt(0).toUpperCase() + h.why.slice(1)}. {datesInWords(h.say)}
                  </p>
                </div>
                {h.action !== 'measure' ? (
                  <Button variant="secondary" size="sm" onClick={() => follow(h)}>
                    {ACT[h.action]}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {props.canSet ? (
        <div className="goal-acts">
          {g.byHand ? (
            <form
              className="goal-hand"
              onSubmit={(e) => {
                e.preventDefault();
                if (value.trim() === '' || !Number.isFinite(typed)) return;
                act(
                  () => client.measureGoal(props.workspaceId, g.goalId, typed),
                  () => {
                    setValue('');
                    one.reload();
                  },
                );
              }}
            >
              <Field label="The number today">
                <TextField inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} />
              </Field>
              <Button type="submit" variant="secondary" loading={busy}>
                Save it
              </Button>
            </form>
          ) : (
            <Button variant="quiet" loading={busy} onClick={() => act(() => client.measureGoal(props.workspaceId, g.goalId), one.reload)}>
              Measure now
            </Button>
          )}
          <Button variant="quiet" onClick={() => act(() => client.closeGoal(props.workspaceId, g.goalId), props.onChanged)}>
            Close this goal
          </Button>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </article>
  );
}

/** From where it started to the target, and where it is between them. The words beside it say the same. */
function Way(props: { goal: GoalView }) {
  const g = props.goal;
  const first = g.readings[0];
  if (first === undefined) return null;
  const at = Math.max(0, Math.min(1, g.progress));
  return (
    <div className="goal-way">
      <div className="goal-track" aria-hidden="true">
        <span className="goal-done" style={{ width: `${at * 100}%` }} />
      </div>
      <div className="goal-ends">
        <span>
          Started at <span className="goals-num">{inUnit(first.value, g.unit)}</span>, {formatDate(first.at)}
        </span>
        <span>
          Target <span className="goals-num">{inUnit(g.target, g.unit)}</span>
          {g.by !== null ? `, ${formatDate(g.by)}` : ''}
        </span>
      </div>
    </div>
  );
}

/** The readings over time against the target, one line. Every reading is in the table under it. */
function Trend(props: { goal: GoalView }) {
  const g = props.goal;
  const [near, setNear] = useState<number | undefined>();
  const W = 640;
  const H = 96;
  const PAD = 6;
  const t0 = Date.parse(g.readings[0]!.at);
  const t1 = Date.parse(g.readings.at(-1)!.at);
  const values = [...g.readings.map((r) => r.value), g.target];
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const x = (iso: string) => (t1 === t0 ? W / 2 : PAD + ((Date.parse(iso) - t0) / (t1 - t0)) * (W - 2 * PAD));
  const y = (v: number) => (hi === lo ? H / 2 : PAD + (1 - (v - lo) / (hi - lo)) * (H - 2 * PAD));
  const path = g.readings.map((r, i) => `${i === 0 ? 'M' : 'L'}${x(r.at).toFixed(1)} ${y(r.value).toFixed(1)}`).join('');
  const shown = near !== undefined ? g.readings[near] : undefined;
  return (
    <figure className="goal-trend">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${g.readings.length} readings, from ${inUnit(g.readings[0]!.value, g.unit)} to ${inUnit(g.readings.at(-1)!.value, g.unit)}; the target is ${inUnit(g.target, g.unit)}`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const at = ((e.clientX - box.left) / box.width) * W;
          let best = 0;
          g.readings.forEach((r, i) => {
            if (Math.abs(x(r.at) - at) < Math.abs(x(g.readings[best]!.at) - at)) best = i;
          });
          setNear(best);
        }}
        onPointerLeave={() => setNear(undefined)}
      >
        <line className="goal-target-line" x1={0} x2={W} y1={y(g.target)} y2={y(g.target)} />
        <path className="goal-line" d={path} />
        {shown !== undefined ? <line className="goal-cross" x1={x(shown.at)} x2={x(shown.at)} y1={0} y2={H} /> : null}
      </svg>
      <figcaption>
        {shown !== undefined
          ? `${formatDate(shown.at)}: ${inUnit(shown.value, g.unit)}`
          : `${formatDate(g.readings[0]!.at)} to ${formatDate(g.readings.at(-1)!.at)}. The dashed line is the target.`}
      </figcaption>
      <details>
        <summary>Every reading</summary>
        <table className="goal-readings">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Value</th>
            </tr>
          </thead>
          <tbody>
            {[...g.readings].reverse().map((r) => (
              <tr key={r.at}>
                <td>{formatDate(r.at)}</td>
                <td className="goals-num">{inUnit(r.value, g.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

const OWN = 'own';
function SetGoal(props: { workspaceId: string; onClose: () => void; onSet: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const measures = useLoad(() => client.goalMeasures(props.workspaceId), [client, props.workspaceId]);
  const list = loadedValue(measures.state);
  const [chosen, setChosen] = useState<string | undefined>();
  const [title, setTitle] = useState('');
  const [target, setTarget] = useState('');
  const [by, setBy] = useState('');
  const [starts, setStarts] = useState('');
  const [noun, setNoun] = useState('');
  const [up, setUp] = useState(true);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (list === undefined)
    return measures.state.phase === 'error' ? (
      <ProblemNotice problem={measures.state.problem} onRetry={measures.reload} />
    ) : (
      <Skeleton label="Seeing what XO can measure here" rows={3} />
    );
  const pick = chosen ?? (list.length > 0 ? '0' : OWN);
  const m: MeasureView | undefined = pick === OWN ? undefined : list[Number(pick)];
  const amount = (s: string) => Number(s.replace(/[,\s₹$€£%]/g, ''));
  const ready =
    title.trim() !== '' &&
    target.trim() !== '' &&
    Number.isFinite(amount(target)) &&
    (m !== undefined || (starts.trim() !== '' && noun.trim() !== '' && Number.isFinite(amount(starts))));
  const missing =
    title.trim() === ''
      ? 'Say what you want to reach.'
      : m === undefined && (noun.trim() === '' || starts.trim() === '')
        ? 'Say what is counted and where it is today.'
        : 'Enter the target as a number.';
  const save = () =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.setGoal(props.workspaceId, {
        title: title.trim(),
        measure: m !== undefined ? m.measure : { kind: 'person', unit: { kind: 'count', noun: noun.trim() } },
        direction: m !== undefined ? m.suggest : up ? 'up_to' : 'down_to',
        target: amount(target),
        ...(by !== '' ? { by } : {}),
        ...(m === undefined ? { startsAt: amount(starts) } : {}),
      });
      if (!r.ok) return setProblem(r.problem);
      props.onSet();
    });
  return (
    <form
      className="goal goal-set"
      aria-label="Set a goal"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) save();
      }}
    >
      <Field label="What do you want to reach?" hint="In your own words. For example: overdue money under 2 lakh by March.">
        <TextField value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      <Field
        label="The number it is about"
        hint={
          list.length === 0 ? 'XO has no records here to measure yet, so you enter the number yourself.' : 'With where it stands today.'
        }
      >
        <Select
          value={pick}
          onChange={(e) => setChosen(e.target.value)}
          options={[
            ...list.map((x, i) => ({
              value: String(i),
              label: `${x.from.charAt(0).toUpperCase()}${x.from.slice(1)}: ${inUnit(x.value, x.unit)}`,
            })),
            { value: OWN, label: 'Something only you can read' },
          ]}
        />
      </Field>
      {m === undefined ? (
        <div className="goal-set-row">
          <Field label="What is counted">
            <TextField value={noun} maxLength={60} placeholder="stars, complaints, days" onChange={(e) => setNoun(e.target.value)} />
          </Field>
          <Field label="Where it is today">
            <TextField inputMode="decimal" value={starts} onChange={(e) => setStarts(e.target.value)} />
          </Field>
          <Field label="It should go">
            <Select
              value={up ? 'up' : 'down'}
              onChange={(e) => setUp(e.target.value === 'up')}
              options={[
                { value: 'up', label: 'up' },
                { value: 'down', label: 'down' },
              ]}
            />
          </Field>
        </div>
      ) : null}
      <div className="goal-set-row">
        <Field label={(m !== undefined ? m.suggest === 'up_to' : up) ? 'Up to' : 'Down to'}>
          <TextField inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
        </Field>
        <Field label="By" optional>
          <TextField type="date" value={by} onChange={(e) => setBy(e.target.value)} />
        </Field>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={ready ? undefined : missing}>
          Set this goal
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
