/**
 * ADR 0144, 0145 — papers dropped in the chat, as the table they are. The papers lie on top and take on their picture as they are read; the
 * rows stand below, every value one tap from its place on the paper; what XO is not sure of is a cut-out of the paper with a yes or a fix.
 */
import { useEffect, useRef, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { PaperCellWire, PaperRowWire, PaperTableWire, PaperWire } from '../../platform/wire-papers';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { PaperSheet, type At, type Fix } from './PaperSheet';
import { amount, CutOut, question, said, usePage } from './parts';
import '../../styles/lists.css';
import '../../styles/papers.css';

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
const ROWS = 8;
const LYING = 24;

/** One from an earlier conversation, or one of the piles beside this one, as it stands now. */
export function PapersById(props: { tableId: string; name: string; see: SeeActions; onSeen?: () => void }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `papers-${props.tableId}`), () =>
    client.paperTable(props.see.workspaceId, props.tableId),
  ).state;
  const t = loadedValue(s);
  if (t !== undefined) return <PaperCard table={t} see={props.see} {...(props.onSeen !== undefined ? { onSeen: props.onSeen } : {})} />;
  return s.phase === 'error' ? <p className="lw-soft">“{props.name}” was forgotten.</p> : <Spinner label={`Opening “${props.name}”`} />;
}

interface Asked {
  readonly at: At;
  readonly cell: PaperCellWire;
  readonly title: string;
  readonly from: string;
}
/** Every value XO is not sure of, paper by paper. */
export const asksOf = (t: PaperTableWire): readonly Asked[] =>
  t.rows.flatMap((r) =>
    r.cells.flatMap((cell, column) => {
      if (cell?.doubt === undefined) return [];
      const p = t.papers.find((x) => x.sourceId === r.paper);
      return [
        {
          at: { paper: r.paper, ...(r.line !== undefined ? { line: r.line } : {}), column },
          cell,
          title: t.columns[column]!.title,
          from: p?.who ?? p?.name ?? '',
        },
      ];
    }),
  );
const keyOf = (r: PaperRowWire) => `${r.paper}/${r.line ?? ''}`;

export function PaperCard(props: { table: PaperTableWire; see: SeeActions; onSeen?: () => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see, onSeen } = props;
  const ws = see.workspaceId;
  const [t, setT] = useState(props.table);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [told, setTold] = useState<string | undefined>();
  const [open, setOpen] = useState<{ readonly at: At | { readonly paper: string }; readonly point?: boolean } | undefined>();
  const [all, setAll] = useState(false);
  const [cols, setCols] = useState(false);
  const [naming, setNaming] = useState<string | undefined>();
  const [gone, setGone] = useState(false);
  const [beside, setBeside] = useState<string | undefined>();
  const checks = useRef<HTMLElement>(null);
  const { tableId } = t;
  const reading = t.state === 'reading';
  // those that came in while this card is open stay marked, though they have been seen
  const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set(props.table.papers.filter((p) => p.fresh).map((p) => p.sourceId)));

  // papers are read while the card is open, and new ones come by themselves: the card shows what is there now
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `papers-${tableId}`);
    const held = () => loadedValue(cache.state<PaperTableWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.paperTable(ws, tableId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setT((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, reading ? 900 : 60_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, tableId, reading]);
  // those that came by themselves are in front of the person now
  const looked = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const came = t.papers.filter((p) => p.fresh && !looked.current.has(p.sourceId)).map((p) => p.sourceId);
    if (came.length === 0) return;
    looked.current = new Set([...looked.current, ...came]);
    setFresh((was) => new Set([...was, ...came]));
    void client.paperDo(ws, tableId, 'seen').then((r) => {
      if (!r.ok) return;
      cache?.invalidate(wsKey(ws, 'papers'));
      onSeen?.();
    });
  }, [client, cache, ws, tableId, t.papers, onSeen]);

  const now = (next: PaperTableWire) => {
    setT(next);
    for (const k of [`papers-${tableId}`, 'papers']) cache?.invalidate(wsKey(ws, k));
  };
  async function act(
    words: string,
    what: Parameters<typeof client.paperDo>[2],
    body: Readonly<Record<string, unknown>> = {},
  ): Promise<PaperTableWire | undefined> {
    setBusy(words);
    setProblem(undefined);
    setTold(undefined);
    const r = await client.paperDo(ws, tableId, what, body);
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      return undefined;
    }
    now(r.value);
    return r.value;
  }
  const settle = async (at: At, fix: Fix): Promise<boolean> => {
    setBusy('Putting it in');
    setProblem(undefined);
    setTold(undefined);
    const r = await client.settlePaper(ws, tableId, at, fix);
    setBusy(undefined);
    if (!r.ok) {
      setProblem(r.problem);
      return false;
    }
    now(r.value.table);
    if (t.kept) cache?.invalidate(wsKey(ws, 'sources'));
    if (r.value.also > 0) setTold(`XO looked there on the others like it: ${count(r.value.also, 'more value', 'more values')} filled in.`);
    else if ('spot' in fix) setTold('XO looks there on the next one like it.');
    return true;
  };
  const take = async () => {
    setBusy('Making the Excel file');
    setProblem(undefined);
    const f = await client.paperFile(ws, tableId, 'xlsx');
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${t.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setTold('Saved.');
  };
  const keep = async (every?: boolean) => {
    const v = await act(every === undefined ? 'Keeping it here' : 'Remembering it', 'keep', every !== undefined ? { every } : {});
    if (v === undefined) return;
    for (const k of ['sources', 'list-recipes']) cache?.invalidate(wsKey(ws, k));
    setTold(
      every === undefined
        ? 'Kept as a list. Ask anything about it.'
        : every
          ? 'The next one like these adds its own row.'
          : 'Papers that come are left alone from now on.',
    );
  };

  if (gone) return <p className="lw-soft">“{t.name}” is forgotten. The papers are still in Sources.</p>;
  const asks = asksOf(t);
  // what came in stands on top, where it is seen
  const inOrder = fresh.size > 0 ? [...t.rows.filter((r) => fresh.has(r.paper)), ...t.rows.filter((r) => !fresh.has(r.paper))] : t.rows;
  const long = t.rows.length > ROWS + 3;
  const rows = all || !long ? inOrder : inOrder.slice(0, ROWS);
  const unread = t.papers.filter((p) => p.state === 'unread').length;
  const twice = t.papers.filter((p) => p.twice !== undefined).length;
  const cut = t.papers.filter((p) => p.cut === true && p.twice === undefined).length;
  const sums = t.columns.filter((c) => c.sum !== undefined);
  const money = sums.find((c) => /\btotal\b/i.test(c.title)) ?? [...sums].sort((a, b) => b.sum! - a.sum!)[0];
  const due = t.columns.find((c) => c.kind === 'date' && /\b(?:due|pay|expir|until|next|renew)/i.test(c.title));
  const first = t.columns.findIndex((c) => c.kind === 'name' || c.kind === 'text');
  return (
    <div className="lw-card pp-card" aria-busy={busy !== undefined || reading}>
      <header className="lw-head">
        <span className="lw-icon">
          <Icon name="file" size={18} />
        </span>
        {naming !== undefined ? (
          <form
            className="pp-name"
            onSubmit={(e) => {
              e.preventDefault();
              const name = naming.trim();
              if (name === '') return;
              void act('Renaming it', 'name', { name }).then((r) => r !== undefined && setNaming(undefined));
            }}
          >
            <input value={naming} autoFocus aria-label="Name of this table" onChange={(e) => setNaming(e.target.value)} />
            <button type="submit">Save</button>
          </form>
        ) : (
          <h4>
            <button type="button" className="pp-rename" title="Rename it" onClick={() => setNaming(t.name)}>
              {t.name}
            </button>
          </h4>
        )}
        {asks.length > 0 && !reading ? (
          <button
            type="button"
            className="lw-badge pp-to-check"
            onClick={() => checks.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })}
          >
            {asks.length} to check
          </button>
        ) : null}
      </header>

      {t.left.length > 0 ? (
        <p className="lw-note" role="note">
          <Icon name="warn" size={15} />
          <span>Not done: {t.left.map((u) => `“${u}”`).join(', ')}</span>
        </p>
      ) : null}

      <Pile table={t} ws={ws} fresh={fresh} onOpen={(sourceId) => setOpen({ at: { paper: sourceId } })} />
      <p className="pp-count" role="status">
        {reading ? (
          <>
            Reading <b>{Math.min(t.read + 1, t.of)}</b> of {t.of}
          </>
        ) : (
          <>
            <b>{count(t.papers.length - twice - unread, 'paper')}</b>
            <span>{count(t.rows.length, 'row')}</span>
            {fresh.size > 0 ? <span data-new="true">{fresh.size} new</span> : null}
            {twice > 0 ? <span>{twice} there twice</span> : null}
            {unread > 0 ? <span data-bad="true">{unread} not read</span> : null}
            {cut > 0 ? <span data-bad="true">{cut} read in part</span> : null}
            {t.empty > 0 ? <span>{t.empty} empty</span> : null}
          </>
        )}
      </p>

      {money !== undefined && !reading && t.rows.length > 1 ? <Sum table={t} column={t.columns.indexOf(money)} by={first} /> : null}

      {t.columns.length > 0 && t.rows.length > 0 ? (
        <div className="lw-rows">
          <div className="lw-table pp-table" tabIndex={0} role="region" aria-label={`${t.name}, the table`}>
            <table>
              <thead>
                <tr>
                  {t.columns.map((c, i) => (
                    <th key={`${c.title}/${i}`} scope="col" data-num={c.kind === 'money' || c.kind === 'number'}>
                      {c.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={keyOf(r)} data-new={fresh.has(r.paper)}>
                    {r.cells.map((c, i) => (
                      <td key={i} data-num={t.columns[i]!.kind === 'money' || t.columns[i]!.kind === 'number'}>
                        <button
                          type="button"
                          data-doubt={c?.doubt !== undefined}
                          data-empty={c === undefined}
                          aria-label={
                            c === undefined
                              ? `Empty: ${t.columns[i]!.title}`
                              : `${said(c)}${c.doubt !== undefined ? ', to check' : ''}: see it on the paper`
                          }
                          onClick={() => setOpen({ at: { paper: r.paper, ...(r.line !== undefined ? { line: r.line } : {}), column: i } })}
                        >
                          {c === undefined ? '–' : said(c)}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {money !== undefined && t.rows.length > 1 && !reading ? (
                <tfoot>
                  <tr>
                    {t.columns.map((c, i) => {
                      const has = t.rows.filter((r) => r.cells[i] !== undefined).length;
                      return (
                        <td key={i} data-num="true">
                          {c.sum !== undefined ? (
                            <>
                              <b>{amount(c.sum, c.currency)}</b>
                              {has < t.rows.length ? (
                                <small>
                                  {has} of {t.rows.length}
                                </small>
                              ) : null}
                            </>
                          ) : i === (first < 0 ? 0 : first) ? (
                            'All'
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
          {long ? (
            <button type="button" className="chat-link" onClick={() => setAll((x) => !x)}>
              {all ? 'Fewer rows' : `All ${t.rows.length.toLocaleString('en-GB')} rows`}
            </button>
          ) : null}
        </div>
      ) : null}

      {asks.length > 0 && !reading ? (
        <section className="pp-checks" ref={checks} aria-label="To check">
          <Check
            key={`${asks[0]!.at.paper}/${asks[0]!.at.line ?? ''}/${asks[0]!.at.column}`}
            ws={ws}
            tableId={tableId}
            asked={asks[0]!}
            left={asks.length}
            busy={busy !== undefined}
            onSettle={(fix) => settle(asks[0]!.at, fix)}
            onOpen={(point) => setOpen({ at: asks[0]!.at, ...(point ? { point } : {}) })}
            onAll={() => void act('Putting them in', 'right').then((r) => r !== undefined && setTold('All settled.'))}
          />
        </section>
      ) : null}

      {told !== undefined && open === undefined ? (
        <p className="lw-kept" role="status">
          <Icon name="check" size={16} />
          {told}
        </p>
      ) : null}
      {problem !== undefined && open === undefined ? <ProblemNotice problem={problem} /> : null}

      {t.like !== undefined && !reading ? (
        <div className="pp-like">
          <span className="pp-heap" aria-hidden="true" />
          <p>
            Like the {count(t.like.papers, 'paper')} in <b>{t.like.name}</b>
          </p>
          <button
            type="button"
            disabled={busy !== undefined}
            onClick={() => void act('Adding them', 'into', { tableId: t.like!.tableId }).then((r) => r !== undefined && setTold('Added.'))}
          >
            Add {t.papers.length === 1 ? 'it' : 'them'}
          </button>
        </div>
      ) : null}

      {!reading && t.rows.length > 0 ? (
        <div className="lw-do">
          <button type="button" className="lw-main" disabled={busy !== undefined} onClick={() => void take()}>
            <Icon name="out" size={16} />
            Excel
          </button>
          {see.canAuthor && !t.kept ? (
            <button type="button" disabled={busy !== undefined} onClick={() => void keep()}>
              <Icon name="pin" size={16} />
              Keep it here
            </button>
          ) : null}
          <button type="button" aria-expanded={cols} onClick={() => setCols((c) => !c)}>
            <Icon name="table" size={16} />
            Columns
          </button>
        </div>
      ) : null}
      {cols ? <Columns table={t} busy={busy !== undefined} onSet={(b) => void act('Reading the papers for it', 'columns', b)} /> : null}

      {t.kept && see.canAuthor && !reading ? (
        <div className="pp-every">
          <button
            type="button"
            role="switch"
            aria-checked={t.every}
            className="lw-switch"
            aria-label="Add the next ones by itself"
            disabled={busy !== undefined}
            onClick={() => void keep(!t.every)}
          />
          <p>
            <b>Add the next ones by itself</b>
            <small>Dropped here, or arriving in a connected folder</small>
          </p>
        </div>
      ) : null}
      {t.kept && !reading ? (
        <ul className="lw-next" aria-label="Next">
          {[
            ...(money !== undefined ? [`How much is the ${money.title.toLowerCase()} in ${t.name}?`] : []),
            ...(money !== undefined && first >= 0 ? [`${money.title} by ${t.columns[first]!.title.toLowerCase()} in ${t.name}`] : []),
            ...(due !== undefined ? [`${t.name} with ${due.title.toLowerCase()} in the next 7 days`] : []),
          ].map((x) => (
            <li key={x}>
              <button type="button" onClick={() => see.ask(x)}>
                {x}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {t.also.length > 0 ? (
        <div className="pp-also">
          <p>Also dropped, of another kind</p>
          <ul>
            {t.also.map((o) => (
              <li key={o.tableId}>
                <button
                  type="button"
                  aria-expanded={beside === o.tableId}
                  onClick={() => setBeside((b) => (b === o.tableId ? undefined : o.tableId))}
                >
                  <span className="pp-heap" aria-hidden="true" />
                  <b>{o.name}</b>
                  <small>{o.papers}</small>
                </button>
              </li>
            ))}
          </ul>
          {beside !== undefined ? (
            <PapersById key={beside} tableId={beside} name={t.also.find((o) => o.tableId === beside)?.name ?? ''} see={see} />
          ) : null}
        </div>
      ) : null}

      {!reading ? (
        <button
          type="button"
          className="chat-link pp-forget"
          disabled={busy !== undefined}
          onClick={() => {
            setBusy('Forgetting it');
            void client.forgetPapers(ws, tableId).then((r) => {
              setBusy(undefined);
              if (!r.ok) return setProblem(r.problem);
              cache?.invalidate(wsKey(ws, 'papers'));
              setGone(true);
            });
          }}
        >
          Forget this table
        </button>
      ) : null}
      {busy !== undefined ? <Spinner label={busy} /> : null}

      {open !== undefined ? (
        <PaperSheet
          key={open.at.paper}
          ws={ws}
          table={t}
          at={open.at}
          busy={busy !== undefined}
          said={problem?.message ?? told}
          {...(open.point === true ? { point: true } : {})}
          onAt={(at) => setOpen({ at })}
          onSettle={settle}
          onPaper={(what, sourceId) =>
            void act(what === 'out' ? 'Taking it out' : 'Counting it', 'papers', { [what]: sourceId }).then((r) => {
              if (r !== undefined && what === 'out') setOpen(undefined);
            })
          }
          onClose={() => {
            setOpen(undefined);
            setProblem(undefined);
          }}
        />
      ) : null}
    </div>
  );
}

/** The papers as they lie there: blank until they are read, then a small picture of each. */
function Pile(props: { table: PaperTableWire; ws: string; fresh: ReadonlySet<string>; onOpen: (sourceId: string) => void }) {
  const { table: t } = props;
  const some = t.papers.slice(0, LYING);
  return (
    <ul className="pp-pile" aria-label="The papers">
      {some.map((p) => (
        <li key={p.sourceId}>
          <Lying
            paper={p}
            ws={props.ws}
            tableId={t.tableId}
            fresh={props.fresh.has(p.sourceId)}
            asks={asksOn(t, p)}
            onOpen={props.onOpen}
          />
        </li>
      ))}
      {t.papers.length > LYING ? <li className="pp-more">+{t.papers.length - LYING}</li> : null}
    </ul>
  );
}
const asksOn = (t: PaperTableWire, p: PaperWire) =>
  t.rows.filter((r) => r.paper === p.sourceId).reduce((n, r) => n + r.cells.filter((c) => c?.doubt !== undefined).length, 0);
function Lying(props: { paper: PaperWire; ws: string; tableId: string; fresh: boolean; asks: number; onOpen: (sourceId: string) => void }) {
  const { paper: p } = props;
  const pic = usePage(props.ws, props.tableId, p.state === 'waiting' ? undefined : p.sourceId, 1);
  const what =
    p.state === 'waiting'
      ? 'being read'
      : p.state === 'unread'
        ? 'not read'
        : p.twice !== undefined
          ? 'there twice'
          : props.asks > 0
            ? `${props.asks} to check`
            : '';
  const name = p.who ?? p.name;
  return (
    <button
      type="button"
      className="pp-lying"
      data-state={p.state}
      data-twice={p.twice !== undefined}
      data-new={props.fresh}
      disabled={p.state === 'waiting'}
      aria-label={`${name}${what !== '' ? `, ${what}` : ''}`}
      title={p.name}
      onClick={() => props.onOpen(p.sourceId)}
    >
      <span className="pp-thumb">
        {pic.is === 'here' && p.state !== 'waiting' ? <img src={pic.url} alt="" loading="lazy" /> : null}
        {p.state === 'unread' ? <Icon name="warn" size={18} /> : null}
        {p.twice !== undefined ? <i>×2</i> : props.asks > 0 ? <i data-ask="true">{props.asks}</i> : null}
      </span>
      <small>{name}</small>
    </button>
  );
}

/** What it all comes to, and whose it is: seen before any row is read. */
function Sum(props: { table: PaperTableWire; column: number; by: number }) {
  const { table: t, column: k } = props;
  const c = t.columns[k]!;
  const has = t.rows.filter((r) => r.cells[k] !== undefined).length;
  const of = new Map<string, number>();
  if (props.by >= 0)
    for (const r of t.rows) {
      const v = r.cells[k]?.value;
      const who = r.cells[props.by];
      if (typeof v === 'number')
        of.set(who === undefined ? 'No name' : said(who), (of.get(who === undefined ? 'No name' : said(who)) ?? 0) + v);
    }
  const all = [...of].sort((a, b) => b[1] - a[1]);
  // one for every paper says no more than the table does, and what goes both ways is no share of a whole
  const bars = all.length > 1 && all.length < t.rows.length && all.every(([, v]) => v > 0) ? all : [];
  const most = bars.length > 5 ? 4 : 5;
  const rest = bars.slice(most).reduce((a, [, v]) => a + v, 0);
  const shown = [...bars.slice(0, most), ...(bars.length > most ? [[`${bars.length - most} more`, rest] as const] : [])];
  const top = Math.max(...shown.map(([, v]) => v), 0);
  return (
    <div className="pp-sum">
      <p>
        <small>
          {c.title}
          {has < t.rows.length ? `, ${has} of ${t.rows.length}` : ''}
        </small>
        <b>{amount(c.sum!, c.currency)}</b>
      </p>
      {shown.length > 0 ? (
        <ul aria-label={`${c.title} by ${t.columns[props.by]!.title}`}>
          {shown.map(([who, v]) => (
            <li key={who}>
              <span>{who}</span>
              <i aria-hidden="true">
                <u style={{ width: `${top > 0 ? Math.max(1.5, (v / top) * 100) : 0}%` }} />
              </i>
              <em>{amount(v, c.currency)}</em>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** One value XO is not sure of: its place cut out of the paper, and a yes or a fix. */
function Check(props: {
  ws: string;
  tableId: string;
  asked: Asked;
  left: number;
  busy: boolean;
  onSettle: (fix: Fix) => Promise<boolean>;
  onOpen: (point: boolean) => void;
  onAll: () => void;
}) {
  const { asked: a } = props;
  const [typing, setTyping] = useState<string | undefined>();
  const others = a.cell.others.slice(0, 3);
  return (
    <>
      <p className="pp-q">
        <b>{question(a.cell, a.title)}</b>
        <small>{a.from}</small>
        {props.left > 1 ? <em>{props.left} left</em> : null}
      </p>
      {a.cell.spot !== undefined ? (
        <CutOut
          ws={props.ws}
          tableId={props.tableId}
          paper={a.at.paper}
          spot={a.cell.spot}
          others={a.cell.doubt === 'two' ? others.map((o) => o.spot) : []}
          alt={`Where the paper says ${a.cell.text}`}
          onOpen={() => props.onOpen(false)}
        />
      ) : null}
      {typing !== undefined ? (
        <form
          className="pp-type"
          onSubmit={(e) => {
            e.preventDefault();
            if (typing.trim() !== '') void props.onSettle({ value: typing.trim() });
          }}
        >
          <input
            value={typing}
            autoFocus
            aria-label={`${a.title}, typed`}
            placeholder={a.title}
            onChange={(e) => setTyping(e.target.value)}
          />
          <button type="submit" disabled={props.busy || typing.trim() === ''}>
            Save
          </button>
        </form>
      ) : (
        <div className="pp-answers">
          <button type="button" className="pp-yes" disabled={props.busy} onClick={() => void props.onSettle({ right: true })}>
            <Icon name="check" size={16} />
            {said(a.cell)}
          </button>
          {others.map((o, i) => (
            <button key={i} type="button" disabled={props.busy} onClick={() => void props.onSettle({ other: i })}>
              {said({ ...a.cell, value: o.value })}
            </button>
          ))}
          <button type="button" disabled={props.busy} onClick={() => props.onOpen(true)}>
            <Icon name="hand" size={16} />
            Show the place
          </button>
          <button type="button" disabled={props.busy} onClick={() => setTyping(a.cell.text)}>
            <Icon name="pen" size={16} />
            Type it
          </button>
        </div>
      )}
      {props.left > 1 ? (
        <button type="button" className="chat-link" disabled={props.busy} onClick={props.onAll}>
          All {props.left} are right as they are
        </button>
      ) : null}
    </>
  );
}

/** What the table asks each paper for: take one out, or say another in your own words. */
function Columns(props: { table: PaperTableWire; busy: boolean; onSet: (b: Readonly<Record<string, unknown>>) => void }) {
  const { table: t } = props;
  const [more, setMore] = useState('');
  const names = t.columns.map((c) => c.title);
  return (
    <div className="pp-cols">
      <ul aria-label="Columns">
        {names.map((n, i) => (
          <li key={`${n}/${i}`}>
            {n}
            {names.length > 1 ? (
              <button
                type="button"
                aria-label={`Take out ${n}`}
                disabled={props.busy}
                onClick={() => props.onSet({ columns: names.filter((_, k) => k !== i) })}
              >
                <Icon name="x" size={13} />
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const add = more
            .split(/[,;]/)
            .map((x) => x.trim())
            .filter((x) => x !== '');
          if (add.length === 0) return;
          props.onSet({ columns: [...names, ...add].slice(0, 16) });
          setMore('');
        }}
      >
        <input
          value={more}
          aria-label="Another column, in your words"
          placeholder="Another one, in your words"
          onChange={(e) => setMore(e.target.value)}
        />
        <button type="submit" disabled={props.busy || more.trim() === ''}>
          <Icon name="plus" size={16} />
          Add
        </button>
      </form>
      <div className="pp-every">
        <button
          type="button"
          role="switch"
          aria-checked={t.lines}
          className="lw-switch"
          aria-label="A row for each line on the paper"
          disabled={props.busy}
          onClick={() => props.onSet({ lines: !t.lines })}
        />
        <p>
          <b>A row for each line on the paper</b>
        </p>
      </div>
    </div>
  );
}
