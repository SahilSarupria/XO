import { useState } from 'react';
import { formatDateTime, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { ByMailView } from '../platform/wire-finished';
import { useGuardedAction } from './actions';
import { Banner, Button, Checkbox, ConfirmButton, Disclosure, Field, Select, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0129 — XO by email: an address of the business's own that its people write and forward to. Whoever manages the workspace sets it up;
 * everybody sees where to write, what XO does with it, and their own messages it did not act on.
 */
const KIND: Readonly<Record<string, string>> = {
  help: 'You asked what it can do',
  needs_me: 'You asked what waits for you',
  work: 'You asked what XO does here',
  start: 'You asked it to start something',
  status: 'You asked how something is doing',
  remember: 'You asked it to remember something',
  compare: 'You asked it to compare a result',
  keep: 'You sent a document to keep',
  files: 'You sent files',
  question: 'You asked a question',
};
const WHY: Readonly<Record<string, string>> = {
  not_checked: 'Your mail provider did not vouch for it, so XO was not sure it was you',
  too_many: 'It came after the most XO answers in a day',
  stopped: 'XO was paused',
  may_not: 'You may not do that here',
  not_sent: 'The answer could not be sent',
  interrupted: 'XO was stopped while it worked on it',
};
export function ByMailPanel(props: { workspaceId: string; onConnect?: (() => void) | undefined }) {
  const { client } = useSession();
  const got = useLoad(() => client.byMail(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<ByMailView | undefined>();
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const v = now ?? loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at the address" rows={3} />
    );
  const act = (fn: () => Promise<Result<ByMailView>>) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      setNow(r.value);
    });
  const each = { ...props, of: v, act, busy };
  const mine = v.mine.filter((m) => m.state !== 'answered' && m.state !== 'taken');
  return (
    <div className="goals">
      <p className="goals-lede">
        Write to XO as you would to a colleague, or forward it something. It answers only people of this workspace, from your records, with
        what each may see. Nothing is approved by email.
      </p>
      {v.cannotBe !== null ? (
        <Banner tone="info" title="Not here">
          This XO keeps everything on its own machines, so nothing in it is sent by email.
        </Banner>
      ) : v.state === 'none' ? (
        v.manages ? (
          <SetUp {...each} />
        ) : (
          <Banner tone="info" title="It is not set up">
            Whoever manages this workspace can give XO an address.
          </Banner>
        )
      ) : v.state === 'first_message' ? (
        <First {...each} onLook={() => act(() => client.byMail(props.workspaceId))} />
      ) : (
        <Address {...each} />
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {mine.length > 0 ? (
        <section className="goal" aria-label="Messages of yours it did not answer">
          <h2 className="goal-title follow-name">Messages of yours it did not answer</h2>
          <ul className="goal-holds">
            {mine.map((m) => (
              <li key={m.key}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">{m.kind !== null ? (KIND[m.kind] ?? 'You wrote to it') : 'A message in your name'}</p>
                  <p className="goal-hold-why">
                    {formatDateTime(m.at)}. {m.why !== null ? (WHY[m.why] ?? 'XO did not act on it') : 'XO did not act on it'}
                  </p>
                </div>
                {m.why === 'not_checked' && v.state === 'on' ? (
                  <ConfirmButton
                    variant="secondary"
                    size="sm"
                    consequence="XO acts on this one message as if you had asked it here. Say so only if you wrote it."
                    confirmLabel="I wrote it"
                    onConfirm={() => act(() => client.mailWasMine(props.workspaceId, m.key))}
                  >
                    That was me
                  </ConfirmButton>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
interface Each {
  readonly workspaceId: string;
  readonly onConnect?: (() => void) | undefined;
  readonly of: ByMailView;
  readonly act: (fn: () => Promise<Result<ByMailView>>) => void;
  readonly busy: boolean;
}
function SetUp(props: Each) {
  const { client } = useSession();
  const v = props.of;
  const [box, setBox] = useState(v.mailboxes[0]?.connectionId ?? '');
  const [account, setAccount] = useState(v.accounts[0]?.credentialId ?? '');
  const [address, setAddress] = useState('');
  const [only, setOnly] = useState(false);
  const own = v.mailboxes.find((m) => m.connectionId === box)?.address.toLowerCase() === address.trim().toLowerCase() && address !== '';
  if (v.mailboxes.length === 0 || v.accounts.length === 0)
    return (
      <Banner tone="info" title="It needs your mail first">
        {v.mailboxes.length === 0 && v.accounts.length === 0
          ? 'Connect the mailbox its address lands in, and an account it may answer from.'
          : v.mailboxes.length === 0
            ? 'Connect the mailbox its address lands in.'
            : 'Connect an account it may answer from.'}
        {props.onConnect !== undefined ? (
          <span className="goal-acts">
            <Button variant="secondary" size="sm" onClick={props.onConnect}>
              Open connections
            </Button>
          </span>
        ) : null}
      </Banner>
    );
  return (
    <section className="goal goal-set" aria-label="Give XO an address">
      <h2 className="goal-title follow-name">Give XO an address</h2>
      <Field label="The mailbox it lands in">
        <Select
          value={box}
          onChange={(e) => setBox(e.target.value)}
          options={v.mailboxes.map((m) => ({ value: m.connectionId, label: m.address }))}
        />
      </Field>
      <Field
        label="The address people write to"
        hint="One of your own that lands there, for example xo@yourbusiness.com or office+xo@yourbusiness.com."
      >
        <TextField type="email" value={address} onChange={(e) => setAddress(e.target.value)} />
      </Field>
      {own ? (
        <Checkbox
          label="This mailbox is only for XO"
          hint="Otherwise XO would answer what your people write to each other there. Then use another address."
          checked={only}
          onChange={setOnly}
        />
      ) : null}
      <Field label="It answers from">
        <Select
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          options={v.accounts.map((a) => ({ value: a.credentialId, label: a.label }))}
        />
      </Field>
      <div className="goal-acts">
        <Button
          variant="primary"
          loading={props.busy}
          disabledReason={
            address.trim() === ''
              ? 'Write the address first.'
              : own && !only
                ? 'Use an address of its own, or say that the mailbox is only for XO.'
                : undefined
          }
          onClick={() =>
            props.act(() =>
              client.setUpByMail(props.workspaceId, {
                connectionId: box,
                address: address.trim(),
                credentialId: account,
                ...(own ? { onlyForXo: only } : {}),
              }),
            )
          }
        >
          Use this address
        </Button>
      </div>
      {v.myAddress === null ? (
        <p className="sides-meta">Your own account here has no checked email address yet, which XO needs to know your messages.</p>
      ) : null}
    </section>
  );
}
/** One message from the person who sets it up shows XO how their provider marks a sender it checked. */
function First(props: Each & { onLook: () => void }) {
  const { client } = useSession();
  const v = props.of;
  const [copied, setCopied] = useState(false);
  const { run } = useGuardedAction();
  return (
    <section className="goal goal-set" aria-label="Send it a first message">
      <h2 className="goal-title follow-name">Send it a first message</h2>
      <p className="goal-words">
        So that nobody can write in your name, XO first has to see how your mail provider marks a sender it has checked.
      </p>
      {v.manages ? (
        <>
          <ol className="tm-steps">
            <li>
              From {v.myAddress ?? 'your own address'}, write to <strong>{v.address}</strong>.
            </li>
            <li>
              Put <strong className="mv-code">{v.code}</strong> in the subject.
            </li>
            <li>XO sees it within about {formatNumber(v.every)} minutes, and is on from then.</li>
          </ol>
          {v.refused !== null ? (
            <Banner tone="attention" title="The first message was not enough">
              It came on {formatDateTime(v.refused.at)}, but nothing on it shows that your provider checked who sent it. Ask whoever looks
              after your mail to set up DKIM or SPF for your domain, then send it again.
            </Banner>
          ) : null}
          <div className="goal-acts">
            <Button
              variant="primary"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(v.code ?? '').then(
                    () => setCopied(true),
                    () => undefined,
                  );
                })
              }
            >
              {copied ? 'Copied' : 'Copy the code'}
            </Button>
            <Button variant="secondary" loading={props.busy} onClick={props.onLook}>
              Has it come?
            </Button>
            <Button variant="quiet" onClick={() => props.act(() => client.endByMail(props.workspaceId))}>
              Start again
            </Button>
          </div>
        </>
      ) : (
        <p className="goal-words">Whoever manages this workspace is setting it up.</p>
      )}
    </section>
  );
}
function Address(props: Each) {
  const { client } = useSession();
  const v = props.of;
  const [copied, setCopied] = useState(false);
  const { run } = useGuardedAction();
  const on = v.state === 'on';
  return (
    <>
      <section className="goal goal-set" aria-label="Its address">
        <h2 className="goal-title follow-name">{on ? 'Write to it here' : 'It is switched off'}</h2>
        <p className="sides-link">{v.address}</p>
        {v.gone ? (
          <Banner tone="attention" title="Its mailbox is not connected any more">
            XO sees nothing that is written there until the mailbox is connected again.
          </Banner>
        ) : null}
        <div className="goal-acts">
          {on ? (
            <Button
              variant="primary"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(v.address ?? '').then(
                    () => setCopied(true),
                    () => undefined,
                  );
                })
              }
            >
              {copied ? 'Copied' : 'Copy the address'}
            </Button>
          ) : v.manages ? (
            <Button
              variant="primary"
              loading={props.busy}
              onClick={() => props.act(() => client.switchByMail(props.workspaceId, { on: true, start: v.start }))}
            >
              Switch it on
            </Button>
          ) : null}
        </div>
        <p className="goal-words">
          {v.myAddress !== null
            ? `Write from ${v.myAddress}: that is the address XO knows you by, and the only one it answers you at.`
            : 'Your account here has no checked email address, so XO does not know your messages.'}
        </p>
        <Disclosure summary="What you can write">
          <ul className="due-plain">
            <li>A question, in your own words. It answers from your records and says where each answer is from.</li>
            <li>“What needs me”, or “What do you do”</li>
            {v.start ? <li>“Start” and the name of a workflow</li> : null}
            <li>“Remember that” and what the team should know. A person accepts it here first.</li>
            <li>“Compare”, with a result you got elsewhere attached. XO holds it against its own.</li>
            <li>“Keep this”, with a finished document attached. XO looks after its figures.</li>
          </ul>
          <p className="sides-meta">
            It looks about every {formatNumber(v.every)} minutes. These words are in English; a question can be in any language your model
            reads.
          </p>
        </Disclosure>
        {on && v.thisMonth > 0 ? (
          <p className="sides-meta">
            It answered {v.thisMonth === 1 ? 'one message' : `${formatNumber(v.thisMonth)} messages`} from{' '}
            {v.people === 1 ? 'one person' : `${formatNumber(v.people)} people`} this month.
          </p>
        ) : null}
      </section>
      {v.manages ? (
        <section className="goal" aria-label="What is allowed">
          <h2 className="goal-title follow-name">What is allowed</h2>
          <Checkbox
            label="People may start workflows by email"
            hint="Only those who may start them here. What needs an approval still waits here."
            checked={v.start}
            onChange={(start) => props.act(() => client.switchByMail(props.workspaceId, { on, start }))}
          />
          <div className="goal-acts">
            {on ? (
              <ConfirmButton
                variant="quiet"
                consequence="XO answers nothing that is written to it, and does not catch up on it later."
                confirmLabel="Switch it off"
                onConfirm={() => props.act(() => client.switchByMail(props.workspaceId, { on: false, start: v.start }))}
              >
                Switch it off
              </ConfirmButton>
            ) : null}
            <ConfirmButton
              variant="quiet"
              consequence="XO forgets this address. What was written to it stays in your mailbox."
              confirmLabel="Take it away"
              onConfirm={() => props.act(() => client.endByMail(props.workspaceId))}
            >
              Use another address
            </ConfirmButton>
          </div>
        </section>
      ) : null}
    </>
  );
}
