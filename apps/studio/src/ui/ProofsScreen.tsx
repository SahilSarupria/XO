import { useState } from 'react';
import { downloadBlob, downloadText } from '../domain/download';
import { formatDate, formatMoney, formatNumber } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { FileView, LineStandingView, LinkView, ProofView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, Checkbox, EmptyState, Field, Select, StatusPill, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0106 — a sealed file of what companies owe, for a bank, an auditor or a lawyer: which lines go in it, how strong what is on
 * record about each is, and what became of the ones made before.
 */
const STANDING: Readonly<Record<LineStandingView, { label: string; status: 'done' | 'ready' | 'draft' | 'attention' | 'failed' }>> = {
  they_agree: { label: 'They agree', status: 'done' },
  they_promised: { label: 'They promised to pay', status: 'done' },
  on_paper: { label: 'On a document', status: 'ready' },
  our_word: { label: 'Only our word', status: 'draft' },
  they_differ: { label: 'Their records differ', status: 'attention' },
  in_dispute: { label: 'In dispute', status: 'failed' },
};
const THEIRS: readonly LineStandingView[] = ['they_agree', 'they_promised'];

export interface ProofStart {
  readonly ledgerId?: string;
  readonly party?: string;
}
type Made = { readonly madeFor: string; readonly link: LinkView; readonly file?: FileView };

export function ProofsScreen(props: {
  workspaceId: string;
  canMake: boolean;
  canEnd: boolean;
  start?: ProofStart;
  /** Opens Both sides, ready to ask a company about a ledger's lines. */
  onAsk: (ask?: { ledgerId: string; party: string }) => void;
}) {
  const { client } = useSession();
  const proofs = useLoad(() => client.proofs(props.workspaceId), [client, props.workspaceId]);
  const [making, setMaking] = useState(props.start !== undefined && props.canMake);
  const [made, setMade] = useState<Made | undefined>();
  const all = loadedValue(proofs.state);
  const start = props.canMake ? (
    <Button variant="primary" onClick={() => setMaking(true)}>
      Make a proof
    </Button>
  ) : undefined;
  return (
    <div className="goals">
      <div className="goals-head">
        <p className="goals-lede">
          Put what a company owes you, and what it said itself, into one sealed file. A bank, an auditor or a lawyer can check it without an
          account.
        </p>
        {all !== undefined && all.length > 0 && !making && made === undefined ? start : null}
      </div>
      {made !== undefined ? <Give made={made} onClose={() => setMade(undefined)} /> : null}
      {making ? (
        <MakeForm
          {...props}
          onClose={() => setMaking(false)}
          onMade={(m) => {
            setMaking(false);
            setMade(m);
            proofs.reload();
          }}
        />
      ) : null}
      {proofs.state.phase === 'error' ? <ProblemNotice problem={proofs.state.problem} onRetry={proofs.reload} /> : null}
      {all === undefined && proofs.state.phase === 'loading' ? <Skeleton label="Loading proofs" rows={3} /> : null}
      {all !== undefined && all.length === 0 && !making ? (
        <EmptyState title="No proof has been made yet" action={start}>
          The strongest ones hold lines the other company has confirmed. Ask them on Both sides first.
        </EmptyState>
      ) : null}
      {all?.map((p) => (
        <ProofCard key={p.proofId} {...props} proof={p} onLink={setMade} onChanged={proofs.reload} />
      ))}
    </div>
  );
}

const STATE = {
  open: { label: 'Link open', status: 'running' },
  over: { label: 'Link over', status: 'draft' },
  ended: { label: 'Link ended', status: 'draft' },
} as const;

function ProofCard(props: {
  workspaceId: string;
  canMake: boolean;
  canEnd: boolean;
  proof: ProofView;
  onLink: (m: Made) => void;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const p = props.proof;
  const act = (fn: () => Promise<ApiProblem | undefined>) =>
    void run(async () => {
      setProblem(undefined);
      const bad = await fn();
      if (bad !== undefined) setProblem(bad);
    });
  return (
    <article className="goal" aria-labelledby={`proof-${p.proofId}`}>
      <div className="goal-top">
        <div>
          <h2 id={`proof-${p.proofId}`} className="goal-title follow-name">
            {p.heading}
          </h2>
          <p className="goal-from">
            Made for {p.madeFor} on {formatDate(p.madeAt)}, {p.lines === 1 ? '1 line' : `${formatNumber(p.lines)} lines`}
          </p>
        </div>
        <StatusPill {...STATE[p.state]} />
      </div>
      <p className="goal-now">{formatMoney(p.total, p.currency)}</p>
      <p className="goal-words">
        {p.inTheirWords <= 0
          ? 'None of it confirmed by them.'
          : `${p.inTheirWords >= p.total ? 'All' : formatMoney(p.inTheirWords, p.currency)} of it in their own words.`}
        {p.since === null
          ? ''
          : p.since.changed === 0
            ? ' Every line still stands.'
            : ` ${p.since.changed === 1 ? '1 line has' : `${formatNumber(p.since.changed)} lines have`} changed since: ${formatMoney(p.since.stillOpen, p.currency)} is still open, and the link says so.`}
      </p>
      {p.state === 'open' ? (
        <>
          <p className="goal-from">
            {p.lastOpenedAt === null
              ? 'Nobody has opened the link yet.'
              : `The link was opened ${p.opened === 1 ? 'once' : `${formatNumber(p.opened)} times`}, last on ${formatDate(p.lastOpenedAt)}.`}{' '}
            It works until {formatDate(p.expiresAt)}.
          </p>
          <div className="goal-acts">
            {props.canMake ? (
              <>
                <Button
                  variant="secondary"
                  loading={busy}
                  onClick={() =>
                    act(async () => {
                      const r = await client.proofFile(props.workspaceId, p.proofId);
                      if (!r.ok) return r.problem;
                      downloadBlob(r.value.filename ?? 'proof.html', r.value.blob);
                      return undefined;
                    })
                  }
                >
                  Save the file
                </Button>
                <Button
                  variant="quiet"
                  onClick={() =>
                    act(async () => {
                      const r = await client.newProofLink(props.workspaceId, p.proofId);
                      if (!r.ok) return r.problem;
                      props.onLink({ madeFor: p.madeFor, link: r.value });
                      return undefined;
                    })
                  }
                >
                  Make a new link
                </Button>
              </>
            ) : null}
            {props.canEnd ? (
              <Button
                variant="quiet"
                onClick={() =>
                  act(async () => {
                    const r = await client.endProof(props.workspaceId, p.proofId);
                    if (!r.ok) return r.problem;
                    props.onChanged();
                    return undefined;
                  })
                }
              >
                Stop offering it
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </article>
  );
}

/** The link, shown once, and the file. The link is what says whether it is still true. */
function Give(props: { made: Made; onClose: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [copied, setCopied] = useState(false);
  const { madeFor, link, file } = props.made;
  const address = client.linkAddress(link);
  return (
    <section className="goal" aria-label="The proof is ready">
      <h2 className="goal-title">
        Give {madeFor} the link{file !== undefined ? ' and the file' : ''}
      </h2>
      <p className="goal-from">
        The link is shown only now, and whoever has it can read the proof. It also says what has been paid or disputed since, so they can
        look again before they act.
      </p>
      <p className="sides-link">{address}</p>
      <div className="goal-acts">
        <Button
          variant="primary"
          loading={busy}
          onClick={() =>
            void run(async () => {
              await navigator.clipboard.writeText(address);
              setCopied(true);
            })
          }
        >
          {copied ? 'Copied' : 'Copy the link'}
        </Button>
        {file !== undefined ? (
          <Button variant="secondary" onClick={() => downloadText(file.name, file.html, 'text/html')}>
            Save the file
          </Button>
        ) : null}
        <Button variant="quiet" onClick={props.onClose}>
          Done
        </Button>
      </div>
    </section>
  );
}

const ALL = '*';
function MakeForm(props: {
  workspaceId: string;
  start?: ProofStart;
  onAsk: (ask?: { ledgerId: string; party: string }) => void;
  onClose: () => void;
  onMade: (m: Made) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const ledgers = useLoad(() => client.ledgerChoices(props.workspaceId), [client, props.workspaceId]);
  const choices = loadedValue(ledgers.state) ?? [];
  const [ledger, setLedger] = useState<string | undefined>(props.start?.ledgerId);
  const ledgerId = ledger ?? choices[0]?.ledgerId;
  const lines = useLoad(
    () =>
      ledgerId === undefined
        ? Promise.resolve({ ok: true as const, value: { currency: 'INR', lines: [] } })
        : client.proofChoices(props.workspaceId, ledgerId),
    [client, props.workspaceId, ledgerId],
  );
  const v = loadedValue(lines.state);
  const parties = [...new Set((v?.lines ?? []).map((l) => l.party))];
  const [party, setParty] = useState<string | undefined>(props.start?.party);
  const who = party ?? parties[0] ?? ALL;
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [madeFor, setMadeFor] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const keyOf = (l: { party: string; reference: string }) => `${l.party}\n${l.reference}`;
  const shown = (v?.lines ?? []).filter((l) => who === ALL || l.party.toUpperCase() === who.toUpperCase());
  const picked = shown.filter((l) => !out.has(keyOf(l)));
  const sum = (xs: readonly { outstanding: number }[]) => xs.reduce((n, l) => n + l.outstanding, 0);
  const theirs = picked.filter((l) => THEIRS.includes(l.standing));
  const missing =
    madeFor.trim() === '' ? 'Say who it is for: the file carries the name.' : picked.length === 0 ? 'Choose at least one line.' : undefined;
  return (
    <form
      className="goal goal-set"
      aria-label="Make a proof"
      onSubmit={(e) => {
        e.preventDefault();
        if (missing !== undefined || ledgerId === undefined) return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.makeProof(props.workspaceId, {
            ledgerId,
            madeFor: madeFor.trim(),
            parties: [...new Set(picked.map((l) => l.party))],
            references: picked.map((l) => l.reference),
          });
          if (!r.ok) return setProblem(r.problem);
          props.onMade({ madeFor: madeFor.trim(), link: r.value.link, file: r.value.file });
        });
      }}
    >
      <Field
        label="Who is it for?"
        hint="A bank, an auditor, a lawyer. Their name is in the file, so a copy that turns up elsewhere shows it."
      >
        <TextField value={madeFor} maxLength={160} onChange={(e) => setMadeFor(e.target.value)} />
      </Field>
      <div className="goal-set-row">
        {choices.length > 1 ? (
          <Field label="Ledger">
            <Select
              value={ledgerId ?? ''}
              onChange={(e) => {
                setLedger(e.target.value);
                setParty(undefined);
                setOut(new Set());
              }}
              options={choices.map((l) => ({ value: l.ledgerId, label: l.name }))}
            />
          </Field>
        ) : null}
        <Field label="Company">
          <Select
            value={who}
            onChange={(e) => setParty(e.target.value)}
            options={[
              ...parties.map((p) => ({ value: p, label: p })),
              ...(parties.length !== 1 ? [{ value: ALL, label: parties.length === 0 ? 'Nothing is owed here' : 'Every company' }] : []),
            ]}
          />
        </Field>
      </div>
      {lines.state.phase === 'error' ? <ProblemNotice problem={lines.state.problem} onRetry={lines.reload} /> : null}
      {v === undefined && lines.state.phase === 'loading' ? <Skeleton label="Reading what is on record" rows={3} /> : null}
      {shown.length > 0 ? (
        <ul className="sides-companies proof-lines" aria-label="Lines to put in">
          {shown.map((l) => (
            <li key={keyOf(l)}>
              <Checkbox
                label={who === ALL ? `${l.party}, ${l.reference}` : l.reference}
                checked={!out.has(keyOf(l))}
                onChange={(on) =>
                  setOut((x) => {
                    const next = new Set(x);
                    if (on) next.delete(keyOf(l));
                    else next.add(keyOf(l));
                    return next;
                  })
                }
              />
              <span className="goals-num">{formatMoney(l.outstanding, v!.currency)}</span>
              <StatusPill {...STANDING[l.standing]} />
            </li>
          ))}
        </ul>
      ) : null}
      {picked.length > 0 ? (
        <p className="goal-words">
          {formatMoney(sum(picked), v!.currency)} in all, {theirs.length > 0 ? formatMoney(sum(theirs), v!.currency) : 'none'} of it in
          their own words. What speaks against a line goes in too
          {picked.length < shown.length ? ', and the file says how many of their open lines are left out' : ''}.
        </p>
      ) : null}
      {picked.some((l) => l.standing === 'our_word' || l.standing === 'on_paper') && who !== ALL && ledgerId !== undefined ? (
        <p className="goal-from">
          It weighs more once they confirm.{' '}
          <Button variant="quiet" size="sm" onClick={() => props.onAsk({ ledgerId, party: who })}>
            Ask {who} first
          </Button>
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="primary" loading={busy} disabledReason={missing}>
          Make the proof
        </Button>
        <Button variant="quiet" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
