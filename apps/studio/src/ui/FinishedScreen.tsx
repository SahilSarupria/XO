import { useState } from 'react';
import { base64Of, downloadBase64 } from '../domain/download';
import { around, cameFrom, count, MADE_WITH, madeInWords, standingOfFinished } from '../domain/finished-words';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { FigureView, FinishedView, FinishedWholeView, MadeWith, PieceView } from '../platform/wire-finished';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Banner, Button, Checkbox, ConfirmButton, Disclosure, EmptyState, Field, FileDrop, Select, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0127 — finished documents, wherever they were made. What is not true any more comes first, each figure in its sentence with what its
 * source says now; a person ticks what is put right, and the file keeps its format.
 */
interface Shared {
  readonly workspaceId: string;
  readonly canWrite: boolean;
}
export function FinishedScreen(props: Shared & { onBring: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.finished(props.workspaceId), [client, props.workspaceId]);
  const [open, setOpen] = useState<string | undefined>();
  const [adding, setAdding] = useState(false);
  const v = loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at the finished documents" rows={4} />
    );
  if (open !== undefined)
    return (
      <One
        key={open}
        {...props}
        docId={open}
        onBack={() => {
          setOpen(undefined);
          got.reload();
        }}
      />
    );
  const waiting = v.documents.filter((d) => d.waiting);
  const kept = v.documents.filter((d) => !d.waiting);
  const wrong = kept.filter((d) => d.wrong > 0);
  const rest = kept.filter((d) => d.wrong === 0);
  const empty = v.documents.length === 0;
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Reports, letters and price lists you finished, with Claude, with ChatGPT or by hand. XO works out which sheet or document each
          figure came from, and tells you when one is not true any more.
        </p>
        {props.canWrite && !empty && !adding ? (
          <Button variant="secondary" onClick={() => setAdding(true)}>
            Keep a document
          </Button>
        ) : null}
      </div>
      {adding ? (
        <Keep
          {...props}
          kinds={v.kinds}
          onClose={() => setAdding(false)}
          onKept={(id) => {
            setAdding(false);
            got.reload();
            if (id !== undefined) setOpen(id);
          }}
        />
      ) : null}
      {empty && !adding ? (
        <EmptyState
          title="No finished document is kept yet"
          action={
            props.canWrite ? (
              <div className="goal-acts">
                <Button variant="primary" onClick={() => setAdding(true)}>
                  Keep a document
                </Button>
                <Button variant="quiet" onClick={props.onBring}>
                  Find them in a download
                </Button>
              </div>
            ) : undefined
          }
        >
          What you made with an assistant stays with that assistant. Keep it here, and it stays true when your figures change.
        </EmptyState>
      ) : null}
      {waiting.length > 0 ? (
        <section className="goal" aria-label="Handed over by an assistant">
          <h2 className="goal-title follow-name">
            {waiting.length === 1 ? 'One document waits for you' : `${formatNumber(waiting.length)} documents wait for you`}
          </h2>
          <p className="goal-words">An assistant handed this over. Nobody else is shown it until somebody here keeps it.</p>
          <Rows of={waiting} first onOpen={setOpen} />
        </section>
      ) : null}
      {wrong.length > 0 ? (
        <section className="goal" aria-label="Not true any more">
          <h2 className="goal-title follow-name">Not true any more</h2>
          <Rows of={wrong} first={waiting.length === 0} onOpen={setOpen} />
        </section>
      ) : null}
      {rest.length > 0 ? (
        <section className="goal" aria-label="Finished documents">
          <h2 className="goal-title follow-name">{wrong.length > 0 ? 'The others' : 'Finished documents'}</h2>
          <Rows of={rest} onOpen={setOpen} />
        </section>
      ) : null}
    </div>
  );
}
function Rows(props: { of: readonly FinishedView[]; first?: boolean; onOpen: (docId: string) => void }) {
  return (
    <ul className="goal-holds">
      {props.of.map((d, i) => (
        <li key={d.docId}>
          <div className="goal-hold-text">
            <p className="goal-hold-what">
              <strong>{d.title}</strong>
            </p>
            <p className="goal-words">{standingOfFinished(d)}</p>
            <p className="goal-hold-why">
              {madeInWords(d)}
              {d.version > 1 ? `, changed here on ${formatDate(d.changedAt)}` : ''}
            </p>
          </div>
          <Button variant={props.first === true && i === 0 ? 'primary' : 'secondary'} size="sm" onClick={() => props.onOpen(d.docId)}>
            {d.wrong > 0 ? 'Put it right' : 'Open'}
          </Button>
        </li>
      ))}
    </ul>
  );
}

const WITH: readonly MadeWith[] = ['claude', 'chatgpt', 'other', 'person'];
function Keep(props: Shared & { kinds: readonly string[]; onClose: () => void; onKept: (docId?: string) => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [madeWith, setMadeWith] = useState<MadeWith>('claude');
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [step, setStep] = useState('');
  const files = (fs: readonly File[]) =>
    void run(async () => {
      setProblem(undefined);
      let last: string | undefined;
      for (const [i, f] of fs.entries()) {
        setStep(fs.length === 1 ? `Reading ${f.name}` : `Reading ${formatNumber(i + 1)} of ${formatNumber(fs.length)}`);
        const r = await client.keepFinished(props.workspaceId, { madeWith, file: { name: f.name, base64: await base64Of(f) } });
        if (!r.ok) return setProblem(r.problem);
        last = r.value.docId;
      }
      props.onKept(fs.length === 1 ? last : undefined);
    });
  const pasted = () =>
    void run(async () => {
      setProblem(undefined);
      setStep('Reading it');
      const r = await client.keepFinished(props.workspaceId, { title: title.trim(), madeWith, text });
      if (!r.ok) return setProblem(r.problem);
      props.onKept(r.value.docId);
    });
  return (
    <section className="goal goal-set" aria-label="Keep a document">
      <div className="goal-top">
        <h2 className="goal-title follow-name">Keep a document</h2>
        <Button variant="quiet" size="sm" onClick={props.onClose}>
          Close
        </Button>
      </div>
      <Field label="Made with">
        <Select
          value={madeWith}
          onChange={(e) => setMadeWith(e.target.value as MadeWith)}
          options={WITH.map((w) => ({
            value: w,
            label: w === 'person' ? 'No assistant, by hand' : w === 'other' ? 'Another assistant' : MADE_WITH[w],
          }))}
        />
      </Field>
      {busy ? (
        <Skeleton label={step} rows={2} />
      ) : (
        <>
          <FileDrop
            label="Drop the document here"
            hint="Word, PowerPoint, Excel, PDF, a web page, Markdown, text or CSV. Several at once are fine."
            accept={props.kinds.join(',')}
            multiple
            onFiles={files}
          />
          <Disclosure summary="Paste it instead">
            <div className="tm-way">
              <Field label="What it is called">
                <TextField value={title} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="The document">
                <TextArea rows={6} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
              <Button
                variant="secondary"
                disabledReason={
                  title.trim() === '' ? 'Say what it is called first.' : text.trim() === '' ? 'Paste the document first.' : undefined
                }
                onClick={pasted}
              >
                Keep it
              </Button>
            </div>
          </Disclosure>
        </>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

const keyOf = (f: Pick<FigureView, 'piece' | 'from'>) => `${f.piece}/${f.from}`;
function One(props: Shared & { docId: string; onBack: () => void }) {
  const { client } = useSession();
  const got = useLoad(() => client.finishedDocument(props.workspaceId, props.docId), [client, props.workspaceId, props.docId]);
  const [now, setNow] = useState<FinishedWholeView | undefined>();
  const [said, setSaid] = useState<string | undefined>();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const v = now ?? loadedValue(got.state);
  const back = (
    <Button variant="quiet" size="sm" onClick={props.onBack}>
      All finished documents
    </Button>
  );
  if (v === undefined)
    return (
      <div className="goals">
        <div>{back}</div>
        {got.state.phase === 'error' ? (
          <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
        ) : (
          <Skeleton label="Reading the document" rows={5} />
        )}
      </div>
    );
  const act = (fn: () => Promise<Result<FinishedWholeView>>, then?: string) =>
    void run(async () => {
      setProblem(undefined);
      setSaid(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      setNow(r.value);
      setSaid(then);
    });
  const download = (version?: number) =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.finishedFile(props.workspaceId, v.docId, version);
      if (!r.ok) return setProblem(r.problem);
      downloadBase64(r.value.name, r.value.base64);
    });
  const wrong = v.places.filter((p) => p.state === 'wrong');
  return (
    <div className="goals">
      <div>{back}</div>
      <div className="goals-head">
        <div className="goal-hold-text">
          <h2 className="company-name">{v.title}</h2>
          <p className="goals-lede">{standingOfFinished(v)}.</p>
          <p className="sides-meta">
            {madeInWords(v)}. {v.waiting ? 'Handed over' : 'Kept'} by {calledInWords(v.by)}.
          </p>
        </div>
        <div className="goal-acts">
          {v.waiting && props.canWrite ? (
            <Button
              variant="primary"
              loading={busy}
              onClick={() =>
                act(() => client.acceptFinished(props.workspaceId, v.docId), 'Kept. Everybody here and their assistants can read it.')
              }
            >
              Keep it
            </Button>
          ) : null}
          <Button variant={!v.waiting && wrong.length === 0 ? 'primary' : 'secondary'} onClick={() => download()}>
            Download
          </Button>
        </div>
      </div>
      {said !== undefined ? (
        <p className="goal-words" role="status">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {wrong.length > 0 ? <Wrong key={v.version} {...props} of={v} wrong={wrong} busy={busy} act={act} /> : null}
      <section className="goal" aria-label="The document">
        <div className="goal-top">
          <h2 className="goal-title follow-name">The document</h2>
          {v.known > 0 ? (
            <ul className="fin-key" aria-label="What the marks mean">
              <li>
                <mark data-state="right">123</mark> still true
              </li>
              {wrong.length > 0 ? (
                <li>
                  <mark data-state="wrong">123</mark> not any more
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
        <Text of={v} />
      </section>
      {v.known > 0 ? (
        <Disclosure summary="Where the figures came from">
          <ul className="due-plain">
            {v.sources.map((s) => (
              <li key={s.name}>
                {s.name}: {count(v.places.filter((p) => p.was.name === s.name).length, 'one figure', 'figures')}
              </li>
            ))}
            {v.figures > v.known ? (
              <li>
                {count(v.figures - v.known, 'One figure is', 'figures are')} in no document here, or the words around{' '}
                {v.figures - v.known === 1 ? 'it' : 'them'} do not say which. XO does not guess.
              </li>
            ) : null}
            {v.gone > 0 ? <li>{count(v.gone, 'One came', 'came')} from a place that is not in the newer file any more</li> : null}
          </ul>
        </Disclosure>
      ) : v.figures > 0 && v.ofItsDay === null ? (
        <Banner tone="info" title="XO does not know yet where its figures came from">
          Add the sheet or document it was made from under Sources. Then let XO look again.
        </Banner>
      ) : null}
      {props.canWrite ? <Manage {...props} of={v} busy={busy} act={act} onDownload={download} /> : null}
    </div>
  );
}
const SHOWN = 12;
type Act = (fn: () => Promise<Result<FinishedWholeView>>, then?: string) => void;

function Wrong(props: Shared & { of: FinishedWholeView; wrong: readonly FigureView[]; busy: boolean; act: Act }) {
  const { client } = useSession();
  const { of: v, wrong } = props;
  const byId = new Map(v.pieces.map((p) => [p.id, p]));
  // where a figure could have come from two places that no longer agree, nothing is chosen for the person
  const [off, setOff] = useState<ReadonlySet<string>>(new Set(wrong.filter((w) => w.or.length > 0).map(keyOf)));
  const [other, setOther] = useState<Readonly<Record<string, string>>>({});
  const ticked = wrong.filter((w) => !off.has(keyOf(w)));
  const can = v.canChange && props.canWrite;
  const [all, setAll] = useState(false);
  const shown = all ? wrong : wrong.slice(0, SHOWN);
  return (
    <section className="goal goal-set" aria-label="Not true any more">
      <h2 className="goal-title follow-name">{wrong.length === 1 ? 'This is not true any more' : 'These are not true any more'}</h2>
      <ul className="goal-holds fin-wrong">
        {shown.map((w) => {
          const k = keyOf(w);
          const s = around(byId.get(w.piece)?.text ?? '', w.from, w.to);
          const line = (
            <span>
              {s.before}
              <del>{w.raw}</del> <ins>{other[k] ?? w.now}</ins>
              {s.after}
            </span>
          );
          return (
            <li key={k}>
              <div className="goal-hold-text">
                {can ? (
                  <Checkbox
                    label={line}
                    checked={!off.has(k)}
                    onChange={(on) =>
                      setOff((o) => {
                        const next = new Set(o);
                        if (on) next.delete(k);
                        else next.add(k);
                        return next;
                      })
                    }
                  />
                ) : (
                  <p className="goal-words">{line}</p>
                )}
                <p className="goal-hold-why">
                  {cameFrom(w)}, which came on {formatDate(w.source.asOf)}
                </p>
                {w.or.length > 0 ? (
                  <Field label="It could also have come from another place there, which says something else now">
                    <Select
                      value={other[k] ?? w.now ?? ''}
                      onChange={(e) => {
                        setOther((o) => ({ ...o, [k]: e.target.value }));
                        setOff((o) => new Set([...o].filter((x) => x !== k)));
                      }}
                      options={[w.now ?? '', ...w.or].map((x) => ({ value: x, label: x }))}
                    />
                  </Field>
                ) : null}
              </div>
              {props.canWrite ? (
                <Button
                  variant="quiet"
                  size="sm"
                  onClick={() =>
                    props.act(
                      () => client.leaveFigures(props.workspaceId, v.docId, [{ piece: w.piece, from: w.from, n: w.n }]),
                      `“${w.raw}” stays. XO asks again only if its source says yet another thing.`,
                    )
                  }
                >
                  It is right as it is
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {wrong.length > shown.length ? (
        <Button variant="quiet" size="sm" onClick={() => setAll(true)}>
          Show {formatNumber(wrong.length - shown.length)} more
        </Button>
      ) : null}
      {can ? (
        <>
          <div className="goal-acts">
            <Button
              variant="primary"
              loading={props.busy}
              disabledReason={ticked.length === 0 ? 'Tick a figure first.' : undefined}
              onClick={() =>
                props.act(
                  () =>
                    client.putRight(
                      props.workspaceId,
                      v.docId,
                      v.version,
                      ticked.map((w) => ({ piece: w.piece, from: w.from, to: w.to, was: w.raw, now: other[keyOf(w)] ?? w.now ?? w.raw })),
                    ),
                  `${count(ticked.length, 'One figure was', 'figures were')} put right. The file is as it was otherwise, and the one before is kept.`,
                )
              }
            >
              {ticked.length === 0 ? 'Put them right' : `Put ${count(ticked.length, 'one figure', 'figures')} right`}
            </Button>
          </div>
          <p className="sides-meta">Only the figures are changed. Read the sentences once: words like “rose” or “the most” are yours.</p>
        </>
      ) : props.canWrite ? (
        <p className="goal-words">
          A PDF cannot be changed here. Change the file it was made from, then put the new one in its place below.
        </p>
      ) : null}
    </section>
  );
}

/** The document's words, each figure XO looks after marked. How it looks is in the file. */
function Text(props: { of: FinishedWholeView }) {
  const { pieces, places, more } = props.of;
  const [all, setAll] = useState(false);
  const shown = all ? pieces : pieces.slice(0, 60);
  const by = new Map<number, FigureView[]>();
  for (const p of places) by.set(p.piece, [...(by.get(p.piece) ?? []), p]);
  const marked = (p: PieceView, from: number, to: number) => {
    const out: React.ReactNode[] = [];
    let at = from;
    for (const f of (by.get(p.id) ?? []).filter((x) => x.from >= from && x.to <= to)) {
      out.push(p.text.slice(at, f.from));
      out.push(
        <mark
          key={f.from}
          data-state={f.state}
          title={f.state === 'gone' ? `It came from ${f.was.name}, where it is not any more` : cameFrom(f)}
        >
          {p.text.slice(f.from, f.to)}
        </mark>,
      );
      at = f.to;
    }
    out.push(p.text.slice(at, to));
    return out;
  };
  const blocks: React.ReactNode[] = [];
  let rows: PieceView[] = [];
  let where: string | null = null;
  const flush = () => {
    if (rows.length === 0) return;
    const id = rows[0]!.id;
    blocks.push(
      <div key={`t${id}`} className="fin-table">
        <table>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                {r.cells!.map(([a, b], i) => (
                  <td key={i}>{marked(r, a, b)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
    rows = [];
  };
  for (const p of shown) {
    if (p.where !== where) {
      flush();
      where = p.where;
      if (where !== null)
        blocks.push(
          <h3 key={`w${p.id}`} className="goals-sub">
            {where}
          </h3>,
        );
    }
    if (p.cells !== null) {
      rows.push(p);
      continue;
    }
    flush();
    // a heading written in Markdown is shown as one
    const mark = props.of.extension === '.md' ? /^#{1,6}\s+/.exec(p.text)?.[0].length : undefined;
    blocks.push(
      <p key={p.id} className={mark !== undefined ? 'fin-head' : undefined}>
        {marked(p, mark ?? 0, p.text.length)}
      </p>,
    );
  }
  flush();
  return (
    <>
      <div className="fin-text">{blocks}</div>
      {pieces.length > 60 && !all ? (
        <Button variant="quiet" size="sm" onClick={() => setAll(true)}>
          Show all of it
        </Button>
      ) : null}
      {more > 0 && all ? <p className="sides-meta">The rest is in the file: {formatNumber(more)} more lines.</p> : null}
    </>
  );
}

function Manage(
  props: Shared & { of: FinishedWholeView; busy: boolean; act: Act; onBack: () => void; onDownload: (version?: number) => void },
) {
  const { client } = useSession();
  const { of: v, act } = props;
  const { run } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <section className="goal" aria-label="Look after it">
      <h2 className="goal-title follow-name">Look after it</h2>
      <Checkbox
        label="It is a record of its day"
        hint="A letter that was sent, or last year’s accounts: right as it stands, whatever changed since."
        checked={v.ofItsDay !== null}
        onChange={(on) => act(() => client.sayAboutFinished(props.workspaceId, v.docId, { ofItsDay: on }))}
      />
      <div className="goal-acts">
        <Button
          variant="secondary"
          loading={props.busy}
          onClick={() => act(() => client.lookForFigures(props.workspaceId, v.docId), 'XO looked again in everything that is here now.')}
        >
          Look again where its figures came from
        </Button>
        {v.link !== null ? (
          <a className="k-btn k-btn-quiet k-btn-md" href={v.link} target="_blank" rel="noreferrer">
            Open it where it was made
          </a>
        ) : null}
      </div>
      <Disclosure summary="Put a newer file in its place">
        <FileDrop
          label="Drop the newer file here"
          hint="The one before is kept."
          onFiles={(fs) =>
            void (fs[0] !== undefined
              ? base64Of(fs[0]).then((base64) =>
                  act(
                    () => client.replaceFinished(props.workspaceId, v.docId, { name: fs[0]!.name, base64 }),
                    'The newer file is in its place.',
                  ),
                )
              : undefined)
          }
        />
      </Disclosure>
      {v.versions.length > 1 ? (
        <Disclosure summary={`${formatNumber(v.versions.length)} versions`}>
          <ul className="goal-holds">
            {v.versions.map((x) => (
              <li key={x.n}>
                <div className="goal-hold-text">
                  <p className="goal-words">
                    {x.how === 'kept'
                      ? 'As it was kept'
                      : x.how === 'replaced'
                        ? 'A newer file was put in its place'
                        : `${count(x.changed ?? 0, 'One figure was', 'figures were')} put right`}
                  </p>
                  <p className="goal-hold-why">
                    {formatDate(x.at)}, by {calledInWords(x.by)}
                  </p>
                </div>
                <Button variant="quiet" size="sm" onClick={() => props.onDownload(x.n)}>
                  Download
                </Button>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <ConfirmButton
        variant="quiet"
        consequence="The document and every version of it are taken out of XO. What you have elsewhere stays."
        confirmLabel="Take it out"
        onConfirm={() =>
          void run(async () => {
            const r = await client.endFinished(props.workspaceId, v.docId);
            if (!r.ok) return setProblem(r.problem);
            props.onBack();
          })
        }
      >
        Take it out
      </ConfirmButton>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
