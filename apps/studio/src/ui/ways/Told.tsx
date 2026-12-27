/** ADR 0134 — tell me when: on a picture, and what was said since. */
import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { UnitWire, ViewWire } from '../../platform/wire-pictures';
import { myTimezone, type TellWire, type WatchOnWire, type WatchWire, type WaysWire } from '../../platform/wire-ways';
import { Icon } from '../icons';
import { figure } from '../pictures/Picture';
import type { SeeActions } from '../pictures/AskCards';
import { formatAgo, loadedValue, ProblemNotice } from '../primitives';
import { useSession } from '../session';
import { PageById } from '../drafts/PageCard';
import { WaysCard } from './WaysCard';
import '../../styles/ways.css';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** When to say something about this figure: past a number, or at a time. What was asked for in words is filled in already. */
export function TellMe(props: {
  workspaceId: string;
  view: ViewWire;
  unit: UnitWire;
  now?: number | null | undefined;
  tell?: TellWire | undefined;
}) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { tell } = props;
  const [than, setThan] = useState<'over' | 'under'>(tell?.kind === 'figure' ? tell.than : 'under');
  const [n, setN] = useState(tell?.kind === 'figure' ? String(tell.n) : '');
  const [kept, setKept] = useState<WatchWire | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [busy, setBusy] = useState(false);
  const num = Number(n.replace(/[,\s]/g, ''));
  async function keep(on: WatchOnWire) {
    setBusy(true);
    setProblem(undefined);
    const r = await client.keepWatch(props.workspaceId, on);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    cache?.invalidate(wsKey(props.workspaceId, 'watches'));
    setKept(r.value);
  }
  const regular = (schedule: { every: 'day' | 'week' | 'month'; weekday?: number; day?: number }) =>
    void keep({ kind: 'regular', view: props.view, schedule: { at: '09:00', ...schedule, timezone: myTimezone() } });
  if (kept !== undefined)
    return (
      <div className="wy-tell" role="status">
        <p className="wy-kept">
          <Icon name="check" size={16} /> XO will tell you. Here, and on Home.
        </p>
        <label className="wy-mail">
          <input
            type="checkbox"
            checked={kept.mail}
            onChange={(e) => {
              const mail = e.target.checked;
              void client
                .changeWatch(props.workspaceId, kept.watchId, { mail })
                .then((r) => (r.ok ? setKept({ ...kept, mail }) : undefined));
            }}
          />
          By email as well
        </label>
      </div>
    );
  return (
    <section className="wy-tell" aria-label="Tell me when">
      <form
        className="wy-number"
        onSubmit={(e) => {
          e.preventDefault();
          if (n.trim() !== '' && Number.isFinite(num)) void keep({ kind: 'figure', view: props.view, than, n: num });
        }}
      >
        <Icon name="bell" size={16} />
        <div className="wy-switch" role="group" aria-label="Over or under">
          <button type="button" aria-pressed={than === 'over'} onClick={() => setThan('over')}>
            over
          </button>
          <button type="button" aria-pressed={than === 'under'} onClick={() => setThan('under')}>
            under
          </button>
        </div>
        <input
          inputMode="decimal"
          aria-label="Tell me when it is past"
          value={n}
          placeholder={props.now !== undefined && props.now !== null ? figure(props.now, props.unit) : '100'}
          onChange={(e) => setN(e.target.value)}
        />
        <button type="submit" className="ask-wait-go" disabled={busy}>
          Tell me
        </button>
      </form>
      <div className="wy-week" role="group" aria-label="Or tell me regularly">
        {tell?.kind === 'regular' ? (
          <button
            type="button"
            data-said="true"
            disabled={busy}
            onClick={() => void keep({ kind: 'regular', view: props.view, schedule: tell.schedule })}
          >
            {tell.words.replace(/ \(.*\)$/, '')}
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={() => regular({ every: 'day' })}>
          every day
        </button>
        {[1, 5].map((d) => (
          <button key={d} type="button" disabled={busy} onClick={() => regular({ every: 'week', weekday: d })}>
            every {DAYS[d]}
          </button>
        ))}
        <button type="button" disabled={busy} onClick={() => regular({ every: 'month', day: 1 })}>
          every month
        </button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

/** One thing somebody asked to be told: what was said, and from there straight to what can be done about it. */
export function NewsCard(props: { watch: WatchWire; see: SeeActions; onChanged: () => void }) {
  const { client } = useSession();
  const { watch: w, see } = props;
  const [ways, setWays] = useState<WaysWire | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [reading, setReading] = useState(false);
  const news = w.told.filter((t) => !t.seen);
  const last = news[0] ?? w.told[0];
  const change = async (what: 'seen' | 'end' | { mail: boolean }) => {
    const r = await client.changeWatch(see.workspaceId, w.watchId, what);
    if (r.ok) props.onChanged();
    else setProblem(r.problem);
  };
  const act = async () => {
    if (ways !== undefined) return setWays(undefined);
    if (w.want === undefined) return;
    const r = await client.ways(see.workspaceId, { want: { ...w.want, act: 'reach', when: { kind: 'now' } }, asked: w.name });
    if (!r.ok) return setProblem(r.problem);
    if (r.value !== null) setWays(r.value);
  };
  return (
    <article className="wy-news" data-new={news.length > 0} data-blind={w.blind !== null} aria-label={w.name}>
      <span className="wy-news-icon">
        <Icon name={w.blind !== null ? 'warn' : 'bell'} size={20} />
      </span>
      <div className="wy-news-text">
        <h4>{w.name}</h4>
        <p>{last !== undefined ? last.line : 'Nothing new yet.'}</p>
        <small>
          {last !== undefined ? formatAgo(last.at) : w.looked !== null ? `Looked ${formatAgo(w.looked)}` : ''}
          {w.now !== null ? ` · ${w.now}` : ''}
        </small>
      </div>
      <div className="wy-news-do">
        {news.length > 0 ? (
          <button type="button" className="ask-wait-go" onClick={() => void change('seen')}>
            Got it
          </button>
        ) : null}
        {w.want !== undefined && see.canAuthor ? (
          <button type="button" className="chat-link" aria-expanded={ways !== undefined} onClick={() => void act()}>
            Do something about it
          </button>
        ) : null}
        {last?.draftId !== undefined ? (
          <button type="button" className="chat-link" aria-expanded={reading} onClick={() => setReading((x) => !x)}>
            {reading ? 'Close it' : 'Read it'}
          </button>
        ) : null}
        {w.view !== undefined ? (
          <button type="button" className="chat-link" onClick={() => see.ask(w.name, { view: w.view! })}>
            Look at it
          </button>
        ) : null}
        <button type="button" className="chat-link" onClick={() => void change('end')}>
          Stop
        </button>
      </div>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {ways !== undefined ? <WaysCard ways={ways} see={see} /> : null}
      {reading && last?.draftId !== undefined ? <PageById draftId={last.draftId} title={w.name} see={see} /> : null}
    </article>
  );
}

/** What XO noticed since somebody last looked: on Home, before the pictures. */
export function News(props: { see: SeeActions }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const ws = props.see.workspaceId;
  const all = loadedValue(useQuery(wsKey(ws, 'watches'), () => client.watches(ws)).state) ?? [];
  const news = all.filter((w) => w.told.some((t) => !t.seen));
  if (news.length === 0) return null;
  return (
    <section className="wy-noticed" aria-label="What you asked to be told">
      {news.slice(0, 4).map((w) => (
        <NewsCard key={w.watchId} watch={w} see={props.see} onChanged={() => cache?.invalidate(wsKey(ws, 'watches'))} />
      ))}
    </section>
  );
}
