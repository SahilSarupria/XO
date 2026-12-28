/**
 * ADR 0160 to 0163 — a sum as something to touch: the answer large, a slope to pull along or what it is made of as bars, the numbers as tiles, and what moves it
 * most. Every number comes from XO; nothing is worked out here.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { DraftWire } from '../../platform/wire-pages';
import type { SumChangedWire, SumChangeWire, SumKeptWire, SumOpenWire, SumWire } from '../../platform/wire-sums';
import { PageCard } from '../drafts/PageCard';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { n } from '../placing/parts';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { useLast } from '../whole/last';
import { Bars, Levers } from './Bars';
import { Board } from './Board';
import { Enquiries, PricePage } from './PricePage';
import { Slope } from './Slope';
import { TilePanel, Tiles } from './Tiles';
import '../../styles/ways.css';
import '../../styles/placing.css';
import '../../styles/roads.css';
import '../../styles/gather.css';
import '../../styles/choices.css';
import '../../styles/sums.css';

interface Said {
  readonly said?: string;
  readonly quiet?: true;
  readonly tile?: string;
  readonly open?: SumOpenWire;
}
/** A slope with a point on it: the sign of a sum. */
export function MiniSlope(props: { state?: 'new' | 'kept' }) {
  return (
    <svg className="su-mini" data-state={props.state ?? 'sum'} width="40" height="40" viewBox="0 0 40 40" aria-hidden="true">
      <path className="su-mini-short" d="M5 24h13L5 33z" />
      <path className="su-mini-over" d="M18 24h17V10z" />
      <path className="su-mini-line" d="M5 33L35 10M5 24h30" />
      <circle className="su-mini-dot" cx="18" cy="24" r="4.4" />
    </svg>
  );
}
export function SumById(props: { sumId: string; name: string; see: SeeActions } & Said) {
  const { client } = useSession();
  const ws = props.see.workspaceId;
  const s = useQuery(wsKey(ws, `sum-${props.sumId}`), () => client.sum(ws, props.sumId)).state;
  const r = loadedValue(s);
  const { ref, last } = useLast(props.sumId);
  const [here, setHere] = useState(false);
  if (s.phase === 'error') return <p className="wy-soft">“{props.name}” cannot be found any more.</p>;
  const { sumId: _i, name: _n, see, ...said } = props;
  return (
    <div ref={ref}>
      {!last && !here ? (
        <div className="wy-card pb-then">
          <MiniSlope />
          <p>
            <b>{props.name}</b>
            <small>{props.said !== undefined && props.said !== '' ? props.said : 'It stands further down, as it is now.'}</small>
          </p>
          <button type="button" className="chat-link" onClick={() => setHere(true)}>
            Open
          </button>
        </div>
      ) : r === undefined ? (
        <Spinner label={`Opening “${props.name}”`} />
      ) : (
        <SumCard sum={r} see={see} {...said} />
      )}
    </div>
  );
}

export function SumCard(props: { sum: SumWire; see: SeeActions } & Said) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [r, setR] = useState(props.sum);
  const [said, setSaid] = useState(props.said ?? '');
  const [quiet, setQuiet] = useState(props.quiet === true);
  const [open, setOpen] = useState<string | undefined>();
  const [why, setWhy] = useState(props.open === 'why');
  const [board, setBoard] = useState(props.open === 'board');
  const [hint, setHint] = useState<string | undefined>();
  const [keeping, setKeeping] = useState(false);
  const [page, setPage] = useState(props.open === 'page');
  const [draft, setDraft] = useState<DraftWire | undefined>();
  const [next, setNext] = useState<SumChangedWire | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [gone, setGone] = useState(false);
  // whoever waits for an answer comes first, and stays there while they are answered
  const [fresh] = useState(props.sum.enquiries.some((e) => !e.seen));
  const { sumId } = r;
  // the same sum may stand in several places, and who asks on its page comes in by itself
  useEffect(() => {
    if (cache === undefined) return;
    const key = wsKey(ws, `sum-${sumId}`);
    const held = () => loadedValue(cache.state<SumWire>(key));
    const before = held();
    cache.setFetcher(key, () => client.sum(ws, sumId));
    const off = cache.subscribe(key, () => {
      const x = held();
      if (x !== undefined && x !== before) setR((was) => (JSON.stringify(was) === JSON.stringify(x) ? was : x));
    });
    const stop = cache.poll(key, 45_000);
    return () => {
      off();
      stop();
    };
  }, [client, cache, ws, sumId]);
  const may = see.canAuthor;
  const changed = () => {
    for (const k of ['sums', `sum-${sumId}`]) cache?.invalidate(wsKey(ws, k));
  };
  const took = (x: SumChangedWire) => {
    changed();
    setR(x.sum);
    setSaid(x.said);
    setQuiet(x.quiet);
    setHint(undefined);
  };
  async function go(words: string, f: () => Promise<Result<SumChangedWire>>, laid = false): Promise<boolean> {
    setBusy(words);
    setProblem(undefined);
    const x = await f();
    setBusy(undefined);
    if (!x.ok) {
      // the numbers lie where they were put; what is missing is said beside them
      if (laid && x.problem.status === 412) setHint(x.problem.message);
      else setProblem(x.problem);
      return false;
    }
    took(x.value);
    return true;
  }
  const change = (words: string, c: SumChangeWire) =>
    void go(words, () => client.sumDo(ws, sumId, 'do', { change: c }), c['kind'] === 'board');
  async function file() {
    setBusy('Making the file');
    const f = await client.sumFile(ws, sumId);
    setBusy(undefined);
    if (!f.ok) return setProblem(f.problem);
    const url = URL.createObjectURL(f.value.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.value.filename ?? `${r.name}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function use() {
    setBusy('Opening a new one');
    setProblem(undefined);
    const x = await client.sumDo(ws, sumId, 'use');
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    setNext(x.value);
  }
  async function write(enquiry: string) {
    setBusy('Writing to them');
    setProblem(undefined);
    const x = await client.sumWrite(ws, sumId, enquiry);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    setR(x.value.sum);
    setDraft(x.value.draft);
    changed();
  }
  async function away() {
    setBusy('Taking it away');
    const x = await client.removeSum(ws, sumId);
    setBusy(undefined);
    if (!x.ok) return setProblem(x.problem);
    cache?.invalidate(wsKey(ws, 'sums'));
    setGone(true);
  }
  if (gone) return <p className="wy-soft">“{r.name}” is not kept.</p>;
  const tile = r.tiles.find((t) => t.id === open);
  const found = r.tiles.find((t) => t.found);
  // what is pulled along: the number that was touched, or else the one that is found
  const curve = r.curves.find((c) => c.along === (tile?.id ?? found?.id));
  const along = r.tiles.find((t) => t.id === curve?.along);
  // the words of what was done; what it comes to stands large below
  const line = said.endsWith(r.says) ? said.slice(0, -r.says.length).trim() : said;
  // "71 tickets", and under it "cover it, with £2 over"
  const rest = r.big === undefined ? r.says : besides(r.says, r.big);
  const price = r.lines.find((l) => l.answer);
  // read, and not sure that it was meant so: only how it was read stands there, and one tap opens the rest
  const asks = r.unsure && !board && may;
  return (
    <>
      <article className="wy-card pb-card su-card" aria-label={`Sum: ${r.name}`} aria-busy={busy !== undefined}>
        <header className="pb-head">
          <MiniSlope />
          <div>
            <h4>{r.name}</h4>
            <small>
              {r.kept ? 'Calculator of the team · ' : r.calculator !== undefined ? `With “${r.calculator.name}” · ` : ''}
              {n(r.tiles.filter((t) => !t.found).length, 'number')}
              {r.byModel ? ' · the lines were written by your AI model, the sum was worked out by XO' : ''}
            </small>
          </div>
        </header>
        {line !== '' ? (
          <p className="pb-said" role="status" data-quiet={quiet}>
            <Icon name={quiet ? 'eye' : 'check'} size={16} />
            <span>{line}</span>
            {r.undo && may && !quiet ? (
              <button
                type="button"
                className="chat-link"
                disabled={busy !== undefined}
                onClick={() => change('Taking it back', { kind: 'undo' })}
              >
                Undo
              </button>
            ) : null}
          </p>
        ) : null}
        {fresh ? <Enquiries r={r} busy={busy !== undefined} may={may} onWrite={(id) => void write(id)} /> : null}
        {r.unused.length > 0 && !board ? (
          <p className="su-left" role="note">
            <Icon name="warn" size={16} />
            <span>
              Not in it: <b>{r.unused.join(', ')}</b>
            </span>
            {r.board !== undefined && may ? (
              <button type="button" className="chat-link" onClick={() => setBoard(true)}>
                Put it in
              </button>
            ) : null}
          </p>
        ) : null}
        {board && r.board !== undefined && may ? (
          <Board
            key={r.board.chips.map((c) => c.id).join()}
            board={r.board}
            busy={busy !== undefined}
            hint={hint ?? r.board.missing}
            onDo={change}
          />
        ) : null}
        {asks ? (
          <section className="su-read" aria-label="How XO read it">
            <Worked r={r} onOpen={setOpen} />
            <div className="wy-go">
              <button type="button" className="wy-main" disabled={busy !== undefined} onClick={() => change('Noting it', { kind: 'sure' })}>
                <Icon name="check" size={17} />
                That is right
              </button>
              {r.board !== undefined ? (
                <button type="button" className="chat-link" onClick={() => setBoard(true)}>
                  Not right?
                </button>
              ) : null}
            </div>
          </section>
        ) : null}
        <p className="su-big" data-unsure={r.unsure || r.unused.length > 0}>
          {r.big !== undefined ? <b>{r.big.words}</b> : null}
          {rest !== '' ? <span>{rest}</span> : null}
        </p>
        {asks ? null : curve !== undefined && along !== undefined ? (
          <Slope
            key={`${curve.along}/${along.words}/${r.says}`}
            curve={curve}
            tile={along}
            may={may}
            busy={busy !== undefined}
            onTake={(value) => change('Working it out', { kind: 'set', id: along.id, value })}
          />
        ) : (
          <Bars r={r} lit={open} onOpen={(id) => setOpen((x) => (x === id ? undefined : id))} />
        )}
        {asks ? null : (
          <Tiles
            r={r}
            open={open}
            may={may}
            busy={busy !== undefined}
            onOpen={(id) => setOpen((x) => (x === id ? undefined : id))}
            onDo={change}
          />
        )}
        {tile !== undefined ? (
          <TilePanel
            key={`${tile.id}/${tile.words}/${tile.name}`}
            r={r}
            t={tile}
            ws={ws}
            may={may}
            busy={busy !== undefined}
            onDo={change}
            onClose={() => setOpen(undefined)}
          />
        ) : null}
        {tile === undefined && !board && !asks ? (
          <details className="su-more" open={props.open === 'most'}>
            <summary>What moves it most</summary>
            <Levers r={r} onOpen={setOpen} />
          </details>
        ) : null}
        {tile === undefined && !asks ? (
          <details className="su-more" open={why} onToggle={(e) => setWhy(e.currentTarget.open)}>
            <summary>How it is worked out</summary>
            <Worked r={r} onOpen={setOpen} />
          </details>
        ) : null}
        {fresh ? null : <Enquiries r={r} busy={busy !== undefined} may={may} onWrite={(id) => void write(id)} />}
        {keeping ? (
          <Keep
            r={r}
            busy={busy !== undefined}
            onKeep={(name) =>
              void go('Keeping it', () => client.sumDo(ws, sumId, 'do', { change: { kind: 'keep', name } })).then(
                (ok) => ok && setKeeping(false),
              )
            }
            onClose={() => setKeeping(false)}
          />
        ) : null}
        {page && r.kept ? <PricePage r={r} see={see} onChanged={took} onClose={() => setPage(false)} /> : null}
        {r.kept && !page ? (
          <p className="su-again">
            <Icon name="text" size={15} />
            <span>
              Say <q>{r.name}: …</q> any time, with what is different.
            </span>
          </p>
        ) : null}
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        {busy !== undefined ? <Spinner label={busy} /> : null}
        {may && !keeping && !page && !asks ? (
          <div className="wy-go pb-go">
            {r.unsure ? (
              <button
                type="button"
                className="wy-main"
                disabled={busy !== undefined}
                onClick={() => {
                  setBoard(false);
                  change('Noting it', { kind: 'sure' });
                }}
              >
                <Icon name="check" size={17} />
                That is right
              </button>
            ) : !r.kept ? (
              <button
                type="button"
                className="wy-main"
                disabled={busy !== undefined || r.open.length > 0}
                onClick={() => {
                  setOpen(undefined);
                  setKeeping(true);
                }}
              >
                <Icon name="pin" size={17} />
                Keep it
              </button>
            ) : (
              <button type="button" className="wy-main" disabled={busy !== undefined} onClick={() => void use()}>
                Use it now
              </button>
            )}
            {r.kept && price !== undefined ? (
              <button
                type="button"
                className="chat-link"
                onClick={() => {
                  setOpen(undefined);
                  setPage(true);
                }}
              >
                {r.page?.on === true ? 'Page for customers: open' : 'A page for customers'}
              </button>
            ) : null}
            <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void file()}>
              Excel
            </button>
            {r.board !== undefined && !board ? (
              <button type="button" className="chat-link" onClick={() => setBoard(true)}>
                Not right?
              </button>
            ) : board && !r.unsure ? (
              <button type="button" className="chat-link" onClick={() => setBoard(false)}>
                Put the cards away
              </button>
            ) : null}
            {r.kept && r.page?.on !== true ? (
              <button type="button" className="chat-link" disabled={busy !== undefined} onClick={() => void away()}>
                Take it away
              </button>
            ) : null}
          </div>
        ) : null}
      </article>
      {draft !== undefined ? <PageCard key={draft.draftId} draft={draft} see={see} /> : null}
      {next !== undefined ? (
        <SumCard key={next.sum.sumId} sum={next.sum} see={see} said="A new one. Say or set what is different this time." quiet />
      ) : null}
    </>
  );
}
/** What the sentence says beside the answer that stands large above it. */
export function besides(says: string, big: { readonly words: string; readonly name: string }): string {
  if (says === `It comes to ${big.words}.` || says === `${big.name}: ${big.words}.`) return big.name === 'Comes to' ? '' : big.name;
  return says.startsWith(`${big.words} `) || says.startsWith(`${big.words},`)
    ? says.slice(big.words.length).replace(/^[,\s]+|\.$/g, '')
    : says;
}
/** Each line as it is written on paper, with the numbers in it to be touched. */
function Worked(props: { r: SumWire; onOpen: (id: string) => void }) {
  const { r } = props;
  return (
    <ol className="su-worked">
      {r.lines.map((l) => (
        <li key={l.id} data-answer={l.answer} data-short={l.short}>
          <span className="su-eq">
            {l.pieces.map((p, i) => {
              if ('op' in p) return <i key={i}>{p.op}</i>;
              if ('n' in p) return <span key={i}>{p.n}</span>;
              if ('line' in p) return <em key={i}>{r.lines.find((x) => x.id === p.line)?.name ?? ''}</em>;
              const t = r.tiles.find((x) => x.id === p.q);
              return (
                <button key={i} type="button" onClick={() => props.onOpen(p.q)}>
                  <small>{t?.name}</small>
                  {t?.words.replace(/^([−-]?[^\d\s]*[\d.,]+%?).*$/, '$1')}
                </button>
              );
            })}
          </span>
          <b>
            <small>{l.name}</small> {l.words ?? 'still open'}
          </b>
        </li>
      ))}
    </ol>
  );
}
function Keep(props: { r: SumWire; busy: boolean; onKeep: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState(props.r.name.length <= 40 && !props.r.name.endsWith('…') ? props.r.name : '');
  return (
    <form
      className="su-keep"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim() !== '') props.onKeep(name.trim());
      }}
    >
      <label>
        <span>What would you say to use it again?</span>
        <input type="text" maxLength={80} placeholder="Price a job" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="wy-go">
        <button type="submit" className="wy-main" disabled={props.busy || name.trim() === ''}>
          Keep it for the team
        </button>
        <button type="button" className="chat-link" onClick={props.onClose}>
          Not now
        </button>
      </div>
    </form>
  );
}

// ---- where sums stand beside other things ---------------------------------------------------------------------------------------------------

export function useSums(ws: string, pollMs?: number): readonly SumKeptWire[] {
  const { client } = useSession();
  return loadedValue(useQuery(wsKey(ws, 'sums'), () => client.sums(ws), pollMs !== undefined ? { pollMs } : {}).state) ?? [];
}
export function Sums(props: { all: readonly SumKeptWire[]; see: SeeActions; heading?: string }) {
  const [open, setOpen] = useState<string | undefined>();
  if (props.all.length === 0) return null;
  return (
    <section className="ga-list" aria-label={props.heading ?? 'Calculators'}>
      {props.heading !== undefined ? <h3>{props.heading}</h3> : null}
      <ul className="wy-lanes">
        {props.all.slice(0, 8).map((x) => (
          <li key={x.sumId}>
            <button type="button" aria-expanded={open === x.sumId} onClick={() => setOpen((o) => (o === x.sumId ? undefined : x.sumId))}>
              <MiniSlope state={x.waiting > 0 ? 'new' : 'kept'} />
              <span className="wy-lane-name">
                <b>{x.name}</b>
                <small>
                  {x.waiting > 0
                    ? `${n(x.waiting, 'person', 'people')} asked for a price`
                    : x.page
                      ? `Page for customers open · ${x.says}`
                      : x.says}
                </small>
              </span>
            </button>
            {open === x.sumId ? (
              <div className="ask-wait-in">
                <SumById sumId={x.sumId} name={x.name} see={props.see} />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
/** On Home: somebody asked for a price on a page and was not answered yet. */
export function AskedForPrice(props: { see: SeeActions }) {
  const [held, setHeld] = useState<readonly string[]>([]);
  const all = useSums(props.see.workspaceId, 60_000);
  const now = all.filter((x) => x.waiting > 0 || held.includes(x.sumId));
  useEffect(() => {
    // one that is being answered stays where it is
    const fresh = now.map((x) => x.sumId).filter((id) => !held.includes(id));
    if (fresh.length > 0) setHeld((h) => [...h, ...fresh]);
  }, [now, held]);
  return <Sums all={now.slice(0, 3)} see={props.see} heading="Asked for a price" />;
}
