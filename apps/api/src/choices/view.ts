/** ADR 0156 to 0159 — a choice as it is shown: the options in order, what each has of what counts, what it costs and why, and the next thing worth asking. */
import {
  aspectOf,
  byMonth,
  COST,
  costOf,
  costWords,
  duelOf,
  firstWords,
  forWords,
  lookAt,
  money,
  mustWords,
  needsAsked,
  optionOf,
  partWords,
  perWords,
  sideWords,
  taxed,
  thingOf,
  turnWords,
  usualRate,
  valueWords,
  type Aspect,
  type Change,
  type Choice,
  type ChoiceNow,
  type Need,
  type NeedKey,
  type Option,
  type Spot,
} from '@xo/choosing';
import type { Decided, KeptChoice, View } from './store.js';

export interface CellShown {
  readonly words: string;
  readonly said: string;
  readonly v?: number | string | boolean;
  readonly like?: 0 | 1 | 2;
  readonly by?: 'person' | 'heard';
  readonly at?: Spot;
}
export interface PartShown {
  readonly id: string;
  readonly label: string;
  readonly words: string;
  readonly per: string;
  readonly sum?: string;
  readonly tax: 'in' | 'out' | 'open';
  readonly rate?: number;
  readonly off?: true;
  readonly said?: string;
  readonly at?: Spot;
  readonly by?: 'person' | 'heard';
}
export interface OptionShown {
  readonly id: string;
  readonly name: string;
  readonly has: number;
  readonly low: number;
  readonly high: number;
  readonly blocks: readonly { readonly aspect: string; readonly has: number; readonly most: number; readonly open: boolean }[];
  readonly cost?: { readonly words: string; readonly low: number; readonly high: number };
  readonly parts: readonly PartShown[];
  readonly cells: Readonly<Record<string, CellShown>>;
  readonly from?: { readonly sourceId: string; readonly name: string };
  readonly mail?: string;
  /** Why it is not in the running, in words. */
  readonly out?: string;
  readonly aside?: true;
  readonly unsure?: readonly string[];
  readonly beaten?: string;
}
export interface AspectShown {
  readonly id: string;
  readonly name: string;
  readonly kind: Aspect['kind'];
  readonly unit?: string;
  readonly better: Aspect['better'];
  readonly counts: 0 | 1 | 2 | 3;
  readonly must?: { readonly words: string; readonly op: string; readonly value: number | string | boolean };
  /** All that are in the running have the same: it tells nothing apart. */
  readonly same?: true;
}
export type AskShown =
  | { readonly kind: 'options' | 'values' | 'rate' | 'like' }
  | { readonly kind: 'need'; readonly need: NeedKey; readonly thing?: string; readonly every?: 'month' | 'year' }
  | { readonly kind: 'fx'; readonly currency: string }
  | { readonly kind: 'better'; readonly aspect: string };
export interface ChoiceShown {
  readonly choiceId: string;
  readonly name: string;
  readonly at: string;
  readonly by: string;
  readonly how: KeptChoice['how'];
  readonly today: string;
  readonly currency?: string;
  readonly people?: true;
  readonly need: Need;
  /** What is paid for one by one. */
  readonly thing?: string;
  /** "for 80 people and 12 months". */
  readonly for: string;
  /** Somebody here says a word about tax, so that it can be counted in or left out. */
  readonly taxed: boolean;
  readonly rate?: number;
  readonly aspects: readonly AspectShown[];
  readonly options: readonly OptionShown[];
  readonly first?: string;
  readonly says: string;
  readonly level: readonly string[];
  /** The first stays first though it cost this much more. */
  readonly room?: string;
  readonly turns: readonly { readonly words: string; readonly kind: string; readonly option?: string; readonly change?: Change }[];
  readonly gaps: readonly { readonly option: string; readonly aspect: string; readonly words: string; readonly matters: boolean }[];
  readonly duel?: {
    readonly first: string;
    readonly other: string;
    readonly gains: readonly { readonly aspect: string; readonly words: string }[];
    readonly gives: readonly { readonly aspect: string; readonly words: string }[];
    /** How many such questions were answered, and how many there are in all as it stands. */
    readonly no: number;
  };
  readonly asks: readonly AskShown[];
  readonly answered: number;
  readonly other?: true;
  readonly decided?: Decided & { readonly name: string };
  readonly look?: string;
  readonly due?: true;
  readonly went?: KeptChoice['went'];
  readonly handed?: string;
  readonly undo: boolean;
  /** What colleagues said, each for themselves. */
  readonly views: readonly (View & { readonly first?: string })[];
  readonly waits: readonly string[];
  readonly links?: readonly { readonly name: string; readonly url: string }[];
  readonly sent?: {
    readonly jobId?: string;
    readonly people: number;
    readonly waits: readonly unknown[];
    readonly held?: string;
    readonly over: boolean;
  };
}
/** What this choice would come to by what somebody else says counts. */
export const asSeenBy = (c: Choice, v: Pick<View, 'counts'>): Choice => ({
  ...c,
  answers: [],
  aspects: c.aspects.map((a) => ({ ...a, counts: v.counts[a.id] ?? 0 })),
});
const missing = (c: Choice, o: Option, a: Aspect): string => {
  if (a.id !== COST) return `${a.name}: ${o.name} does not say`;
  const x = costOf(c, o);
  return x === undefined
    ? `${o.name} says no price`
    : x.lacks.some((l) => l.kind === 'tax')
      ? `${o.name}: is tax in the price?`
      : `${o.name}: the price is open`;
};
export function shape(r: KeptChoice, today: string, more: Pick<ChoiceShown, 'links' | 'sent'> = {}): ChoiceShown {
  const now: ChoiceNow = lookAt(r);
  const live = now.order.filter((o) => o.out === undefined);
  const d = r.decided === undefined ? duelOf(r) : undefined;
  const cur = r.currency;
  const asks: AskShown[] = [];
  if (r.options.length < 2) asks.push({ kind: 'options' });
  const thing = thingOf(r);
  const every = r.need.each ?? (byMonth(r) ? ('month' as const) : undefined);
  for (const need of needsAsked(r))
    asks.push({
      kind: 'need',
      need,
      ...(need === 'unit' && thing !== undefined ? { thing } : {}),
      ...((need === 'unit' || need === 'sum') && every !== undefined ? { every } : {}),
    });
  const lacks = r.options.filter((o) => o.aside !== true).flatMap((o) => costOf(r, o)?.lacks ?? []);
  for (const currency of new Set(lacks.flatMap((l) => (l.kind === 'fx' ? [l.currency] : [])))) asks.push({ kind: 'fx', currency });
  if (lacks.some((l) => l.kind === 'rate')) asks.push({ kind: 'rate' });
  const apart = (a: Aspect): boolean => {
    const seen = live.map((o) => JSON.stringify(optionOf(r, o.id)!.values[a.id]?.v ?? null));
    return new Set(seen).size > 1;
  };
  for (const a of r.aspects)
    if (a.counts > 0 && a.better === 'open' && a.kind === 'number' && apart(a)) asks.push({ kind: 'better', aspect: a.id });
  if (r.options.length >= 2 && r.aspects.length === 0) asks.push({ kind: 'values' });
  const change = (t: ChoiceNow['turns'][number]): Change | undefined =>
    t.kind === 'counts'
      ? { kind: 'counts', aspect: t.aspect, level: t.level }
      : t.kind === 'need'
        ? { kind: 'need', need: { [t.need]: t.at } }
        : t.kind === 'must'
          ? { kind: 'may', aspect: t.aspect }
          : undefined;
  const options = now.order.map((o): OptionShown => {
    const x = optionOf(r, o.id)!;
    const lines = new Map((o.cost?.lines ?? []).map((l) => [l.part, l]));
    const priced = costWords(r, o.id);
    return {
      id: o.id,
      name: x.name,
      // people are laid side by side: nothing here says that one of them has more
      ...(r.people === true ? { has: 0, low: 0, high: 0, blocks: [] } : { has: o.has, low: o.low, high: o.high, blocks: o.blocks }),
      ...(priced !== undefined ? { cost: { words: priced, low: o.cost!.low, high: o.cost!.high } } : {}),
      parts: (x.parts ?? []).map((p): PartShown => {
        const l = lines.get(p.id);
        return {
          id: p.id,
          label: p.label,
          words: partWords(p, r),
          per: perWords(p),
          ...(l !== undefined ? { sum: l.low === l.high ? money(l.low, cur) : `${money(l.low, cur)} to ${money(l.high, cur)}` } : {}),
          tax: p.tax,
          ...(p.rate !== undefined ? { rate: p.rate } : {}),
          ...(p.off === true ? { off: true as const } : {}),
          ...(p.said !== undefined ? { said: p.said } : {}),
          ...(p.at !== undefined ? { at: p.at } : {}),
          ...(p.by !== undefined ? { by: p.by } : {}),
        };
      }),
      cells: Object.fromEntries(
        r.aspects.flatMap((a) => {
          const v = x.values[a.id];
          if (v === undefined) return [];
          return [
            [
              a.id,
              {
                words: valueWords(a, v, cur),
                said: v.said,
                ...(v.v !== undefined ? { v: v.v } : {}),
                ...(v.like !== undefined ? { like: v.like } : {}),
                ...(v.by !== undefined ? { by: v.by } : {}),
                ...(v.at !== undefined ? { at: v.at } : {}),
              } satisfies CellShown,
            ],
          ];
        }),
      ),
      ...(x.from !== undefined ? { from: x.from } : {}),
      ...(r.mail[o.id] !== undefined ? { mail: r.mail[o.id]! } : {}),
      ...(o.out === undefined
        ? {}
        : o.out.why === 'aside'
          ? { out: 'left aside', aside: true as const }
          : { out: `${aspectOf(r, o.out.aspect)!.name}: ${mustWords(aspectOf(r, o.out.aspect)!, aspectOf(r, o.out.aspect)!.must!, cur)}` }),
      ...(o.unsure !== undefined ? { unsure: o.unsure } : {}),
      ...(o.beaten !== undefined ? { beaten: optionOf(r, o.beaten)!.name } : {}),
    };
  });
  const usual = r.need.rate ?? usualRate(r);
  return {
    choiceId: r.choiceId,
    name: r.name,
    at: r.at,
    by: r.by,
    how: r.how,
    today,
    ...(cur !== undefined ? { currency: cur } : {}),
    ...(r.people === true ? { people: true as const } : {}),
    need: r.need,
    ...(thing !== undefined ? { thing } : {}),
    for: forWords(r),
    taxed: taxed(r),
    ...(usual !== undefined ? { rate: usual } : {}),
    aspects: r.aspects.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      ...(a.unit !== undefined ? { unit: a.unit } : {}),
      better: a.better,
      counts: a.counts,
      ...(a.must !== undefined ? { must: { words: mustWords(a, a.must, cur), op: a.must.op, value: a.must.value } } : {}),
      ...(a.id !== COST && !apart(a) ? { same: true as const } : {}),
    })),
    options,
    ...(now.first !== undefined ? { first: now.first } : {}),
    says: firstWords(r, now),
    level: now.level,
    ...(now.room !== undefined ? { room: money(now.room, cur) } : {}),
    turns: now.turns.map((t) => {
      const x = change(t);
      return {
        words: turnWords(t, r),
        kind: t.kind,
        ...(t.kind === 'price' ? { option: t.option } : {}),
        ...(x !== undefined ? { change: x } : {}),
      };
    }),
    gaps: now.gaps.map((g) => ({
      option: g.option,
      aspect: g.aspect,
      matters: g.matters,
      words: missing(r, optionOf(r, g.option)!, aspectOf(r, g.aspect)!),
    })),
    ...(d !== undefined
      ? {
          duel: {
            first: d.first,
            other: d.other,
            gains: d.gains.slice(0, 5).map((s) => ({ aspect: s.aspect, words: sideWords(r, s, d.first, d.other) })),
            gives: d.gives.slice(0, 5).map((s) => ({ aspect: s.aspect, words: sideWords(r, s, d.other, d.first) })),
            no: r.answers.length + 1,
          },
        }
      : {}),
    asks,
    answered: r.answers.length,
    ...(r.other === true ? { other: true as const } : {}),
    ...(r.decided !== undefined ? { decided: { ...r.decided, name: optionOf(r, r.decided.option)?.name ?? '' } } : {}),
    ...(r.look !== undefined ? { look: r.look, ...(r.look <= today && r.went === undefined ? { due: true as const } : {}) } : {}),
    ...(r.went !== undefined ? { went: r.went } : {}),
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    undo: r.past.length > 0 && r.decided === undefined,
    views: r.views.map((v) => {
      const f = r.people === true ? undefined : lookAt(asSeenBy(r, v)).first;
      return { ...v, ...(f !== undefined ? { first: f } : {}) };
    }),
    waits: r.asks.filter((n) => !r.views.some((v) => v.who === n)),
    ...more,
  };
}
export interface ChoiceLine {
  readonly choiceId: string;
  readonly name: string;
  readonly at: string;
  readonly today: string;
  readonly options: number;
  readonly says: string;
  readonly decided?: { readonly name: string; readonly at: string };
  readonly look?: string;
  readonly due?: true;
  readonly handed?: string;
  readonly views: number;
  readonly asked: number;
}
export function lineOf(r: KeptChoice, today: string): ChoiceLine {
  return {
    choiceId: r.choiceId,
    name: r.name,
    at: r.at,
    today,
    options: r.options.length,
    says: firstWords(r, lookAt(r)),
    ...(r.decided !== undefined ? { decided: { name: optionOf(r, r.decided.option)?.name ?? '', at: r.decided.at } } : {}),
    ...(r.look !== undefined ? { look: r.look, ...(r.look <= today && r.went === undefined ? { due: true as const } : {}) } : {}),
    ...(r.handed !== undefined ? { handed: r.handed } : {}),
    views: r.views.length,
    asked: r.asks.length,
  };
}
