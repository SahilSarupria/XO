import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
} from 'react';
import { isArrival } from '../../arrivals/handover';
import type { UploadOutcome } from '../useChat';
import type { SentDocumentView } from '../../platform/wire-studio';

/**
 * ADR 0087 — files attached to a chat message. Each file is uploaded to the workspace as soon as it is picked (so sending is quick and
 * a failed upload is seen before the message is), then sent with the message as a document id. XO reads at most three files with one
 * message; the platform reads them and keeps only their names in the conversation.
 */
export const MAX_FILES = 3;
/** ADR 0144: papers alone may be a whole pile, because they become a table and are not read out in the chat. */
export const MAX_PAPERS = 40;
const AT_ONCE = 4;
const PAPER = /\.(?:pdf|jpe?g|png|webp|gif|heic|heif)$/i;
export const allPapers = (names: readonly string[]): boolean => names.length > 0 && names.every((n) => PAPER.test(n));
/** The files that go with one message: a pile of papers, or up to three of anything. */
export function fitting(have: readonly string[], more: readonly string[]): number {
  if (have.length === 0 || allPapers(have)) {
    const papers = more.findIndex((n) => !PAPER.test(n));
    const run = papers < 0 ? more.length : papers;
    if (have.length + run > MAX_FILES || papers < 0) return Math.min(run, MAX_PAPERS - have.length);
  }
  return Math.max(0, Math.min(more.length, MAX_FILES - have.length));
}
const MAX_BYTES = 100 * 1024 * 1024;

/** What to do with a download from another assistant that is dropped here: it is brought over, not attached. */
export const BringFiles = createContext<((files: readonly File[]) => void) | undefined>(undefined);

export interface Attachment {
  readonly key: string;
  readonly file: File;
  readonly state: 'uploading' | 'ready' | 'failed';
  /** 0..1 while uploading. */
  readonly progress: number;
  readonly sourceId?: string;
  readonly why?: string;
}

export interface Attachments {
  readonly items: readonly Attachment[];
  /** Ids of the files that finished uploading, in the order they were added. */
  readonly ready: readonly string[];
  /** The one file attached, when exactly one is attached and uploaded. */
  readonly single: { readonly sourceId: string; readonly name: string } | undefined;
  readonly uploading: boolean;
  /** Why the last files were not all added (too many, too large). Cleared by the next add. */
  readonly note: string | undefined;
  readonly add: (files: Iterable<File>) => void;
  readonly remove: (key: string) => void;
  readonly retry: (key: string) => void;
  readonly clear: () => void;
}

export function useAttachments(
  upload: (file: File, onProgress?: (sent: number, total: number) => void) => Promise<UploadOutcome>,
): Attachments {
  const [items, setItems] = useState<readonly Attachment[]>([]);
  const [note, setNote] = useState<string | undefined>();
  const bring = useContext(BringFiles);
  const n = useRef(0);
  const live = useRef(true);
  // a pile goes up a few at a time
  const turn = useRef<{ going: number; readonly next: (() => void)[] }>({ going: 0, next: [] });
  useEffect(() => {
    // set on every mount: a development remount (StrictMode) runs the cleanup once before mounting again
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const patch = useCallback((key: string, change: Partial<Attachment>) => {
    if (live.current) setItems((all) => all.map((a) => (a.key === key ? { ...a, ...change } : a)));
  }, []);

  const start = useCallback(
    (key: string, file: File) => {
      patch(key, { state: 'uploading', progress: 0 });
      const t = turn.current;
      const go = () => {
        t.going++;
        void upload(file, (sent, total) => patch(key, { progress: total > 0 ? sent / total : 0 })).then((r) => {
          t.going--;
          t.next.shift()?.();
          if (r.ok) patch(key, { state: 'ready', progress: 1, sourceId: r.sourceId });
          else patch(key, { state: 'failed', why: r.problem.message });
        });
      };
      if (t.going < AT_ONCE) go();
      else t.next.push(go);
    },
    [upload, patch],
  );

  const add = useCallback(
    (files: Iterable<File>) => {
      const given = [...files];
      const brought = bring === undefined ? [] : given.filter((f) => isArrival(f.name));
      if (brought.length > 0) bring!(brought);
      const list = given.filter((f) => !brought.includes(f));
      if (list.length === 0) return;
      const tooBig = list.filter((f) => f.size > MAX_BYTES);
      const fit = list.filter((f) => f.size <= MAX_BYTES && f.size > 0);
      const have = items.map((a) => a.file.name);
      const taken = fit.slice(
        0,
        fitting(
          have,
          fit.map((f) => f.name),
        ),
      );
      const reasons: string[] = [];
      if (fit.length > taken.length)
        reasons.push(
          allPapers([...have, ...fit.map((f) => f.name)])
            ? `Up to ${MAX_PAPERS} papers with one message. Send these, then add the rest.`
            : `XO reads up to ${MAX_FILES} files with one message, or up to ${MAX_PAPERS} PDFs, scans and photos.`,
        );
      if (tooBig.length > 0) reasons.push(`${tooBig.map((f) => f.name).join(', ')} is larger than 100 MB.`);
      if (list.some((f) => f.size === 0)) reasons.push('An empty file was left out.');
      setNote(reasons.length > 0 ? reasons.join(' ') : undefined);
      const fresh = taken.map((file) => ({ key: `att-${++n.current}`, file, state: 'uploading' as const, progress: 0 }));
      if (fresh.length === 0) return;
      setItems((all) => [...all, ...fresh]);
      for (const a of fresh) start(a.key, a.file);
    },
    [items, start, bring],
  );

  const remove = useCallback((key: string) => {
    setNote(undefined);
    setItems((all) => all.filter((a) => a.key !== key));
  }, []);
  const retry = useCallback(
    (key: string) => {
      const a = items.find((x) => x.key === key);
      if (a !== undefined) start(key, a.file);
    },
    [items, start],
  );
  const clear = useCallback(() => {
    setNote(undefined);
    setItems([]);
  }, []);

  return {
    items,
    ready: items.filter((a) => a.state === 'ready' && a.sourceId !== undefined).map((a) => a.sourceId!),
    uploading: items.some((a) => a.state === 'uploading'),
    single:
      items.length === 1 && items[0]!.state === 'ready' && items[0]!.sourceId !== undefined
        ? { sourceId: items[0]!.sourceId, name: items[0]!.file.name }
        : undefined,
    note,
    add,
    remove,
    retry,
    clear,
  };
}

/**
 * Files sent with no words: lists are looked at for what is wrong in them; one other file is read for what it is (and offered as a source); several are summarised together in the chat.
 * Returns true when the box should be cleared.
 */
export async function sendFilesOnly(
  files: Attachments,
  chat: { analyseSource: (sourceId: string, name: string) => Promise<boolean> },
  sendText: (text: string, documents: readonly string[]) => Promise<boolean>,
): Promise<boolean> {
  // ADR 0139: lists are looked at, and XO shows what it would put right
  if (needsNoWords(files.items.map((a) => a.file.name))) return sendText('', files.ready);
  if (files.single !== undefined) return chat.analyseSource(files.single.sourceId, files.single.name);
  return sendText(READ_THESE(files.ready.length), files.ready);
}

/** Lists are looked at, and a pile of papers becomes a table: no words are needed for either. */
export const needsNoWords = (names: readonly string[]): boolean =>
  (names.length > 0 && names.every((n) => /\.(?:csv|xlsx|xlsb)$/i.test(n))) || (names.length > 1 && allPapers(names));

/** What to ask when several files are sent with no words. */
export const READ_THESE = (count: number) =>
  count === 1
    ? 'What is in this file? Summarise it and point out anything I should check.'
    : 'What is in these files? Summarise each and how they relate.';

const size = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${Math.round(b / 1024)} KB` : `${(b / (1024 * 1024)).toFixed(1)} MB`);

function Clip() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />
    </svg>
  );
}

/** The paperclip: opens the file picker. Disabled when three files are already attached. */
export function AttachButton(props: { attachments: Attachments; className?: string; disabled?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const names = props.attachments.items.map((a) => a.file.name);
  const most = allPapers(names) ? MAX_PAPERS : MAX_FILES;
  const full = names.length >= most;
  return (
    <>
      <button
        type="button"
        className={props.className ?? 'att-clip'}
        aria-label={full ? `Attach files (${most} attached, the most one message can carry)` : 'Attach files for XO to read'}
        title={full ? `Up to ${most} files per message` : 'Attach files (or drop them here, or paste)'}
        disabled={props.disabled === true || full}
        onClick={() => input.current?.click()}
      >
        <Clip />
        {props.label !== undefined ? <span>{props.label}</span> : null}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(e) => {
          const files = e.target.files;
          if (files !== null) props.attachments.add(files);
          e.target.value = '';
        }}
      />
    </>
  );
}

/** The attached files above the box: name, size, upload progress, and a way to remove or retry each. */
export function AttachmentChips(props: { attachments: Attachments }) {
  const { items, note } = props.attachments;
  const [each, setEach] = useState(false);
  if (items.length === 0 && note === undefined) return null;
  const failed = items.filter((a) => a.state === 'failed');
  if (items.length > 4 && !each)
    return (
      <div className="att-row">
        <Heap items={items} onEach={() => setEach(true)} onClear={props.attachments.clear} />
        {failed.length > 0 ? (
          <p className="att-note" role="alert">
            {failed.length === 1 ? `${failed[0]!.file.name} did not go up.` : `${failed.length} did not go up.`}{' '}
            <button type="button" className="att-act" onClick={() => failed.forEach((a) => props.attachments.retry(a.key))}>
              Try again
            </button>
          </p>
        ) : null}
        {note !== undefined ? (
          <p className="att-note" role="status">
            {note}
          </p>
        ) : null}
      </div>
    );
  return (
    <div className="att-row">
      {items.length > 0 ? (
        <ul className="att-chips" aria-label="Files attached to this message">
          {items.map((a) => (
            <li key={a.key} className="att-chip" data-state={a.state}>
              <span className="att-kind" aria-hidden="true">
                {(a.file.name.split('.').pop() ?? '').slice(0, 4).toUpperCase() || 'FILE'}
              </span>
              <span className="att-text">
                <span className="att-name" title={a.file.name}>
                  {a.file.name}
                </span>
                <span className="att-meta">
                  {a.state === 'uploading' ? (
                    <>
                      {a.progress > 0 ? `Uploading ${Math.round(a.progress * 100)}%` : 'Uploading…'}
                      {a.progress > 0 ? (
                        <span className="att-bar" aria-hidden="true">
                          <i style={{ width: `${Math.round(a.progress * 100)}%` }} />
                        </span>
                      ) : null}
                    </>
                  ) : a.state === 'failed' ? (
                    <span className="att-why">{a.why ?? 'Upload failed'}</span>
                  ) : (
                    size(a.file.size)
                  )}
                </span>
              </span>
              {a.state === 'failed' ? (
                <button type="button" className="att-act" onClick={() => props.attachments.retry(a.key)}>
                  Retry
                </button>
              ) : null}
              <button type="button" className="att-x" aria-label={`Remove ${a.file.name}`} onClick={() => props.attachments.remove(a.key)}>
                <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {note !== undefined ? (
        <p className="att-note" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}

/** Many files as the pile they are: how many, and how many of them are here already. */
function Heap(props: { items: readonly Attachment[]; onEach: () => void; onClear: () => void }) {
  const { items } = props;
  const here = items.filter((a) => a.state === 'ready').length;
  const done = items.reduce((s, a) => s + (a.state === 'ready' ? 1 : a.state === 'uploading' ? a.progress * 0.95 : 0), 0) / items.length;
  const papers = allPapers(items.map((a) => a.file.name));
  return (
    <div className="att-heap" role="group" aria-label="Files attached to this message">
      <span className="att-heap-pile" aria-hidden="true">
        {items.slice(0, 5).map((a, i) => (
          <i key={a.key} style={{ transform: `translate(${i * 5}px, ${i % 2 === 0 ? 0 : 3}px) rotate(${(i - 2) * 4}deg)` }} />
        ))}
      </span>
      <span className="att-text">
        <button type="button" className="att-heap-each" onClick={props.onEach}>
          {items.length} {papers ? 'papers' : 'files'}
        </button>
        <span className="att-meta">
          {here < items.length ? (
            <>
              {here} of {items.length} here
              <span className="att-bar" aria-hidden="true">
                <i style={{ width: `${Math.round(done * 100)}%` }} />
              </span>
            </>
          ) : papers ? (
            'Send, and see them as a table'
          ) : (
            'Ready'
          )}
        </span>
      </span>
      <button type="button" className="att-x" aria-label="Remove all files" onClick={props.onClear}>
        <span aria-hidden="true">×</span>
      </button>
    </div>
  );
}

/**
 * Files dropped on, or pasted into, the area it wraps are attached. While files are dragged over it, the area says what dropping will
 * do. Text pasted is left alone.
 */
export function DropArea(props: { attachments: Attachments; className?: string; children: ReactNode; disabled?: boolean }) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
  return (
    <div
      className={`${props.className ?? ''} att-drop`}
      data-over={over}
      onDragEnter={(e) => {
        if (props.disabled === true || !hasFiles(e)) return;
        e.preventDefault();
        depth.current++;
        setOver(true);
      }}
      onDragOver={(e) => {
        if (props.disabled === true || !hasFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => {
        depth.current = Math.max(0, depth.current - 1);
        if (depth.current === 0) setOver(false);
      }}
      onDrop={(e) => {
        if (props.disabled === true || !hasFiles(e)) return;
        e.preventDefault();
        depth.current = 0;
        setOver(false);
        props.attachments.add(Array.from(e.dataTransfer.files));
      }}
      onPaste={(e: ClipboardEvent) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        if (files.length === 0 || props.disabled === true) return;
        e.preventDefault();
        props.attachments.add(files);
      }}
    >
      {props.children}
      {over ? (
        <div className="att-overlay" aria-hidden="true">
          <span>Drop a file, or a pile of papers. Up to {MAX_PAPERS} papers become a table.</span>
        </div>
      ) : null}
    </div>
  );
}

/** Under a person's message: the files that went with it. */
export function SentDocuments(props: { documents: readonly SentDocumentView[] }) {
  const [each, setEach] = useState(false);
  if (props.documents.length === 0) return null;
  const some = each || props.documents.length <= 4 ? props.documents : props.documents.slice(0, 3);
  return (
    <ul className="att-sent" aria-label="Files sent with this message">
      {some.map((d) => (
        <li
          key={d.sourceId}
          className="att-sent-chip"
          title={d.truncated ? 'XO read the first part of this file; it is longer than one message can carry' : d.name}
        >
          <span className="att-kind" aria-hidden="true">
            {(d.name.split('.').pop() ?? '').slice(0, 4).toUpperCase() || 'FILE'}
          </span>
          <span className="att-name">{d.name}</span>
          {d.truncated ? <span className="att-cut"> · first part</span> : null}
          {d.ocr === true ? <span className="att-cut"> · read from the image</span> : null}
          {d.linked !== undefined ? (
            <span className="att-link">
              {' '}
              · about {d.linked.label ?? d.linked.value} in {d.linked.list}
            </span>
          ) : d.names !== undefined && d.names.length > 0 ? (
            <span className="att-cut att-note">names {d.names.join(', ')}; not linked to one</span>
          ) : null}
        </li>
      ))}
      {some.length < props.documents.length ? (
        <li>
          <button type="button" className="att-sent-chip" onClick={() => setEach(true)}>
            and {props.documents.length - some.length} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

/** Under an answer from a hosted model: how many values it never saw. */
export function ProtectedNote(props: { count: number | undefined }) {
  if (props.count === undefined) return null;
  return (
    <p
      className="att-protected"
      title="Names, emails, account numbers and other values XO knows from your files were replaced before the request left, and put back in this answer."
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path d="M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z" />
      </svg>
      {props.count === 0
        ? 'Sent to a hosted model with protection on: nothing in it needed hiding.'
        : `${props.count} protected ${props.count === 1 ? 'value was' : 'values were'} hidden from the hosted model and restored here.`}
    </p>
  );
}
