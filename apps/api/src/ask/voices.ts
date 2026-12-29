/**
 * ADR 0180, 0181 — the part of the Ask box for what people said in their own words: "what do our guests complain about?", with a file, pasted, or in any conversation
 * once a pile is kept; and what is said of it: "join coffee and food", "we fixed the wifi on 3 November", "answer Anna".
 */
import { XoError } from '@xo/errors';
import { concerns, contentOf, meantIn, onlyThose, pastedPile, stem, wantsVoices, wordsOf, type Answered, type Voice } from '@xo/voices';
import type { GovernedDeps } from '../chat/governed.js';
import { showDraft } from '../drafts/service.js';
import { recordVoices } from '../voices/audit.js';
import { fromSource, listsWithWords, type Brought } from '../voices/bring.js';
import { addTo, answerTo, askPile, goesOnWith, keepPile, listPiles, saidIn, sortPile, startPile, toldThem } from '../voices/service.js';
import { allPiles, getPile, inUse, type KeptPile } from '../voices/store.js';
import { pileShown, readPile, todayOf } from '../voices/view.js';
import type { Where } from '../ways/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { dayIn } from './print-days.js';
import { asksWhatGoes, asksWhatWasDone } from './ways.js';

export interface VoicesAskOptions {
  readonly timezone: string;
  /** The pile the last answer was. */
  readonly last?: string | undefined;
  /** The last answer was something else that is spoken of on. */
  readonly beside?: boolean;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export interface VoicesLook {
  readonly said?: string;
  readonly quiet?: true;
  readonly asked?: Answered;
  readonly open?: string;
}
export async function voicesAnswer(r: KeptPile, look: VoicesLook = {}, now = new Date()): Promise<AskAnswer> {
  const a = look.asked;
  const said = look.said ?? a?.say;
  const lit = a === undefined ? [] : a.said.slice(0, 200);
  return {
    kind: 'voices',
    pileId: r.pileId,
    name: r.name,
    ...(said !== undefined && said !== '' ? { said } : {}),
    ...(look.quiet === true || a !== undefined ? { quiet: true as const } : {}),
    ...(a !== undefined && a.groups.length > 0 ? { groups: a.groups } : {}),
    ...(a?.tone !== undefined ? { tone: a.tone } : {}),
    ...(lit.length > 0 ? { lit } : {}),
    ...(a?.only !== undefined ? { only: a.only } : {}),
    ...(look.open !== undefined ? { open: look.open } : a?.kind === 'serious' ? { open: 'serious' } : a?.kind === 'change' ? { open: 'change' } : {}), // prettier-ignore
    ...(a?.kind === 'none' ? { none: true as const } : {}),
    pile: pileShown(r, now),
    ...(lit.length > 0 ? { words: saidIn(r, { ids: lit }, 0, now).said } : {}),
  };
}
const TALK =
  /\?\s*$|^(?:who|what|which|where|when|how|is|are|was|do|does|did|can|could|has|have|any(?:thing|one|body)?|show|tell|list|give me|sum|summari[sz]e|and|only)\b/i;
/** Asked for nothing but the pile itself: then the picture says enough. */
const plainRead = (q: string): boolean => q === '' || (/\b(?:sum(?:mary|mari[sz]e)?|analy[sz]e|themes?|topics?|patterns?|overview|group|sort|cluster|categori[sz]e|go through|make sense|read|look)\b/i.test(q) && !/\b(?:complain\w*|like|love|praise|want|wish|how many|who|urgent|serious|better|worse|first)\b/i.test(q)); // prettier-ignore
const WHAT_THEY_SAY =
  /^(?:so )?what (?:do|does|did|have) (?:our |the |my )?\p{L}+ (?:say|said|think|tell us|told us|write|written)[\s?!.]*$/iu;
const REPLY =
  /^(?:please |can you |could you )?(?:write|draft|answer|reply|respond)\b.{0,30}\b(?:worst|harshest|angriest|most critical|best|nicest|kindest) (?:review|comment|answer|feedback|message|one)\b/i;
const answered = async (c: Where, me: string, r: KeptPile, said: string, now: Date): Promise<AskAnswer> => {
  const d = await answerTo(c, me, r, said, now);
  await recordVoices(c, me, 'voices.answered', r.pileId, { how: 'one' });
  return { kind: 'draft', draftId: d.draftId, title: d.title, draft: await showDraft(c, d, me) };
};
const BETTER = /^(?:has|have|is|are|did|does)\b.{3,60}\b(?:better|worse|improv\w*)\b[^.]{0,40}\?$/i;
const ADD =
  /\b(?:add|append|new (?:ones|comments|reviews|answers)|more (?:of them|comments|reviews|answers|feedback)|latest|this month(?:['’]s)?|next (?:ones|batch))\b/i;
const without = (r: KeptPile, t: string): string =>
  t.toLowerCase().startsWith(`${r.name.toLowerCase()}: `) ? t.slice(r.name.length + 2).trim() : t;

async function ask(c: Where, me: string, r: KeptPile, q: string, now: Date): Promise<AskAnswer> {
  const t = without(r, q);
  if (plainRead(t)) return voicesAnswer(r, { quiet: true }, now);
  const a = askPile(r, t, now);
  await recordVoices(c, me, 'voices.asked', r.pileId, { found: a.kind !== 'none', groups: a.groups.length, said: a.said.length });
  return voicesAnswer(r, { asked: a }, now);
}
const addedWords = (n: number, name: string): string => (n === 0 ? `Nothing new in it: ${name} has them all.` : `${n} new ${n === 1 ? 'voice' : 'voices'} in ${name}, sorted into the groups that are there.`); // prettier-ignore
async function begin(c: Where, me: string, b: Brought, q: string, o: VoicesAskOptions): Promise<AskAnswer> {
  const now = o.now ?? new Date();
  const m = { model: o.model, onModel: o.onModel };
  const last = o.last === undefined ? undefined : await getPile(c, o.last).catch(() => undefined);
  const on = (await goesOnWith(c, b)) ?? (last !== undefined && last.ended === undefined && ADD.test(q) ? last : undefined);
  if (on !== undefined) {
    const x = await addTo(c, me, on.pileId, {
      voices: b.voices,
      from: b.from,
      ...(b.file !== undefined ? { file: b.file } : {}),
      ...m,
      now,
    });
    if (x.added > 0)
      await recordVoices(c, me, 'voices.added', on.pileId, { people: x.added, how: b.file !== undefined ? 'file' : 'pasted' });
    if (!wantsVoices(q) || plainRead(q)) return voicesAnswer(x.pile, { said: addedWords(x.added, x.pile.name), open: 'change' }, now);
    return ask(c, me, x.pile, q, now);
  }
  const r = await startPile(c, me, {
    name: b.name,
    voices: b.voices,
    from: b.from,
    timezone: o.timezone,
    ...(b.file !== undefined ? { file: b.file } : {}),
    ...m,
    now,
  });
  await recordVoices(c, me, 'voices.read', r.pileId, { people: r.voices.length, groups: r.book.groups.length, how: b.file !== undefined ? 'file' : 'pasted', byModel: r.byModel ?? 0 }); // prettier-ignore
  return ask(c, me, r, wantsVoices(q) ? q : '', now);
}
/** Files with words of people in them. Without a word only where there is no doubt, or where a kept pile goes on with them. */
export async function voicesFromFiles(
  c: Where,
  me: string,
  text: string,
  ids: readonly string[],
  o: VoicesAskOptions,
): Promise<AskAnswer | undefined> {
  if (ids.length === 0 || ids.length > 5 || text.length > 400) return undefined;
  const wants = text !== '' && (wantsVoices(text) || (o.last !== undefined && ADD.test(text)));
  if (text !== '' && !wants && !ADD.test(text)) return undefined;
  const today = todayOf(o, o.now);
  const all: Brought[] = [];
  for (const id of ids) {
    const b = await fromSource(c, id, today);
    if (b === undefined) return undefined;
    all.push(b);
  }
  const first = all[0]!;
  const on = await goesOnWith(c, first);
  if (!wants && on === undefined && (text !== '' || !all.every((b) => b.sure))) return undefined;
  const voices: Voice[] = all.flatMap((b) => b.voices);
  return begin(c, me, all.length === 1 ? first : { ...first, voices }, text, o);
}
const NAMES =
  /\b(?:what|how)\b.{0,20}\b(?:our |the |my )?(customers?|clients?|guests?|visitors?|users?|members?|staff|employees|team|patients?|parents?|students?|learners?|tenants?|residents?|attendees?|participants?|volunteers?|readers?|buyers?)\b/i;
const calledFor = (q: string): string => {
  const w = NAMES.exec(q)?.[1]?.toLowerCase();
  return w === undefined ? 'What people say' : `What ${/^(?:staff|team|employees)$/.test(w) ? (w === 'employees' ? 'employees' : `the ${w}`) : w.endsWith('s') ? w : `${w}s`} ${/^(?:staff|team)$/.test(w) ? 'says' : 'say'}`; // prettier-ignore
};
/** Which of the kept piles is meant: by a word of its name, or the only one. */
function meant(q: string, all: readonly KeptPile[]): readonly KeptPile[] {
  const t = q.toLowerCase();
  const whole = all.filter((r) => t.startsWith(`${r.name.toLowerCase()}: `));
  if (whole.length > 0) return whole;
  const said = new Set(wordsOf(q).map((w) => stem(w.w)));
  const score = (r: KeptPile): number => wordsOf(r.name).map((w) => stem(w.w)).filter((s) => s.length > 2 && !['what', 'say', 'people', 'the'].includes(s) && said.has(s)).length; // prettier-ignore
  const hits = all.map((r) => ({ r, n: score(r) })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n); // prettier-ignore
  return hits.length > 0 ? hits.filter((x) => x.n === hits[0]!.n).map((x) => x.r) : all;
}
/** `first`: before other readers, where there is no doubt; `next`: a pile pasted without a word; `last`: asked for, and there is nothing to look at. */
export async function askForVoices(
  c: Where,
  me: string,
  text: string,
  o: VoicesAskOptions,
  turn: 'first' | 'next' | 'last',
): Promise<AskAnswer | undefined> {
  const now = o.now ?? new Date();
  const today = todayOf(o, now);
  if (turn !== 'last' && text.includes('\n')) {
    const p = pastedPile(text, today);
    if (p === undefined) return undefined;
    const wants = wantsVoices(p.ask);
    if (!(wants || (o.last !== undefined && ADD.test(p.ask)) || (turn === 'next' && p.sure))) return undefined;
    return begin(c, me, { name: calledFor(p.ask), voices: p.voices, sure: p.sure, from: {} }, p.ask, o);
  }
  if (text.includes('\n') || text.length > 300 || asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined) return undefined; // prettier-ignore
  const t = text.trim();
  if (turn === 'last') {
    if (!wantsVoices(t)) return undefined;
    return { kind: 'cannot', reason: 'XO has nothing here that people wrote in their own words.', whatWouldHelp: 'Paste what they wrote, or drop the file: reviews, survey answers, emails, notes of calls.' }; // prettier-ignore
  }
  if (turn === 'next') return undefined;
  const last = o.last === undefined ? undefined : await getPile(c, o.last).catch(() => undefined);
  const all = (await allPiles(c)).filter(inUse);
  // "write a reply to the worst review"
  const one = last ?? (all.length === 1 ? all[0] : undefined);
  if (one !== undefined && REPLY.test(t)) {
    const x = askPile(one, t, now).said[0];
    if (x !== undefined) return answered(c, me, one, x, now);
  }
  if (last !== undefined && last.ended === undefined) {
    const did = await changed(c, me, last, t, now);
    if (did !== undefined) return did;
    const other = all.filter((r) => r.pileId !== last.pileId);
    const named = other.length > 0 ? meant(t, other) : [];
    if (TALK.test(t) && (named.length === 0 || named.length === other.length)) {
      const q = without(last, t);
      // a question about something nobody here speaks of is for somebody else
      const ours = concerns(q, { read: readPile(last), voices: last.voices, today });
      if (wantsVoices(q) || (ours && (contentOf(q).length > 0 || /^(?:and|what about|how about|only)\b/i.test(q) || /\b(?:they|them|these|those|it|new|better|worse|first|urgent|serious|hurt|stars?|marks?)\b/i.test(q)))) return ask(c, me, last, q, now); // prettier-ignore
    }
  }
  // "has the wait got better?": where people here do speak of the wait
  if (!wantsVoices(t) && BETTER.test(t)) {
    // what something costs is asked of the figures too, and they come first
    const l = all.filter((r) => { const m = meantIn(t, readPile(r), r.voices); return m !== undefined && !(m.groups.length > 0 && m.groups.every((g) => g.usual === 'price')); }); // prettier-ignore
    if (l.length === 1) return ask(c, me, l[0]!, t, now);
  }
  if (!wantsVoices(t) && !all.some((r) => t.toLowerCase().startsWith(`${r.name.toLowerCase()}: `))) return undefined;
  if (all.length > 0) {
    const l = meant(t, all);
    if (l.length === 1) return ask(c, me, l[0]!, t, now);
    // one of them has it, and the others do not
    const know = l.filter((r) => { const q = without(r, t); return meantIn(onlyThose(q, r.voices, today)?.rest ?? q, readPile(r), r.voices) !== undefined; }); // prettier-ignore
    if (know.length === 1) return ask(c, me, know[0]!, t, now);
    // nothing is asked but what there is: all of them are shown
    if ((plainRead(t) || WHAT_THEY_SAY.test(t)) && l.length === all.length) return { kind: 'piles', lines: await listPiles(c) };
    return { kind: 'clarify', question: 'Whose words do you mean?', choices: l.slice(0, 5).map((r) => `${r.name}: ${t}`) };
  }
  // nothing is kept yet: a list here may have a column somebody wrote into
  const lists = await listsWithWords(c, today);
  const said = new Set(wordsOf(t).map((w) => stem(w.w)));
  const named = lists.filter((b) => wordsOf(b.name).some((w) => said.has(stem(w.w))));
  const some = named.length > 0 ? named : lists;
  if (some.length === 1) return begin(c, me, some[0]!, t, o);
  if (some.length > 1) return { kind: 'clarify', question: 'Whose words do you mean?', choices: some.slice(0, 5).map((b) => `What do people say in ${b.name}?`) }; // prettier-ignore
  return undefined;
}
const DID =
  /^(?:we|i)(?:['’]ve| have)? (?:now |just |since |already )?(?:fixed|repaired|opened|bought|added|hired|changed|replaced|installed|put|started|sorted|improved|cleaned|moved|extended|lowered|trained|solved|introduced|got|made|built|ordered|switched|updated|removed|stopped)\b/i;
/** What a person puts right or has done, said in the conversation. */
async function changed(c: Where, me: string, r: KeptPile, t: string, now: Date): Promise<AskAnswer | undefined> {
  const today = todayOf(r, now);
  const s = t.replace(/[.!]+$/, '').trim();
  const w = readPile(r);
  const group = (x: string): string | undefined => {
    const q = x.toLowerCase().replace(/^(?:the|all|everything (?:about|with|on))\s+/, '').trim(); // prettier-ignore
    return (w.groups.find((g) => g.name.toLowerCase() === q) ?? w.groups.find((g) => wordsOf(q).every((y) => wordsOf(g.name).some((z) => stem(z.w) === stem(y.w))) && q !== '') ?? meantIn(x, w, r.voices)?.groups[0])?.id; // prettier-ignore
  };
  const name = (id: string): string => w.groups.find((g) => g.id === id)?.name ?? '';
  const sorted = async (d: Parameters<typeof sortPile>[2], say: string): Promise<AskAnswer> => {
    const n = await sortPile(c, r.pileId, d, now);
    await recordVoices(c, me, 'voices.sorted', r.pileId, { how: d.do });
    return voicesAnswer(n, { said: say }, now);
  };
  try {
    if (/^(?:yes[,!. ]*)?(?:please )?(?:keep|save|file|remember|store) (?:it|this|that|these|them|the \p{L}+)\b[^?]{0,30}$/iu.test(s)) {
      const k = await keepPile(c, r.pileId, me, true, now);
      await recordVoices(c, me, 'voices.kept', r.pileId, { how: 'said' });
      return await voicesAnswer(k, { said: 'Kept. Drop the next ones here, and they go into the same groups.' }, now);
    }
    let m =
      /^(?:please )?(?:join|merge|combine|put together|put) (.{2,40}?) (?:and|with|together with) (.{2,40}?)(?: together| into one)?$/i.exec(
        s,
      );
    if (m !== null) {
      const [a, b] = [group(m[1]!), group(m[2]!)];
      if (a !== undefined && b !== undefined && a !== b) return await sorted({ do: 'join', group: a, with: b }, `${name(a)} and ${name(b).toLowerCase()} are one group now.`); // prettier-ignore
    }
    m =
      /^(?:please )?(?:call|rename|name) (.{2,40}?) (?:to|as|into) ["“]?(.{2,40}?)["”]?$/i.exec(s) ??
      /^(?:please )?call (.{2,40}?) ["“](.{2,40}?)["”]$/i.exec(s);
    if (m !== null) {
      const a = group(m[1]!);
      if (a !== undefined) return await sorted({ do: 'name', group: a, name: m[2]! }, `${name(a)} is called ${m[2]!} now.`);
    }
    m = /^(?:please )?(?:put|move|sort|count) (?:everything (?:about|with|on) |all )?["“]?(.{2,40}?)["”]? (?:under|into|to|in|with|as) (?:the )?["“]?(.{2,40}?)["”]?$/i.exec(s) ?? /^(?:everything (?:about|with|on) |all )?["“]?(.{2,40}?)["”]? (?:belongs?|goes?) (?:to|under|into|with|in) (?:the )?["“]?(.{2,40}?)["”]?$/i.exec(s); // prettier-ignore
    if (m !== null) {
      const b = group(m[2]!);
      if (b !== undefined) return await sorted({ do: 'teach', group: b, words: wordsOf(m[1]!).map((x) => x.w) }, `Whatever speaks of ${m[1]!} goes into ${name(b)} from now on.`); // prettier-ignore
    }
    m =
      /^(?:please )?(?:make|add|start|open|create) (?:a |another )?(?:new )?group (?:called |named |for |about |with )?["“]?(.{2,40}?)["”]?$/i.exec(
        s,
      );
    if (m !== null) return await sorted({ do: 'add', name: m[1]! }, `${m[1]!.charAt(0).toUpperCase()}${m[1]!.slice(1)} is a group of its own now.`); // prettier-ignore
    if (
      /\b(?:you said,? we did|tell (?:them|everybody|everyone|people|our \p{L}+|the \p{L}+) what we (?:did|do|have done|changed))\b/iu.test(
        s,
      )
    ) {
      const d = await toldThem(c, me, r, now);
      await recordVoices(c, me, 'voices.answered', r.pileId, { how: 'all' });
      return { kind: 'draft', draftId: d.draftId, title: d.title, draft: await showDraft(c, d, me) };
    }
    m = /^(?:please )?(?:answer|reply to|write (?:back )?to|thank|respond to) (.{2,40}?)$/i.exec(s);
    if (m !== null) {
      const q = m[1]!.toLowerCase();
      const v = r.voices.filter((x) => x.who?.toLowerCase().split(/\s+/).includes(q) === true || x.who?.toLowerCase() === q);
      const x = v[0] === undefined ? undefined : w.said.find((y) => y.voice === v[0]!.id);
      if (x !== undefined) return await answered(c, me, r, x.id, now);
    }
    if (DID.test(s)) {
      const g = meantIn(s.replace(DID, ' '), w, r.voices)?.groups[0]?.id;
      if (g !== undefined) {
        const day = dayIn(s, today) ?? today;
        const note = s.replace(/^(?:we|i)(?:['’]ve| have)?\s+/i, '').replace(/\s+(?:on|since|from) (?:the )?\d.*$|\s+(?:today|yesterday|last \w+)$/i, ''); // prettier-ignore
        return await sorted({ do: 'did', group: g, day, note: `we ${note}` }, `Noted at ${name(g)}. XO holds what was said before that day against what comes after.`); // prettier-ignore
      }
    }
  } catch (e) {
    if (e instanceof XoError) return voicesAnswer(r, { said: e.message, quiet: true }, now);
    throw e;
  }
  return undefined;
}
export { listPiles };
