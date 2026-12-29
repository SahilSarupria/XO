/** ADR 0173 — where something has got to, from what is said of it: "brought back", "ready to be picked up", "said no". */
import { NEAR, SAID, type State } from './lexicon/words.js';
import type { Stage, Track } from './model.js';
import { rootsOf, squash } from './names.js';
import { stateOf } from './read.js';

const byName = (t: Pick<Track, 'stages'>, said: string): Stage | undefined => {
  const s = squash(said).toLowerCase().replace(/^(?:to|in|into|at|on|as|the|is|are|now|it's|its)\s+/g, '').replace(/[.!?\s]+$/, ''); // prettier-ignore
  if (s === '') return undefined;
  const exact = t.stages.find((x) => x.name.toLowerCase() === s);
  if (exact !== undefined) return exact;
  const r = rootsOf(s);
  if (r.length === 0) return undefined;
  return t.stages.find((x) => {
    const y = rootsOf(x.name);
    return y.length > 0 && y.length === r.length && y.every((w) => r.includes(w));
  });
};
export const stagesOf = (t: Pick<Track, 'stages'>, state: State): Stage | undefined => {
  const named = t.stages.map((s) => ({ s, is: stateOf(s.name) }));
  // "open" is where a thing begins, where another stage says that somebody is on it
  const doing = named.some((y) => y.is === 'doing' && !/^(?:open|active)$/i.test(y.s.name));
  const out = named.some((y) => y.is === 'out');
  const own = named.map((x) =>
    doing && /^(?:open|active)$/i.test(x.s.name)
      ? { ...x, is: 'new' as const }
      : // "in" is back where things are lent out, and has got a place everywhere else
        !out && /^in$/i.test(x.s.name)
        ? { ...x, is: 'yes' as const }
        : x,
  );
  const hit = own.find((x) => x.is === state);
  if (hit !== undefined) return hit.s;
  for (const n of NEAR[state] ?? []) {
    const y = own.find((x) => x.is === n);
    if (y !== undefined) return y.s;
  }
  return undefined;
};
/** Not yet, or only later: "will be ready on Friday", "is not back yet", "if she says yes". */
export const AHEAD =
  /\b(?:will|won't|would|should|shall|going to|gonna|plans? to|wants? to|promised|hopes?|might|may|could|can't|not|isn't|aren't|hasn't|haven't|wasn't|never|if|when|once|until|unless|as soon as|before|probably|expected|supposed|needs? to|has to|have to|tomorrow|next (?:week|month)|still|almost|nearly|half|yet)\b/i;
/** `whole`: the words say nothing else. */
export function stageSaid(t: Track, text: string, whole = false): string | undefined {
  const named = byName(t, text);
  if (named !== undefined) return named.id;
  if (whole) return undefined;
  return stageIn(t, text)?.stage;
}
export interface StageSaid {
  readonly stage?: string;
  /** What it means, where no stage here is called so. */
  readonly state?: State;
  /** The words that said it. */
  readonly said: string;
}
export function stageIn(t: Track, text: string): StageSaid | undefined {
  const s = squash(text);
  const low = s.toLowerCase();
  for (const [w, id] of Object.entries(t.means ?? {}))
    if (new RegExp(`(?<![\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'iu').test(low) && t.stages.some((x) => x.id === id)) return { stage: id, said: w }; // prettier-ignore
  // "move the lamp to Ready", "put it on Waiting", "the lamp is in work"
  const to =
    /\b(?:move|moved|put|set|drag|change|push|goes|went|now|is|are)\b.*?\b(?:to|on|in|into|back to|as)\s+["“]?([^"”]{2,40}?)["”]?\s*[.!]*$/i.exec(
      s,
    );
  const named = to === null ? undefined : byName(t, to[1]!);
  if (named !== undefined) return { stage: named.id, said: to![1]! };
  const last = [...t.stages].sort((a, b) => b.name.length - a.name.length).find((x) => new RegExp(`(?:^|[^\\p{L}])(?:is|are|now|to|:|=|->|→|–|-)\\s*(?:now |in |on |at )?["“]?${x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["”]?\\s*(?:now|today|please)?[.!]*$`, 'iu').test(s)); // prettier-ignore
  if (last !== undefined) return { stage: last.id, said: last.name };
  // "we won't fix it", where a stage is called so
  const no = t.stages.find((x) => /\b(?:won't|not|never|no)\b/i.test(x.name) && x.name.split(' ').length > 1 && low.includes(x.name.toLowerCase())); // prettier-ignore
  if (no !== undefined) return { stage: no.id, said: no.name };
  let best: { state: State; said: string; at: number } | undefined;
  for (const [state, re] of SAID) {
    const m = re.exec(s);
    if (m === null) continue;
    if (best === undefined || m[0].trim().length > best.said.length + 6) best = { state, said: m[0].trim(), at: m.index };
  }
  if (best === undefined) return undefined;
  const stage = stagesOf(t, best.state);
  return { state: best.state, said: best.said, ...(stage !== undefined ? { stage: stage.id } : {}) };
}
