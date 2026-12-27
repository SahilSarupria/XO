/** ADR 0137 — the pages a person is working on, as small sheets on Home. A tap opens one right there. */
import { useState } from 'react';
import { useQuery, wsKey } from '../../platform/query';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue } from '../primitives';
import { useSession } from '../session';
import { PageById } from './PageCard';

export function Shelf(props: { see: SeeActions }) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const [open, setOpen] = useState<string | undefined>();
  const all = loadedValue(useQuery(wsKey(ws, 'drafts'), () => client.drafts(ws)).state) ?? [];
  // what was sent or taken is done with; a page that is open here stays until it is closed
  const mine = all.filter((d) => d.done === undefined || d.draftId === open).slice(0, 8);
  if (mine.length === 0) return null;
  return (
    <section className="dr-shelf" aria-label="Your pages">
      <ul>
        {mine.map((d) => (
          <li key={d.draftId}>
            <button
              type="button"
              className="dr-mini"
              aria-expanded={open === d.draftId}
              onClick={() => setOpen((o) => (o === d.draftId ? undefined : d.draftId))}
            >
              <b>{d.title}</b>
              <span aria-hidden="true">{d.begins}</span>
              <em data-ready={d.open === 0}>{d.open === 0 ? 'Ready' : `${d.open} to fill`}</em>
            </button>
          </li>
        ))}
      </ul>
      {open !== undefined ? (
        <PageById key={open} draftId={open} title={mine.find((d) => d.draftId === open)?.title ?? 'A page'} see={props.see} />
      ) : null}
    </section>
  );
}
