import { join } from 'node:path';
import { recordModelUsage } from '../plans/model-usage.js';
import { meterModelCall } from '../plans/enforce.js';
import {
  buildEgressRequest,
  defineTemplate,
  getInferenceDenial,
  runWithProtection,
  tokeniseRecord,
  TokenVaultError,
  type ProviderRequest,
  type TokenVault,
} from '@xo/ai-core';
import type { ClauseModel } from '@xo/compiler';
import { XoError, ErrorCode } from '@xo/errors';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { chooseModel, ledgerFor } from '../model-steps/host.js';
import { buildDictionary, TokenVaultStore, vaultRetentionDays } from '../protection/data-protection.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

/**
 * G-3b (D-C1, D-C9) — the compiler's clause model, governed like a workflow's model step: the workspace setting `modelSteps`
 * decides whether a model may read a manual's sentences and where, the daily call budget is shared with model steps, and a hosted
 * model receives the sentence and its section only as a tokenised record (protected values become the vault's placeholders). Its
 * answer has no authority: placeholders are put back so the compiler can check the quote against the real sentence, and every
 * proposal still passes the compiler's deterministic checks or goes to a person.
 */

// One literal on one line (the egress seal test checks every template is module-level literal text).
// prettier-ignore
const RULE_READING = defineTemplate('rules/clause-reading', 'You turn ONE policy sentence into machine-checkable rules. Reply with JSON only. Reply {"skip":true} if the sentence states no decision rule. Otherwise reply {"quote":"<exact words copied from the sentence>","facts":[{"name":"lower_snake","type":"number|boolean|string","description":"...","enum":["only for strings"]}],"step":<step>,"more":[<further steps the same sentence states, in order>]}. A step is {"kind":"gate","when":"<expr>","decision":"deny|escalate|approve","target":"<who, if escalate>","reason":"..."} or {"kind":"assign","set":{"name":"<expr>"},"when":"<optional: only kinds of case>"} or {"kind":"finish","when":"<expr>","decision":"approve|pay|partial","amount":"<expr>","reason":"..."}. Expressions use numbers, names, quoted strings, == != < <= > >=, && || !, parentheses, cond ? a : b, min, max and round; never the words and, or, not, in. Steps run in document order and the first gate or finish that matches decides; a rule for one kind of case says so in its condition. Copy the quote verbatim; every number in an expression must appear in the quote; an escalation target must appear in the quote; use only declared facts, names defined earlier, or facts you declare. Protected values in the record are placeholders such as EMAIL_0001: copy them exactly. The record gives the sentence, its section, the rest of the section for context only, the declared facts and the defined names.');

export interface GovernedClauseModelDeps {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** The vault scope: one per manual reading, so its placeholders can be erased with it. */
  readonly scope: string;
  readonly now?: () => Date;
}

export interface GovernedClauseModel {
  readonly model: ClauseModel;
  readonly mode: 'local' | 'hosted_tokenised';
  readonly provider: string;
  /** Calls made and refused so far (counts only, for the audit record). */
  readonly stats: () => { readonly calls: number; readonly refused: number; readonly placeholders: number };
}

/**
 * The workspace's clause model, or an error saying why there is none (model steps off, no model, no vault key). Each call is one
 * model request at temperature 0, counted against the workspace's daily budget before it is made; a refused call answers "not a
 * valid proposal", so the sentence stays open for a person instead of failing the reading.
 */
export async function governedClauseModel(deps: GovernedClauseModelDeps): Promise<GovernedClauseModel> {
  const now = deps.now ?? (() => new Date());
  const settings = await new FsSettingsStore(workspaceStateStore(deps.workspace, deps.dataConfig), deps.workspace.workspaceId).get();
  const mode = settings.modelSteps?.mode ?? 'off';
  if (mode === 'off')
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      'reading rules with a model needs model steps on for this workspace (settings: modelSteps.mode "local" or "hosted_tokenised")',
    );
  const providerFor = deps.dataConfig.models?.providerFor;
  if (providerFor === undefined) throw new XoError(ErrorCode.PRECONDITION_FAILED, 'this instance has no model configured');
  const chosen = chooseModel(settings, providerFor, mode);
  if (chosen === undefined)
    throw new XoError(
      ErrorCode.PRECONDITION_FAILED,
      mode === 'local'
        ? 'no selected model runs on this instance’s own network'
        : 'no selected model may receive a typed request under this instance’s residency policy',
    );
  let vault: TokenVault | undefined;
  let vaults: TokenVaultStore | undefined;
  if (mode === 'hosted_tokenised') {
    const credentials = await (deps.dataConfig.credentials ?? (() => loadCredentialsConfig(deps.dataConfig.dataRootDir, deps.env)))();
    if (credentials === undefined)
      throw new XoError(
        ErrorCode.PRECONDITION_FAILED,
        'hosted rule reading needs token vaults, and this instance has no XO_CREDENTIALS_KEY',
      );
    vaults = new TokenVaultStore(deps.workspace, deps.dataConfig, credentials, vaultRetentionDays(deps.env));
    vault = await vaults.open(deps.scope, now());
  }
  const scanner = (await buildDictionary(deps.workspace, deps.dataConfig)).scanner;
  const ledger = ledgerFor(join(deps.dataConfig.dataRootDir, deps.workspace.workspaceId, 'model-steps'));
  const daily = settings.modelSteps?.dailyCalls ?? 0;
  let calls = 0;
  let refused = 0;
  let placeholders = 0;
  const NOT_A_PROPOSAL = '{}';

  const model: ClauseModel = async (prompt, request) => {
    // P-3: the organization's plan has a model call left this month
    if (!(await meterModelCall(deps.dataConfig, deps.workspace))) {
      refused++;
      return NOT_A_PROPOSAL;
    }
    if (!(await ledger.reserve(now(), 1, daily))) {
      refused++;
      return NOT_A_PROPOSAL;
    }
    calls++;
    let req: ProviderRequest;
    if (vault !== undefined) {
      if (request === undefined) {
        refused++;
        return NOT_A_PROPOSAL;
      }
      const rec = tokeniseRecord('sentence', { ...request }, scanner, vault);
      placeholders += rec.placeholders;
      req = buildEgressRequest({
        model: chosen.choice.model,
        maxOutputTokens: 1200,
        temperature: 0,
        messages: [
          { role: 'system', parts: [RULE_READING] },
          { role: 'user', parts: [rec] },
        ],
      });
      await vaults!.save(vault);
    } else {
      req = { model: chosen.choice.model, maxOutputTokens: 1200, temperature: 0, messages: [{ role: 'user', content: prompt }] };
    }
    let text: string;
    try {
      const res = await runWithProtection({ scope: deps.workspace.workspaceId, scanner: async () => scanner }, () =>
        chosen.provider.complete(req),
      );
      // O6: tokens and money, per workspace, purpose and run (best effort; never fails the call)
      await recordModelUsage(deps.dataConfig, deps.workspace, {
        purpose: 'rule-reading',
        provider: chosen.choice.provider,
        model: res.modelUsed,
        usage: res.usage,
      });
      if (res.finishReason === 'length' || res.finishReason === 'content_filter') {
        refused++;
        return NOT_A_PROPOSAL;
      }
      text = res.text;
    } catch (e) {
      if (getInferenceDenial(e) !== undefined) {
        refused++;
        return NOT_A_PROPOSAL;
      }
      throw e;
    }
    if (vault === undefined) return text;
    // Put real values back, so the compiler checks the quote against the real sentence; an invented placeholder voids the answer.
    try {
      return vault.restoreText(text, 'rule reading').text;
    } catch (e) {
      if (e instanceof TokenVaultError) {
        refused++;
        return NOT_A_PROPOSAL;
      }
      throw e;
    }
  };
  return { model, mode, provider: chosen.choice.provider, stats: () => ({ calls, refused, placeholders }) };
}
