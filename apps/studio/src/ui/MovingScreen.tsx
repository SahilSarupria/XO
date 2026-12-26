import { useState } from 'react';
import {
  count,
  decideInWords,
  DONE_IN,
  nextInWords,
  OFTEN,
  paidInWords,
  pieceInWords,
  stateOfPiece,
  wouldLose,
} from '../domain/finished-words';
import { formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import {
  HOW_OFTEN,
  type DoneIn,
  type HowOften,
  type MovingPieceView,
  type MovingPlanView,
  type MovingView,
} from '../platform/wire-finished';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Button, ConfirmButton, Disclosure, EmptyState, Field, Select, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0128 — moving over, one piece of work at a time: which is next and why, where each stands, and what would be lost if a subscription
 * ended today. XO signs in to nobody's account and cancels nothing.
 */
interface Shared {
  readonly workspaceId: string;
  readonly canWrite: boolean;
  /** Sets up a workflow from these words. */
  readonly onGoal: (goal: string) => void;
  readonly onCompare: (workflowId: string) => void;
  readonly onSides: () => void;
}
type Act = (fn: () => Promise<Result<MovingView>>, then?: () => void) => void;
/** What a workflow is set up from: the person's own words, and how often. */
const goalOf = (p: MovingPieceView) =>
  `${p.words.replace(/[.\s]+$/, '')}.${p.every !== null && p.every !== 'now_and_then' ? ` Do this ${OFTEN[p.every]}.` : ''}`;

export function MovingScreen(props: Shared & { onBring: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.moving(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<MovingView | undefined>();
  const [adding, setAdding] = useState(false);
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const v = now ?? loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at the list" rows={4} />
    );
  const act: Act = (fn, then) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      setNow(r.value);
      then?.();
    });
  const next = v.pieces.find((p) => p.pieceId === v.next);
  const rest = v.pieces.filter((p) => p.pieceId !== v.next);
  const open = rest.filter((p) => p.state === 'there' || p.state === 'set_up' || p.state === 'compared');
  const here = rest.filter((p) => p.state === 'here');
  const gone = rest.filter((p) => p.state === 'let_go');
  const stays = rest.filter((p) => p.state === 'stays');
  const over = here.length + gone.length;
  const each = { ...props, act, busy };
  const group = (title: string, of: readonly MovingPieceView[]) =>
    of.length === 0 ? null : (
      <section className="goal" aria-label={title}>
        <h2 className="goal-title follow-name">{title}</h2>
        <ul className="goal-holds">
          {of.map((p) => (
            <Piece key={p.pieceId} {...each} of={p} />
          ))}
        </ul>
      </section>
    );
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          {v.pieces.length === 0
            ? 'Leaving an assistant is hard because so much is done in it. Write that work down, and move it one piece at a time, each when you trust it here.'
            : standing(over, v.pieces.length - stays.length)}
        </p>
        {props.canWrite && v.pieces.length > 0 && !adding ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Add work
          </Button>
        ) : null}
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {adding ? <AddWork {...each} onClose={() => setAdding(false)} /> : null}
      {v.pieces.length === 0 && !adding ? (
        <EmptyState
          title="Nothing is on the list yet"
          action={
            props.canWrite ? (
              <div className="goal-acts">
                <Button variant="primary" onClick={props.onBring}>
                  Find it in a download
                </Button>
                <Button variant="secondary" onClick={() => setAdding(true)}>
                  Write it down
                </Button>
              </div>
            ) : undefined
          }
        >
          A download from Claude or ChatGPT shows what you ask for again and again. It is read in your browser, and your chats are never
          sent.
        </EmptyState>
      ) : null}
      {next !== undefined ? (
        <section className="goal goal-set" aria-label="Move this next">
          <h2 className="goal-title follow-name">Move this next</h2>
          <p className="goal-words">
            <strong>{next.words}</strong>
          </p>
          <p className="goal-words">{nextInWords(next)}</p>
          <p className="sides-meta">
            {next.state === 'there' ? `${pieceInWords(next)}. ` : ''}
            {next.mine ? 'Your work.' : `The work of ${calledInWords(next.person)}.`}
          </p>
          <div className="goal-acts">
            <Go {...each} of={next} first />
          </div>
          <More {...each} of={next} />
        </section>
      ) : v.pieces.length > 0 ? (
        <section className="goal goal-set" aria-label="Nothing is left to move">
          <h2 className="goal-title follow-name">Nothing is left to move</h2>
          <p className="goal-words">All the work on this list is done here, or stays where it is because somebody said so.</p>
        </section>
      ) : null}
      <Plans {...each} of={v} />
      {group('Still to move', open)}
      {group('Done here now', here)}
      {group('Moved', gone)}
      {group('Stays where it is', stays)}
    </div>
  );
}

function standing(over: number, all: number): string {
  if (all === 0) return 'All the work on this list stays where it is.';
  if (over === all)
    return all === 1
      ? 'The one piece of work on this list is done here now.'
      : `All ${formatNumber(all)} pieces of work are done here now.`;
  if (over === 0) return `${count(all, 'One piece of work is', 'pieces of work are')} still to move.`;
  return `${count(over, 'One', '').trim()} of ${formatNumber(all)} pieces of work ${over === 1 ? 'is' : 'are'} done here now.`;
}
type Each = Shared & { of: MovingPieceView; act: Act; busy: boolean };
/** The one thing to do with it now. */
function Go(props: Each & { first?: boolean }) {
  const p = props.of;
  const look = {
    variant: props.first === true ? ('primary' as const) : ('secondary' as const),
    ...(props.first === true ? {} : { size: 'sm' as const }),
  };
  if (!props.canWrite) return null;
  if (p.state === 'there')
    return (
      <Button {...look} onClick={() => props.onGoal(goalOf(p))}>
        Let XO do it
      </Button>
    );
  if (p.state === 'compared')
    return (
      <Button {...look} onClick={props.onSides}>
        See how it does
      </Button>
    );
  if ((p.state === 'set_up' || p.state === 'here') && p.workflow !== null)
    return (
      <Button {...look} onClick={() => props.onCompare(p.workflow!.workflowId)}>
        Compare the two
      </Button>
    );
  return null;
}
function Piece(props: Each) {
  const p = props.of;
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{p.words}</strong>
          {p.mine ? null : <span>{calledInWords(p.person)}</span>}
        </p>
        <p className="goal-hold-why">{stateOfPiece(p)}</p>
        <More {...props} />
      </div>
      <Go {...props} />
    </li>
  );
}
function More(props: Each) {
  const { client } = useSession();
  const { of: p, act, busy } = props;
  const [why, setWhy] = useState('');
  const [minutes, setMinutes] = useState(p.minutes === null ? '' : String(p.minutes));
  const [every, setEvery] = useState<HowOften>(p.every ?? 'now_and_then');
  if (!props.canWrite) return null;
  const change = (c: Parameters<typeof client.changeMovingPiece>[2]) =>
    act(() => client.changeMovingPiece(props.workspaceId, p.pieceId, c));
  const m = Number(minutes);
  return (
    <Disclosure summary="Change it">
      <div className="mv-more">
        {p.workflow?.guessed === true ? (
          <Button variant="quiet" size="sm" loading={busy} onClick={() => change({ not: p.workflow!.workflowId })}>
            “{p.workflow.name}” is something else
          </Button>
        ) : null}
        {p.state === 'stays' ? (
          <Button variant="secondary" size="sm" loading={busy} onClick={() => change({ stays: null })}>
            Put it back among the work to move
          </Button>
        ) : p.state === 'let_go' ? (
          <Button variant="secondary" size="sm" loading={busy} onClick={() => change({ letGo: false })}>
            It is still done there
          </Button>
        ) : (
          <>
            <div className="goal-set-row">
              <Field label="How often">
                <Select
                  value={every}
                  onChange={(e) => setEvery(e.target.value as HowOften)}
                  options={HOW_OFTEN.map((x) => ({ value: x, label: `${OFTEN[x].charAt(0).toUpperCase()}${OFTEN[x].slice(1)}` }))}
                />
              </Field>
              <Field label="Minutes each time" optional>
                <TextField inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              </Field>
              <Button
                variant="secondary"
                loading={busy}
                disabledReason={minutes !== '' && !(Number.isInteger(m) && m >= 1 && m <= 6000) ? 'Write whole minutes.' : undefined}
                onClick={() => change({ every, minutes: minutes === '' ? null : m })}
              >
                Save
              </Button>
            </div>
            <div className="goal-set-row">
              <Field label="It stays there, because" optional>
                <TextField value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} />
              </Field>
              <Button variant="secondary" loading={busy} onClick={() => change({ stays: why.trim() === '' ? {} : { why: why.trim() } })}>
                It stays
              </Button>
            </div>
            <Button variant="quiet" size="sm" loading={busy} onClick={() => change({ letGo: true })}>
              Nobody does it there any more
            </Button>
          </>
        )}
        <ConfirmButton
          variant="quiet"
          size="sm"
          consequence="It comes off this list. The work itself, and any workflow for it, are not touched."
          confirmLabel="Take it off"
          onConfirm={() => act(() => client.takeOffMovingList(props.workspaceId, p.pieceId))}
        >
          Take it off the list
        </ConfirmButton>
      </div>
    </Disclosure>
  );
}
const WHERE: readonly DoneIn[] = ['claude', 'chatgpt', 'other', 'hand'];
const whereLabel = (w: DoneIn) => (w === 'other' ? 'Another assistant or program' : w === 'hand' ? 'By hand' : DONE_IN[w]);
function AddWork(props: Shared & { act: Act; busy: boolean; onClose: () => void }) {
  const { client } = useSession();
  const [words, setWords] = useState('');
  const [where, setWhere] = useState<DoneIn>('claude');
  const [app, setApp] = useState('');
  const [every, setEvery] = useState<HowOften>('week');
  const [minutes, setMinutes] = useState('');
  const m = Number(minutes);
  const wrong =
    words.trim() === ''
      ? 'Say what the work is first.'
      : where === 'other' && app.trim() === ''
        ? 'Say what it is done in.'
        : minutes !== '' && !(Number.isInteger(m) && m >= 1 && m <= 6000)
          ? 'Write whole minutes.'
          : undefined;
  return (
    <section className="goal goal-set" aria-label="Add work">
      <div className="goal-top">
        <h2 className="goal-title follow-name">Add work</h2>
        <Button variant="quiet" size="sm" onClick={props.onClose}>
          Close
        </Button>
      </div>
      <Field label="What the work is" hint="As you would ask for it, for example: write the weekly summary from the orders sheet.">
        <TextField value={words} maxLength={300} onChange={(e) => setWords(e.target.value)} />
      </Field>
      <div className="goal-set-row">
        <Field label="Where it is done today">
          <Select
            value={where}
            onChange={(e) => setWhere(e.target.value as DoneIn)}
            options={WHERE.map((w) => ({ value: w, label: whereLabel(w) }))}
          />
        </Field>
        {where === 'other' ? (
          <Field label="Its name">
            <TextField value={app} maxLength={80} onChange={(e) => setApp(e.target.value)} />
          </Field>
        ) : null}
        <Field label="How often">
          <Select
            value={every}
            onChange={(e) => setEvery(e.target.value as HowOften)}
            options={HOW_OFTEN.map((x) => ({ value: x, label: `${OFTEN[x].charAt(0).toUpperCase()}${OFTEN[x].slice(1)}` }))}
          />
        </Field>
        <Field label="Minutes each time" optional>
          <TextField inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
      </div>
      <div className="goal-acts">
        <Button
          variant="primary"
          loading={props.busy}
          disabledReason={wrong}
          onClick={() =>
            props.act(
              () =>
                client.putOnMovingList(props.workspaceId, [
                  {
                    words: words.trim(),
                    where,
                    every,
                    ...(where === 'other' ? { app: app.trim() } : {}),
                    ...(minutes !== '' ? { minutes: m } : {}),
                  },
                ]),
              () => {
                setWords('');
                setMinutes('');
              },
            )
          }
        >
          Put it on the list
        </Button>
      </div>
      <p className="sides-meta">Your minutes are only for putting the list in order. Nobody is measured by them.</p>
    </section>
  );
}

/** What is paid for, by when to decide, and what would be lost. */
function Plans(props: Shared & { of: MovingView; act: Act; busy: boolean }) {
  const { of: v } = props;
  const [edit, setEdit] = useState<string | undefined>();
  if (v.plans.length === 0 && !v.mayPlan) return null;
  if (v.plans.length === 0 && v.pieces.length === 0) return null;
  return (
    <section className="goal" aria-label="What you pay for">
      <h2 className="goal-title follow-name">What you pay for</h2>
      {v.plans.length === 0 && edit === undefined ? (
        <p className="goal-words">
          Write down when a subscription renews. XO tells you in time what is still done there, and what would be lost without it.
        </p>
      ) : null}
      {v.plans.length > 0 ? (
        <ul className="goal-holds">
          {v.plans.map((p) =>
            edit === p.planId ? (
              <li key={p.planId}>
                <PlanForm {...props} was={p} onClose={() => setEdit(undefined)} />
              </li>
            ) : (
              <PlanRow key={p.planId} {...props} plan={p} may={v.mayPlan} any={v.pieces.length > 0} onEdit={() => setEdit(p.planId)} />
            ),
          )}
        </ul>
      ) : null}
      {v.mayPlan ? (
        edit === 'new' ? (
          <PlanForm {...props} onClose={() => setEdit(undefined)} />
        ) : (
          <div className="goal-acts">
            <Button variant="secondary" onClick={() => setEdit('new')}>
              Add a subscription
            </Button>
          </div>
        )
      ) : null}
    </section>
  );
}
function PlanRow(props: Shared & { plan: MovingPlanView; may: boolean; any: boolean; act: Act; onEdit: () => void }) {
  const { client } = useSession();
  const p = props.plan;
  const lose = wouldLose(p);
  const paid = paidInWords(p);
  return (
    <li>
      <div className="goal-hold-text">
        <p className="goal-hold-what">
          <strong>{p.name}</strong>
          {paid !== '' ? <span>{paid}</span> : null}
        </p>
        <p className="goal-words" data-soon={p.soon || undefined}>
          {decideInWords(p)}.
        </p>
        {lose.length > 0 ? (
          <>
            <p className="goal-words">If it ended today:</p>
            <ul className="due-plain">
              {lose.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="goal-words">
            {props.any || p.counted > 0 ? 'Nothing on this list is done there any more.' : 'XO does not know yet what is done there.'}
          </p>
        )}
        {p.where !== 'other' ? (
          <p className="sides-meta">
            {p.counted === 0
              ? 'Nobody has brought a download yet, so XO cannot say what is only there.'
              : `Counted in the ${p.counted === 1 ? 'download of one person' : `downloads of ${formatNumber(p.counted)} people`}. What others have there is not known.`}
          </p>
        ) : null}
        {p.stays > 0 ? (
          <p className="sides-meta">{count(p.stays, 'One piece of work stays', 'pieces of work stay')} there, because somebody said so.</p>
        ) : null}
      </div>
      {props.may ? (
        <div className="goal-acts">
          <Button variant="quiet" size="sm" onClick={props.onEdit}>
            Change it
          </Button>
          <ConfirmButton
            variant="quiet"
            size="sm"
            consequence="It comes off this list. XO does not cancel it: that is done where you pay for it."
            confirmLabel="Take it off"
            onConfirm={() => props.act(() => client.endPlan(props.workspaceId, p.planId))}
          >
            It has ended
          </ConfirmButton>
        </div>
      ) : null}
    </li>
  );
}
const PLAN_NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', other: '' } as const;
function PlanForm(props: Shared & { was?: MovingPlanView; act: Act; busy: boolean; onClose: () => void }) {
  const { client } = useSession();
  const w = props.was;
  const [where, setWhere] = useState<MovingPlanView['where']>(w?.where ?? 'claude');
  const [name, setName] = useState(w?.name ?? 'Claude');
  const [renews, setRenews] = useState(w?.renews ?? '');
  const [every, setEvery] = useState<'month' | 'year'>(w?.every ?? 'year');
  const [notice, setNotice] = useState(String(w?.notice ?? 0));
  const [seats, setSeats] = useState(w?.seats === null || w === undefined ? '' : String(w.seats));
  const [amount, setAmount] = useState(w?.price === null || w === undefined ? '' : String(w.price.amount));
  const [currency, setCurrency] = useState(w?.price?.currency ?? 'USD');
  const n = Number(notice);
  const s = Number(seats);
  const a = Number(amount.replace(/,/g, ''));
  const wrong =
    name.trim() === ''
      ? 'Say what it is called.'
      : renews === ''
        ? 'Say when it renews.'
        : !(Number.isInteger(n) && n >= 0 && n <= 365)
          ? 'Write the days as a whole number.'
          : seats !== '' && !(Number.isInteger(s) && s >= 1)
            ? 'Write the seats as a whole number.'
            : amount !== '' && !(Number.isFinite(a) && a >= 0)
              ? 'Write what is paid as a number.'
              : !/^[A-Z]{3}$/.test(currency)
                ? 'Write the currency in three letters.'
                : undefined;
  return (
    <div className="mv-plan">
      <div className="goal-set-row">
        <Field label="Which">
          <Select
            value={where}
            onChange={(e) => {
              const x = e.target.value as MovingPlanView['where'];
              setWhere(x);
              if (name === '' || Object.values(PLAN_NAMES).includes(name as never)) setName(PLAN_NAMES[x]);
            }}
            options={[
              { value: 'claude', label: 'Claude' },
              { value: 'chatgpt', label: 'ChatGPT' },
              { value: 'other', label: 'Another' },
            ]}
          />
        </Field>
        <Field label="What it is called">
          <TextField value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <div className="goal-set-row">
        <Field label="It renews on">
          <TextField type="date" value={renews} onChange={(e) => setRenews(e.target.value)} />
        </Field>
        <Field label="Paid">
          <Select
            value={every}
            onChange={(e) => setEvery(e.target.value as 'month' | 'year')}
            options={[
              { value: 'year', label: 'Once a year' },
              { value: 'month', label: 'Every month' },
            ]}
          />
        </Field>
        <Field label="Days before that to say so" hint="As your contract says. 0 where it says nothing.">
          <TextField inputMode="numeric" value={notice} onChange={(e) => setNotice(e.target.value)} />
        </Field>
      </div>
      <div className="goal-set-row">
        <Field label="Seats" optional>
          <TextField inputMode="numeric" value={seats} onChange={(e) => setSeats(e.target.value)} />
        </Field>
        <Field label={every === 'year' ? 'Paid each year, for all' : 'Paid each month, for all'} optional>
          <TextField inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Currency">
          <TextField value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value.toUpperCase())} />
        </Field>
      </div>
      <div className="goal-acts">
        <Button
          variant="primary"
          loading={props.busy}
          disabledReason={wrong}
          onClick={() =>
            props.act(
              () =>
                client.keepPlan(
                  props.workspaceId,
                  {
                    where,
                    name: name.trim(),
                    renews,
                    every,
                    notice: n,
                    ...(seats !== '' ? { seats: s } : {}),
                    ...(amount !== '' ? { price: { amount: a, currency } } : {}),
                  },
                  w?.planId,
                ),
              props.onClose,
            )
          }
        >
          Save
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
