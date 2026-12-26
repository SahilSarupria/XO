import { useState } from 'react';
import { datesInWords, formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { AgreedLedgerView, AgreedPartyView, AgreedTermView, AgreedView, NewTerm, RateSuggestion } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { CompanyNote } from './CompanyNote';
import { Button, Disclosure, EmptyState, Field, Select, StatusPill, TextArea, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0109 — the rate agreed with each company, and what every line comes to against it. What is short comes first, by company, with
 * the one thing to do about it; the rates themselves, and where each comes from, are under it.
 */
const rateWords = (t: { readonly rate: number; readonly per: 'percent' | 'each' }) =>
  t.per === 'percent'
    ? `${formatNumber(t.rate, { maximumFractionDigits: 4 })}%`
    : `${formatNumber(t.rate, { maximumFractionDigits: 4 })} each`;
const lines = (n: number) => (n === 1 ? '1 line' : `${formatNumber(n)} lines`);
const today = () => new Date().toISOString().slice(0, 10);

export function AgreedScreen(props: { workspaceId: string; canRecord: boolean; canSend: boolean; ledgerId?: string }) {
  const { client } = useSession();
  const book = useLoad(() => client.agreements(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<AgreedView | undefined>();
  const [adding, setAdding] = useState<Partial<NewTerm> | undefined>();
  const v = now ?? loadedValue(book.state);
  if (v === undefined)
    return book.state.phase === 'error' ? (
      <ProblemNotice problem={book.state.problem} onRetry={book.reload} />
    ) : (
      <Skeleton label="Loading the rates agreed" rows={4} />
    );
  const live = v.terms.filter((t) => t.withdrawnAt === null);
  const ledgers = [...v.ledgers].sort((a, b) => Number(b.ledgerId === props.ledgerId) - Number(a.ledgerId === props.ledgerId));
  const add =
    props.canRecord && adding === undefined ? (
      <Button variant={live.length === 0 ? 'primary' : 'secondary'} onClick={() => setAdding({})}>
        Record a rate
      </Button>
    ) : undefined;
  const nothing = v.ledgers.every((l) => l.lines === 0);
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Keep the rate you agreed with each company, and where it says so. XO holds every line against it, the old ones too, and shows what
          nobody asked for.
        </p>
        {live.length > 0 || v.suggestions.length > 0 ? add : null}
      </div>
      {adding !== undefined ? (
        <TermForm
          workspaceId={props.workspaceId}
          start={adding}
          parties={[...new Set(v.ledgers.flatMap((l) => l.parties.map((p) => p.party)))].sort((a, b) => a.localeCompare(b))}
          onClose={() => setAdding(undefined)}
          onKept={(next) => {
            setAdding(undefined);
            setNow(next);
          }}
        />
      ) : null}
      {ledgers.map((l) =>
        l.missing > 0 || l.tooMuch > 0 || l.parties.some((p) => p.asked !== null && p.asked.status !== 'resolved') ? (
          <Short key={l.ledgerId} {...props} ledger={l} named={v.ledgers.length > 1} onChanged={setNow} />
        ) : null,
      )}
      {live.length > 0 && ledgers.every((l) => l.missing === 0 && l.tooMuch === 0) ? (
        <p className="goal-words">
          {ledgers.some((l) => l.checked > 0)
            ? `Every line that can be checked, ${formatNumber(ledgers.reduce((n, l) => n + l.checked, 0))} in all, is at the rate agreed.`
            : 'No line can be held against these rates yet.'}
        </p>
      ) : null}
      {v.suggestions.length > 0 && adding === undefined ? (
        <Suggested {...props} suggestions={v.suggestions} onChanged={setNow} onOther={(s) => setAdding({ party: s.party, from: s.from })} />
      ) : null}
      {live.length === 0 && v.suggestions.length === 0 && adding === undefined ? (
        <EmptyState title={nothing ? 'There is no ledger to check yet' : 'No rate is on record yet'} action={nothing ? undefined : add}>
          {nothing
            ? 'Rates are held against what companies owe you, so they start with a ledger whose lines say what each amount was worked out from.'
            : 'Start with the company you do the most with. The rate is in its agreement, or in a letter that changed it.'}
        </EmptyState>
      ) : null}
      {v.terms.length > 0 ? <Terms {...props} terms={v.terms} onChanged={setNow} /> : null}
    </div>
  );
}

// ---- what is short ----------------------------------------------------------------------------------------------------------------

function Short(props: {
  workspaceId: string;
  canRecord: boolean;
  canSend: boolean;
  ledger: AgreedLedgerView;
  named: boolean;
  onChanged: (v: AgreedView) => void;
}) {
  const l = props.ledger;
  const parties = l.parties.filter((p) => p.missing > 0 || p.tooMuch > 0 || (p.asked !== null && p.asked.status !== 'resolved'));
  return (
    <section className="goals" aria-label={`Short of what was agreed in ${l.name}`}>
      {l.missing > 0 ? (
        <div>
          <p className="goal-now">{formatMoney(l.missing, l.currency)}</p>
          <p className="goal-words">
            short of the rates agreed{props.named ? `, in “${l.name}”` : ''}. {formatNumber(l.checked)} of {lines(l.lines)} could be
            checked.
          </p>
        </div>
      ) : null}
      {parties.map((p) => (
        <PartyCard key={p.party} {...props} party={p} />
      ))}
    </section>
  );
}

function PartyCard(props: {
  workspaceId: string;
  canRecord: boolean;
  canSend: boolean;
  ledger: AgreedLedgerView;
  party: AgreedPartyView;
  onChanged: (v: AgreedView) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [sent, setSent] = useState<string | undefined>();
  const [to, setTo] = useState('');
  const [copied, setCopied] = useState(false);
  const { ledger: l, party: p } = props;
  const asked = p.asked !== null && p.asked.status !== 'resolved' ? p.asked : null;
  const letter = asked?.letter ?? null;
  const ask = (how: 'letter' | 'told') =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.askAgreed(props.workspaceId, {
        ledgerId: l.ledgerId,
        party: p.party,
        how,
        ...(!p.canWrite && to.trim() !== '' && how === 'letter' ? { to: to.trim() } : {}),
      });
      if (!r.ok) return setProblem(r.problem);
      props.onChanged(r.value);
    });
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // a browser that does not let a page copy: the letter is on the page to select
      setSent('This browser does not let XO copy. Select the letter above and copy it.');
    }
  };
  const send = () =>
    void run(async () => {
      setProblem(undefined);
      const r = await client.sendChasers(props.workspaceId, l.ledgerId, [{ caseId: asked!.caseId, draftId: letter!.draftId }]);
      if (!r.ok) return setProblem(r.problem);
      const o = r.value[0];
      setSent(o?.outcome === 'sent' ? 'It has gone.' : `It was not sent: ${o?.why ?? 'no reason was given'}.`);
      const next = await client.agreements(props.workspaceId);
      if (next.ok) props.onChanged(next.value);
    });
  return (
    <article className="goal" aria-label={p.party}>
      <div className="goal-top">
        <div>
          <h2 className="goal-title follow-name">{p.party}</h2>
          <p className="goal-from">
            {p.missing > 0 ? `${lines(p.missingLines)} below the rate agreed` : 'Nothing is short any more'}
            {p.cannotTell > 0 ? `. ${lines(p.cannotTell)} could not be checked: ${p.doubts[0]!.why}` : ''}
          </p>
        </div>
        {asked !== null ? (
          <StatusPill
            status={letter !== null ? 'waiting' : asked.status === 'awaiting_reply' ? 'running' : 'attention'}
            label={letter !== null ? 'Letter ready' : asked.status === 'awaiting_reply' ? 'Asked' : 'Needs you'}
          />
        ) : null}
      </div>
      {p.missing > 0 ? <p className="goal-now agreed-short">{formatMoney(p.missing, l.currency)}</p> : null}
      <CompanyNote workspaceId={props.workspaceId} company={p.party} canWrite={props.canRecord} />
      <Lines party={p} currency={l.currency} />
      {p.tooMuch > 0 ? (
        <p className="goal-words">
          You asked them for {formatMoney(p.tooMuch, l.currency)} more than agreed on {lines(p.tooMuchLines)}. Put that right before they
          find it.
        </p>
      ) : null}
      {letter !== null ? (
        <div className="agreed-letter">
          <p className="sides-meta">
            To {letter.to.join(', ')}. {letter.subject}
          </p>
          <pre>{letter.body}</pre>
        </div>
      ) : asked !== null ? (
        <p className="goal-words">{datesInWords(asked.next.charAt(0).toUpperCase() + asked.next.slice(1))}.</p>
      ) : null}
      {sent !== undefined ? (
        <p className="goal-words" role="status">
          {sent}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {letter !== null ? (
        <div className="goal-acts">
          {props.canSend && l.sendingOn ? (
            <Button variant="primary" loading={busy} onClick={send}>
              Approve and send
            </Button>
          ) : null}
          <Button
            variant={props.canSend && l.sendingOn ? 'secondary' : 'primary'}
            onClick={() => void copy(`${letter.subject}\n\n${letter.body}`)}
          >
            {copied ? 'Copied' : 'Copy the letter'}
          </Button>
          {props.canRecord ? (
            <Button variant="quiet" onClick={() => ask('told')}>
              I asked them myself
            </Button>
          ) : null}
        </div>
      ) : props.canRecord && p.missing > 0 && (asked === null || asked.status === 'chase_again' || asked.status === 'needs_chaser') ? (
        <>
          {!p.canWrite ? (
            <Field label="Where should the letter go?" hint="It is kept as this company’s address. Nothing is sent until you approve it.">
              <TextField type="email" value={to} maxLength={200} onChange={(e) => setTo(e.target.value)} />
            </Field>
          ) : null}
          <div className="goal-acts">
            <Button
              variant="primary"
              loading={busy}
              disabledReason={!p.canWrite && to.trim() === '' ? 'Give their email address first.' : undefined}
              onClick={() => ask('letter')}
            >
              Write the letter
            </Button>
            <Button variant="quiet" onClick={() => ask('told')}>
              I asked them myself
            </Button>
          </div>
        </>
      ) : null}
      {letter !== null && !l.sendingOn ? (
        <p className="goal-from">Sending is switched off for this ledger. Copy it into your own email, then say you asked them.</p>
      ) : null}
    </article>
  );
}

function Lines(props: { party: AgreedPartyView; currency: string }) {
  const { held, missingLines, tooMuchLines } = props.party;
  if (held.length === 0) return null;
  const all = missingLines + tooMuchLines;
  return (
    <Disclosure summary={`See the ${all === 1 ? 'line' : 'lines'}`}>
      <ul className="sides-companies">
        {held.map((h) => (
          <li key={h.reference}>
            <span className="sides-who promise-who">{h.reference}</span>
            <span className="goals-num">
              {h.missing > 0 ? `${formatMoney(h.missing, props.currency)} short` : `${formatMoney(h.tooMuch, props.currency)} too much`}
            </span>
            <span className="sides-meta">
              {h.why.charAt(0).toUpperCase() + h.why.slice(1)}
              {h.agreed !== null ? `, which makes ${formatMoney(h.agreed, props.currency)}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {held.length < all ? <p className="sides-meta">The largest {held.length} are shown.</p> : null}
    </Disclosure>
  );
}

// ---- rates ------------------------------------------------------------------------------------------------------------------------

function Suggested(props: {
  workspaceId: string;
  canRecord: boolean;
  suggestions: readonly RateSuggestion[];
  onChanged: (v: AgreedView) => void;
  onOther: (s: RateSuggestion) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  return (
    <section className="goal" aria-labelledby="usual-h">
      <div>
        <h2 id="usual-h" className="goal-title">
          Is this what you agreed?
        </h2>
        <p className="goal-from">
          These are the rates your own lines mostly carry. A rate that was wrong from the start looks just the same, so check it before you
          say yes.
        </p>
      </div>
      <ul className="goal-holds">
        {props.suggestions.slice(0, 20).map((s) => (
          <li key={`${s.party}-${s.from}`}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{s.party}</strong>
                <span className="goals-num">{rateWords({ rate: s.rate, per: 'percent' })}</span>
              </p>
              <p className="goal-hold-why">
                On {formatNumber(s.lines)} of {lines(s.of)} from {formatDate(s.from)}
                {s.until !== null ? ` to ${formatDate(s.until)}` : ''}
              </p>
            </div>
            {props.canRecord ? (
              <div className="goal-acts">
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onClick={() =>
                    void run(async () => {
                      setProblem(undefined);
                      const r = await client.recordAgreed(props.workspaceId, [
                        {
                          party: s.party,
                          rate: s.rate,
                          from: s.from,
                          ...(s.until !== null ? { until: s.until } : {}),
                          basis: { kind: 'history', lines: s.lines, of: s.of },
                        },
                      ]);
                      if (!r.ok) return setProblem(r.problem);
                      props.onChanged(r.value);
                    })
                  }
                >
                  Yes, agreed
                </Button>
                <Button variant="quiet" size="sm" onClick={() => props.onOther(s)}>
                  Another rate
                </Button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

const basisWords = (t: AgreedTermView) =>
  t.basis.kind === 'document'
    ? `${t.document ?? 'A document'}: “${t.basis.quote}”`
    : t.basis.kind === 'history'
      ? `The rate on ${formatNumber(t.basis.lines)} of ${lines(t.basis.of)}, which you said is what was agreed`
      : (t.basis.note ?? 'Somebody here said so. A document that says it is stronger.');

function Terms(props: { workspaceId: string; canRecord: boolean; terms: readonly AgreedTermView[]; onChanged: (v: AgreedView) => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const live = props.terms.filter((t) => t.withdrawnAt === null);
  const gone = props.terms.length - live.length;
  return (
    <section aria-labelledby="rates-h">
      <h2 id="rates-h" className="goals-sub">
        Rates on record
      </h2>
      <ul className="sides-companies">
        {live.map((t) => (
          <li key={t.termId}>
            <span className="sides-who promise-who">{t.party}</span>
            <span className="goals-num">{rateWords(t)}</span>
            <span className="sides-meta">
              From {formatDate(t.from)}
              {t.until !== null ? ` to ${formatDate(t.until)}` : ''}
              {t.startsWith !== null ? `, for references starting ${t.startsWith}` : ''}. {basisWords(t)}
            </span>
            {props.canRecord ? (
              <Button
                variant="quiet"
                size="sm"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    setProblem(undefined);
                    const r = await client.withdrawAgreed(props.workspaceId, t.termId);
                    if (!r.ok) return setProblem(r.problem);
                    props.onChanged(r.value);
                  })
                }
              >
                Withdraw
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {gone > 0 ? (
        <p className="sides-meta">{gone === 1 ? '1 rate was' : `${formatNumber(gone)} rates were`} withdrawn, and stays on record.</p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

type Way = 'said' | 'document' | 'list';
/** "Company, rate, day" on each line, as copied from a sheet. */
export function parseRateList(text: string): { readonly terms: NewTerm[]; readonly bad: number } {
  const terms: NewTerm[] = [];
  let bad = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    const cells = raw.split(raw.includes('\t') ? '\t' : raw.includes(';') ? ';' : ',').map((x) => x.trim());
    const at = cells.findIndex((x, i) => i > 0 && /^\d{1,3}(\.\d+)?\s*%?$/.test(x));
    const day = cells.map(asDay).find((x) => x !== undefined);
    const party = cells.slice(0, at).join(', ');
    if (at < 1 || day === undefined || party === '') {
      bad++;
      continue;
    }
    terms.push({ party, rate: Number(cells[at]!.replace('%', '')), from: day });
  }
  return { terms, bad };
}
/** 2026-04-01, or 01/04/2026 and 01-04-2026 with the day first. */
function asDay(s: string): string | undefined {
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s)?.slice(1);
  if (iso === undefined) return undefined;
  const d = typeof iso === 'string' ? iso : `${iso[2]}-${iso[1]!.padStart(2, '0')}-${iso[0]!.padStart(2, '0')}`;
  return Number.isNaN(Date.parse(d)) ? undefined : d;
}

function TermForm(props: {
  workspaceId: string;
  start: Partial<NewTerm>;
  parties: readonly string[];
  onClose: () => void;
  onKept: (v: AgreedView) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [way, setWay] = useState<Way>('said');
  const [party, setParty] = useState(props.start.party ?? props.parties[0] ?? '');
  const [rate, setRate] = useState('');
  const [per, setPer] = useState<'percent' | 'each'>('percent');
  const [from, setFrom] = useState(props.start.from ?? '');
  const [startsWith, setStartsWith] = useState('');
  const [source, setSource] = useState('');
  const [quote, setQuote] = useState('');
  const [list, setList] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const sources = useLoad(
    () => (way === 'document' ? client.listSources(props.workspaceId) : Promise.resolve({ ok: true as const, value: [] })),
    [client, props.workspaceId, way],
  );
  const said = useLoad(
    () =>
      way === 'document' && source !== '' ? client.ratesIn(props.workspaceId, source) : Promise.resolve({ ok: true as const, value: [] }),
    [client, props.workspaceId, way, source],
  );
  const found = loadedValue(said.state) ?? [];
  const pasted = parseRateList(list);
  const typed = Number(rate.replace(/[%,\s]/g, ''));
  const missing =
    way === 'list'
      ? pasted.terms.length === 0
        ? 'Paste at least one line with a company, a rate and a day.'
        : undefined
      : party === ''
        ? 'Choose a company.'
        : !(typed > 0) || (per === 'percent' && typed > 100)
          ? 'Give the rate.'
          : from === ''
            ? 'Say from which day it holds.'
            : way === 'document' && quote === ''
              ? 'Pick the words that say it.'
              : undefined;
  return (
    <form
      className="goal goal-set"
      aria-label="Record a rate"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined) return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.recordAgreed(
            props.workspaceId,
            way === 'list'
              ? pasted.terms
              : [
                  {
                    party,
                    rate: typed,
                    per,
                    from,
                    ...(startsWith.trim() !== '' ? { startsWith: startsWith.trim() } : {}),
                    ...(way === 'document' ? { basis: { kind: 'document' as const, sourceId: source, quote } } : {}),
                  },
                ],
          );
          if (!r.ok) return setProblem(r.problem);
          props.onKept(r.value);
        });
      }}
    >
      <Field label="Where does it come from?">
        <Select
          value={way}
          onChange={(e) => setWay(e.target.value as Way)}
          options={[
            { value: 'said', label: 'I know it' },
            { value: 'document', label: 'A document in this workspace' },
            { value: 'list', label: 'A list of companies and rates' },
          ]}
        />
      </Field>
      {way === 'list' ? (
        <Field
          label="Paste the list"
          hint="One company on each line: its name, the rate, and the day it starts. Copying three columns from a sheet works."
        >
          <TextArea rows={6} value={list} placeholder={'Alder Insurance, 15%, 01/04/2026'} onChange={(e) => setList(e.target.value)} />
        </Field>
      ) : (
        <>
          {way === 'document' ? (
            <>
              <Field label="The document">
                <Select
                  value={source}
                  onChange={(e) => {
                    setSource(e.target.value);
                    setQuote('');
                  }}
                  options={[
                    { value: '', label: 'Choose one' },
                    ...(loadedValue(sources.state) ?? []).map((s) => ({ value: s.sourceId, label: s.originalFilename })),
                  ]}
                />
              </Field>
              {said.state.phase === 'error' ? <ProblemNotice problem={said.state.problem} /> : null}
              {source !== '' && said.state.phase === 'ready' ? (
                found.length === 0 ? (
                  <p className="goal-words">This document states no per cent that can be read.</p>
                ) : (
                  <ul className="agreed-quotes" aria-label="Every per cent it states">
                    {found.map((f) => (
                      <li key={`${f.rate}-${f.quote}`}>
                        <button
                          type="button"
                          className="agreed-quote"
                          aria-pressed={quote === f.quote && typed === f.rate}
                          onClick={() => {
                            setQuote(f.quote);
                            setRate(String(f.rate));
                            setPer('percent');
                          }}
                        >
                          <strong className="goals-num">{rateWords({ rate: f.rate, per: 'percent' })}</strong>
                          <span>…{f.quote}…</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </>
          ) : null}
          <div className="goal-set-row">
            <Field label="The company">
              <Select
                value={party}
                onChange={(e) => setParty(e.target.value)}
                options={props.parties.map((p) => ({ value: p, label: p }))}
              />
            </Field>
            <Field label="The rate">
              <TextField inputMode="decimal" value={rate} placeholder="15" onChange={(e) => setRate(e.target.value)} />
            </Field>
            <Field label="Of what">
              <Select
                value={per}
                onChange={(e) => setPer(e.target.value as 'percent' | 'each')}
                options={[
                  { value: 'percent', label: 'Per cent of the base' },
                  { value: 'each', label: 'For each unit' },
                ]}
              />
            </Field>
          </div>
          <div className="goal-set-row">
            <Field label="From">
              <TextField type="date" value={from} max={today()} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="Only references starting with" optional>
              <TextField value={startsWith} maxLength={60} onChange={(e) => setStartsWith(e.target.value)} />
            </Field>
          </div>
        </>
      )}
      {way === 'list' && list.trim() !== '' ? (
        <p className="goal-words" role="status">
          {pasted.terms.length === 1 ? '1 rate' : `${formatNumber(pasted.terms.length)} rates`} read
          {pasted.bad > 0 ? `; ${lines(pasted.bad)} left out for want of a rate or a day` : ''}.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          {way === 'list' && pasted.terms.length > 1 ? `Keep ${formatNumber(pasted.terms.length)} rates` : 'Keep the rate'}
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
