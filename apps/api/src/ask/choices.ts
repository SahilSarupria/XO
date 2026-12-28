/**
 * ADR 0157, 0158 — choosing, asked in the chat: options that were pasted, dropped as papers, that stand in a list here or are only named; what is said about them
 * afterwards; and why something was chosen, months later.
 */
import {
  choiceIn,
  choiceFrom,
  aligned,
  fromTable,
  guessed,
  offerOf,
  optionsIn,
  readChanges,
  saidOf,
  wantsChoice,
  wantsCompare,
  arePeople,
  type Change,
  type Choice,
  type OfferIn,
  type ReadRules,
} from '@xo/choosing';
import { XoError } from '@xo/errors';
import type { GovernedDeps } from '../chat/governed.js';
import { changesByModel, offersByModel } from '../choices/model.js';
import { foundIn, know, lay, senders } from '@xo/papers';
import { recordChoice } from '../choices/audit.js';
import { letterTo } from '../choices/letters.js';
import { doAll, doTo, refill, showChoice, startChoice, whyWords } from '../choices/service.js';
import { allChoices, type KeptChoice } from '../choices/store.js';
import { showDraft } from '../drafts/service.js';
import { getTable, wordsOf } from '../papers/store.js';
import { listsOf } from '../list-jobs/service.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import type { AskAnswer } from './ask-types.js';
import { monthFirst } from './roads.js';
import { tablesHere } from '../pictures/service.js';

interface Paper {
  readonly sourceId: string;
  readonly name: string;
  readonly digest: string;
}
export interface ChoiceAskOptions {
  readonly timezone: string;
  readonly last?: string | undefined;
  /** The table of papers that was shown last: "which of them should we take?" is about its papers. */
  readonly table?: string | undefined;
  /** The model this workspace chose, if one can be used: it only writes again what was said. */
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: (doing: 'options' | 'words') => void;
  readonly now?: Date;
}
export const rulesFor = (timezone: string, now = new Date()): ReadRules => ({
  today: nowIn(timezone, now).day,
  monthFirst: monthFirst(timezone),
});

export async function choiceAnswer(
  c: Where,
  me: string,
  r: KeptChoice,
  more: {
    readonly said?: string;
    readonly quiet?: boolean;
    readonly option?: string;
    readonly aspect?: string;
    readonly open?: string;
    readonly draft?: string;
  } = {},
  now = new Date(),
): Promise<AskAnswer> {
  return {
    kind: 'choice',
    choiceId: r.choiceId,
    name: r.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.option !== undefined ? { option: more.option } : {}),
    ...(more.aspect !== undefined ? { aspect: more.aspect } : {}),
    ...(more.open !== undefined ? { open: more.open } : {}),
    choice: await showChoice(c, r, me, { now }),
  };
}
async function begin(
  c: Where,
  me: string,
  text: string,
  choice: Choice,
  how: KeptChoice['how'],
  o: ChoiceAskOptions,
  mail: KeptChoice['mail'] = {},
): Promise<AskAnswer> {
  const now = o.now ?? new Date();
  const r = await startChoice(c, me, choice, { asked: text, timezone: o.timezone, how, mail, now });
  await recordChoice(c, me, 'choice.made', r.choiceId, { how, options: r.options.length });
  return choiceAnswer(c, me, r, {}, now);
}

/** "Why did we choose BrightClean?", "what did we decide about the van?": a decision of this workspace. */
const WHY =
  /\bwhy\s+(?:did|have|do|are|were)\s+(?:we|you|they|i)\b.*\b(?:choose|chose|chosen|pick|picked|take|took|taken|go\s+with|gone\s+with|went\s+with|decide|decided|with|using|use|against|not)\b|\bwhat\s+did\s+(?:we|they)\s+(?:decide|choose|pick)\b|\bwho\s+(?:decided|chose|picked)\b|\bwhich\s+(?:one\s+)?did\s+we\s+(?:choose|pick|take|decide)\b/i;
const near = (text: string, name: string): boolean => {
  const said = new Set(text.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const own = name
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !/^(?:the|for|and|our|ltd|services?)$/.test(w));
  return own.length > 0 && own.some((w) => said.has(w) || said.has(`${w}s`) || (w.endsWith('s') && said.has(w.slice(0, -1))));
};
function decidedOf(text: string, all: readonly KeptChoice[]): KeptChoice | undefined {
  const done = all.filter((r) => r.decided !== undefined);
  return (
    done.find((r) => r.options.some((o) => o.id === r.decided!.option && near(text, o.name))) ??
    done.find((r) => near(text, r.name) || r.options.some((o) => near(text, o.name))) ??
    (done.length === 1 && !/\babout\b/i.test(text) ? done[0] : undefined)
  );
}

/** It speaks of choosing, or of what counts. */
const SPEAKS =
  /\b(?:matter|matters|important|care|cares|prefer|rather|worth|better|cheaper|closer|need|needs|must|cannot|can't|too|enough|instead|them|this one|that one|the one)\b/i;
export async function askForChoice(c: Where, me: string, text: string, o: ChoiceAskOptions): Promise<AskAnswer | undefined> {
  const now = o.now ?? new Date();
  const rules = rulesFor(o.timezone, now);
  if (text.length < 300 && WHY.test(text)) {
    const r = decidedOf(text, await allChoices(c));
    if (r !== undefined) return choiceAnswer(c, me, r, { said: whyWords(r), quiet: true, open: 'why' }, now);
  }
  const last = o.last === undefined ? undefined : (await allChoices(c)).find((r) => r.choiceId === o.last);
  const fresh = choiceIn(text, rules);
  // something new was brought, and not something said of the last one
  const another =
    fresh?.found !== undefined &&
    fresh.found.how !== 'names' &&
    (last === undefined || fresh.found.offers.filter((x) => !last.options.some((y) => near(x.name, y.name))).length >= 2);
  if (last !== undefined && !another && text.length <= 1_200) {
    // the first values of options that were only named
    const said = last.aspects.length === 0 ? valuesFor(text, last, rules) : undefined;
    if (said !== undefined) {
      const did = await refill(c, last.choiceId, said, text, rules, now);
      await recordChoice(c, me, 'choice.changed', last.choiceId, { how: 'values' });
      return choiceAnswer(c, me, did.choice, { said: did.said }, now);
    }
    const { changes, missed } = readChanges(text, last, { ...rules, ...(last.currency !== undefined ? { currency: last.currency } : {}) });
    if (changes.length > 0) return changed(c, me, last, changes, missed, now);
    // said in words the program does not know: a model may say it again in plain ones
    if (fresh === undefined && text.length <= 300 && (missed.length > 0 || SPEAKS.test(text))) {
      const model = await o.model?.();
      if (model !== undefined) o.onModel?.('words');
      const m = model === undefined ? undefined : await changesByModel(model, text, last, rules);
      if (m !== undefined) return changed(c, me, last, m.changes, m.missed, now);
    }
    if (missed.length > 0 && text.length <= 200 && fresh === undefined)
      return choiceAnswer(
        c,
        me,
        last,
        {
          said: 'XO did not see what to change. Say it with what it is about, like “parking is a must” or “the Old Mill came down to £900”, or tap it.',
          quiet: true,
        },
        now,
      );
  }
  // offers in long sentences: a model may write them as a table, and the program reads that
  if (fresh?.plain === true && text.length >= 160 && (fresh.found === undefined || fresh.found.how === 'names')) {
    const model = await o.model?.();
    if (model !== undefined) o.onModel?.('options');
    const offers = model === undefined ? undefined : await offersByModel(model, text, rules);
    if (offers !== undefined)
      return begin(c, me, text, choiceFrom(aligned(offers), text, rules, { rest: text, people: fresh.people }), 'said', o);
  }
  if (fresh?.found !== undefined) {
    const choice = choiceFrom(aligned(fresh.found.offers), text, rules, { rest: fresh.found.rest, people: fresh.people });
    return begin(c, me, text, choice, 'said', o);
  }
  if (fresh?.plain === true && o.table !== undefined && text.length < 400) {
    const t = await getTable(c, o.table, me).catch(() => undefined);
    const got = t === undefined ? undefined : await choiceFromPapers(c, me, text, t.papers, o);
    if (got !== undefined) return got;
  }
  // options that stand in a list here: "which of our venues is best for 100 people?"
  if (fresh?.plain === true && text.length < 400 && /\?|^\W*(?:which|what|who|help|compare)\b/i.test(text)) {
    const t = await listNamed(c, text);
    if (t !== undefined)
      return begin(
        c,
        me,
        text,
        choiceFrom(aligned(fromTable([t.head, ...t.rows], rules)), text, rules, { rest: text, people: fresh.people || arePeople(t.name) }),
        'list',
        o,
      );
  }
  return undefined;
}
/** "Harbour Hall £1,200, the Old Mill £950": what is said of options that were only named. Those nothing is said of stay, with nothing known. */
function valuesFor(text: string, r: Choice, rules: ReadRules): readonly OfferIn[] | undefined {
  const from = [
    optionsIn(text, rules)?.offers ?? [],
    saidOf(
      text,
      r.options.map((o) => o.name),
      rules,
    ),
  ];
  const known = (l: readonly OfferIn[]) =>
    l.filter((x) => x.offer.facts.length + x.offer.parts.length > 0 && r.options.some((o) => near(x.name, o.name))).length;
  const offers = known(from[1]!) >= known(from[0]!) ? from[1]! : from[0]!;
  const said = (name: string) => offers.find((x) => x.name.toLowerCase() === name.toLowerCase()) ?? offers.find((x) => near(x.name, name));
  const all = r.options.map((o): OfferIn => ({ name: o.name, offer: said(o.name)?.offer ?? { facts: [], parts: [], unread: [] } }));
  return all.filter((x) => x.offer.facts.length + x.offer.parts.length > 0).length < 2 ? undefined : all;
}
async function changed(
  c: Where,
  me: string,
  r: KeptChoice,
  all: readonly Change[],
  missed: readonly string[],
  now: Date,
): Promise<AskAnswer> {
  try {
    const first = all[0]!;
    if (all.length === 1 && first.kind === 'write') {
      const d = await letterTo(c, me, r, first.option, { ...(first.about !== undefined ? { about: first.about } : {}), now });
      return { kind: 'draft', draftId: d.draftId, title: d.title, draft: await showDraft(c, d, me) };
    }
    const did = await (all.length === 1 && missed.length === 0
      ? doTo(c, me, r.choiceId, first, now)
      : doAll(c, me, r.choiceId, all, missed, now));
    if (did.quiet !== true)
      await recordChoice(c, me, first.kind === 'take' ? 'choice.decided' : 'choice.changed', r.choiceId, {
        how: all.length === 1 ? first.kind : 'several',
      });
    return await choiceAnswer(
      c,
      me,
      did.choice,
      {
        said: did.said,
        ...(did.quiet === true ? { quiet: true } : {}),
        ...(did.option !== undefined ? { option: did.option } : {}),
        ...(did.aspect !== undefined ? { aspect: did.aspect } : {}),
        ...(did.open !== undefined ? { open: did.open } : {}),
      },
      now,
    );
  } catch (e) {
    // it was plainly meant for this choice, and cannot be done: that is the answer
    if (e instanceof XoError) return choiceAnswer(c, me, r, { said: e.message, quiet: true }, now);
    throw e;
  }
}
/** A list here that is spoken of by its name, with few enough rows to choose from. */
async function listNamed(
  c: Where,
  text: string,
): Promise<{ readonly name: string; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] } | undefined> {
  const low = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  for (const t of await tablesHere({ workspace: c.workspace, dataConfig: c.dataConfig })) {
    const name = t.name.toLowerCase().replace(/\.[a-z]+$/, '');
    const words = name.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 3);
    if (words.length === 0 || !words.some((w) => low.includes(` ${w} `) || (w.endsWith('s') && low.includes(` ${w.slice(0, -1)} `))))
      continue;
    if (t.cells.length < 2 || t.cells.length > 40) continue;
    return { name: t.name, head: t.columns.map((x) => x.name), rows: t.cells };
  }
  return undefined;
}
/** A file whose rows are the options, dropped with the question which of them it should be. */
export async function choiceFromFile(
  c: Where,
  me: string,
  text: string,
  ids: readonly string[],
  o: ChoiceAskOptions,
): Promise<AskAnswer | undefined> {
  if (ids.length !== 1 || text.length > 600 || !(wantsChoice(text) || wantsCompare(text))) return undefined;
  const [f] = await listsOf(c, ids);
  if (f === undefined || f.list.rows.length < 2 || f.list.rows.length > 40) return undefined;
  const rules = rulesFor(o.timezone, o.now);
  const offers = fromTable([f.list.head, ...f.list.rows.map((r) => r.cells)], rules);
  if (offers.filter((x) => x.offer.facts.length + x.offer.parts.length > 0).length < 2) return undefined;
  return begin(
    c,
    me,
    text,
    choiceFrom(aligned(offers), text, rules, { rest: text, people: arePeople(`${text} ${f.file.name}`) }),
    'list',
    o,
  );
}
/** Who made an offer: as its paper says at the top, or as its file is called. */
const DOC_WORDS =
  /\b(?:quote|quotation|estimate|offer|proposal|scan|img|image|doc|document|file|page|final|copy|untitled|download|attachment|pdf)\b/gi;
function calledOf(file: string, top: readonly string[], sender: string | undefined, taken: ReadonlySet<string>): string {
  const free = (s: string | undefined): s is string => s !== undefined && s.trim() !== '' && !taken.has(s.trim().toLowerCase());
  const own = file
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(DOC_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const line = top.find(
    (l) =>
      /^\p{Lu}/u.test(l) && l.length <= 48 && l.split(' ').length <= 6 && !/[\d:@]/.test(l) && l.replace(DOC_WORDS, '').trim().length > 2,
  );
  const plainly = /\p{L}{3}/u.test(own) ? own : undefined;
  return (free(sender) ? sender : free(line) ? line : free(plainly) ? plainly : file).trim();
}
/** Papers that are offers: each is one option, and every figure keeps its place on the paper. */
export async function offersOn(
  c: Where,
  papers: readonly Paper[],
  rules: ReadRules,
): Promise<{ readonly offers: OfferIn[]; readonly mail: (string | undefined)[] }> {
  const offers: OfferIn[] = [];
  const mail: (string | undefined)[] = [];
  const names = new Set<string>();
  for (const p of papers) {
    const words = await wordsOf(c, p);
    if (words === undefined) continue;
    const laid = lay(words);
    const offer = offerOf(
      laid.lines.map((l) =>
        l.cells.map((x) => ({
          text: x.text,
          at: {
            page: x.page,
            x0: Math.min(...x.words.map((w) => w.at.x0)),
            y0: Math.min(...x.words.map((w) => w.at.y0)),
            x1: Math.max(...x.words.map((w) => w.at.x1)),
            y1: Math.max(...x.words.map((w) => w.at.y1)),
          },
        })),
      ),
      { ...rules, paper: true },
    );
    const k = know(p.sourceId, words);
    const name = calledOf(
      p.name,
      laid.lines.slice(0, 6).map((l) => l.text),
      senders(k, undefined)[0]?.text,
      names,
    );
    names.add(name.toLowerCase());
    offers.push({ name: name.charAt(0).toUpperCase() + name.slice(1), offer, from: { sourceId: p.sourceId, name: p.name } });
    mail.push(laid.lines.flatMap((l) => foundIn(l.text)).find((f) => f.kind === 'email')?.value as string | undefined);
  }
  return { offers, mail };
}
export async function choiceFromPapers(
  c: Where,
  me: string,
  text: string,
  papers: readonly Paper[],
  o: ChoiceAskOptions,
): Promise<AskAnswer | undefined> {
  if (papers.length < 2 || papers.length > 12 || !(wantsChoice(text) || wantsCompare(text))) return undefined;
  const rules = rulesFor(o.timezone, o.now);
  const { offers, mail } = await offersOn(c, papers, rules);
  // offers have a price; papers without one are something else
  if (offers.length < 2 || offers.filter((x) => x.offer.parts.length > 0).length < 2) return undefined;
  const choice = guessed(choiceFrom(aligned(offers), text, rules, { rest: text, people: arePeople(text) }));
  return begin(
    c,
    me,
    text,
    choice,
    'papers',
    o,
    Object.fromEntries(choice.options.flatMap((x, i) => (mail[i] !== undefined ? [[x.id, mail[i]!]] : []))),
  );
}
