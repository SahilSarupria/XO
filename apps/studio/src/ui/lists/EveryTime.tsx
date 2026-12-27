/** ADR 0140 — files that are always done the same way: each that came is a dot, and one that has something to ask can be answered here. */
import { useState } from 'react';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { ListRecipeWire } from '../../platform/wire-lists';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { formatAgo, loadedValue } from '../primitives';
import { useSession } from '../session';
import { JobById } from './JobCard';
import '../../styles/ways.css';
import '../../styles/lists.css';

export function EveryTime(props: { recipes: readonly ListRecipeWire[]; see: SeeActions }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const ws = props.see.workspaceId;
  const [open, setOpen] = useState<string | undefined>();
  const [ended, setEnded] = useState<ReadonlySet<string>>(new Set());
  const all = props.recipes.filter((r) => !ended.has(r.recipeId));
  if (all.length === 0) return null;
  return (
    <section className="lw-every" aria-label="Files done the same every time">
      <ul className="wy-lanes">
        {all.slice(0, 8).map((r) => {
          const asks = r.runs.filter((x) => x.asks > 0);
          const show = asks[0] ?? r.runs[0];
          const runs = [...r.runs].slice(0, 12).reverse();
          return (
            <li key={r.recipeId}>
              <button
                type="button"
                aria-expanded={open === r.recipeId}
                onClick={() => setOpen((o) => (o === r.recipeId ? undefined : r.recipeId))}
              >
                <span className="wy-lane-icon">
                  <Icon name="table" size={18} />
                </span>
                <span className="wy-lane-name">
                  <b>{r.name}</b>
                  <small>
                    {asks.length > 0
                      ? `${asks[0]!.file} has something to ask`
                      : show !== undefined
                        ? `${show.file}, ${formatAgo(show.at)}`
                        : 'Waiting for the next file'}
                  </small>
                </span>
                <span className="wy-runs" role="img" aria-label={`${r.runs.length} ${r.runs.length === 1 ? 'file' : 'files'} so far`}>
                  {runs.map((x) => (
                    <i key={x.jobId} data-tone={x.asks > 0 ? 'wait' : 'ok'} />
                  ))}
                </span>
              </button>
              {open === r.recipeId && show !== undefined ? (
                <div className="ask-wait-in">
                  <JobById
                    key={show.jobId}
                    jobId={show.jobId}
                    title={show.file}
                    see={props.see}
                    onSettled={() => cache?.invalidate(wsKey(ws, 'list-recipes'))}
                  />
                  <button
                    type="button"
                    className="chat-link"
                    onClick={() =>
                      void client.endListRecipe(ws, r.recipeId).then((x) => {
                        if (!x.ok) return;
                        setEnded((e) => new Set([...e, r.recipeId]));
                        cache?.invalidate(wsKey(ws, 'list-recipes'));
                      })
                    }
                  >
                    Stop doing this every time
                  </button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const DAYS_3 = 3 * 86_400_000;
/** On Home: only what came lately, or waits for an answer. */
export function LateFiles(props: { see: SeeActions; now?: number }) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const all = loadedValue(useQuery(wsKey(ws, 'list-recipes'), () => client.listRecipes(ws)).state) ?? [];
  const [now] = useState(() => props.now ?? Date.now());
  const lately = all.filter((r) => r.runs.some((x) => x.asks > 0) || (r.runs.length > 1 && now - Date.parse(r.runs[0]!.at) < DAYS_3));
  return <EveryTime recipes={lately} see={props.see} />;
}
