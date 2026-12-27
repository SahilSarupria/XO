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
      void upload(file, (sent, total) => patch(key, { progress: total > 0 ? sent / total : 0 })).then((r) => {
        if (r.ok) patch(key, { state: 'ready', progress: 1, sourceId: r.sourceId });
        else patch(key, { state: 'failed', why: r.problem.message });
      });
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
      const room = MAX_FILES - items.length;
      const tooBig = list.filter((f) => f.size > MAX_BYTES);
      const fit = list.filter((f) => f.size <= MAX_BYTES && f.size > 0);
      const taken = fit.slice(0, Math.max(0, room));
      const reasons: string[] = [];
      if (fit.length > taken.length) reasons.push(`XO reads up to ${MAX_FILES} files with one message.`);
      if (tooBig.length > 0) reasons.push(`${tooBig.map((f) => f.name).join(', ')} is larger than 100 MB.`);
      if (list.some((f) => f.size === 0)) reasons.push('An empty file was left out.');
      setNote(reasons.length > 0 ? reasons.join(' ') : undefined);
      const fresh = taken.map((file) => ({ key: `att-${++n.current}`, file, state: 'uploading' as const, progress: 0 }));
      if (fresh.length === 0) return;
      setItems((all) => [...all, ...fresh]);
      for (const a of fresh) start(a.key, a.file);
    },
    [items.length, start, bring],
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
  if (files.items.length > 0 && files.items.every((a) => /\.(?:csv|xlsx|xlsb)$/i.test(a.file.name))) return sendText('', files.ready);
  if (files.single !== undefined) return chat.analyseSource(files.single.sourceId, files.single.name);
  return sendText(READ_THESE(files.ready.length), files.ready);
}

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
  const full = props.attachments.items.length >= MAX_FILES;
  return (
    <>
      <button
        type="button"
        className={props.className ?? 'att-clip'}
        aria-label={full ? `Attach files (${MAX_FILES} attached, the most one message can carry)` : 'Attach files for XO to read'}
        title={full ? `Up to ${MAX_FILES} files per message` : 'Attach files (or drop them here, or paste)'}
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
  if (items.length === 0 && note === undefined) return null;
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
          <span>Drop to attach. XO reads up to {MAX_FILES} files with your message.</span>
        </div>
      ) : null}
    </div>
  );
}

/** Under a person's message: the files that went with it. */
export function SentDocuments(props: { documents: readonly SentDocumentView[] }) {
  if (props.documents.length === 0) return null;
  return (
    <ul className="att-sent" aria-label="Files sent with this message">
      {props.documents.map((d) => (
        <li
          key={d.sourceId}
          className="att-sent-chip"
          title={d.truncated ? 'XO read the first part of this file; it is longer than one message can carry' : d.name}
        >
          <span className="att-kind" aria-hidden="true">
            {(d.name.split('.').pop() ?? '').slice(0, 4).toUpperCase() || 'FILE'}
          </span>
          {d.name}
          {d.truncated ? <span className="att-cut"> · first part</span> : null}
          {d.ocr === true ? <span className="att-cut"> · read from the image</span> : null}
          {d.linked !== undefined ? (
            <span className="att-link">
              {' '}
              · about {d.linked.label ?? d.linked.value} in {d.linked.list}
            </span>
          ) : d.names !== undefined && d.names.length > 0 ? (
            <span className="att-cut"> · names {d.names.join(', ')}; not linked to one</span>
          ) : null}
        </li>
      ))}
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
