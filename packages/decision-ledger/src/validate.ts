import { TIERS, type DecisionRecord, type LedgerRecord, type ModelUse, type OutcomeRecord } from './types.js';

/** Ids, kinds, digests: short, no spaces, nothing that reads as a sentence or a value with separators a person would type. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,127}$/;
const KIND = /^[a-z][a-z0-9_]{0,39}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/;

export class LedgerRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerRecordError';
  }
}

const count = (v: unknown, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 1e15) throw new LedgerRecordError(`${what} must be a whole count`);
  return v;
};
const id = (v: unknown, what: string): string => {
  if (typeof v !== 'string' || !ID.test(v)) throw new LedgerRecordError(`${what} must be an id`);
  return v;
};

function modelUse(v: unknown): ModelUse {
  if (typeof v !== 'object' || v === null) throw new LedgerRecordError('model must be an object');
  const m = v as Record<string, unknown>;
  const allowed = ['provider', 'model', 'priced', 'calls', 'inputTokens', 'outputTokens', 'costMicros', 'latencyMs', 'bytesSent'];
  for (const k of Object.keys(m)) if (!allowed.includes(k)) throw new LedgerRecordError(`model has an unknown field ${k}`);
  if (m['priced'] !== undefined && typeof m['priced'] !== 'boolean') throw new LedgerRecordError('model.priced must be true or false');
  return {
    provider: id(m['provider'], 'model.provider'),
    ...(m['model'] !== undefined ? { model: id(m['model'], 'model.model') } : {}),
    ...(m['priced'] !== undefined ? { priced: m['priced'] } : {}),
    calls: count(m['calls'], 'model.calls'),
    inputTokens: count(m['inputTokens'], 'model.inputTokens'),
    outputTokens: count(m['outputTokens'], 'model.outputTokens'),
    costMicros: count(m['costMicros'], 'model.costMicros'),
    latencyMs: count(m['latencyMs'], 'model.latencyMs'),
    bytesSent: count(m['bytesSent'], 'model.bytesSent'),
  };
}

/** The record if it is well formed and carries no content; otherwise throws. Unknown fields are refused, so nothing rides along. */
export function checkRecord(raw: unknown): LedgerRecord {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new LedgerRecordError('a record must be an object');
  const r = raw as Record<string, unknown>;
  if (typeof r['at'] !== 'string' || !ISO.test(r['at'])) throw new LedgerRecordError('at must be an ISO time in UTC');
  if (r['type'] === 'decision') {
    const allowed = [
      'type',
      'id',
      'at',
      'kind',
      'scope',
      'subject',
      'tier',
      'knowledge',
      'model',
      'fingerprint',
      'answer',
      'subjectBytes',
      'decided',
    ];
    for (const k of Object.keys(r)) if (!allowed.includes(k)) throw new LedgerRecordError(`a decision has an unknown field ${k}`);
    if (typeof r['kind'] !== 'string' || !KIND.test(r['kind'])) throw new LedgerRecordError('kind must be a lower-case word');
    if (!TIERS.includes(r['tier'] as DecisionRecord['tier'])) throw new LedgerRecordError('tier must be rule, knowledge, model or person');
    if (typeof r['decided'] !== 'boolean') throw new LedgerRecordError('decided must be true or false');
    const knowledge = r['knowledge'];
    if (knowledge !== undefined && (!Array.isArray(knowledge) || knowledge.length > 32))
      throw new LedgerRecordError('knowledge must be a short list');
    const out: DecisionRecord = {
      type: 'decision',
      id: id(r['id'], 'id'),
      at: r['at'],
      kind: r['kind'],
      scope: id(r['scope'], 'scope'),
      subject: id(r['subject'], 'subject'),
      tier: r['tier'] as DecisionRecord['tier'],
      decided: r['decided'],
      ...(knowledge !== undefined ? { knowledge: (knowledge as unknown[]).map((k) => id(k, 'knowledge')) } : {}),
      ...(r['model'] !== undefined ? { model: modelUse(r['model']) } : {}),
      ...(r['fingerprint'] !== undefined ? { fingerprint: id(r['fingerprint'], 'fingerprint') } : {}),
      ...(r['answer'] !== undefined ? { answer: id(r['answer'], 'answer') } : {}),
      ...(r['subjectBytes'] !== undefined ? { subjectBytes: count(r['subjectBytes'], 'subjectBytes') } : {}),
    };
    if (out.tier === 'knowledge' && (out.knowledge === undefined || out.knowledge.length === 0))
      throw new LedgerRecordError('a knowledge decision names the knowledge it used');
    if (out.tier === 'model' && out.model === undefined) throw new LedgerRecordError('a model decision says what the model call cost');
    return out;
  }
  if (r['type'] === 'outcome') {
    const allowed = ['type', 'id', 'at', 'decision', 'outcome', 'answer', 'compiled'];
    for (const k of Object.keys(r)) if (!allowed.includes(k)) throw new LedgerRecordError(`an outcome has an unknown field ${k}`);
    if (r['outcome'] !== 'confirmed' && r['outcome'] !== 'corrected') throw new LedgerRecordError('outcome must be confirmed or corrected');
    const out: OutcomeRecord = {
      type: 'outcome',
      id: id(r['id'], 'id'),
      at: r['at'],
      decision: id(r['decision'], 'decision'),
      outcome: r['outcome'],
      ...(r['answer'] !== undefined ? { answer: id(r['answer'], 'answer') } : {}),
      ...(r['compiled'] !== undefined ? { compiled: id(r['compiled'], 'compiled') } : {}),
    };
    if (out.outcome === 'corrected' && out.answer === undefined)
      throw new LedgerRecordError('a correction says what the answer should have been');
    return out;
  }
  throw new LedgerRecordError('type must be decision or outcome');
}
