/**
 * ADR 0148 to 0151 — who goes where and when, as a picture one can put a finger on. Rules are tiles that are switched, somebody is followed
 * through the plan by a tap, an open place says who could take it, and everybody hears their own part after a person's yes.
 */
import { useEffect, useMemo, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { GatherDraftWire, MessageWire } from '../../platform/wire-gather';
import type { ChangedWire, CouldWire, HintWire, PartLetterWire, PlacingLineWire, PlacingWire, RuleWire } from '../../platform/wire-placing';
import { Draft } from '../gather/GatherCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';
import { Decide } from '../whole/LineCard';
import { glide } from '../whole/parts';
import { Board, type Spot } from './Boards';
import { Settings } from './Settings';
import { clock, dayShort, Disc, lettersOf, n, PlanSign, RuleArt, spanWords } from './parts';
import '../../styles/ways.css';
import '../../styles/whole.css';
import '../../styles/placing.css';

/** Every card of one plan in a conversation; the last of them is the plan, the others say what was done to it then. */
interface Shown {
  readonly el: HTMLElement;
  readonly look: () => void;
}
const cards = new Map<string, Set<Shown>>();
function useLast(id: string): { readonly ref: (el: HTMLElement | null) => void; readonly last: boolean } {
  const [last, setLast] = useState(true);
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const log = el?.closest('.chat-log');
    if (el === null || log === null || log === undefined) return;
    const all = cards.get(id) ?? new Set<Shown>();
    cards.set(id, all);
    const me: Shown = {
      el,
      look: () =>
        setLast(
          ![...all].some(
            (x) => x !== me && log.contains(x.el) && (el.compareDocumentPosition(x.el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          ),
        ),
    };
    all.add(me);
    for (const x of all) x.look();
    return () => {
      all.delete(me);
      for (const x of all) x.look();
    };
  }, [id, el]);
  return { ref: setEl, last };
}

export function PlacingById(props: {
  placingId: string;
  name: string;
  see: SeeActions;
  said?: string;
  quiet?: true;
  place?: string;
  who?: string;
  open?: 'letters' | 'ask';
}) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `placing-${props.placingId}`), () =>
    client.placing(props.see.workspaceId, props.placingId),
  ).state;
  const p = loadedValue(s);
  const { ref, last } = useLast(props.placingId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <span className="ga-badge" aria-hidden="true">
            <PlanSign kind={p?.kind ?? 'shifts'} />
          </span>
          <p>
            <b>{props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : p === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <PlacingCard
          placing={p}
          see={props.see}
          {...(props.said !== undefined ? { said: props.said } : {})}
          {...(props.quiet === true ? { quiet: true as const } : {})}
          {...(props.place !== undefined && p.places.some((x) => x.id === props.place) ? { place: props.place } : {})}
          {...(props.who !== undefined && p.folk.some((f) => f.id === props.who) ? { who: props.who } : {})}
          {...(props.open !== undefined ? { open: props.open } : {})}
        />
      )}
    </div>
  );
}

type View = 'letters' | 'ask' | 'settings';
export function PlacingCard(props: {
  placing: PlacingWire;
  see: SeeActions;
  said?: string;
  quiet?: true;
  place?: string;
  who?: string;
  open?: 'letters' | 'ask';
}) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [p, setP] = useState(props.placing);
  const [spot, setSpot] = useState<Spot>(
    props.place !== undefined ? { place: props.place } : props.who !== undefined ? { who: props.who } : {},
  );
  const [said, setSaid] = useState(props.said ?? '');
  // answered, and nothing changed: there is nothing to take back
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [view, setView] = useState<View | undefined>(props.open);
  const [next, setNext] = useState<PlacingWire | undefined>();
  const { placingId } = p;
  // the same plan may stand in several places of a conversation: each shows it as it is now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `placing-${placingId}`);
    const held = () => loadedValue(cache.state<PlacingWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.placing(ws, placingId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setP((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 45_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, placingId]);

  const letters = useMemo(() => lettersOf(p.folk), [p.folk]);
  const folk = useMemo(() => new Map(p.folk.map((f) => [f.id, f])), [p.folk]);
  const may = see.canAuthor;
  const changed = () => {
    for (const k of ['placings', `placing-${placingId}`, 'whole-jobs']) cache?.invalidate(wsKey(ws, k));
  };
  async function go(words: string, f: () => Promise<Result<ChangedWire>>, keep?: Spot): Promise<boolean> {
    setBusy(words);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      return false;
    }
    changed();
    glide(() => {
      setP(r.value.placing);
      setSaid(r.value.said);
      setQuiet(false);
      setSpot(
        keep ??
          (r.value.place !== undefined && r.value.placing.places.some((x) => x.id === r.value.place && x.missing > 0)
            ? { place: r.value.place }
            : {}),
      );
    });
    return true;
  }
  const doIt = (what: string, b: Readonly<Record<string, unknown>> = {}) => client.placingDo(ws, placingId, what, b);
  async function file() {
    setBusy('Making the file');
    const f = await client.placingFile(ws, placingId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${p.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function again() {
    setBusy('Making the next one');
    setProblem(undefined);
    const r = await client.placingAgain(ws, placingId);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    changed();
    glide(() => setNext(r.value.placing));
  }
  async function sentNow() {
    if (p.sent?.jobId === undefined) return;
    setBusy('Going on');
    const r = await client.wholeDo(ws, p.sent.jobId, 'go-on');
    const now = await client.placing(ws, placingId);
    setBusy(undefined);
    if (!r.ok) setProblem(r.problem);
    if (now.ok) glide(() => setP(now.value));
    changed();
    see.onDecided();
  }

  const waits = p.sent?.waits ?? [];
  const full = p.missing === 0 && p.cannot === undefined;
  const broken = p.tiles.filter((t) => t.faults > 0 && !t.off && t.must).length;
  const thing = thingOf(p);
  const tell = p.letters.mail > 0 && (p.sent === undefined ? p.letters.mail : p.sent.changed) > 0;
  const old = p.over && p.used;

  return (
    <>
      <article className="wy-card pb-card" aria-label={`Plan: ${p.name}`} aria-busy={busy !== undefined}>
        <header className="pb-head">
          <span className="ga-badge" aria-hidden="true">
            <PlanSign kind={p.kind} />
          </span>
          <div>
            <h4>{p.name}</h4>
            <small>
              {p.from !== undefined ? `${spanWords(p.from, p.to ?? p.from)} · ` : ''}
              {n(p.folk.filter((f) => !f.gone).length, thing, thingOf(p, true))}
            </small>
          </div>
          <span className="pb-state" data-state={!full ? 'open' : broken > 0 ? 'wrong' : 'full'}>
            <Icon name={full && broken === 0 ? 'check' : 'warn'} size={15} />
            {!full
              ? p.left.length > 0
                ? `${p.left.length} without a place`
                : `${p.missing} open`
              : broken > 0
                ? `${n(broken, 'rule')} broken`
                : p.kind === 'shifts' || p.kind === 'turns'
                  ? 'All filled'
                  : 'All placed'}
          </span>
        </header>

        {p.unsure && may ? (
          <div className="wj-which" role="group" aria-label="Which list?">
            <p>Which list?</p>
            <div>
              {p.lists.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={l.name === p.list}
                  disabled={busy !== undefined}
                  onClick={() => void go('Looking at that list', () => doIt('change', { set: { who: { about: l.id, where: [] } } }))}
                >
                  {l.name}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {said !== '' ? (
          <p className="pb-said" role="status" data-quiet={quiet}>
            <Icon name={quiet ? 'eye' : 'check'} size={16} />
            <span>{said}</span>
            {p.undo && may && !quiet ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Taking it back', () => doIt('undo'))}
              >
                Undo
              </button>
            ) : null}
          </p>
        ) : null}

        {p.guessed.some((g) => TOOK[g] !== undefined) && !p.used ? (
          <p className="pb-took">
            <span>Taken for granted: {p.guessed.flatMap((g) => (TOOK[g] !== undefined ? [TOOK[g](p)] : [])).join(', ')}.</span>
            {may ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => setView('settings')}>
                Change
              </button>
            ) : null}
          </p>
        ) : null}

        {p.byModel === true && !p.used ? (
          <p className="pb-took">
            <span>Your AI model put this into XO’s words. It put nobody anywhere: look at the rules below.</span>
          </p>
        ) : null}
        {!p.used && p.unknown.length + p.twice.length + p.doubts.length > 0 ? (
          <p className="pic-left" role="note">
            <Icon name="warn" size={14} />
            <span>
              {p.unknown.length > 0 ? `${p.unknown.join(' and ')} ${p.unknown.length === 1 ? 'is' : 'are'} not on the list. ` : ''}
              {p.twice.length > 0 ? `More than one is called ${p.twice.join(' and ')}: say the whole name. ` : ''}
              {p.doubts.length > 0 ? `Not used: ${p.doubts.map((x) => `“${x}”`).join(', ')}.` : ''}
            </span>
          </p>
        ) : null}

        {p.cannot !== undefined ? (
          <p className="pic-left" role="note">
            <Icon name="warn" size={14} />
            Nothing can be worked out: {p.cannot}.
          </p>
        ) : null}

        <Board p={p} letters={letters} spot={spot} busy={busy !== undefined} onSpot={setSpot} />

        {spot.place !== undefined || spot.who !== undefined ? (
          <SpotPanel
            key={`${spot.place ?? ''}/${spot.who ?? ''}`}
            p={p}
            spot={spot}
            letters={letters}
            may={may}
            busy={busy !== undefined}
            workspaceId={ws}
            onSpot={setSpot}
            go={go}
            doIt={doIt}
          />
        ) : p.gaps.length > 0 ? (
          <ul className="pb-gaps" aria-label="Still open">
            {p.gaps.slice(0, 2).map((g) => (
              <li key={g.place}>
                <button type="button" onClick={() => setSpot({ place: g.place })}>
                  <b>
                    {g.words}: {g.missing === 1 ? 'one open' : `${g.missing} open`}
                  </b>
                  <small>{g.why.slice(0, 3).join(' · ') || 'Nobody is left'}</small>
                </button>
              </li>
            ))}
            {p.best ? <li className="wy-soft">No plan under these rules fills more. XO has counted it.</li> : null}
          </ul>
        ) : null}

        {p.hints.length > 0 ? (
          <ul className="pb-hints" aria-label="Good to know">
            {p.hints.map((h) => (
              <Hint
                key={h.words}
                hint={h}
                may={may}
                busy={busy !== undefined}
                onTap={() =>
                  void go('Working it out again', () => doIt('change', h.turn !== undefined ? { switch: h.turn } : { set: h.set }))
                }
              />
            ))}
          </ul>
        ) : null}

        <Strip p={p} letters={letters} spot={spot} onSpot={setSpot} />

        <Tiles
          p={p}
          may={may}
          busy={busy !== undefined}
          onSwitch={(id, on) => void go('Working it out again', () => doIt('change', { switch: { id, on } }))}
          onAdd={(rule) => void go('Working it out again', () => doIt('change', { rule }))}
        />

        {waits.length > 0 ? (
          <section className="ga-wait" aria-label="Waits for your yes">
            {waits.map((l) => (
              <div key={`${l.workflowId}/${l.runId}`}>
                <p>
                  <Icon name="mail" size={17} />
                  <b>{n(l.count, 'letter')}</b> {l.count === 1 ? 'waits' : 'wait'} for your yes
                </p>
                <Decide wait={l} see={see} busy={busy !== undefined} onDecided={() => void sentNow()} />
              </div>
            ))}
          </section>
        ) : null}
        {p.sent?.held !== undefined ? (
          <p className="pic-left" role="note">
            <Icon name="warn" size={14} />
            The letters are held up: {p.sent.held}
          </p>
        ) : null}
        {p.asking !== undefined ? (
          <section className="pb-asking" aria-label="When they can">
            <Icon name="hand" size={18} />
            <p>
              <b>
                {p.asking.done} of {p.asking.of}
              </b>{' '}
              have said when they can
            </p>
            {p.asking.fresh > 0 && may ? (
              <button
                type="button"
                className="ask-wait-go"
                disabled={busy !== undefined}
                onClick={() => void go('Working it out again', () => doIt('hear'))}
              >
                Use what they said
              </button>
            ) : null}
          </section>
        ) : null}

        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {busy !== undefined ? <Spinner label={busy} /> : null}

        {view === 'settings' ? (
          <Settings
            p={p}
            busy={busy !== undefined}
            onSet={(set) => void go('Working it out again', () => doIt('change', { set }))}
            onClose={() => setView(undefined)}
          />
        ) : null}
        {view === 'letters' && waits.length === 0 ? (
          <Letters
            p={p}
            see={see}
            onClose={() => setView(undefined)}
            onSent={(x) => glide(() => (setP(x), setView(undefined), changed()))}
          />
        ) : null}
        {view === 'ask' ? <AskWhen p={p} see={see} onAsked={(x) => (setP(x), changed())} onClose={() => setView(undefined)} /> : null}

        {may ? (
          <div className="wy-go pb-go">
            {!p.used ? (
              <button
                type="button"
                className="wy-main"
                disabled={busy !== undefined || p.cannot !== undefined}
                onClick={() => void go('Keeping it', () => doIt('use'))}
              >
                <Icon name="check" size={17} />
                Use this plan
              </button>
            ) : tell && waits.length === 0 && view !== 'letters' && !old ? (
              <button type="button" className="wy-main" disabled={busy !== undefined} onClick={() => setView('letters')}>
                <Icon name="mail" size={17} />
                {p.sent === undefined
                  ? `Tell ${n(p.letters.mail, 'person', 'people')}`
                  : `Tell ${p.sent.changed === 1 ? 'the one' : `the ${p.sent.changed}`} it changed for`}
              </button>
            ) : null}
            {p.used && p.from !== undefined ? (
              <button type="button" className={old ? 'wy-main' : 'chat-link'} disabled={busy !== undefined} onClick={() => void again()}>
                {p.kind === 'turns'
                  ? 'Go on with the turns'
                  : Date.parse(p.to ?? p.from) - Date.parse(p.from) <= 6 * 86_400_000
                    ? 'The week after too'
                    : 'The same again after it'}
              </button>
            ) : p.used && p.kind === 'groups' ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void again()}>
                New ones, with others together
              </button>
            ) : null}
            {p.missing > 0 && p.used && !p.best ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Filling it', () => doIt('mend'))}
              >
                Fill what is open
              </button>
            ) : null}
            {!p.used && p.cannot === undefined ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Looking for another way', () => doIt('another'))}
              >
                Another way
              </button>
            ) : null}
            <button
              type="button"
              className="chat-link"
              aria-expanded={view === 'settings'}
              disabled={busy !== undefined}
              onClick={() => setView((v) => (v === 'settings' ? undefined : 'settings'))}
            >
              {p.kind === 'share' ? 'Rename it' : 'Days and numbers'}
            </button>
            {p.asking === undefined && p.list !== undefined && !old && (p.kind === 'shifts' || p.kind === 'slots') && p.cols.length > 1 ? (
              <button
                type="button"
                className="chat-link"
                aria-expanded={view === 'ask'}
                disabled={busy !== undefined}
                onClick={() => setView((v) => (v === 'ask' ? undefined : 'ask'))}
              >
                Ask them when they can
              </button>
            ) : null}
            {p.undo && (said === '' || quiet) ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => void go('Taking it back', () => doIt('undo'))}
              >
                Undo
              </button>
            ) : null}
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
              Excel
            </button>
          </div>
        ) : (
          <p className="wy-soft">Somebody who may set up work here can change it.</p>
        )}
      </article>
      {next !== undefined ? (
        <PlacingCard
          key={next.placingId}
          placing={next}
          see={see}
          said={
            p.kind === 'groups'
              ? 'New ones. Those who were together last time are apart, as far as can be.'
              : 'The same again. Late ones and weekends go to whoever had fewer before.'
          }
        />
      ) : null}
    </>
  );
}

function Hint(props: { hint: HintWire; may: boolean; busy: boolean; onTap: () => void }) {
  const { hint: h } = props;
  return (
    <li>
      <span>{h.words}</span>
      {h.tap !== undefined && props.may ? (
        <button type="button" className="ask-wait-go" disabled={props.busy} onClick={props.onTap}>
          {h.tap}
        </button>
      ) : null}
    </li>
  );
}

/** Everybody, with how many they have; a tap follows one of them through the plan. */
function Strip(props: { p: PlacingWire; letters: ReadonlyMap<string, string>; spot: Spot; onSpot: (s: Spot) => void }) {
  const { p, spot } = props;
  const [all, setAll] = useState(false);
  // where everybody is put somewhere once there is nothing to count
  if (p.kind !== 'shifts' && p.kind !== 'turns') return null;
  const top = Math.max(1, ...p.folk.map((f) => f.n));
  const folk = [...p.folk].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  const shown = all ? folk : folk.slice(0, 16);
  return (
    <section className="pb-strip" aria-label="How many each has">
      <ul>
        {shown.map((f) => {
          const on = spot.who === f.id;
          return (
            <li key={f.id}>
              <button
                type="button"
                aria-pressed={on}
                aria-label={`${f.label}: ${n(f.n, 'place')}`}
                data-none={f.n === 0}
                onClick={() => props.onSpot(on ? {} : { who: f.id })}
              >
                <span className="pb-bar" aria-hidden="true">
                  <i style={{ height: `${(f.n / top) * 100}%` }} />
                </span>
                <Disc text={props.letters.get(f.id) ?? '?'} paint={f.paint} mark={on ? 'on' : undefined} />
                <small>{f.n}</small>
              </button>
            </li>
          );
        })}
      </ul>
      {folk.length > shown.length ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {folk.length - shown.length} more
        </button>
      ) : null}
      <p className="wy-soft">
        {p.even === undefined ? '' : p.even.least === p.even.most ? `${p.even.least} each.` : `${p.even.least} to ${p.even.most} each.`}
        {p.history !== undefined ? ` Counts what they had in ${n(p.history, 'plan')} before this one.` : ''}
      </p>
    </section>
  );
}

/** Where a rule does not hold: named where it is one place, counted where it is more. */
function faultWords(t: PlacingWire['tiles'][number], p: PlacingWire): string {
  if (t.kind === 'together') return t.faults === 1 ? 'One is parted' : `${t.faults} are parted`;
  const one = t.at.length === 1 ? p.places.find((x) => x.id === t.at[0])?.words : undefined;
  const lead = t.must ? 'Broken' : 'Not';
  return one !== undefined
    ? `${lead} on ${one.replace(/ \(.*\)$/, '')}`.replace('on Table', 'at Table')
    : t.must
      ? `Broken ${t.faults} times`
      : `Not in ${t.faults} of ${p.places.length}`;
}
/** What is put somewhere: people, guests at their tables, or the things that are shared out. */
const thingOf = (p: PlacingWire, many = false): string =>
  p.kind === 'share'
    ? many
      ? 'things'
      : 'thing'
    : p.kind === 'groups' && /table/i.test(p.spec.word ?? '')
      ? many
        ? 'guests'
        : 'guest'
      : many
        ? 'people'
        : 'person';
/** What nobody said, and XO took for granted. */
const TOOK: Readonly<Record<string, (p: PlacingWire) => string>> = {
  need: (p) => `${Math.max(...(p.spec.parts ?? [{ need: 1 }]).map((x) => x.need))} at a time`,
  when: (p) => (p.from !== undefined ? spanWords(p.from, p.to ?? p.from) : 'the days'),
  days: (p) => (p.spec.days === undefined ? 'every day' : p.cols.length === 1 ? 'one day' : 'these days of the week'),
  parts: (p) => (p.spec.parts ?? []).map((x) => (x.name ?? '').toLowerCase()).join(' and '),
  size: (p) => `${Math.max(1, ...p.places.map((x) => x.max))} in one`,
  times: (p) => `${clock(p.spec.start ?? 540)} to ${clock(p.spec.end ?? 1020)}`,
};

function Tiles(props: {
  p: PlacingWire;
  may: boolean;
  busy: boolean;
  onSwitch: (id: string, on: boolean) => void;
  onAdd: (r: RuleWire) => void;
}) {
  const { p } = props;
  if (p.tiles.length + p.offers.length === 0) return null;
  const state = (t: PlacingWire['tiles'][number]) =>
    t.off ? 'off' : t.faults > 0 ? (t.kind === 'together' || !t.must ? 'partly' : 'broken') : 'held';
  return (
    <section className="pb-rules" aria-label="Rules">
      <ul>
        {p.tiles.map((t) => (
          <li key={t.id}>
            <button
              type="button"
              className="pb-tile"
              data-state={state(t)}
              aria-pressed={!t.off}
              disabled={props.busy || !props.may}
              onClick={() => props.onSwitch(t.id, t.off)}
            >
              <RuleArt kind={t.kind} />
              <b>{t.short}</b>
              <small>
                {t.off ? 'Off' : t.now !== undefined ? t.now : t.eased ? 'As far as can be' : t.faults > 0 ? faultWords(t, p) : 'Holds'}
              </small>
            </button>
          </li>
        ))}
        {props.may
          ? p.offers.map((o) => (
              <li key={o.id}>
                <button type="button" className="pb-tile" data-state="offer" disabled={props.busy} onClick={() => props.onAdd(o.rule)}>
                  <RuleArt kind={String(o.rule['kind'])} />
                  <b>{o.short}</b>
                  <small>Tap to add</small>
                </button>
              </li>
            ))
          : null}
      </ul>
    </section>
  );
}

/** What a tap on the board opens: somebody and where they are, or a place and who could take it. */
function SpotPanel(props: {
  p: PlacingWire;
  spot: Spot;
  letters: ReadonlyMap<string, string>;
  may: boolean;
  busy: boolean;
  workspaceId: string;
  onSpot: (s: Spot) => void;
  go: (words: string, f: () => Promise<Result<ChangedWire>>, keep?: Spot) => Promise<boolean>;
  doIt: (what: string, b?: Readonly<Record<string, unknown>>) => Promise<Result<ChangedWire>>;
}) {
  const { client } = useSession();
  const { p, spot, letters, go, doIt } = props;
  const [could, setCould] = useState<CouldWire | undefined>();
  const [copied, setCopied] = useState(false);
  const [more, setMore] = useState(false);
  const place = p.places.find((x) => x.id === spot.place);
  const who = p.folk.find((f) => f.id === spot.who);
  const once = p.kind === 'groups' || p.kind === 'slots' || p.kind === 'share';
  // where somebody is put somewhere once, the question is where they go; elsewhere it is who comes
  const asks = place !== undefined && !once ? place.id : undefined;
  const leaving = spot.who;
  useEffect(() => {
    if (asks === undefined) return;
    let on = true;
    void client.placingCould(props.workspaceId, p.placingId, asks, leaving).then((r) => {
      if (on && r.ok) setCould(r.value);
    });
    return () => {
      on = false;
    };
  }, [client, props.workspaceId, p.placingId, asks, leaving, p]);
  const mine = who === undefined ? [] : p.places.filter((x) => x.here.includes(who.id));
  const name = (id: string) => p.folk.find((f) => f.id === id)?.short ?? 'Somebody';
  const facts =
    who === undefined
      ? []
      : [
          ...who.tags,
          who.can ?? '',
          who.unsaid ? 'has not said when they can' : '',
          who.before !== undefined ? `${who.before} before` : '',
          who.gone ? 'not on the list any more' : '',
        ].filter((x) => x !== '');
  const text = mine.map((x) => x.words).join('\n');
  const bend = could?.ways ?? [];
  const blocked = could?.cannot.filter((x) => !bend.some((w) => w.unit === x.unit)) ?? [];
  return (
    <section className="pb-spot" aria-label={who !== undefined ? who.label : (place?.words ?? 'Place')}>
      <header>
        {who !== undefined ? (
          <Disc text={letters.get(who.id) ?? '?'} paint={who.paint} mark="on" size={38} />
        ) : (
          <span
            className="pb-disc"
            data-open={place === undefined || place.missing > 0}
            style={{ '--pb-d': '38px' } as React.CSSProperties}
            aria-hidden="true"
          >
            {place === undefined || place.missing > 0 ? <Icon name="plus" size={18} /> : <PlanSign kind={p.kind} />}
          </span>
        )}
        <p>
          <b>{who !== undefined ? who.label : place?.words}</b>
          <small>
            {who !== undefined
              ? [
                  place !== undefined && p.kind !== 'share'
                    ? place.words
                    : p.kind === 'share'
                      ? `with ${place?.words ?? 'nobody'}`
                      : n(mine.length, 'place'),
                  ...facts,
                ].join(' · ')
              : place === undefined
                ? ''
                : place.min === 0
                  ? n(place.here.length, thingOf(p), thingOf(p, true))
                  : `${n(place.here.length, 'person', 'people')} of ${place.min}`}
          </small>
        </p>
        <button type="button" className="pb-x" aria-label="Close" onClick={() => props.onSpot({})}>
          <Icon name="x" size={18} />
        </button>
      </header>

      {who !== undefined && place === undefined && mine.length > 0 ? (
        <ul className="pb-mine" aria-label="Where they are">
          {mine.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => props.onSpot({ place: x.id, who: who.id })}>
                {x.words}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {once && who !== undefined && props.may ? (
        <div className="pb-to" role="group" aria-label={`Where ${who.short} goes`}>
          <small>Move to</small>
          <ul>
            {p.places
              .filter((x) => x.id !== place?.id && (p.kind !== 'slots' || x.here.length === 0))
              .slice(0, more ? 200 : 12)
              .map((x) => (
                <li key={x.id}>
                  <button
                    type="button"
                    disabled={props.busy}
                    data-full={x.here.length >= x.max}
                    onClick={() =>
                      void go('Moving them', () =>
                        doIt('move', { unit: who.id, to: x.id, ...(place !== undefined ? { from: place.id } : {}) }),
                      )
                    }
                  >
                    {p.kind === 'slots' ? `${p.cols.length > 1 ? `${dayShort(x.day!)} ` : ''}${x.row ?? ''}` : x.col}
                    {p.kind === 'groups' ? (
                      <small>
                        {' '}
                        {x.here.length}/{x.max}
                      </small>
                    ) : null}
                  </button>
                </li>
              ))}
          </ul>
          {!more && p.places.length > 13 ? (
            <button type="button" className="chat-link" onClick={() => setMore(true)}>
              More places
            </button>
          ) : null}
        </div>
      ) : null}

      {asks !== undefined ? (
        could === undefined ? (
          <Spinner label="Looking who could" />
        ) : (
          <>
            {could.can.length > 0 ? (
              <div className="pb-can" role="group" aria-label={who !== undefined ? `Instead of ${who.short}` : 'Who can take it'}>
                <small>{who !== undefined ? `Instead of ${who.short}` : 'These can'}</small>
                <ul>
                  {could.can.slice(0, more ? 200 : 8).map((c) => (
                    <li key={c.unit}>
                      <button
                        type="button"
                        disabled={props.busy || !props.may}
                        onClick={() =>
                          void go('Putting them in', () =>
                            doIt('move', { unit: c.unit, to: asks, ...(who !== undefined ? { instead: who.id } : {}) }),
                          )
                        }
                      >
                        <Disc text={letters.get(c.unit) ?? '?'} paint={p.folk.find((f) => f.id === c.unit)?.paint} />
                        <span>{name(c.unit)}</span>
                        <small>has {c.has}</small>
                      </button>
                    </li>
                  ))}
                </ul>
                {could.can.length > 8 && !more ? (
                  <button type="button" className="chat-link" onClick={() => setMore(true)}>
                    {could.can.length - 8} more can
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="wy-soft">
                {p.best && place !== undefined && place.missing > 0
                  ? 'Nobody else can, and no other plan under these rules fills more.'
                  : 'Nobody else can.'}
                {bend.length > 0 ? ' One thing away:' : ''}
              </p>
            )}
            {could.can.length === 0 && bend.length > 0 ? (
              <ul className="pb-bend" aria-label="One thing in the way">
                {bend.map((w) => (
                  <li key={w.unit}>
                    <Disc text={letters.get(w.unit) ?? '?'} />
                    <span>
                      <b>{name(w.unit)}</b> <small>{w.words}</small>
                    </span>
                    {props.may ? (
                      <button
                        type="button"
                        className="ask-wait-go"
                        aria-label={`Put ${name(w.unit)} in all the same`}
                        disabled={props.busy}
                        onClick={() =>
                          void go('Putting them in', () =>
                            doIt('move', { unit: w.unit, to: asks, ...(who !== undefined ? { instead: who.id } : {}) }),
                          )
                        }
                      >
                        All the same
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {blocked.length > 0 ? (
              <details className="pb-why">
                <summary>Why not {blocked.length === 1 ? name(blocked[0]!.unit) : `the other ${blocked.length}`}</summary>
                <ul>
                  {blocked.slice(0, 40).map((x) => (
                    <li key={x.unit}>
                      <b>{name(x.unit)}</b> {x.why}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )
      ) : null}

      <div className="wy-go">
        {who !== undefined && place !== undefined && !once && props.may ? (
          <>
            {place.day !== undefined ? (
              <button
                type="button"
                className="ask-wait-go"
                disabled={props.busy}
                onClick={() =>
                  void go('Mending it', () =>
                    doIt('change', { rule: { kind: 'not', who: { ids: [who.id] }, where: { dates: [place.day] } }, mend: true }),
                  )
                }
              >
                Cannot come: find somebody
              </button>
            ) : null}
            <button
              type="button"
              className="chat-link"
              disabled={props.busy}
              onClick={() => void go('Taking them off', () => doIt('move', { unit: who.id, from: place.id }))}
            >
              Only take off
            </button>
          </>
        ) : null}
        {who !== undefined && mine.length > 0 && p.kind !== 'share' ? (
          <button
            type="button"
            className="chat-link"
            onClick={() => {
              void navigator.clipboard?.writeText(`${p.name}\n${who.label}\n${text}`).then(
                () => setCopied(true),
                () => undefined,
              );
            }}
          >
            {copied ? 'Copied' : 'Copy their part'}
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** What each of them is told, read before anybody is. */
function Letters(props: { p: PlacingWire; see: SeeActions; onClose: () => void; onSent: (p: PlacingWire) => void }) {
  const { client } = useSession();
  const { p, see } = props;
  const ws = see.workspaceId;
  const [l, setL] = useState<PartLetterWire | undefined>();
  const [words, setWords] = useState<MessageWire | undefined>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  useEffect(() => {
    let on = true;
    void client.placingLetter(ws, p.placingId).then((r) => {
      if (!on) return;
      if (r.ok) setL(r.value);
      else setProblem(r.problem);
    });
    return () => {
      on = false;
    };
  }, [client, ws, p]);
  async function send() {
    setBusy(true);
    setProblem(undefined);
    const accounts = await client.emailAccounts(ws);
    const sendFrom = accounts.ok ? accounts.value.find((x) => x.state === 'active')?.credentialId : undefined;
    const r = await client.sendPlacing(ws, p.placingId, {
      ...(sendFrom !== undefined ? { sendFrom } : {}),
      ...(words !== undefined ? { message: words } : {}),
    });
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    see.onDecided();
    props.onSent(r.value.placing);
  }
  if (l === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Writing what each is told" />;
  return (
    <section className="pb-letters" aria-label="What they are told">
      {l.like !== undefined ? (
        <Letter
          wording={words ?? l.message}
          headers={l.like.headers}
          row={l.like.row}
          columns={[]}
          many={l.to.length}
          {...(see.canManage ? { onChange: setWords } : {})}
        />
      ) : (
        <p className="wy-soft">{l.changed ? 'Nothing is new for anybody.' : 'Nobody in this plan has an email address on the list.'}</p>
      )}
      <p className="wy-soft">
        {l.like !== undefined ? `This is what ${l.like.name} gets. Each reads only ${p.letters.thing}.` : ''}
        {l.without.length > 0
          ? ` ${l.without.slice(0, 3).join(', ')}${l.without.length > 3 ? ` and ${l.without.length - 3} more` : ''} ${l.without.length === 1 ? 'has' : 'have'} no address: tap them on the plan and copy their part.`
          : ''}
      </p>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="wy-go">
        {l.to.length > 0 ? (
          <button type="button" className="wy-main" disabled={busy || !see.canManage} onClick={() => void send()}>
            <Icon name="mail" size={17} />
            {l.to.length === 1 ? 'Get the letter ready' : `Get ${l.to.length} letters ready`}
          </button>
        ) : null}
        <button type="button" className="chat-link" onClick={props.onClose}>
          Not now
        </button>
        {l.to.length > 0 ? (
          <span className="wy-soft">
            {see.canManage ? 'You read them before any goes.' : 'Somebody who manages this workspace sends them.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}

/** They are asked on a page of their own which days they can, and the plan goes by what they say. */
function AskWhen(props: { p: PlacingWire; see: SeeActions; onAsked: (p: PlacingWire) => void; onClose: () => void }) {
  const { client } = useSession();
  const { p, see } = props;
  const [d, setD] = useState<GatherDraftWire | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  useEffect(() => {
    let on = true;
    void client.placingAsk(see.workspaceId, p.placingId).then((r) => {
      if (!on) return;
      if (r.ok) setD(r.value);
      else setProblem(r.problem);
    });
    return () => {
      on = false;
    };
    // the question is made once: what they were asked does not change under their eyes
  }, [client, see.workspaceId, p.placingId]);
  if (problem !== undefined) return <ProblemNotice problem={problem} />;
  if (d === undefined) return <Spinner label="Making the question" />;
  return (
    <div className="ask-wait-in">
      <Draft
        draft={d}
        see={see}
        onStarted={(g) => {
          void client
            .placingAsked(see.workspaceId, p.placingId, g.gatherId)
            .then((r) => (r.ok ? props.onAsked(r.value.placing) : setProblem(r.problem)));
        }}
      />
    </div>
  );
}

// ---- where plans stand beside other things ----------------------------------------------------------------------------------------------

export function usePlacings(ws: string, pollMs?: number): readonly PlacingLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'placings'), () => client.placings(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Plans(props: { all: readonly PlacingLineWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Plans'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 6).map((x) => (
          <li key={x.placingId}>
            <button
              type="button"
              aria-expanded={open === x.placingId}
              onClick={() => setOpen((o) => (o === x.placingId ? undefined : x.placingId))}
            >
              <span className="wy-lane-icon">
                <PlanSign kind={x.kind} size={18} />
              </span>
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {[
                    x.from !== undefined ? spanWords(x.from, x.to ?? x.from) : '',
                    x.kind === 'share' ? '' : n(x.people, 'person', 'people'),
                  ]
                    .filter((y) => y !== '')
                    .join(' · ') || 'Shared out'}
                </small>
              </span>
            </button>
            {open === x.placingId ? (
              <div className="ask-wait-in">
                <PlacingById placingId={x.placingId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: the plans that still go. */
export function Standing(props: { see: SeeActions }) {
  const all = usePlacings(props.see.workspaceId, 120_000).filter((x) => !x.over && x.from !== undefined);
  return <Plans all={all.slice(0, 3)} see={props.see} heading="Who is on when" />;
}
