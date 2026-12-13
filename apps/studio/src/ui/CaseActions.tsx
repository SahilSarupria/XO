/**
 * A person's decisions on a follow-up case (ADR 0071): resolve it, escalate it, link a reply XO did not link by itself, report a
 * chaser that went to the wrong person or said the wrong thing, and settle a chaser whose send is in doubt. Every decision is the
 * person's, recorded with their name and why; nothing here sends anything.
 */
import { useState } from 'react';
import type { ApiProblem } from '../platform/client';
import type { CaseView } from '../platform/wire-ledgers';
import { Field, Select, TextArea, TextField } from './kit';
import { Button, ProblemNotice, formatWhen, loadedValue, useLoad } from './primitives';
import { useSession } from './session';

const INTENTS: readonly { value: string; label: string }[] = [
  { value: 'paid', label: 'They say it is paid' },
  { value: 'will_pay', label: 'They will pay by a date' },
  { value: 'dispute', label: 'They dispute it' },
  { value: 'needs_document', label: 'They ask for a document' },
  { value: 'acknowledged', label: 'They acknowledged it' },
  { value: 'unclear', label: 'Not clear' },
];
export const INTENT_WORDS: Readonly<Record<string, string>> = Object.fromEntries(INTENTS.map((i) => [i.value, i.label]));

/** An email the person can link as a reply: a source that is a message, or a file named as one. */
export const isEmail = (s: { mediaType: string; originalFilename: string }) =>
  s.mediaType === 'message/rfc822' || /\.(eml|msg)$/i.test(s.originalFilename);

type Form = 'resolve' | 'escalate' | 'reply' | 'wrong' | undefined;

export function CaseActions(props: {
  workspaceId: string;
  ledgerId: string;
  c: CaseView;
  /** Who the follow-up policy escalates to, when it says. */
  escalateTo?: string | undefined;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const c = props.c;
  const [form, setForm] = useState<Form>(undefined);
  const [why, setWhy] = useState('');
  const [to, setTo] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [intent, setIntent] = useState('paid');
  const [promised, setPromised] = useState('');
  const [draftId, setDraftId] = useState(c.done?.[0]?.draftId ?? '');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [done, setDone] = useState<string | undefined>(undefined);
  const open = (f: Form) => {
    setForm((prev) => (prev === f ? undefined : f));
    setWhy('');
    setProblem(undefined);
    setDone(undefined);
  };
  const run = async (key: string, f: () => Promise<{ ok: true } | { ok: false; problem: ApiProblem }>, said: string) => {
    setBusy(key);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setForm(undefined);
    setDone(said);
    props.onChanged();
  };
  const ws = props.workspaceId;
  const lid = props.ledgerId;
  const party = c.party;
  return (
    <div className="case-actions">
      {(c.inDoubt ?? []).length > 0 ? <InDoubt {...props} /> : null}
      <div className="row" role="group" aria-label={`Decide on ${party}`}>
        <Button variant="quiet" aria-expanded={form === 'resolve'} onClick={() => open('resolve')}>
          Resolve
        </Button>
        {c.status !== 'escalated' ? (
          <Button variant="quiet" aria-expanded={form === 'escalate'} onClick={() => open('escalate')}>
            Escalate
          </Button>
        ) : null}
        <Button variant="quiet" aria-expanded={form === 'reply'} onClick={() => open('reply')}>
          Link a reply
        </Button>
        {(c.done ?? []).length > 0 ? (
          <Button variant="quiet" aria-expanded={form === 'wrong'} onClick={() => open('wrong')}>
            Report a wrong email
          </Button>
        ) : null}
      </div>
      {form === 'resolve' ? (
        <form
          className="stack"
          aria-label={`Resolve the case for ${party}`}
          onSubmit={(e) => {
            e.preventDefault();
            void run('resolve', () => client.decideCase(ws, lid, c.caseId, { kind: 'resolve', why: why.trim() }), 'Resolved.');
          }}
        >
          <Field
            label="Why it is resolved"
            hint="Kept with the case: “paid by cheque, banked on the 4th”, “written off with the CFO’s approval”."
          >
            <TextArea value={why} maxLength={500} rows={2} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          <div className="row">
            <Button type="submit" variant="primary" pending={busy === 'resolve'} disabled={why.trim() === ''}>
              Resolve it
            </Button>
          </div>
        </form>
      ) : null}
      {form === 'escalate' ? (
        <form
          className="stack"
          aria-label={`Escalate the case for ${party}`}
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'escalate',
              () =>
                client.decideCase(ws, lid, c.caseId, {
                  kind: 'escalate',
                  ...(to.trim() !== '' ? { to: to.trim() } : {}),
                  ...(why.trim() !== '' ? { why: why.trim() } : {}),
                }),
              'Escalated.',
            );
          }}
        >
          <Field
            label="To whom"
            optional
            hint={props.escalateTo !== undefined ? `Left empty: ${props.escalateTo}.` : 'Left empty: a person.'}
          >
            <TextField value={to} maxLength={120} onChange={(e) => setTo(e.target.value)} placeholder={props.escalateTo ?? ''} />
          </Field>
          <Field label="Why" optional>
            <TextArea value={why} maxLength={500} rows={2} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          <div className="row">
            <Button type="submit" variant="primary" pending={busy === 'escalate'}>
              Escalate it
            </Button>
          </div>
        </form>
      ) : null}
      {form === 'reply' ? (
        <LinkReply
          workspaceId={ws}
          party={party}
          sourceId={sourceId}
          intent={intent}
          promised={promised}
          busy={busy === 'reply'}
          onSource={setSourceId}
          onIntent={setIntent}
          onPromised={setPromised}
          onSubmit={(chosen) =>
            void run(
              'reply',
              () =>
                client.decideCase(ws, lid, c.caseId, {
                  kind: 'link_reply',
                  sourceId: chosen,
                  intent,
                  ...(intent === 'will_pay' && promised !== '' ? { promisedDate: promised } : {}),
                }),
              'Reply linked.',
            )
          }
        />
      ) : null}
      {form === 'wrong' ? (
        <form
          className="stack"
          aria-label={`Report a wrong email to ${party}`}
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              'wrong',
              () => client.decideCase(ws, lid, c.caseId, { kind: 'report_wrong_email', draftId, why: why.trim() }),
              'Reported. XO keeps it with the case, and it counts against sending.',
            );
          }}
        >
          <Field label="Which email">
            <Select
              value={draftId}
              onChange={(e) => setDraftId(e.target.value)}
              options={(c.done ?? []).map((d) => ({ value: d.draftId, label: `${d.subject} — to ${d.to.join(', ')}` }))}
            />
          </Field>
          <Field label="What was wrong" hint="The recipient, an amount, or the party.">
            <TextArea value={why} maxLength={500} rows={2} onChange={(e) => setWhy(e.target.value)} />
          </Field>
          <p className="desk-note">
            Only a chaser that was sent can be reported. If it was refused before sending, nothing went out and there is nothing to report.
          </p>
          <div className="row">
            <Button type="submit" variant="danger" pending={busy === 'wrong'} disabled={why.trim() === '' || draftId === ''}>
              Report it
            </Button>
          </div>
        </form>
      ) : null}
      {done !== undefined ? (
        <p role="status" className="desk-note">
          {done}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

function LinkReply(props: {
  workspaceId: string;
  party: string;
  sourceId: string;
  intent: string;
  promised: string;
  busy: boolean;
  onSource: (id: string) => void;
  onIntent: (i: string) => void;
  onPromised: (d: string) => void;
  onSubmit: (sourceId: string) => void;
}) {
  const { client } = useSession();
  const sources = useLoad(() => client.listSources(props.workspaceId), [props.workspaceId]);
  const emails = (loadedValue(sources.state) ?? [])
    .filter(isEmail)
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const chosen = props.sourceId !== '' ? props.sourceId : (emails[0]?.sourceId ?? '');
  return (
    <form
      className="stack"
      aria-label={`Link a reply from ${props.party}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (chosen !== '') props.onSubmit(chosen);
      }}
    >
      {sources.state.phase === 'error' ? <ProblemNotice problem={sources.state.problem} onRetry={sources.reload} /> : null}
      {sources.state.phase === 'ready' && emails.length === 0 ? (
        <p className="desk-note">No email has been added to this workspace. Add the reply under Documents, then link it here.</p>
      ) : null}
      {emails.length > 0 ? (
        <>
          <Field label="The reply">
            <Select
              value={chosen}
              onChange={(e) => props.onSource(e.target.value)}
              options={emails.map((s) => ({ value: s.sourceId, label: `${s.originalFilename} (${formatWhen(s.createdAt)})` }))}
            />
          </Field>
          <Field label="What it says">
            <Select value={props.intent} onChange={(e) => props.onIntent(e.target.value)} options={INTENTS} />
          </Field>
          {props.intent === 'will_pay' ? (
            <Field label="By when" optional hint="The date they promised; the case waits until then.">
              <TextField type="date" value={props.promised} onChange={(e) => props.onPromised(e.target.value)} />
            </Field>
          ) : null}
          <div className="row">
            <Button type="submit" variant="primary" pending={props.busy} disabled={chosen === ''}>
              Link it
            </Button>
          </div>
        </>
      ) : null}
    </form>
  );
}

/** A chaser whose send started and did not say how it ended: XO never sends it again by itself; a person looks in the Sent folder. */
function InDoubt(props: { workspaceId: string; ledgerId: string; c: CaseView; onChanged: () => void }) {
  const { client } = useSession();
  const [messageId, setMessageId] = useState('');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [found, setFound] = useState<string | undefined>(undefined);
  const settle = async (key: string, f: () => Promise<{ ok: true } | { ok: false; problem: ApiProblem }>) => {
    setBusy(key);
    setProblem(undefined);
    const r = await f();
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setFound(undefined);
    props.onChanged();
  };
  const valid = /^<[^<>\s]{3,300}>$/.test(messageId.trim());
  return (
    <div className="stack" role="group" aria-label={`A chaser to ${props.c.party} may not have gone out`}>
      {(props.c.inDoubt ?? []).map((draftId) => (
        <div key={draftId} className="stack">
          <p className="desk-need-why">
            XO could not tell whether a chaser to {props.c.party} went out. It will not send it again by itself: look in the Sent folder.
          </p>
          <div className="row">
            <Button
              variant="quiet"
              pending={busy === `${draftId}:not`}
              onClick={() =>
                void settle(`${draftId}:not`, () => client.chaserNotSent(props.workspaceId, props.ledgerId, props.c.caseId, draftId))
              }
            >
              It was not sent
            </Button>
            <Button variant="quiet" aria-expanded={found === draftId} onClick={() => setFound(found === draftId ? undefined : draftId)}>
              It was sent
            </Button>
          </div>
          {found === draftId ? (
            <form
              className="stack"
              aria-label="Record it as sent"
              onSubmit={(e) => {
                e.preventDefault();
                void settle(`${draftId}:sent`, () =>
                  client.chaserSent(props.workspaceId, props.ledgerId, props.c.caseId, draftId, messageId.trim()),
                );
              }}
            >
              <Field
                label="Its Message-ID"
                hint="In the sent email’s headers (“Show original” or “View source”), with its angle brackets. Replies are linked to the case through it."
                error={messageId.trim() !== '' && !valid ? 'A Message-ID looks like <abc123@mail.example.com>.' : undefined}
              >
                <TextField value={messageId} maxLength={302} onChange={(e) => setMessageId(e.target.value)} autoComplete="off" />
              </Field>
              <div className="row">
                <Button type="submit" variant="primary" pending={busy === `${draftId}:sent`} disabled={!valid}>
                  Record it as sent
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ))}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** Resolved cases, each with why, and a way to reopen one with why. */
export function ResolvedCases(props: {
  workspaceId: string;
  ledgerId: string;
  cases: readonly CaseView[];
  money: (n: number) => string;
  onChanged: () => void;
}) {
  const { client } = useSession();
  const [reopening, setReopening] = useState<string | undefined>(undefined);
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  if (props.cases.length === 0) return null;
  return (
    <ul className="desk-needs" aria-label="Resolved cases">
      {props.cases.map((c) => (
        <li key={c.caseId} className="desk-need">
          <span className="desk-need-mark" data-tone="agree" aria-hidden="true" />
          <div className="desk-case-head">
            <strong>{c.party}</strong>
            <span className="desk-case-amount">{props.money(c.outstanding)}</span>
          </div>
          <span className="desk-need-why">{c.next}</span>
          <span className="desk-need-next">
            <Button
              variant="quiet"
              aria-expanded={reopening === c.caseId}
              onClick={() => {
                setReopening(reopening === c.caseId ? undefined : c.caseId);
                setWhy('');
                setProblem(undefined);
              }}
            >
              Reopen
            </Button>
          </span>
          {reopening === c.caseId ? (
            <form
              className="stack"
              aria-label={`Reopen the case for ${c.party}`}
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                setProblem(undefined);
                void client.decideCase(props.workspaceId, props.ledgerId, c.caseId, { kind: 'reopen', why: why.trim() }).then((r) => {
                  setBusy(false);
                  if (!r.ok) return setProblem(r.problem);
                  setReopening(undefined);
                  props.onChanged();
                });
              }}
            >
              <Field label="Why it is open again">
                <TextArea value={why} maxLength={500} rows={2} onChange={(e) => setWhy(e.target.value)} />
              </Field>
              <div className="row">
                <Button type="submit" variant="primary" pending={busy} disabled={why.trim() === ''}>
                  Reopen it
                </Button>
              </div>
              {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
            </form>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Reads emails a person names and links each that answers a follow-up to its case. */
export function FindReplies(props: { workspaceId: string; ledgerId: string; onChanged: () => void }) {
  const { client } = useSession();
  const sources = useLoad(() => client.listSources(props.workspaceId), [props.workspaceId]);
  const emails = (loadedValue(sources.state) ?? []).filter(isEmail);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  const [said, setSaid] = useState<string | undefined>(undefined);
  const all = chosen.size === emails.length && emails.length > 0;
  return (
    <div className="stack">
      <p className="desk-note">
        XO links replies by itself when it runs. Choose emails here to look again now: each that quotes a case’s token or answers a chaser’s
        thread is linked to its case, and what it says is read.
      </p>
      {sources.state.phase === 'error' ? <ProblemNotice problem={sources.state.problem} onRetry={sources.reload} /> : null}
      {sources.state.phase === 'ready' && emails.length === 0 ? (
        <p className="desk-note">No email has been added to this workspace.</p>
      ) : null}
      {emails.length > 0 ? (
        <fieldset className="stack">
          <legend className="small">Emails</legend>
          <label className="small">
            <input
              type="checkbox"
              checked={all}
              onChange={() => setChosen(all ? new Set() : new Set(emails.slice(0, 500).map((e) => e.sourceId)))}
            />{' '}
            All {emails.length > 500 ? '(the first 500)' : ''}
          </label>
          {emails.slice(0, 500).map((e) => (
            <label key={e.sourceId} className="small">
              <input
                type="checkbox"
                checked={chosen.has(e.sourceId)}
                onChange={() =>
                  setChosen((prev) => {
                    const next = new Set(prev);
                    if (next.has(e.sourceId)) next.delete(e.sourceId);
                    else next.add(e.sourceId);
                    return next;
                  })
                }
              />{' '}
              {e.originalFilename} <span className="muted">({formatWhen(e.createdAt)})</span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {emails.length > 0 ? (
        <div className="row">
          <Button
            pending={busy}
            disabled={chosen.size === 0}
            onClick={() => {
              setBusy(true);
              setProblem(undefined);
              setSaid(undefined);
              void client.linkReplies(props.workspaceId, props.ledgerId, [...chosen]).then((r) => {
                setBusy(false);
                if (!r.ok) return setProblem(r.problem);
                setSaid(
                  `${r.value.linked === 1 ? '1 reply linked' : `${r.value.linked} replies linked`}${r.value.unlinked > 0 ? `; ${r.value.unlinked} matched no case` : ''}${r.value.notEmail > 0 ? `; ${r.value.notEmail} not an email` : ''}.`,
                );
                setChosen(new Set());
                props.onChanged();
              });
            }}
          >
            Look for replies in {chosen.size === 1 ? '1 email' : `${chosen.size} emails`}
          </Button>
        </div>
      ) : null}
      {said !== undefined ? (
        <p role="status" className="desk-note">
          {said}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
