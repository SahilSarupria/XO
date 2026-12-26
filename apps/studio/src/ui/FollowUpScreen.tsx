import { useState } from 'react';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { FairTestView, OutlookView, TrustView, WayInput } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, EmptyState, Field, Select, StatusPill, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0104 and 0105 — how XO follows up: which of two ways brings in more money here, found by a fair test, and which reminders it
 * may send by itself, once enough of the ones a person approved were right.
 */
const days = (n: number) => (n === 1 ? '1 day' : `${formatNumber(n)} days`);
type Act = (fn: () => Promise<{ ok: true } | { ok: false; problem: ApiProblem }>, after: () => void) => void;

function useAct(): { act: Act; busy: boolean; problem: ApiProblem | undefined } {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return {
    busy,
    problem,
    act: (fn, after) =>
      void run(async () => {
        setProblem(undefined);
        const r = await fn();
        if (!r.ok) return setProblem(r.problem);
        after();
      }),
  };
}

export function FollowUpScreen(props: { workspaceId: string; canDecide: boolean; canEnd: boolean }) {
  return (
    <div className="goals">
      <FairTests {...props} />
      <Trust {...props} />
    </div>
  );
}

// ---- fair tests ----------------------------------------------------------------------------------------------------------------------

function FairTests(props: { workspaceId: string; canDecide: boolean }) {
  const { client } = useSession();
  const tests = useLoad(() => client.fairTests(props.workspaceId), [client, props.workspaceId]);
  const [starting, setStarting] = useState(false);
  const all = loadedValue(tests.state);
  const start = props.canDecide ? (
    <Button variant="primary" onClick={() => setStarting(true)}>
      Start a fair test
    </Button>
  ) : undefined;
  const order = { running: 0, finished: 1, stopped: 2 } as const;
  return (
    <section className="follow-part" aria-labelledby="tests-h">
      <div className="goals-head">
        <div className="follow-lede">
          <h2 id="tests-h" className="goal-title">
            Which way works better
          </h2>
          <p className="goals-lede">
            XO tries two ways of following up on alike cases, chosen by chance, and shows at the end which brought in more money.
          </p>
        </div>
        {all !== undefined && all.length > 0 && !starting ? start : null}
      </div>
      {starting ? (
        <StartTest
          workspaceId={props.workspaceId}
          taken={(all ?? []).filter((t) => t.status === 'running').map((t) => t.ledgerId)}
          onClose={() => setStarting(false)}
          onStarted={() => {
            setStarting(false);
            tests.reload();
          }}
        />
      ) : null}
      {tests.state.phase === 'error' ? <ProblemNotice problem={tests.state.problem} onRetry={tests.reload} /> : null}
      {tests.state.phase === 'loading' && all === undefined ? <Skeleton label="Loading fair tests" rows={2} /> : null}
      {all !== undefined && all.length === 0 && !starting ? (
        <EmptyState title="Nothing has been tested yet" action={start}>
          A good first test: reminders against no reminders. It shows how much money following up brings in at all.
        </EmptyState>
      ) : null}
      {[...(all ?? [])]
        .sort((a, b) => order[a.status] - order[b.status] || b.startedAt.localeCompare(a.startedAt))
        .map((t) => (
          <TestCard key={t.testId} {...props} test={t} onChanged={tests.reload} />
        ))}
    </section>
  );
}

const TEST_STATUS = {
  running: { label: 'Running', status: 'running' },
  finished: { label: 'Finished', status: 'done' },
  stopped: { label: 'Stopped', status: 'draft' },
} as const;

function TestCard(props: { workspaceId: string; canDecide: boolean; test: FairTestView; onChanged: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const [stopping, setStopping] = useState(false);
  const t = props.test;
  const r = t.result;
  const won = r !== null && r.verdict !== 'cannot_tell' ? t.ways[r.verdict] : undefined;
  return (
    <article className="goal" aria-labelledby={`test-${t.testId}`}>
      <div className="goal-top">
        <div>
          <h3 id={`test-${t.testId}`} className="goal-title follow-name">
            “{t.ways.a.name}” against “{t.ways.b.name}”
          </h3>
          <p className="goal-from">
            {t.ledgerName}, {formatNumber(t.of)} cases, each measured for {days(t.windowDays)}
          </p>
        </div>
        <StatusPill {...TEST_STATUS[t.status]} />
      </div>
      {t.progress !== null ? (
        <>
          <div className="goal-way">
            <div className="goal-track" aria-hidden="true">
              <span className="goal-done" style={{ width: `${(t.progress.measured / t.of) * 100}%` }} />
            </div>
            <div className="goal-ends">
              <span>
                {formatNumber(t.progress.joined)} of {formatNumber(t.of)} cases have joined
              </span>
              <span>{formatNumber(t.progress.measured)} measured</span>
            </div>
          </div>
          <p className="goal-words">
            {t.progress.lastDay !== null
              ? `The result comes a few days after ${formatDate(t.progress.lastDay)}.`
              : 'New cases join as they open.'}{' '}
            Which way is ahead is shown only at the end: a test read early is often read wrong.
          </p>
        </>
      ) : null}
      {t.status === 'stopped' ? (
        <p className="goal-words">Ended early{t.stoppedWhy !== null ? `: ${t.stoppedWhy}` : ''}. A test that is cut short has no result.</p>
      ) : null}
      {r !== null ? (
        <>
          {won !== undefined && r.extra.amount > 0 ? (
            <div>
              <p className="goal-now">{formatMoney(Math.round(r.extra.amount), t.currency)}</p>
              <p className="goal-from">
                more came in on those cases because of “{won.name}”. The true figure is likely between{' '}
                {formatMoney(Math.max(0, Math.round(r.extra.low)), t.currency)} and {formatMoney(Math.round(r.extra.high), t.currency)}.
              </p>
            </div>
          ) : null}
          <div>
            <p className="goals-sub">Paid within {days(t.windowDays)}</p>
            <ul className="follow-bars">
              {(['a', 'b'] as const).map((arm) => (
                <li key={arm} data-won={r.verdict === arm || undefined}>
                  <span className="follow-bar-name">{t.ways[arm].name}</span>
                  <span className="follow-bar" aria-hidden="true">
                    <span style={{ width: `${Math.round(r[arm] * 100)}%` }} />
                  </span>
                  <span className="goals-num">{Math.round(r[arm] * 100)}%</span>
                </li>
              ))}
            </ul>
          </div>
          <p className="goal-words">
            {won !== undefined
              ? `Chance alone would show a difference this large ${
                  r.chance < 0.01 ? 'less than once in 100 tests' : `about ${Math.round(r.chance * 100)} times in 100`
                }.`
              : r.inWords}
          </p>
          {r.offPlan > 0 ? (
            <p className="goal-from">
              {r.offPlan === 1 ? 'One case was' : `${formatNumber(r.offPlan)} cases were`} not followed up the way chance chose. They are
              counted all the same, so the result is not tilted.
            </p>
          ) : null}
        </>
      ) : null}
      {props.canDecide && t.status === 'running' ? (
        <div className="goal-acts">
          {stopping ? (
            <>
              <Button
                variant="danger"
                loading={busy}
                onClick={() => act(() => client.stopFairTest(props.workspaceId, t.testId), props.onChanged)}
              >
                Stop it with no result
              </Button>
              <Button variant="quiet" onClick={() => setStopping(false)}>
                Let it finish
              </Button>
            </>
          ) : (
            <Button variant="quiet" onClick={() => setStopping(true)}>
              Stop this test
            </Button>
          )}
        </div>
      ) : null}
      {t.adopted ? <p className="goal-from">“{won?.name}” is how this ledger follows up now.</p> : null}
      {props.canDecide && won !== undefined && won.nothing !== true && r!.verdict === 'b' && !t.adopted ? (
        <div className="goal-acts">
          <Button
            variant="primary"
            loading={busy}
            onClick={() => act(() => client.adoptFairTest(props.workspaceId, t.testId), props.onChanged)}
          >
            Use “{won.name}” from now on
          </Button>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </article>
  );
}

type Kind = 'nothing' | 'first' | 'again' | 'words';
const KINDS: readonly { value: Kind; label: string }[] = [
  { value: 'nothing', label: 'Sending no reminder' },
  { value: 'first', label: 'Waiting before the first reminder' },
  { value: 'again', label: 'Another gap between reminders' },
  { value: 'words', label: 'Other words' },
];
/** How long a test of a size takes to fill, and the smallest difference it could show. */
export function sizeWords(s: OutlookView['sizes'][number]): string {
  const when =
    s.monthsToFill === null
      ? 'not enough new cases to fill it'
      : s.monthsToFill === 0
        ? 'can start in full today'
        : `fills in about ${s.monthsToFill === 1 ? 'a month' : `${formatNumber(s.monthsToFill)} months`}`;
  return `${formatNumber(s.pairs * 2)} cases: ${when}`;
}
export function spotWords(canSpot: number): string {
  const p = Math.min(100, Math.round(canSpot * 100));
  return p >= 100
    ? 'A test this small shows only an all-or-nothing difference.'
    : `It would show a difference of ${p} points or more, for example 40% paid against ${Math.min(100, 40 + p)}%. A smaller one could go unseen.`;
}

function StartTest(props: { workspaceId: string; taken: readonly string[]; onClose: () => void; onStarted: () => void }) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const ledgers = useLoad(() => client.ledgerChoices(props.workspaceId), [client, props.workspaceId]);
  const choices = loadedValue(ledgers.state) ?? [];
  const [chosen, setChosen] = useState<string | undefined>();
  // One test at a time on a ledger, so a free one is offered first.
  const ledgerId = chosen ?? (choices.find((l) => !props.taken.includes(l.ledgerId)) ?? choices[0])?.ledgerId;
  const [windowDays, setWindow] = useState(14);
  const outlook = useLoad(
    () =>
      ledgerId === undefined
        ? Promise.resolve({ ok: true as const, value: undefined })
        : client.fairTestOutlook(props.workspaceId, ledgerId, windowDays),
    [client, props.workspaceId, ledgerId, windowDays],
  );
  const look = loadedValue(outlook.state);
  const [kind, setKind] = useState<Kind>('nothing');
  const [gap, setGap] = useState('7');
  const [subject, setSubject] = useState('');
  const [words, setWords] = useState('');
  const [size, setSize] = useState<number | undefined>();
  // The largest that can start in full today, or else the smallest.
  const pairs = size ?? look?.sizes.filter((s) => s.monthsToFill === 0).at(-1)?.pairs ?? look?.sizes[0]?.pairs;
  const shown = look?.sizes.find((s) => s.pairs === pairs);
  const n = Number(gap);
  const other: WayInput | undefined =
    kind === 'nothing'
      ? { name: 'No reminder', nothing: true }
      : kind === 'words'
        ? subject.trim() !== '' && words.trim() !== ''
          ? { name: 'Other words', subject: subject.trim(), body: words.trim() }
          : undefined
        : gap.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= 60
          ? kind === 'first'
            ? { name: `First reminder after ${days(n)}`, firstAfterDays: n }
            : { name: `Again after ${days(n)}`, rechaseAfterDays: n }
          : undefined;
  const missing =
    ledgerId === undefined
      ? 'There is no ledger to test on.'
      : look?.running === true
        ? 'A test is running on this ledger already.'
        : other === undefined
          ? kind === 'words'
            ? 'Write the subject and the message.'
            : 'Enter a number of days from 1 to 60.'
          : pairs === undefined
            ? 'XO is working out what a test here could show.'
            : undefined;
  return (
    <form
      className="goal goal-set"
      aria-label="Start a fair test"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined) return;
        act(
          () =>
            client.startFairTest(props.workspaceId, {
              ledgerId: ledgerId!,
              pairs: pairs!,
              windowDays,
              a: { name: 'The way it is done now' },
              b: other!,
            }),
          props.onStarted,
        );
      }}
    >
      <div className="goal-set-row">
        {choices.length > 1 ? (
          <Field label="Ledger">
            <Select
              value={ledgerId ?? ''}
              onChange={(e) => {
                setChosen(e.target.value);
                setSize(undefined);
              }}
              options={choices.map((l) => ({ value: l.ledgerId, label: l.name }))}
            />
          </Field>
        ) : null}
        <Field label="Compare how it is done now with">
          <Select value={kind} onChange={(e) => setKind(e.target.value as Kind)} options={KINDS} />
        </Field>
        {kind === 'first' || kind === 'again' ? (
          <Field label={kind === 'first' ? 'Days to wait' : 'Days between reminders'}>
            <TextField inputMode="numeric" value={gap} onChange={(e) => setGap(e.target.value)} />
          </Field>
        ) : null}
      </div>
      {kind === 'words' ? (
        <>
          <Field label="Subject">
            <TextField
              value={subject}
              maxLength={200}
              placeholder="{party}: {count} payments due"
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
          <Field label="Message" hint="XO fills in {party}, {count}, {total}, {items} and {case}.">
            <TextArea rows={5} maxLength={5000} value={words} onChange={(e) => setWords(e.target.value)} />
          </Field>
        </>
      ) : null}
      {outlook.state.phase === 'error' ? <ProblemNotice problem={outlook.state.problem} onRetry={outlook.reload} /> : null}
      {look !== undefined && shown !== undefined ? (
        <div className="goal-set-row">
          <Field label="How long to measure each case">
            <Select
              value={String(windowDays)}
              onChange={(e) => setWindow(Number(e.target.value))}
              options={[7, 14, 30].map((d) => ({ value: String(d), label: days(d) }))}
            />
          </Field>
          <Field label="How many cases" hint={spotWords(shown.canSpot)}>
            <Select
              value={String(pairs)}
              onChange={(e) => setSize(Number(e.target.value))}
              options={look.sizes.map((s) => ({ value: String(s.pairs), label: sizeWords(s) }))}
            />
          </Field>
        </div>
      ) : null}
      {kind === 'nothing' ? (
        <p className="goal-words">
          Half of these companies will get no reminder for {days(windowDays)}. That is the price of knowing what a reminder is worth.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          Start the test
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// ---- earned trust ----------------------------------------------------------------------------------------------------------------------

function Trust(props: { workspaceId: string; canDecide: boolean; canEnd: boolean }) {
  const { client } = useSession();
  const trust = useLoad(() => client.earnedTrust(props.workspaceId), [client, props.workspaceId]);
  const v = loadedValue(trust.state);
  const past = (v?.permissions ?? []).filter((p) => p.state !== 'on');
  return (
    <section className="follow-part" aria-labelledby="trust-h">
      <div className="follow-lede">
        <h2 id="trust-h" className="goal-title">
          What XO may send by itself
        </h2>
        <p className="goals-lede">
          After {v?.needed ?? 20} approved reminders in a row with nothing wrong, XO asks to send the same kind without you. One mistake and
          it goes back to asking.
        </p>
      </div>
      {trust.state.phase === 'error' ? <ProblemNotice problem={trust.state.problem} onRetry={trust.reload} /> : null}
      {v === undefined && trust.state.phase === 'loading' ? <Skeleton label="Loading what XO may send" rows={2} /> : null}
      {v !== undefined && v.ledgers.length === 0 ? (
        <EmptyState title="No reminder has been approved yet">
          The record starts with the first reminder a person approves and XO sends.
        </EmptyState>
      ) : null}
      {v?.ledgers.map((l) => (
        <TrustCard key={l.ledgerId} {...props} trust={v} ledger={l} onChanged={trust.reload} />
      ))}
      {past.length > 0 ? (
        <section aria-labelledby="trust-past">
          <h3 id="trust-past" className="goals-sub">
            Permissions that have ended
          </h3>
          <ul className="goals-past">
            {past.map((p) => (
              <li key={p.permissionId}>
                <span className="goals-past-title">
                  {v!.ledgers.find((l) => l.ledgerId === p.ledgerId)?.name ?? 'A ledger'}, given {formatDate(p.at)}
                </span>
                <span className="goal-from">
                  {p.used === 1 ? '1 reminder sent' : `${formatNumber(p.used)} reminders sent`}.{' '}
                  {p.ended !== null ? `Ended ${formatDate(p.ended.at)}: ${p.ended.why}` : `Its last day was ${formatDate(p.terms.until)}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}

function TrustCard(props: {
  workspaceId: string;
  canDecide: boolean;
  canEnd: boolean;
  trust: TrustView;
  ledger: TrustView['ledgers'][number];
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { act, busy, problem } = useAct();
  const l = props.ledger;
  const on = props.trust.permissions.find((p) => p.permissionId === l.permissionId && p.state === 'on');
  const [amount, setAmount] = useState<string | undefined>();
  const [aDay, setADay] = useState<string | undefined>();
  const [see, setSee] = useState<string | undefined>();
  const max = l.offer?.maxAmount ?? 0;
  const typed = amount === undefined ? max : Number(amount.replace(/[,\s₹$€£]/g, ''));
  const perDay = aDay === undefined ? (l.offer?.maxADay ?? 1) : Number(aDay);
  const wrong = !l.sendingOn
    ? 'Sending is switched off for this ledger. Turn it on first, in its workflow.'
    : !Number.isFinite(typed) || typed <= 0 || typed > max
      ? `The largest you have approved is ${formatMoney(max, l.currency)}.`
      : !Number.isInteger(perDay) || perDay < 1 || perDay > (l.offer?.maxADay ?? 1)
        ? `The most you have approved in a day is ${formatNumber(l.offer?.maxADay ?? 1)}.`
        : undefined;
  const terms = on?.terms;
  return (
    <article className="goal" aria-labelledby={`trust-${l.ledgerId}`}>
      <div className="goal-top">
        <h3 id={`trust-${l.ledgerId}`} className="goal-title follow-name">
          {l.name}
        </h3>
        <StatusPill
          {...(on !== undefined
            ? { status: 'running' as const, label: 'XO sends these' }
            : l.offer !== null
              ? { status: 'waiting' as const, label: 'XO is asking' }
              : { status: 'draft' as const, label: 'You approve each one' })}
        />
      </div>
      <div className="goal-way">
        <div className="goal-track" aria-hidden="true">
          <span className="goal-done" style={{ width: `${Math.min(1, l.inARow / props.trust.needed) * 100}%` }} />
        </div>
        <div className="goal-ends">
          <span>
            <span className="goals-num">{formatNumber(l.inARow)}</span> right in a row
          </span>
          <span>{l.toGo > 0 ? `${formatNumber(l.toGo)} more before XO may ask` : `${formatNumber(props.trust.needed)} were needed`}</span>
        </div>
      </div>
      {l.lastMistake !== null ? (
        <p className="goal-from">
          Last one that was wrong, {formatDate(l.lastMistake.at)}: {l.lastMistake.why}
        </p>
      ) : null}
      {terms !== undefined ? (
        <>
          <p className="goal-words">
            XO sends reminders by itself to{' '}
            {terms.parties.length === 1 ? terms.parties[0] : `${formatNumber(terms.parties.length)} companies`}, up to{' '}
            {formatMoney(terms.maxAmount, l.currency)} each and {formatNumber(terms.maxADay)} a day, until {formatDate(terms.until)}. One in{' '}
            {formatNumber(terms.oneIn)}, picked by chance, still comes to you first.{' '}
            {on!.used === 0
              ? 'None has gone yet.'
              : on!.used === 1
                ? 'One has gone so far.'
                : `${formatNumber(on!.used)} have gone so far.`}
          </p>
          {props.canEnd ? (
            <div className="goal-acts">
              <Button
                variant="secondary"
                loading={busy}
                onClick={() => act(() => client.endTrust(props.workspaceId, on!.permissionId), props.onChanged)}
              >
                Take it back
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
      {on === undefined && l.offer !== null && props.canDecide ? (
        <form
          className="goal-set follow-give"
          aria-label={`Let XO send reminders for ${l.name}`}
          onSubmit={(e) => {
            e.preventDefault();
            if (wrong !== undefined) return;
            act(
              () =>
                client.giveTrust(props.workspaceId, {
                  ledgerId: l.ledgerId,
                  maxAmount: typed,
                  maxADay: perDay,
                  oneIn: see === undefined ? l.offer!.oneIn : Number(see),
                }),
              props.onChanged,
            );
          }}
        >
          <p className="goal-words">
            It would write only to {l.offer.parties.length === 1 ? 'the company' : `the ${formatNumber(l.offer.parties.length)} companies`}{' '}
            you have approved reminders to: {l.offer.parties.slice(0, 6).join(', ')}
            {l.offer.parties.length > 6 ? ` and ${formatNumber(l.offer.parties.length - 6)} more` : ''}. From 9 to 6, Monday to Saturday,
            for up to {formatNumber(props.trust.maxDays)} days.
          </p>
          <div className="goal-set-row">
            <Field label="Largest amount">
              <TextField inputMode="decimal" value={amount ?? String(max)} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="Most in a day">
              <TextField inputMode="numeric" value={aDay ?? String(l.offer.maxADay)} onChange={(e) => setADay(e.target.value)} />
            </Field>
            <Field label="Still shown to you first">
              <Select
                value={see ?? String(l.offer.oneIn)}
                onChange={(e) => setSee(e.target.value)}
                options={[2, 5, 10].map((x) => ({ value: String(x), label: `1 in ${x}, by chance` }))}
              />
            </Field>
          </div>
          <div className="goal-acts">
            <Button type="submit" variant="primary" loading={busy} disabledReason={wrong}>
              Let XO send these
            </Button>
          </div>
        </form>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </article>
  );
}
