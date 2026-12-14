/**
 * G-2b — the workspace's governed model for the meaning tier of need matching: the same governance as the clause model (G-3b).
 * Only when the workspace turned model steps on; the daily call budget counts every call; under `hosted_tokenised` the need and the
 * catalogue are tokenised before they leave and restored after; a denied, truncated or filtered answer is "{}" (refused by the
 * checks). The reply is only ever a proposal: `proposeByMeaning` checks it and a person chooses.
 */
import { recordModelUsage } from '../plans/model-usage.js';
import { meterModelCall } from '../plans/enforce.js';
import { join } from 'node:path';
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
import type { NeedAsk, NeedModel } from '@xo/pre-execution';
import { loadCredentialsConfig } from '../credentials/credentials.js';
import { chooseModel, ledgerFor } from '../model-steps/host.js';
import { buildDictionary, TokenVaultStore, vaultRetentionDays } from '../protection/data-protection.js';
import { FsSettingsStore } from '../settings/fs-settings-store.js';
import { workspaceStateStore, type WorkspaceDataConfig } from '../workspace/workspace-context.js';
import type { WorkspaceRecord } from '../workspace/workspace.js';

// One literal on one line (the egress seal test checks every template is module-level literal text).
// prettier-ignore
const NEED_MATCHING = defineTemplate('needs/meaning-tier', 'You match ONE need, in a person\'s words, to the capability of a catalogue that does it. Reply with JSON only: {"capabilityId":"<an id from the catalogue>","why":"<one short sentence naming what in that capability does the need>","sure":"high|medium|low"}, or {"capabilityId":null} when no capability in the catalogue does it. Never invent an id. Protected values are placeholders such as NAME_0001: copy them exactly. The record gives the need and the catalogue as lines "<id> | <name> | <description>".');

const NOTHING = '{}';

const asText = (ask: NeedAsk): string =>
  `Need: ${ask.need}\nCatalogue:\n${ask.catalogue.map((c) => `${c.capabilityId} | ${c.name} | ${c.description}`).join('\n')}`;

/** A NeedModel under the workspace's model-step governance, or undefined when model steps are off or no model may be used. */
export async function governedNeedModel(deps: {
  readonly workspace: WorkspaceRecord;
  readonly dataConfig: WorkspaceDataConfig;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly scope: string;
  readonly now?: () => Date;
}): Promise<{ readonly model: NeedModel; readonly stats: () => { calls: number; refused: number } } | undefined> {
  const now = deps.now ?? (() => new Date());
  const settings = await new FsSettingsStore(workspaceStateStore(deps.workspace, deps.dataConfig), deps.workspace.workspaceId).get();
  const mode = settings.modelSteps?.mode ?? 'off';
  const providerFor = deps.dataConfig.models?.providerFor;
  if (mode === 'off' || providerFor === undefined) return undefined;
  const chosen = chooseModel(settings, providerFor, mode);
  if (chosen === undefined) return undefined;
  let vault: TokenVault | undefined;
  let vaults: TokenVaultStore | undefined;
  if (mode === 'hosted_tokenised') {
    const credentials = await (deps.dataConfig.credentials ?? (() => loadCredentialsConfig(deps.dataConfig.dataRootDir, deps.env)))();
    if (credentials === undefined) return undefined;
    vaults = new TokenVaultStore(deps.workspace, deps.dataConfig, credentials, vaultRetentionDays(deps.env));
    vault = await vaults.open(deps.scope, now());
  }
  const scanner = (await buildDictionary(deps.workspace, deps.dataConfig)).scanner;
  const ledger = ledgerFor(join(deps.dataConfig.dataRootDir, deps.workspace.workspaceId, 'model-steps'));
  const daily = settings.modelSteps?.dailyCalls ?? 0;
  let calls = 0;
  let refused = 0;
  const model: NeedModel = async (ask) => {
    // P-3: the organization's plan has a model call left this month
    if (!(await meterModelCall(deps.dataConfig, deps.workspace))) {
      refused++;
      return NOTHING;
    }
    if (!(await ledger.reserve(now(), 1, daily))) {
      refused++;
      return NOTHING;
    }
    calls++;
    let req: ProviderRequest;
    if (vault !== undefined) {
      const rec = tokeniseRecord('need', { need: ask.need, catalogue: asText(ask) }, scanner, vault);
      req = buildEgressRequest({
        model: chosen.choice.model,
        maxOutputTokens: 300,
        temperature: 0,
        messages: [
          { role: 'system', parts: [NEED_MATCHING] },
          { role: 'user', parts: [rec] },
        ],
      });
      await vaults!.save(vault);
    } else {
      req = {
        model: chosen.choice.model,
        maxOutputTokens: 300,
        temperature: 0,
        messages: [
          { role: 'system', content: NEED_MATCHING.text },
          { role: 'user', content: asText(ask) },
        ],
      };
    }
    let text: string;
    try {
      const res = await runWithProtection({ scope: deps.workspace.workspaceId, scanner: async () => scanner }, () =>
        chosen.provider.complete(req),
      );
      // O6: tokens and money, per workspace, purpose and run (best effort; never fails the call)
      await recordModelUsage(deps.dataConfig, deps.workspace, {
        purpose: 'need-matching',
        provider: chosen.choice.provider,
        model: res.modelUsed,
        usage: res.usage,
      });
      if (res.finishReason === 'length' || res.finishReason === 'content_filter') {
        refused++;
        return NOTHING;
      }
      text = res.text;
    } catch (e) {
      if (getInferenceDenial(e) !== undefined) {
        refused++;
        return NOTHING;
      }
      throw e;
    }
    if (vault === undefined) return text;
    try {
      return vault.restoreText(text, 'need matching').text;
    } catch (e) {
      if (e instanceof TokenVaultError) {
        refused++;
        return NOTHING;
      }
      throw e;
    }
  };
  return { model, stats: () => ({ calls, refused }) };
}
