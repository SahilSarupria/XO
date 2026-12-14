/**
 * A13 — the Studio conversation's orchestrator (route, ASK, DECIDE, DO, LEARN, CONVERSE) through the typed egress boundary.
 *
 * The orchestrator speaks to a `ConversationModel`. This one sends every call as a typed request (ADR 0087): the system prompt
 * must be one of the orchestrator's own prompts, each a template defined here when the module loads; everything else (earlier
 * turns, the evidence, the person's message) goes as records, tokenised for a hosted model, with placeholders restored in the
 * answer; a structured answer is held to its response schema. A call whose system prompt is not one of those templates is
 * refused, never sent as ordinary text. So a workspace whose only model is a contracted hosted one (`masked_hosted`) gets the
 * whole conversation loop, not a reduced one.
 */
import {
  defineResponseSchema,
  defineTemplate,
  type ConversationResponse,
  type FixedTemplate,
  type ProviderMessage,
  type ResponseSchemaTemplate,
  type StructuredConversationRequest,
  type ConversationRequest,
} from '@xo/ai-core';
import { AiError, ErrorCode } from '@xo/errors';
import {
  ASK_PROMPT,
  ASK_SCHEMA,
  CONVERSE_PROMPT,
  DECIDE_PROMPT,
  DECIDE_SCHEMA,
  LEARN_PROMPT,
  LEARN_SCHEMA,
  PROPOSE_PROMPT,
  PROPOSE_SCHEMA,
  ROUTE_SCHEMA,
  ROUTER_PROMPT,
  type ConversationModel,
} from '@xo/intelligence';
import { err, ok, type Result } from '@xo/types';
import { governedText, modelProblem, type GovernedDeps } from './governed.js';

const TEMPLATES = new Map<string, FixedTemplate>([
  [ROUTER_PROMPT, defineTemplate('intelligence/router', ROUTER_PROMPT)],
  [CONVERSE_PROMPT, defineTemplate('intelligence/converse', CONVERSE_PROMPT)],
  [ASK_PROMPT, defineTemplate('intelligence/ask', ASK_PROMPT)],
  [DECIDE_PROMPT, defineTemplate('intelligence/decide', DECIDE_PROMPT)],
  [PROPOSE_PROMPT, defineTemplate('intelligence/propose', PROPOSE_PROMPT)],
  [LEARN_PROMPT, defineTemplate('intelligence/learn', LEARN_PROMPT)],
]);
const SCHEMAS = new Map<string, ResponseSchemaTemplate>([
  [JSON.stringify(ROUTE_SCHEMA), defineResponseSchema('intelligence/route-answer', ROUTE_SCHEMA)],
  [JSON.stringify(ASK_SCHEMA), defineResponseSchema('intelligence/ask-answer', ASK_SCHEMA)],
  [JSON.stringify(DECIDE_SCHEMA), defineResponseSchema('intelligence/decide-answer', DECIDE_SCHEMA)],
  [JSON.stringify(PROPOSE_SCHEMA), defineResponseSchema('intelligence/propose-answer', PROPOSE_SCHEMA)],
  [JSON.stringify(LEARN_SCHEMA), defineResponseSchema('intelligence/learn-answer', LEARN_SCHEMA)],
]);

const text = (c: ProviderMessage['content']): string => (typeof c === 'string' ? c : String(c));

export function typedConversationModel(deps: GovernedDeps): ConversationModel {
  const call = async (
    req: ConversationRequest,
    schema?: ResponseSchemaTemplate,
  ): Promise<{ text: string; meta: ConversationResponse<string>['meta'] }> => {
    const [system, ...rest] = req.messages;
    const template = system?.role === 'system' ? TEMPLATES.get(text(system.content)) : undefined;
    if (template === undefined)
      throw new AiError(
        ErrorCode.AI_INFERENCE_DENIED,
        'a conversation call whose instructions are not one of XO’s own templates is never sent',
      );
    const last = rest.at(-1);
    const earlier = rest.slice(0, -1);
    const records = [
      ...(earlier.length > 0
        ? [{ name: 'conversation', fields: Object.fromEntries(earlier.map((m, i) => [`turn_${i + 1}`, `${m.role}: ${text(m.content)}`])) }]
        : []),
      { name: 'request', fields: { text: last !== undefined ? text(last.content) : '' } },
    ];
    const res = await governedText(deps, {
      template,
      ...(schema !== undefined ? { responseSchema: schema } : {}),
      records,
      maxOutputTokens: req.maxOutputTokens ?? 800,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      purpose: 'conversation',
    });
    return {
      text: res.text,
      meta: {
        task: req.task,
        providerUsed: res.provider,
        modelUsed: res.model,
        usage: { inputTokens: res.inputTokens, outputTokens: res.outputTokens },
        costUsd: 0, // metered separately in money (O6)
        latencyMs: res.latencyMs,
        attempts: 1,
        candidatesTried: 1,
        finishReason: 'stop',
      },
    };
  };
  const fail = (e: unknown): AiError =>
    e instanceof AiError ? e : new AiError(ErrorCode.AI_ALL_PROVIDERS_FAILED, `the model request failed: ${modelProblem(e)}`);
  return {
    converse: async (req: ConversationRequest): Promise<Result<ConversationResponse<string>, AiError>> => {
      try {
        const r = await call(req);
        return ok({ output: r.text, meta: r.meta });
      } catch (e) {
        return err(fail(e));
      }
    },
    converseStructured: async <T>(req: StructuredConversationRequest): Promise<Result<ConversationResponse<T>, AiError>> => {
      const schema = SCHEMAS.get(JSON.stringify(req.responseSchema));
      if (schema === undefined)
        return err(
          new AiError(ErrorCode.AI_INFERENCE_DENIED, 'a structured conversation call with a schema XO did not define is never sent'),
        );
      try {
        const r = await call(req, schema);
        const body = r.text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
        const output = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1)) as T;
        return ok({ output, meta: r.meta });
      } catch (e) {
        if (e instanceof SyntaxError)
          return err(new AiError(ErrorCode.AI_SCHEMA_VALIDATION_FAILED, 'the answer was not the JSON asked for'));
        return err(fail(e));
      }
    },
  } as ConversationModel;
}
