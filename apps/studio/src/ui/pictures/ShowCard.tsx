import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQueryCache, wsKey } from '../../platform/query';
import type { BehindWire, DrawnWire, NextWire, ViewWire } from '../../platform/wire-pictures';
import { Icon, type IconName } from '../icons';
import { formatWhen, ProblemNotice } from '../primitives';
import { useSession } from '../session';
import type { TellWire, WaysWire } from '../../platform/wire-ways';
import type { SeeActions } from './AskCards';
import { TellMe } from '../ways/Told';
import { WaysCard } from '../ways/WaysCard';
import { figure, Moved, overTime, PictureBody, Rows } from './Picture';

const NEXT: Readonly<Record<string, { readonly icon: IconName; readonly words: (what: string) => string }>> = {
  by: { icon: 'tidy', words: (w) => `By ${lower(w)}` },
  time: { icon: 'activity', words: () => 'Over time' },
  against: { icon: 'split', words: (w) => `Next to ${w}` },
  moved: { icon: 'bolt', words: () => 'What changed' },
  finer: { icon: 'search', words: (w) => `By ${w}` },
  coarser: { icon: 'fit', words: (w) => `By ${w}` },
  last: { icon: 'activity', words: () => 'Last month' },
  all: { icon: 'fit', words: () => 'All of them' },
};
const lower = (s: string) => (/^\p{Lu}\p{Ll}/u.test(s) && !/\s\p{Lu}/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);

/**
 * ADR 0131 — an answer to look at. The figure first, then its shape, then where else to look: every next step is a tap, and a bar
 * opens the rows it is made of.
 */
export function ShowCard(props: {
  workspaceId: string;
  drawn: DrawnWire;
  ours?: readonly { readonly word: string; readonly as: string }[];
  byModel?: boolean;
  /** The person now looks at this one: the next words are about it. */
  onLook?: (view: ViewWire | undefined) => void;
  /** ADR 0134: they asked to be told, and when: the panel is open with it filled in. */
  tell?: TellWire | undefined;
  /** ADR 0133: from what is seen to what can be done about it. */
  see?: SeeActions;
  asked?: string | undefined;
  /** On the board already: it is not offered to keep it again. */
  kept?: boolean;
}) {
  const { client } = useSession();
  const cache = useQueryCache();
  const [trail, setTrail] = useState<readonly DrawnWire[]>([props.drawn]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [rows, setRows] = useState<{ readonly key?: string; readonly at?: BehindWire } | undefined>();
  const [how, setHow] = useState(false);
  const [kept, setKept] = useState<'no' | 'busy' | 'yes'>(props.kept === true ? 'yes' : 'no');
  const [telling, setTelling] = useState(props.tell !== undefined);
  const [ways, setWays] = useState<WaysWire | 'none' | undefined>();
  const now = trail[trail.length - 1]!;
  const { picture: p, view } = now;

  async function go(next: ViewWire) {
    if (busy) return;
    setBusy(true);
    setProblem(undefined);
    const r = await client.drawPicture(props.workspaceId, next);
    setBusy(false);
    if (!r.ok) return setProblem(r.problem);
    setTrail((t) => [...t, r.value]);
    setRows(undefined);
    setKept('no');
    props.onLook?.(r.value.view);
  }
  function back() {
    const t = trail.slice(0, -1);
    setTrail(t);
    setRows(undefined);
    setKept('no');
    props.onLook?.(t[t.length - 1]!.view);
  }
  async function behind(key?: string) {
    if (rows !== undefined && rows.key === key) return setRows(undefined);
    setRows({ ...(key !== undefined ? { key } : {}) });
    const r = await client.rowsBehind(props.workspaceId, view, key);
    if (r.ok) setRows((x) => (x !== undefined && x.key === key ? { ...x, at: r.value } : x));
    else {
      setRows(undefined);
      setProblem(r.problem);
    }
  }
  async function keep() {
    setKept('busy');
    const r = await client.keepOnBoard(props.workspaceId, view);
    setKept(r.ok ? 'yes' : 'no');
    if (r.ok) cache?.invalidate(wsKey(props.workspaceId, 'board'));
    else setProblem(r.problem);
  }
  const canAct = props.see?.canAuthor === true && props.asked !== undefined && trail.length === 1;
  async function act() {
    if (ways !== undefined) return setWays(undefined);
    setProblem(undefined);
    const r = await client.ways(props.workspaceId, { text: props.asked! });
    if (!r.ok) return setProblem(r.problem);
    setWays(r.value !== null && r.value.want !== undefined ? r.value : 'none');
  }
  const forms: readonly { readonly as: string; readonly icon: IconName; readonly label: string }[] =
    p.points === undefined
      ? []
      : [
          { as: 'bars', icon: 'chart' as IconName, label: 'Bars' },
          ...(overTime(p) ? [{ as: 'line', icon: 'activity' as IconName, label: 'Line' }] : []),
          { as: 'table', icon: 'table', label: 'Table' },
        ];
  const picked = rows?.key !== undefined ? p.points?.find((x) => x.key === rows.key) : undefined;
  return (
    <article className="pic-card" aria-label={p.title} aria-busy={busy}>
      <header className="pic-head">
        <div>
          <h3>{p.title}</h3>
          {p.value !== undefined ? (
            <p className="pic-big">
              {figure(p.value, p.unit)}
              {p.each !== undefined ? <small>a {p.each}</small> : null}
              {p.was !== undefined ? <Moved now={p.value} was={p.was} {...(p.then !== undefined ? { from: p.then } : {})} /> : null}
            </p>
          ) : null}
        </div>
        {forms.length > 0 ? (
          <div className="pic-forms" role="group" aria-label="Shown as">
            {forms.map((f) => (
              <button
                key={f.as}
                type="button"
                title={f.label}
                aria-label={f.label}
                aria-pressed={p.as === f.as}
                disabled={busy}
                onClick={() => void go({ ...view, as: f.as })}
              >
                <Icon name={f.icon} size={16} />
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {p.says !== undefined ? <p className="pic-says">{p.says}</p> : null}
      <PictureBody picture={p} onPick={(k) => void behind(k)} {...(rows?.key !== undefined ? { picked: rows.key } : {})} />
      {p.leftOut.length > 0 ? (
        <p className="pic-left" role="note">
          <Icon name="warn" size={14} />
          {p.leftOut
            .map(
              (l) =>
                `${l.rows.toLocaleString('en-GB')} ${l.rows === 1 ? 'row says' : 'rows say'} no ${l.why === 'no_day' ? 'day' : 'number'}`,
            )
            .join('; ')}
          . Not counted in.
        </p>
      ) : null}
      {rows !== undefined ? (
        <section className="pic-behind" aria-label="The rows behind it">
          <header>
            <b>{picked !== undefined ? picked.label : 'All of it'}</b>
            <span>
              {rows.at === undefined
                ? 'Getting the rows…'
                : `${rows.at.count.toLocaleString('en-GB')} ${rows.at.count === 1 ? 'row' : 'rows'} of ${rows.at.source}`}
            </span>
            <button type="button" aria-label="Close the rows" onClick={() => setRows(undefined)}>
              <Icon name="x" size={16} />
            </button>
          </header>
          {rows.at !== undefined ? (
            <Rows label={`Rows behind ${picked?.label ?? p.title}`} columns={rows.at.columns} rows={rows.at.rows} />
          ) : null}
        </section>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="pic-next" role="group" aria-label="Look further">
        {trail.length > 1 ? (
          <button type="button" onClick={back} disabled={busy}>
            <Icon name="back" size={15} />
            Back
          </button>
        ) : null}
        {now.next.map((n: NextWire) => {
          const k = NEXT[n.kind];
          return k === undefined ? null : (
            <button key={`${n.kind}-${n.what}`} type="button" disabled={busy} onClick={() => void go(n.view)}>
              <Icon name={k.icon} size={15} />
              {k.words(n.what)}
            </button>
          );
        })}
      </div>
      <footer className="pic-foot">
        <button type="button" className="pic-keep" data-kept={kept === 'yes'} disabled={kept !== 'no'} onClick={() => void keep()}>
          <Icon name={kept === 'yes' ? 'check' : 'pin'} size={15} />
          {kept === 'yes' ? 'On Home' : 'Keep on Home'}
        </button>
        {p.as !== 'table' ? (
          <button type="button" aria-expanded={telling} onClick={() => setTelling((t) => !t)}>
            <Icon name="bell" size={15} />
            Tell me when
          </button>
        ) : null}
        {canAct ? (
          <button type="button" aria-expanded={ways !== undefined} onClick={() => void act()}>
            <Icon name="bolt" size={15} />
            Do something
          </button>
        ) : null}
        <button type="button" aria-expanded={rows !== undefined && rows.key === undefined} onClick={() => void behind()}>
          <Icon name="table" size={15} />
          Rows
        </button>
        <button type="button" aria-expanded={how} onClick={() => setHow((h) => !h)}>
          <Icon name="search" size={15} />
          How
        </button>
        <span className="pic-src" title={p.from.source}>
          {p.from.source}
        </span>
      </footer>
      {telling && p.as !== 'table' ? (
        <TellMe
          workspaceId={props.workspaceId}
          view={view}
          unit={p.unit}
          now={p.value}
          tell={trail.length === 1 ? props.tell : undefined}
        />
      ) : null}
      {ways === 'none' ? (
        <p className="wy-soft">XO sees no rows to work on in that. Say what you want done, and it shows you the ways.</p>
      ) : ways !== undefined && props.see !== undefined ? (
        <WaysCard ways={ways} see={props.see} />
      ) : null}
      {how ? (
        <div className="pic-how">
          <p>{p.read}</p>
          <p>
            {p.from.rows.toLocaleString('en-GB')} of {p.from.of.toLocaleString('en-GB')} rows of {p.from.source}
            {p.from.asOf !== undefined ? `, as it was ${formatWhen(p.from.asOf)}` : ''}. XO added it up; no AI model did.
          </p>
          {(props.ours ?? []).map((w) => (
            <p key={w.word}>
              Here, “{w.word}” means {w.as}.
            </p>
          ))}
          {props.byModel === true ? <p>Your AI model said which columns you meant. It gave no number.</p> : null}
        </div>
      ) : null}
    </article>
  );
}
