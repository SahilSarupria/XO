/** ADR 0143 — every job as one short line with its people on it: which goes, where they are, and which waits for this person. */
import { useQuery, wsKey } from '../../platform/query';
import type { WholeLineWire } from '../../platform/wire-whole';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue } from '../primitives';
import { useSession } from '../session';
import { behindIn, stateWords } from './LineCard';
import { n, STOP_ICON } from './parts';
import '../../styles/whole.css';

export function useWholeJobs(ws: string): readonly WholeLineWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'whole-jobs'), () => client.wholeJobs(ws)).state) ?? [];
}
export function Lane(props: { job: WholeLineWire; onOpen: () => void }) {
  const { job: j } = props;
  const a = j.account;
  const main = j.stops.filter((s) => s.who !== 'done');
  const done = (a?.done ?? 0) + j.stops.filter((s) => s.who === 'done').reduce((k, s) => k + s.here, 0);
  const news = j.news.filter((x) => !x.seen).length;
  return (
    <button type="button" className="wj-lane" data-state={j.state} onClick={props.onOpen}>
      <span className="wj-lane-head">
        <b>{j.name}</b>
        <small data-state={j.state}>{stateWords(j)}</small>
        {news > 0 ? <em>{n(news, 'new thing')}</em> : null}
      </span>
      <span
        className="wj-track"
        role="img"
        aria-label={
          a === undefined || a.all === 0 || j.list === undefined
            ? n(j.stops.length, 'step')
            : `${a.all} on it: ${[...main.filter((s) => s.here > 0).map((s) => `${s.here} at ${s.title}`), ...(done > 0 ? [`${done} ${j.done ?? 'done'}`] : []), ...(behindIn(j) > 0 ? [`${behindIn(j)} ${j.open ?? 'still open'}`] : [])].join(', ')}`
        }
      >
        {main.map((s) => (
          <span key={s.id} data-here={s.here > 0} data-wait={s.waits.length > 0 || s.ask !== undefined}>
            <Icon name={STOP_ICON[s.do] ?? 'dots'} size={14} />
            {j.list !== undefined && s.here > 0 ? <i>{s.here}</i> : null}
          </span>
        ))}
        <span data-end="true" data-here={done > 0}>
          <Icon name={j.done !== undefined ? 'check' : 'goal'} size={14} />
          {done > 0 ? <i>{done}</i> : null}
        </span>
      </span>
    </button>
  );
}
/** On Home: the jobs that go, or that have something to say. */
export function Jobs(props: { see: SeeActions }) {
  const jobs = useWholeJobs(props.see.workspaceId);
  const on = jobs
    .filter((j) => j.gather === undefined && j.board === undefined)
    .filter((j) => j.state !== 'finished' || j.news.some((x) => !x.seen))
    .slice(0, 4);
  if (on.length === 0) return null;
  return (
    <section className="wj-lanes" aria-label="Your jobs">
      <h3>Your jobs</h3>
      <ul className="bare-list">
        {on.map((j) => (
          <li key={j.jobId}>
            <Lane job={j} onOpen={() => props.see.ask(j.name)} />
          </li>
        ))}
      </ul>
    </section>
  );
}
