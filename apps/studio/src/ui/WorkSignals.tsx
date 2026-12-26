/**
 * K2 — what the team's mail and calendars show about how its work runs: work that repeats, deadlines, what the team promised, and
 * who the work is done with. Each proposal comes with the words it came from; a person confirms or dismisses it. Nothing here acts:
 * reading changes nothing in a mailbox or a calendar, and confirming starts no workflow.
 * Hidden on a server that does not offer it.
 */
import { useState } from 'react';
import { can, whyNot } from '../domain/access';
import type { ApiProblem } from '../platform/client';
import type { WorkspaceRole } from '../platform/wire';
import type { WorkSignal, WorkSignalKind, WorkSignalStatus, WorkSignals } from '../platform/wire-work-signals';
import { Banner, Disclosure, Field, Tabs, TextField, tabPanelProps } from './kit';
import { Button, ProblemNotice, Skeleton, formatWhen, useLoad } from './primitives';
import { useSession } from './session';
import { formatDate } from '../domain/locale';

const day = (d: Date) => d.toISOString().slice(0, 10);
const daysBefore = (to: string, n: number) => day(new Date(Date.parse(`${to}T00:00:00Z`) - n * 86_400_000));

export const KIND_HEADING: Readonly<Record<WorkSignalKind, { title: string; lede: string }>> = {
  recurring: { title: 'Work that repeats', lede: 'Meetings that repeat, and messages that arrive on a regular cadence.' },
  deadline: { title: 'Deadlines', lede: 'Dates something is due by, in the words someone wrote them.' },
  commitment: { title: 'What the team promised', lede: 'Things the team said it would do, from its own messages.' },
  party: { title: 'Who the work is with', lede: 'Organisations and people the team writes to and meets more than once.' },
};
const ORDER: readonly WorkSignalKind[] = ['recurring', 'deadline', 'commitment', 'party'];
const TAB: Readonly<Record<WorkSignalStatus, string>> = { proposed: 'Waiting for you', accepted: 'Confirmed', dismissed: 'Dismissed' };

export function WorkSignalsPanel(props: { readonly ws: string; readonly role: WorkspaceRole | undefined }) {
  const { client } = useSession();
  const load = useLoad(() => client.workSignals(props.ws), [props.ws]);
  const [data, setData] = useState<WorkSignals | undefined>(undefined);
  const [tab, setTab] = useState<WorkSignalStatus>('proposed');
  const today = day(new Date());
  const [from, setFrom] = useState(daysBefore(today, 31));
  const [to, setTo] = useState(today);
  const [own, setOwn] = useState('');
  const [busy, setBusy] = useState<string | undefined>(undefined);
  const [problem, setProblem] = useState<ApiProblem | undefined>(undefined);
  if (load.state.phase === 'error' && load.state.problem.kind === 'not_found') return null;
  if (load.state.phase === 'loading') return <Skeleton label="Loading what your mail and calendars show" rows={2} />;
  if (load.state.phase === 'error') return <ProblemNotice problem={load.state.problem} onRetry={load.reload} />;
  const v = data ?? load.state.value;
  const author = can(props.role, 'author');
  const ownList = own
    .split(/[\s,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const ownValid = ownList.every((a) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a));

  const scan = async () => {
    setBusy('scan');
    setProblem(undefined);
    const r = await client.scanWorkSignals(props.ws, { from, to, ...(ownList.length > 0 ? { ownAddresses: ownList } : {}) });
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setData(r.value);
    setTab('proposed');
  };
  const decide = async (s: WorkSignal, decision: 'accept' | 'dismiss' | 'reopen') => {
    setBusy(s.signalId);
    setProblem(undefined);
    const r = await client.decideWorkSignal(props.ws, s.signalId, decision);
    setBusy(undefined);
    if (!r.ok) return setProblem(r.problem);
    setData({ ...v, signals: v.signals.map((x) => (x.signalId === s.signalId ? r.value : x)) });
  };

  const count = (st: WorkSignalStatus) => v.signals.filter((s) => s.status === st).length;
  const shown = v.signals.filter((s) => s.status === tab);
  return (
    <section className="desk-panel ws-signals" aria-labelledby="ws-signals-h">
      <h3 id="ws-signals-h">What your mail and calendars show</h3>
      <p className="desk-note">
        XO reads the mail and calendar events in this workspace and proposes what they say about how the work runs, each with the words it
        came from. Nothing is acted on: confirm what is right and dismiss what is not.
      </p>
      {v.scannedAt !== undefined && v.read !== undefined && v.window !== undefined ? (
        <p className="small" role="status">
          Read {v.read.messages === 1 ? '1 message' : `${v.read.messages} messages`} and{' '}
          {v.read.events === 1 ? '1 calendar event' : `${v.read.events} calendar events`} from {formatDate(v.window.from)} to{' '}
          {formatDate(v.window.to)}, {formatWhen(v.scannedAt)}
          {v.read.skipped > 0 ? `; ${v.read.skipped === 1 ? '1 file' : `${v.read.skipped} files`} could not be read` : ''}.
          {v.ownDomains.length > 0 ? ` The team’s own mail is ${v.ownDomains.join(', ')}.` : ''}
        </p>
      ) : (
        <p className="small">Nothing has been read yet.</p>
      )}
      {author ? (
        <Disclosure
          summary={v.scannedAt === undefined ? 'Read mail and calendars' : 'Read them again'}
          defaultOpen={v.scannedAt === undefined}
        >
          <div className="ws-signals-scan">
            <Field label="From">
              <TextField type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="To">
              <TextField type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </Field>
            <Field
              label="The team’s own addresses"
              optional
              hint="Who “we” are, for mail that was uploaded rather than connected. Connected mailboxes and calendars are counted already."
              error={ownValid ? undefined : 'Each one is an email address.'}
            >
              <TextField value={own} onChange={(e) => setOwn(e.target.value)} placeholder="accounts@yourcompany.in" autoComplete="off" />
            </Field>
            <Button
              variant="primary"
              pending={busy === 'scan'}
              disabled={!ownValid || from > to || busy !== undefined}
              onClick={() => scan()}
            >
              Read mail and calendars
            </Button>
            <p className="muted small">Reading changes nothing in any mailbox or calendar. Decisions already made are kept.</p>
          </div>
        </Disclosure>
      ) : (
        <p className="muted small">{whyNot(props.role, 'author', 'reading mail and calendars or confirming what they show')}</p>
      )}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
      {v.signals.length > 0 ? (
        <>
          <Tabs
            label="Proposals"
            idBase="ws-signals"
            current={tab}
            onSelect={(id) => setTab(id as WorkSignalStatus)}
            items={(['proposed', 'accepted', 'dismissed'] as const).map((st) => ({
              id: st,
              label: TAB[st],
              count: count(st),
              countLabel: 'proposals',
            }))}
          />
          <div {...tabPanelProps('ws-signals', tab)}>
            {shown.length === 0 ? (
              <p className="muted">
                {tab === 'proposed' ? 'Nothing waits for you.' : tab === 'accepted' ? 'Nothing confirmed yet.' : 'Nothing dismissed.'}
              </p>
            ) : (
              ORDER.filter((k) => shown.some((s) => s.kind === k)).map((k) => (
                <div key={k} className="ws-signals-group" role="group" aria-labelledby={`ws-signals-${k}`}>
                  <h4 id={`ws-signals-${k}`}>{KIND_HEADING[k].title}</h4>
                  <p className="muted small">{KIND_HEADING[k].lede}</p>
                  <ul className="ws-signals-list">
                    {shown
                      .filter((s) => s.kind === k)
                      .map((s) => (
                        <SignalItem key={s.signalId} s={s} author={author} busy={busy} onDecide={(d) => decide(s, d)} />
                      ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </>
      ) : v.scannedAt !== undefined ? (
        <Banner tone="info" title="Nothing found in that window">
          XO found no repeating work, deadlines, promises or regular contacts in the mail and calendar events read. Connect a mailbox or a
          calendar, or read a longer window.
        </Banner>
      ) : null}
    </section>
  );
}

function SignalItem(props: {
  s: WorkSignal;
  author: boolean;
  busy: string | undefined;
  onDecide: (d: 'accept' | 'dismiss' | 'reopen') => void;
}) {
  const { s } = props;
  const pending = props.busy === s.signalId;
  return (
    <li className="ws-signal" data-status={s.status}>
      <p className="ws-signal-statement">{s.statement}</p>
      <ul className="ws-signal-evidence" aria-label="Where it came from">
        {s.evidence.map((e, i) => (
          <li key={`${e.sourceId}:${i}`}>
            <blockquote>{e.quote}</blockquote>
            <span className="muted small">
              {e.filename}
              {e.at !== undefined ? `, ${formatDate(e.at.slice(0, 10))}` : ''}
            </span>
          </li>
        ))}
      </ul>
      {s.status !== 'proposed' && s.decidedAt !== undefined ? (
        <p className="muted small">
          {s.status === 'accepted' ? 'Confirmed' : 'Dismissed'} {formatWhen(s.decidedAt)}
          {s.decidedBy !== undefined ? ` by ${s.decidedBy}` : ''}
          {s.note !== undefined ? `: ${s.note}` : '.'}
        </p>
      ) : null}
      {props.author ? (
        <div className="row">
          {s.status === 'proposed' ? (
            <>
              <Button pending={pending} disabled={props.busy !== undefined && !pending} onClick={() => props.onDecide('accept')}>
                Confirm
              </Button>
              <Button variant="quiet" disabled={props.busy !== undefined} onClick={() => props.onDecide('dismiss')}>
                Dismiss
              </Button>
            </>
          ) : (
            <Button
              variant="quiet"
              pending={pending}
              disabled={props.busy !== undefined && !pending}
              onClick={() => props.onDecide('reopen')}
            >
              Decide again
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}
