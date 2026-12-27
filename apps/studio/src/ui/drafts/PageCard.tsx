/**
 * ADR 0137 — a page to touch. What comes from the records is coloured, and a tap shows where it stands; what only a person knows is a gap
 * with sentences to choose from; a tap on a line changes it. Under the page: what else is known, and what can be done with it.
 */
import { useRef, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { DraftWire, FactAtWire, RuleAsk, SpanWire } from '../../platform/wire-pages';
import type { ScheduleWire, WaysWire } from '../../platform/wire-ways';
import { useAutoGrow } from '../autogrow';
import { Icon, type IconName } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { PictureBody } from '../pictures/Picture';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { WaysCard } from '../ways/WaysCard';
import { cellsOf, cellSpans, linesOf, mailLink, openIn, partsOf, plainOf, withLine, type PageLine } from './lines';
import '../../styles/pictures.css';
import '../../styles/ways.css';
import '../../styles/drafts.css';

export interface Again {
  readonly ask: string;
  readonly schedule: ScheduleWire;
  readonly words: string;
}
const OF: Readonly<Record<string, IconName>> = { message: 'mail', paper: 'table', summary: 'chart', steps: 'check', notice: 'pin' };
const short = (words: string) => words.replace(/\s*\([^)]*\)$/, '');

/** One that was written before: it is looked up, because it may have changed since. */
export function PageById(props: { draftId: string; title: string; see: SeeActions; tell?: Again | undefined }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `draft-${props.draftId}`), () =>
    client.draft(props.see.workspaceId, props.draftId),
  ).state;
  const d = loadedValue(s);
  if (d !== undefined) return <PageCard draft={d} see={props.see} {...(props.tell !== undefined ? { tell: props.tell } : {})} />;
  return s.phase === 'error' ? <p className="wy-soft">“{props.title}” was thrown away.</p> : <Spinner label={`Opening “${props.title}”`} />;
}

type Sheet =
  | { readonly at: 'fact'; readonly line: number; readonly id: string }
  | { readonly at: 'blank'; readonly line: number; readonly label: string }
  | { readonly at: 'line'; readonly line: number };

export function PageCard(props: { draft: DraftWire; see: SeeActions; tell?: Again }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const ws = props.see.workspaceId;
  const [d, setD] = useState(props.draft);
  const [sheet, setSheet] = useState<Sheet | undefined>();
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [ask, setAsk] = useState<RuleAsk | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const [ways, setWays] = useState<{ readonly ways: WaysWire; readonly same: readonly string[] } | undefined>();
  const [gone, setGone] = useState(false);
  const paper = useRef<HTMLDivElement>(null);
  // the sums are XO's to fill, not the person's
  const open = openIn(d.text).filter((l) => l !== 'Total' && l !== 'Amount');
  const lines = linesOf(d.text);
  const unknown = d.spans.filter((s) => s.is === 'unknown').length;
  const used = new Set(d.spans.flatMap((s) => (s.fact !== undefined ? [s.fact] : [])));
  const tray = d.facts.filter((f) => !used.has(f.id) && f.kind === 'row' && !d.text.includes(f.as)).slice(0, 8);

  const now = (next: DraftWire) => {
    setD(next);
    cache?.invalidate(wsKey(ws, 'drafts'));
    cache?.invalidate(wsKey(ws, `draft-${next.draftId}`));
  };
  async function run<T>(
    words: string,
    f: () => Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly problem: ApiProblem }>,
  ): Promise<T | undefined> {
    setBusy(words);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (r.ok) return r.value;
    setProblem(r.problem);
    return undefined;
  }
  /** The next gap, so that filling a page is one tap after another. */
  const next = (page: DraftWire, after: number) => {
    const at = linesOf(page.text).filter((l) => openIn(l.raw).length > 0 && !/^\|\s*total\b/i.test(l.raw));
    const l = at.find((x) => x.n >= after) ?? at[0];
    const label = l === undefined ? undefined : openIn(l.raw).find((x) => x !== 'Total' && x !== 'Amount');
    setSheet(l === undefined || label === undefined ? undefined : { at: 'blank', line: l.n, label });
  };
  const fill = async (label: string, say: string, line: number) => {
    const v = await run('Filling it in', () => client.fillDraft(ws, d.draftId, label, say));
    if (v === undefined) return;
    now(v);
    next(v, line);
  };
  const change = async (text: string, subject?: string) => {
    const v = await run('Changing it', () => client.changeDraft(ws, d.draftId, text, subject));
    if (v === undefined) return;
    now(v);
    setSheet(undefined);
  };
  const setLine = (n: number, to: string | undefined) => {
    const all = d.text.split('\n');
    // a line that is taken out takes the gap after it along
    if (to === undefined) all.splice(n, (all[n + 1] ?? '').trim() === '' && (all[n - 1] ?? '').trim() === '' ? 2 : 1);
    else all[n] = to;
    void change(all.join('\n'));
  };
  const again = async (more: { readonly row?: number; readonly who?: string; readonly all?: true }) => {
    const v = await run('Writing it again', () => client.writeDraftAgain(ws, d.draftId, more));
    if (v === undefined) return;
    now(v);
    setSheet(undefined);
  };
  const done = async (how: 'sent' | 'opened' | 'copied' | 'word' | 'kept' | 'many', words: string) => {
    setSaid(words);
    const r = await client.draftDone(ws, d.draftId, how);
    if (!r.ok) return;
    now(r.value.draft);
    if (props.see.canAuthor) setAsk(r.value.ask[0]);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(plainOf(d.text));
      await done('copied', 'Copied');
    } catch {
      setSaid('Your browser did not allow copying');
    }
  };
  const word = async () => {
    const f = await run('Making a Word file', () => client.wordOfDraft(ws, d.draftId));
    if (f === undefined) return;
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.filename ?? `${d.title}.docx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    await done('word', 'Word file saved');
  };
  const send = async (every: boolean) => {
    if (open.length > 0) return next(d, 0);
    const v = await run(every ? 'Finding everybody like this' : 'Getting it ready to send', () => client.draftWays(ws, d.draftId, every));
    if (v === undefined) return;
    setWays(v);
    await done(every ? 'many' : 'sent', '');
  };
  const keep = async () => {
    const v = await run('Keeping it', () => client.keepDraft(ws, d.draftId));
    if (v !== undefined) await done('kept', v === 0 ? 'Kept' : `Kept. XO watches ${v} ${v === 1 ? 'figure' : 'figures'} in it`);
  };
  if (gone) return <p className="wy-soft">Thrown away.</p>;
  const link = mailLink(d);
  const act = props.see.canAuthor;

  return (
    <div className="dr-card" aria-busy={busy !== undefined}>
      <header className="dr-head">
        <span className="dr-icon">
          <Icon name={OF[d.what] ?? 'file'} size={18} />
        </span>
        <h4>{d.title}</h4>
        {open.length > 0 ? (
          <button type="button" className="dr-left" onClick={() => next(d, 0)}>
            {open.length} to fill
          </button>
        ) : (
          <span className="dr-ready">
            <Icon name="check" size={14} />
            Ready
          </span>
        )}
      </header>
      {props.tell !== undefined ? <Keep tell={props.tell} see={props.see} name={d.title} /> : null}
      {d.pick !== undefined && d.pick.say.length > 1 ? (
        <div className="dr-pick" role="group" aria-label={d.pick.label}>
          <b>{d.pick.label}</b>
          {d.pick.say.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === `row:${d.pick!.on}`}
              onClick={() => void again({ row: Number(s.id.slice(4)) })}
            >
              {s.label}
            </button>
          ))}
        </div>
      ) : null}

      {d.against !== undefined ? (
        <p className="dr-note" data-tone="look" role="note">
          <Icon name="warn" size={15} />
          <span>
            Your records say <b>{d.against.says}</b>. Is this the right one?
          </span>
        </p>
      ) : null}
      <div className="dr-paper" ref={paper}>
        {d.what === 'message' ? (
          <p className="dr-to">
            {d.to !== undefined ? <span>{d.to.name}</span> : null}
            <b>{d.subject}</b>
          </p>
        ) : null}
        {blocks(lines).map((b) => {
          const at = sheet !== undefined && b.some((l) => l.n === sheet.line) ? sheet : undefined;
          return (
            <div key={b[0]!.n} className="dr-block" data-close={b[0]!.n > 0 && lines[b[0]!.n - 1]!.kind !== 'gap'}>
              {b[0]!.kind === 'row' ? (
                <Grid d={d} rows={b} sheet={at} onSheet={setSheet} />
              ) : (
                b.map((l) =>
                  at?.at === 'line' && at.line === l.n ? null : <Line key={l.n} d={d} line={l} sheet={at} onSheet={setSheet} />,
                )
              )}
              {at === undefined ? null : at.at === 'fact' ? (
                <Where d={d} id={at.id} ws={ws} onClose={() => setSheet(undefined)} />
              ) : at.at === 'blank' ? (
                <Gap
                  key={at.label}
                  d={d}
                  label={at.label}
                  onFill={(s) => void fill(at.label, s, at.line)}
                  onWho={(who) => void again({ who })}
                  onClose={() => setSheet(undefined)}
                />
              ) : (
                <Change key={at.line} line={lines[at.line]!} onSet={(s) => setLine(at.line, s)} onClose={() => setSheet(undefined)} />
              )}
            </div>
          );
        })}
      </div>

      {unknown > 0 ? (
        <p className="dr-note" data-tone="doubt">
          <Icon name="warn" size={15} />
          {unknown === 1 ? 'One thing is' : `${unknown} things are`} not in your records. Tap to change.
        </p>
      ) : null}
      {d.leftOut !== undefined ? (
        <p className="dr-note">
          <Icon name="filter" size={15} />
          Left out: {d.leftOut.rows} “{d.leftOut.says}”
          <button type="button" className="chat-link" onClick={() => void again({ all: true })}>
            Put {d.leftOut.rows === 1 ? 'it' : 'them'} in
          </button>
        </p>
      ) : null}
      {d.open.length > 0 ? (
        <p className="dr-note">
          <Icon name="book" size={15} />
          {[...new Set(d.open.map((x) => x.say))].join(' ')}
        </p>
      ) : null}
      {tray.length > 0 && sheet === undefined ? (
        <div className="dr-tray" role="group" aria-label="Also in your records">
          {tray.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => void change(withLine(d.text, `${f.label.replace(/\s*\([^)]*\)/, '')}: ${f.as}.`, d.what === 'message'))}
            >
              <Icon name="plus" size={12} />
              <small>{f.label.replace(/\s*\([^)]*\)/, '')}</small>
              {f.as}
            </button>
          ))}
        </div>
      ) : null}

      <div className="dr-does">
        {d.what === 'message' && d.to?.email !== undefined && d.sends && act ? (
          <button type="button" data-main="true" disabled={busy !== undefined} onClick={() => void send(false)}>
            <Icon name="mail" size={18} />
            Send
          </button>
        ) : link !== undefined ? (
          <a
            data-main="true"
            href={open.length > 0 ? undefined : link}
            role="button"
            onClick={(e) => (open.length > 0 ? (e.preventDefault(), next(d, 0)) : void done('opened', 'Opened in your email'))}
          >
            <Icon name="mail" size={18} />
            Email it
          </a>
        ) : null}
        {d.many && act ? (
          <button type="button" disabled={busy !== undefined} onClick={() => void send(true)}>
            <Icon name="work" size={18} />
            {d.every ? 'Send to all' : 'Everybody like this'}
          </button>
        ) : null}
        <button type="button" onClick={() => void copy()}>
          <Icon name="text" size={18} />
          Copy
        </button>
        <button type="button" disabled={busy !== undefined} onClick={() => void word()}>
          <Icon name="file" size={18} />
          Word
        </button>
        {act && d.what !== 'message' && d.facts.some((f) => f.kind === 'figure' || f.kind === 'row') ? (
          <button type="button" aria-label="Watch it: keep its figures right" disabled={busy !== undefined} onClick={() => void keep()}>
            <Icon name="shield" size={18} />
            Watch it
          </button>
        ) : null}
      </div>
      <div className="dr-foot">
        <p className="dr-say" role="status">
          {busy ??
            said ??
            (d.rules.length > 0 ? `Written your way: ${d.rules.length} ${d.rules.length === 1 ? 'rule' : 'rules'} kept` : '')}
        </p>
        <button
          type="button"
          data-quiet="true"
          aria-label="Throw it away"
          onClick={() =>
            void run('Throwing it away', () => client.endDraft(ws, d.draftId)).then((v) => {
              if (v === undefined) return;
              cache?.invalidate(wsKey(ws, 'drafts'));
              setGone(true);
            })
          }
        >
          <Icon name="x" size={16} />
        </button>
      </div>
      {ask !== undefined ? <Always ask={ask} ws={ws} onDone={(words) => (setAsk(undefined), setSaid(words))} /> : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {ways !== undefined ? (
        <>
          {ways.same.length > 0 ? <p className="dr-note">The same for everybody: {ways.same.join(', ')}</p> : null}
          <WaysCard ways={ways.ways} see={props.see} />
        </>
      ) : null}
    </div>
  );
}

/** Rows of one table stand together, and so do the lines of a list. */
function blocks(lines: readonly PageLine[]): PageLine[][] {
  const out: PageLine[][] = [];
  for (const l of lines) {
    const last = out.at(-1);
    if (l.kind === 'gap') continue;
    if (last !== undefined && l.kind === 'row' && last[0]!.kind === 'row' && last.at(-1)!.n === l.n - 1) last.push(l);
    else out.push([l]);
  }
  return out;
}
const pressed = (s: Sheet | undefined, line: number, x: SpanWire, text: string) =>
  s !== undefined && s.line === line && ((s.at === 'fact' && s.id === x.fact) || (s.at === 'blank' && text === `[${s.label}]`));

function Parts(props: { d: DraftWire; from: number; to: number; line: number; sheet: Sheet | undefined; onSheet: (s: Sheet) => void }) {
  return partsOf(props.d, props.from, props.to).map((p, i) => {
    const s = p.span;
    if (s === undefined) return <span key={i}>{p.text}</span>;
    if (s.is === 'fact' && s.fact !== undefined) {
      const f = props.d.facts.find((x) => x.id === s.fact);
      // a day or the business's own name has nothing behind it to look at
      if (f === undefined || f.kind === 'day' || f.kind === 'name') return <span key={i}>{p.text}</span>;
      return (
        <button
          key={i}
          type="button"
          className="dr-fact"
          data-kind={f.kind}
          aria-pressed={pressed(props.sheet, props.line, s, p.text)}
          title={`From ${f.source ?? 'your records'}`}
          onClick={(e) => (e.stopPropagation(), props.onSheet({ at: 'fact', line: props.line, id: s.fact! }))}
        >
          {p.text}
        </button>
      );
    }
    if (s.is === 'blank') {
      const label = p.text.slice(1, -1);
      if (label === 'Total' || label === 'Amount')
        return (
          <span key={i} className="dr-wait" title="XO adds it up">
            …
          </span>
        );
      return (
        <button
          key={i}
          type="button"
          className="dr-gap"
          aria-pressed={pressed(props.sheet, props.line, s, p.text)}
          onClick={(e) => (e.stopPropagation(), props.onSheet({ at: 'blank', line: props.line, label }))}
        >
          {label}
        </button>
      );
    }
    return (
      <span
        key={i}
        className={`dr-${s.is}`}
        {...(s.is === 'unknown' ? { title: 'Not in your records' } : s.is === 'sum' ? { title: 'Added up by XO' } : {})}
      >
        {p.text}
      </span>
    );
  });
}
function Line(props: { d: DraftWire; line: PageLine; sheet: Sheet | undefined; onSheet: (s: Sheet) => void }) {
  const { line: l } = props;
  const inner = <Parts d={props.d} from={l.from} to={l.from + l.text.length} line={l.n} sheet={props.sheet} onSheet={props.onSheet} />;
  return (
    <div className="dr-line" data-kind={l.kind}>
      {l.kind === 'item' ? <i aria-hidden="true">•</i> : l.kind === 'check' ? <i aria-hidden="true" className="dr-box" /> : null}
      {/* a tap on the words changes them; the pencil is the same for a keyboard */}
      <p
        onClick={() => props.onSheet({ at: 'line', line: l.n })}
        role={l.kind === 'title' || l.kind === 'part' ? 'heading' : undefined}
        aria-level={l.kind === 'title' ? 5 : l.kind === 'part' ? 6 : undefined}
      >
        {inner}
      </p>
      <button
        type="button"
        className="dr-pen"
        aria-label={`Change “${l.text.slice(0, 40)}”`}
        onClick={() => props.onSheet({ at: 'line', line: l.n })}
      >
        <Icon name="pen" size={14} />
      </button>
    </div>
  );
}
function Grid(props: { d: DraftWire; rows: readonly PageLine[]; sheet: Sheet | undefined; onSheet: (s: Sheet) => void }) {
  const cells = props.rows.map((l) => cellSpans(l));
  const n = Math.max(...cells.map((c) => c.length));
  const right = Array.from(
    { length: n },
    (_, k) =>
      k > 0 &&
      props.rows
        .slice(1)
        .every((_r, i) =>
          /^$|^[\s−(-]*(?:[₹$€£¥]\s?)?[\d,.]+\s?%?\)?$|^\[/.test(
            props.d.text.slice(cells[i + 1]![k]?.from ?? 0, cells[i + 1]![k]?.to ?? 0),
          ),
        ),
  );
  return (
    <div className="dr-table">
      <table>
        <tbody>
          {props.rows.map((l, i) => {
            const total = /^\|\s*total\b/i.test(l.raw);
            const C = i === 0 ? 'th' : 'td';
            return (
              <tr key={l.n} data-total={total}>
                {Array.from({ length: n }, (_, k) => {
                  const c = cells[i]![k];
                  return (
                    <C key={k} data-right={right[k]}>
                      {c === undefined ? null : (
                        <Parts d={props.d} from={c.from} to={c.to} line={l.n} sheet={props.sheet} onSheet={props.onSheet} />
                      )}
                    </C>
                  );
                })}
                <td className="dr-row-pen">
                  {i > 0 && !total ? (
                    <button
                      type="button"
                      className="dr-pen"
                      aria-label={`Change the line “${cellsOf(l.raw)?.[0] ?? ''}”`}
                      onClick={() => props.onSheet({ at: 'line', line: l.n })}
                    >
                      <Icon name="pen" size={14} />
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Where a figure, a name or a sentence stands, looked up now. */
function Where(props: { d: DraftWire; id: string; ws: string; onClose: () => void }) {
  const { client } = useSession();
  const f = props.d.facts.find((x) => x.id === props.id);
  const s = useQuery(wsKey(props.ws, `fact-${props.d.draftId}-${props.id}`), () =>
    client.factAt(props.ws, props.d.draftId, props.id),
  ).state;
  const at: FactAtWire | undefined = loadedValue(s);
  return (
    <div className="dr-sheet" role="region" aria-label="Where it comes from">
      <header>
        <Icon name={at?.kind === 'figure' ? 'chart' : at?.kind === 'text' ? 'book' : 'table'} size={15} />
        <b>{f?.source ?? 'Your records'}</b>
        <button type="button" className="wy-off" aria-label="Close" onClick={props.onClose}>
          <Icon name="x" size={14} />
        </button>
      </header>
      {at === undefined ? (
        s.phase === 'error' ? (
          <ProblemNotice problem={s.problem} />
        ) : (
          <Spinner label="Looking" />
        )
      ) : at.kind === 'row' ? (
        <dl className="dr-row">
          {at.headers.map((h, i) =>
            at.cells[i] === '' ? null : (
              <div key={h} data-on={i === at.at}>
                <dt>{h}</dt>
                <dd>{at.cells[i]}</dd>
              </div>
            ),
          )}
        </dl>
      ) : at.kind === 'figure' ? (
        <>
          <PictureBody picture={at.picture} />
          <p className="wy-soft">{at.read}</p>
        </>
      ) : at.kind === 'text' ? (
        <blockquote>
          {at.sentence}
          {at.here ? null : <footer>It does not say this any more.</footer>}
        </blockquote>
      ) : null}
    </div>
  );
}

const DAYS = /\b(?:day|date|when)\b/i;
/** What only a person knows: a sentence to tap, a day to pick, or their own words. */
function Gap(props: { d: DraftWire; label: string; onFill: (say: string) => void; onWho: (name: string) => void; onClose: () => void }) {
  const [own, setOwn] = useState('');
  const b = props.d.blanks.find((x) => x.label === props.label);
  const says = b?.say ?? [];
  return (
    <div className="dr-sheet" role="region" aria-label={props.label}>
      <header>
        <b>{props.label}</b>
        <button type="button" className="wy-off" aria-label="Close" onClick={props.onClose}>
          <Icon name="x" size={14} />
        </button>
      </header>
      {says.length > 0 ? (
        <ul className="dr-says">
          {says.slice(0, 8).map((s) => (
            <li key={s.say}>
              <button type="button" onClick={() => (props.label === 'Name' ? props.onWho(s.say) : props.onFill(s.say))}>
                <span>{s.say.split(/(\[[^\]]+\])/).map((x, i) => (/^\[/.test(x) ? <em key={i}>{x.slice(1, -1)}</em> : x))}</span>
                {s.why !== undefined && !/^for /.test(s.why) ? <small>{s.why}</small> : null}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form
        className="dr-own"
        onSubmit={(e) => {
          e.preventDefault();
          if (own.trim() !== '') props.onFill(own.trim());
        }}
      >
        {DAYS.test(props.label) ? (
          <input
            type="date"
            aria-label="Another day"
            onChange={(e) => {
              const t = Date.parse(`${e.target.value}T00:00:00Z`);
              if (!Number.isNaN(t))
                setOwn(new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(t));
            }}
          />
        ) : (
          <input
            aria-label={`${props.label}, in your words`}
            placeholder="Or in your words"
            value={own}
            maxLength={600}
            onChange={(e) => setOwn(e.target.value)}
          />
        )}
        <button type="submit" aria-label="Put it in" disabled={own.trim() === ''}>
          <Icon name="check" size={16} />
        </button>
      </form>
    </div>
  );
}
/** A line as plain words, a table's line cell by cell. */
function Change(props: { line: PageLine; onSet: (raw: string | undefined) => void; onClose: () => void }) {
  const cells = cellsOf(props.line.raw);
  const [v, setV] = useState(props.line.raw);
  const [c, setC] = useState<readonly string[]>(cells ?? []);
  const box = useRef<HTMLTextAreaElement>(null);
  useAutoGrow(box, v, 260);
  const set = () => props.onSet(cells === undefined ? v : `| ${c.map((x) => x.replace(/\|/g, ' ')).join(' | ')} |`);
  return (
    <div className="dr-change">
      {cells === undefined ? (
        <textarea ref={box} aria-label="The line" value={v} rows={2} autoFocus onChange={(e) => setV(e.target.value)} />
      ) : (
        <div className="dr-cells">
          {c.map((x, i) => (
            <input
              key={i}
              aria-label={`Part ${i + 1} of the line`}
              value={x}
              onChange={(e) => setC(c.map((y, k) => (k === i ? e.target.value : y)))}
            />
          ))}
        </div>
      )}
      <div className="dr-change-does">
        <button type="button" data-main="true" onClick={set}>
          <Icon name="check" size={15} />
          Done
        </button>
        <button type="button" onClick={() => props.onSet(undefined)}>
          <Icon name="minus" size={15} />
          Take it out
        </button>
        <button type="button" onClick={props.onClose}>
          Leave it
        </button>
      </div>
    </div>
  );
}

/** ADR 0136 — the same change was made in more than one page: asked once, and only a person makes it a rule. */
function Always(props: { ask: RuleAsk; ws: string; onDone: (words: string) => void }) {
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  const answer = async (yes: boolean) => {
    setBusy(true);
    const r = await client.answerWriting(props.ws, props.ask.key, yes);
    setBusy(false);
    props.onDone(!r.ok ? 'That was not kept' : yes ? 'Kept. Every page follows it from now on' : 'Not asked again');
  };
  return (
    <section className="dr-always" aria-label="A way you write">
      <p>
        <small>You changed this {props.ask.times} times. Always?</small>
        <b>{props.ask.say}</b>
      </p>
      <button type="button" data-main="true" disabled={busy} onClick={() => void answer(true)}>
        Always
      </button>
      <button type="button" disabled={busy} onClick={() => void answer(false)}>
        No
      </button>
    </section>
  );
}

/** "Every Monday": the page as it is today, and one tap keeps it coming. */
function Keep(props: { tell: Again; see: SeeActions; name: string }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const [state, setState] = useState<'ask' | 'busy' | 'kept' | 'no'>('ask');
  const keep = async () => {
    setState('busy');
    const r = await client.keepWatch(props.see.workspaceId, { kind: 'page', ask: props.tell.ask, schedule: props.tell.schedule });
    if (r.ok) cache?.invalidate(wsKey(props.see.workspaceId, 'watches'));
    setState(r.ok ? 'kept' : 'no');
  };
  return (
    <p className="dr-again" data-kept={state === 'kept'}>
      <Icon name="clock" size={16} />
      <span>{short(props.tell.words).replace(/^./, (c) => c.toUpperCase())}</span>
      {state === 'kept' ? (
        <b>
          <Icon name="check" size={14} /> It keeps coming
        </b>
      ) : (
        <button type="button" disabled={state === 'busy'} onClick={() => void keep()}>
          {state === 'no' ? 'Try again' : 'Keep it coming'}
        </button>
      )}
    </p>
  );
}
