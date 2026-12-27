/**
 * ADR 0139, 0140 — work on a file, to be seen and not read: the file from above with every changed cell lit up, each kind of change as a
 * switch with one of its cells before and after, what XO is not sure of as a tap, and the result to take or to keep.
 */
import { useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import { useQuery, useQueryCache, wsKey } from '../../platform/query';
import type { AboveWire, ListAsk, ListJobWire, StepWire, TableWire } from '../../platform/wire-lists';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { loadedValue, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import '../../styles/lists.css';

/** Three colours are all there is to learn: written another way, another word, and new. What went is a line. */
export type Tone = 'write' | 'word' | 'new' | 'out' | 'plain';
const TONE: Readonly<Record<string, Tone>> = {
  ...Object.fromEntries(['spaces', 'names', 'case', 'days', 'amounts', 'phones'].map((k) => [k, 'write'])),
  ...Object.fromEntries(['one_way', 'replace', 'fill'].map((k) => [k, 'word'])),
  ...Object.fromEntries(['work_out', 'bring', 'blank', 'split', 'join', 'under'].map((k) => [k, 'new'])),
  ...Object.fromEntries(['empty', 'heads', 'totals', 'doubles', 'keep', 'leave', 'top', 'only', 'without'].map((k) => [k, 'out'])),
};
export const toneOf = (key: string): Tone => TONE[key.split(':')[0]!] ?? 'plain';
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
/** What a step came to, in the fewest words. */
const cameTo = (s: StepWire): string =>
  s.missing !== undefined
    ? 'not here'
    : s.out > 0
      ? `−${s.out.toLocaleString('en-GB')} ${s.out === 1 ? 'row' : 'rows'}`
      : s.in > 0
        ? `+${s.in.toLocaleString('en-GB')} ${s.in === 1 ? 'row' : 'rows'}`
        : s.cells > 0
          ? s.cells.toLocaleString('en-GB')
          : '';

/** One from an earlier conversation: it is worked out again from the file, which may be gone. */
export function JobById(props: { jobId: string; title: string; see: SeeActions; onSettled?: () => void }) {
  const { client } = useSession();
  const s = useQuery(wsKey(props.see.workspaceId, `list-job-${props.jobId}`), () =>
    client.listJob(props.see.workspaceId, props.jobId),
  ).state;
  const j = loadedValue(s);
  if (j !== undefined)
    return <JobCard job={j} see={props.see} {...(props.onSettled !== undefined ? { onSettled: props.onSettled } : {})} />;
  return s.phase === 'error' ? (
    <p className="lw-soft">“{props.title}” cannot be shown: its file is not here any more.</p>
  ) : (
    <Spinner label={`Opening “${props.title}”`} />
  );
}

export function JobCard(props: { job: ListJobWire; see: SeeActions; onSettled?: () => void }) {
  const { client } = useSession();
  const cache = useQueryCache();
  const { see } = props;
  const ws = see.workspaceId;
  const [j, setJ] = useState(props.job);
  const [busy, setBusy] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [lit, setLit] = useState<number | undefined>();
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState<string | undefined>();
  const [round, setRound] = useState(0);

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
  const now = (next: ListJobWire | undefined) => {
    if (next === undefined) return;
    setJ(next);
    setRound((r) => r + 1);
    cache?.invalidate(wsKey(ws, `list-job-${next.jobId}`));
    if (next.questions.length === 0 && j.questions.length > 0) props.onSettled?.();
  };
  const take = async (as: 'xlsx' | 'csv') => {
    const f = await run(as === 'xlsx' ? 'Making the Excel file' : 'Making the CSV', () => client.listJobFile(ws, j.jobId, as));
    if (f === undefined) return;
    const url = URL.createObjectURL(f.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = f.filename ?? `${j.title}.${as}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setSaid('Saved. Your file is as it was.');
  };
  const use = async () => {
    const v = await run('Keeping it here', () => client.listJobDo(ws, j.jobId, 'use'));
    if (v === undefined) return;
    now(v);
    cache?.invalidate(wsKey(ws, 'sources'));
    setSaid(v.replaces ? 'XO works with the tidy one from now on.' : 'Kept as a list of its own.');
  };
  const every = async () => {
    const v = await run('Remembering it', () => client.listJobDo(ws, j.jobId, 'every'));
    if (v === undefined) return;
    now(v);
    cache?.invalidate(wsKey(ws, 'list-recipes'));
    setSaid('The next file like this comes out the same.');
  };

  const two = j.compared;
  const steps = all ? j.steps : j.steps.slice(0, 6);
  const open = j.questions.length;
  const looking = j.is === 'look';
  return (
    <div className="lw-card" aria-busy={busy !== undefined}>
      <header className="lw-head">
        <span className="lw-icon">
          <Icon name="table" size={18} />
        </span>
        <h4>{two !== undefined ? 'What changed' : j.title}</h4>
        {open > 0 ? <span className="lw-badge">{open} to answer</span> : null}
      </header>

      {j.unread.length > 0 ? (
        <p className="lw-note" role="note">
          <Icon name="warn" size={15} />
          <span>
            {looking && j.steps.length + j.next.length > 0 ? 'XO could not read that as something to do with this file. ' : 'Not done: '}
            {looking ? null : j.unread.map((u) => `“${u}”`).join(', ')}
          </span>
        </p>
      ) : null}

      {two !== undefined ? (
        <Two key={round} ws={ws} job={j} two={two} />
      ) : (
        <>
          <p className="lw-sum">
            <b>{j.count.came.toLocaleString('en-GB')}</b>
            {j.count.are !== j.count.came ? (
              <>
                <span aria-label="becomes">→</span>
                <b>{j.count.are.toLocaleString('en-GB')}</b>
              </>
            ) : null}
            {j.count.are === 1 ? 'row' : 'rows'}
            {j.cells > 0 ? (
              <em>
                {count(j.cells, 'cell')} {looking ? 'to put right' : 'changed'}
              </em>
            ) : null}
          </p>
          {j.above !== undefined && j.steps.length > 0 ? <FromAbove above={j.above} steps={j.steps} lit={lit} /> : null}
          {j.steps.length === 0 && looking ? (
            <p className="lw-fine">
              <Icon name="check" size={18} />
              Nothing looks wrong with it.
            </p>
          ) : null}
          {steps.length > 0 ? (
            <ul className="lw-steps" aria-label={looking ? 'What XO would put right' : 'What was done'}>
              {steps.map((s) => (
                <Switch
                  key={s.key}
                  step={s}
                  lit={lit === s.n}
                  busy={busy !== undefined}
                  onLight={(on) => setLit(on ? s.n : undefined)}
                  onSwitch={(on) => void run('Working it out', () => client.switchListStep(ws, j.jobId, s.key, on)).then(now)}
                />
              ))}
            </ul>
          ) : null}
          {j.steps.length > 6 ? (
            <button type="button" className="chat-link" onClick={() => setAll((a) => !a)}>
              {all ? 'Fewer' : `${j.steps.length - 6} more`}
            </button>
          ) : null}
          {open > 0 ? (
            <Questions
              asks={j.questions}
              busy={busy !== undefined}
              onSay={(a) => void run('Working it out', () => client.answerListJob(ws, j.jobId, a)).then(now)}
            />
          ) : null}
          {j.notes.length > 0 ? (
            <ul className="lw-notes" aria-label="Left as it is">
              {j.notes.slice(0, 4).map((n) => (
                <li key={`${n.is}${n.column}`} title={n.says.join(', ')}>
                  {NOTE[n.is]?.(n.n, n.column) ?? `${n.n} in ${n.column}`}
                </li>
              ))}
            </ul>
          ) : null}
          {j.sheets !== undefined ? (
            <ul className="lw-tabs" aria-label={`Sheets, one for each ${j.sheets.column}`}>
              {j.sheets.names.slice(0, 14).map((name, i) => (
                <li key={name}>
                  {name}
                  <small>{j.sheets!.of[i]}</small>
                </li>
              ))}
              {j.sheets.names.length > 14 ? <li data-more="true">+{j.sheets.names.length - 14}</li> : null}
            </ul>
          ) : null}
          <Rows key={round} ws={ws} job={j} changed={j.cells > 0} out={j.count.gone > 0} />
        </>
      )}

      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="lw-do">
        {looking && j.steps.length > 0 ? (
          <button
            type="button"
            className="lw-main"
            disabled={busy !== undefined}
            onClick={() => void run('Putting it right', () => client.listJobDo(ws, j.jobId, 'right')).then(now)}
          >
            <Icon name="check" size={17} />
            Put it right
          </button>
        ) : (
          <button type="button" className="lw-main" disabled={busy !== undefined} onClick={() => void take('xlsx')}>
            <Icon name="table" size={17} />
            Excel
          </button>
        )}
        {!looking && two === undefined && see.canAuthor && j.used?.how !== 'here' ? (
          <button type="button" disabled={busy !== undefined || open > 0} onClick={() => void use()}>
            <Icon name="pin" size={16} />
            Use it in XO
          </button>
        ) : null}
        {!looking && see.canAuthor && j.every === undefined ? (
          <button type="button" disabled={busy !== undefined || open > 0} onClick={() => void every()}>
            <Icon name="clock" size={16} />
            Every time
          </button>
        ) : null}
        {!looking && two === undefined ? (
          <button type="button" className="lw-quiet" disabled={busy !== undefined} onClick={() => void take('csv')}>
            CSV
          </button>
        ) : null}
      </div>
      {!looking && open > 0 && see.canAuthor ? <p className="lw-soft">Answer above first to keep it or to do it every time.</p> : null}
      {j.every !== undefined ? (
        <p className="lw-kept">
          <Icon name="clock" size={15} />
          Every file like this is done the same.
        </p>
      ) : null}
      {j.used?.how === 'here' && said === undefined ? (
        <p className="lw-kept">
          <Icon name="pin" size={15} />
          Kept in XO.
        </p>
      ) : null}
      {j.next.length > 0 && open === 0 ? (
        <div className="lw-next" role="group" aria-label="What next">
          {j.next.map((t) => (
            <button key={t} type="button" onClick={() => see.ask(t)}>
              {t}
            </button>
          ))}
        </div>
      ) : null}
      <p className="lw-soft" role="status">
        {busy ?? said ?? ''}
      </p>
    </div>
  );
}

const NOTE: Readonly<Record<string, (n: number, column: string) => string>> = {
  missing: (n, c) => `${n} without ${c}`,
  unread: (n, c) => `${n} XO cannot read in ${c}`,
  far: (n, c) => `${n} far off in ${c}`,
  signs: (_n, c) => `Several currencies in ${c}`,
};

// ---- the file from above ----------------------------------------------------------------------------------------------------------------

/** Each line is a row or a few, each block a cell; what was changed has its colour, and a row that went is a gap with a line through. */
export function FromAbove(props: { above: AboveWire; steps: readonly StepWire[]; lit: number | undefined }) {
  const { above: a, lit } = props;
  const tone = new Map(props.steps.map((s) => [s.n, toneOf(s.key)]));
  // rows that were not asked for are only not there; a line through is for what was wrong
  const passed = new Set(props.steps.filter((s) => /^(?:keep|leave|top):/.test(s.key)).map((s) => s.n));
  const h = Math.max(4, Math.min(16, Math.floor(280 / a.lines.length)));
  const w = 100;
  const gap = h > 6 ? 2 : 1;
  const changed = a.columns.filter((_, k) => a.lines.some((l) => l.by[k]! >= 0)).map((c) => c.name);
  const out = a.lines.reduce((n, l) => n + l.out, 0);
  return (
    <figure
      className="lw-above"
      role="img"
      aria-label={`The file from above, ${count(
        a.lines.reduce((n, l) => n + l.rows, 0),
        'row',
      )}. ${changed.length > 0 ? `Changed in ${changed.join(', ')}.` : 'No cell changed.'} ${out > 0 ? `${count(out, 'row')} went.` : ''}`}
    >
      <div
        className="lw-cols"
        data-many={a.columns.length > 6}
        aria-hidden="true"
        style={{ gridTemplateColumns: `repeat(${a.columns.length}, 1fr)` }}
      >
        {a.columns.map((c) => (
          <span key={c.name} data-new={c.added}>
            {c.name}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${a.columns.length * w} ${a.lines.length * h}`}
        preserveAspectRatio="none"
        style={{ height: a.lines.length * h }}
        aria-hidden="true"
      >
        {a.lines.map((l, i) => {
          const y = i * h;
          const all = l.out === l.rows;
          return (
            <g key={l.from}>
              {all
                ? null
                : l.by.map((b, k) => (
                    <rect
                      key={k}
                      x={k * w + 3}
                      y={y}
                      width={w - 6}
                      height={h - gap}
                      data-tone={b < 0 ? 'none' : (tone.get(b) ?? 'plain')}
                      data-dim={lit !== undefined && b !== lit}
                    />
                  ))}
              {l.out > 0 && !(l.outBy !== undefined && passed.has(l.outBy)) ? (
                <rect
                  className="lw-went"
                  x={3}
                  y={y + (h - gap) / 2 - 1}
                  width={a.columns.length * w - 6}
                  height={2}
                  data-dim={lit !== undefined && l.outBy !== lit}
                />
              ) : null}
            </g>
          );
        })}
      </svg>
      {a.each > 1 ? <figcaption>Each line is {a.each} rows</figcaption> : null}
    </figure>
  );
}

function Switch(props: { step: StepWire; lit: boolean; busy: boolean; onLight: (on: boolean) => void; onSwitch: (on: boolean) => void }) {
  const { step: s } = props;
  const one = s.samples.find((x) => x.was.trim() !== '' && x.now.trim() !== '') ?? s.samples[0];
  return (
    <li className="lw-step" data-on={s.on} data-lit={props.lit}>
      <button type="button" className="lw-step-see" aria-pressed={props.lit} onClick={() => props.onLight(!props.lit)}>
        <i data-tone={toneOf(s.key)} aria-hidden="true" />
        <span className="lw-step-say">
          <b>{s.say}</b>
          {one !== undefined && (one.was !== '' || one.now !== '') ? (
            <small>
              {one.was.trim() !== '' ? (
                <del>{s.key.startsWith('spaces') ? one.was.replace(/^\s+|\s+$|\s{2,}/g, (x) => '␣'.repeat(x.length)) : one.was.trim()}</del>
              ) : null}
              {one.was.trim() !== '' && one.now.trim() !== '' ? <span aria-hidden="true"> → </span> : null}
              {one.now.trim() !== '' ? <ins>{one.now}</ins> : null}
            </small>
          ) : s.missing !== undefined ? (
            <small>There is no {s.missing.join(' or ')} here</small>
          ) : null}
        </span>
        <em>{cameTo(s)}</em>
      </button>
      <button
        type="button"
        role="switch"
        className="lw-switch"
        aria-checked={s.on}
        aria-label={s.say}
        disabled={props.busy}
        onClick={() => props.onSwitch(!s.on)}
      />
    </li>
  );
}

// ---- what XO is not sure of -------------------------------------------------------------------------------------------------------------

const DIFFER: Readonly<Record<string, string>> = {
  newest: 'Keep the newest',
  last: 'Keep the last',
  first: 'Keep the first',
  keep: 'Keep them all',
};
function Questions(props: { asks: readonly ListAsk[]; busy: boolean; onSay: (a: Readonly<Record<string, string>>) => void }) {
  const alike = new Map<string, Extract<ListAsk, { ask: 'alike' }>[]>();
  for (const q of props.asks) if (q.ask === 'alike') alike.set(q.column, [...(alike.get(q.column) ?? []), q]);
  const rest = props.asks.filter((q) => q.ask !== 'alike');
  return (
    <div className="lw-asks">
      {rest.map((q) => (
        <section key={q.id} aria-label="XO asks">
          {q.ask === 'order' ? (
            <>
              <p>
                <mark>{q.says}</mark> in {q.column} is
              </p>
              <div className="lw-pick">
                {q.say.map((s) => (
                  <button key={s.id} type="button" disabled={props.busy} onClick={() => props.onSay({ [q.id]: s.id })}>
                    {s.day}
                  </button>
                ))}
              </div>
            </>
          ) : q.ask === 'differ' ? (
            <>
              <p>{q.n === 1 ? 'One is there twice, and not the same' : `${q.n} are there twice, and not the same`}</p>
              <ul className="lw-twice">
                {(q.rows[0] ?? []).map((r) => (
                  <li key={r.at}>
                    <small>{r.at}</small>
                    {r.says}
                  </li>
                ))}
              </ul>
              <div className="lw-pick">
                {q.say.map((s) => (
                  <button key={s} type="button" disabled={props.busy} onClick={() => props.onSay({ [q.id]: s })}>
                    {DIFFER[s] ?? s}
                  </button>
                ))}
              </div>
            </>
          ) : q.ask === 'same' ? (
            <>
              <p>
                {count(q.n, 'row')} {q.n === 1 ? 'says' : 'say'} just what another one says
              </p>
              <div className="lw-pick">
                <button type="button" disabled={props.busy} onClick={() => props.onSay({ [q.id]: 'one' })}>
                  Keep one of each
                </button>
                <button type="button" disabled={props.busy} onClick={() => props.onSay({ [q.id]: 'keep' })}>
                  They are different things
                </button>
              </div>
            </>
          ) : null}
        </section>
      ))}
      {[...alike].map(([column, qs]) => (
        <section key={column} aria-label="XO asks">
          <p>The same {column.toLowerCase()}?</p>
          <ul className="lw-alike">
            {qs.slice(0, 8).map((q) => (
              <li key={q.id}>
                <span>
                  <del>{q.from}</del>
                  <span aria-hidden="true"> → </span>
                  <ins>{q.to}</ins>
                </span>
                <button
                  type="button"
                  aria-label={`Yes, ${q.from} is ${q.to}`}
                  disabled={props.busy}
                  onClick={() => props.onSay({ [q.id]: 'yes' })}
                >
                  <Icon name="check" size={16} />
                </button>
                <button
                  type="button"
                  aria-label={`No, ${q.from} is not ${q.to}`}
                  disabled={props.busy}
                  onClick={() => props.onSay({ [q.id]: 'no' })}
                >
                  <Icon name="x" size={16} />
                </button>
              </li>
            ))}
          </ul>
          {qs.length > 1 ? (
            <div className="lw-pick">
              <button type="button" disabled={props.busy} onClick={() => props.onSay(Object.fromEntries(qs.map((q) => [q.id, 'yes'])))}>
                Yes to all {qs.length}
              </button>
              <button type="button" disabled={props.busy} onClick={() => props.onSay(Object.fromEntries(qs.map((q) => [q.id, 'no'])))}>
                No to all
              </button>
            </div>
          ) : null}
        </section>
      ))}
    </div>
  );
}

// ---- rows -------------------------------------------------------------------------------------------------------------------------------

function Grid(props: { table: TableWire; steps: readonly StepWire[]; most?: number }) {
  const [at, setAt] = useState<string | undefined>();
  const tone = new Map(props.steps.map((s) => [s.n, toneOf(s.key)]));
  const rows = props.table.rows.slice(0, props.most ?? props.table.rows.length);
  return (
    <>
      <div className="lw-table" tabIndex={0} role="region" aria-label="Rows">
        <table>
          <thead>
            <tr>
              <th scope="col" className="lw-no">
                <span className="visually-hidden">Row in the file</span>
              </th>
              {props.table.head.map((h, k) => (
                <th key={k} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="lw-no">{r.at ?? ''}</td>
                {r.cells.map((c, k) => (
                  <td key={k} data-tone={c.was !== undefined ? (tone.get(c.by ?? -1) ?? 'word') : undefined}>
                    {c.was !== undefined && c.was !== '' ? (
                      <button
                        type="button"
                        aria-label={`${c.now === '' ? 'empty' : c.now}, was ${c.was}`}
                        onClick={() => setAt(`${r.at !== undefined ? `Row ${r.at}, ` : ''}${props.table.head[k]}: was “${c.was}”`)}
                      >
                        {c.now === '' ? '·' : c.now}
                      </button>
                    ) : (
                      c.now
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {at !== undefined ? (
        <p className="lw-was" role="status">
          {at}
        </p>
      ) : null}
    </>
  );
}
function Rows(props: { ws: string; job: ListJobWire; changed: boolean; out: boolean }) {
  const { client } = useSession();
  const { job: j, ws } = props;
  const [show, setShow] = useState<'all' | 'changed' | 'out' | undefined>();
  const [t, setT] = useState<TableWire>(j.table);
  const [busy, setBusy] = useState(false);
  const read = async (what: 'all' | 'changed' | 'out', from: number) => {
    setBusy(true);
    const r = await client.listJobRows(ws, j.jobId, what, from);
    setBusy(false);
    if (!r.ok) return;
    setShow(what);
    setT(from === 0 ? r.value : { ...r.value, rows: [...t.rows, ...r.value.rows] });
  };
  if (j.table.total === 0 && show === undefined)
    return j.count.came > 0 && j.count.are === 0 ? (
      <p className="lw-soft">No row is left. Switch something off above, or say it another way.</p>
    ) : null;
  return (
    <section className="lw-rows" aria-label="The result" aria-busy={busy}>
      {show !== undefined ? (
        <div className="lw-pick" role="group" aria-label="Which rows">
          {(
            [
              ['all', 'All'],
              ['changed', 'Changed'],
              ['out', 'Taken out'],
            ] as const
          )
            .filter(([k]) => k === 'all' || (k === 'changed' ? props.changed : props.out))
            .map(([k, label]) => (
              <button key={k} type="button" aria-pressed={show === k} disabled={busy} onClick={() => void read(k, 0)}>
                {label}
              </button>
            ))}
        </div>
      ) : null}
      <Grid table={t} steps={j.steps} {...(show === undefined ? { most: 5 } : {})} />
      {show === undefined ? (
        <button type="button" className="chat-link" disabled={busy} onClick={() => void read('all', 0)}>
          See {j.table.total > 5 ? `all ${j.table.total.toLocaleString('en-GB')} rows` : 'the rows'}
        </button>
      ) : t.rows.length < t.total ? (
        <button type="button" className="chat-link" disabled={busy} onClick={() => void read(show, t.rows.length)}>
          {(t.total - t.rows.length).toLocaleString('en-GB')} more
        </button>
      ) : null}
    </section>
  );
}

// ---- two files --------------------------------------------------------------------------------------------------------------------------

const SIDE = ['gone', 'changed', 'same', 'new'] as const;
function Two(props: { ws: string; job: ListJobWire; two: NonNullable<ListJobWire['compared']> }) {
  const { client } = useSession();
  const { job: j, two: x, ws } = props;
  const start = ({ only_a: 'gone', only_b: 'new', both: 'same', changed: 'changed' } as Readonly<Record<string, (typeof SIDE)[number]>>)[
    x.want
  ];
  const [side, setSide] = useState<(typeof SIDE)[number]>(
    start ?? (x.changed > 0 ? 'changed' : x.new > 0 ? 'new' : x.gone > 0 ? 'gone' : 'same'),
  );
  const [t, setT] = useState<TableWire>(j.table);
  const [busy, setBusy] = useState(false);
  const of = { gone: x.gone, changed: x.changed, same: x.same, new: x.new };
  const word = { gone: 'Gone', changed: 'Changed', same: 'Same', new: 'New' };
  const read = async (what: (typeof SIDE)[number], from: number) => {
    setSide(what);
    setBusy(true);
    const r = await client.listJobRows(ws, j.jobId, what, from);
    setBusy(false);
    if (r.ok) setT(from === 0 ? r.value : { ...r.value, rows: [...t.rows, ...r.value.rows] });
  };
  return (
    <>
      <p className="lw-files">
        <span>{x.a}</span>
        <span aria-label="then">→</span>
        <span>{x.b}</span>
      </p>
      <div className="lw-two" role="group" aria-label={`From ${x.a} to ${x.b}`}>
        {SIDE.filter((k) => of[k] > 0).map((k) => (
          <button
            key={k}
            type="button"
            data-side={k}
            aria-pressed={side === k}
            style={{ flexGrow: Math.max(of[k], (x.gone + x.new + x.same + x.changed) * 0.14) }}
            onClick={() => void read(k, 0)}
          >
            <b>{of[k].toLocaleString('en-GB')}</b>
            <span>{word[k]}</span>
          </button>
        ))}
      </div>
      {x.by.length > 0 && side === 'changed' ? (
        <ul className="lw-notes" aria-label="What changed the most">
          {x.by.slice(0, 5).map((b) => (
            <li key={b.column}>
              {b.column} <b>{b.n}</b>
            </li>
          ))}
        </ul>
      ) : null}
      <section className="lw-rows" aria-label="Rows of this side" aria-busy={busy}>
        <Grid table={t} steps={[]} />
        {t.rows.length < t.total ? (
          <button type="button" className="chat-link" disabled={busy} onClick={() => void read(side, t.rows.length)}>
            {(t.total - t.rows.length).toLocaleString('en-GB')} more
          </button>
        ) : null}
      </section>
    </>
  );
}
