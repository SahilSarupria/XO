import { useState } from 'react';
import { keptInWords, whenInWords } from '../domain/duty-words';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { AdvisersView, LookView, SeenView } from '../platform/wire-lasting';
import { useGuardedAction } from './actions';
import { Button, ConfirmButton, Disclosure, Field, TextField } from './kit';
import { Offers } from './Offers';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

const many = (n: number, one: string, more: string) => (n === 1 ? `1 ${one}` : `${formatNumber(n)} ${more}`);

/**
 * ADR 0113, 0114 — the firms this business lets in: whose they are, what they see right now, what they suggest, and how to end it. And
 * the other way round: saying that this workspace looks after other businesses.
 */
export function FirmsPanel(props: { workspaceId: string; canManage: boolean; canAnswer: boolean }) {
  const { client } = useSession();
  const got = useLoad(() => client.advisers(props.workspaceId), [client, props.workspaceId]);
  const v = loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at who is let in" rows={3} />
    );
  const live = v.advisers.filter((a) => a.endedAt === null);
  const over = v.advisers.filter((a) => a.endedAt !== null);
  return (
    <div className="goals">
      <p className="goals-lede">
        An accountant, a consultant or anyone who looks after several businesses can offer you their due dates and rules. You take what you
        want, and see what they see.
      </p>
      {live.map((a) => (
        <article key={a.linkId} className="goal" aria-label={a.firm}>
          <div className="goal-top">
            <div>
              <h2 className="goal-title follow-name">{a.firm}</h2>
              <p className="goal-from">
                Let in on {formatDate(a.letInAt)}. You use {many(a.taken, 'suggestion', 'suggestions')} of theirs.
              </p>
            </div>
            {props.canManage ? <EndFirm {...props} linkId={a.linkId} firm={a.firm} onChanged={got.reload} /> : null}
          </div>
          {a.seesNow !== null ? <SeesNow seen={a.seesNow} doesNot={v.doesNotSee} /> : null}
          <Share {...props} linkId={a.linkId} firm={a.firm} book={v} onChanged={got.reload} />
        </article>
      ))}
      <Offers workspaceId={props.workspaceId} canAnswer={props.canAnswer} book={v} onChanged={got.reload} />
      {props.canManage ? <LetIn workspaceId={props.workspaceId} another={live.length > 0} onDone={got.reload} /> : null}
      {over.length > 0 ? (
        <p className="goal-words">
          No longer let in: {over.map((a) => `${a.firm} (${formatDate(a.endedAt!)})`).join(', ')}. What you took from them is still yours.
        </p>
      ) : null}
      {props.canManage ? <LookAfterOthers {...props} /> : null}
    </div>
  );
}

function useAct(onChanged: () => void) {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = (fn: () => Promise<Result<unknown>>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      onChanged();
    });
  return { act, busy, problem };
}

function EndFirm(props: { workspaceId: string; linkId: string; firm: string; onChanged: () => void }) {
  const { client } = useSession();
  const { act, problem } = useAct(props.onChanged);
  return (
    <div>
      <ConfirmButton
        consequence={`${props.firm} sees nothing of this business from now on. You keep what you took from them.`}
        confirmLabel="End it now"
        onConfirm={() => act(() => client.endFirm(props.workspaceId, props.linkId))}
      >
        End it
      </ConfirmButton>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** Word for word what the firm sees, from the same reading that shows it to the firm. */
function SeesNow(props: { seen: SeenView; doesNot: string }) {
  const s = props.seen;
  const due = [...s.late, ...s.soon];
  return (
    <section aria-label="What they see now">
      <h3 className="goals-sub">What they see now</h3>
      <ul className="due-plain">
        {due.map((d) => (
          <li key={`${d.itemId}-${d.period}`}>
            {d.title}: {whenInWords(d.days)}
          </li>
        ))}
        {due.length === 0 ? <li>Nothing of theirs is late or due this week</li> : null}
        <li>{keptInWords(s.kept)}</li>
        <li>
          {s.lessons.inUse === 0 && s.lessons.stopped === 0
            ? 'You use none of their rules'
            : `You use ${many(s.lessons.inUse, 'rule', 'rules')} of theirs${s.lessons.stopped > 0 ? ` and stopped ${formatNumber(s.lessons.stopped)}` : ''}`}
        </li>
        <li>
          {s.waiting === 0 ? 'You have answered all they suggest' : `${many(s.waiting, 'suggestion', 'suggestions')} you have not answered`}
        </li>
      </ul>
      <p className="sides-meta">{props.doesNot}</p>
    </section>
  );
}

/** Rules learned here that could help the firm's other clients, with everything that would leave written out. */
function Share(props: {
  workspaceId: string;
  canAnswer: boolean;
  linkId: string;
  firm: string;
  book: AdvisersView;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const [sent, setSent] = useState<readonly string[]>([]);
  const { act, busy, problem } = useAct(props.onChanged);
  const rules = props.book.couldSend;
  if (rules.length === 0) return null;
  const free = rules.filter((r) => r.keeps.length === 0);
  const stay = rules.length - free.length;
  return (
    <Disclosure summary={`Rules you could share with ${props.firm}`}>
      <p className="goal-words">
        A rule of yours may help their other clients. Only the words under it leave, and how many of your answers it covered. {props.firm}{' '}
        is told it came from you, and nobody else is.
      </p>
      <ul className="goal-holds">
        {free.map((r) => (
          <li key={r.ruleId}>
            <div className="goal-hold-text">
              <p className="goal-hold-what">
                <strong>{r.inWords}</strong>
              </p>
              <p className="goal-hold-why">What leaves: {r.texts.map((t) => `“${t}”`).join(', ')}.</p>
            </div>
            {props.canAnswer ? (
              sent.includes(r.ruleId) ? (
                <p className="sides-meta">Sent</p>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busy}
                  onClick={() =>
                    act(async () => {
                      const x = await client.sendLesson(props.workspaceId, props.linkId, r.ruleId);
                      if (x.ok) setSent((s) => [...s, r.ruleId]);
                      return x;
                    })
                  }
                >
                  Send it
                </Button>
              )
            ) : null}
          </li>
        ))}
      </ul>
      {stay > 0 ? (
        <p className="goal-words">
          {many(stay, 'rule stays', 'rules stay')} here, because the words may name somebody you deal with or hold a number of yours. For
          example: {rules.find((r) => r.keeps.length > 0)!.keeps[0]}.
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </Disclosure>
  );
}

function LetIn(props: { workspaceId: string; another: boolean; onDone: () => void }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const [code, setCode] = useState('');
  const [look, setLook] = useState<LookView | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  if (look !== undefined)
    return (
      <section className="goal goal-set" aria-label={`Let ${look.firm} in`}>
        <h2 className="goal-title follow-name">Let {look.firm} in?</h2>
        <p className="goal-words">
          They call you {look.callsYou}, and offer {many(look.dueDates, 'due date', 'due dates')} and {many(look.lessons, 'rule', 'rules')}.
          Letting them in takes none of it: you choose each one.
        </p>
        <div>
          <h3 className="goals-sub">They will see</h3>
          <ul className="due-plain">
            {look.sees.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          <p className="goal-words">{look.doesNotSee}</p>
        </div>
        {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        <div className="goal-acts">
          <Button
            variant="primary"
            loading={busy}
            onClick={() =>
              void run(async () => {
                setProblem(undefined);
                const r = await client.letFirmIn(props.workspaceId, code.trim());
                if (!r.ok) return setProblem(r.problem);
                setLook(undefined);
                setCode('');
                props.onDone();
              })
            }
          >
            Let them in
          </Button>
          <Button variant="quiet" onClick={() => setLook(undefined)}>
            Do not
          </Button>
        </div>
      </section>
    );
  return (
    <form
      className="goal goal-set"
      aria-label="Enter a code"
      onSubmit={(e) => {
        e.preventDefault();
        if (code.trim() === '') return;
        void run(async () => {
          setProblem(undefined);
          const r = await client.lookAtCode(props.workspaceId, code.trim());
          if (!r.ok) return setProblem(r.problem);
          setLook(r.value);
        });
      }}
    >
      <Field
        label={props.another ? 'Code from another firm' : 'Code from the firm'}
        hint="They make it in their XO and send it to you. You see what they would see before anything happens."
      >
        <TextField value={code} autoComplete="off" spellCheck={false} onChange={(e) => setCode(e.target.value)} />
      </Field>
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="goal-acts">
        <Button type="submit" variant="secondary" loading={busy} disabledReason={code.trim() === '' ? 'Enter the code.' : undefined}>
          See whose it is
        </Button>
      </div>
    </form>
  );
}

function LookAfterOthers(props: { workspaceId: string }) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const here = useLoad(() => client.practiceHere(props.workspaceId), [client, props.workspaceId]);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const is = loadedValue(here.state);
  if (is === undefined) return null;
  return (
    <section className="goal goal-set" aria-label="Looking after other businesses">
      <h2 className="goal-title follow-name">Do you look after other businesses?</h2>
      {is.firm !== null ? (
        <p className="goal-words">Yes, as {is.firm}. Your clients are under Goals, in Clients.</p>
      ) : (
        <form
          className="goal-hand"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() === '') return;
            void run(async () => {
              setProblem(undefined);
              const r = await client.startPractice(props.workspaceId, name.trim());
              if (!r.ok) return setProblem(r.problem);
              here.reload();
            });
          }}
        >
          <Field label="Your firm’s name, as clients know it">
            <TextField value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button type="submit" variant="secondary" loading={busy} disabledReason={name.trim() === '' ? 'Enter the name.' : undefined}>
            Start a list of clients
          </Button>
        </form>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}
