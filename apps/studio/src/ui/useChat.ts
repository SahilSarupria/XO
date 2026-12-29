import { useCallback, useEffect, useRef, useState } from 'react';
import type { Attachable } from '../domain/chat';
import type { ApiProblem, AskMore } from '../platform/client';
import type { ViewWire } from '../platform/wire-pictures';
import type { AskAnswer, AskContext } from '../platform/wire-ask';
import type { ChatSummary, ChatThreadFull } from '../platform/wire-studio';
import type { WorkflowSummaryView } from '../platform/wire-workflows';
import { useSession } from './session';

export type UploadOutcome = { readonly ok: true; readonly sourceId: string } | { readonly ok: false; readonly problem: ApiProblem };

/** A question whose answer was not a chat reply (a card, not a saved message): shown under the conversation until dismissed. */
export interface AskedTurn {
  readonly id: string;
  readonly question: string;
  readonly answer: Exclude<AskAnswer, { kind: 'answer' }>;
}

export interface ChatController {
  /** S1-3b: answers that are cards (a document read, a prepared start, a place to go, a refusal). Cleared by New chat or opening a chat. */
  readonly asked: readonly AskedTurn[];
  readonly dismissAsked: (id: string) => void;
  /** Read a document through the Ask box: uploads it, then asks about it. Resolves true when it was read (or refused in words). */
  readonly analyse: (file: File) => Promise<boolean>;
  /** The same for a file already uploaded (attached to the box with no words): what XO found, and whether to use it as a source. */
  readonly analyseSource: (sourceId: string) => Promise<boolean>;
  readonly list:
    | { readonly phase: 'loading' }
    | { readonly phase: 'ready'; readonly threads: readonly ChatSummary[] }
    | { readonly phase: 'error'; readonly problem: ApiProblem; readonly threads?: readonly ChatSummary[] };
  /** Installed XOs (names) that can be attached with @name. Empty until the install list has loaded. */
  readonly attachable: readonly Attachable[];
  readonly activeId: string | undefined;
  readonly thread: ChatThreadFull | undefined;
  readonly loadingThread: boolean;
  /** UW-2: the workflows created from the open conversation (empty when none, or when they cannot be read). */
  readonly workflows: readonly WorkflowSummaryView[];
  readonly sending: boolean;
  /** ADR 0095: the text being sent, shown in the conversation until the platform has saved it with its answer. */
  readonly pending: string | undefined;
  /** Why the last send / open / delete did not happen. Cleared by the next action. */
  readonly problem: ApiProblem | undefined;
  readonly select: (id: string) => void;
  readonly startNew: () => void;
  /**
   * Resolves true when the message was saved and answered; false leaves the person's text for them to resend. `documents` are ids of
   * files already uploaded (ADR 0087): the question is answered from them.
   */
  readonly send: (text: string, attach: readonly string[], documents?: readonly string[], more?: AskMore) => Promise<boolean>;
  /** ADR 0131: the picture a person changed where it stands; the next words are about that one. */
  readonly look: (view: ViewWire | undefined) => void;
  /** What was sent last from this window, as it was typed. */
  readonly typed: () => string;
  /** Upload a file to the workspace so it can be attached to a message. */
  readonly upload: (file: File, onProgress?: (sent: number, total: number) => void) => Promise<UploadOutcome>;
  readonly remove: (id: string) => Promise<void>;
  /** Rate an answer; filed for review, changes no answer. Resolves true when it was recorded. */
  readonly rate: (messageId: string, rating: 'helpful' | 'unhelpful') => Promise<boolean>;
  /** UW-12a: open a conversation with what XO found in the connected folders. Resolves false (with `problem`) when it could not. */
  readonly startDiscovery: () => Promise<boolean>;
  /** UW-12a: confirm or reject a proposed role from a discovery message. */
  readonly decideRole: (connectionId: string, proposalId: string, decision: 'confirmed' | 'rejected') => Promise<boolean>;
}

/** ADR 0172: the code of a page an assistant made is read as text, for the list in it; it is never run. */
export const asRead = (f: File): File => (/\.(?:jsx|tsx|js|mjs|ts|vue|svelte|py)$/i.test(f.name) ? new File([f], `${f.name}.txt`, { type: 'text/plain' }) : f); // prettier-ignore

/**
 * Persisted chat for one workspace. Threads and messages live on the platform and are private to the caller; nothing
 * here is generated locally. The list is read when chat is first needed (`enabled`), not on every workspace view.
 */
export function useChat(
  workspaceId: string,
  enabled: boolean,
  context: AskContext = { place: 'home' },
  onAnswer?: (answer: AskAnswer) => void,
): ChatController {
  // The latest screen context and callback, read when a question is sent, so the box is aware of where the person is NOW.
  const ctxRef = useRef(context);
  ctxRef.current = context;
  const onAnswerRef = useRef(onAnswer);
  onAnswerRef.current = onAnswer;
  const [asked, setAsked] = useState<readonly AskedTurn[]>([]);
  const askedN = useRef(0);
  const onScreen = useRef<ViewWire | undefined>(undefined);
  const typedText = useRef('');
  const typed = useCallback(() => typedText.current, []);
  const look = useCallback((view: ViewWire | undefined) => {
    onScreen.current = view;
  }, []);
  const { client } = useSession();
  const [list, setList] = useState<ChatController['list']>({ phase: 'loading' });
  const [activeId, setActiveId] = useState<string | undefined>();
  const [thread, setThread] = useState<ChatThreadFull | undefined>();
  const [loadingThread, setLoadingThread] = useState(false);
  const [sending, setSending] = useState(false);
  const [pending, setPending] = useState<string | undefined>();
  const [problem, setProblem] = useState<ApiProblem | undefined>();
  const [attachable, setAttachable] = useState<readonly Attachable[]>([]);
  const [workflows, setWorkflows] = useState<readonly WorkflowSummaryView[]>([]);
  const requested = useRef(0);

  const reload = useCallback(async () => {
    const r = await client.listChats(workspaceId);
    setList((prev) =>
      r.ok
        ? { phase: 'ready', threads: r.value }
        : {
            phase: 'error',
            problem: r.problem,
            ...(prev.phase !== 'loading' && prev.threads !== undefined ? { threads: prev.threads } : {}),
          },
    );
  }, [client, workspaceId]);

  useEffect(() => {
    if (!enabled) return;
    void reload();
    void client.listInstalls(workspaceId).then((r) => {
      if (r.ok) setAttachable([...new Set(r.value.map((i) => i.name))].map((n) => ({ id: n, label: n })));
    });
  }, [enabled, reload, client, workspaceId]);

  const select = useCallback(
    (id: string) => {
      const mine = ++requested.current;
      onScreen.current = undefined;
      setActiveId(id);
      setThread(undefined);
      setAsked([]);
      setWorkflows([]);
      setProblem(undefined);
      setLoadingThread(true);
      // Reopening a conversation shows the work it started. A failure here never hides the conversation itself.
      void client.listConversationWorkflows(workspaceId, id).then((w) => {
        if (mine === requested.current && w.ok) setWorkflows(w.value.workflows);
      });
      void client.getChat(workspaceId, id).then((r) => {
        if (mine !== requested.current) return;
        setLoadingThread(false);
        if (r.ok) setThread(r.value);
        else {
          setProblem(r.problem);
          if (r.problem.kind === 'not_found') {
            setActiveId(undefined);
            void reload();
          }
        }
      });
    },
    [client, workspaceId, reload],
  );

  const startNew = useCallback(() => {
    requested.current++;
    onScreen.current = undefined;
    setAsked([]);
    setActiveId(undefined);
    setThread(undefined);
    setWorkflows([]);
    setProblem(undefined);
    setLoadingThread(false);
  }, []);

  const send = useCallback(
    async (
      text: string,
      attach: readonly string[],
      documents: readonly string[] = [],
      more: AskMore = {},
      where: Partial<AskContext> = {},
    ): Promise<boolean> => {
      typedText.current = text;
      const before = onScreen.current;
      onScreen.current = undefined;
      setSending(true);
      setPending(text !== '' ? text : documents.length > 1 ? 'Look at these files' : 'Look at this file');
      setProblem(undefined);
      let id = activeId;
      if (id === undefined) {
        const c = await client.createChat(workspaceId);
        if (!c.ok) {
          setSending(false);
          setPending(undefined);
          setProblem(c.problem);
          return false;
        }
        id = c.value.threadId;
        requested.current++;
        setActiveId(id);
        setThread({ ...c.value, messages: [] });
      }
      // S1-3b: every question goes through the Ask route with where the person is. An answer that is a chat reply is saved in this
      // conversation by the platform; any other kind comes back as a card.
      const mine = requested.current;
      const r = await client.ask(
        workspaceId,
        text,
        { ...ctxRef.current, ...where },
        {
          conversationId: id,
          attach,
          documents,
          more: { ...(before !== undefined ? { before } : {}), ...more },
        },
      );
      if (!r.ok) {
        setSending(false);
        setPending(undefined);
        setProblem(r.problem);
        if (r.problem.kind === 'not_found') {
          setActiveId(undefined);
          setThread(undefined);
        }
        void reload();
        return false;
      }
      const answer = r.value;
      // ADR 0095: every answer, a reply or a card, is saved in the conversation by the platform: the conversation is read back, in
      // its saved order, rather than kept here. A person who opened another conversation meanwhile is not moved back to this one.
      const t = await client.getChat(workspaceId, id);
      if (mine === requested.current) {
        if (t.ok) setThread(t.value);
        else if (answer.kind === 'answer') setProblem(t.problem);
        else {
          // the card could not be read back: shown under the conversation, so it is not lost from view
          const n = ++askedN.current;
          setAsked((a) => [...a, { id: `asked-${n}`, question: text, answer }]);
        }
      }
      setSending(false);
      setPending(undefined);
      onAnswerRef.current?.(answer);
      void reload();
      return true;
    },
    [client, workspaceId, activeId, reload],
  );

  const analyseSource = useCallback(
    // read for what it is, in the conversation like everything else: notes of a meeting are kept as one, any other file is looked at
    async (sourceId: string): Promise<boolean> => send('', [], [sourceId], {}, { documentId: sourceId }),
    [send],
  );

  const analyse = useCallback(
    async (file: File): Promise<boolean> => {
      setSending(true);
      setProblem(undefined);
      const up = await client.uploadSource(workspaceId, file);
      if (!up.ok) {
        setSending(false);
        setProblem(up.problem);
        return false;
      }
      return analyseSource(up.value.sourceId);
    },
    [client, workspaceId, analyseSource],
  );

  const upload = useCallback(
    async (file: File, onProgress?: (sent: number, total: number) => void): Promise<UploadOutcome> => {
      const up = await client.uploadSource(workspaceId, asRead(file), onProgress);
      return up.ok ? { ok: true, sourceId: up.value.sourceId } : { ok: false, problem: up.problem };
    },
    [client, workspaceId],
  );

  const dismissAsked = useCallback((id: string) => setAsked((a) => a.filter((t) => t.id !== id)), []);

  const remove = useCallback(
    async (id: string) => {
      setProblem(undefined);
      const r = await client.deleteChat(workspaceId, id);
      if (!r.ok && r.problem.kind !== 'not_found') {
        setProblem(r.problem);
        return;
      }
      if (id === activeId) startNew();
      await reload();
    },
    [client, workspaceId, activeId, startNew, reload],
  );

  const rate = useCallback(
    async (messageId: string, rating: 'helpful' | 'unhelpful'): Promise<boolean> => {
      if (activeId === undefined) return false;
      const r = await client.rateChatMessage(workspaceId, activeId, messageId, rating);
      if (!r.ok) setProblem(r.problem);
      return r.ok;
    },
    [client, workspaceId, activeId],
  );

  const startDiscovery = useCallback(async (): Promise<boolean> => {
    setProblem(undefined);
    const r = await client.startDiscoveryConversation(workspaceId);
    if (!r.ok) {
      setProblem(r.problem);
      return false;
    }
    requested.current++;
    setActiveId(r.value.threadId);
    setThread(r.value);
    setWorkflows([]);
    void reload();
    return true;
  }, [client, workspaceId, reload]);

  const decideRole = useCallback(
    async (connectionId: string, proposalId: string, decision: 'confirmed' | 'rejected'): Promise<boolean> => {
      const r = await client.decideSourceRole(workspaceId, connectionId, proposalId, decision);
      if (!r.ok) setProblem(r.problem);
      return r.ok;
    },
    [client, workspaceId],
  );

  return {
    asked,
    dismissAsked,
    analyse,
    analyseSource,
    list,
    attachable,
    activeId,
    thread,
    loadingThread,
    workflows,
    sending,
    pending,
    problem,
    select,
    startNew,
    send,
    look,
    typed,
    upload,
    remove,
    rate,
    startDiscovery,
    decideRole,
  };
}
