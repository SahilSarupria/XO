/**
 * A1 — the steps of an answer as they happen ("Looking through the workspace's knowledge", "Asking the model", "Checking the
 * answer against its sources"), told to whoever listens to the request (the Ask stream); a request nobody streams notes nothing.
 * Words and step kinds only, never a value, a prompt or a reply.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

export type StepKind = 'understanding' | 'reading' | 'asking' | 'checking' | 'deciding' | 'waiting';
export interface Step {
  readonly kind: StepKind;
  readonly text: string;
  readonly at: string;
}

const listeners = new AsyncLocalStorage<(s: Step) => void>();

export function withProgress<T>(listen: (s: Step) => void, fn: () => Promise<T>): Promise<T> {
  return listeners.run(listen, fn);
}

export function noteStep(kind: StepKind, text: string): void {
  listeners.getStore()?.({ kind, text: text.slice(0, 200), at: new Date().toISOString() });
}
