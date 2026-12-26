import { useMemo, useState } from 'react';
import { readArrival, readPasted, type Arrival } from '../arrivals/read';
import type { Repeat } from '../arrivals/repeats';
import { formatDate, formatNumber } from '../domain/locale';
import { ASK_FOR_ALL, askedInWords, goalFrom } from '../domain/memory-words';
import type { ApiProblem } from '../platform/client';
import type { BroughtView } from '../platform/wire-memory';
import { useGuardedAction } from './actions';
import { Button, Checkbox, Disclosure, Field, FileDrop, TextArea } from './kit';
import { ProblemNotice, Spinner } from './primitives';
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
}

export function BringOverScreen(props: {
  workspaceId: string;
  /** Sets up a workflow from these words, which the person goes on writing there. */
  onGoal: (goal: string) => void;
  onMemory: () => void;
}) {
  const mine = held?.ws === props.workspaceId ? held : undefined;
  const [a, setA] = useState<Arrival | undefined>(mine?.a);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(mine?.chosen ?? NONE);
  const [reading, setReading] = useState(false);
  const [done, setDone] = useState<Outcome | undefined>();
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
  if (reading) return <Spinner label="Reading it in this browser" />;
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
  if (a === undefined)
    return <Choose onFiles={(f) => void read(() => readArrival(f))} onText={(t) => void read(() => readPasted(t, 'file'))} />;
  return (
    <Found
      {...props}
      of={a}
      chosen={chosen}
      onChosen={(ids) => keep(a, ids)}
      onOther={() => {
        held = undefined;
        setA(undefined);
      }}
      onDone={setDone}
    />
  );
}

function Choose(props: { onFiles: (f: File[]) => void; onText: (t: string) => void }) {
  const [text, setText] = useState('');
  const { run } = useGuardedAction();
  const [copied, setCopied] = useState(false);
  return (
    <div className="goals">
      <p className="goals-lede">
        Your assistant knows how you work, and you ask it for the same things again and again. Bring both. XO reads the download here, in
        this browser: nothing is sent until you choose it, and your chats are never sent.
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
        <Disclosure summary="From any assistant, without a download">
          <div className="tm-way">
            <p className="goal-words">Ask it this, then paste its answer here:</p>
            <p className="tm-ask">{ASK_FOR_ALL}</p>
            <div className="goal-acts">
              <Button
                variant="secondary"
                size="sm"
                onClick={() =>
                  void run(async () => {
                    await navigator.clipboard.writeText(ASK_FOR_ALL).then(
                      () => setCopied(true),
                      () => undefined,
                    );
                  })
                }
              >
                {copied ? 'Copied' : 'Copy the question'}
              </Button>
            </div>
            <Field label="Its answer">
              <TextArea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
            </Field>
            <Button
              variant="secondary"
              disabledReason={text.trim() === '' ? 'Paste the answer first.' : undefined}
              onClick={() => props.onText(text)}
            >
              Read it
            </Button>
          </div>
        </Disclosure>
      </section>
    </div>
  );
}

function Found(props: {
  workspaceId: string;
  of: Arrival;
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
  const a = props.of;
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
  const [lines, howTos, docs] = [picked(a.lines), picked(a.howTos), picked(a.docs)];
  const total = lines.length + howTos.length + docs.length;
  const nothing = a.lines.length + a.howTos.length + a.docs.length + a.repeats.length === 0;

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
        const name = /\.(?:md|txt|csv|html?|json)$/i.test(d.name) ? d.name : `${d.name.replace(/\.[a-z0-9]{1,5}$/i, '')}.md`;
        const up = await client.uploadSource(
          props.workspaceId,
          new File([d.text], d.project !== undefined ? `${d.project} - ${name}` : name),
        );
        if (!up.ok) {
          unread.push(d.name);
          continue;
        }
        const c = await client.compileSource(props.workspaceId, up.value.sourceId);
        if (c.ok && c.value.status === 'succeeded') read++;
        else unread.push(d.name);
      }
      props.onDone({
        brought: brought ?? { memory: { lines: [], waiting: [], howTos: [] }, became: [], kept: [] },
        docs: read,
        unread,
      });
    });

  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          {nothing
            ? 'XO found nothing here to bring.'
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
      {a.repeats.length > 0 ? <Repeats of={a.repeats} onGoal={props.onGoal} /> : null}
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
      {a.lines.length + a.howTos.length + a.docs.length > 0 ? (
        <div className="tm-bar">
          <Button variant="primary" loading={busy} disabledReason={total === 0 ? 'Tick something first.' : undefined} onClick={bring}>
            {busy ? step : total === 0 ? 'Add to the team’s memory' : `Add ${formatNumber(total)} to the team’s memory`}
          </Button>
          <p className="sides-meta">Everybody in this workspace will be able to read it.</p>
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

const SHOWN = 5;
function Repeats(props: { of: readonly Repeat[]; onGoal: (goal: string) => void }) {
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
    </section>
  );
}

function Came(props: {
  workspaceId: string;
  outcome: Outcome;
  arrival: Arrival;
  onMemory: () => void;
  onMore: () => void;
  onGoal: (goal: string) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [settled, setSettled] = useState<ReadonlySet<string>>(NONE);
  const b = props.outcome.brought;
  const count = (s: string) => b.became.filter((x) => x.state === s).length + b.kept.filter((x) => x.state === s).length;
  const added = count('added') + count('changed') + props.outcome.docs;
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
        <h2 className="goal-title follow-name">{added === 1 ? 'One thing came over' : `${formatNumber(added)} things came over`}</h2>
        <ul className="due-plain">
          {count('here') > 0 ? <li>{formatNumber(count('here'))} were here already</li> : null}
          {props.outcome.docs > 0 ? (
            <li>{props.outcome.docs === 1 ? 'One document was read' : `${formatNumber(props.outcome.docs)} documents were read`}</li>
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
          <Button variant="primary" onClick={props.onMemory}>
            See the team’s memory
          </Button>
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
