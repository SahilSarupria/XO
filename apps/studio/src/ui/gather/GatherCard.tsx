/**
 * ADR 0146 — what is wanted from people, seen before anybody is asked: a ring for each of them with what is missing, the things to ask as
 * tiles, their page in a phone, and the letter. Every part can be changed by a tap; nobody is asked before the one button.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQueryCache, wsKey } from '../../platform/query';
import type { AskAnswer } from '../../platform/wire-ask';
import type {
  AnswerKindWire,
  GatherAskWire,
  GatherDraftWire,
  GatherNowWire,
  GatherPlanWire,
  MessageWire,
} from '../../platform/wire-gather';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';
import { glide } from '../whole/parts';
import { dayWords, initials, KIND_WORDS, KindArt, n, Phone, Ring, type Part } from './parts';
import { PeopleCard } from './PeopleCard';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/gather.css';

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const KINDS = Object.keys(KIND_WORDS) as AnswerKindWire[];
const FEW = 60;

export function GatherCard(props: { gather: Extract<AskAnswer, { kind: 'gather' }>; see: SeeActions }) {
  const { client } = useSession();
  const { gather: a, see } = props;
  const ws = see.workspaceId;
  const [d, setD] = useState(a.draft);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const asked = useRef(false);
  // from an earlier conversation only the plan is kept: what it means today is looked up
  useEffect(() => {
    if (d !== undefined || asked.current) return;
    asked.current = true;
    void client.lookGather(ws, { plan: a.plan, asked: a.asked, refused: a.refused, doubts: a.doubts, lists: a.lists }).then((r) => {
      if (!r.ok) setProblem(r.problem);
      else if (r.value !== null) setD(r.value);
    });
  }, [client, ws, a, d]);
  if (d !== undefined) return <Draft draft={d} see={see} />;
  return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Looking at who lacks what" />;
}

/** Also opened from a plan, to ask people when they can: whoever opened it hears that they were asked. */
export function Draft(props: { draft: GatherDraftWire; see: SeeActions; onStarted?: (g: GatherNowWire) => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [d, setD] = useState(props.draft);
  const [open, setOpen] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [going, setGoing] = useState<GatherNowWire | undefined>();
  const [words, setWords] = useState<{ first?: MessageWire; remind?: MessageWire }>({});
  if (going !== undefined) return <PeopleCard gathering={going} see={see} />;
  const p = d.plan;
  const list = p.mode === 'list';

  async function change(plan: GatherPlanWire) {
    setBusy('Looking at it again');
    setProblem(undefined);
    const r = await client.lookGather(ws, {
      plan,
      asked: d.asked,
      refused: d.refused,
      doubts: d.doubts,
      ...(d.unsure ? { lists: d.lists.map((l) => l.id) } : {}),
    });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (r.value !== null) glide(() => setD(r.value!));
  }
  async function about(id: string) {
    setBusy('Looking at that list');
    setProblem(undefined);
    const r = await client.lookGather(ws, { text: d.asked, about: id });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    if (r.value !== null) glide(() => setD({ ...r.value!, unsure: true, lists: d.lists }));
  }
  const setAsks = (asks: readonly GatherAskWire[]) => void change({ ...p, asks });
  const nextId = () => `a${Math.max(0, ...p.asks.map((x) => Number(x.id.slice(1)) || 0)) + 1}`;
  const out = (id: string) => {
    setOpen(undefined);
    // what stood on a file that is not asked for any more is asked by itself
    setAsks(
      p.asks
        .filter((x) => x.id !== id)
        .map((x) => {
          const { on, ...rest } = x;
          return on === id ? rest : x;
        }),
    );
  };
  async function start(how: 'mail' | 'links') {
    setProblem(undefined);
    let sendFrom: string | undefined;
    if (how === 'mail') {
      const accounts = await client.emailAccounts(ws);
      sendFrom = accounts.ok ? accounts.value.find((x) => x.state === 'active')?.credentialId : undefined;
    }
    setBusy(how === 'mail' ? 'Writing the letters' : 'Making the links');
    const letters = {
      ...(words.first !== undefined ? { first: words.first } : {}),
      ...(words.remind !== undefined ? { remind: words.remind } : {}),
    };
    const r = await client.startGather(ws, {
      plan: p,
      asked: d.asked,
      how,
      ...(sendFrom !== undefined ? { sendFrom } : {}),
      ...(how === 'mail' && Object.keys(letters).length > 0 ? { letters } : {}),
    });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    for (const k of ['gatherings', 'whole-jobs', 'constructed-workflows', 'constructed-runs-recent']) cache?.invalidate(wsKey(ws, k));
    see.onDecided();
    props.onStarted?.(r.value);
    glide(() => setGoing(r.value));
  }

  const withMail = d.people.filter((x) => x.mail).length + (d.more > 0 ? d.more : 0);
  const none = d.count - withMail;
  const have = Math.max(0, d.meant - d.count);
  const canMail = list && d.canMail && !d.noPlace && withMail > 0;
  const mayStart = see.canAuthor;
  const ready = d.cannot === undefined && p.asks.length > 0 && (!list || d.count > 0);
  const total = p.asks.length;
  const parts = (missing: number): Part[] =>
    Array.from({ length: Math.max(1, total) }, (_x, i) => (i < total - missing ? 'in' : 'missing'));

  return (
    <article className="wy-card ga-card" aria-label={`Ask people: ${p.name}`} aria-busy={busy !== undefined}>
      <header className="ga-head">
        <span className="ga-badge" aria-hidden="true">
          <Icon name="hand" size={18} />
        </span>
        <h4>{p.name}</h4>
        <Until day={p.until} busy={busy !== undefined} onDay={(until) => void change(withDay(p, until))} />
      </header>

      {d.unsure ? (
        <div className="wj-which" role="group" aria-label="Who do you mean?">
          <p>Who do you mean?</p>
          <div>
            {d.lists.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={l.id === d.list?.id}
                disabled={busy !== undefined}
                onClick={() => void about(l.id)}
              >
                {l.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {list ? (
        <section className="ga-who" aria-label="Who is asked">
          <p className="ga-big">
            <b>{d.count.toLocaleString('en-GB')}</b> of {d.meant.toLocaleString('en-GB')}
            <small>
              {d.count === 0 ? 'Nobody lacks any of this' : p.check === true ? 'to look at what we have' : 'lack something'}
              {d.list !== undefined ? ` · ${d.list.name}${d.who !== 'everybody on it' ? `, ${d.who}` : ''}` : ''}
            </small>
          </p>
          <div className="ga-wall" data-small={d.meant > FEW} aria-hidden="true">
            {d.people.slice(0, FEW).map((x) => (
              <Ring
                key={x.id}
                parts={parts(x.missing)}
                size={d.meant > FEW ? 26 : 38}
                {...(d.meant > FEW ? {} : { text: initials(x.label) })}
              />
            ))}
            {Array.from({ length: Math.max(0, Math.min(have, FEW - Math.min(FEW, d.people.length))) }, (_x, i) => (
              <Ring key={`h${i}`} parts={parts(0)} size={d.meant > FEW ? 26 : 38} done off />
            ))}
            {d.meant > FEW ? <small>+{(d.meant - FEW).toLocaleString('en-GB')}</small> : null}
          </div>
        </section>
      ) : (
        <p className="ga-big">
          <Icon name="link" size={22} />
          <strong>One link</strong>
          <small>Anybody who has it can answer. Each answer is a row of a new list.</small>
        </p>
      )}

      <section aria-label="What is asked">
        <ul className="ga-asks">
          {p.asks.map((x) => (
            <li key={x.id} data-open={open === x.id}>
              <button
                type="button"
                className="ga-ask"
                aria-expanded={open === x.id}
                disabled={busy !== undefined}
                onClick={() => setOpen((o) => (o === x.id ? undefined : x.id))}
              >
                <KindArt kind={x.kind} />
                <b>{x.title}</b>
                {x.on !== undefined ? (
                  <small>read from it</small>
                ) : list && d.lack[x.id] !== undefined ? (
                  <small>{d.lack[x.id]!.toLocaleString('en-GB')} missing</small>
                ) : (
                  <small>{KIND_WORDS[x.kind]}</small>
                )}
              </button>
            </li>
          ))}
          {d.offers.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className="ga-ask"
                data-ghost="true"
                disabled={busy !== undefined}
                onClick={() => setAsks([...p.asks, o])}
              >
                <Icon name="plus" size={20} />
                <b>{o.title}</b>
                <small>worth asking too</small>
              </button>
            </li>
          ))}
          {total < 12 ? (
            <li>
              <button
                type="button"
                className="ga-ask"
                data-ghost="true"
                disabled={busy !== undefined}
                onClick={() => {
                  const id = nextId();
                  setD((x) => ({ ...x, plan: { ...x.plan, asks: [...x.plan.asks, { id, title: '', question: '', kind: 'text' }] } }));
                  setOpen(id);
                }}
              >
                <Icon name="plus" size={20} />
                <b>Something else</b>
                <small>your own question</small>
              </button>
            </li>
          ) : null}
        </ul>
        {p.asks.map((x) =>
          open === x.id ? (
            <EditAsk
              key={x.id}
              ask={x}
              busy={busy !== undefined}
              onKeep={(y) => {
                setOpen(undefined);
                setAsks(p.asks.map((z) => (z.id === x.id ? y : z)));
              }}
              onOut={() =>
                x.title === ''
                  ? (setD((q) => ({ ...q, plan: { ...q.plan, asks: q.plan.asks.filter((z) => z.id !== x.id) } })), setOpen(undefined))
                  : out(x.id)
              }
            />
          ) : null,
        )}
      </section>

      {d.pages.length > 0 ? (
        <div className="ga-view">
          <Phone
            pages={d.pages}
            who={d.letters !== undefined ? `The page of ${d.letters.like}. Tap through it.` : 'The page. Tap through it.'}
          />
          {canMail && d.letters !== undefined ? (
            <div className="ga-letters">
              <Letter
                wording={words.first ?? d.letters.first}
                headers={d.letters.headers}
                row={d.letters.row}
                columns={d.columns}
                many={withMail}
                {...(see.canManage ? { onChange: (m: MessageWire) => setWords((w) => ({ ...w, first: m })) } : {})}
              />
              {d.remind !== undefined ? (
                <Remind
                  days={d.remind.days}
                  most={d.remind.most}
                  busy={busy !== undefined}
                  onDays={(again) => void change({ ...p, again })}
                />
              ) : (
                <p className="wy-soft">No reminder: the day is too near.</p>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {d.refused.length > 0 ? (
        <p className="pic-left" role="note">
          <Icon name="shield" size={15} />
          Not asked for through a link: {d.refused.join(', ').toLowerCase()}. Whoever got hold of it could pay or sign in with it.
        </p>
      ) : null}
      {d.doubts.length > 0 ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          Not used: {d.doubts.map((x) => `“${x}”`).join(', ')}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}

      {d.cannot !== undefined ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          It cannot start yet: {d.cannot}.
        </p>
      ) : !ready ? null : !mayStart ? (
        <p className="wy-soft">Somebody who may set up work here starts it.</p>
      ) : (
        <div className="wy-go ga-go">
          {canMail && see.canManage ? (
            <button type="button" className="wy-main" disabled={busy !== undefined} onClick={() => void start('mail')}>
              <Icon name="mail" size={17} />
              Write to {n(withMail, 'person', 'people')}
            </button>
          ) : null}
          <button
            type="button"
            className={canMail && see.canManage ? 'chat-link' : 'wy-main'}
            disabled={busy !== undefined}
            onClick={() => void start('links')}
          >
            {canMail && see.canManage ? null : <Icon name="link" size={17} />}
            {!list ? 'Make the link' : canMail && see.canManage ? 'Only make the links' : `Make ${n(d.count, 'link')}`}
          </button>
          <span className="wy-soft">
            {canMail && see.canManage
              ? `You read ${withMail === 1 ? 'it' : 'them'} before any goes.${none > 0 ? ` ${none} with no address: you get their link.` : ''}`
              : list
                ? d.noPlace && d.canMail
                  ? 'XO has no public address yet, so it cannot write to them. You send the links.'
                  : 'You send each their own.'
                : 'It works until you close it.'}
          </span>
        </div>
      )}
    </article>
  );
}
function withDay(p: GatherPlanWire, until: string | undefined): GatherPlanWire {
  const { until: _u, ...rest } = p;
  return until === undefined ? rest : { ...rest, until };
}

function Until(props: { day: string | undefined; busy: boolean; onDay: (d: string | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (d: string | undefined) => {
    setOpen(false);
    props.onDay(d);
  };
  return (
    <div className="wj-round">
      <button
        type="button"
        className="wy-part"
        data-kind="when"
        aria-expanded={open}
        disabled={props.busy}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name="clock" size={14} />
        {props.day !== undefined ? `By ${dayWords(props.day)}` : 'By when?'}
      </button>
      {open ? (
        <div className="wj-choose" role="group" aria-label="By when">
          {(
            [
              ['In 3 days', iso(3)],
              ['In a week', iso(7)],
              ['In two weeks', iso(14)],
            ] as const
          ).map(([w, x]) => (
            <button key={w} type="button" aria-pressed={x === props.day} onClick={() => pick(x)}>
              {w}
            </button>
          ))}
          <label className="ga-day">
            <span>A day</span>
            <input
              type="date"
              min={iso(0)}
              max={iso(180)}
              defaultValue={props.day ?? ''}
              onChange={(e) => (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value) && e.target.value >= iso(0) ? pick(e.target.value) : undefined)}
            />
          </label>
          {props.day !== undefined ? (
            <button type="button" onClick={() => pick(undefined)}>
              No day
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
function Remind(props: { days: number; most: number; busy: boolean; onDays: (d: number) => void }) {
  return (
    <div className="ga-remind">
      <Icon name="clock" size={17} />
      <span>
        <b>Reminder every {props.days === 1 ? 'day' : n(props.days, 'day')}</b>
        <small>{props.most === 1 ? 'Once' : `${props.most} times at most`}, only what is still missing</small>
      </span>
      <span className="wj-stepper">
        <button
          type="button"
          aria-label="A day sooner"
          disabled={props.busy || props.days <= 1}
          onClick={() => props.onDays(props.days - 1)}
        >
          <Icon name="minus" size={16} />
        </button>
        <button
          type="button"
          aria-label="A day later"
          disabled={props.busy || props.days >= 30}
          onClick={() => props.onDays(props.days + 1)}
        >
          <Icon name="plus" size={16} />
        </button>
      </span>
    </div>
  );
}

/** One thing to ask, changed: how it reads, what kind of answer it takes, and what there is to choose from. */
function EditAsk(props: { ask: GatherAskWire; busy: boolean; onKeep: (a: GatherAskWire) => void; onOut: () => void }) {
  const { ask: a } = props;
  const [question, setQuestion] = useState(a.question);
  const [title, setTitle] = useState(a.title);
  const [kind, setKind] = useState(a.kind);
  const [choices, setChoices] = useState((a.choices ?? []).join(', '));
  const [none, setNone] = useState(a.none === true);
  const all = [
    ...new Set(
      choices
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x !== ''),
    ),
  ];
  const name = (
    title.trim() !== ''
      ? title.trim()
      : question
          .trim()
          .replace(/^your\s+/i, '')
          .replace(/[?.!]+$/, '')
  )
    .replace(/^./, (c) => c.toUpperCase())
    .slice(0, 60);
  const good = question.trim() !== '' && name !== '' && (kind !== 'choice' || all.length >= 2);
  const keep = () => {
    const { choices: _c, other, none: _n, day, on, ...rest } = a;
    props.onKeep({
      ...rest,
      title: name,
      question: question.trim(),
      kind,
      ...(kind === 'choice' ? { choices: all.slice(0, 12), ...(other === true ? { other: true as const } : {}) } : {}),
      ...(kind === 'date' && day !== undefined ? { day } : {}),
      ...(kind !== 'file' && on !== undefined ? { on } : {}),
      ...(none ? { none: true as const } : {}),
    });
  };
  return (
    <form
      className="ga-edit"
      onSubmit={(e) => {
        e.preventDefault();
        if (good) keep();
      }}
    >
      <label>
        <span>The question they read</span>
        <input
          value={question}
          maxLength={200}
          autoFocus={a.title === ''}
          placeholder="Your …"
          onChange={(e) => setQuestion(e.target.value)}
        />
      </label>
      <div className="ga-kinds" role="radiogroup" aria-label="What they answer with">
        {KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={k === kind} onClick={() => setKind(k)}>
            <KindArt kind={k} size={22} />
            <span>{KIND_WORDS[k]}</span>
          </button>
        ))}
      </div>
      {kind === 'choice' ? (
        <label>
          <span>To choose from, with commas</span>
          <input value={choices} placeholder="Red, Green, Blue" onChange={(e) => setChoices(e.target.value)} />
        </label>
      ) : null}
      {a.column === undefined ? (
        <label>
          <span>What the column is called</span>
          <input value={title} maxLength={60} placeholder={name} onChange={(e) => setTitle(e.target.value)} />
        </label>
      ) : null}
      {kind !== 'file' && kind !== 'yes_no' ? (
        <label className="wy-mail">
          <input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} />
          “None” is an answer too
        </label>
      ) : null}
      <div className="wy-go">
        <button type="submit" className="ask-wait-go" disabled={props.busy || !good}>
          Keep it
        </button>
        <button type="button" className="chat-link" disabled={props.busy} onClick={props.onOut}>
          Take it out
        </button>
      </div>
    </form>
  );
}
