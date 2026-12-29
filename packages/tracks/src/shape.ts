/** ADR 0172 — what is said about the tracker itself: a column more, one less, another stage, another name. */
import { NEAR, ORDER } from './lexicon/words.js';
import { LIMITS, type Field, type Stage, type Track } from './model.js';
import { cap, listOf, rootsOf, squash } from './names.js';
import { fieldFrom, stagesFrom, stateOf } from './read.js';

export type TrackShape =
  | { readonly kind: 'field'; readonly fields: readonly Omit<Field, 'id'>[] }
  | { readonly kind: 'no_field'; readonly field: string }
  | { readonly kind: 'field_name'; readonly field: string; readonly name: string }
  | { readonly kind: 'stage'; readonly name: string; readonly after?: string; readonly before?: string }
  | { readonly kind: 'no_stage'; readonly stage: string }
  | { readonly kind: 'stage_name'; readonly stage: string; readonly name: string }
  | { readonly kind: 'stages'; readonly stages: readonly Stage[] }
  | { readonly kind: 'name'; readonly name: string };
const quoteless = (s: string): string =>
  squash(s)
    .replace(/^["“'‘]+|["”'’.!]+$/g, '')
    .trim();
const fieldOf = (t: Track, said: string): Field | undefined => {
  const r = rootsOf(said);
  return t.fields.find((f) => f.name.toLowerCase() === said.toLowerCase()) ?? (r.length === 0 ? undefined : t.fields.find((f) => r.every((w) => rootsOf(f.name).includes(w)))); // prettier-ignore
};
const stageOf = (t: Track, said: string): Stage | undefined => {
  const s = quoteless(said).toLowerCase();
  const r = rootsOf(s);
  return t.stages.find((x) => x.name.toLowerCase() === s) ?? (r.length === 0 ? undefined : t.stages.find((x) => r.every((w) => rootsOf(x.name).includes(w)))); // prettier-ignore
};
export function asksTrack(text: string, t: Track): TrackShape | undefined {
  const s = squash(text).replace(/^(?:(?:please|and|also|ok|can you|could you|xo)[,\s]+)+/i, '').replace(/[.!\s]+$/, ''); // prettier-ignore
  if (s.length > 300 || s.includes('\n')) return undefined;
  let m = /^(?:call (?:it|this|the (?:list|board|tracker))|rename (?:it|this|the (?:list|board|tracker)) to|name it)\s+(.{2,60})$/i.exec(s);
  if (m !== null) return { kind: 'name', name: cap(quoteless(m[1]!)) };
  m =
    /^(?:rename|call|change(?: the name of)?)\s+(?:the\s+)?(?:stage\s+|column\s+|field\s+)?["“]?(.{2,40}?)["”]?\s+(?:to|as|into)\s+["“]?(.{2,40}?)["”]?$/i.exec(
      s,
    ) ?? /^call\s+(?:the\s+)?(?:stage\s+|column\s+|field\s+)["“]?(.{2,40}?)["”]?\s+["“](.{2,40}?)["”]$/i.exec(s);
  if (m !== null && !/^(?:it|this|that)$/i.test(m[1]!)) {
    const st = stageOf(t, m[1]!);
    if (st !== undefined) return { kind: 'stage_name', stage: st.id, name: cap(quoteless(m[2]!)) };
    const f = fieldOf(t, quoteless(m[1]!));
    if (f !== undefined && !/^(?:change)/i.test(s)) return { kind: 'field_name', field: f.id, name: cap(quoteless(m[2]!)) };
  }
  m =
    /^(?:(?:the\s+)?(?:stages?|status(?:es)?|steps)\s*(?:are|should be|is|:|=)|(?:they|it|each|every one)\s+goe?s?\s+(?:through|from))\s*:?\s*(.+)$/i.exec(
      s,
    );
  const chain = m?.[1] ?? (/(?:→|->|=>|>)/.test(s) ? s : undefined);
  if (chain !== undefined) {
    const l = /(?:→|->|=>|>)/.test(chain)
      ? chain.split(/\s*(?:→|->|=>|>)\s*/)
      : listOf(chain.replace(/\s+(?:to|then|and then)\s+/gi, ', '));
    if (l.length >= 2 && l.length <= LIMITS.stages && l.every((x) => x.length <= 40)) return { kind: 'stages', stages: stagesFrom(l) };
  }
  if (/^(?:no|without|we (?:don't|do not) need)\s+(?:any\s+)?(?:stages?|status(?:es)?)$/i.test(s)) return { kind: 'stages', stages: [] };
  m =
    /^(?:(?:add|insert|put in|we need|i need|there is|with)\s+)?(?:an?(?:other)?\s+|the\s+)?(?:new\s+|extra\s+)?(?:stage|status|step)\s+(?:called\s+|named\s+)?["“]?(.{2,50}?)["”]?(?:\s+(after|before|behind|between)\s+(?:the\s+)?["“]?(.{2,50}?)["”]?)?$/i.exec(
      s,
    ) ?? /^(?:add|insert)\s+["“]?(.{2,50}?)["”]?\s+(?:as a (?:stage|status)\s*)?(after|before)\s+["“]?(.{2,50}?)["”]?$/i.exec(s);
  if (m !== null) {
    const at = m[3] === undefined ? undefined : stageOf(t, m[3].split(/\s+and\s+/i)[0]!);
    if (m[3] === undefined || at !== undefined) return { kind: 'stage', name: cap(quoteless(m[1]!)), ...(at !== undefined ? (/before/i.test(m[2]!) ? { before: at.id } : { after: at.id }) : {}) }; // prettier-ignore
  }
  m =
    /^(?:remove|delete|drop|leave out|take out|no|without|skip|we (?:don't|do not) need)\s+(?:the\s+|a\s+)?(?:(?:stage|status|step|column|field)\s+)?["“]?(.{2,50}?)["”]?(?:\s+(?:stage|status|column|field))?$/i.exec(
      s,
    );
  if (m !== null) {
    const st = /\b(?:column|field)\b/i.test(s) ? undefined : stageOf(t, m[1]!);
    const f = /\b(?:stage|status)\b/i.test(s) ? undefined : fieldOf(t, quoteless(m[1]!));
    if (st !== undefined && t.stages.length > 2) return { kind: 'no_stage', stage: st.id };
    if (f !== undefined && t.fields.length > 1) return { kind: 'no_field', field: f.id };
  }
  m =
    /^(?:(?:add|include|note|keep|with|we (?:also )?(?:need|want)|i (?:also )?(?:need|want)(?: to (?:see|know|note))?|(?:there )?should (?:also )?be)\s+)?(?:also\s+)?(?:an?(?:other)?\s+|the\s+|their\s+|his or her\s+)?(?:new\s+|extra\s+)?(?:column|field)s?\s+(?:for\s+|called\s+|named\s+|with\s+)?(.{2,120})$/i.exec(
      s,
    ) ??
    /^(?:(?:we|i)(?: also)? (?:need|want)(?: to (?:see|know|note|have))?|it should (?:also )?(?:have|show)|also note|ask (?:also )?for|also)\s+(?:the\s+|their\s+|an?\s+)?(.{2,120})$/i.exec(
      s,
    );
  if (m !== null) {
    const plain = /\b(?:column|field)s?\b/i.test(s);
    const l = listOf(m[1]!.replace(/\s+(?:too|as well)$/i, ''))
      .map((x) => fieldFrom(quoteless(x)))
      .filter((x): x is NonNullable<typeof x> => x !== undefined && x.stages === undefined)
      .filter((x) => plain || x.kind !== 'text' || x.name.split(/\s+/).length <= 2);
    // "we need 20 chairs" names no column
    if (l.length > 0 && (plain || !/\d/.test(m[1]!)) && l.every((x) => fieldOf(t, x.name) === undefined))
      return { kind: 'field', fields: l.map(({ stages: _s, added: _a, ...f }) => f) };
  }
  return undefined;
}
const free = (l: readonly { readonly id: string }[], c: string): string => {
  let n = l.length + 1;
  while (l.some((x) => x.id === `${c}${n}`)) n++;
  return `${c}${n}`;
};
/** The tracker after the change; lines keep their stage by its id. */
export function reshaped<T extends Track>(t: T, x: TrackShape): T {
  switch (x.kind) {
    case 'name':
      return { ...t, name: x.name.slice(0, LIMITS.name) };
    case 'field': {
      const fields = [...t.fields];
      for (const f of x.fields) {
        if (fields.length >= LIMITS.fields || fields.some((y) => y.name.toLowerCase() === f.name.toLowerCase())) continue;
        const { due, ...rest } = f;
        fields.push({
          id: free(fields, 'f'),
          ...rest,
          ...(due === true && !fields.some((y) => y.due === true) ? { due: true as const } : {}),
        });
      }
      return { ...t, fields };
    }
    case 'no_field':
      return { ...t, fields: t.fields.filter((f) => f.id !== x.field) };
    case 'field_name':
      return { ...t, fields: t.fields.map((f) => (f.id === x.field ? { ...f, name: x.name.slice(0, LIMITS.name) } : f)) };
    case 'stage': {
      if (t.stages.length >= LIMITS.stages) return t;
      const s = stateOf(x.name);
      const new_: Stage = {
        id: free(t.stages, 'g'),
        name: x.name.slice(0, LIMITS.name),
        ...((s === 'no' || s === 'gone') && x.after === undefined && x.before === undefined ? { end: true as const } : {}),
      };
      const end = t.stages.findIndex((y) => y.end === true);
      const last = end < 0 ? t.stages.length : end;
      // "waiting for parts" comes before "ready", where nobody says after what
      const place = s === undefined ? -1 : t.stages.findIndex((y, k) => k > 0 && k <= last && ORDER.indexOf(stateOf(y.name) ?? 'new') > ORDER.indexOf(s)); // prettier-ignore
      const i = x.after !== undefined ? t.stages.findIndex((y) => y.id === x.after) + 1 : x.before !== undefined ? t.stages.findIndex((y) => y.id === x.before) : new_.end === true ? t.stages.length : place > 0 ? Math.min(place, last) : last; // prettier-ignore
      return { ...t, stages: [...t.stages.slice(0, i), new_, ...t.stages.slice(i)] };
    }
    case 'no_stage':
      return { ...t, stages: t.stages.filter((s) => s.id !== x.stage) };
    case 'stage_name':
      return { ...t, stages: t.stages.map((s) => (s.id === x.stage ? { ...s, name: x.name.slice(0, LIMITS.name) } : s)) };
    case 'stages': {
      // those that are called as before stay what they were
      const used = new Set<string>();
      let n = 0;
      const ids = new Set(t.stages.map((s) => s.id));
      const next = (): string => {
        do n++;
        while (ids.has(`g${n}`));
        ids.add(`g${n}`);
        return `g${n}`;
      };
      return { ...t, stages: x.stages.map((s) => {
        const was = t.stages.find((y) => !used.has(y.id) && y.name.toLowerCase() === s.name.toLowerCase());
        if (was !== undefined) used.add(was.id);
        return { ...s, id: was?.id ?? next() };
      }) }; // prettier-ignore
    }
  }
}
/** Where lines go whose stage is taken away: to the one that says as much, or the one before it. */
export function stageAfter(was: readonly Stage[], now: readonly Stage[], id: string | undefined): string | undefined {
  if (now.length === 0) return undefined;
  if (id === undefined) return now[0]!.id;
  if (now.some((s) => s.id === id)) return id;
  const old = was.find((s) => s.id === id);
  if (old === undefined) return now[0]!.id;
  const state = stateOf(old.name);
  const like =
    state === undefined ? undefined : now.find((s) => stateOf(s.name) === state || (NEAR[state] ?? []).includes(stateOf(s.name)!));
  if (like !== undefined) return like.id;
  const i = was.findIndex((s) => s.id === id);
  for (let k = i - 1; k >= 0; k--) if (now.some((s) => s.id === was[k]!.id)) return was[k]!.id;
  return old.end === true ? now.at(-1)!.id : now[0]!.id;
}
