import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { MyInvitation } from '../../platform/wire-invites';
import { Invitations } from './Invitations';
import { Glyph, ScreenFrame } from './parts';

/** The first time: no workspace yet. Create one with only a name, or join a team. */
export function Welcome(props: {
  email: string | undefined;
  invitations: readonly MyInvitation[];
  onAccept: (i: MyInvitation) => void;
  onDecline: (i: MyInvitation) => void;
  /** Resolves with a sentence when it could not be done. */
  onCreate: (name: string, kind: 'team' | 'personal') => Promise<string | undefined>;
  onMore: (name: string, kind: 'team' | 'personal') => void;
  onJoin: (token: string) => Promise<string | undefined>;
  onSwitchAccount: () => void;
  toasts?: ReactNode;
}) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'team' | 'personal'>('team');
  const [nameError, setNameError] = useState<string | undefined>();
  const [link, setLink] = useState('');
  const [linkError, setLinkError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (name.trim() === '') {
      setNameError('Give your workspace a name.');
      nameInput.current?.focus();
      return;
    }
    setBusy(true);
    const message = await props.onCreate(name.trim(), kind);
    if (message !== undefined) {
      setBusy(false);
      setNameError(message);
    }
  }

  async function join(e: FormEvent) {
    e.preventDefault();
    const v = link.trim();
    // The token is what follows the # of an invitation link; a bare token works too.
    const message = v === '' ? 'Paste the invite link you were sent.' : await props.onJoin(v.slice(v.lastIndexOf('#') + 1));
    setLinkError(message);
    if (message !== undefined) linkInput.current?.focus();
  }

  const error = (text: string) => (
    <span className="wk-err">
      <Glyph name="alert" size={16} />
      {text}
    </span>
  );

  return (
    <ScreenFrame
      view="welcome"
      email={props.email}
      onHome={() => nameInput.current?.focus()}
      onSwitchAccount={props.onSwitchAccount}
      toasts={props.toasts}
    >
      <div className="wk-welcome">
        <h1>Welcome to XO Forge</h1>
        <p>You don’t have a workspace yet. A workspace is where your team’s knowledge becomes capabilities that any AI can run.</p>
      </div>
      <div className="wk-column">
        <Invitations invitations={props.invitations} onAccept={props.onAccept} onDecline={props.onDecline} />
        <form className="wk-card wk-form" noValidate onSubmit={(e) => void create(e)} aria-label="Create your first workspace">
          <h2>Create your first workspace</h2>
          <p className="wk-mu">It only needs a name. You can add people and more afterwards.</p>
          <div>
            <label htmlFor="wk-first" className="wk-label">
              Workspace name
            </label>
            <input
              ref={nameInput}
              id="wk-first"
              className="wk-in"
              maxLength={120}
              autoComplete="off"
              placeholder="e.g. Operations"
              aria-describedby="wk-first-hint"
              aria-invalid={nameError !== undefined || undefined}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(undefined);
              }}
            />
            <div id="wk-first-hint" className="wk-di wk-hint">
              {nameError !== undefined ? error(nameError) : 'Name it after your team or area of work.'}
            </div>
          </div>
          <div className="wk-seg" role="radiogroup" aria-label="Who is it for?">
            {(
              [
                ['team', 'A team'],
                ['personal', 'Just me'],
              ] as const
            ).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={kind === v} onClick={() => setKind(v)}>
                {label}
              </button>
            ))}
          </div>
          <div className="wk-cta">
            <button type="submit" className="wk-btn wk-pri wk-lg" disabled={busy}>
              Create workspace <Glyph name="arrow" size={18} stroke={2.2} />
            </button>
            <button type="button" className="wk-btn wk-txt" onClick={() => props.onMore(name.trim(), kind)}>
              More options: region and invites
            </button>
          </div>
        </form>
        <section className="wk-card">
          <h2 className="wk-join">Joining a team?</h2>
          <p className="wk-mu">Ask an admin to invite {props.email ?? 'you'}, or paste an invite link.</p>
          <form className="wk-ir" noValidate onSubmit={(e) => void join(e)} aria-label="Join with an invite link">
            <input
              ref={linkInput}
              className="wk-in"
              aria-label="Invite link"
              placeholder="Paste invite link"
              aria-describedby="wk-link-hint"
              aria-invalid={linkError !== undefined || undefined}
              value={link}
              onChange={(e) => {
                setLink(e.target.value);
                setLinkError(undefined);
              }}
            />
            <button type="submit" className="wk-btn">
              Join
            </button>
          </form>
          <div id="wk-link-hint" className="wk-di wk-hint">
            {linkError !== undefined
              ? error(linkError)
              : props.invitations.length === 0
                ? 'No invitations yet.'
                : 'Your invitations are above.'}
          </div>
        </section>
      </div>
      <div className="wk-three">
        {[
          ['Add what your experts know', 'Documents, policies and past decisions.'],
          ['Turn it into capabilities', 'Signed workflows that run the same way every time.'],
          ['Run them on any AI', 'Plug a capability into the model you already use.'],
        ].map(([title, text], i) => (
          <div key={title} className="wk-card">
            <span className="wk-n">{i + 1}</span>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        ))}
      </div>
    </ScreenFrame>
  );
}
