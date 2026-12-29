/**
 * ADR 0176 to 0178 — the part of the Ask box for papers somebody else wrote: "what does this letter want from me?", "what did they change?", "when can we get out of
 * the coffee contract?". A paper comes as a file or pasted; what was kept is asked about in any conversation, by a word of its name.
 */
import { blocksOf, isPaper, opensOf, pastedPaper, shared, surelyPaper, wantsCompare, wantsRead } from '@xo/small-print';
import type { GovernedDeps } from '../chat/governed.js';
import { recordPrint } from '../small-print/audit.js';
import { asked, asksAll, askedOf, isTopical, keepPrint, letterFor, likeIt, listPrints, meantBy, named, olderOf, QUESTION, startPrint, turnPrint, type Changed } from '../small-print/service.js'; // prettier-ignore
import { allPrints, getPrint, inForce, type KeptPrint } from '../small-print/store.js';
import { textOf, type PaperText } from '../small-print/text.js';
import { printLine, printShown, todayOf, wholeOf } from '../small-print/view.js';
import type { Where } from '../ways/service.js';
import { ErrorCode, XoError } from '@xo/errors';
import { showDraft } from '../drafts/service.js';
import type { AskAnswer } from './ask-types.js';
import { asksForMenu } from './pictures.js';
import { dayIn } from './print-days.js';
import { asksWhatGoes, asksWhatWasDone } from './ways.js';

export interface PrintAskOptions {
  readonly timezone: string;
  /** The paper the last answer was. */
  readonly last?: string | undefined;
  /** The last answer was something else that is spoken of on. */
  readonly beside?: boolean;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export async function printAnswer(c: Where, x: Changed, now = new Date()): Promise<AskAnswer> {
  const r = x.print;
  const old = await olderOf(c, r);
  return {
    kind: 'print',
    printId: r.printId,
    name: r.name,
    ...(x.said !== '' ? { said: x.said } : {}),
    ...(x.quiet === true ? { quiet: true as const } : {}),
    ...(x.lit !== undefined ? { lit: x.lit } : {}),
    ...(x.places !== undefined ? { places: x.places } : {}),
    ...(x.topic !== undefined ? { topic: x.topic } : {}),
    ...(x.show !== undefined ? { open: x.show } : {}),
    ...(x.none === true ? { none: true as const } : {}),
    print: await printShown(c, r, { now, ...(old !== undefined ? { old } : {}) }),
  };
}
/** Work for other parts of XO on the same paper: a letter to write, a table to make, another language. */
const ELSE =
  /\b(?:translat\w*|in(?:to)? (?:german|french|spanish|hindi|italian|dutch|polish|portuguese|turkish|arabic)|repl(?:y|ies)|respond|write (?:back|to|a|an|me|them)|draft|table|spreadsheet|excel|csv|rewrite|proofread|correct the|fix the|make (?:it|this) (?:shorter|friendlier|nicer)|use (?:it|this) as a source|rota|plan for)\b/i;
const answered = async (c: Where, me: string, r: KeptPrint, q: string, now: Date): Promise<AskAnswer> => {
  const a = asked(r, q, now);
  await recordPrint(c, me, 'print.asked', r.printId, { found: a.none !== true, points: a.points.length });
  return printAnswer(c, { print: r, said: a.say, quiet: true, ...(a.points.length > 0 ? { lit: a.points } : {}), ...(a.places.length > 0 ? { places: a.places } : {}), ...(a.topic !== undefined ? { topic: a.topic } : {}), ...(a.none === true ? { none: true as const } : {}) }, now); // prettier-ignore
};
/** What to ask them before saying yes, what is left open. */
const ASKS =
  /\b(?:what|which|any|anything|something)\b.{0,40}\b(?:ask (?:them|about|before|for|first)|to ask|clarif\w*|unclear|left open|missing|questions?)\b|\bshould (?:i|we) ask\b|\bwhat (?:does|do) (?:it|they|this) (?:not say|leave open)\b/i;
const REMIND = /\b(?:remind (?:me|us)|reminders?|(?:put|add|get)\b.{0,30}\bcalendar|don['’]?t let (?:me|us) (?:miss|forget))\b/i;
const DAYS = /\b(?:(?:all |the |key |important )?(?:dates|deadlines|days)|timeline|time ?line)\b(?!.{0,20}\b(?:have|need|must|do)\b)/i;
/** What is asked of a paper just read that is no question about one thing in it. */
async function looked(c: Where, me: string, r: KeptPrint, q: string, now: Date): Promise<AskAnswer | undefined> {
  if (q === '' || q.length > 200) return undefined;
  if (REMIND.test(q)) {
    const k = r.kept !== undefined ? r : await keepPrint(c, r.printId, me, true, now);
    if (r.kept === undefined) await recordPrint(c, me, 'print.kept', r.printId, { how: 'remind' });
    const days = printLine(k, todayOf(k, now)).flags.length;
    return printAnswer(c, { print: k, said: days > 0 ? 'Kept. Its days come up on Home in time, and can go into your own calendar.' : 'Kept. No day in it is still to come.', show: 'days' }, now); // prettier-ignore
  }
  if (ASKS.test(q)) {
    const n = opensOf(wholeOf(r), r.turned, todayOf(r, now)).length;
    return printAnswer(c, { print: r, said: n === 0 ? 'XO sees nothing in it that is left open.' : `${n === 1 ? 'One thing is' : `${n} things are`} left open in it.`, show: 'asks', quiet: true }, now); // prettier-ignore
  }
  if (r.against !== undefined && /\b(?:chang\w*|differen\w*|new version|old version|versions)\b/i.test(q) && !/\b(?:price|rent|fee|address|name)s?\b/i.test(q)) return printAnswer(c, { print: r, said: '', show: 'changes', quiet: true }, now); // prettier-ignore
  if (DAYS.test(q) && !/\b(?:when|by when|which|how)\b/i.test(q))
    return printAnswer(c, { print: r, said: '', show: 'days', quiet: true }, now);
  return undefined;
}
/** Asked for nothing but the paper itself: then the card says enough. */
const plainRead = (q: string): boolean =>
  q === '' ||
  // what one has to do is what the card begins with
  /\bwhat (?:do|must|should) (?:i|we)\b(?: (?:have|need) to)? do\b[^,]{0,30}$/i.test(q) || (/\b(?:want|say|mean|explain|summar|sum up|read|go through|look|check|review|understand|tl;?dr|agreeing|signing|catch|plain|simple|key|important|about|anything|sign)\b/i.test(q) && !/\b(?:when|how much|how long|cancel|get out|raise|deadline|by when|late|cost|deposit|rent|price)\b/i.test(q)); // prettier-ignore
async function begin(
  c: Where,
  me: string,
  p: PaperText | { readonly text: string },
  q: string,
  o: PrintAskOptions,
  against?: KeptPrint,
): Promise<AskAnswer> {
  const now = o.now ?? new Date();
  const r = await startPrint(c, me, {
    ...p,
    timezone: o.timezone,
    now,
    ...(against !== undefined ? { against: against.printId } : {}),
    ...(o.model !== undefined ? { model: o.model } : {}),
    ...(o.onModel !== undefined ? { onModel: o.onModel } : {}),
  });
  await recordPrint(c, me, 'print.read', r.printId, { how: 'file' in p ? 'file' : 'pasted', points: r.print.points.length, unread: r.print.left.length, compared: against !== undefined }); // prettier-ignore
  if (against !== undefined && (q === '' || wantsCompare(q) || plainRead(q)))
    return printAnswer(c, { print: r, said: '', show: 'changes', quiet: true }, now);
  const at = await looked(c, me, r, q, now);
  if (at !== undefined) return at;
  return plainRead(q) ? printAnswer(c, { print: r, said: '', quiet: true }, now) : answered(c, me, r, q, now);
}
/** Papers that came as files: one is read, two are held against each other. `sure`: only where the words or the paper leave no doubt. */
export async function printFromFiles(
  c: Where,
  me: string,
  text: string,
  ids: readonly string[],
  o: PrintAskOptions,
  sure: boolean,
): Promise<AskAnswer | undefined> {
  if (ids.length === 0 || ids.length > 2 || ELSE.test(text)) return undefined;
  const now = o.now ?? new Date();
  const said = text !== '' && (wantsRead(text) || wantsCompare(text));
  if (text !== '' && !said) return undefined;
  const all = await Promise.all(ids.map((id) => textOf(c, id)));
  if (all.some((x) => x === undefined)) return undefined;
  const papers = all as PaperText[];
  if (papers.length === 2) {
    // two bills of one sender look as much alike as two versions of a contract: without a word both have to read like one
    if (!said && !papers.every((p) => isPaper(p.text, false))) return undefined;
    const [a, b] = papers.map((p) => blocksOf(p.text)) as [ReturnType<typeof blocksOf>, ReturnType<typeof blocksOf>];
    if (shared(a, b) < (wantsCompare(text) ? 0.2 : 0.42)) return undefined;
    // the newer one is the one that is dated later or called so; else the second
    const [first, second] = isNewer(papers[0]!, papers[1]!) ? [papers[1]!, papers[0]!] : [papers[0]!, papers[1]!];
    const old = await startPrint(c, me, { ...first, timezone: o.timezone, now });
    return begin(c, me, second, text, o, old);
  }
  const p = papers[0]!;
  if (!isPaper(p.text, said)) return undefined;
  // a letter that came without a word may be the notes of a meeting: their reader looks first
  if (sure && !said && !surelyPaper(p.text)) return undefined;
  const before = await likeIt(c, p.text);
  // the paper of the conversation, said to have a new version
  const last = o.last === undefined ? undefined : await getPrint(c, o.last).catch(() => undefined);
  const against = wantsCompare(text) && last !== undefined && shared(last.print.blocks, blocksOf(p.text)) >= 0.2 ? last : before !== undefined && (wantsCompare(text) || inForce(before) || before.printId === o.last) ? before : undefined; // prettier-ignore
  return begin(c, me, p, text, o, against);
}
const NEW = /(?:^|[^a-z])(?:new|neu|final|signed|revised|updated|latest|v(?:ersion)?[\s._-]*[2-9]|second|amended)(?:[^a-z]|$)/i;
const OLD = /(?:^|[^a-z])(?:old|alt|draft|original|previous|v(?:ersion)?[\s._-]*1|first|signed 20\d\d)(?:[^a-z\d]|$)/i;
const isNewer = (a: PaperText, b: PaperText): boolean => (NEW.test(a.file) && !NEW.test(b.file)) || (OLD.test(b.file) && !OLD.test(a.file));
/** What somebody has to do, or may: asked of a paper, and not of a list. */
const DUTY =
  /\b(?:have to|has to|had to|must|may we|may i|can we|can i|are we|are they|allowed|supposed to|do we get|do we owe|does it say|obliged|entitled|liable|responsible|until when|by when|what (?:if|happens))\b/i;
/**
 * Pasted, or said and asked about one that is there. `first`: before any other reader, and only where there is no doubt; `next`: letters no other reader
 * wanted; `last`: a question none of the lists could answer, before a model is asked.
 */
export async function askForPrint(
  c: Where,
  me: string,
  text: string,
  o: PrintAskOptions,
  turn: 'first' | 'next' | 'last',
): Promise<AskAnswer | undefined> {
  const sure = turn === 'first';
  const now = o.now ?? new Date();
  const p = turn === 'last' ? undefined : pastedPaper(text);
  const last = o.last === undefined ? undefined : await getPrint(c, o.last).catch(() => undefined);
  if (p !== undefined && !ELSE.test(p.ask)) {
    if (sure && p.ask === '' && last === undefined && !surelyPaper(p.body)) return undefined;
    const like = last !== undefined && shared(last.print.blocks, blocksOf(p.body)) >= 0.35 && last.text.trim() !== p.body.trim() ? last : await likeIt(c, p.body); // prettier-ignore
    return begin(
      c,
      me,
      { text: p.body },
      p.ask,
      o,
      like !== undefined && (wantsCompare(p.ask) || like.printId === o.last || inForce(like)) ? like : undefined,
    );
  }
  if (text.length > 300 || text.includes('\n') || asksForMenu(text) || asksWhatGoes(text) || asksWhatWasDone(text) !== undefined)
    return undefined;
  const t = text.trim();
  if (last !== undefined && last.ended === undefined && turn !== 'last') {
    const wrote = await letter(c, me, last, t, now);
    if (wrote !== undefined) return wrote;
  }
  if (last !== undefined && last.ended === undefined && !ELSE.test(t) && turn !== 'last') {
    const did = (await changed(c, me, last, t, now)) ?? (await looked(c, me, last, t, now));
    if (did !== undefined) return did;
    // another one was named
    const other = meantBy(
      t,
      (await allPrints(c)).filter((r) => inForce(r) && r.printId !== last.printId && !sameWords(r, last)),
    );
    if (QUESTION.test(t) && (other.length === 0 || !named(t, other[0]!))) {
      const a = asked(last, t, now);
      if (a.none !== true || isTopical(t) || /\b(?:it|this|they|them|the (?:contract|letter|paper|agreement|lease))\b/i.test(t)) return answered(c, me, last, t, now); // prettier-ignore
    }
  }
  if (!QUESTION.test(t) || ELSE.test(t) || turn === 'next') return undefined;
  const every = await allPrints(c);
  const all = every.filter(inForce);
  const answer = async (l: readonly KeptPrint[]): Promise<AskAnswer> =>
    l.length === 1
      ? answered(c, me, l[0]!, t, now)
      : { kind: 'clarify', question: 'Which paper do you mean?', choices: l.slice(0, 5).map((r) => `${r.name}: ${t}`) };
  const knowing = (l: readonly KeptPrint[]): readonly KeptPrint[] => l.filter((r) => asked(r, t, now).none !== true);
  if (turn === 'last') {
    const l = o.beside === true ? [] : knowing(askedOf(t, all, false));
    return l.length === 0 ? undefined : answer(l);
  }
  if (all.length > 0 && asksAll(t) && !all.some((r) => named(t, r)))
    return { kind: 'prints', today: todayOf({ timezone: o.timezone }, now), lines: (await listPrints(c, now)).filter((l) => l.kept) };
  // one that was read here before and not kept is still known by its name
  for (const l of [all, every.filter((r) => r.kept === undefined && r.ended === undefined && r.replaced === undefined)]) {
    const own = l.filter((r) => named(t, r));
    const m = own.length > 0 ? own : l === all && isTopical(t) ? meantBy(t, all) : [];
    const known = knowing(m);
    const some = known.length > 0 ? known : m.filter((r) => named(t, r) && PAPER.test(t));
    if (some.length > 0 && (o.beside !== true || own.length > 0)) return answer(best(some, t));
  }
  const l = DUTY.test(t) && o.beside !== true ? knowing(askedOf(t, all, true)) : [];
  return l.length === 0 ? undefined : answer(l);
}
const PAPER = /\b(?:contract|agreement|lease|letter|paper|policy|terms|says?|stands?|written)\b/i;
/** Of several with the same name, the one that was read last; of several with a word in common, those in which most of it stands. */
const best = (l: readonly KeptPrint[], t: string): readonly KeptPrint[] => {
  const one = [...new Map([...l].reverse().map((r) => [r.name.toLowerCase(), r])).values()].reverse();
  if (one.length < 2) return one;
  const near = askedOf(t, one, false);
  return near.length > 0 ? near : one;
};
const sameWords = (a: KeptPrint, b: KeptPrint): boolean => a.name.toLowerCase() === b.name.toLowerCase();
/** "Give them notice", "ask them these questions", "tell them it is all done": a letter to read and send, never sent from here. */
async function letter(c: Where, me: string, r: KeptPrint, t: string, now: Date): Promise<AskAnswer | undefined> {
  if (/\?\s*$/.test(t) && !/^(?:can|could|would|will) you\b/i.test(t)) return undefined;
  const does = /\b(?:write|draft|prepare|make|send|give|word|compose|cancel|end|terminate|ask|reply|answer|tell|respond)\b/i.test(t);
  if (!does || /\bdon['’]?t\b/i.test(t)) return undefined;
  const to = /\b(?:them|him|her|it|this|that|they|letter|notice|cancellation|reply|answer|the (?:contract|lease|agreement|membership|subscription)|questions?)\b/i.test(t) || named(t, r); // prettier-ignore
  if (!to) return undefined;
  // a question about the notice is no notice: that letter is only written where it is asked for in so many words
  const kind = /\b(?:ask|questions?|clarif\w*)\b/i.test(t)
    ? 'ask'
    : /\b(?:give|send|write|draft|prepare|word|hand in|make)\b.{0,30}\b(?:notice|cancellation|termination)\b(?! (?:period|day|date))|\b(?:cancel|terminate|end|get out of|leave|quit) (?:it|this|the|my|our)\b/i.test(
          t,
        )
      ? 'notice'
      : /\b(?:reply|answer|respond|accept|agree|yes)\b|\b(?:it is|it's|(?:it |that )?all(?: is)?|everything(?: is|'s| has been)?|this is|that is) (?:done|settled|sorted|ready)\b/i.test(
            t,
          )
        ? 'yes'
        : undefined;
  if (kind === undefined) return undefined;
  // "ask them whether the price is fixed" is a question of one's own
  const own = kind === 'ask' ? /\bask (?:them|him|her|\p{Lu}[\p{L}'’-]+) ((?:if|whether|when|how|what|who|why|where|which|for|about|to)\b.{3,200})$/u.exec(t)?.[1] : undefined; // prettier-ignore
  // "write them that everything is done"
  const that = kind === 'yes' ? /\b(?:them|him|her|back|reply|answer)(?: them)? that (.{3,300})$/i.exec(t)?.[1] : undefined;
  try {
    const d = await letterFor(c, me, r, {
      kind,
      now,
      ...(that !== undefined ? { say: that } : {}),
      ...(own !== undefined ? { asks: [asQuestion(own)] } : {}),
    });
    await recordPrint(c, me, 'print.letter', r.printId, { how: kind });
    return { kind: 'draft', draftId: d.draftId, title: d.title, draft: await showDraft(c, d, me) };
  } catch (e) {
    if (e instanceof XoError && e.code === ErrorCode.PRECONDITION_FAILED)
      return printAnswer(c, { print: r, said: e.message, quiet: true }, now);
    throw e;
  }
}
/** "whether the price is fixed" as it goes into a letter. */
const asQuestion = (s: string): string => {
  const w = s.replace(/[.!?\s]+$/, '');
  if (/^(?:for|to)\b/i.test(w)) return `Could you please ${/^for\b/i.test(w) ? `send us ${w.slice(4)}` : w.slice(3)}?`;
  if (/^about\b/i.test(w)) return `We have a question about ${w.slice(6)}: [your question]`;
  return `Could you tell us ${w}?`;
};
/** What a person puts right in the conversation: who they are in it, when it began, that it is to be kept. */
async function changed(c: Where, me: string, r: KeptPrint, t: string, now: Date): Promise<AskAnswer | undefined> {
  const today = todayOf(r, now);
  if (
    /^(?:yes[,!. ]*)?(?:please )?(?:keep|save|file|remember|store) (?:it|this|that|the (?:letter|contract|paper|agreement|lease))\b[^?]{0,30}$/i.test(
      t,
    )
  ) {
    const k = await keepPrint(c, r.printId, me, true, now);
    await recordPrint(c, me, 'print.kept', r.printId, { how: 'said' });
    return printAnswer(c, { print: k, said: 'Kept. Its days come up on Home in time.' }, now);
  }
  const who = /^(?:no[,.]? )?(?:we|i)(?:['’]re| are|['’]m| am) the ([\p{L} ]{3,30}?)(?: here| in (?:this|it))?[.!]*$/iu
    .exec(t)?.[1]
    ?.toLowerCase();
  if (who !== undefined) {
    const p = r.print.parties;
    const is = (x: readonly string[]): boolean => x.some((y) => y.toLowerCase() === who);
    if (is(p.us.terms)) return printAnswer(c, { print: r, said: `Yes, that is how XO read it: you are the ${who}.`, quiet: true }, now);
    if (is(p.them.terms))
      return printAnswer(
        c,
        { print: await turnPrint(c, r.printId, me, { other: true }, now), said: `Turned round: you are the ${who}.` },
        now,
      );
  }
  const start =
    /\b(?:it|this|the (?:contract|agreement|lease|term|membership|subscription))\b.{0,20}\b(?:start(?:s|ed)?|began|begins|runs from|beg[ai]n)\b(.{3,40})$/i.exec(
      t,
    )?.[1];
  const signed = /\b(?:signed|signature)\b(.{3,40})$/i.exec(t)?.[1];
  const came = /\b(?:it|the letter|this)\b.{0,12}\b(?:came|arrived|reached us|got here)\b(.{3,40})$/i.exec(t)?.[1];
  const day = [start, signed, came].map((x) => (x === undefined || QUESTION.test(t) ? undefined : dayIn(x, today)));
  if (day.some((d) => d !== undefined)) {
    const n = await turnPrint(c, r.printId, me, { ...(day[0] !== undefined ? { start: day[0] } : {}), ...(day[1] !== undefined && day[0] === undefined ? { signed: day[1] } : {}), ...(day[2] !== undefined ? { paper: day[2] } : {}) }, now); // prettier-ignore
    await recordPrint(c, me, 'print.changed', r.printId, { what: 'day' });
    return printAnswer(c, { print: n, said: 'The days are worked out anew from that.', show: 'days' }, now);
  }
  if (/^(?:show me )?(?:the )?(?:days|dates|deadlines|timeline)[.!?]*$/i.test(t))
    return printAnswer(c, { print: r, said: '', show: 'days', quiet: true }, now);
  return undefined;
}
