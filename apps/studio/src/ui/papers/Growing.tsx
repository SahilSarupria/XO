/** ADR 0145 — tables that take in the next paper by themselves: each opens where it stands, with what came in marked. */
import { useState } from 'react';
import { useQuery, wsKey } from '../../platform/query';
import type { PaperPileWire } from '../../platform/wire-papers';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue } from '../primitives';
import { useSession } from '../session';
import { PapersById } from './PaperCard';
import '../../styles/ways.css';
import '../../styles/lists.css';
import '../../styles/papers.css';

export function Growing(props: { piles: readonly PaperPileWire[]; see: SeeActions }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.piles.length === 0) return null;
  return (
    <section className="lw-every" aria-label="Tables that take in the next paper">
      <ul className="wy-lanes">
        {props.piles.slice(0, 8).map((p) => (
          <li key={p.tableId}>
            <button
              type="button"
              aria-expanded={open === p.tableId}
              onClick={() => setOpen((o) => (o === p.tableId ? undefined : p.tableId))}
            >
              <span className="wy-lane-icon">
                <Icon name="file" size={18} />
              </span>
              <span className="wy-lane-name">
                <b>{p.name}</b>
                <small>
                  {p.fresh > 0
                    ? `${p.fresh} came in`
                    : p.asks > 0
                      ? `${p.asks} to check`
                      : `${p.papers} ${p.papers === 1 ? 'paper' : 'papers'}, waiting for the next`}
                </small>
              </span>
              <span className="pp-laid" aria-hidden="true">
                {Array.from({ length: Math.min(p.papers, 6) }, (_, i) => (
                  <i key={i} data-new={i >= Math.min(p.papers, 6) - p.fresh} />
                ))}
              </span>
            </button>
            {open === p.tableId ? (
              <div className="ask-wait-in">
                <PapersById tableId={p.tableId} name={p.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** On Home: only those where papers came in by themselves, or where one that did has something to look at. */
export function LatePapers(props: { see: SeeActions }) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const all = loadedValue(useQuery(wsKey(ws, 'papers'), () => client.papers(ws), { pollMs: 60_000 }).state) ?? [];
  // what was looked at a moment ago stays open where it is being read
  const [first, setFirst] = useState<ReadonlySet<string>>(new Set());
  const late = all.filter((p) => p.every && (p.fresh > 0 || p.asks > 0 || first.has(p.tableId)));
  const more = late.filter((p) => !first.has(p.tableId));
  if (more.length > 0) setFirst(new Set([...first, ...more.map((p) => p.tableId)]));
  return <Growing piles={late} see={props.see} />;
}
