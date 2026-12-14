/**
 * A7 — when the workspace's main model provider fails, its fallback answers within seconds, and keeps answering while the main one
 * is down.
 *
 * Per process, per provider: a failure (an error the provider is to blame for, or no answer within the failover time while a
 * fallback is configured) opens the provider's circuit for `XO_MODEL_CIRCUIT_SECONDS` (default 60); while open, calls go to the
 * fallback first, without waiting on the failing one. After that time one call tries the main provider again; an answer closes the
 * circuit. A call with a fallback gives the main provider `XO_MODEL_FAILOVER_MS` (default 10,000) to answer before it is abandoned
 * (aborted) and the fallback is asked. With no fallback there is no deadline here: the only provider is given its own time.
 *
 * What the caller did wrong (a bad request, a refusal by XO's own guards, a cancellation) says nothing about the provider's health
 * and is not counted.
 */
import { ErrorCode, XoError } from '@xo/errors';
import type { ProviderRequest, ProviderResponse } from '@xo/ai-core';

interface Health {
  failures: number;
  openUntil: number;
}
const health = new Map<string, Health>();

const num = (v: string | undefined, d: number, min: number, max: number) => {
  const n = Number(v ?? d);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
export const failoverMs = (env: Readonly<Record<string, string | undefined>>) => num(env['XO_MODEL_FAILOVER_MS'], 10_000, 1000, 600_000);
const circuitMs = (env: Readonly<Record<string, string | undefined>>) => num(env['XO_MODEL_CIRCUIT_SECONDS'], 60, 1, 3600) * 1000;

/** Whether calls skip this provider for now (its circuit is open). */
export function circuitOpen(provider: string, now = Date.now()): boolean {
  return (health.get(provider)?.openUntil ?? 0) > now;
}

/** Candidates in the order to try them: those whose circuit is open last (still tried if nothing else answers). */
export function byHealth<T extends { readonly choice: { readonly provider: string } }>(candidates: readonly T[], now = Date.now()): T[] {
  const up = candidates.filter((c) => !circuitOpen(c.choice.provider, now));
  const down = candidates.filter((c) => circuitOpen(c.choice.provider, now));
  return [...up, ...down];
}

const callerFault = (e: unknown): boolean => {
  const code = e instanceof XoError ? e.code : (e as { code?: string } | undefined)?.code;
  return (
    code === ErrorCode.INVALID_ARGUMENT ||
    code === ErrorCode.PRECONDITION_FAILED ||
    (e as { name?: string } | undefined)?.name === 'EgressBoundaryError' ||
    (e as { name?: string } | undefined)?.name === 'LeakGuardError'
  );
};

export function recordSuccess(provider: string): void {
  health.delete(provider);
}
export function recordFailure(provider: string, env: Readonly<Record<string, string | undefined>>, now = Date.now()): void {
  const h = health.get(provider) ?? { failures: 0, openUntil: 0 };
  h.failures++;
  h.openUntil = now + circuitMs(env);
  health.set(provider, h);
}

/** Forgets every provider's health (tests). */
export function resetProviderHealth(): void {
  health.clear();
}

/**
 * One provider attempt: with a fallback still to try, abandoned (aborted) after the failover time. Its outcome updates the
 * provider's health. A timeout is thrown as `AI_PROVIDER_TIMEOUT`.
 */
export async function attempt(
  provider: { readonly complete: (r: ProviderRequest) => Promise<ProviderResponse> },
  providerId: string,
  request: ProviderRequest,
  opts: { readonly fallbackLeft: boolean; readonly env: Readonly<Record<string, string | undefined>> },
  run: (call: () => Promise<ProviderResponse>) => Promise<ProviderResponse> = (call) => call(),
): Promise<ProviderResponse> {
  if (!opts.fallbackLeft) {
    try {
      const res = await run(() => provider.complete(request));
      recordSuccess(providerId);
      return res;
    } catch (e) {
      if (!callerFault(e)) recordFailure(providerId, opts.env);
      throw e;
    }
  }
  const ms = failoverMs(opts.env);
  const ctl = new AbortController();
  const outer = request.signal;
  if (outer !== undefined) {
    if (outer.aborted) ctl.abort(outer.reason);
    else outer.addEventListener('abort', () => ctl.abort(outer.reason), { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl.abort(new Error('failover'));
      reject(new XoError(ErrorCode.AI_PROVIDER_REQUEST_FAILED, `no answer within ${ms} ms; asking the fallback`));
    }, ms);
  });
  try {
    const res = await Promise.race([run(() => provider.complete({ ...request, signal: ctl.signal })), timeout]);
    recordSuccess(providerId);
    return res;
  } catch (e) {
    if (!callerFault(e)) recordFailure(providerId, opts.env);
    throw e;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
