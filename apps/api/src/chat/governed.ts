/**
 * ADR 0087 — the one way chat and Ask reach a model.
 *
 * A model on this instance's own network gets a plain request, and so does a hosted one in `open` residency (development only:
 * the person's words go as written; ADR 0095). In `masked_hosted` a hosted model gets a TYPED
 * request (`@xo/ai-core` egress boundary): the instruction is one of XO's own literal templates,
 * and everything a person typed, every earlier turn and every attached document goes as a tokenised record, each protected value
 * (a name the workspace knows, an account number, a PAN, an email) replaced by a reversible placeholder from the workspace's
 * token vault. The leak guard scans the whole request again before it leaves. The reply is restored from the vault before anyone
 * sees it, so the person reads real names while the provider only ever saw placeholders. The placeholders of a conversation live
 * in that conversation's own vault (ADR 0095).
 *
 * Under `strict_local` (the default) no hosted model is reachable at all: the residency floor no workspace setting can lower.
 */
import { attempt, byHealth } from './provider-health.js';
import { noteModelUse } from '../ask/provenance.js';
import { noteStep } from '../ask/progress.js';
import { recordModelUsage } from '../plans/model-usage.js';
import {
  buildEgressRequest,
  egressOf,
  getInferenceDenial,
  getProviderFailure,
  EgressBoundaryError,
  runWithProtection,
  tokeniseRecord,
  type FixedTemplate,
  type ProviderRequest,
  type ResponseSchemaTemplate,
} from '@xo/ai-core';
import { ErrorCode, XoError } from '@xo/errors';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { meterModelCall } from '../plans/enforce.js';
import { buildDictionary, TokenVaultStore, vaultRetentionDays } from '../protection/data-protection.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { LOCAL_PROVIDER_IDS, type ModelChoice } from '../settings/workspace-settings.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';
import type { ProviderFactory } from './model-provider.js';

export interface GovernedDeps {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly providerFor: ProviderFactory;
  /**
   * ADR 0095: the conversation a call belongs to. Its placeholders live in a vault of that conversation alone, so a value hidden in
   * one conversation is never restored (or even recognised) in another. Without one, the workspace's vault for the purpose.
   */
  readonly conversationId?: string;
}

export interface GovernedCall {
  /** What the model is told to do: one of XO's literal templates (`defineTemplate` at module top). */
  readonly template: FixedTemplate;
  readonly responseSchema?: ResponseSchemaTemplate;
  /**
   * Everything else, as named records of text: what the person typed, earlier turns, documents, reference data. Each is
   * tokenised for a hosted model. Names are plain words (`message`, `conversation`, `document_1`).
   */
  readonly records: readonly { readonly name: string; readonly fields: Readonly<Record<string, string>> }[];
  readonly maxOutputTokens: number;
  readonly temperature?: number;
  /** Why the call is made, for the vault scope and the audit: `chat`, `ask`. */
  readonly purpose: string;
  /** O6/G5: the run it is made for, so its tokens and cost are counted against that run. */
  readonly runId?: string;
  /**
   * X3: ask only this one of the workspace's selected models, never another in its place: a measurement names the model it was
   * made on, so it must not move to the fallback halfway through.
   */
  readonly onlyModel?: { readonly provider: string; readonly model: string };
  /**
   * L7: ask only these of the workspace's selected models (still in the workspace's order, failing over among them): the ones a
   * request was made for, such as the models an XO gives the same expertise to.
   */
  readonly onlyModels?: readonly { readonly provider: string; readonly model: string }[];
  /**
   * X13: `provider/model` → the model to send that model's requests to instead: the same base model with an XO's weight adapter
   * applied (`capabilities/weight-adapters.ts`). Which models may be asked is still decided by the workspace's selection.
   */
  readonly modelAs?: ReadonlyMap<string, string>;
}

export interface GovernedResult {
  readonly text: string;
  readonly provider: string;
  readonly model: string;
  /** True when the request went to a hosted model as a typed, tokenised request. */
  readonly typed: boolean;
  /** Protected values replaced before it left (0 for a plain request). */
  readonly placeholders: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly latencyMs: number;
}

/** How a model is reached: plainly (a model on this server) or as a typed, tokenised request (every hosted model). */
export type Reach = 'plain' | 'typed';

/**
 * The workspace's selected models (primary, then fallback) this instance can reach for chat and Ask, and how. Throws a 412 that
 * says what to change when none can be.
 */
export function reachableModels(
  settings: {
    readonly model: { readonly primary: ModelChoice | null; readonly fallback: ModelChoice | null };
    readonly airGapped?: boolean;
  },
  providerFor: ProviderFactory,
): { readonly choice: ModelChoice; readonly reach: Reach; readonly rawAllowed: boolean }[] {
  const candidates = [settings.model.primary, settings.model.fallback].filter((c): c is ModelChoice => c !== null);
  if (candidates.length === 0)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'no model is selected for this workspace; choose one in Settings → Models and runtime',
    );
  const out: { choice: ModelChoice; reach: Reach; rawAllowed: boolean }[] = [];
  let refusal: string | undefined;
  for (const c of candidates) {
    if (settings.airGapped === true && !LOCAL_PROVIDER_IDS.has(c.provider)) continue;
    const provider = providerFor(c.provider);
    if (provider === undefined) continue;
    const egress = egressOf(provider);
    // a model on this server sees the workspace's own data plainly; a hosted one gets the tokenised request in masked_hosted, so a
    // protected value never leaves as itself (strict_local reaches none)
    if (egress === undefined || egress.locality === 'local') out.push({ choice: c, reach: 'plain', rawAllowed: true });
    // ADR 0095: `open` (development only) sends what it is given: the person's words as they wrote them
    else if (egress.policy.mode === 'open') out.push({ choice: c, reach: 'plain', rawAllowed: true });
    else if (egress.typedAllowed) out.push({ choice: c, reach: 'typed', rawAllowed: egress.rawAllowed });
    else refusal ??= egress.rawRefusal;
  }
  if (out.length === 0)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      refusal !== undefined
        ? `${refusal} Choose a local model for this workspace, or ask the operator to set XO_RESIDENCY=masked_hosted with the provider listed in XO_HOSTED_MODEL_PROVIDERS.`
        : settings.airGapped === true
          ? 'air-gapped mode is on and no selected model runs locally; choose a local model or turn air-gapped mode off'
          : `the selected model provider (${candidates.map((c) => c.provider).join(', ')}) has no server-side credentials configured`,
    );
  return out;
}

/** A plain request renders records the same way a typed one does, so a model sees the same shape either way. */
function plainRecord(r: GovernedCall['records'][number]): string {
  return `Record "${r.name}":\n${JSON.stringify(r.fields)}`;
}

export async function governedText(deps: GovernedDeps, call: GovernedCall): Promise<GovernedResult> {
  const settings = await new FsSettingsStore(workspaceStateStore(deps.workspace, deps.dataConfig), deps.workspace.workspaceId).get();
  // A7: a provider failing just now is tried after the others; with a fallback left, the main one has the failover time to answer
  const only = call.onlyModel;
  const among = call.onlyModels;
  const reachable = byHealth(reachableModels(settings, deps.providerFor)).filter(
    (r) =>
      (only === undefined || (r.choice.provider === only.provider && r.choice.model === only.model)) &&
      (among === undefined || among.some((m) => m.provider === r.choice.provider && m.model === r.choice.model)),
  );
  if (reachable.length === 0)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      `${
        only !== undefined
          ? `${only.provider}/${only.model} is`
          : `${(among ?? []).map((m) => `${m.provider}/${m.model}`).join(', ') || 'none of the models asked for'} ${(among ?? []).length === 1 ? 'is' : 'are'}`
      } no longer a model this workspace can reach (its selection in Settings, or where data may go, changed)`,
    );
  if (!(await meterModelCall(deps.dataConfig, deps.workspace)))
    throw new XoError(ErrorCode.PRECONDITION_FAILED, "this organization's plan has no model calls left this month");
  const dictionary = await buildDictionary(deps.workspace, deps.dataConfig);
  let lastProblem: unknown;
  for (const [index, { choice, reach }] of reachable.entries()) {
    const provider = deps.providerFor(choice.provider)!;
    const sendTo = call.modelAs?.get(`${choice.provider}/${choice.model}`) ?? choice.model;
    let request: ProviderRequest;
    let restore = (s: string): string => s;
    let placeholders = 0;
    if (reach === 'typed') {
      const credentials = await (deps.dataConfig.credentials ?? (() => loadCredentialsConfig(deps.dataConfig.dataRootDir, deps.env)))();
      if (credentials === undefined)
        throw new XoError(
          ErrorCode.PRECONDITION_FAILED,
          'a hosted model needs the token vault to hide protected values, and this instance has no XO_CREDENTIALS_KEY; the operator sets it',
        );
      const vaults = new TokenVaultStore(deps.workspace, deps.dataConfig, credentials, vaultRetentionDays(deps.env));
      const vault = await vaults.open(`${call.purpose}-${deps.conversationId ?? deps.workspace.workspaceId}`, new Date());
      try {
        const parts = call.records.map((r) => tokeniseRecord(r.name, r.fields, dictionary.scanner, vault));
        placeholders = parts.reduce((n, p) => n + p.placeholders, 0);
        request = buildEgressRequest({
          model: sendTo,
          maxOutputTokens: call.maxOutputTokens,
          ...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
          ...(call.responseSchema !== undefined ? { responseSchema: call.responseSchema } : {}),
          messages: [
            { role: 'system', parts: [call.template] },
            { role: 'user', parts },
          ],
        });
      } catch (e) {
        if (e instanceof EgressBoundaryError)
          throw new XoError(ErrorCode.INVALID_ARGUMENT, `this cannot be sent to the model: ${e.message}`);
        throw e;
      }
      // the vault is written only when this request put something in it: a request with nothing to protect leaves no state behind
      if (placeholders > 0) await vaults.save(vault);
      restore = (s) => vault.restoreText(s, call.purpose).text;
    } else {
      request = {
        model: sendTo,
        maxOutputTokens: call.maxOutputTokens,
        ...(call.temperature !== undefined ? { temperature: call.temperature } : {}),
        ...(call.responseSchema !== undefined ? { responseSchema: call.responseSchema.schema } : {}),
        messages: [
          { role: 'system', content: call.template.text },
          { role: 'user', content: call.records.map(plainRecord).join('\n\n') },
        ],
      };
    }
    const started = Date.now();
    try {
      noteStep('asking', `Asking ${choice.model}${reach === 'typed' ? ' (protected values masked)' : ''}`);
      const res = await attempt(provider, choice.provider, request, { fallbackLeft: index < reachable.length - 1, env: deps.env }, (call) =>
        runWithProtection({ scope: deps.workspace.workspaceId, scanner: async () => dictionary.scanner }, call),
      );
      // A3: the answer says which model made it and how many protected values were masked before the request left
      noteModelUse({ provider: choice.provider, model: choice.model, reach: reach === 'typed' ? 'typed' : 'plain' }, placeholders);
      // O6: tokens and money, per workspace, purpose and run (best effort; never fails the call)
      await recordModelUsage(deps.dataConfig, deps.workspace, {
        purpose: call.purpose,
        provider: choice.provider,
        model: res.modelUsed,
        usage: res.usage,
        ...(call.runId !== undefined ? { runId: call.runId } : {}),
      });
      const text = res.text.trim();
      if (text === '') {
        lastProblem = new XoError(ErrorCode.AI_ALL_PROVIDERS_FAILED, `the model returned an empty answer (finish: ${res.finishReason})`);
        logProblem(call.purpose, choice, lastProblem);
        continue;
      }
      return {
        text: restore(text),
        provider: choice.provider,
        model: res.modelUsed,
        typed: reach === 'typed',
        placeholders,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        latencyMs: Date.now() - started,
      };
    } catch (e) {
      lastProblem = e;
      logProblem(call.purpose, choice, e);
    }
  }
  throw lastProblem instanceof XoError
    ? lastProblem
    : new XoError(
        ErrorCode.AI_ALL_PROVIDERS_FAILED,
        `the model did not answer (${reachable.map((r) => r.choice.provider).join(', ')}): ${modelProblem(lastProblem)}. Nothing was saved`,
      );
}

/**
 * Why a model call failed, in words safe to show and log: XO's own messages, the provider adapter's sanitised category and message
 * (they never carry request text), or the leak guard's refusal (kinds and hashes). Never a value from the request.
 */
export function modelProblem(e: unknown): string {
  const denial = getInferenceDenial(e);
  if (denial !== undefined) return denial.message.slice(0, 300);
  const pf = getProviderFailure(e);
  if (pf !== undefined) {
    const msg = pf.providerMessage ?? (e instanceof Error ? e.message : '');
    const status =
      pf.httpStatus !== undefined ? ` (HTTP ${pf.httpStatus}${pf.providerCode !== undefined ? ` ${pf.providerCode}` : ''})` : '';
    return `${pf.category.replace(/_/g, ' ')}${status}: ${msg}`.slice(0, 300);
  }
  if (e instanceof XoError) return e.message.slice(0, 300);
  return e instanceof Error ? e.name : 'unknown error';
}

/** One line in the server log, the same JSON shape as the request log, so an operator sees why a model call failed. */
function logProblem(purpose: string, choice: ModelChoice, e: unknown): void {
  process.stderr.write(
    `${JSON.stringify({
      timestamp: new Date().toISOString(),
      level: 'warn',
      logger: 'xo',
      message: 'model call failed',
      purpose,
      provider: choice.provider,
      model: choice.model,
      reason: modelProblem(e),
    })}\n`,
  );
}
