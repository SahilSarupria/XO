import { useState } from 'react';
import { formatDate, formatDateTime, formatNumber } from '../domain/locale';
import {
  comparedInWords,
  groupTitle,
  hardlyTheSame,
  notComparedInWords,
  OTHER,
  standingInWords,
  STATE,
  theirResult,
  thenInWords,
} from '../domain/side-words';
import type { ApiProblem, Result } from '../platform/client';
import type { DifferenceView, RightView, SidesView, SideView, TimeView, TodayWith } from '../platform/wire-side';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import {
  Banner,
  Button,
  Checkbox,
  ConfirmButton,
  Disclosure,
  EmptyState,
  Field,
  FileDrop,
  RadioGroup,
  Select,
  TextArea,
  TextField,
} from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0124 — XO's result next to the one people get today. Only what differs is shown; a person says who was right, and a person lets XO
 * take over. Neither result is kept.
 */
interface Shared {
  readonly workspaceId: string;
  readonly canAct: boolean;
}
export function SideBySideScreen(
  props: Shared & {
    /** Begins with this workflow, chosen on another page. */
    start?: string | undefined;
    onStarted?: () => void;
    onWork: () => void;
    onAssistant: () => void;
  },
) {
  const { client } = useSession();
  const got = useLoad(() => client.sides(props.workspaceId), [client, props.workspaceId]);
  const [open, setOpen] = useState<string | undefined>();
  const [starting, setStarting] = useState<string | undefined>(props.start);
  const v = loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at what is being compared" rows={4} />
    );
  const going = v.sides.filter((s) => s.ended === null);
  const ended = v.sides.filter((s) => s.ended !== null);
  const already = going.find((s) => s.workflowId === starting);
  const showing = open ?? already?.sideId ?? (going.length === 1 && starting === undefined ? going[0]!.sideId : undefined);
  const begun = (id: string) => {
    setStarting(undefined);
    props.onStarted?.();
    setOpen(id);
    got.reload();
  };
  if (showing !== undefined && v.sides.some((s) => s.sideId === showing))
    return (
      <One
        key={showing}
        {...props}
        sideId={showing}
        {...(v.sides.length > 1 || v.could.length > 0
          ? {
              onBack: () => {
                setOpen('');
                setStarting(undefined);
                props.onStarted?.();
                got.reload();
              },
            }
          : {})}
      />
    );
  const nothing = v.sides.length + v.could.length === 0;
  return (
    <div className="goals">
      <p className="goals-lede">
        Not sure yet whether XO gets it right? Go on as you do now. XO does the same work beside you, sends nothing, and shows you only what
        differs. You let it take over once it has been right often enough.
      </p>
      {nothing ? (
        <EmptyState
          title="There is no work to compare yet"
          action={
            <Button variant="primary" onClick={props.onWork}>
              Set up a workflow
            </Button>
          }
        >
          Set up the work you do today in your own words. Then compare the two here.
        </EmptyState>
      ) : null}
      {going.length > 0 ? (
        <section className="goal" aria-label="Side by side now">
          <h2 className="goal-title follow-name">Side by side now</h2>
          <ul className="goal-holds">
            {going.map((s, i) => (
              <li key={s.sideId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{s.name ?? 'A workflow that is not here any more'}</strong>
                  </p>
                  <Dots of={s} />
                  <p className="goal-words">{standingInWords(s)}</p>
                </div>
                <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => setOpen(s.sideId)}>
                  {s.ready ? 'Decide' : s.toSay > 0 ? 'Say who was right' : 'Open'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {v.could.length > 0 ? <Could {...props} of={v.could} start={starting} onBegun={begun} first={going.length === 0} /> : null}
      {ended.length > 0 ? (
        <section className="goal" aria-label="Decided">
          <h2 className="goal-title follow-name">Decided</h2>
          <ul className="goals-past">
            {ended.map((s) => (
              <li key={s.sideId}>
                <div className="goal-hold-text">
                  <p className="goals-past-title">{s.name ?? 'A workflow that is not here any more'}</p>
                  <p className="sides-meta">{endedInWords(s)}</p>
                </div>
                <Button variant="quiet" size="sm" onClick={() => setOpen(s.sideId)}>
                  Look
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
const endedInWords = (s: SideView): string => {
  const e = s.ended!;
  const by = `${calledInWords(e.by)} on ${formatDate(e.at)}`;
  return e.how === 'stopped'
    ? `Stopped by ${by}.`
    : `XO took over, let by ${by}, after being right ${e.inARow === 1 ? 'once' : `${formatNumber(e.inARow)} times in a row`}${e.early ? `. ${formatNumber(s.need)} had been asked for` : ''}.`;
};
/** How far it is: one mark for each time that is asked for. */
function Dots(props: { of: Pick<SideView, 'inARow' | 'need'> }) {
  const { inARow, need } = props.of;
  return (
    <span className="sbs-dots" aria-hidden="true">
      {Array.from({ length: need }, (_, i) => (
        <i key={i} data-on={i < inARow || undefined} />
      ))}
    </span>
  );
}
const WITH: readonly { value: TodayWith; label: string }[] = [
  { value: 'claude', label: 'With Claude' },
  { value: 'chatgpt', label: 'With ChatGPT' },
  { value: 'other', label: 'With another assistant' },
  { value: 'hand', label: 'By hand' },
];
function Could(props: Shared & { of: SidesView['could']; start: string | undefined; first: boolean; onBegun: (sideId: string) => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [chosen, setChosen] = useState<string | undefined>(props.of.some((c) => c.workflowId === props.start) ? props.start : undefined);
  const [today, setToday] = useState<TodayWith>('claude');
  const [need, setNeed] = useState('3');
  const c = props.of.find((x) => x.workflowId === chosen);
  const [holds, setHolds] = useState<boolean | undefined>();
  const begin = () =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.beginSide(props.workspaceId, {
        workflowId: c!.workflowId,
        today,
        need: Number(need),
        holds: holds ?? !c!.used,
      });
      if (!r.ok) return setProblem(r.problem);
      props.onBegun(r.value.sideId);
    });
  return (
    <section className="goal" aria-label="Work to compare">
      <h2 className="goal-title follow-name">{props.first ? 'What do you want to compare?' : 'Compare something else'}</h2>
      <ul className="goal-holds">
        {props.of.map((x, i) => (
          <li key={x.workflowId}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{x.name}</strong>
              </p>
              {x.goal !== x.name ? <p className="goal-words">{x.goal}</p> : null}
            </div>
            {props.canAct && x.workflowId !== chosen ? (
              <Button
                variant={props.first && i === 0 && c === undefined ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => setChosen(x.workflowId)}
              >
                Compare
              </Button>
            ) : null}
            {x === c ? (
              <form
                className="sbs-form"
                aria-label={`Compare ${x.name}`}
                onSubmit={(e) => {
                  e.preventDefault();
                  begin();
                }}
              >
                <RadioGroup legend="How do you do this today?" value={today} onChange={setToday} options={WITH} />
                <Field label="How often must XO be right, one time after another?" hint="Then it tells you. It never takes over by itself.">
                  <Select
                    value={need}
                    onChange={(e) => setNeed(e.target.value)}
                    options={[1, 2, 3, 5, 10].map((n) => ({ value: `${n}`, label: n === 1 ? 'Once' : `${n} times` }))}
                  />
                </Field>
                <Checkbox
                  label="Until then, XO starts nothing for real"
                  hint={
                    x.used
                      ? 'This workflow has run before. Ticked, it stops until you let it go on.'
                      : 'You go on doing it, so nothing is done twice.'
                  }
                  checked={holds ?? !x.used}
                  onChange={setHolds}
                />
                {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
                <div className="goal-acts">
                  <Button type="submit" variant="primary" loading={busy}>
                    Begin
                  </Button>
                  <Button variant="quiet" onClick={() => setChosen(undefined)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function One(props: Shared & { sideId: string; onBack?: () => void; onWork: () => void; onAssistant: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.side(props.workspaceId, props.sideId), [client, props.workspaceId, props.sideId]);
  const { run, busy } = useGuardedAction();
  const [now, setNow] = useState<SideView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [again, setAgain] = useState(false);
  const s = now ?? loadedValue(got.state);
  if (s === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Opening it" rows={4} />
    );
  const act = (fn: () => Promise<Result<SideView>>, then?: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      setNow(r.value);
      then?.();
    });
  const [last, ...earlier] = s.all;
  const over = s.ended !== null;
  const handing = !over && props.canAct && (last === undefined || again);
  return (
    <div className="goals">
      <div className="goals-head">
        <div>
          <h2 className="goal-title">{s.name ?? 'A workflow that is not here any more'}</h2>
          {over ? null : <Dots of={s} />}
          <p className="goals-lede">{over ? endedInWords(s) : standingInWords(s)}</p>
        </div>
        {props.onBack !== undefined ? (
          <Button variant="secondary" onClick={props.onBack}>
            All comparisons
          </Button>
        ) : null}
      </div>
      {s.ready && props.canAct ? (
        <Banner
          tone="positive"
          title="Let XO take over?"
          action={
            <Button variant="primary" loading={busy} onClick={() => act(() => client.letTakeOver(props.workspaceId, s.sideId))}>
              Let XO take over
            </Button>
          }
        >
          {thenInWords(s)}
        </Banner>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {handing ? (
        <HandOver
          key={s.times}
          of={s}
          busy={busy}
          onAssistant={props.onAssistant}
          onGive={(r) =>
            act(
              () => client.holdAgainst(props.workspaceId, s.sideId, r),
              () => setAgain(false),
            )
          }
          {...(last !== undefined ? { onCancel: () => setAgain(false) } : {})}
        />
      ) : null}
      {last !== undefined && !handing ? (
        <Outcome
          key={last.timeId}
          of={last}
          side={s}
          canAct={props.canAct && !over}
          busy={busy}
          onSay={(say) => act(() => client.sayWhoWasRight(props.workspaceId, s.sideId, last.timeId, say))}
          onTakeOut={() => act(() => client.takeTimeOut(props.workspaceId, s.sideId, last.timeId))}
          onWork={props.onWork}
        />
      ) : null}
      {!handing && !over && props.canAct ? (
        <div className="goal-acts">
          <Button variant={s.ready || s.toSay > 0 ? 'secondary' : 'primary'} onClick={() => setAgain(true)}>
            Compare the next one
          </Button>
          {!s.ready ? (
            <ConfirmButton
              variant="quiet"
              consequence={`XO has been right ${formatNumber(s.inARow)} of the ${formatNumber(s.need)} times you asked for. ${thenInWords(s)}`}
              confirmLabel="Let XO take over"
              onConfirm={() => act(() => client.letTakeOver(props.workspaceId, s.sideId, true))}
            >
              Let it take over now
            </ConfirmButton>
          ) : null}
          <ConfirmButton
            variant="quiet"
            consequence="XO does not do this work, and does not start it by itself. What was compared stays here."
            confirmLabel="Stop comparing"
            onConfirm={() => act(() => client.stopSide(props.workspaceId, s.sideId))}
          >
            Stop
          </ConfirmButton>
        </div>
      ) : null}
      {earlier.length > 0 ? (
        <section className="goal" aria-label="Earlier times">
          <h2 className="goal-title follow-name">Earlier times</h2>
          {earlier.map((t) => (
            <Disclosure key={t.timeId} summary={`${whenOf(t)}: ${STATE[t.state]}`}>
              <p className="goal-words">{comparedInWords(t)}</p>
              <Differences of={t} side={s} canAct={false} busy={false} onSay={() => undefined} />
            </Disclosure>
          ))}
        </section>
      ) : null}
      <p className="sides-meta">
        XO keeps only what differed, not the results.
        {s.takenOut > 0 ? ` ${s.takenOut === 1 ? 'One time was' : `${formatNumber(s.takenOut)} times were`} taken out.` : ''}
      </p>
    </div>
  );
}

/** The day it was for, and when it was compared if that was the same day: two of one day are told apart. */
const whenOf = (t: TimeView): string => (t.at.slice(0, 10) === t.asOf ? formatDateTime(t.at) : formatDate(t.asOf));
const MAX_FILE = 5 * 1024 * 1024;
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
async function base64Of(f: File): Promise<string> {
  const b = new Uint8Array(await f.arrayBuffer());
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
type Given = { text?: string; file?: { name: string; base64: string }; asOf?: string; since?: string };
function HandOver(props: { of: SideView; busy: boolean; onGive: (r: Given) => void; onCancel?: () => void; onAssistant: () => void }) {
  const [text, setText] = useState('');
  const [day, setDay] = useState(today());
  const [since, setSince] = useState('');
  const [large, setLarge] = useState(false);
  const s = props.of;
  const own = s.today === 'hand';
  const more = { asOf: day, ...(since !== '' ? { since } : {}) };
  return (
    <form
      className="goal goal-set"
      aria-label="Hand over a result"
      onSubmit={(e) => {
        e.preventDefault();
        props.onGive({ text, ...more });
      }}
    >
      <Field
        label={own ? 'Paste your result' : `Paste ${theirResult[s.today]}`}
        hint="The whole table or list, as it is. XO reads it, compares, and does not keep it."
      >
        <TextArea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <FileDrop
        label="Or drop the file"
        hint="A spreadsheet, CSV, PDF or Word file, up to 5 MB."
        accept=".csv,.tsv,.xlsx,.xlsb,.md,.txt,.pdf,.docx"
        onFiles={(fs) => {
          const f = fs[0];
          if (f === undefined) return;
          if (f.size > MAX_FILE) return setLarge(true);
          setLarge(false);
          void base64Of(f).then((base64) => props.onGive({ file: { name: f.name, base64 }, ...more }));
        }}
      />
      {large ? (
        <p className="goal-words" role="alert">
          This file is larger than 5 MB. Paste the table instead.
        </p>
      ) : null}
      <Disclosure summary="It is for another day">
        <div className="sbs-form">
          <Field label="The day it was done for">
            <TextField type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value === '' ? today() : e.target.value)} />
          </Field>
          {s.onlyNew ? (
            <Field label="Only documents that came since" hint="Leave it empty to count from the last time you compared.">
              <TextField type="date" value={since} max={today()} onChange={(e) => setSince(e.target.value)} />
            </Field>
          ) : null}
        </div>
      </Disclosure>
      <div className="goal-acts">
        <Button
          type="submit"
          variant="primary"
          loading={props.busy}
          disabledReason={text.trim() === '' ? 'Paste the result first.' : undefined}
        >
          Compare
        </Button>
        {props.onCancel !== undefined ? (
          <Button variant="quiet" onClick={props.onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
      {s.today === 'claude' || s.today === 'chatgpt' ? (
        <p className="sides-meta">
          {OTHER[s.today]} can hand it over itself once it is signed in to XO. Say there: “Compare this with XO.”{' '}
          <Button variant="quiet" size="sm" onClick={props.onAssistant}>
            Sign it in
          </Button>
        </p>
      ) : null}
    </form>
  );
}

type Say = readonly { readonly id?: string; readonly kind?: string; readonly right: RightView }[];
function Outcome(props: {
  of: TimeView;
  side: SideView;
  canAct: boolean;
  busy: boolean;
  onSay: (s: Say) => void;
  onTakeOut: () => void;
  onWork: () => void;
}) {
  const t = props.of;
  const not = notComparedInWords(t, props.side.today);
  return (
    <section className="goal" aria-label="The latest time">
      <div className="goal-top">
        <h3 className="goal-title follow-name">
          {whenOf(t)}: {STATE[t.state]}
        </h3>
        {props.canAct ? (
          <ConfirmButton
            variant="quiet"
            size="sm"
            consequence="For the wrong file or the wrong day. That one was taken out stays written down."
            confirmLabel="Take it out"
            onConfirm={props.onTakeOut}
          >
            Take this time out
          </ConfirmButton>
        ) : null}
      </div>
      <p className="goal-words">
        {comparedInWords(t)}
        {t.app !== null ? ` ${t.app} handed it over itself.` : ''}
      </p>
      {hardlyTheSame(t) ? (
        <p className="goal-words" role="note">
          Only {formatNumber(t.found.rows.both)} of {formatNumber(Math.min(t.found.rows.ours, t.found.rows.theirs))} rows are in both. Is it
          the result of the same day? If not, take this time out.
        </p>
      ) : null}
      <Differences of={t} side={props.side} canAct={props.canAct} busy={props.busy} onSay={props.onSay} />
      {t.state === 'wrong' && props.canAct ? (
        <div className="goal-hand">
          <p className="goal-words">
            XO got something wrong. Tell it what to do differently, in the workflow. The count then begins again.
          </p>
          <Button variant="secondary" size="sm" onClick={props.onWork}>
            Open Workflows
          </Button>
        </div>
      ) : null}
      {not.length > 0 ? (
        <Disclosure summary="What was not compared">
          <ul className="due-plain">
            {not.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </section>
  );
}
const SHOWN = 20;
function Differences(props: { of: TimeView; side: SideView; canAct: boolean; busy: boolean; onSay: (s: Say) => void }) {
  const groups = [...new Set(props.of.differences.map((d) => d.of))].map((k) => props.of.differences.filter((d) => d.of === k));
  return (
    <>
      {groups.map((ds) => (
        <Group key={ds[0]!.of} {...props} ds={ds} />
      ))}
    </>
  );
}
function Group(props: { ds: readonly DifferenceView[]; side: SideView; canAct: boolean; busy: boolean; onSay: (s: Say) => void }) {
  const [all, setAll] = useState(false);
  const { ds, side } = props;
  const title = groupTitle(ds, side.today);
  const open = ds.filter((d) => d.right === null);
  return (
    <section className="sbs-group" aria-label={title}>
      <h4 className="goals-sub">{title}</h4>
      {props.canAct && open.length > 2 ? (
        <Who
          legend="In all of them, who was right?"
          today={side.today}
          right={null}
          busy={props.busy}
          onSay={(right) => props.onSay([{ kind: ds[0]!.of, right }])}
        />
      ) : null}
      <ul className="sbs-list">
        {(all ? ds : ds.slice(0, SHOWN)).map((d) => (
          <li key={d.id}>
            <p className="sbs-row">{d.row}</p>
            {d.kind === 'cell' ? (
              <dl className="sbs-two">
                <div data-right={d.right === 'ours' || undefined}>
                  <dt>XO</dt>
                  <dd>{d.ours === '' || d.ours === null ? 'empty' : d.ours}</dd>
                </div>
                <div data-right={d.right === 'theirs' || undefined}>
                  <dt>{OTHER[side.today]}</dt>
                  <dd>{d.theirs === '' || d.theirs === null ? 'empty' : d.theirs}</dd>
                </div>
              </dl>
            ) : null}
            {props.canAct ? (
              <Who
                legend={`Who was right about ${d.row}${d.column !== null ? `, ${d.column}` : ''}?`}
                quiet
                today={side.today}
                right={d.right}
                busy={props.busy}
                onSay={(right) => props.onSay([{ id: d.id, right }])}
              />
            ) : d.right !== null ? (
              <p className="sides-meta">
                {d.right === 'ours' ? 'XO was right' : d.right === 'theirs' ? 'XO was wrong' : 'It makes no difference'}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      {ds.length > SHOWN && !all ? (
        <Button variant="quiet" size="sm" onClick={() => setAll(true)}>
          Show {formatNumber(ds.length - SHOWN)} more
        </Button>
      ) : null}
    </section>
  );
}
function Who(props: {
  legend: string;
  quiet?: boolean;
  today: TodayWith;
  right: RightView | null;
  busy: boolean;
  onSay: (r: RightView) => void;
}) {
  const choices: readonly [RightView, string][] = [
    ['ours', 'XO'],
    ['theirs', props.today === 'other' ? 'The other' : OTHER[props.today]],
    ['either', 'No matter'],
  ];
  return (
    <div className="sbs-who" role="group" aria-label={props.legend}>
      {props.quiet === true ? null : <span className="sides-meta">{props.legend}</span>}
      {choices.map(([r, label]) => (
        <button key={r} type="button" aria-pressed={props.right === r} disabled={props.busy} onClick={() => props.onSay(r)}>
          {label}
        </button>
      ))}
    </div>
  );
}
