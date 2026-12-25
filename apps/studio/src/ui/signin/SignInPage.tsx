import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { AuthResult } from '../../auth/oidc';
import type { EmailLinkSent, OAuthProvider, ProviderSupport } from '../../auth/signinApi';
import { PROVIDER_LABEL } from '../../auth/signinApi';
import { CartridgeAnimation } from './CartridgeAnimation';
import { SigningKeyDialog, SsoDialog } from './dialogs';
import { AlertIcon, BuildingIcon, ForgeLogo, GitHubIcon, GoogleIcon, KeyIcon, MailIcon, SpinnerIcon } from './icons';

/**
 * The sign-in page, drawn exactly as the approved design draws it: the form on one half, the animated "plug your business
 * knowledge into any AI" panel on the other (below the form on a phone). It owns what is on screen (the form, sending, the
 * "check your email" screen, the dialogs) and none of the sign-in logic: the caller supplies what each button does.
 */
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_NO_DOMAIN = /^[^\s@]+@[^\s@.]*$/;

/** `undefined` when the address is usable; otherwise the one sentence to show. */
export function checkEmail(value: string): string | undefined {
  const v = value.trim();
  if (v.length <= 254 && EMAIL_OK.test(v)) return undefined;
  if (EMAIL_NO_DOMAIN.test(v) && v.length > 1) return 'That email looks incomplete. Add the domain, like priya@lawfirm.com.';
  return 'Enter a valid email address.';
}

export interface Notice {
  readonly tone: 'danger' | 'info';
  readonly text: string;
}

export interface SignInPageProps {
  readonly notice?: Notice | undefined;
  /** What the server says it offers. Unknown (`undefined`) until it answers, and when it cannot. */
  readonly support: ProviderSupport | undefined;
  readonly onEmail: (email: string) => Promise<AuthResult<EmailLinkSent>>;
  /** Resolves with a sentence when the sign-in could not start or finish; resolves with nothing when the browser is leaving or the person is in. */
  readonly onProvider: (provider: OAuthProvider, email?: string) => Promise<string | undefined>;
  readonly onSigningKey: (pem: string) => Promise<string | undefined>;
  /** Development access-key form, offered only by `?dev=1` (see App). */
  readonly devForm?: ReactNode;
}

type View =
  | { readonly kind: 'form' }
  | {
      readonly kind: 'sent';
      readonly email: string;
      readonly expiresInMinutes: number;
      readonly resendAt: number;
      readonly again: boolean;
    };

function Wordmark(props: { readonly size: number; readonly className: string }) {
  return (
    <div className={props.className}>
      <ForgeLogo size={props.size} />
      <span className="si-wordmark">XO Forge</span>
    </div>
  );
}

export function SignInPage(props: SignInPageProps) {
  const id = useId();
  const [view, setView] = useState<View>({ kind: 'form' });
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [emailError, setEmailError] = useState<{ text: string; field: boolean } | undefined>();
  const [busyProvider, setBusyProvider] = useState<OAuthProvider | undefined>();
  const [providerError, setProviderError] = useState<string | undefined>();
  const [dialog, setDialog] = useState<'sso' | 'key' | undefined>();
  const emailInput = useRef<HTMLInputElement>(null);
  const emailId = `${id}-email`;
  const errId = `${id}-email-err`;

  async function submitEmail(e: FormEvent) {
    e.preventDefault();
    if (sending) return;
    const trimmed = email.trim();
    const problem = checkEmail(trimmed);
    if (problem !== undefined) {
      setEmailError({ text: problem, field: true });
      emailInput.current?.focus();
      return;
    }
    if (props.support?.emailLink === false) {
      setEmailError({ text: 'Email sign-in isn’t set up on this server yet.', field: false });
      return;
    }
    setSending(true);
    setEmailError(undefined);
    setProviderError(undefined);
    const r = await props.onEmail(trimmed);
    setSending(false);
    if (!r.ok) {
      setEmailError({ text: r.failure.message, field: r.failure.kind === 'provider_error' && /valid email/i.test(r.failure.message) });
      return;
    }
    setEmail(trimmed);
    setView({
      kind: 'sent',
      email: trimmed,
      expiresInMinutes: r.value.expiresInMinutes,
      resendAt: Date.now() + r.value.resendAfterSeconds * 1000,
      again: false,
    });
  }

  async function resend() {
    if (view.kind !== 'sent') return;
    const r = await props.onEmail(view.email);
    if (r.ok)
      setView({
        ...view,
        expiresInMinutes: r.value.expiresInMinutes,
        resendAt: Date.now() + r.value.resendAfterSeconds * 1000,
        again: true,
      });
    return r.ok ? undefined : r.failure.message;
  }

  async function provider(p: OAuthProvider) {
    if (busyProvider !== undefined) return;
    setProviderError(undefined);
    if (props.support !== undefined && props.support[p] === false) {
      setProviderError(
        `${PROVIDER_LABEL[p] === 'Single sign-on' ? 'Single sign-on' : PROVIDER_LABEL[p]} sign-in isn’t set up on this server.`,
      );
      return;
    }
    if (p === 'sso') {
      setDialog('sso');
      return;
    }
    setBusyProvider(p);
    const message = await props.onProvider(p);
    setBusyProvider(undefined);
    if (message !== undefined) setProviderError(message);
  }

  const dim = sending;
  return (
    <main className="signin">
      <section className="si-main" aria-label="Sign in">
        <div className="si-docs">
          <a href="#">Docs</a> · <a href="#">Status</a>
        </div>
        <Wordmark size={48} className="si-mbrand" />
        <div className="si-card">
          {view.kind === 'sent' ? (
            <SentScreen
              view={view}
              onResend={resend}
              onDifferent={() => {
                setView({ kind: 'form' });
                setEmailError(undefined);
              }}
            />
          ) : (
            <>
              <div className="si-intro">
                <h1 className="si-h1">Sign in</h1>
                <p className="si-lede">No account yet? Enter your email and we’ll create one.</p>
              </div>
              {props.notice !== undefined ? (
                <div className={`si-notice si-notice-${props.notice.tone}`} role={props.notice.tone === 'danger' ? 'alert' : 'status'}>
                  {props.notice.text}
                </div>
              ) : null}
              <form className="si-block" noValidate onSubmit={(e) => void submitEmail(e)} aria-label="Sign in with email">
                <label htmlFor={emailId} className="si-label">
                  Email
                </label>
                <input
                  ref={emailInput}
                  id={emailId}
                  className={emailError?.field === true ? 'si-input si-input-error' : 'si-input'}
                  type="email"
                  name="email"
                  autoComplete="email"
                  placeholder="you@firm.com"
                  value={email}
                  disabled={sending}
                  aria-invalid={emailError?.field === true ? true : undefined}
                  aria-describedby={emailError !== undefined ? errId : undefined}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setEmailError(undefined);
                  }}
                />
                {emailError !== undefined ? (
                  <div id={errId} role="alert" className="si-err">
                    <AlertIcon />
                    {emailError.text}
                  </div>
                ) : null}
                <button type="submit" className="si-btn si-btn-primary" disabled={sending} aria-busy={sending || undefined}>
                  {sending ? (
                    <>
                      <SpinnerIcon />
                      Sending your link…
                    </>
                  ) : (
                    'Email me a sign-in link'
                  )}
                </button>
                {sending ? (
                  <span role="status" className="si-hint">
                    This takes a few seconds.
                  </span>
                ) : (
                  <span className="si-hint">One link, no password to remember.</span>
                )}
              </form>
              <div className={dim ? 'si-rest si-rest-dim' : 'si-rest'} aria-hidden={dim ? true : undefined}>
                <div className="si-or" role="separator">
                  <span />
                  or
                  <span />
                </div>
                <div className="si-block">
                  <button
                    type="button"
                    className="si-btn si-btn-social"
                    disabled={busyProvider !== undefined}
                    aria-busy={busyProvider === 'github' || undefined}
                    onClick={() => void provider('github')}
                    tabIndex={dim ? -1 : undefined}
                  >
                    {busyProvider === 'github' ? <span className="si-spin" aria-hidden="true" /> : <GitHubIcon />}
                    {busyProvider === 'github' ? 'Opening GitHub…' : 'Continue with GitHub'}
                  </button>
                  <button
                    type="button"
                    className="si-btn si-btn-social"
                    disabled={busyProvider !== undefined}
                    aria-busy={busyProvider === 'google' || undefined}
                    onClick={() => void provider('google')}
                    tabIndex={dim ? -1 : undefined}
                  >
                    {busyProvider === 'google' ? <span className="si-spin" aria-hidden="true" /> : <GoogleIcon />}
                    {busyProvider === 'google' ? 'Opening Google…' : 'Continue with Google'}
                  </button>
                  {providerError !== undefined ? (
                    <div role="alert" className="si-err">
                      <AlertIcon />
                      {providerError}
                    </div>
                  ) : null}
                </div>
                <div className="si-teams">
                  <span className="si-hint">For teams and publishers</span>
                  <div className="si-teams-row">
                    <button
                      type="button"
                      className="si-btn si-btn-ghost"
                      disabled={busyProvider !== undefined}
                      onClick={() => void provider('sso')}
                      tabIndex={dim ? -1 : undefined}
                    >
                      <BuildingIcon /> Single sign-on
                    </button>
                    <button type="button" className="si-btn si-btn-ghost" onClick={() => setDialog('key')} tabIndex={dim ? -1 : undefined}>
                      <KeyIcon /> Signing key
                    </button>
                  </div>
                </div>
              </div>
              <span className="si-legal">
                By continuing you agree to the <a href="#">Terms</a> and <a href="#">Privacy Policy</a>. New to XO? Read{' '}
                <a href="/help/getting-started">getting started</a> or <a href="/help">all help</a>.
              </span>
              {props.devForm}
            </>
          )}
        </div>
      </section>

      <aside className="si-hero">
        <Wordmark size={64} className="si-brand" />
        <div className="si-pitch">
          <h2 className="si-h2 si-h2-lg">Plug your business knowledge into any AI.</h2>
          <CartridgeAnimation />
          <p className="si-tag">
            Like a cartridge in a console: swap the capability, keep the AI. XO Forge turns what your experts know into a signed workflow.
          </p>
        </div>
        <span className="si-registry">
          <span className="si-registry-dot" />
          Registry online
        </span>
      </aside>

      {dialog === 'sso' ? (
        <SsoDialog
          initialEmail={checkEmail(email) === undefined ? email.trim() : ''}
          checkEmail={checkEmail}
          onClose={() => setDialog(undefined)}
          onSubmit={(address) => props.onProvider('sso', address)}
        />
      ) : null}
      {dialog === 'key' ? <SigningKeyDialog onClose={() => setDialog(undefined)} onSubmit={props.onSigningKey} /> : null}
    </main>
  );
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function SentScreen(props: {
  readonly view: Extract<View, { kind: 'sent' }>;
  readonly onResend: () => Promise<string | undefined>;
  readonly onDifferent: () => void;
}) {
  const { view } = props;
  const [now, setNow] = useState(() => Date.now());
  const [resending, setResending] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = (view.resendAt - now) / 1000;
  const waiting = left > 0;

  async function resend() {
    if (waiting || resending) return;
    setResending(true);
    setProblem(undefined);
    const message = await props.onResend();
    setResending(false);
    setNow(Date.now());
    if (message !== undefined) setProblem(message);
  }

  return (
    <>
      <div className="si-sent-icon">
        <MailIcon />
      </div>
      <div role="status" className="si-sent-text">
        <h1 ref={heading} tabIndex={-1} className="si-h1">
          Check your email
        </h1>
        <p className="si-lede si-lede-tight">
          We sent a sign-in link to <span className="si-em">{view.email}</span>. It works once and expires in {view.expiresInMinutes}{' '}
          minutes.
          {view.again ? <span className="si-sr"> A new link was sent.</span> : null}
        </p>
      </div>
      <div className="si-block">
        <button
          type="button"
          className="si-btn si-btn-social"
          disabled={waiting || resending}
          aria-busy={resending || undefined}
          onClick={() => void resend()}
        >
          {waiting ? `Resend link in ${formatClock(left)}` : resending ? 'Sending…' : 'Resend link'}
        </button>
        <button type="button" className="si-btn si-btn-social" onClick={props.onDifferent}>
          Use a different email
        </button>
        {problem !== undefined ? (
          <div role="alert" className="si-err">
            <AlertIcon />
            {problem}
          </div>
        ) : null}
      </div>
      <span className="si-legal">
        Can’t find it? Check your spam folder, or <a href="#">contact support</a>.
      </span>
    </>
  );
}
