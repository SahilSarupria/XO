import { useEffect, useMemo, useRef, useState } from 'react';
import { takeOver } from '../arrivals/handover';
import { marksOfLeft, markOfKept, sortOut, type ChangedThere, type Known, type Sorted, type StillAsked } from '../arrivals/again';
import { newSalt } from '../arrivals/marks';
import { readArrival, readPasted, type Arrival } from '../arrivals/read';
import { docOfFile, sourceNameOf, whatIsLeft } from '../arrivals/leftover';
import type { MadeDoc } from '../arrivals/made';
import type { Repeat } from '../arrivals/repeats';
import { base64Of, base64OfBytes } from '../domain/download';
import { count as counted } from '../domain/finished-words';
import { formatDate, formatNumber } from '../domain/locale';
import { ASK_FOR_ALL, ASK_FOR_TASKS, askedInWords, goalFrom } from '../domain/memory-words';
import { Tasks } from './drafts/Tasks';
import type { ApiProblem } from '../platform/client';
import type { BroughtView } from '../platform/wire-memory';
import type { ConstructedWorkflowView } from '../platform/wire-constructed';
import { useGuardedAction } from './actions';
import { Button, Checkbox, Disclosure, Field, FileDrop, TextArea } from './kit';
import { loadedValue, ProblemNotice, Spinner, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0122 — bringing what another assistant learned. The download is read here, in this browser; chats are never sent. What the person
 * ticks goes to the team's memory, and what they keep asking for can become work that runs by itself.
 */
const NAMES = { claude: 'Claude', chatgpt: 'ChatGPT', file: 'your files' } as const;
/** The latest reading, kept while the tab is open, so setting up one piece of work does not lose the others. Nothing is stored. */
let held: { readonly ws: string; readonly a: Arrival; readonly chosen: ReadonlySet<string> } | undefined;
const NONE: ReadonlySet<string> = new Set();

interface Outcome {
  readonly brought: BroughtView;
  readonly docs: number;
  readonly unread: readonly string[];
  /** ADR 0127: documents it made that are kept now, and their figures. */
  readonly kept: { readonly documents: number; readonly figures: number; readonly known: number };
}
const KEPT_NONE: Outcome['kept'] = { documents: 0, figures: 0, known: 0 };

export function BringOverScreen(props: {
  workspaceId: string;
  /** Sets up a workflow from these words, which the person goes on writing there. */
  onGoal: (goal: string) => void;
  onMemory: () => void;
  /** ADR 0124: compares work XO does already with what the assistant is still asked for. */
  onCompare?: (workflowId: string) => void;
  onFinished?: () => void;
  onMoving?: () => void;
}) {
  const { client } = useSession();
  const mine = held?.ws === props.workspaceId ? held : undefined;
  const [a, setA] = useState<Arrival | undefined>(mine?.a);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(mine?.chosen ?? NONE);
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState<Outcome | undefined>();
  // ADR 0125: what is here already, what was passed over the last time, and the work XO does. Where one of them does not load, everything
  // is shown, as if it were the first time
  const memory = useLoad(() => client.teamMemory(props.workspaceId), [client, props.workspaceId]);
  const me = useLoad(() => client.myMemory(props.workspaceId), [client, props.workspaceId]);
  const flows = useLoad(() => client.constructedWorkflows(props.workspaceId), [client, props.workspaceId]);
  const kept = useLoad(() => client.finished(props.workspaceId), [client, props.workspaceId]);
  const [again, setAgain] = useState(false);
  const [fresh] = useState(newSalt);
  const known = useMemo((): Known => {
    const m = loadedValue(me.state);
    const v = loadedValue(memory.state);
    return {
      salt: m?.salt ?? fresh,
      left: again ? [] : (m?.left ?? []),
      newest: again ? undefined : (m?.last?.newest ?? undefined),
      lines: v?.lines ?? [],
      howTos: v?.howTos ?? [],
      flows: flowsOf(loadedValue(flows.state) ?? []),
      finished: loadedValue(kept.state)?.documents ?? [],
    };
  }, [me.state, memory.state, flows.state, kept.state, again, fresh]);
  const sorted = useMemo(() => (a === undefined ? undefined : sortOut(a, known)), [a, known]);
  const last = loadedValue(me.state)?.last ?? undefined;
  const keep = (arrival: Arrival, ids: ReadonlySet<string>) => {
    held = { ws: props.workspaceId, a: arrival, chosen: ids };
    setA(arrival);
    setChosen(ids);
  };
  const read = async (get: () => Promise<Arrival> | Arrival) => {
    setReading(true);
    setDone(undefined);
    // the page shows that it is reading before a large file holds the browser
    await new Promise((r) => setTimeout(r, 30));
    keep(await get(), NONE);
    setReading(false);
  };
  // files dropped into the chat are read here, as if they had been dropped on this screen
  const taken = useRef(false);
  useEffect(() => {
    if (taken.current) return;
    taken.current = true;
    const files = takeOver(props.workspaceId);
    if (files !== undefined && files.length > 0) void read(() => readArrival([...files]));
    // once, when the screen opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // a list that is only read again stays as it is until the new one is there
  const waiting = [memory, me, flows, kept].some((x) => x.state.phase === 'loading');
  if (reading || (a !== undefined && waiting && done === undefined)) return <Spinner label="Reading it in this browser" />;
  if (done !== undefined && a !== undefined)
    return (
      <Came
        {...props}
        outcome={done}
        arrival={a}
        onMore={() => {
          setDone(undefined);
          setChosen(NONE);
        }}
      />
    );
  if (a === undefined || sorted === undefined)
    return <Choose last={last} onFiles={(f) => void read(() => readArrival(f))} onText={(t) => void read(() => readPasted(t, 'file'))} />;
  return (
    <Found
      {...props}
      sorted={sorted}
      whole={a}
      known={known}
      salt={known.salt}
      onKept={kept.reload}
      last={last}
      onShowAgain={() => setAgain(true)}
      chosen={chosen}
      onChosen={(ids) => keep(a, ids)}
      onOther={() => {
        held = undefined;
        setA(undefined);
      }}
      onDone={(o) => {
        setDone(o);
        memory.reload();
        me.reload();
        kept.reload();
      }}
    />
  );
}
/** The work in use, each with the day it was first set up, however often it was changed since. */
function flowsOf(all: readonly ConstructedWorkflowView[]): Known['flows'] {
  return all
    .filter((w) => w.replacedBy === undefined)
    .map((w) => {
      let first = w;
      for (let i = 0; i < 100 && first.replaces !== undefined; i++) {
        const before = all.find((x) => x.workflowId === first.replaces);
        if (before === undefined) break;
        first = before;
      }
      return { workflowId: w.workflowId, name: w.name, goal: w.goal ?? w.name, approvedAt: first.approvedAt };
    });
}
type Last = { readonly at: string; readonly from: string } | undefined;

/** A question for the other assistant, and room for its answer. */
function Paste(props: { ask: string; label?: string; button?: string; onText: (t: string) => void }) {
  const [text, setText] = useState('');
  const { run } = useGuardedAction();
  const [copied, setCopied] = useState(false);
  return (
    <div className="tm-way">
      <p className="goal-words">Ask it this, then paste its answer here:</p>
      <p className="tm-ask">{props.ask}</p>
      <div className="goal-acts">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            void run(async () => {
              await navigator.clipboard.writeText(props.ask).then(
                () => setCopied(true),
                () => undefined,
              );
            })
          }
        >
          {copied ? 'Copied' : 'Copy the question'}
        </Button>
      </div>
      <Field label={props.label ?? 'Its answer'}>
        <TextArea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Button
        variant="secondary"
        disabledReason={text.trim() === '' ? 'Paste the answer first.' : undefined}
        onClick={() => props.onText(text)}
      >
        {props.button ?? 'Read it'}
      </Button>
    </div>
  );
}
function Choose(props: { last: Last; onFiles: (f: File[]) => void; onText: (t: string) => void }) {
  return (
    <div className="goals">
      <p className="goals-lede">
        {props.last !== undefined
          ? `You brought a download on ${formatDate(props.last.at)}. Bring a newer one, and XO shows only what is new. It is read here, in this browser, and your chats are never sent.`
          : 'Your assistant knows how you work, and you ask it for the same things again and again. Bring both. XO reads the download here, in this browser: nothing is sent until you choose it, and your chats are never sent.'}
      </p>
      <FileDrop
        label="Drop your download here"
        hint="The .zip from Claude or ChatGPT, memory files, or skills. Several files at once are fine."
        accept=".zip,.json,.md,.txt,.skill"
        multiple
        onFiles={props.onFiles}
      />
      <section className="goal" aria-label="How to get it">
        <h2 className="goal-title follow-name">How to get it</h2>
        <Disclosure summary="From Claude">
          <ol className="tm-steps">
            <li>On the web or in the desktop app, open Settings, then Privacy, then Export data.</li>
            <li>Claude sends you an email with a link. It works for 24 hours.</li>
            <li>Drop the .zip here as it is. If the email has several files, drop them all together.</li>
          </ol>
          <p className="sides-meta">In a Team or Enterprise plan, the owner decides whether members may do this.</p>
        </Disclosure>
        <Disclosure summary="From ChatGPT">
          <ol className="tm-steps">
            <li>Open Settings, then Data controls, then Export data.</li>
            <li>ChatGPT sends you a link when it is ready, which can take days. The link works for 24 hours.</li>
            <li>Drop the .zip here as it is.</li>
          </ol>
          <p className="sides-meta">ChatGPT Business and Enterprise do not offer this. Use the way below.</p>
        </Disclosure>
        <Disclosure summary="Only your scheduled tasks">
          <Paste ask={ASK_FOR_TASKS} label="Its list of tasks" button="Show what they become" onText={props.onText} />
        </Disclosure>
        <Disclosure summary="From any assistant, without a download">
          <Paste ask={ASK_FOR_ALL} onText={props.onText} />
        </Disclosure>
      </section>
    </div>
  );
}

function Found(props: {
  workspaceId: string;
  sorted: Sorted;
  /** The download as it was read, before anything was taken out of it. */
  whole: Arrival;
  known: Known;
  salt: string;
  /** A document was kept: the list of them is not what it was. */
  onKept: () => void;
  last: Last;
  onShowAgain: () => void;
  onMemory: () => void;
  onCompare?: (workflowId: string) => void;
  onMoving?: () => void;
  chosen: ReadonlySet<string>;
  onChosen: (ids: ReadonlySet<string>) => void;
  onGoal: (goal: string) => void;
  onOther: () => void;
  onDone: (o: Outcome) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [step, setStep] = useState('');
  const a = props.sorted.of;
  const { here, left, changedThere, old, still, before } = props.sorted;
  const [work, personal] = useMemo(() => [a.lines.filter((l) => !l.personal), a.lines.filter((l) => l.personal)], [a]);
  const topics = useMemo(() => {
    const by = new Map<string, typeof work>();
    for (const l of work) by.set(l.topic ?? '', [...(by.get(l.topic ?? '') ?? []), l]);
    return [...by];
  }, [work]);
  const set = (ids: readonly string[], on: boolean) => {
    const next = new Set(props.chosen);
    for (const id of ids)
      if (on) next.add(id);
      else next.delete(id);
    props.onChosen(next);
  };
  const picked = <T extends { id: string }>(xs: readonly T[]) => xs.filter((x) => props.chosen.has(x.id));
  const [lines, howTos, docs, made] = [picked(a.lines), picked(a.howTos), picked(a.docs), picked(a.made)];
  const [written, linked] = [a.made.filter((d) => d.text !== ''), a.made.filter((d) => d.text === '')];
  const total = lines.length + howTos.length + docs.length + made.length;
  const nothing =
    a.lines.length +
      a.howTos.length +
      a.docs.length +
      a.made.length +
      a.repeats.length +
      a.tasks.length +
      changedThere.length +
      still.length ===
    0;
  const wentThrough = async () => {
    const r = await client.wentThroughDownload(props.workspaceId, {
      salt: props.salt,
      left: marksOfLeft(props.sorted, props.chosen, props.salt),
      from: a.origin,
      ...(a.stays.newest !== undefined ? { newest: a.stays.newest } : {}),
    });
    // ADR 0128: how much is only over there, as counts. The list is right without it, only less full
    const [list, sources] = await Promise.all([client.moving(props.workspaceId), client.listSources(props.workspaceId)]);
    const rest = whatIsLeft(props.whole, props.known, props.chosen, {
      sources: sources.ok ? sources.value.map((s) => s.originalFilename) : [],
      pieces: list.ok ? list.value.pieces.filter((p) => p.mine && p.where === a.origin) : [],
    });
    if (rest !== undefined) await client.sayWhatIsLeft(props.workspaceId, rest);
    return r;
  };

  const bring = () =>
    void run(async () => {
      setProblem(undefined);
      const label = a.origin === 'file' ? undefined : `Download of ${NAMES[a.origin]}`;
      let brought: BroughtView | undefined;
      // up to 500 at once are taken in; the ways of doing things go with the first
      for (let i = 0; i === 0 || i < lines.length; i += 500) {
        setStep('Adding what you chose');
        if (lines.length + howTos.length === 0) break;
        const r = await client.remember(props.workspaceId, {
          from: a.origin,
          ...(label !== undefined ? { label } : {}),
          lines: lines.slice(i, i + 500).map((l) => ({ text: l.text, ...(l.topic !== undefined ? { topic: l.topic } : {}) })),
          ...(i === 0 ? { howTos: howTos.map((h) => ({ title: h.title, when: h.when, body: h.body })) } : {}),
        });
        if (!r.ok) return setProblem(r.problem);
        brought = brought === undefined ? r.value : { ...r.value, became: [...brought.became, ...r.value.became], kept: brought.kept };
      }
      let read = 0;
      const unread: string[] = [];
      for (const [i, d] of docs.entries()) {
        setStep(`Reading document ${i + 1} of ${docs.length}`);
        const up = await client.uploadSource(props.workspaceId, new File([d.text], sourceNameOf(d)));
        if (!up.ok) {
          unread.push(d.name);
          continue;
        }
        const c = await client.compileSource(props.workspaceId, up.value.sourceId);
        if (c.ok && c.value.status === 'succeeded') read++;
        else unread.push(d.name);
      }
      let kept = KEPT_NONE;
      for (const [i, d] of made.entries()) {
        setStep(`Keeping document ${i + 1} of ${made.length}`);
        const r = await client.keepFinished(props.workspaceId, await asKept(d, a.origin));
        if (!r.ok) unread.push(d.title);
        else kept = { documents: kept.documents + 1, figures: kept.figures + r.value.figures, known: kept.known + r.value.known };
      }
      // what came over is there either way; if this does not arrive, the rest is only offered once more
      await wentThrough();
      props.onDone({
        brought: brought ?? { memory: { lines: [], waiting: [], howTos: [] }, became: [], kept: [] },
        docs: read,
        unread,
        kept,
      });
    });

  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          {nothing
            ? here + left > 0
              ? 'Nothing here is new.'
              : 'XO found nothing here to bring.'
            : props.last !== undefined
              ? `This is new in ${NAMES[a.origin]} since ${formatDate(props.last.at)}. Tick what your team should have. Nothing has been sent.`
              : `This is what XO found in ${NAMES[a.origin]}. Tick what your team should have. Nothing has been sent.`}
        </p>
        <Button variant="secondary" onClick={props.onOther}>
          Choose another file
        </Button>
      </div>
      {a.problems.length > 0 ? (
        <ul className="due-plain" aria-label="Not read">
          {a.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      ) : null}
      {here + left > 0 ? (
        <p className="sides-meta">
          {[
            ...(here > 0 ? [`${here === 1 ? 'One is' : `${formatNumber(here)} are`} here already`] : []),
            ...(left > 0 ? [`${left === 1 ? 'one was' : `${formatNumber(left)} were`} passed over the last time`] : []),
          ].join(', ')}
          .{' '}
          {left > 0 ? (
            <Button variant="quiet" size="sm" onClick={props.onShowAgain}>
              Show {left === 1 ? 'it' : 'them'} again
            </Button>
          ) : null}
        </p>
      ) : null}
      {a.tasks.length > 0 ? (
        <Tasks
          workspaceId={props.workspaceId}
          tasks={a.tasks}
          from={a.origin === 'file' ? 'the other assistant' : NAMES[a.origin]}
          onGoal={props.onGoal}
        />
      ) : null}
      {still.length > 0 ? <Still of={still} from={NAMES[a.origin]} onCompare={props.onCompare} /> : null}
      {changedThere.length > 0 || old.length > 0 ? (
        <CameBack workspaceId={props.workspaceId} of={changedThere} old={old} salt={props.salt} from={a.origin} onMemory={props.onMemory} />
      ) : null}
      {a.repeats.length > 0 ? (
        <Repeats of={a.repeats} onGoal={props.onGoal}>
          <OnTheList workspaceId={props.workspaceId} of={a.repeats} arrival={a} onMoving={props.onMoving} />
        </Repeats>
      ) : null}
      {linked.length > 0 ? <OnlyLinks {...props} of={linked} from={a.origin} /> : null}
      {before.length > 0 ? (
        <Disclosure
          summary={`${before.length === 1 ? 'One thing' : `${formatNumber(before.length)} things`} you used to ask, but not since`}
        >
          <Repeats of={before} onGoal={props.onGoal} />
        </Disclosure>
      ) : null}
      {work.length > 0 ? (
        <section className="goal" aria-label="What it remembered">
          <div className="goal-top">
            <h2 className="goal-title follow-name">What it remembered</h2>
            <TickAll ids={work.map((l) => l.id)} chosen={props.chosen} onSet={set} />
          </div>
          {topics.map(([topic, ls]) => (
            <fieldset key={topic} className="tm-pick">
              <legend className="goals-sub">{topic === '' ? 'Without a heading' : topic}</legend>
              {ls.map((l) => (
                <Checkbox key={l.id} label={l.text} checked={props.chosen.has(l.id)} onChange={(on) => set([l.id], on)} />
              ))}
            </fieldset>
          ))}
        </section>
      ) : null}
      {a.howTos.length > 0 ? (
        <section className="goal" aria-label="How you told it to work">
          <div className="goal-top">
            <h2 className="goal-title follow-name">How you told it to work</h2>
            <TickAll ids={a.howTos.map((h) => h.id)} chosen={props.chosen} onSet={set} />
          </div>
          <div className="tm-pick">
            {a.howTos.map((h) => (
              <div key={h.id}>
                <Checkbox label={h.title} hint={h.when} checked={props.chosen.has(h.id)} onChange={(on) => set([h.id], on)} />
                <Disclosure summary="Read it">
                  <pre className="tm-body">{h.body}</pre>
                </Disclosure>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {a.docs.length > 0 ? (
        <section className="goal" aria-label="Documents of your projects">
          <div className="goal-top">
            <h2 className="goal-title follow-name">Documents of your projects</h2>
            <TickAll ids={a.docs.map((d) => d.id)} chosen={props.chosen} onSet={set} />
          </div>
          <div className="tm-pick">
            {a.docs.map((d) => (
              <Checkbox
                key={d.id}
                label={d.name}
                {...(d.project !== undefined ? { hint: d.project } : {})}
                checked={props.chosen.has(d.id)}
                onChange={(on) => set([d.id], on)}
              />
            ))}
          </div>
        </section>
      ) : null}
      {written.length > 0 ? (
        <section className="goal" aria-label="Documents it made">
          <div className="goal-top">
            <h2 className="goal-title follow-name">Documents it made for you</h2>
            <TickAll ids={written.map((d) => d.id)} chosen={props.chosen} onSet={set} />
          </div>
          <p className="goal-words">
            Keep the ones you still use. XO finds out where their figures came from, and tells you when one is not true any more.
          </p>
          <div className="tm-pick">
            {written.map((d) => (
              <div key={d.id}>
                <Checkbox label={d.title} hint={madeHint(d)} checked={props.chosen.has(d.id)} onChange={(on) => set([d.id], on)} />
                <Disclosure summary="Read it">
                  <pre className="tm-body">{d.text}</pre>
                </Disclosure>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {personal.length > 0 ? (
        <Disclosure summary={`${personal.length === 1 ? 'One line looks' : `${formatNumber(personal.length)} lines look`} personal`}>
          <p className="goal-words">These read as being about you, not your work. Your team would see them, so none is ticked for you.</p>
          <div className="tm-pick">
            {personal.map((l) => (
              <Checkbox key={l.id} label={l.text} checked={props.chosen.has(l.id)} onChange={(on) => set([l.id], on)} />
            ))}
          </div>
        </Disclosure>
      ) : null}
      {a.stays.chats > 0 ? (
        <p className="sides-meta">
          {a.stays.chats === 1 ? 'One chat stays' : `${formatNumber(a.stays.chats)} chats stay`} on your computer
          {a.stays.since !== undefined ? `, back to ${formatDate(a.stays.since)}` : ''}. XO looked only for what repeats.
          {a.stays.namedFiles > 0
            ? ` ${a.stays.namedFiles === 1 ? 'One file is' : `${formatNumber(a.stays.namedFiles)} files are`} named in them and not in the download: add the ones you need under Sources.`
            : ''}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {a.lines.length + a.howTos.length + a.docs.length + a.made.length > 0 ? (
        <div className="tm-bar">
          <Button variant="primary" loading={busy} disabledReason={total === 0 ? 'Tick something first.' : undefined} onClick={bring}>
            {busy
              ? step
              : made.length > 0
                ? `Bring ${counted(total, 'one', '').trim()} over`
                : total === 0
                  ? 'Add to the team’s memory'
                  : `Add ${formatNumber(total)} to the team’s memory`}
          </Button>
          {total === 0 ? (
            <Button
              variant="quiet"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  setProblem(undefined);
                  const r = await wentThrough();
                  if (!r.ok) return setProblem(r.problem);
                  props.onDone({
                    brought: { memory: { lines: [], waiting: [], howTos: [] }, became: [], kept: [] },
                    docs: 0,
                    unread: [],
                    kept: KEPT_NONE,
                  });
                })
              }
            >
              Leave all of it
            </Button>
          ) : null}
          <p className="sides-meta">
            {total === 0
              ? 'What you leave is not shown next time. XO keeps marks of it, not the lines.'
              : 'Everybody in this workspace will be able to read it. What you leave is not shown next time.'}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function TickAll(props: { ids: readonly string[]; chosen: ReadonlySet<string>; onSet: (ids: readonly string[], on: boolean) => void }) {
  const all = props.ids.every((id) => props.chosen.has(id));
  return props.ids.length < 3 ? null : (
    <Button variant="quiet" size="sm" onClick={() => props.onSet(props.ids, !all)}>
      {all ? 'Tick none' : `Tick all ${formatNumber(props.ids.length)}`}
    </Button>
  );
}

/** Work XO can do that is still asked for there: the last step of letting go. */
function Still(props: { of: readonly StillAsked[]; from: string; onCompare?: ((workflowId: string) => void) | undefined }) {
  return (
    <section className="goal" aria-label="Still asked elsewhere">
      <h2 className="goal-title follow-name">XO can do this, and you still ask {props.from}</h2>
      <p className="goal-words">Not sure XO gets it right? Let the two do it side by side, and see for yourself.</p>
      <ul className="goal-holds">
        {props.of.map((s) => (
          <li key={s.workflowId + s.it.first}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{s.name}</strong>
              </p>
              <p className="goal-hold-why">
                Asked on {s.since === 1 ? 'one day' : `${formatNumber(s.since)} days`} since XO can do it, last on {formatDate(s.it.last)}:
                “{s.it.text}”
              </p>
            </div>
            {props.onCompare !== undefined ? (
              <Button variant="secondary" size="sm" onClick={() => props.onCompare?.(s.workflowId)}>
                Compare the two
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** Copies XO gave out: changed there since, or no longer what is here. */
function CameBack(props: {
  workspaceId: string;
  of: readonly ChangedThere[];
  old: readonly string[];
  salt: string;
  from: Arrival['origin'];
  onMemory: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [settled, setSettled] = useState<Readonly<Record<string, 'taken' | 'kept'>>>({});
  const settle = (c: ChangedThere, how: 'taken' | 'kept') =>
    void run(async () => {
      setProblem(undefined);
      const { title, when, body } = c.it;
      const r =
        how === 'taken'
          ? await client.remember(props.workspaceId, { from: props.from, howTos: [{ title, when, body }] })
          : await client.wentThroughDownload(props.workspaceId, {
              salt: props.salt,
              left: [markOfKept(props.salt, c.it)],
              from: props.from,
            });
      if (!r.ok) return setProblem(r.problem);
      setSettled((s) => ({ ...s, [title]: how }));
    });
  return (
    <section className="goal" aria-label="Copies you gave it">
      <h2 className="goal-title follow-name">Copies you gave it</h2>
      {props.of.length > 0 ? (
        <ul className="goal-holds">
          {props.of.map((c) => (
            <li key={c.it.title}>
              <div className="goal-hold-text">
                <p className="goal-hold-what">
                  <span>
                    <strong>{c.it.title}</strong> was changed there{c.both ? ', and here as well' : ''}
                  </span>
                </p>
                <Disclosure summary="Read the changed one">
                  <pre className="tm-body">{c.it.body}</pre>
                </Disclosure>
              </div>
              {settled[c.it.title] !== undefined ? (
                <p className="sides-meta" role="status">
                  {settled[c.it.title] === 'taken'
                    ? 'The team works by the changed one now. The one before is kept.'
                    : 'Ours stays as it is.'}
                </p>
              ) : (
                <div className="goal-acts">
                  <Button variant="secondary" size="sm" loading={busy} onClick={() => settle(c, 'taken')}>
                    Use the changed one
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => settle(c, 'kept')}>
                    Keep ours
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {props.old.length > 0 ? (
        <p className="goal-words">
          Out of date there: {props.old.map((t) => `“${t}”`).join(', ')}.{' '}
          <Button variant="quiet" size="sm" onClick={props.onMemory}>
            Take new copies
          </Button>
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

const SHOWN = 5;
function Repeats(props: { of: readonly Repeat[]; onGoal: (goal: string) => void; children?: React.ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? props.of : props.of.slice(0, SHOWN);
  return (
    <section className="goal" aria-label="What you keep asking">
      <h2 className="goal-title follow-name">What you keep asking</h2>
      <p className="goal-words">
        You asked for these again and again. Each can become work XO does by itself, with your approval where you want it.
      </p>
      <ul className="goal-holds">
        {shown.map((r, i) => (
          <li key={`${r.text}-${r.first}`}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">“{r.text}”</p>
              <p className="goal-hold-why">{askedInWords(r)}</p>
            </div>
            <Button variant={i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => props.onGoal(goalFrom(r))}>
              Let XO do it
            </Button>
          </li>
        ))}
      </ul>
      {props.of.length > SHOWN && !all ? (
        <Button variant="quiet" size="sm" onClick={() => setAll(true)}>
          Show {formatNumber(props.of.length - SHOWN)} more
        </Button>
      ) : null}
      {props.children}
    </section>
  );
}
/** ADR 0128: the same work on the moving list, so that nobody has to do all of it today. */
function OnTheList(props: { workspaceId: string; of: readonly Repeat[]; arrival: Arrival; onMoving?: (() => void) | undefined }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [on, setOn] = useState(false);
  const { origin, stays } = props.arrival;
  if (props.onMoving === undefined || origin === 'file') return null;
  if (on)
    return (
      <p className="goal-words" role="status">
        On the list.{' '}
        <Button variant="quiet" size="sm" onClick={props.onMoving}>
          See what to move first
        </Button>
      </p>
    );
  return (
    <>
      <div className="goal-acts">
        <Button
          variant="quiet"
          loading={busy}
          onClick={() =>
            void run(async () => {
              setProblem(undefined);
              for (let i = 0; i < props.of.length; i += 30) {
                const r = await client.putOnMovingList(
                  props.workspaceId,
                  props.of.slice(i, i + 30).map((x) => ({
                    words: x.text.slice(0, 300),
                    where: origin,
                    ...(x.every !== undefined ? { every: x.every } : {}),
                    asked: { last: x.last.slice(0, 10), seen: (stays.newest ?? x.last).slice(0, 10) },
                  })),
                );
                if (!r.ok) return setProblem(r.problem);
              }
              setOn(true);
            })
          }
        >
          Not today: put {props.of.length === 1 ? 'it' : `all ${formatNumber(props.of.length)}`} on the moving list
        </Button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </>
  );
}
const madeHint = (d: MadeDoc): string =>
  [
    ...(d.on !== undefined ? [`Last changed on ${formatDate(d.on)}`] : []),
    ...(d.from.length > 0 ? [`made from ${d.from.slice(0, 3).join(', ')}`] : []),
    ...(d.unsure === true ? ['a later change to it could not be read, so look at it first'] : []),
  ]
    .join(', ')
    .replace(/^./, (c) => c.toUpperCase());
const asKept = async (d: MadeDoc, origin: Arrival['origin'], file?: File) => ({
  title: d.title,
  madeWith: origin === 'file' ? ('other' as const) : origin,
  file: {
    name: file?.name ?? `${d.title.replace(/[\\/:*?"<>|]+/g, ' ').trim()}${d.extension}`,
    base64: file !== undefined ? await base64Of(file) : base64OfBytes(new TextEncoder().encode(d.text)),
  },
  ...(d.on !== undefined ? { madeOn: d.on.slice(0, 10) } : {}),
  ...(d.link !== undefined ? { link: d.link } : {}),
  ...(d.from.length > 0 ? { from: d.from } : {}),
});
/** Documents a download only links to: they are saved by the person, and go when the account does. */
function OnlyLinks(props: { workspaceId: string; of: readonly MadeDoc[]; from: Arrival['origin']; onKept: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const [all, setAll] = useState(false);
  const shown = all ? props.of : props.of.slice(0, 8);
  const take = (files: readonly File[]) =>
    void run(async () => {
      setProblem(undefined);
      setSaid(undefined);
      const other: string[] = [];
      let n = 0;
      for (const f of files) {
        const d = docOfFile(f.name, props.of);
        if (d === undefined) {
          other.push(f.name);
          continue;
        }
        const r = await client.keepFinished(props.workspaceId, await asKept(d, props.from, f));
        if (!r.ok) return setProblem(r.problem);
        n++;
      }
      setSaid(
        [
          ...(n > 0 ? [`${counted(n, 'One document is', 'documents are')} kept.`] : []),
          ...(other.length > 0 ? [`${other.join(', ')}: no document in this list is called that. Keep it under Finished documents.`] : []),
        ].join(' '),
      );
      if (n > 0) props.onKept();
    });
  return (
    <section className="goal" aria-label="Only links to these">
      <h2 className="goal-title follow-name">{counted(props.of.length, 'One document is', 'documents are')} only a link</h2>
      <p className="goal-words">
        The download has the name and a link, not the document. When the account ends, the link may not open any more. Open each, save it,
        and drop the files here.
      </p>
      <ul className="due-plain">
        {shown.map((d) => (
          <li key={d.id}>
            <a href={d.link} target="_blank" rel="noreferrer">
              {d.title}
            </a>
          </li>
        ))}
      </ul>
      {props.of.length > shown.length ? (
        <Button variant="quiet" size="sm" onClick={() => setAll(true)}>
          Show {formatNumber(props.of.length - shown.length)} more
        </Button>
      ) : null}
      {busy ? (
        <Spinner label="Keeping them" />
      ) : (
        <FileDrop label="Drop the saved files here" hint="Under the name they were saved with." multiple onFiles={take} />
      )}
      {said !== undefined ? (
        <p className="goal-words" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function Came(props: {
  workspaceId: string;
  outcome: Outcome;
  arrival: Arrival;
  onMemory: () => void;
  onFinished?: () => void;
  onMore: () => void;
  onGoal: (goal: string) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [settled, setSettled] = useState<ReadonlySet<string>>(NONE);
  const b = props.outcome.brought;
  const count = (s: string) => b.became.filter((x) => x.state === s).length + b.kept.filter((x) => x.state === s).length;
  const { kept } = props.outcome;
  const lines = count('added') + count('changed');
  const added = lines + props.outcome.docs + kept.documents;
  const differ = b.became.filter((x) => x.state === 'differs' && !settled.has(x.text));
  const settle = (text: string, how: 'both' | 'new' | 'old', old?: string) =>
    void run(async () => {
      setProblem(undefined);
      if (how !== 'old') {
        const r = await client.remember(props.workspaceId, { from: props.arrival.origin, lines: [{ text }], anyway: true });
        if (!r.ok) return setProblem(r.problem);
        if (how === 'new' && old !== undefined) {
          const d = await client.dropLine(props.workspaceId, old);
          if (!d.ok) return setProblem(d.problem);
        }
      }
      setSettled((s) => new Set([...s, text]));
    });
  return (
    <div className="goals">
      <section className="goal goal-set" aria-label="What came over">
        <h2 className="goal-title follow-name">
          {added === 0 ? 'Nothing was brought over' : added === 1 ? 'One thing came over' : `${formatNumber(added)} things came over`}
        </h2>
        <ul className="due-plain">
          {count('here') > 0 ? <li>{formatNumber(count('here'))} were here already</li> : null}
          {props.outcome.docs > 0 ? (
            <li>{props.outcome.docs === 1 ? 'One document was read' : `${formatNumber(props.outcome.docs)} documents were read`}</li>
          ) : null}
          {lines > 0 ? <li>{counted(lines, 'One is', 'are')} in the team’s memory now</li> : null}
          {kept.documents > 0 ? (
            <li>
              {counted(kept.documents, 'One finished document is', 'finished documents are')} kept
              {kept.figures === 0
                ? ''
                : kept.known === 0
                  ? '. XO could not tell yet where the figures came from: add the sheets they were made from under Sources'
                  : `. XO knows where ${formatNumber(kept.known)} of ${counted(kept.figures, 'one figure', 'figures')} came from`}
            </li>
          ) : null}
          {props.outcome.unread.length > 0 ? <li>Not read: {props.outcome.unread.join(', ')}. Look under Sources.</li> : null}
          {count('secret') > 0 ? (
            <li>
              {count('secret') === 1 ? 'One was' : `${formatNumber(count('secret'))} were`} left out because{' '}
              {count('secret') === 1 ? 'it looks' : 'they look'} like a password or a key
            </li>
          ) : null}
          {props.arrival.stays.chats > 0 ? <li>Your chats stayed on your computer</li> : null}
        </ul>
        <div className="goal-acts">
          {kept.documents > 0 && props.onFinished !== undefined ? (
            <Button variant="primary" onClick={props.onFinished}>
              See the documents
            </Button>
          ) : null}
          {kept.documents === 0 || lines > 0 ? (
            <Button variant={kept.documents > 0 ? 'secondary' : 'primary'} onClick={props.onMemory}>
              See the team’s memory
            </Button>
          ) : null}
          <Button variant="quiet" onClick={props.onMore}>
            Go back to the list
          </Button>
        </div>
      </section>
      {differ.length > 0 ? (
        <section className="goal" aria-label="Which is right">
          <h2 className="goal-title follow-name">
            {differ.length === 1 ? 'One line says otherwise' : `${formatNumber(differ.length)} lines say otherwise`}
          </h2>
          <ul className="goal-holds">
            {differ.map((x) => (
              <li key={x.text}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">{x.text}</p>
                  <p className="goal-words">The team remembers now: “{x.from?.text}”</p>
                </div>
                <div className="goal-acts">
                  <Button variant="secondary" size="sm" loading={busy} onClick={() => settle(x.text, 'new', x.from?.factId)}>
                    Use the new one
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => settle(x.text, 'old')}>
                    Keep ours
                  </Button>
                  <Button variant="quiet" size="sm" onClick={() => settle(x.text, 'both')}>
                    Keep both
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {props.arrival.repeats.length > 0 ? <Repeats of={props.arrival.repeats} onGoal={props.onGoal} /> : null}
    </div>
  );
}
