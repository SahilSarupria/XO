/**
 * ADR 0084–0085 — what Studio reads about what XO learned: how each decision was made (a rule, approved knowledge, a model's
 * checked proposal, a person), what models cost and were sent, the knowledge people compiled and how it held up, a replay of a
 * layout before it is confirmed, and skill packages. Strict where Studio relies on a field. Nothing here knows any industry.
 */
import { arr, bool, num, obj, optStr, str, strArr } from './wire';

export type Tier = 'rule' | 'knowledge' | 'model' | 'person';
export type TierCounts = Readonly<Record<Tier, number>>;

export interface KnowledgeUse {
  readonly knowledge: string;
  readonly uses: number;
  readonly confirmed: number;
  readonly corrected: number;
  readonly lastUsed: string;
}

export interface ValueView {
  readonly decisions: number;
  readonly byTier: TierCounts;
  readonly withoutModelOrPerson: number;
  readonly waiting: number;
  readonly model: {
    readonly calls: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros: number;
    readonly bytesSent: number;
    readonly unpricedCalls: number;
  };
  readonly compiled: number;
  readonly checked: { readonly confirmed: number; readonly corrected: number };
  readonly knowledge: readonly KnowledgeUse[];
  readonly trend: readonly {
    readonly period: string;
    readonly decisions: number;
    readonly byTier: TierCounts;
    readonly modelCalls: number;
  }[];
  readonly toReview: readonly string[];
  readonly comparison?: {
    readonly assumptions: readonly string[];
    readonly calls: number;
    readonly bytesSent: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly costMicros?: number;
    readonly currency?: string;
    readonly saved: { readonly bytes: number; readonly calls: number; readonly costMicros?: number };
  };
}

const tiers = (v: unknown, path: string): TierCounts => {
  const o = obj(v, path);
  return {
    rule: num(o['rule'], `${path}.rule`),
    knowledge: num(o['knowledge'], `${path}.knowledge`),
    model: num(o['model'], `${path}.model`),
    person: num(o['person'], `${path}.person`),
  };
};
const optNum = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function parseValue(body: unknown): ValueView {
  const v = obj(obj(body, 'body')['value'], 'value');
  const m = obj(v['model'], 'value.model');
  const c = obj(v['checked'], 'value.checked');
  const cmp = v['comparison'] === undefined ? undefined : obj(v['comparison'], 'value.comparison');
  return {
    decisions: num(v['decisions'], 'value.decisions'),
    byTier: tiers(v['byTier'], 'value.byTier'),
    withoutModelOrPerson: num(v['withoutModelOrPerson'], 'value.withoutModelOrPerson'),
    waiting: num(v['waiting'], 'value.waiting'),
    model: {
      calls: num(m['calls'], 'model.calls'),
      inputTokens: num(m['inputTokens'], 'model.inputTokens'),
      outputTokens: num(m['outputTokens'], 'model.outputTokens'),
      costMicros: num(m['costMicros'], 'model.costMicros'),
      bytesSent: num(m['bytesSent'], 'model.bytesSent'),
      unpricedCalls: optNum(m['unpricedCalls']) ?? 0,
    },
    compiled: num(v['compiled'], 'value.compiled'),
    checked: { confirmed: num(c['confirmed'], 'checked.confirmed'), corrected: num(c['corrected'], 'checked.corrected') },
    knowledge: arr(v['knowledge'], 'value.knowledge').map((k, i) => {
      const o = obj(k, `knowledge[${i}]`);
      return {
        knowledge: str(o['knowledge'], 'knowledge'),
        uses: num(o['uses'], 'uses'),
        confirmed: num(o['confirmed'], 'confirmed'),
        corrected: num(o['corrected'], 'corrected'),
        lastUsed: str(o['lastUsed'], 'lastUsed'),
      };
    }),
    trend: arr(v['trend'], 'value.trend').map((t, i) => {
      const o = obj(t, `trend[${i}]`);
      return {
        period: str(o['period'], 'period'),
        decisions: num(o['decisions'], 'decisions'),
        byTier: tiers(o['byTier'], 'byTier'),
        modelCalls: num(o['modelCalls'], 'modelCalls'),
      };
    }),
    toReview: v['toReview'] === undefined ? [] : strArr(v['toReview'], 'value.toReview'),
    ...(cmp !== undefined
      ? {
          comparison: {
            assumptions: strArr(cmp['assumptions'], 'comparison.assumptions'),
            calls: num(cmp['calls'], 'comparison.calls'),
            bytesSent: num(cmp['bytesSent'], 'comparison.bytesSent'),
            inputTokens: num(cmp['inputTokens'], 'comparison.inputTokens'),
            outputTokens: num(cmp['outputTokens'], 'comparison.outputTokens'),
            ...(optNum(cmp['costMicros']) !== undefined ? { costMicros: optNum(cmp['costMicros'])! } : {}),
            ...(optStr(cmp['currency'], 'comparison.currency') !== undefined
              ? { currency: optStr(cmp['currency'], 'comparison.currency')! }
              : {}),
            saved: (() => {
              const s = obj(cmp['saved'], 'comparison.saved');
              return {
                bytes: num(s['bytes'], 'saved.bytes'),
                calls: num(s['calls'], 'saved.calls'),
                ...(optNum(s['costMicros']) !== undefined ? { costMicros: optNum(s['costMicros'])! } : {}),
              };
            })(),
          },
        }
      : {}),
  };
}

export interface ReplayView {
  readonly schemaId: string;
  readonly safe: boolean;
  readonly applies: number;
  readonly agrees: number;
  readonly conflicts: number;
  readonly covers: number;
  readonly alsoPlaces: readonly string[];
}

/** A layout's replay before it is confirmed; undefined when XO proposed no columns to check. */
export function parseReplay(body: unknown): ReplayView | undefined {
  const b = obj(body, 'body');
  if (b['replay'] === undefined || b['replay'] === null) return undefined;
  const r = obj(b['replay'], 'replay');
  return {
    schemaId: str(r['schemaId'], 'replay.schemaId'),
    safe: bool(r['safe'], 'replay.safe'),
    applies: num(r['applies'], 'replay.applies'),
    agrees: arr(r['agrees'], 'replay.agrees').length,
    conflicts: arr(r['conflicts'], 'replay.conflicts').length,
    covers: arr(r['covers'], 'replay.covers').length,
    alsoPlaces: strArr(r['alsoPlaces'], 'replay.alsoPlaces'),
  };
}

export interface SkillView {
  readonly id: string;
  readonly status: 'proposed' | 'installed' | 'retired';
  readonly name: string;
  readonly goal: string;
  readonly publisherKeyId: string;
  readonly layouts: readonly { readonly id: string; readonly schemaId: string; readonly decisions: number; readonly confirmed: number }[];
  readonly headers: readonly string[];
  readonly proposedAt: string;
  readonly approvedAt?: string;
  readonly extensionId?: string;
}

export function parseSkill(v: unknown, path = 'skill'): SkillView {
  const o = obj(v, path);
  const status = str(o['status'], `${path}.status`);
  if (status !== 'proposed' && status !== 'installed' && status !== 'retired') throw new Error(`${path}.status is unknown`);
  return {
    id: str(o['id'], `${path}.id`),
    status,
    name: str(o['name'], `${path}.name`),
    goal: str(o['goal'], `${path}.goal`),
    publisherKeyId: str(obj(o['publisher'], `${path}.publisher`)['keyId'], `${path}.publisher.keyId`),
    layouts: arr(o['layouts'], `${path}.layouts`).map((l, i) => {
      const x = obj(l, `${path}.layouts[${i}]`);
      const rec = obj(x['record'], 'record');
      return {
        id: str(x['id'], 'id'),
        schemaId: str(x['schemaId'], 'schemaId'),
        decisions: num(rec['decisions'], 'decisions'),
        confirmed: num(rec['confirmed'], 'confirmed'),
      };
    }),
    headers: strArr(obj(o['discloses'], `${path}.discloses`)['headers'], `${path}.discloses.headers`),
    proposedAt: str(o['proposedAt'], `${path}.proposedAt`),
    ...(optStr(o['approvedAt'], `${path}.approvedAt`) !== undefined ? { approvedAt: optStr(o['approvedAt'], `${path}.approvedAt`)! } : {}),
    ...(optStr(o['extensionId'], `${path}.extensionId`) !== undefined
      ? { extensionId: optStr(o['extensionId'], `${path}.extensionId`)! }
      : {}),
  };
}

export const parseSkills = (body: unknown): SkillView[] =>
  arr(obj(body, 'body')['skills'], 'skills').map((s, i) => parseSkill(s, `skills[${i}]`));

export interface SkillReplayView {
  readonly documents: number;
  readonly recognised: number;
  readonly safe: boolean;
}

export function parseProposedSkill(body: unknown): { skill: SkillView; replay: SkillReplayView } {
  const b = obj(body, 'body');
  const r = obj(b['replay'], 'replay');
  return {
    skill: parseSkill(b['skill']),
    replay: {
      documents: num(r['documents'], 'replay.documents'),
      recognised: num(r['recognised'], 'replay.recognised'),
      safe: bool(r['safe'], 'replay.safe'),
    },
  };
}

/** An exported package: kept as it came (it is signed), with what it discloses for the person to read. */
export function parseExportedSkill(body: unknown): { package: unknown; headers: string[]; leftOut: number; layouts: number; name: string } {
  const b = obj(body, 'body');
  const pkg = obj(b['package'], 'package');
  const content = obj(pkg['content'], 'package.content');
  return {
    package: b['package'],
    headers: strArr(obj(b['discloses'], 'discloses')['headers'], 'discloses.headers'),
    leftOut: num(b['leftOut'], 'leftOut'),
    layouts: arr(obj(content['knowledge'], 'knowledge')['layouts'], 'knowledge.layouts').length,
    name: str(content['name'], 'package.content.name'),
  };
}
