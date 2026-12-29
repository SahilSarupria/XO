import { useState } from 'react';
import type { ApiProblem, AskMore } from '../../platform/client';
import { useQueryCache, wsKey } from '../../platform/query';
import type { PlanWaitingView } from '../../platform/wire-constructed';
import type { AskAnswer, WaitingWire } from '../../platform/wire-ask';
import type { ViewWire } from '../../platform/wire-pictures';
import { Icon, type IconName } from '../icons';
import { formatWhen, ProblemNotice } from '../primitives';
import type { Section } from '../sectionRoute';
import type { WorkspaceRole } from '../../platform/wire';
import type { Tab as SettingsTab } from '../SettingsScreen';
import { useSession } from '../session';
import { PlanApproval } from '../TasksSection';
import { PageById } from '../drafts/PageCard';
import { JobById } from '../lists/JobCard';
import { PeopleById } from '../gather/PeopleCard';
import { PapersById } from '../papers/PaperCard';
import { LineById } from '../whole/LineCard';
import { ART, type ArtName } from './art';
import '../../styles/pictures.css';

/** What a card in the chat can do beyond opening a screen. */
export interface SeeActions {
  readonly workspaceId: string;
  /** May say what a word means here, for everybody. */
  readonly canAuthor: boolean;
  readonly canManage: boolean;
  readonly role?: WorkspaceRole | undefined;
  /** Asks it in this conversation, as if it had been typed. */
  readonly ask: (text: string, more?: AskMore) => void;
  /** Puts the beginning of a question into the box, for the person to finish. */
  readonly fill: (text: string) => void;
  readonly look: (view: ViewWire | undefined) => void;
  readonly open: (section: Section, tab?: SettingsTab) => void;
  /** Opens Apps with the address that was just typed, which stays in this window. */
  readonly plug: (host: string) => void;
  /** Runs that wait for a person, to be decided right here. */
  readonly plans: readonly PlanWaitingView[];
  readonly onDecided: () => void;
}

/** ADR 0131 — XO asks what a word means, once. A tap answers the question; for whoever may, it is kept for everybody. */
export function MeanCard(props: { answer: Extract<AskAnswer, { kind: 'mean' }>; see: SeeActions }) {
  const { client } = useSession();
  const { answer: a, see } = props;
  const [picked, setPicked] = useState<string | undefined>();
  const [forAll, setForAll] = useState(true);
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  // a thing that is not there is not another name for one that is
  const teaches = a.why !== 'nothing_called' && a.choices.some((c) => c.means !== undefined) && see.canAuthor;
  async function choose(c: (typeof a.choices)[number]) {
    setPicked(c.label);
    setProblem(undefined);
    if (c.view !== undefined) return see.ask(a.asked, { view: c.view });
    if (c.means === undefined) return;
    if (teaches && forAll) {
      const r = await client.keepOurWord(see.workspaceId, a.why === 'which' ? '' : a.word, c.means);
      if (!r.ok) {
        setPicked(undefined);
        return setProblem(r.problem);
      }
      return see.ask(a.asked, a.why === 'which' ? { meaning: { word: '', means: c.means } } : {});
    }
    see.ask(a.asked, { meaning: { word: a.word, means: c.means } });
  }
  return (
    <div className="ask-mean">
      <p className="ask-mean-q">{a.question}</p>
      <ul className="ask-tiles" aria-label="Choose one">
        {a.choices.map((c) => (
          <li key={c.label}>
            <button type="button" aria-pressed={picked === c.label} disabled={picked !== undefined} onClick={() => void choose(c)}>
              <Icon name={c.view !== undefined ? 'table' : iconFor(c.means?.kind)} size={18} />
              {c.label}
            </button>
          </li>
        ))}
      </ul>
      {teaches ? (
        <label className="ask-mean-all">
          <input type="checkbox" checked={forAll} disabled={picked !== undefined} onChange={(e) => setForAll(e.target.checked)} />
          Remember this for everyone here
        </label>
      ) : null}
      {problem !== undefined ? <ProblemNotice problem={problem} /> : null}
    </div>
  );
}
const iconFor = (kind: string | undefined): IconName => (kind === 'column' ? 'chart' : kind === 'rows' ? 'tidy' : 'x');

const WAITS: Readonly<Record<string, { readonly icon: IconName; readonly to: Section; readonly word: string }>> = {
  approval: { icon: 'hand', to: 'tasks', word: 'Approval' },
  account: { icon: 'warn', to: 'companies', word: 'Before you pay' },
  rows: { icon: 'split', to: 'exceptions', word: 'Your call' },
  question: { icon: 'text', to: 'questions', word: 'Asked from outside' },
  promise: { icon: 'clock', to: 'promises', word: 'Our word' },
  due: { icon: 'clock', to: 'duedates', word: 'Due' },
  document: { icon: 'file', to: 'finished', word: 'Document' },
  side: { icon: 'split', to: 'sidebyside', word: 'Side by side' },
  memory: { icon: 'book', to: 'teammemory', word: 'Team memory' },
  renewal: { icon: 'clock', to: 'moving', word: 'Renewal' },
  list: { icon: 'table', to: 'home', word: 'A file like the last one' },
  job: { icon: 'split', to: 'home', word: 'From a job' },
  news: { icon: 'bell', to: 'home', word: 'You asked to be told' },
  papers: { icon: 'file', to: 'home', word: 'Papers came in' },
  people: { icon: 'user', to: 'home', word: 'People you asked' },
};
/** ADR 0132 — what waits for this person, one card each. A run is looked at and decided right here; the rest is one tap away. */
export function WaitingCards(props: { answer: Extract<AskAnswer, { kind: 'waiting' }>; see: SeeActions }) {
  const { answer: a, see } = props;
  const [open, setOpen] = useState<string | undefined>();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const keyOf = (i: WaitingWire) =>
    i.approvalId !== undefined ? `${i.runId}/${i.approvalId}` : `${i.kind}/${i.watchId ?? i.jobId ?? i.tableId ?? i.gatherId ?? i.title}`;
  const { client } = useSession();
  const cache = useQueryCache();
  const seen = async (i: WaitingWire) => {
    const r = await client.changeWatch(see.workspaceId, i.watchId!, 'seen');
    if (!r.ok) return;
    cache?.invalidate(wsKey(see.workspaceId, 'watches'));
    setDone((d) => new Set([...d, keyOf(i)]));
  };
  const left = a.items.filter((i) => !done.has(keyOf(i)));
  return (
    <div className="ask-waiting">
      <p className="ask-waiting-head">
        <b>{left.length + a.more}</b> {left.length + a.more === 1 ? 'thing needs you' : 'things need you'}
        {done.size > 0 ? <span className="ask-waiting-done">{done.size} decided</span> : null}
      </p>
      {left.length === 0 && a.more === 0 ? (
        <div className="ask-clear">
          {ART.goal}
          <p>{done.size > 0 ? 'That was all of it.' : 'Nothing is waiting for you.'}</p>
        </div>
      ) : null}
      <ul>
        {left.map((i) => {
          const w = WAITS[i.kind] ?? { icon: 'dots' as IconName, to: 'tasks' as Section, word: '' };
          const key = keyOf(i);
          const plan = i.approvalId === undefined ? undefined : see.plans.find((p) => p.runId === i.runId && p.approvalId === i.approvalId);
          return (
            <li key={key} className="ask-wait" data-late={i.late}>
              <span className="ask-wait-icon">
                <Icon name={w.icon} size={20} />
              </span>
              <div className="ask-wait-text">
                <p className="ask-wait-kind">
                  {w.word}
                  {i.late ? <em>Late</em> : i.dueAt !== undefined ? <em data-soft="true">by {formatWhen(i.dueAt)}</em> : null}
                </p>
                <h4>{i.title}</h4>
                {i.line !== undefined ? <p>{i.line}</p> : null}
              </div>
              {plan !== undefined ? (
                <button
                  type="button"
                  className="ask-wait-go"
                  aria-expanded={open === key}
                  onClick={() => setOpen((o) => (o === key ? undefined : key))}
                >
                  {open === key ? 'Close' : 'Decide'}
                </button>
              ) : i.jobId !== undefined || i.tableId !== undefined || i.gatherId !== undefined ? (
                <button
                  type="button"
                  className="ask-wait-go"
                  aria-expanded={open === key}
                  onClick={() => setOpen((o) => (o === key ? undefined : key))}
                >
                  {open === key ? 'Close' : i.kind === 'job' || i.kind === 'papers' || i.kind === 'people' ? 'See it' : 'Answer'}
                </button>
              ) : i.draftId !== undefined ? (
                <button
                  type="button"
                  className="ask-wait-go"
                  aria-expanded={open === key}
                  onClick={() => setOpen((o) => (o === key ? undefined : key))}
                >
                  {open === key ? 'Close' : 'Read'}
                </button>
              ) : i.watchId !== undefined ? (
                <button type="button" className="ask-wait-go" onClick={() => void seen(i)}>
                  Got it
                </button>
              ) : (
                <button type="button" className="ask-wait-go" onClick={() => see.open(w.to)}>
                  Open
                </button>
              )}
              {i.tableId !== undefined && open === key ? (
                <div className="ask-wait-in">
                  <PapersById tableId={i.tableId} name={i.title} see={see} />
                </div>
              ) : null}
              {i.gatherId !== undefined && open === key ? (
                <div className="ask-wait-in">
                  <PeopleById gatherId={i.gatherId} name={i.title} see={see} />
                </div>
              ) : null}
              {i.jobId !== undefined && open === key ? (
                <div className="ask-wait-in">
                  {i.kind === 'job' ? (
                    <LineById jobId={i.jobId} name={i.title} see={see} onSeen={() => setDone((d) => new Set([...d, key]))} />
                  ) : null}
                  {i.kind === 'job' ? null : (
                    <JobById
                      jobId={i.jobId}
                      title={i.title}
                      see={see}
                      onSettled={() => cache?.invalidate(wsKey(see.workspaceId, 'list-recipes'))}
                    />
                  )}
                </div>
              ) : null}
              {i.draftId !== undefined && open === key ? (
                <div className="ask-wait-in">
                  <PageById draftId={i.draftId} title={i.title} see={see} />
                  <button type="button" className="chat-link" onClick={() => void seen(i)}>
                    Got it
                  </button>
                </div>
              ) : null}
              {plan !== undefined && open === key ? (
                <div className="ask-wait-in">
                  <PlanApproval
                    workspaceId={see.workspaceId}
                    plan={plan}
                    canManage={see.canManage}
                    role={see.role}
                    onDecided={() => {
                      setDone((d) => new Set([...d, key]));
                      setOpen(undefined);
                      see.onDecided();
                    }}
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {a.more > 0 ? (
        <button type="button" className="chat-link" onClick={() => see.open('tasks')}>
          and {a.more} more
        </button>
      ) : null}
      {a.atRisk.length + a.did.length > 0 ? (
        <div className="ask-day">
          {a.atRisk.length > 0 ? (
            <section data-tone="risk">
              <h4>
                <Icon name="warn" size={16} /> Worth a look
              </h4>
              <ul>
                {a.atRisk.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {a.did.length > 0 ? (
            <section data-tone="done">
              <h4>
                <Icon name="check" size={16} /> XO did, since yesterday
              </h4>
              <ul>
                {a.did.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type Does = { readonly art: ArtName; readonly name: string; readonly line: string } & (
  { readonly to: Section; readonly tab?: SettingsTab } | { readonly ask: string } | { readonly fill: string }
);
/** Everything XO does, by what somebody wants. Short enough to be seen at once. */
export const EVERYTHING: readonly { readonly want: string; readonly does: readonly Does[] }[] = [
  {
    want: 'See how things stand',
    does: [
      { art: 'numbers', name: 'Ask your numbers', line: 'A question in, a picture out', fill: 'How much ' },
      { art: 'waiting', name: 'What needs me', line: 'Decide it right in the chat', ask: 'What needs my attention today?' },
      { art: 'goal', name: 'Goals', line: 'Measured every day', to: 'goals' },
      { art: 'business', name: 'Your business', line: 'How XO sees it', to: 'whatxoknows' },
    ],
  },
  {
    want: 'Hand work over',
    does: [
      { art: 'work', name: 'Say what you want', line: 'See the ways, pick one', fill: 'I want ' },
      {
        art: 'table',
        name: 'After a meeting',
        line: 'Paste the notes. See who has what',
        fill: 'Notes from our meeting:\n',
      },
      {
        art: 'stations',
        name: 'Keep track of it',
        line: 'Say what it is about. Then say the news',
        fill: 'Keep track of ',
      },
      {
        art: 'wall',
        name: 'The way we do it',
        line: 'Paste a checklist. See if it was done',
        fill: 'Make a checklist for ',
      },
      {
        art: 'line',
        name: 'A whole job',
        line: 'First step to last, seen through',
        fill: 'Email everyone who , remind them after a week, then tell me who is left',
      },
      {
        art: 'slope',
        name: 'What if?',
        line: 'Say the numbers. Pull one, and see',
        fill: 'How many tickets at £12 cover a band for £600 and a hall for £250?',
      },
      {
        art: 'towers',
        name: 'Which one to take',
        line: 'Drop the quotes. See what tips it',
        fill: 'Help me decide between ',
      },
      {
        art: 'rope',
        name: 'On the way to a day',
        line: 'Paste a plan. See what holds it',
        fill: 'Make a plan to ',
      },
      {
        art: 'rota',
        name: 'Who does what, when',
        line: 'A rota, tables, turns, slots',
        fill: 'Make next week’s rota for ',
      },
      {
        art: 'people',
        name: 'Get it from people',
        line: 'Each gets a page. The list fills',
        fill: 'Get everyone’s ',
      },
      {
        art: 'crowd',
        name: 'What people say',
        line: 'Reviews, answers, comments: seen as a crowd',
        fill: 'What do people say? ',
      },
      {
        art: 'fineprint',
        name: 'The small print',
        line: 'Drop a letter or a contract. See what counts',
        fill: 'What does this want from me?',
      },
      { art: 'papers', name: 'Papers into a table', line: 'Drop a pile. One row each', fill: 'Make a table of these papers' },
      { art: 'sheet', name: 'Put a file right', line: 'Drop it in. See every change', fill: 'Clean up this file' },
      { art: 'beside', name: 'What changed?', line: 'Between two files', fill: 'What changed between these two files?' },
      { art: 'page', name: 'Write it', line: 'With your own facts in it', fill: 'Write ' },
      { art: 'numbers', name: 'Tell me when', line: 'Said once, when it happens', fill: 'Tell me when ' },
      { art: 'waiting', name: 'What is going on', line: 'All XO keeps going', ask: 'What is running?' },
      { art: 'beside', name: 'Try it side by side', line: 'Until you trust it', to: 'sidebyside' },
      { art: 'follow', name: 'Follow up', line: 'Until there is an answer', to: 'followup' },
      { art: 'dates', name: 'Due dates', line: 'Work that comes back', to: 'duedates' },
    ],
  },
  {
    want: 'Keep things right',
    does: [
      { art: 'document', name: 'Finished documents', line: 'Say when a figure is out of date', to: 'finished' },
      { art: 'memory', name: 'Team memory', line: 'What everybody should know', to: 'teammemory' },
      { art: 'company', name: 'Companies', line: 'One page for each', to: 'companies' },
      { art: 'goal', name: 'What XO did', line: 'Counted, month by month', ask: 'What did XO do this month?' },
      { art: 'exception', name: 'Exceptions', line: 'Your calls, with the reason', to: 'exceptions' },
      { art: 'proof', name: 'Proofs', line: 'Checked by anybody', to: 'proofs' },
    ],
  },
  {
    want: 'Connect what you use',
    does: [
      { art: 'files', name: 'Files and folders', line: 'Drop them or connect a drive', to: 'connect' },
      { art: 'apps', name: 'Apps', line: 'The address you gave Claude', to: 'apps' },
      { art: 'mail', name: 'XO by email', line: 'Write to it like a colleague', to: 'settings', tab: 'XO by email' },
      { art: 'assistant', name: 'Inside your assistant', line: 'XO in Claude or ChatGPT', to: 'settings', tab: 'Your assistant' },
    ],
  },
  {
    want: 'Move in, or out',
    does: [
      { art: 'bring', name: 'Bring it with you', line: 'From Claude or ChatGPT', to: 'bringover' },
      { art: 'dates', name: 'Bring scheduled tasks', line: 'One tap turns each on', to: 'bringover' },
      { art: 'beside', name: 'Moving over', line: 'What is still done there', to: 'moving' },
      { art: 'leave', name: 'Take it all with you', line: 'One file, no lock-in', to: 'settings', tab: 'Privacy and data' },
    ],
  },
];
export function Everything(props: {
  onOpen: (s: Section, tab?: SettingsTab) => void;
  onAsk: (text: string) => void;
  onFill: (text: string) => void;
  heading?: 'h2' | 'h4';
}) {
  const H = props.heading ?? 'h4';
  return (
    <div className="xo-all">
      {EVERYTHING.map((g) => (
        <section key={g.want} aria-label={g.want}>
          <H>{g.want}</H>
          <ul>
            {g.does.map((d) => (
              <li key={d.name}>
                <button
                  type="button"
                  onClick={() => ('to' in d ? props.onOpen(d.to, d.tab) : 'ask' in d ? props.onAsk(d.ask) : props.onFill(d.fill))}
                >
                  {ART[d.art]}
                  <b>{d.name}</b>
                  <span>{d.line}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** ADR 0130 — an app's address was pasted into the chat. */
export function PlugCard(props: { host: string; see: SeeActions }) {
  return (
    <div className="ask-plug">
      {ART.apps}
      <div>
        <h4>{props.host}</h4>
        <p>
          {props.see.canManage
            ? 'XO can look things up in it and keep them up to date.'
            : 'Somebody who manages this workspace can plug it in.'}
        </p>
      </div>
      <button type="button" className="ask-wait-go" disabled={!props.see.canManage} onClick={() => props.see.plug(props.host)}>
        Plug it in
      </button>
    </div>
  );
}
