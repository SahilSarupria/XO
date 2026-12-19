import { formatWhen } from './primitives';
import { Button } from './kit';
import type { SetAsideGroupView } from '../platform/wire-constructed';

/**
 * V7 — what runs set aside, grouped by why: rows a workflow did not write to, messages that bounced or failed, changes another
 * system refused. Each group lists the items with the workflow and run they came from; fixing the cause (an address in the list, a
 * file named for its owner) and running again takes them up.
 */
const KIND_WORDS: Readonly<Record<SetAsideGroupView['kind'], string>> = {
  row: 'not written to',
  message: 'messages',
  change: 'changes',
};

export function SetAsideList(props: { groups: readonly SetAsideGroupView[]; picked: string | undefined; onPick: (key: string) => void }) {
  return (
    <ul className="ib-rows" aria-label="Set aside, by why">
      {props.groups.map((g) => {
        const key = `${g.kind}:${g.reason}`;
        return (
          <li key={key}>
            <button
              type="button"
              className="ib-row"
              aria-current={props.picked === key ? 'true' : undefined}
              onClick={() => props.onPick(key)}
            >
              <span className="ib-row-title">{sentence(g.reason)}</span>
              <span className="ib-row-sub">
                {g.count} {KIND_WORDS[g.kind]}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function SetAsideDetail(props: { group: SetAsideGroupView | undefined; onOpenWork?: () => void }) {
  const g = props.group;
  if (g === undefined) return <p className="muted">Nothing a run set aside in the last 30 days.</p>;
  return (
    <section aria-label={`Set aside: ${g.reason}`} className="stack">
      <h2>{sentence(g.reason)}</h2>
      <p className="muted">
        {g.count} {g.count === 1 ? 'item was' : 'items were'} set aside for this reason. Fix the cause (in the list, the files or the other
        system), then run the workflow again: what was set aside is taken up.
        {g.items.length < g.count ? ` The first ${g.items.length} are shown.` : ''}
      </p>
      <ul className="bare-list stack-sm" aria-label="Items">
        {g.items.map((i) => (
          <li key={`${i.runId}-${i.label}`} className="row between">
            <span>
              <strong>{i.label}</strong>
              <span className="muted small">
                {' '}
                · {i.name} · {formatWhen(i.at)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {props.onOpenWork !== undefined ? (
        <Button variant="secondary" onClick={props.onOpenWork}>
          Open workflows
        </Button>
      ) : null}
    </section>
  );
}

const sentence = (s: string) => (s === '' ? s : s.charAt(0).toUpperCase() + s.slice(1));
