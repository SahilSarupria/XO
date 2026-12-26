import { useState } from 'react';
import { formatDate, formatNumber } from '../domain/locale';
import type { ApiProblem, Result } from '../platform/client';
import type { InsideView } from '../platform/wire-memory';
import { useGuardedAction } from './actions';
import { calledInWords } from './CompanyNote';
import { Banner, Button, Checkbox, ConfirmButton, Disclosure, Field, TextField } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * ADR 0123 — XO in the assistant each person already uses. One address for everybody; each signs in from their own, as themselves. The
 * page also says what stays when somebody changes assistants, because that is why it is kept here.
 */
const DOES: Readonly<Record<string, string>> = {
  search_company_knowledge: 'Look up what the company has written down, with its source',
  how_we_do_it: 'Work the way you do it here',
  what_needs_me: 'Tell you what waits for you',
  list_workflows: 'List the work XO runs',
  workflow_status: 'Say how that work is doing',
  start_workflow: 'Start a workflow when you ask it to',
  remember_for_the_team: 'Suggest a line for the team’s memory, which a person accepts here',
};
export const whatItCan = (can: InsideView['can']): readonly string[] => can.map((c) => DOES[c.name] ?? c.title);

export function AssistantPanel(props: { workspaceId: string }) {
  const { client } = useSession();
  const got = useLoad(() => client.inside(props.workspaceId), [client, props.workspaceId]);
  const [now, setNow] = useState<InsideView | undefined>();
  const v = now ?? loadedValue(got.state);
  if (v === undefined)
    return got.state.phase === 'error' ? (
      <ProblemNotice problem={got.state.problem} onRetry={got.reload} />
    ) : (
      <Skeleton label="Looking at your assistants" rows={3} />
    );
  return (
    <div className="goals">
      <p className="goals-lede">
        Use XO from Claude, ChatGPT or another assistant. Each person signs in as themselves, and it can do only what they may do. Approvals
        stay here.
      </p>
      {v.on ? <On {...props} view={v} onChanged={setNow} /> : <Off {...props} view={v} onChanged={setNow} />}
      <Stays view={v} />
    </div>
  );
}

interface Shared {
  readonly workspaceId: string;
  readonly view: InsideView;
  readonly onChanged: (v: InsideView) => void;
}
function useAct(onChanged: (v: InsideView) => void) {
  const { run, busy } = useGuardedAction();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const act = (fn: () => Promise<Result<InsideView>>, then?: () => void) =>
    void run(async () => {
      setProblem(undefined);
      const r = await fn();
      if (!r.ok) return setProblem(r.problem);
      onChanged(r.value);
      then?.();
    });
  return { act, busy, problem };
}

function Off(props: Shared) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const v = props.view;
  if (v.cannotBe === 'stays_here')
    return (
      <Banner tone="info" title="Not here">
        This XO keeps everything on its own machines, so nothing in it is given to an outside assistant.
      </Banner>
    );
  if (v.cannotBe === 'no_address')
    return (
      <Banner tone="info" title="It needs an address first">
        An assistant reaches XO over the internet. Whoever runs this XO sets its public address (XO_PUBLIC_BASE_URL), then it can be
        switched on here.
      </Banner>
    );
  return (
    <section className="goal" aria-label="Switched off">
      <h2 className="goal-title follow-name">It is switched off</h2>
      <p className="goal-words">
        {v.manages
          ? 'Switched on, what a person looks up here goes to the maker of the assistant they use, under the terms you have with that maker.'
          : 'Whoever manages this workspace can switch it on.'}
      </p>
      {v.manages ? (
        <div className="goal-acts">
          <Button variant="primary" loading={busy} onClick={() => act(() => client.setInside(props.workspaceId, { on: true }))}>
            Switch it on
          </Button>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </section>
  );
}

function On(props: Shared) {
  const { client } = useSession();
  const { act, busy, problem } = useAct(props.onChanged);
  const { run } = useGuardedAction();
  const [copied, setCopied] = useState(false);
  const [host, setHost] = useState('');
  const v = props.view;
  const copy = () =>
    void run(async () => {
      await navigator.clipboard.writeText(v.address ?? '').then(
        () => setCopied(true),
        () => undefined,
      );
    });
  return (
    <>
      <section className="goal goal-set" aria-label="Add it to your assistant">
        <h2 className="goal-title follow-name">Add it to your assistant</h2>
        <p className="sides-link">{v.address}</p>
        <div className="goal-acts">
          <Button variant={v.links.length === 0 ? 'primary' : 'secondary'} onClick={copy}>
            {copied ? 'Copied' : 'Copy the address'}
          </Button>
        </div>
        <Disclosure summary="Where to put it">
          <ol className="tm-steps">
            <li>Claude: in the connector settings, add a custom connector with this address, then press Connect.</li>
            <li>In a Claude Team or Enterprise plan the owner adds it once. Then each person presses Connect.</li>
            <li>ChatGPT and others: add it as a connector or app that signs in.</li>
            <li>It sends you here to sign in and say yes.</li>
          </ol>
        </Disclosure>
        <Disclosure summary="What it can do for you">
          <ul className="due-plain">
            {whatItCan(v.can).map((t) => (
              <li key={t}>{t}</li>
            ))}
            <li>It cannot approve anything</li>
          </ul>
        </Disclosure>
      </section>
      {v.links.length > 0 ? (
        <section className="goal" aria-label="Who uses which">
          <h2 className="goal-title follow-name">{v.manages ? 'Who uses which' : 'Your assistants'}</h2>
          <ul className="goal-holds">
            {v.links.map((l) => (
              <li key={l.linkId}>
                <div className="goal-hold-text">
                  <p className="goal-hold-what">
                    <strong>{l.app}</strong>
                    {v.manages ? <span>{calledInWords(l.person)}</span> : null}
                  </p>
                  <p className="goal-hold-why">
                    {l.lastUsedAt === null
                      ? `Added on ${formatDate(l.madeAt)}, not used yet`
                      : `Last used on ${formatDate(l.lastUsedAt)}. ${l.thisMonth === 1 ? 'Asked once' : `Asked ${formatNumber(l.thisMonth)} times`} this month`}
                  </p>
                </div>
                <ConfirmButton
                  variant="quiet"
                  size="sm"
                  consequence={`${l.app} can ask XO nothing from now on, until ${l.person.me ? 'you connect' : 'they connect'} it again.`}
                  confirmLabel="End it now"
                  onConfirm={() => act(() => client.endAssistant(props.workspaceId, l.linkId))}
                >
                  End it
                </ConfirmButton>
              </li>
            ))}
          </ul>
          <p className="sides-meta">One that is not used for {formatNumber(v.idleDays)} days stops by itself.</p>
        </section>
      ) : null}
      {v.manages ? (
        <section className="goal" aria-label="What is allowed">
          <h2 className="goal-title follow-name">What is allowed</h2>
          <Checkbox
            label="People may start workflows from their assistant"
            hint="Only those who may start them here. What needs an approval still waits here."
            checked={v.start}
            onChange={(start) => act(() => client.setInside(props.workspaceId, { on: true, start }))}
          />
          <p className="goal-words">
            Claude, ChatGPT and programs on a person’s own computer are let in{v.hosts.length > 0 ? `, and ${v.hosts.join(', ')}` : ''}.
          </p>
          <Disclosure summary="Let another assistant in">
            <form
              className="goals"
              onSubmit={(e) => {
                e.preventDefault();
                act(
                  () => client.setInside(props.workspaceId, { on: true, hosts: [...v.hosts, host.trim()] }),
                  () => setHost(''),
                );
              }}
            >
              <Field
                label="Its web address"
                hint="For example assistant.example.com. Add only one you know: people could be asked to let it in."
              >
                <TextField value={host} onChange={(e) => setHost(e.target.value)} />
              </Field>
              <Button
                type="submit"
                variant="secondary"
                loading={busy}
                disabledReason={host.trim() === '' ? 'Write its address first.' : undefined}
              >
                Let it in
              </Button>
            </form>
            {v.hosts.map((h) => (
              <Button
                key={h}
                variant="quiet"
                size="sm"
                onClick={() => act(() => client.setInside(props.workspaceId, { on: true, hosts: v.hosts.filter((x) => x !== h) }))}
              >
                Stop letting {h} in
              </Button>
            ))}
          </Disclosure>
          <ConfirmButton
            variant="quiet"
            consequence="Every assistant here stops at once. Switched on again, those that were connected go on."
            confirmLabel="Switch it off"
            onConfirm={() => act(() => client.setInside(props.workspaceId, { on: false }))}
          >
            Switch it off
          </ConfirmButton>
          {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
        </section>
      ) : null}
    </>
  );
}

/** Why it is worth keeping here: what somebody who changes assistants does not have to start again. */
function Stays(props: { view: InsideView }) {
  const { stays, assistants } = props.view;
  if (stays.lines + stays.howTos + stays.workflows === 0) return null;
  const one = (n: number, s: string, p: string) => `${formatNumber(n)} ${n === 1 ? s : p}`;
  return (
    <section className="goal" aria-label="If you change assistants">
      <h2 className="goal-title follow-name">If you change assistants</h2>
      <p className="goal-words">
        {[
          ...(stays.lines > 0 ? [one(stays.lines, 'line your team remembers', 'lines your team remembers')] : []),
          ...(stays.howTos > 0 ? [one(stays.howTos, 'way of doing things', 'ways of doing things')] : []),
          ...(stays.workflows > 0 ? [one(stays.workflows, 'workflow', 'workflows')] : []),
        ]
          .join(', ')
          .replace(/, ([^,]+)$/, ' and $1')}{' '}
        stay here. The new one signs in and goes on with them.
      </p>
      {assistants.length > 0 ? (
        <p className="sides-meta">
          In use now:{' '}
          {assistants.map((a) => `${a.name} (${a.people === 1 ? 'one person' : `${formatNumber(a.people)} people`})`).join(', ')}.
        </p>
      ) : null}
    </section>
  );
}
