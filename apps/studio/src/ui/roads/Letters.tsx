/** ADR 0154, 0166 — what each is told, and the page they answer on, seen before anybody is: for the steps of a plan and for what was agreed in a meeting. */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ApiProblem, Result } from '../../platform/client';
import type { MessageWire } from '../../platform/wire-gather';
import type { RoadLetterWire } from '../../platform/wire-roads';
import { Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';

export interface LetterSent {
  readonly sendFrom?: string;
  readonly message?: MessageWire;
  readonly to?: readonly string[];
}
export function Letters(props: {
  see: SeeActions;
  only: readonly string[] | undefined;
  /** What the page is, under its picture: "What Ana sees: only their own steps". */
  page: (who: string) => string;
  load: () => Promise<Result<RoadLetterWire>>;
  /** Gets them ready; nothing where it was done. */
  send: (b: LetterSent) => Promise<ApiProblem | undefined>;
  onClose: () => void;
}) {
  const { client } = useSession();
  const { see, load } = props;
  const ws = see.workspaceId;
  const [l, setL] = useState<RoadLetterWire | undefined>();
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState<MessageWire | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const only = props.only;
  // only the letter of this card, read once
  const read = useRef(load);
  useEffect(() => {
    let on = true;
    void read.current().then((x) => {
      if (!on) return;
      if (!x.ok) return setProblem(x.problem);
      setL(x.value);
      if (only !== undefined && only.length > 0) setOff(new Set(x.value.to.filter((t) => !only.includes(t.name)).map((t) => t.name)));
    });
    return () => {
      on = false;
    };
  }, [only]);
  const to = useMemo(() => (l?.to ?? []).filter((t) => !off.has(t.name)), [l, off]);
  if (l === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Writing what each is told" />;
  async function send() {
    setBusy(true);
    setProblem(undefined);
    const accounts = await client.emailAccounts(ws);
    const sendFrom = accounts.ok ? accounts.value.find((x) => x.state === 'active')?.credentialId : undefined;
    const x = await props.send({
      ...(sendFrom !== undefined ? { sendFrom } : {}),
      ...(words !== undefined ? { message: words } : {}),
      ...(off.size > 0 ? { to: to.map((t) => t.name) } : {}),
    });
    setBusy(false);
    if (x !== undefined) return setProblem(x);
    see.onDecided();
  }
  const alone = l.links.filter((x) => l.noAddress || l.without.includes(x.name));
  return (
    <section className="pb-letters" aria-label="What they are asked">
      {l.page !== undefined ? <Phone pages={[l.page.html]} who={props.page(l.page.who.split(/\s+/)[0]!)} /> : null}
      {l.to.length > 0 && !l.noAddress ? (
        <>
          <div className="rd-chips" role="group" aria-label="Who is asked">
            {l.to.map((t) => (
              <button
                key={t.name}
                type="button"
                aria-pressed={!off.has(t.name)}
                onClick={() =>
                  setOff((x) => {
                    const y = new Set(x);
                    if (!y.delete(t.name)) y.add(t.name);
                    return y;
                  })
                }
              >
                {t.label}
              </button>
            ))}
          </div>
          {l.like !== undefined ? (
            <Letter
              wording={words ?? l.message}
              headers={l.like.headers}
              row={l.like.row}
              columns={[]}
              many={to.length}
              {...(see.canManage ? { onChange: setWords } : {})}
            />
          ) : null}
        </>
      ) : null}
      {alone.length > 0 ? (
        <div className="rd-alone">
          <p className="wy-soft">
            {l.noAddress
              ? 'XO has no address on the internet here, so these links open only where XO runs.'
              : 'Not on a list with an email address: give them their link.'}
          </p>
          <div className="rd-chips">
            {alone.map((x) => (
              <button
                key={x.name}
                type="button"
                onClick={() =>
                  void navigator.clipboard?.writeText(x.url).then(
                    () => setCopied(x.name),
                    () => undefined,
                  )
                }
              >
                <Icon name="link" size={14} /> {copied === x.name ? 'Copied' : x.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="wy-go">
        {l.to.length > 0 && !l.noAddress ? (
          <button type="button" className="wy-main" disabled={busy || !see.canManage || to.length === 0} onClick={() => void send()}>
            <Icon name="mail" size={17} />
            {to.length === 1 ? 'Get the letter ready' : `Get ${to.length} letters ready`}
          </button>
        ) : null}
        <button type="button" className="chat-link" onClick={props.onClose}>
          Not now
        </button>
        {l.to.length > 0 && !l.noAddress ? (
          <span className="wy-soft">
            {see.canManage ? 'You read them before any goes.' : 'Somebody who manages this workspace sends them.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}
