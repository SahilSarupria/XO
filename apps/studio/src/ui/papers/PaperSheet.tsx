/**
 * ADR 0144, 0145 — a paper with every value lit where it stands. Tap a value to see its place, tap a place to see its value; where XO is
 * wrong, point at the right spot and it looks there on the next paper of that make.
 */
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { PaperTableWire, SpotWire } from '../../platform/wire-papers';
import { Icon } from '../icons';
import { Sheet } from '../kit';
import { Spinner } from '../primitives';
import { said, usePage } from './parts';

export interface At {
  readonly paper: string;
  readonly line?: number;
  readonly column: number;
}
export type Fix =
  | { readonly right: true }
  | { readonly nothing: true }
  | { readonly other: number }
  | { readonly value: string }
  | { readonly spot: SpotWire };
const pc = (n: number) => `${(n * 100).toFixed(3)}%`;
const COULD_NOT: Readonly<Record<string, string>> = {
  nothing: 'XO finds no words on this paper.',
  file: 'This file cannot be opened. It may be locked with a password.',
};

export function PaperSheet(props: {
  ws: string;
  table: PaperTableWire;
  at: At | { readonly paper: string };
  /** Opened to point at the right place. */
  point?: boolean;
  busy: boolean;
  said?: string | undefined;
  onAt: (at: At) => void;
  onSettle: (at: At, fix: Fix) => Promise<boolean>;
  onPaper: (what: 'out' | 'count', sourceId: string) => void;
  onClose: () => void;
}) {
  const { table: t, at } = props;
  const paper = t.papers.find((p) => p.sourceId === at.paper);
  const rows = t.rows.filter((r) => r.paper === at.paper);
  const column = 'column' in at ? at.column : undefined;
  const line = 'column' in at ? at.line : rows[0]?.line;
  const row = rows.find((r) => r.line === line) ?? rows[0];
  const cell = column === undefined ? undefined : row?.cells[column];
  const [page, setPage] = useState(cell?.spot?.page ?? 1);
  // on a phone a whole page is too small to read: one that is opened at a value opens near it
  const [close, setClose] = useState(() => column !== undefined && window.matchMedia?.('(max-width: 600px)').matches === true);
  const [point, setPoint] = useState(props.point === true);
  const [typing, setTyping] = useState<string | undefined>();
  const [drag, setDrag] = useState<{ readonly x: number; readonly y: number; readonly x1: number; readonly y1: number } | undefined>();
  const box = useRef<HTMLDivElement>(null);
  const pic = usePage(props.ws, t.tableId, paper?.sourceId, page);
  const spotPage = cell?.spot?.page;
  useEffect(() => {
    if (spotPage !== undefined) setPage(spotPage);
  }, [spotPage, column]);
  // the place that is looked at comes into view, however large the page is shown
  const [loaded, setLoaded] = useState('');
  const spot = cell?.spot;
  useEffect(() => {
    const el = box.current;
    if (el === null || spot === undefined || spot.page !== page) return;
    el.scrollTo?.({
      left: ((spot.x0 + spot.x1) / 2) * el.scrollWidth - el.clientWidth / 2,
      top: ((spot.y0 + spot.y1) / 2) * el.scrollHeight - el.clientHeight / 2,
      behavior: 'auto',
    });
  }, [spot, page, close, loaded]);
  if (paper === undefined) return null;
  const pages = Math.max(1, paper.pages);
  const title = column === undefined ? undefined : t.columns[column]?.title;

  const where = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const inside = (n: number) => Math.max(0, Math.min(1, n));
    return { x: inside((e.clientX - r.left) / r.width), y: inside((e.clientY - r.top) / r.height) };
  };
  const settle = async (fix: Fix) => {
    if (column === undefined) return;
    if (await props.onSettle({ paper: at.paper, ...(row?.line !== undefined ? { line: row.line } : {}), column }, fix)) {
      setPoint(false);
      setTyping(undefined);
    }
  };
  return (
    <Sheet open title={paper.who ?? paper.name} {...(paper.who !== undefined ? { description: paper.name } : {})} onClose={props.onClose}>
      <div className="pp-sheet" data-point={point}>
        {point && title !== undefined ? (
          <p className="pp-point" role="status">
            <Icon name="hand" size={18} />
            <span>
              Tap <b>{title}</b> on the paper
            </span>
            <button type="button" onClick={() => setPoint(false)}>
              Leave it
            </button>
          </p>
        ) : null}
        {paper.state === 'unread' ? (
          <p className="pp-note" role="note">
            <Icon name="warn" size={16} />
            {COULD_NOT[paper.why ?? ''] ?? 'XO could not read this paper.'}
          </p>
        ) : null}
        {paper.cut === true ? (
          <p className="pp-note" role="note">
            <Icon name="warn" size={16} />
            <span>A long one: only its first pages were read.</span>
          </p>
        ) : null}
        {paper.twice !== undefined ? (
          <p className="pp-note" role="note">
            <Icon name="split" size={16} />
            <span>This one is there twice, so it is counted once.</span>
            <button type="button" disabled={props.busy} onClick={() => props.onPaper('count', paper.sourceId)}>
              Count it too
            </button>
          </p>
        ) : null}
        <div className="pp-page-box" ref={box} data-close={close}>
          {pic.is === 'here' ? (
            <div
              className="pp-page"
              onPointerDown={(e) => {
                if (!point || props.busy) return;
                const p = where(e);
                if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture?.(e.pointerId);
                setDrag({ ...p, x1: p.x, y1: p.y });
              }}
              onPointerMove={(e) => {
                if (drag === undefined || e.pointerType !== 'mouse') return;
                const p = where(e);
                setDrag({ ...drag, x1: p.x, y1: p.y });
              }}
              // a finger that moves is scrolling the page, not pointing
              onPointerCancel={() => setDrag(undefined)}
              onPointerUp={() => {
                if (drag === undefined) return;
                setDrag(undefined);
                void settle({
                  spot: {
                    page,
                    x0: Math.min(drag.x, drag.x1),
                    x1: Math.max(drag.x, drag.x1),
                    y0: Math.min(drag.y, drag.y1),
                    y1: Math.max(drag.y, drag.y1),
                  },
                });
              }}
            >
              <img
                src={pic.url}
                alt={`Page ${page} of ${paper.name}`}
                draggable={false}
                onLoad={() => setLoaded(`${paper.sourceId}/${page}`)}
              />
              {rows.flatMap((r) =>
                r.cells.map((c, i) =>
                  c?.spot === undefined || c.spot.page !== page ? null : (
                    <button
                      key={`${r.line ?? ''}/${i}`}
                      type="button"
                      className="pp-lit"
                      tabIndex={point ? -1 : 0}
                      aria-label={`${t.columns[i]!.title}: ${said(c)}`}
                      aria-pressed={i === column && r.line === row?.line}
                      data-doubt={c.doubt !== undefined}
                      style={{
                        left: pc(c.spot.x0),
                        top: pc(c.spot.y0),
                        width: pc(c.spot.x1 - c.spot.x0),
                        height: pc(c.spot.y1 - c.spot.y0),
                      }}
                      onClick={() => {
                        if (!point) props.onAt({ paper: r.paper, ...(r.line !== undefined ? { line: r.line } : {}), column: i });
                      }}
                    />
                  ),
                ),
              )}
              {drag !== undefined ? (
                <span
                  className="pp-drag"
                  style={{
                    left: pc(Math.min(drag.x, drag.x1)),
                    top: pc(Math.min(drag.y, drag.y1)),
                    width: pc(Math.abs(drag.x1 - drag.x)),
                    height: pc(Math.abs(drag.y1 - drag.y)),
                  }}
                />
              ) : null}
            </div>
          ) : pic.is === 'none' ? (
            <p className="pp-none">This page cannot be shown here.</p>
          ) : (
            <Spinner label="Opening the paper" />
          )}
        </div>
        <div className="pp-tools">
          {pages > 1 ? (
            <div className="pp-pages" role="group" aria-label="Pages">
              <button type="button" aria-label="The page before" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                <Icon name="back" size={16} />
              </button>
              <span>
                {page} of {pages}
              </span>
              <button type="button" aria-label="The next page" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>
                <Icon name="chevron" size={16} />
              </button>
            </div>
          ) : null}
          <button type="button" aria-pressed={close} onClick={() => setClose((c) => !c)}>
            <Icon name={close ? 'fit' : 'search'} size={16} />
            {close ? 'Whole page' : 'Closer'}
          </button>
          <button type="button" disabled={props.busy} onClick={() => props.onPaper('out', paper.sourceId)}>
            <Icon name="x" size={16} />
            Take it out
          </button>
        </div>

        {column !== undefined && title !== undefined && row !== undefined ? (
          <section className="pp-one" aria-label={title}>
            <p>
              <small>{title}</small>
              <b data-empty={cell === undefined}>{cell === undefined ? 'Not on this paper' : said(cell)}</b>
              {cell?.by === 'person' ? <em>settled by you</em> : cell?.doubt !== undefined ? <em data-ask="true">to check</em> : null}
            </p>
            {typing !== undefined ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (typing.trim() !== '') void settle({ value: typing.trim() });
                }}
              >
                <input
                  value={typing}
                  autoFocus
                  aria-label={`${title}, typed`}
                  placeholder={title}
                  onChange={(e) => setTyping(e.target.value)}
                />
                <button type="submit" className="lw-main" disabled={props.busy || typing.trim() === ''}>
                  Save
                </button>
              </form>
            ) : point ? null : (
              <div className="lw-do">
                {cell?.doubt !== undefined ? (
                  <button type="button" className="lw-main" disabled={props.busy} onClick={() => void settle({ right: true })}>
                    <Icon name="check" size={16} />
                    It is right
                  </button>
                ) : null}
                {paper.state === 'read' ? (
                  <button type="button" disabled={props.busy} onClick={() => setPoint(true)}>
                    <Icon name="hand" size={16} />
                    Show XO the place
                  </button>
                ) : null}
                <button type="button" disabled={props.busy} onClick={() => setTyping(cell === undefined ? '' : cell.text)}>
                  <Icon name="pen" size={16} />
                  Type it
                </button>
                {cell !== undefined ? (
                  <button type="button" className="lw-quiet" disabled={props.busy} onClick={() => void settle({ nothing: true })}>
                    Leave it empty
                  </button>
                ) : null}
              </div>
            )}
          </section>
        ) : null}
        {props.said !== undefined ? (
          <p className="lw-kept" role="status">
            <Icon name="check" size={16} />
            {props.said}
          </p>
        ) : null}
        {row !== undefined && !point ? (
          <ul className="pp-facts" aria-label="What XO read">
            {t.columns.map((c, i) => {
              const x = row.cells[i];
              return (
                <li key={`${c.title}/${i}`}>
                  <button
                    type="button"
                    aria-pressed={i === column}
                    data-doubt={x?.doubt !== undefined}
                    data-empty={x === undefined}
                    onClick={() => {
                      setTyping(undefined);
                      props.onAt({ paper: at.paper, ...(row.line !== undefined ? { line: row.line } : {}), column: i });
                    }}
                  >
                    <small>{c.title}</small>
                    <b>{x === undefined ? 'empty' : said(x)}</b>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </Sheet>
  );
}
