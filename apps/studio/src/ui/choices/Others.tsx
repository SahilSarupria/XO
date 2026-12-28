/**
 * ADR 0159 — what counts for the others. Each says it on a page of their own before seeing anybody else’s word; here their word stands on the tower they would
 * take, and what they see differently is said in one line.
 */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import type { ChoiceLetterWire, ChoiceWire, ViewWire } from '../../platform/wire-choices';
import type { MessageWire } from '../../platform/wire-gather';
import { initials, Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { Disc } from '../placing/parts';
import { ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';
import { Letter } from '../ways/Letter';
import { aspectName, slot, type Paint } from './Towers';

const listed = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
export function Views(props: { r: ChoiceWire; paint: Paint }) {
  const { r } = props;
  const name = (id: string | undefined) => r.options.find((o) => o.id === id)?.name;
  if (r.views.length === 0 && r.waits.length === 0) return null;
  const most = (v: ViewWire) => r.aspects.filter((a) => v.counts[a.id] === 3);
  // what one says counts a lot and another says does not matter
  const apart = r.aspects.filter((a) => r.views.some((v) => v.counts[a.id] === 3) && r.views.some((v) => v.counts[a.id] === 0));
  return (
    <section className="ch-views" aria-label="What counts for the others">
      {apart.length > 0 && !r.people && r.decided === undefined ? (
        <p>
          You see <b>{listed(apart.slice(0, 3).map((a) => aspectName(a).toLowerCase()))}</b> differently. That is worth a word.
        </p>
      ) : null}
      <ul>
        {r.views.map((v) => (
          <li key={v.who}>
            <Disc text={initials(v.who)} size={30} />
            <span>
              <b>{v.who.split(/\s+/)[0]}</b> {v.pick !== undefined ? `would take ${name(v.pick) ?? ''}` : 'cannot say which'}
              {v.why !== undefined ? <q>{v.why}</q> : null}
              {most(v).length > 0 ? (
                <small>
                  {most(v).map((a) => (
                    <span key={a.id}>
                      <i className="ch-swatch" data-c={slot(props.paint, a.id) ?? 'x'} aria-hidden="true" />
                      {aspectName(a)}
                    </span>
                  ))}
                  a lot
                </small>
              ) : null}
              {v.first !== undefined && v.pick !== undefined && v.first !== v.pick ? (
                <small>By what they say counts it would be {name(v.first)}.</small>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      {r.waits.length > 0 && r.decided === undefined ? (
        <p className="wy-soft">
          Still to say: {listed(r.waits.slice(0, 6).map((w) => w.split(/\s+/)[0]!))}
          {r.waits.length > 6 ? ` and ${r.waits.length - 6} more` : ''}.
        </p>
      ) : null}
    </section>
  );
}

/** Whom to ask, what they see, and the letters; or each one’s link. */
export function AskOthers(props: { r: ChoiceWire; see: SeeActions; onClose: () => void; onChanged: (r: ChoiceWire) => void }) {
  const { client } = useSession();
  const { r, see } = props;
  const ws = see.workspaceId;
  const [l, setL] = useState<ChoiceLetterWire | undefined>();
  const [on, setOn] = useState<readonly string[]>(r.waits);
  const [name, setName] = useState('');
  const [more, setMore] = useState<readonly string[]>([]);
  const [all, setAll] = useState(false);
  const [words, setWords] = useState<MessageWire | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const { choiceId } = r;
  useEffect(() => {
    let live = true;
    void client.choiceLetter(ws, choiceId).then((x) => {
      if (!live) return;
      if (x.ok) setL(x.value);
      else setProblem(x.problem);
    });
    return () => {
      live = false;
    };
  }, [client, ws, choiceId]);
  if (l === undefined) return problem !== undefined ? <ProblemNotice problem={problem} /> : <Spinner label="Making their page" />;
  const here = [...l.here.filter((h) => !r.views.some((v) => v.who === h.name)), ...more.map((n) => ({ name: n, mail: false }))];
  const shown = all ? here : here.filter((h, i) => i < 8 || on.includes(h.name));
  const mail = l.noAddress ? [] : on.filter((n) => here.find((h) => h.name === n)?.mail === true);
  const alone = on.filter((n) => !mail.includes(n));
  const linked = r.links.filter((x) => alone.includes(x.name));
  async function links() {
    setBusy(true);
    setProblem(undefined);
    const x = await client.choiceDo(ws, choiceId, 'people', { names: [...alone] });
    setBusy(false);
    if (!x.ok) return setProblem(x.problem);
    props.onChanged(x.value.choice);
  }
  async function send() {
    setBusy(true);
    setProblem(undefined);
    const accounts = await client.emailAccounts(ws);
    const sendFrom = accounts.ok ? accounts.value.find((x) => x.state === 'active')?.credentialId : undefined;
    const x = await client.sendChoice(ws, choiceId, {
      names: mail,
      ...(sendFrom !== undefined ? { sendFrom } : {}),
      ...(words !== undefined ? { message: words } : {}),
    });
    setBusy(false);
    if (!x.ok) return setProblem(x.problem);
    see.onDecided();
    props.onChanged(x.value.choice);
    if (alone.length === 0) props.onClose();
  }
  return (
    <section className="pb-letters" aria-label="Ask the others">
      <p className="ch-lead">Who else has a say? Each gets a page of their own, which never shows what anybody else said.</p>
      <div className="rd-chips" role="group" aria-label="Who is asked">
        {shown.map((h) => (
          <button
            key={h.name}
            type="button"
            aria-pressed={on.includes(h.name)}
            onClick={() => setOn((x) => (x.includes(h.name) ? x.filter((y) => y !== h.name) : [...x, h.name]))}
          >
            {h.name}
          </button>
        ))}
        {shown.length < here.length ? (
          <button type="button" className="ch-more" onClick={() => setAll(true)}>
            {here.length - shown.length} more
          </button>
        ) : null}
        <form
          className="ch-limit"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.replace(/\s+/g, ' ').trim();
            if (n === '') return;
            if (!here.some((h) => h.name === n)) setMore((x) => [...x, n]);
            setOn((x) => (x.includes(n) ? x : [...x, n]));
            setName('');
          }}
        >
          <label>
            <span className="visually-hidden">Somebody else</span>
            <input value={name} maxLength={60} placeholder="Somebody else" onChange={(e) => setName(e.target.value)} />
          </label>
          <button type="submit" className="ask-wait-go" disabled={name.trim() === ''}>
            Add
          </button>
        </form>
      </div>
      <Phone pages={[l.page.html]} who="What each of them sees" />
      {mail.length > 0 && l.like !== undefined ? (
        <Letter
          wording={words ?? l.message}
          headers={l.like.headers}
          row={l.like.row}
          columns={[]}
          many={mail.length}
          {...(see.canManage ? { onChange: setWords } : {})}
        />
      ) : null}
      {linked.length > 0 ? (
        <div className="rd-alone">
          <p className="wy-soft">
            {l.noAddress
              ? 'XO has no address on the internet here, so these links open only where XO runs.'
              : 'Give each of them their own link.'}
          </p>
          <div className="rd-chips">
            {linked.map((x) => (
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
                <Icon name="link" size={14} /> {copied === x.name ? 'Copied' : `Link for ${x.name.split(/\s+/)[0]!}`}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      <div className="wy-go">
        {mail.length > 0 ? (
          <button type="button" className="wy-main" disabled={busy || !see.canManage} onClick={() => void send()}>
            <Icon name="mail" size={17} />
            {mail.length === 1 ? 'Get the letter ready' : `Get ${mail.length} letters ready`}
          </button>
        ) : null}
        {alone.length > linked.length ? (
          <button type="button" className={mail.length > 0 ? 'chat-link' : 'wy-main'} disabled={busy} onClick={() => void links()}>
            {alone.length === 1 ? 'Make their link' : `Make ${alone.length} links`}
          </button>
        ) : null}
        <button type="button" className="chat-link" onClick={props.onClose}>
          {linked.length > 0 ? 'Done' : 'Not now'}
        </button>
        {mail.length > 0 ? (
          <span className="wy-soft">
            {see.canManage ? 'You read them before any goes.' : 'Somebody who manages this workspace sends them.'}
          </span>
        ) : null}
      </div>
    </section>
  );
}
