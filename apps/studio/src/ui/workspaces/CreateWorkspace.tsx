import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Workspace } from '../../platform/wire';
import { roleLabel } from '../../domain/access';
import { checkEmail } from '../signin/SignInPage';
import { Glyph, REGION_CHOICES, ScreenFrame, hueOf, initialOf } from './parts';
import { SampleStarter } from './SampleStarter';

export type InviteRole = 'publisher' | 'reviewer' | 'viewer';
export interface NewWorkspace {
  readonly name: string;
  readonly kind: 'team' | 'personal';
  readonly region: string;
  readonly invites: readonly { readonly email: string; readonly role: InviteRole }[];
}

/** An invitation grants at most these; an admin is added deliberately, from the workspace's Members. */
const ROLES: readonly InviteRole[] = ['publisher', 'reviewer', 'viewer'];
const ROLE_MEANS: Readonly<Record<InviteRole, string>> = {
  publisher: 'Can publish workflows and documents.',
  reviewer: 'Reviews and approves before publishing.',
  viewer: 'Read-only access.',
};
const NAME_HINT = 'Name it after the team or area of work, like Operations or Claims.';

export function CreateWorkspace(props: {
  existing: readonly Workspace[];
  email: string | undefined;
  /** Whether this instance sends the invitation by email; otherwise it waits for the person to sign in. */
  emailsInvitations: boolean;
  initial?: { readonly name?: string; readonly kind?: 'team' | 'personal' };
  /** Resolves with a sentence when the workspace could not be made. */
  onCreate: (w: NewWorkspace) => Promise<string | undefined>;
  /** Absent when there is nowhere to go back to. */
  onBack: () => void;
  onSwitchAccount: () => void;
  toasts?: ReactNode;
  /** P-6: a sample was opened as a new workspace. Absent: samples are not offered here. */
  onSample?: (workspaceId: string, name: string) => Promise<void> | void;
}) {
  const [name, setName] = useState(props.initial?.name ?? '');
  const [kind, setKind] = useState<'team' | 'personal'>(props.initial?.kind ?? 'team');
  const [region, setRegion] = useState<string>(REGION_CHOICES[0].id);
  const [invites, setInvites] = useState<NewWorkspace['invites']>([]);
  const [address, setAddress] = useState('');
  const [role, setRole] = useState<InviteRole>('reviewer');
  const [nameError, setNameError] = useState<string | undefined>();
  const [mailError, setMailError] = useState<string | undefined>();
  const [failure, setFailure] = useState<string | undefined>();
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const mailInput = useRef<HTMLInputElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const team = kind === 'team';
  const trimmed = name.trim();

  function checkName(value: string): string | undefined {
    const n = value.trim();
    const problem =
      n === ''
        ? 'Give your workspace a name.'
        : props.existing.some((w) => w.name?.toLowerCase() === n.toLowerCase())
          ? `You already have a workspace called “${n}”. Pick a different name.`
          : undefined;
    setNameError(problem);
    return problem;
  }

  function emailProblem(e: string): string | undefined {
    if (checkEmail(e) !== undefined) return 'That email looks incomplete. Add the domain, like ananya@lawfirm.com.';
    if (e === props.email) return 'That’s your own email. You’re already the Admin.';
    if (invites.some((i) => i.email === e)) return `${e} is already on the list.`;
    return undefined;
  }

  function add() {
    const e = address.trim().toLowerCase();
    if (e === '') return;
    const problem = emailProblem(e);
    setMailError(problem);
    if (problem === undefined) {
      setInvites([...invites, { email: e, role }]);
      setAddress('');
    }
    mailInput.current?.focus();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTried(true);
    setFailure(undefined);
    const badName = checkName(name);
    let badMail = mailError;
    const left = address.trim().toLowerCase();
    if (team && left !== '' && badMail === undefined) {
      badMail = emailProblem(left) ?? 'Press Add to include this email, or clear the field.';
      setMailError(badMail);
    }
    if (badName !== undefined || (team && badMail !== undefined)) {
      setTimeout(() => summary.current?.focus(), 0);
      return;
    }
    setBusy(true);
    const message = await props.onCreate({ name: trimmed, kind, region, invites: team ? invites : [] });
    if (message !== undefined) {
      setBusy(false);
      setFailure(message);
      setTimeout(() => summary.current?.focus(), 0);
    }
  }

  const issues: { text: string; at: React.RefObject<HTMLInputElement> }[] = [
    ...(nameError !== undefined ? [{ text: `Workspace name: ${nameError}`, at: nameInput }] : []),
    ...(team && mailError !== undefined ? [{ text: `Invite: ${mailError}`, at: mailInput }] : []),
    ...(failure !== undefined ? [{ text: failure, at: nameInput }] : []),
  ];
  const chosen = REGION_CHOICES.find((r) => r.id === region)!;
  const mem = team && invites.length > 0 ? `1 member · ${invites.length} invited` : '1 member';
  const steps = [
    'Your workspace is created, empty and private to you.',
    props.emailsInvitations ? 'Invitations go out by email.' : 'People you invite see it when they sign in with that email.',
    'You open it and start adding documents and workflows.',
  ];

  return (
    <ScreenFrame view="create" email={props.email} onHome={props.onBack} onSwitchAccount={props.onSwitchAccount} toasts={props.toasts}>
      <button type="button" className="wk-back" onClick={props.onBack}>
        <Glyph name="back" size={18} />
        Back to workspaces
      </button>
      <div className="wk-top">
        <div>
          <h1>Create a workspace</h1>
          <p>A workspace holds the documents, workflows and people for one team or one area of work.</p>
        </div>
      </div>
      <div className="wk-grid">
        <form
          className="wk-form"
          noValidate
          aria-label="Create a workspace"
          onSubmit={(e) => void submit(e)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') e.currentTarget.requestSubmit();
          }}
        >
          {/* Always present, as in the design: the error summary's place, above the first section. */}
          <div>
            {tried && issues.length > 0 ? (
              <div className="wk-sum" role="alert" tabIndex={-1} ref={summary}>
                <b>
                  {issues.length} thing{issues.length > 1 ? 's' : ''} to fix
                </b>{' '}
                before you can create this workspace:
                <ul>
                  {issues.map((i) => (
                    <li key={i.text}>
                      <a
                        href="#"
                        onClick={(e) => {
                          e.preventDefault();
                          i.at.current?.focus();
                        }}
                      >
                        {i.text}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          <fieldset className="wk-sec">
            <legend>
              <span className="wk-n">1</span>Name it
            </legend>
            <div>
              <label htmlFor="wk-name" className="wk-label">
                Workspace name
              </label>
              <input
                ref={nameInput}
                id="wk-name"
                className="wk-in"
                maxLength={120}
                autoComplete="off"
                placeholder="e.g. Operations"
                value={name}
                aria-invalid={nameError !== undefined}
                aria-describedby="wk-name-hint wk-name-count"
                onChange={(e) => {
                  setName(e.target.value);
                  setFailure(undefined);
                  if (nameError !== undefined) checkName(e.target.value);
                }}
                onBlur={() => {
                  if (name !== '' || tried) checkName(name);
                }}
              />
              <div className="wk-between">
                <div id="wk-name-hint" className="wk-di wk-hint">
                  {nameError !== undefined ? (
                    <span className="wk-err">
                      <Glyph name="alert" size={16} />
                      {nameError}
                    </span>
                  ) : (
                    NAME_HINT
                  )}
                </div>
                <div id="wk-name-count" className="wk-di wk-hint">
                  {name.length} / 120
                </div>
              </div>
            </div>
          </fieldset>

          <fieldset className="wk-sec">
            <legend>
              <span className="wk-n">2</span>Choose a type
            </legend>
            <div className="wk-opt">
              {(
                [
                  ['team', 'Team', 'Shared with people you invite, with roles for publishing and review.'],
                  ['personal', 'Personal', 'Just you. A place to try things before sharing them.'],
                ] as const
              ).map(([value, title, text]) => (
                <label key={value}>
                  <input type="radio" name="wk-type" value={value} checked={kind === value} onChange={() => setKind(value)} />
                  <span>
                    <b>{title}</b>
                    <small>{text}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="wk-sec">
            <legend>
              <span className="wk-n">3</span>Pick a data region
            </legend>
            {/* The platform records the region and an admin can change it; it does not by itself decide where bytes are kept. */}
            <div className="wk-di wk-lift">
              The region this workspace’s documents and workflow data are meant to stay in. An admin can change it in Settings.
            </div>
            <div className="wk-opt">
              {REGION_CHOICES.map((r) => (
                <label key={r.id}>
                  <input type="radio" name="wk-region" value={r.id} checked={region === r.id} onChange={() => setRegion(r.id)} />
                  <span>
                    <b>{r.area}</b>
                    <small>{r.city}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="wk-sec" disabled={!team}>
            <legend>
              <span className="wk-n">4</span>Invite teammates<span className="wk-di wk-optional">Optional</span>
            </legend>
            <div className="wk-ir">
              <input
                ref={mailInput}
                className="wk-in"
                type="email"
                inputMode="email"
                autoComplete="off"
                placeholder="name@company.com"
                aria-label="Teammate email"
                aria-describedby="wk-mail-hint"
                aria-invalid={mailError !== undefined}
                value={address}
                onChange={(e) => {
                  setAddress(e.target.value);
                  setMailError(undefined);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                    e.preventDefault();
                    add();
                  }
                }}
              />
              <select className="wk-in" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as InviteRole)}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {roleLabel(r)}
                  </option>
                ))}
              </select>
              <button type="button" className="wk-btn" onClick={add}>
                <Glyph name="plus" size={16} />
                Add
              </button>
            </div>
            <div id="wk-mail-hint" className="wk-di">
              {!team ? (
                'Personal workspaces are just for you. Switch to Team to invite people.'
              ) : mailError !== undefined ? (
                <span className="wk-err">
                  <Glyph name="alert" size={16} />
                  {mailError}
                </span>
              ) : (
                <>
                  <b>{roleLabel(role)}:</b> {ROLE_MEANS[role]}
                </>
              )}
            </div>
            {team && invites.length > 0 ? (
              <div className="wk-chips">
                {invites.map((i) => (
                  <span key={i.email} className="wk-chip">
                    {i.email} <span className="wk-mu">· {roleLabel(i.role)}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${i.email}`}
                      onClick={() => {
                        setInvites(invites.filter((x) => x.email !== i.email));
                        mailInput.current?.focus();
                      }}
                    >
                      <Glyph name="x" size={14} stroke={2} />
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="wk-di">
              {props.emailsInvitations
                ? 'They get an email invitation. You can invite more people later.'
                : 'They see the invitation when they sign in with that email. You can invite more people later.'}
            </div>
          </fieldset>

          <div className="wk-bar">
            <span className="wk-di">
              You’ll be the Admin of this workspace.{' '}
              <span className="wk-keys">
                <kbd>Ctrl</kbd> <kbd>Enter</kbd> creates it.
              </span>
            </span>
            <span className="wk-actions">
              <button type="button" className="wk-btn wk-txt" onClick={props.onBack}>
                Cancel
              </button>
              <button type="submit" className="wk-btn wk-pri wk-lg" disabled={busy}>
                {busy ? (
                  <>
                    <span className="wk-sp" />
                    Creating…
                  </>
                ) : (
                  'Create workspace'
                )}
              </button>
            </span>
          </div>
        </form>

        <aside className="wk-side">
          {props.onSample !== undefined ? <SampleStarter onOpened={props.onSample} /> : null}
          <section className="wk-card wk-preview" aria-label="Preview">
            <div className="wk-di">How it will appear in your list</div>
            <div className="wk-row" aria-hidden="true">
              <span className={`wk-av ${trimmed === '' ? 'wk-empty' : 'wk-hue'}`} style={{ '--h': hueOf(trimmed) } as React.CSSProperties}>
                {trimmed === '' ? '?' : initialOf(trimmed)}
              </span>
              <span className="wk-grow">
                <span className={trimmed === '' ? 'wk-tt wk-mu' : 'wk-tt'}>
                  {trimmed === '' ? 'Untitled workspace' : trimmed}
                  <span className="wk-tag">{team ? 'Team' : 'Personal'}</span>
                </span>
                <span className="wk-meta">
                  <span>
                    <Glyph name="users" />
                    {mem}
                  </span>
                  <span>
                    <Glyph name="globe" />
                    {chosen.area} · {chosen.city}
                  </span>
                  <span>
                    <Glyph name="cal" />
                    Created today
                  </span>
                </span>
              </span>
              <span className="wk-pill wk-hue" style={{ '--h': 175 } as React.CSSProperties}>
                Admin
              </span>
            </div>
          </section>
          <section className="wk-card">
            <h2>What happens next</h2>
            <ol className="wk-steps">
              {steps.map((s, i) => (
                <li key={s}>
                  <span className="wk-n">{i + 1}</span>
                  {s}
                </li>
              ))}
            </ol>
          </section>
        </aside>
      </div>
    </ScreenFrame>
  );
}
