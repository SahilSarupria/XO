/**
 * ADR 0133 — say what you want, see the ways. What XO understood is one sentence of parts to tap; the ways stand under it, the best first
 * and open, each as a row of pictures with what it takes; one tap sets it up. Whatever leaves is read and approved right here.
 */
import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQueryCache, wsKey } from '../../platform/query';
import type { WantWire, WantedRows, WayWire, WaysWire } from '../../platform/wire-ways';
import type { WorkflowDesignView } from '../../platform/wire-constructed';
import { Icon, type IconName } from '../icons';
import { loadedValue, ProblemNotice, Spinner, useLoad } from '../primitives';
import { useSession } from '../session';
import { PlanApproval } from '../TasksSection';
import { PlanCard } from '../whole/PlanCard';
import type { WholeWire } from '../../platform/wire-whole';
import type { SeeActions } from '../pictures/AskCards';
import { Rows } from '../pictures/Picture';
import { Letter, type Wording } from './Letter';
import { Field, Say } from './Say';
import '../../styles/pictures.css';
import '../../styles/ways.css';

const ICON: Readonly<Record<string, IconName>> = {
  list: 'table',
  filter: 'filter',
  mail: 'mail',
  check: 'hand',
  eye: 'eye',
  bell: 'bell',
  goal: 'goal',
  out: 'out',
  clock: 'clock',
  table: 'table',
  pen: 'pen',
};
const OF: Readonly<Record<string, IconName>> = { reach: 'mail', list: 'table', watch: 'bell', aim: 'goal', hand: 'out' };
const n = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-GB')} ${k === 1 ? one : many}`;
const long = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 > 0 ? ` ${min % 60} min` : ''}`);

/** A way as a row of pictures, from the list to what comes out of it. */
export function Strip(props: { strip: WayWire['strip'] }) {
  return (
    <ol className="wy-strip" aria-label="How it goes">
      {props.strip.map((s, i) => (
        <li key={`${s.icon}-${i}`}>
          <span data-icon={s.icon}>
            <Icon name={ICON[s.icon] ?? 'dots'} size={18} />
          </span>
          <small>{s.label}</small>
        </li>
      ))}
    </ol>
  );
}

/** What it takes of a person beside what it would take by hand, as two lengths. */
function Time(props: { yours: number; byHand: number }) {
  const share = Math.max(3, Math.round((props.yours / props.byHand) * 100));
  return (
    <dl className="wy-time">
      <div>
        <dt>You</dt>
        <dd>
          <i style={{ width: `${Math.min(100, share)}%` }} />
          {long(props.yours)}
        </dd>
      </div>
      <div data-hand="true">
        <dt>By hand</dt>
        <dd>
          <i style={{ width: '100%' }} />
          {long(props.byHand)}
        </dd>
      </div>
    </dl>
  );
}

/** A file somebody opens in a spreadsheet: nothing in it is taken for a formula. */
export function csvOf(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (v: string) => `"${(/^[=+@\t\r]|^-(?![\d.,]+$)/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  return `\ufeff${[headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Stage =
  | { readonly at: 'choose' }
  | { readonly at: 'busy'; readonly words: string }
  | { readonly at: 'check'; readonly design: WorkflowDesignView }
  | { readonly at: 'decide'; readonly workflowId: string; readonly runId: string }
  | { readonly at: 'set'; readonly workflowId: string; readonly words: string }
  | { readonly at: 'rows'; readonly rows: WantedRows }
  | { readonly at: 'watching'; readonly watchId: string; readonly name: string; readonly mail: boolean }
  | { readonly at: 'aimed'; readonly title: string };

export function WaysCard(props: { ways: WaysWire; see: SeeActions }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const [w, setW] = useState(props.ways);
  const [counting, setCounting] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [open, setOpen] = useState<string | undefined>();
  const [own, setOwn] = useState<Wording | undefined>();
  const [stage, setStage] = useState<Stage>({ at: 'choose' });
  const [whole, setWhole] = useState<WholeWire | undefined>();
  const want = w.want;

  if (whole !== undefined) return <PlanCard whole={whole} see={see} />;
  /** ADR 0142: from one email to everybody to a job that is seen to its end. */
  async function through() {
    if (want === undefined || w.list === undefined) return;
    setCounting(true);
    setProblem(undefined);
    const r = await client.lookWhole(see.workspaceId, {
      asked: w.asked,
      through: true,
      plan: {
        name: w.list.name,
        about: want.about,
        where: want.where,
        ...(want.top !== undefined ? { top: want.top } : {}),
        start: want.when.kind === 'every' ? want.when : { kind: 'now' },
        stops: [
          {
            id: 's1',
            do: 'write',
            letter: 'first',
            who: 'all',
            when: { kind: 'then' },
            ...(want.say !== undefined ? { say: want.say } : {}),
            ...(own !== undefined ? { message: own } : {}),
          },
        ],
      },
    });
    setCounting(false);
    if (!r.ok) return setProblem(r.problem);
    if (r.value !== null) setWhole(r.value);
  }
  async function look(ask: { readonly want: WantWire } | { readonly about: string }) {
    setCounting(true);
    setProblem(undefined);
    const r = await client.ways(see.workspaceId, 'want' in ask ? { want: ask.want, asked: w.asked } : { text: w.asked, about: ask.about });
    setCounting(false);
    if (!r.ok) return setProblem(r.problem);
    if (r.value === null) return;
    // what was said and not used, and what XO cannot do, stay true of the same words
    setW(
      'want' in ask
        ? {
            ...r.value,
            unused: w.unused,
            ...(w.gap !== undefined ? { gap: w.gap } : {}),
            ...(w.channel !== undefined ? { channel: w.channel } : {}),
          }
        : r.value,
    );
    setStage({ at: 'choose' });
    setOpen(undefined);
  }

  if (want === undefined || w.rows === undefined)
    return (
      <div className="wy-card" aria-busy={counting}>
        <p className="ask-mean-q">What is this about?</p>
        <ul className="ask-tiles" aria-label="Choose one">
          {w.lists.map((l) => (
            <li key={l.id}>
              <button type="button" disabled={counting} onClick={() => void look({ about: l.id })}>
                <Icon name="table" size={18} />
                {l.name}
              </button>
            </li>
          ))}
        </ul>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      </div>
    );

  const way = w.ways.find((x) => x.id === open) ?? w.ways[0];
  const wanted = (x: WayWire): WantWire => ({ ...want, act: x.act, ...(x.where !== undefined ? { where: x.where } : {}) });
  const wording = own ?? w.message;
  const again = want.when.kind !== 'now';

  async function setUp(x: WayWire, d?: WorkflowDesignView) {
    setProblem(undefined);
    let design = d;
    if (design === undefined) {
      setStage({ at: 'busy', words: x.act === 'reach' ? 'Writing them' : 'Putting it together' });
      const made = await client.designWay(see.workspaceId, {
        want: wanted(x),
        ...(x.act === 'reach' && wording !== undefined ? { message: wording } : {}),
        ...(x.destination !== undefined ? { destination: x.destination } : {}),
      });
      if (!made.ok) return fail(made.problem);
      design = made.value[0]!;
      if (design.warnings.length > 0) return setStage({ at: 'check', design });
    }
    setStage({ at: 'busy', words: 'Setting it up' });
    const wf = await client.approveDesign(see.workspaceId, design.designId, design.digest, design.warnings.length > 0);
    if (!wf.ok) return fail(wf.problem);
    // it sends from the one mailbox that is connected; nothing goes before the emails were read and approved below
    if (x.act === 'reach') {
      const accounts = await client.emailAccounts(see.workspaceId);
      const from = accounts.ok ? accounts.value.find((a) => a.state === 'active') : undefined;
      if (from !== undefined) await client.setPlanSending(see.workspaceId, wf.value, 'on', from.credentialId);
    }
    cache?.invalidate(wsKey(see.workspaceId, 'constructed-workflows'));
    if (again) return setStage({ at: 'set', workflowId: wf.value, words: w.words.when.replace(/ \(.*\)$/, '') });
    await start(wf.value);
  }
  async function start(workflowId: string) {
    setStage({ at: 'busy', words: 'Getting them ready' });
    const r = await client.runConstructed(see.workspaceId, workflowId);
    if (!r.ok) return fail(r.problem);
    const run = r.value.run;
    if (run === undefined) return setStage({ at: 'set', workflowId, words: 'when there is a row like this' });
    setStage({ at: 'decide', workflowId, runId: run.runId });
  }
  const fail = (p: ApiProblem) => {
    setProblem(p);
    setStage({ at: 'choose' });
  };
  async function showRows(x: WayWire) {
    setProblem(undefined);
    setStage({ at: 'busy', words: 'Getting the rows' });
    const r = await client.wantedRows(see.workspaceId, wanted(x));
    if (!r.ok) return fail(r.problem);
    setStage({ at: 'rows', rows: r.value });
  }
  async function watch(x: WayWire) {
    setProblem(undefined);
    setStage({ at: 'busy', words: 'Having a look' });
    const r = await client.keepWatch(see.workspaceId, { kind: 'rows', want: wanted(x) });
    if (!r.ok) return fail(r.problem);
    cache?.invalidate(wsKey(see.workspaceId, 'watches'));
    setStage({ at: 'watching', watchId: r.value.watchId, name: r.value.name, mail: r.value.mail });
  }

  return (
    <article className="wy-card" aria-label="Ways to it" aria-busy={counting || stage.at === 'busy'}>
      <Say ways={w} want={want} busy={counting} onChange={(next) => void look({ want: next })} onList={(about) => void look({ about })} />
      <Field of={w.rows.of} count={w.rows.count} />
      <Notes ways={w} />
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}

      {stage.at === 'choose' && way !== undefined ? (
        <>
          <section className="wy-way" data-best={way.best} aria-label={way.title}>
            <header>
              <h4>{way.title}</h4>
              {way.best ? <em>Best for this</em> : null}
            </header>
            <Strip strip={way.strip} />
            <p className="wy-does">{way.does}</p>
            {way.byHand !== undefined && way.byHand > way.yours ? <Time yours={way.yours} byHand={way.byHand} /> : null}
            {way.left.length > 0 ? (
              <p className="pic-left" role="note">
                <Icon name="warn" size={14} />
                {way.left.map((l) => `${n(l.count, 'row')} left out: ${l.why}`).join('; ')}
              </p>
            ) : null}
            {way.act === 'reach' && wording !== undefined && way.first !== undefined ? (
              <Letter
                wording={wording}
                headers={way.first.headers}
                row={way.first.row}
                columns={w.columns}
                many={way.reaches}
                {...(see.canManage ? { onChange: setOwn } : {})}
              />
            ) : null}
            {way.act === 'aim' ? (
              <Aim
                ways={w}
                want={wanted(way)}
                see={see}
                onSet={(title) => {
                  cache?.invalidate(wsKey(see.workspaceId, 'kept-goals'));
                  setStage({ at: 'aimed', title });
                }}
              />
            ) : (
              <Go
                way={way}
                again={again}
                see={see}
                onGo={() => void (way.act === 'watch' ? watch(way) : way.act === 'list' ? showRows(way) : setUp(way))}
              />
            )}
            {way.act === 'reach' && way.reaches > 0 && see.canManage && want.when.kind !== 'new' ? (
              <button type="button" className="wj-through" disabled={counting} onClick={() => void through()}>
                <Icon name="split" size={20} />
                <span>
                  <b>See it through</b>
                  <small>Remind who is left, thank who is done, until nobody is open</small>
                </span>
              </button>
            ) : null}
            {way.because.length > 0 ? (
              <ul className="wy-because" aria-label="Why this one">
                {way.because.map((b) => (
                  <li key={b}>
                    <Icon name="check" size={13} />
                    {b}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
          {w.ways.length > 1 ? (
            <ul className="wy-others" aria-label="Other ways">
              {w.ways
                .filter((x) => x.id !== way.id)
                .map((x) => (
                  <li key={x.id}>
                    <button type="button" onClick={() => setOpen(x.id)}>
                      <span>
                        <Icon name={OF[x.act] ?? 'dots'} size={20} />
                      </span>
                      <b>{x.title}</b>
                      <small>
                        {x.act === 'reach' ? n(x.reaches, 'email') : x.yours === 0 ? 'no work for you' : `${long(x.yours)} of yours`}
                      </small>
                    </button>
                  </li>
                ))}
            </ul>
          ) : null}
        </>
      ) : null}

      {stage.at === 'busy' ? <Spinner label={stage.words} /> : null}
      {stage.at === 'check' ? (
        <div className="wy-after" role="group" aria-label="Look at this first">
          <h4>
            <Icon name="warn" size={18} /> Look at this first
          </h4>
          <ul>
            {stage.design.warnings.map((x) => (
              <li key={x}>{`${x.charAt(0).toUpperCase()}${x.slice(1)}`}</li>
            ))}
          </ul>
          <div className="wy-go">
            <button type="button" className="wy-main" onClick={() => way !== undefined && void setUp(way, stage.design)}>
              That is fine, go on
            </button>
            <button type="button" className="chat-link" onClick={() => setStage({ at: 'choose' })}>
              Back
            </button>
          </div>
        </div>
      ) : null}
      {stage.at === 'decide' ? (
        <div className="wy-after" role="group" aria-label="Yours to decide">
          <PlanApproval
            workspaceId={see.workspaceId}
            plan={{ workflowId: stage.workflowId, runId: stage.runId, name: '', approvalId: '', at: '', summary: '', digest: '' }}
            canManage={see.canManage}
            role={see.role}
            onDecided={see.onDecided}
          />
        </div>
      ) : null}
      {stage.at === 'set' ? (
        <Settled title={`Set: ${stage.words}`} line="You see what it would send, and say yes, each time.">
          <button type="button" className="ask-wait-go" onClick={() => void start(stage.workflowId)}>
            Do it now as well
          </button>
          <button type="button" className="chat-link" onClick={() => see.open('work')}>
            See it in Workflows
          </button>
        </Settled>
      ) : null}
      {stage.at === 'rows' ? (
        <section className="wy-after" aria-label="The rows">
          {stage.rows.rows.length > 0 ? (
            <Rows label={`Rows of ${w.list?.name ?? 'the list'}`} columns={stage.rows.headers} rows={stage.rows.rows.slice(0, 200)} />
          ) : (
            <p>No row is like that today.</p>
          )}
          {stage.rows.count > 200 ? (
            <p className="wy-soft">The first 200 of {stage.rows.count.toLocaleString('en-GB')}. The file has them all, up to 2,000.</p>
          ) : null}
          <div className="wy-go">
            {stage.rows.rows.length > 0 ? (
              <button
                type="button"
                className="wy-main"
                onClick={() =>
                  save(
                    `${(w.list?.name ?? 'list').replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'list'}.csv`,
                    csvOf(stage.rows.headers, stage.rows.rows),
                  )
                }
              >
                <Icon name="out" size={16} />
                Download
              </button>
            ) : null}
            <button type="button" className="chat-link" onClick={() => setStage({ at: 'choose' })}>
              Back to the ways
            </button>
          </div>
        </section>
      ) : null}
      {stage.at === 'watching' ? (
        <Watching stage={stage} see={see} again={want.when.kind === 'every'} onMail={(mail) => setStage({ ...stage, mail })} />
      ) : null}
      {stage.at === 'aimed' ? (
        <Settled title={stage.title} line="Counted every day until it is there.">
          <button type="button" className="ask-wait-go" onClick={() => see.open('goals')}>
            Open goals
          </button>
          {w.ways.some((x) => x.act === 'reach' && x.reaches > 0) ? (
            <button
              type="button"
              className="chat-link"
              onClick={() => {
                setOpen('reach');
                setStage({ at: 'choose' });
              }}
            >
              And do something about it now
            </button>
          ) : null}
        </Settled>
      ) : null}
    </article>
  );
}

/** What was said and not used, what XO cannot do, and whose address is missing: said beside the rows, never passed over. */
function Notes(props: { ways: WaysWire }) {
  const { ways: w } = props;
  const lines = [
    ...(w.lost ? ['There was a “not” XO did not understand, so these may be more than you meant. Look at the list first.'] : []),
    ...(w.gap !== undefined ? [`XO cannot ${w.gap} for you. Here is what it can do with the rows it is about.`] : []),
    ...(w.noAddress !== undefined ? [`There is no address for ${w.noAddress} in this list, so XO offers no email.`] : []),
    ...(w.channel === 'text' ? ['XO sends no text messages. It can email them, or give you the list.'] : []),
    ...(w.channel === 'call' ? ['XO makes no calls. It gives you the list of who to call.'] : []),
    ...(w.unused.length > 0 ? [`Not used: ${w.unused.map((u) => `“${u}”`).join(', ')}`] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <ul className="wy-notes" aria-label="What XO left out">
      {lines.map((l) => (
        <li key={l}>
          <Icon name="warn" size={14} />
          {l}
        </li>
      ))}
    </ul>
  );
}

function Go(props: { way: WayWire; again: boolean; see: SeeActions; onGo: () => void }) {
  const { way, see } = props;
  const { client } = useSession();
  const reach = way.act === 'reach';
  const accounts = useLoad(
    () => (reach ? client.emailAccounts(see.workspaceId) : Promise.resolve({ ok: true as const, value: [] })),
    [see.workspaceId, reach],
  );
  const from = (loadedValue(accounts.state) ?? []).find((a) => a.state === 'active');
  const acts = reach || way.act === 'hand';
  if (acts && !see.canManage) return <p className="wy-soft">Somebody who manages this workspace sets this up.</p>;
  if (reach && way.reaches === 0) return <p className="wy-soft">Nobody to write to today.</p>;
  const words = reach
    ? props.again
      ? 'Set it up'
      : way.reaches === 1
        ? 'Write it'
        : `Write the ${way.reaches.toLocaleString('en-GB')} emails`
    : way.act === 'hand'
      ? 'Get them ready'
      : way.act === 'watch'
        ? 'Tell me'
        : 'Show me';
  return (
    <>
      <div className="wy-go">
        <button type="button" className="wy-main" onClick={props.onGo}>
          <Icon name={OF[way.act] ?? 'check'} size={17} />
          {words}
        </button>
        {acts ? <span className="wy-soft">You read them before anything goes.</span> : null}
      </div>
      {reach && from?.accountLabel !== undefined ? <p className="wy-soft">From {from.accountLabel}</p> : null}
      {way.needs.map((x) => (
        <p key={x.what} className="wy-soft">
          Still needed: {x.what}.{' '}
          {x.where === 'mail' ? (
            <button type="button" className="chat-link" onClick={() => see.open('settings', 'Connected accounts')}>
              Connect one
            </button>
          ) : null}{' '}
          Without it the emails are kept as drafts.
        </p>
      ))}
    </>
  );
}

function Watching(props: { stage: Extract<Stage, { at: 'watching' }>; see: SeeActions; again: boolean; onMail: (on: boolean) => void }) {
  const { client } = useSession();
  const { stage, see } = props;
  return (
    <Settled
      title="XO is looking"
      line={
        props.again
          ? `${stage.name}. You hear it at the time you said.`
          : `${stage.name}. You hear it once for each new one, and when XO cannot look any more.`
      }
    >
      <label className="wy-mail">
        <input
          type="checkbox"
          checked={stage.mail}
          onChange={(e) => {
            const mail = e.target.checked;
            void client.changeWatch(see.workspaceId, stage.watchId, { mail }).then((r) => (r.ok ? props.onMail(mail) : undefined));
          }}
        />
        By email as well
      </label>
    </Settled>
  );
}

export function Settled(props: { title: string; line: string; children?: React.ReactNode }) {
  return (
    <div className="wy-settled" role="status">
      <span className="wy-tick">
        <Icon name="check" size={20} />
      </span>
      <div>
        <h4>{props.title}</h4>
        <p>{props.line}</p>
        <div className="wy-go">{props.children}</div>
      </div>
    </div>
  );
}

/** Where the number should be, with a thumb. It starts from the number as it is. */
function Aim(props: { ways: WaysWire; want: WantWire; see: SeeActions; onSet: (title: string) => void }) {
  const { client } = useSession();
  const { ways: w, want, see } = props;
  const now = w.rows!.count;
  const up = want.direction === 'up';
  const most = up ? Math.max(now * 2, now + 10) : now;
  const [to, setTo] = useState(up ? Math.min(most, now + Math.max(1, Math.ceil(now / 4))) : Math.floor(now / 2));
  const [by, setBy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [busy, setBusy] = useState(false);
  if (!see.canAuthor) return <p className="wy-soft">Somebody who may set up work here sets goals.</p>;
  if (!up && now === 0) return <p className="wy-soft">There are none today: nothing to bring down.</p>;
  const what = `${w.list?.name ?? 'Rows'}${w.words.where.length > 0 ? `, ${w.words.where.join(', ')}` : ''}`;
  async function set() {
    setBusy(true);
    setProblem(undefined);
    const title = `${what.slice(0, 160)}: at ${up ? 'least' : 'most'} ${to.toLocaleString('en-GB')}`;
    const r = await client.setGoal(see.workspaceId, {
      title,
      measure: { kind: 'rows', want },
      direction: up ? 'up_to' : 'down_to',
      target: to,
      ...(by !== '' ? { by } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    props.onSet(title);
  }
  return (
    <div className="wy-aim">
      <div className="wy-aim-row">
        <span>
          <b>{now.toLocaleString('en-GB')}</b> now
        </span>
        <Icon name="chevron" size={18} />
        <span data-to="true">
          <b>{to.toLocaleString('en-GB')}</b> {up ? 'or more' : 'or fewer'}
        </span>
      </div>
      <input
        type="range"
        min={up ? now + 1 : 0}
        max={up ? most : Math.max(0, now - 1)}
        value={to}
        aria-label="How many it should be"
        aria-valuetext={`${to}`}
        onChange={(e) => setTo(Number(e.target.value))}
      />
      <label className="wy-by">
        by <input type="date" value={by} onChange={(e) => setBy(e.target.value)} aria-label="By when, if you like" />
      </label>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="wy-go">
        <button type="button" className="wy-main" disabled={busy} onClick={() => void set()}>
          <Icon name="goal" size={17} />
          Make it a goal
        </button>
      </div>
    </div>
  );
}
