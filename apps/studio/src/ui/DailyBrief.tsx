import { useState } from 'react';
import { formatDateTime, formatTime } from '../domain/locale';
import type { ApiProblem } from '../platform/client';
import type { DailyBriefView } from '../platform/wire-brief';
import { useGuardedAction } from './actions';
import { Banner, Button, Checkbox, Field, Select } from './kit';
import { loadedValue, ProblemNotice, Skeleton, useLoad } from './primitives';
import { useSession } from './session';

/**
 * A9 — the person's own daily brief in this workspace: on or off, at the hour they choose in their time zone, with today's brief
 * shown as it would be mailed and "send me one now". Every member may have one; nobody sets another person's.
 */
const deviceZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
};
/** The hour as the person reads times (8:00 am), for any day: the date only carries the hour. */
const hourWords = (h: number) => formatTime(new Date(2026, 0, 1, h, 0, 0));

export function DailyBrief(props: { workspaceId: string }) {
  const { client } = useSession();
  const load = useLoad(() => client.dailyBrief(props.workspaceId), [client, props.workspaceId]);
  const [view, setView] = useState<DailyBriefView | undefined>();
  // kept here: saving redraws the form with the new choice, and what happened must still be said
  const [note, setNote] = useState<string | undefined>();
  const v = view ?? loadedValue(load.state);
  return (
    <section className="stack" aria-labelledby="brief-h">
      <h3 id="brief-h">Your daily brief</h3>
      <p className="muted small">
        Once a day, by email: what needs you, what XO did since the last one, and what is at risk. It holds only what you may see here, and
        names and counts, never a row, an address or a message. A day with nothing to say sends nothing.
      </p>
      {load.state.phase === 'loading' && v === undefined ? <Skeleton label="Loading your daily brief" rows={3} /> : null}
      {load.state.phase === 'error' && v === undefined ? <ProblemNotice problem={load.state.problem} onRetry={load.reload} /> : null}
      {v !== undefined ? (
        <BriefForm
          key={`${v.preference.on}${v.preference.hour}${v.preference.timeZone}`}
          view={v}
          workspaceId={props.workspaceId}
          onSaved={setView}
          note={note}
          setNote={setNote}
        />
      ) : null}
    </section>
  );
}

function BriefForm(props: {
  view: DailyBriefView;
  workspaceId: string;
  onSaved: (v: DailyBriefView) => void;
  note: string | undefined;
  setNote: (n: string | undefined) => void;
}) {
  const { client } = useSession();
  const { run, busy } = useGuardedAction();
  const p = props.view.preference;
  const [on, setOn] = useState(p.on);
  const [hour, setHour] = useState(p.hour);
  const [zone, setZone] = useState(p.timeZone);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const { note, setNote } = props;
  const here = deviceZone();
  const canMail = props.view.mail === 'on' && props.view.address;
  const dirty = on !== p.on || hour !== p.hour || zone !== p.timeZone;
  const whyNoMail = props.view.mail === 'off' ? 'This XO does not send mail yet.' : 'There is no email address for you yet.';

  const save = () =>
    void run(async () => {
      setProblem(undefined);
      setNote(undefined);
      const r = await client.setDailyBrief(props.workspaceId, { on, hour, timeZone: zone });
      if (!r.ok) return setProblem(r.problem);
      props.onSaved(r.value);
      setNote(r.value.preference.on ? 'Saved.' : 'Saved. No more daily briefs from this workspace.');
    });
  const sendNow = () =>
    void run(async () => {
      setProblem(undefined);
      setNote(undefined);
      const r = await client.sendDailyBrief(props.workspaceId);
      if (!r.ok) return setProblem(r.problem);
      setNote('Sent to your email. It does not change when the next one comes.');
    });

  const next = p.on
    ? `The next one comes at ${hourWords(p.hour)} (${p.timeZone}) ${p.todayDone ? 'tomorrow' : p.dueNow ? 'within a few minutes' : 'today'}.`
    : undefined;
  const b = props.view.brief;
  return (
    <div className="stack">
      {props.view.mail === 'off' ? (
        <Banner tone="info" title="This XO does not send mail yet">
          The brief cannot be mailed until whoever runs this XO sets up mail. Today’s brief is shown below.
        </Banner>
      ) : !props.view.address ? (
        <Banner tone="info" title="No email address for you yet">
          Sign in with your email once, and the brief can be mailed to you.
        </Banner>
      ) : null}
      <Checkbox label="Mail me a daily brief from this workspace" checked={on} disabled={busy || !canMail} onChange={setOn} />
      <div className="row">
        <Field label="At">
          <Select
            value={String(hour)}
            disabled={busy || !canMail}
            onChange={(e) => setHour(Number(e.target.value))}
            options={Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourWords(h) }))}
          />
        </Field>
        <Field label="Time zone">
          <Select
            value={zone}
            disabled={busy || !canMail}
            onChange={(e) => setZone(e.target.value)}
            options={[...new Set([zone, here, 'Asia/Kolkata', 'UTC'])].map((z) => ({
              value: z,
              label: z === here ? `${z} (this device)` : z,
            }))}
          />
        </Field>
      </div>
      {next !== undefined ? <p className="small">{next}</p> : null}
      {p.lastSentAt !== undefined ? <p className="small muted">The last one was sent {formatDateTime(p.lastSentAt)}.</p> : null}
      <div className="cc-actions">
        <Button loading={busy} disabledReason={!canMail ? whyNoMail : !dirty ? 'Nothing has changed yet.' : undefined} onClick={save}>
          Save
        </Button>
        <Button variant="secondary" disabledReason={!canMail ? whyNoMail : busy ? 'Working…' : undefined} onClick={sendNow}>
          Send me one now
        </Button>
      </div>
      {note !== undefined ? (
        <p className="small" role="status">
          {note}
        </p>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}

      <div className="stack" aria-label="Today’s brief">
        <h4>Today’s brief, as it would be sent</h4>
        {b.empty ? <p className="small muted">Nothing to say today, so no mail would go.</p> : null}
        <BriefPart title="What needs you" lines={b.needsYou} none="Nothing waits for you." />
        <BriefPart title="What XO did since the last brief" lines={b.xoDid} none="Nothing ran." />
        <BriefPart title="What is at risk" lines={b.atRisk} none="Nothing XO can see." />
      </div>
    </div>
  );
}

function BriefPart(props: { title: string; lines: readonly string[]; none: string }) {
  // a line indented with "  - " belongs to the one above it (the approvals under their count)
  const top: { text: string; sub: string[] }[] = [];
  for (const l of props.lines) {
    const sub = /^\s+-\s+(.*)$/.exec(l);
    if (sub !== null && top.length > 0) top[top.length - 1]!.sub.push(sub[1]!);
    else top.push({ text: l, sub: [] });
  }
  return (
    <div>
      <p className="small">
        <strong>{props.title}</strong>
      </p>
      {top.length === 0 ? (
        <p className="small muted">{props.none}</p>
      ) : (
        <ul className="small">
          {top.map((t, i) => (
            <li key={i}>
              {t.text}
              {t.sub.length > 0 ? (
                <ul>
                  {t.sub.map((s, j) => (
                    <li key={j}>{s}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
