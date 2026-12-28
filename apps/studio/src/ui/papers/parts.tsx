/**
 * ADR 0144 — a value and the paper it stands on. A page is fetched once and kept while this window is open; a cut-out shows the place of a
 * value as large as it needs to be read, with the value lit as if somebody had gone over it with a marker.
 */
import { useEffect, useState } from 'react';
import type { XoClient } from '../../platform/client';
import type { PaperCellWire, SpotWire } from '../../platform/wire-papers';
import { useSession } from '../session';

const MOST = 48;
const pages = new Map<string, Promise<string | undefined>>();
export function pageUrl(client: XoClient, ws: string, tableId: string, sourceId: string, page: number): Promise<string | undefined> {
  const key = `${ws}/${sourceId}/${page}`;
  const have = pages.get(key);
  if (have !== undefined) return have;
  // a page of an offer is asked for where the choice is (ADR 0157)
  const p = (
    tableId.startsWith('ch_') ? client.choicePage(ws, tableId, sourceId, page) : client.paperPage(ws, tableId, sourceId, page)
  ).then((r) => {
    if (!r.ok) {
      pages.delete(key);
      return undefined;
    }
    return URL.createObjectURL(r.value.blob);
  });
  pages.set(key, p);
  if (pages.size > MOST) {
    const [old, gone] = pages.entries().next().value as [string, Promise<string | undefined>];
    pages.delete(old);
    void gone.then((u) => u !== undefined && URL.revokeObjectURL(u));
  }
  return p;
}
export type PageState = { readonly is: 'loading' } | { readonly is: 'none' } | { readonly is: 'here'; readonly url: string };
export function usePage(ws: string, tableId: string, sourceId: string | undefined, page: number): PageState {
  const { client } = useSession();
  const [s, setS] = useState<{ readonly key: string; readonly state: PageState }>({ key: '', state: { is: 'loading' } });
  const key = `${sourceId}/${page}`;
  useEffect(() => {
    if (sourceId === undefined) return;
    let live = true;
    void pageUrl(client, ws, tableId, sourceId, page).then((url) => {
      if (live) setS({ key, state: url === undefined ? { is: 'none' } : { is: 'here', url } });
    });
    return () => {
      live = false;
    };
  }, [client, ws, tableId, sourceId, page, key]);
  return s.key === key ? s.state : { is: 'loading' };
}

const pc = (n: number) => `${(n * 100).toFixed(3)}%`;
/** The place of a value, cut out of its page: wide enough to see what stands beside it. */
export function CutOut(props: {
  ws: string;
  tableId: string;
  paper: string;
  spot: SpotWire;
  others?: readonly SpotWire[];
  alt: string;
  onOpen?: () => void;
}) {
  const { spot } = props;
  const page = usePage(props.ws, props.tableId, props.paper, spot.page);
  const [size, setSize] = useState<{ readonly w: number; readonly h: number } | undefined>();
  const all = [spot, ...(props.others ?? []).filter((o) => o.page === spot.page)];
  const [x0, x1, y0, y1] = [
    Math.min(...all.map((s) => s.x0)),
    Math.max(...all.map((s) => s.x1)),
    Math.min(...all.map((s) => s.y0)),
    Math.max(...all.map((s) => s.y1)),
  ];
  const ratio = size === undefined ? 1.4142 : size.h / size.w;
  // the value with room around it; more to its left, where papers say what it is
  const w = Math.min(1, Math.max((x1 - x0) * 1.5, 0.46));
  const left = Math.max(0, Math.min(1 - w, x1 + 0.03 - w * (x1 - x0 > w * 0.7 ? 1.05 : 0.94)));
  const h = Math.min(1, Math.max((y1 - y0) * 1.5, (w / ratio) * 0.3, y1 - y0 + 0.05));
  const top = Math.max(0, Math.min(1 - h, (y0 + y1) / 2 - h / 2));
  const body =
    page.is === 'here' ? (
      <span className="pp-cut-in" style={{ aspectRatio: `${w} / ${h * ratio}` }}>
        <img
          src={page.url}
          alt={props.alt}
          style={{ width: pc(1 / w), left: pc(-left / w), top: pc(-top / h) }}
          onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1.4142 })}
        />
        {all.map((s, i) => (
          <mark
            key={i}
            data-other={i > 0}
            style={{ left: pc((s.x0 - left) / w), top: pc((s.y0 - top) / h), width: pc((s.x1 - s.x0) / w), height: pc((s.y1 - s.y0) / h) }}
          />
        ))}
      </span>
    ) : (
      <span className="pp-cut-in" data-none={page.is === 'none'} style={{ aspectRatio: '3.4 / 1' }}>
        {page.is === 'none' ? <small>This page cannot be shown here</small> : null}
      </span>
    );
  return props.onOpen !== undefined && page.is === 'here' ? (
    <button type="button" className="pp-cut" aria-label="See the whole paper" onClick={props.onOpen}>
      {body}
    </button>
  ) : (
    <span className="pp-cut">{body}</span>
  );
}

const DAY = /^\d{4}-\d\d-\d\d$/;
/** A value as people write it: a day in words, an amount with its sign. */
export function said(c: { readonly value: string | number; readonly kind: string; readonly currency?: string }): string {
  if (typeof c.value === 'string')
    return DAY.test(c.value)
      ? new Date(`${c.value}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      : c.value;
  if (c.kind === 'money') return amount(c.value, c.currency);
  return `${c.value.toLocaleString('en-GB', { maximumFractionDigits: 4 })}${c.kind === 'percent' ? '%' : ''}`;
}
export function amount(n: number, sign: string | undefined): string {
  const s = Math.abs(n).toLocaleString(sign === '₹' ? 'en-IN' : 'en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const one = sign !== undefined && sign.length > 1 ? `${s} ${sign}` : `${sign ?? ''}${s}`;
  return n < 0 ? `−${one}` : one;
}
/** What XO is not sure of, asked in the fewest words. */
export function question(c: PaperCellWire, title: string): string {
  switch (c.doubt) {
    case 'two':
      return `Which one is “${title}”?`;
    case 'order':
      return 'Day first, or month first?';
    case 'blurred':
      return 'Is it read right?';
    case 'sum':
      return 'This does not add up. Is it read right?';
    default:
      return `Is this “${title}”?`;
  }
}
