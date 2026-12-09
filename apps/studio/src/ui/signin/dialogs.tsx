import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { AlertIcon } from './icons';

/**
 * Two small dialogs the sign-in page opens: single sign-on asks for a work email, the signing key asks for the key. Both wear the
 * sign-in look (dark card, 12px corners, the same field and button shapes) and behave as modal dialogs: focus moves in, Tab stays
 * inside, Escape and the backdrop close, and focus returns to the button that opened them.
 */
function useModal(onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(typeof document === 'undefined' ? null : document.activeElement);
  useEffect(() => {
    const back = opener.current;
    return () => {
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || box.current === null) return;
    const items = Array.from(
      box.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href]'),
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  return { box, onKeyDown };
}

function Frame(props: { title: string; titleId: string; lede: string; ledeId: string; onClose: () => void; children: ReactNode }) {
  const { box, onKeyDown } = useModal(props.onClose);
  return (
    <div className="si-scrim" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div
        ref={box}
        className="si-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={props.titleId}
        aria-describedby={props.ledeId}
        onKeyDown={onKeyDown}
      >
        <h2 id={props.titleId} className="si-dialog-title">
          {props.title}
        </h2>
        <p id={props.ledeId} className="si-dialog-lede">
          {props.lede}
        </p>
        {props.children}
      </div>
    </div>
  );
}

function ErrorLine(props: { id: string; text: string }) {
  return (
    <div id={props.id} role="alert" className="si-err">
      <AlertIcon />
      {props.text}
    </div>
  );
}

export function SsoDialog(props: {
  readonly initialEmail: string;
  readonly onSubmit: (email: string) => Promise<string | undefined>;
  readonly onClose: () => void;
  readonly checkEmail: (v: string) => string | undefined;
}) {
  const id = useId();
  const [email, setEmail] = useState(props.initialEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    const problem = props.checkEmail(trimmed);
    if (problem !== undefined) {
      setError(problem);
      input.current?.focus();
      return;
    }
    setBusy(true);
    setError(undefined);
    const message = await props.onSubmit(trimmed);
    setBusy(false);
    if (message !== undefined) setError(message);
  }

  return (
    <Frame
      title="Single sign-on"
      titleId={`${id}-t`}
      lede="Enter your work email and we’ll take you to your company’s sign-in."
      ledeId={`${id}-l`}
      onClose={props.onClose}
    >
      <form className="si-dialog-form" noValidate onSubmit={(e) => void submit(e)}>
        <label htmlFor={`${id}-email`} className="si-label">
          Work email
        </label>
        <input
          ref={input}
          id={`${id}-email`}
          className="si-input"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          disabled={busy}
          aria-invalid={error !== undefined ? true : undefined}
          aria-describedby={error !== undefined ? `${id}-err` : undefined}
          onChange={(e) => {
            setEmail(e.target.value);
            setError(undefined);
          }}
        />
        {error !== undefined ? <ErrorLine id={`${id}-err`} text={error} /> : null}
        <div className="si-dialog-actions">
          <button type="submit" className="si-btn si-btn-primary" aria-busy={busy || undefined} disabled={busy}>
            {busy ? 'Opening your company’s sign-in…' : 'Continue'}
          </button>
          <button type="button" className="si-btn si-btn-social" onClick={props.onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Frame>
  );
}

export function SigningKeyDialog(props: { readonly onSubmit: (pem: string) => Promise<string | undefined>; readonly onClose: () => void }) {
  const id = useId();
  const [pem, setPem] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => area.current?.focus(), []);

  async function pick(files: FileList | null) {
    const f = files?.[0];
    if (f === undefined) return;
    if (f.size > 8192) {
      setError('That file is too large to be a signing key.');
      return;
    }
    setError(undefined);
    setFileName(f.name);
    setPem(await f.text());
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const attempt = pem;
    // The key is wiped from this page's state the moment it is handed over, whatever happens next.
    setPem('');
    setFileName(undefined);
    const message = await props.onSubmit(attempt);
    setBusy(false);
    if (message !== undefined) setError(message);
  }

  return (
    <Frame
      title="Sign in with a signing key"
      titleId={`${id}-t`}
      lede="Choose your Ed25519 private key file, or paste it below."
      ledeId={`${id}-l`}
      onClose={props.onClose}
    >
      <form className="si-dialog-form" noValidate onSubmit={(e) => void submit(e)}>
        <label htmlFor={`${id}-file`} className="si-label">
          Key file
        </label>
        <input
          id={`${id}-file`}
          className="si-file"
          type="file"
          accept=".pem,.key,.txt,text/plain"
          disabled={busy}
          onChange={(e) => {
            void pick(e.target.files);
            e.target.value = '';
          }}
        />
        {fileName !== undefined ? <span className="si-hint">Loaded {fileName}</span> : null}
        <label htmlFor={`${id}-pem`} className="si-label">
          Or paste the key
        </label>
        <textarea
          ref={area}
          id={`${id}-pem`}
          className="si-textarea"
          rows={5}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          placeholder="-----BEGIN PRIVATE KEY-----"
          value={pem}
          disabled={busy}
          aria-describedby={`${id}-help${error !== undefined ? ` ${id}-err` : ''}`}
          aria-invalid={error !== undefined ? true : undefined}
          onChange={(e) => {
            setPem(e.target.value);
            setError(undefined);
          }}
        />
        <span id={`${id}-help`} className="si-hint">
          Your key never leaves this device. Only a signature is sent.
        </span>
        {error !== undefined ? <ErrorLine id={`${id}-err`} text={error} /> : null}
        <div className="si-dialog-actions">
          <button type="submit" className="si-btn si-btn-primary" aria-busy={busy || undefined} disabled={busy || pem.trim().length === 0}>
            {busy ? 'Signing in…' : 'Sign in with key'}
          </button>
          <button type="button" className="si-btn si-btn-social" onClick={props.onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Frame>
  );
}
