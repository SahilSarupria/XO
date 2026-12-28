/** ADR 0163 — a price page for customers: what they may set and how far, the page as they see it, its link; and who asked there. */
import { useEffect, useState } from 'react';
import type { ApiProblem } from '../../platform/client';
import type { EnquiryWire, SumChangedWire, SumWire } from '../../platform/wire-sums';
import { initials, Phone } from '../gather/parts';
import { Icon } from '../icons';
import type { SeeActions } from '../pictures/AskCards';
import { Disc } from '../placing/parts';
import { formatAgo, ProblemNotice, Spinner } from '../primitives';
import { useSession } from '../session';

interface Setting {
  readonly on: boolean;
  readonly label: string;
  readonly low: string;
  readonly high: string;
}
const num = (s: string): number | undefined => {
  const n = Number(s.replace(',', '.'));
  return s.trim() === '' || !Number.isFinite(n) ? undefined : n;
};
export function PricePage(props: { r: SumWire; see: SeeActions; onChanged: (x: SumChangedWire) => void; onClose: () => void }) {
  const { client } = useSession();
  const { r, see } = props;
  const ws = see.workspaceId;
  const open = r.tiles.filter((t) => !t.found && !t.off);
  const [set, setSet] = useState<Readonly<Record<string, Setting>>>(() =>
    Object.fromEntries(
      open.map((t) => {
        const a = r.page?.asks.find((x) => x.id === t.id);
        const on = r.page !== undefined ? a !== undefined : t.kind === 'number' && t.from === undefined;
        return [t.id, { on, label: a?.label ?? t.name, low: String(a?.low ?? (t.whole ? 1 : 0)), high: String(a?.high ?? t.high) }];
      }),
    ),
  );
  const [title, setTitle] = useState(r.page?.title ?? r.name);
  const [note, setNote] = useState(r.page?.note ?? '');
  const [html, setHtml] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const live = r.page?.on === true;
  useEffect(() => {
    let on = true;
    void client.sumLook(ws, r.sumId).then((x) => {
      if (on && x.ok) setHtml(x.value);
    });
    return () => {
      on = false;
    };
  }, [client, ws, r]);
  const change = (id: string, x: Partial<Setting>) => setSet((s) => ({ ...s, [id]: { ...s[id]!, ...x } }));
  async function save(on: boolean, renew = false) {
    setBusy(true);
    setProblem(undefined);
    const x = await client.sumDo(ws, r.sumId, 'page', {
      on,
      title: title.trim() === '' ? r.name : title.trim(),
      note: note.trim(),
      asks: open.flatMap((t) => {
        const s = set[t.id]!;
        const [low, high] = [num(s.low), num(s.high)];
        return s.on ? [{ id: t.id, label: s.label, ...(low !== undefined ? { low } : {}), ...(high !== undefined ? { high } : {}) }] : [];
      }),
      ...(renew ? { renew: true } : {}),
    });
    setBusy(false);
    if (!x.ok) return setProblem(x.problem);
    setCopied(false);
    props.onChanged(x.value);
  }
  const url = r.page?.url;
  const chosen = open.filter((t) => set[t.id]!.on);
  const costs = chosen.filter((t) => t.kind !== 'number');
  return (
    <section className="su-page" aria-label="A page for customers">
      <p className="ch-lead">Customers set these and see the price. How you work it out never stands on the page.</p>
      <ul className="su-asks">
        {open.map((t) => {
          const s = set[t.id]!;
          return (
            <li key={t.id} data-on={s.on}>
              <label className="su-check">
                <input type="checkbox" checked={s.on} onChange={(e) => change(t.id, { on: e.target.checked })} />
                <span>{t.name}</span>
                <small>{s.on ? 'they set it' : t.words}</small>
              </label>
              {s.on ? (
                <div>
                  <label>
                    <span className="visually-hidden">What {t.name} is called there</span>
                    <input type="text" maxLength={80} value={s.label} onChange={(e) => change(t.id, { label: e.target.value })} />
                  </label>
                  <label>
                    <small>from</small>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`${t.name}, from`}
                      value={s.low}
                      onChange={(e) => change(t.id, { low: e.target.value })}
                    />
                  </label>
                  <label>
                    <small>to</small>
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`${t.name}, to`}
                      value={s.high}
                      onChange={(e) => change(t.id, { high: e.target.value })}
                    />
                  </label>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {costs.length > 0 ? (
        <p className="su-hint">
          <Icon name="warn" size={15} />
          Customers would see and set {costs.map((t) => t.name.toLowerCase()).join(', ')}.
        </p>
      ) : null}
      <label className="su-field">
        <span>What stands at the top</span>
        <input type="text" maxLength={90} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="su-field">
        <span>A line under it, if you like</span>
        <input type="text" maxLength={400} placeholder="Within 10 miles" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      {html !== undefined ? <Phone pages={[html]} who={live ? 'What customers see now' : 'What customers would see'} /> : null}
      {live && url !== undefined ? (
        <p className="su-link">
          <code>{url}</code>
          <button
            type="button"
            className="ask-wait-go"
            onClick={() =>
              void navigator.clipboard?.writeText(url).then(
                () => setCopied(true),
                () => undefined,
              )
            }
          >
            <Icon name="link" size={14} /> {copied ? 'Copied' : 'Copy the link'}
          </button>
        </p>
      ) : null}
      {live && url?.startsWith('/') === true ? (
        <p className="wy-soft">XO has no address on the internet here, so this link opens only where XO runs.</p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {busy ? <Spinner label="Setting up the page" /> : null}
      <div className="wy-go">
        <button type="button" className="wy-main" disabled={busy || !see.canManage || chosen.length === 0} onClick={() => void save(true)}>
          {live ? 'Save the page' : 'Open the page'}
        </button>
        {live ? (
          <>
            <button type="button" className="chat-link" disabled={busy || !see.canManage} onClick={() => void save(false)}>
              Close the page
            </button>
            <button type="button" className="chat-link" disabled={busy || !see.canManage} onClick={() => void save(true, true)}>
              A new link
            </button>
          </>
        ) : null}
        <button type="button" className="chat-link" onClick={props.onClose}>
          Done
        </button>
        {!see.canManage ? <span className="wy-soft">Somebody who manages this workspace opens it.</span> : null}
      </div>
    </section>
  );
}
/** Who asked for a price on the page: what they set, what it came to, and a letter to them. */
export function Enquiries(props: { r: SumWire; busy: boolean; may: boolean; onWrite: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const list = props.r.enquiries;
  if (list.length === 0) return null;
  const shown = all ? list : list.slice(0, Math.max(2, list.filter((e) => !e.seen).length));
  return (
    <section className="su-asked" aria-label="Who asked for a price">
      <ul>
        {shown.map((e: EnquiryWire) => (
          <li key={e.id} data-new={!e.seen}>
            <Disc text={initials(e.name)} size={34} />
            <div>
              <p>
                <b>{e.name}</b>
                <strong>{e.answer}</strong>
              </p>
              <small>
                {e.set.map((x) => `${x.label}: ${x.words}`).join(' · ')} · {formatAgo(e.at)}
              </small>
              {e.note !== undefined ? <q>{e.note}</q> : null}
              <small>{e.contact}</small>
              {props.may ? (
                <button
                  type="button"
                  className={e.seen ? 'chat-link' : 'ask-wait-go'}
                  disabled={props.busy}
                  aria-label={`Write to ${e.name}`}
                  onClick={() => props.onWrite(e.id)}
                >
                  {e.draftId !== undefined ? 'Write again' : 'Write to them'}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      {shown.length < list.length ? (
        <button type="button" className="chat-link" onClick={() => setAll(true)}>
          {list.length - shown.length} more
        </button>
      ) : null}
    </section>
  );
}
