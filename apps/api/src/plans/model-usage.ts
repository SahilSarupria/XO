/**
 * O6 — model use metered in tokens and money, per workspace (and so per organisation), per purpose and per run.
 *
 * Every governed model call records, after the provider answers: the provider, the model, the purpose (chat, document reading,
 * rule reading, need matching, a workflow's model step), the input and output tokens the provider reported, and, when a run
 * made the call, its id. Money is the tokens times the price the operator configured for that model (`config/model-prices.json`,
 * or the file `XO_MODEL_PRICES_FILE` names), per million tokens; a model with no price is metered in tokens and shown as "no
 * price set", never guessed.
 *
 * Kept per workspace and calendar month (UTC) in `state/model-usage/<YYYY-MM>.json`, written atomically under a per-file queue;
 * runs are kept per month too (the 2,000 most recent run ids). Counts only: no prompt, answer or value is ever stored.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

export interface UsageLine {
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Cost in micro-units of the price table's currency; absent when a call of it had no price. */
  readonly costMicros?: number;
  /** Calls whose model has no configured price. */
  readonly unpriced?: number;
}

export interface MonthUsage {
  readonly month: string;
  readonly currency: string;
  readonly total: UsageLine;
  readonly byModel: Readonly<Record<string, UsageLine>>;
  readonly byPurpose: Readonly<Record<string, UsageLine>>;
  readonly byRun: Readonly<Record<string, UsageLine>>;
}

export interface PriceTable {
  readonly currency: string;
  /** `provider/model` (or `provider/*`) → price per million tokens. */
  readonly prices: Readonly<Record<string, { readonly inputPerMillion: number; readonly outputPerMillion: number }>>;
}

const SHIPPED_PRICES = new URL('../../config/model-prices.json', import.meta.url).pathname;
const MAX_RUNS = 2000;

const priceCache = new Map<string, PriceTable>();
export async function loadPrices(env: Readonly<Record<string, string | undefined>> = process.env): Promise<PriceTable> {
  const file = (env['XO_MODEL_PRICES_FILE'] ?? '').trim() || SHIPPED_PRICES;
  const hit = priceCache.get(file);
  if (hit !== undefined) return hit;
  let t: PriceTable = { currency: 'USD', prices: {} };
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as Partial<PriceTable>;
    const prices: Record<string, { inputPerMillion: number; outputPerMillion: number }> = {};
    for (const [k, p] of Object.entries(v.prices ?? {}))
      if (Number.isFinite(p?.inputPerMillion) && Number.isFinite(p?.outputPerMillion) && p.inputPerMillion >= 0 && p.outputPerMillion >= 0)
        prices[k.toLowerCase()] = { inputPerMillion: p.inputPerMillion, outputPerMillion: p.outputPerMillion };
    t = { currency: typeof v.currency === 'string' && /^[A-Z]{3}$/.test(v.currency) ? v.currency : 'USD', prices };
  } catch {
    /* no table: tokens only */
  }
  priceCache.set(file, t);
  return t;
}

export function priceOf(t: PriceTable, provider: string, model: string): { inputPerMillion: number; outputPerMillion: number } | undefined {
  const p = provider.toLowerCase();
  return t.prices[`${p}/${model.toLowerCase()}`] ?? t.prices[`${p}/*`];
}

const add = (a: UsageLine | undefined, b: UsageLine): UsageLine => {
  const cost = (a?.costMicros ?? 0) + (b.costMicros ?? 0);
  const unpriced = (a?.unpriced ?? 0) + (b.unpriced ?? 0);
  return {
    calls: (a?.calls ?? 0) + b.calls,
    inputTokens: (a?.inputTokens ?? 0) + b.inputTokens,
    outputTokens: (a?.outputTokens ?? 0) + b.outputTokens,
    ...(a?.costMicros !== undefined || b.costMicros !== undefined ? { costMicros: cost } : {}),
    ...(unpriced > 0 ? { unpriced } : {}),
  };
};

const fileOf = (dataConfig: WorkspaceDataConfig, workspaceId: string, month: string) =>
  join(dataConfig.dataRootDir, workspaceId, 'state', 'model-usage', `${month}.json`);

const queues = new Map<string, Promise<unknown>>();

async function readMonth(f: string, month: string, currency: string): Promise<MonthUsage> {
  try {
    return JSON.parse(await readFile(f, 'utf8')) as MonthUsage;
  } catch {
    return { month, currency, total: { calls: 0, inputTokens: 0, outputTokens: 0 }, byModel: {}, byPurpose: {}, byRun: {} };
  }
}

/** Records one answered model call. Never throws: metering must not fail the work it measures. */
export async function recordModelUsage(
  dataConfig: WorkspaceDataConfig,
  workspace: WorkspaceRecord,
  call: {
    readonly purpose: string;
    readonly provider: string;
    readonly model: string;
    readonly usage: { readonly inputTokens: number; readonly outputTokens: number };
    readonly runId?: string;
  },
  env: Readonly<Record<string, string | undefined>> = process.env,
  at: Date = new Date(),
): Promise<void> {
  try {
    const prices = await loadPrices(env);
    const price = priceOf(prices, call.provider, call.model);
    const inT = Math.max(0, Math.round(call.usage.inputTokens || 0));
    const outT = Math.max(0, Math.round(call.usage.outputTokens || 0));
    const line: UsageLine = {
      calls: 1,
      inputTokens: inT,
      outputTokens: outT,
      ...(price !== undefined ? { costMicros: Math.round(inT * price.inputPerMillion + outT * price.outputPerMillion) } : { unpriced: 1 }),
    };
    const month = at.toISOString().slice(0, 7);
    const f = fileOf(dataConfig, workspace.workspaceId, month);
    const run = (queues.get(f) ?? Promise.resolve()).then(async () => {
      const m = await readMonth(f, month, prices.currency);
      const modelKey = `${call.provider}/${call.model}`;
      let byRun = { ...m.byRun };
      if (call.runId !== undefined) {
        byRun[call.runId] = add(byRun[call.runId], line);
        const ids = Object.keys(byRun);
        if (ids.length > MAX_RUNS) byRun = Object.fromEntries(Object.entries(byRun).slice(ids.length - MAX_RUNS));
      }
      const next: MonthUsage = {
        month,
        currency: m.currency,
        total: add(m.total, line),
        byModel: { ...m.byModel, [modelKey]: add(m.byModel[modelKey], line) },
        byPurpose: { ...m.byPurpose, [call.purpose]: add(m.byPurpose[call.purpose], line) },
        byRun,
      };
      await mkdir(join(f, '..'), { recursive: true });
      const tmp = `${f}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify(next), { mode: 0o600 });
      await rename(tmp, f);
    });
    queues.set(
      f,
      run.catch(() => undefined),
    );
    await run;
  } catch {
    /* metering is best effort */
  }
}

export async function workspaceModelUsage(dataConfig: WorkspaceDataConfig, workspaceId: string, month: string): Promise<MonthUsage> {
  const prices = await loadPrices();
  return readMonth(fileOf(dataConfig, workspaceId, month), month, prices.currency);
}

/** The months' usage of several workspaces added together (an organisation's). */
export function sumUsage(months: readonly MonthUsage[], month: string, currency: string): Omit<MonthUsage, 'byRun'> {
  let total: UsageLine = { calls: 0, inputTokens: 0, outputTokens: 0 };
  const byModel: Record<string, UsageLine> = {};
  const byPurpose: Record<string, UsageLine> = {};
  for (const m of months) {
    total = add(total, m.total);
    for (const [k, v] of Object.entries(m.byModel)) byModel[k] = add(byModel[k], v);
    for (const [k, v] of Object.entries(m.byPurpose)) byPurpose[k] = add(byPurpose[k], v);
  }
  return { month, currency, total, byModel, byPurpose };
}

/** For display: micro-units to the currency's units, two decimals. */
export const money = (micros: number | undefined): number | null => (micros === undefined ? null : Math.round(micros / 10_000) / 100);
