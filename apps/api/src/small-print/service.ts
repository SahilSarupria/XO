/** ADR 0176 to 0178 — papers others sent: read, looked at, kept; put right by a person, ticked off, held against the next version, and answered. */
import { ErrorCode, XoError } from '@xo/errors';
import { rootsOf } from '@xo/roads';
import { GIVES, RECEIVES, answerOf, blocksOf, cap, dayWords, low, alikeTo, namingIn, opensOf, readBlocks, readPrint, shared, seek, shortName, squash, standOf, topicOf, type Answered, type Place, type Point, type Print, type Topic, type Turned } from '@xo/small-print'; // prettier-ignore
import type { GovernedDeps } from '../chat/governed.js';
import { keepWritten, type Draft } from '../drafts/service.js';
import type { Fact } from '@xo/drafts';
import { nameHere } from '../routines/service.js';
import type { Where } from '../ways/service.js';
import { pointsByModel } from './model.js';
import { allPrints, changePrint, getPrint, inForce, newPrintId, putPrint, sizeOf, type KeptPrint } from './store.js';
import { printLine, quoteOf, todayOf, wholeOf, type PrintLine } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
/** What the card shows of it: what an answer is about, the changes, what may be asked, the days. */
export interface Look {
  readonly lit?: readonly string[];
  readonly places?: readonly Place[];
  readonly topic?: Topic;
  readonly show?: 'changes' | 'asks' | 'days' | 'paper';
  readonly none?: true;
}
export interface Changed extends Look {
  readonly print: KeptPrint;
  readonly said: string;
  readonly quiet?: true;
}
/** What this business and whoever reads are called. */
export async function oursOf(c: Where, me: string): Promise<string[]> {
  const mine = await nameHere(c, me);
  return [c.workspace.name ?? '', mine].map((x) => x.trim()).filter((x) => x.length > 2);
}
export interface Given {
  readonly text: string;
  readonly timezone: string;
  readonly file?: string;
  readonly sourceId?: string;
  readonly ocr?: true;
  readonly cut?: true;
  readonly handed?: string;
  /** The older version it is held against. */
  readonly against?: string;
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export async function startPrint(c: Where, me: string, g: Given): Promise<KeptPrint> {
  const now = g.now ?? new Date();
  const at = now.toISOString();
  const today = todayOf({ timezone: g.timezone }, now);
  // the same paper once more is the one that is here, with what was put right and ticked off
  const same = (await allPrints(c)).find((r) => r.text.trim() === g.text.trim() && r.ended === undefined && r.replaced === undefined);
  if (same !== undefined)
    return g.against === undefined || same.against !== undefined || g.against === same.printId
      ? same
      : changePrint(c, same.printId, (r) => ({ ...r, against: g.against!, changed: at }));
  const print = readPrint(g.text, { today, ours: await oursOf(c, me), ...(g.file !== undefined ? { file: g.file } : {}) });
  // sentences the program read nothing from may be pointed at by the workspace's model
  let more: Point[] = [];
  if (print.left.length > 0 && g.model !== undefined) {
    const deps = await g.model();
    if (deps !== undefined) {
      g.onModel?.();
      more = await pointsByModel(deps, print);
    }
  }
  return putPrint(c, {
    schema: 'xo.print.v1',
    printId: newPrintId(),
    at,
    by: me,
    changed: at,
    timezone: g.timezone,
    name: print.name,
    text: g.text,
    ...(g.file !== undefined ? { file: g.file.slice(0, 120) } : {}),
    ...(g.sourceId !== undefined ? { sourceId: g.sourceId } : {}),
    ...(g.ocr === true ? { ocr: true as const } : {}),
    ...(g.cut === true ? { cut: true as const } : {}),
    print,
    size: sizeOf(print),
    more,
    turned: {},
    done: {},
    ...(g.handed !== undefined ? { handed: g.handed.slice(0, 60) } : {}),
    ...(g.against !== undefined ? { against: g.against } : {}),
  });
}
/** The older one of two, where there is one. */
export const olderOf = async (c: Where, r: KeptPrint): Promise<KeptPrint | undefined> =>
  r.against === undefined ? undefined : getPrint(c, r.against).catch(() => undefined);
/** One that says nearly the same: the version before. */
export async function likeIt(c: Where, text: string, least = 0.42): Promise<KeptPrint | undefined> {
  const b = blocksOf(text);
  const hits = (await allPrints(c))
    .filter((r) => r.replaced === undefined)
    .slice(0, 60)
    .map((r) => ({ r, v: shared(r.print.blocks, b) }))
    // the same paper once more is no newer version
    .filter((x) => x.v >= least && x.r.text.trim() !== text.trim())
    .sort((x, y) => y.v - x.v || Number(inForce(y.r)) - Number(inForce(x.r)));
  return hits[0]?.r;
}
export async function keepPrint(c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptPrint> {
  const at = now.toISOString();
  const all = await allPrints(c);
  const r = await changePrint(c, id, (x) => {
    if (!yes) {
      const { kept: _k, ...rest } = x;
      return { ...rest, changed: at };
    }
    const { ended: _e, ...rest } = x;
    // two of one name could not be told apart when they are asked about
    const taken = new Set(all.filter((y) => y.printId !== id && inForce(y) && y.printId !== x.against).map((y) => y.name.toLowerCase()));
    let name = x.name;
    for (let k = 2; taken.has(name.toLowerCase()); k++) name = `${x.name} ${k}`;
    return { ...rest, name, kept: x.kept ?? { at, by }, changed: at };
  });
  // the newer version takes the place of the one before
  if (r.against !== undefined)
    await changePrint(c, r.against, (x) => {
      const { replaced: _r, ...rest } = x;
      return yes && x.kept !== undefined ? { ...rest, replaced: id, changed: at } : { ...rest, changed: x.changed };
    }).catch(() => undefined);
  return r;
}
/** A person says who they are in it, when it started, or when it came: everything that hangs on it is read again. */
export async function turnPrint(
  c: Where,
  id: string,
  me: string,
  t: Partial<Turned> & { readonly other?: true },
  now = new Date(),
): Promise<KeptPrint> {
  const ours = await oursOf(c, me);
  return changePrint(c, id, (r) => {
    const { other, ...rest } = t;
    const { swapped, ...was } = r.turned;
    const turned: Turned = { ...was, ...rest, ...((other === true) !== (swapped === true) ? { swapped: true as const } : {}) };
    const today = todayOf(r, now);
    const print = readBlocks(r.print.blocks, { today, ours, turned, ...(r.file !== undefined ? { file: r.file } : {}) });
    return { ...r, turned, print: { ...print, name: r.print.name }, changed: now.toISOString() };
  });
}
export const donePoint = (c: Where, id: string, point: string, by: string, yes: boolean, now = new Date()): Promise<KeptPrint> =>
  changePrint(c, id, (r) => {
    if (point !== 'tell' && !wholeOf(r).points.some((x) => x.id === point)) return refuse('That is not in this paper.', 'no_point');
    const { [point]: _was, ...rest } = r.done;
    return { ...r, done: yes ? { ...rest, [point]: { at: now.toISOString(), by } } : rest, changed: now.toISOString() };
  });
export const namePrint = (c: Where, id: string, name: string, now = new Date()): Promise<KeptPrint> =>
  changePrint(c, id, (r) => ({ ...r, name: squash(name).slice(0, 80), changed: now.toISOString() }));
export const endPrint = (c: Where, id: string, by: string, yes: boolean, now = new Date()): Promise<KeptPrint> =>
  changePrint(c, id, (r) => {
    const { ended: _e, ...rest } = r;
    return { ...rest, ...(yes ? { ended: { at: now.toISOString(), by } } : {}), changed: now.toISOString() };
  });
export async function listPrints(c: Where, now = new Date()): Promise<PrintLine[]> {
  const all = (await allPrints(c)).filter((r) => inForce(r) || (r.handed !== undefined && r.kept === undefined && r.ended === undefined));
  const w = (l: PrintLine): string => (l.next === undefined ? '9' : l.next.late === true ? `0${l.next.day}` : `1${l.next.day}`);
  return all.map((r) => printLine(r, todayOf(r, now))).sort((a, b) => w(a).localeCompare(w(b)));
}

// ---- asked about -----------------------------------------------------------------------------------------------------------------------------

export const asked = (r: KeptPrint, q: string, now = new Date()): Answered => answerOf(q, wholeOf(r), r.turned, todayOf(r, now));
const COMMON = new Set(rootsOf('contract agreement lease letter paper offer policy terms conditions licence license membership subscription notice document services service supply rental hire employment insurance permit from for the our my with')); // prettier-ignore
/** Words of a paper by which somebody means it: "the coffee contract", "Beanstalk". */
const wordsFor = (r: KeptPrint): { readonly own: ReadonlySet<string>; readonly kind: ReadonlySet<string> } => {
  const p = r.print;
  // "the photographer" is one of a kind; "the supplier" could be any of them
  const call = p.parties.them.terms.filter((t) => !RECEIVES.test(t) && !GIVES.test(t));
  const name = rootsOf(`${r.name} ${p.parties.them.name !== undefined ? shortName(p.parties.them.name) : ''} ${call.join(' ')}`);
  const kind = rootsOf(`${r.name} ${p.parties.them.terms.filter((t) => !/^(?:we|us)$/i.test(t)).join(' ')} ${p.kind === 'letter' ? 'letter' : p.kind === 'contract' ? 'contract agreement' : 'terms conditions'}`);
  return { own: new Set(name.filter((w) => !COMMON.has(w))), kind: new Set(kind.filter((w) => COMMON.has(w) || p.parties.them.terms.some((t) => rootsOf(t).includes(w)))) };
}; // prettier-ignore
/** Which kept papers somebody speaks of, best first; none where nothing of theirs was said. */
export function meantBy(q: string, all: readonly KeptPrint[]): readonly KeptPrint[] {
  const said = new Set(rootsOf(q));
  // "the coffee contract", "cancel the gym": a word that names it though it stands only inside
  const called = namingIn(q).filter((w) => !COMMON.has(w));
  const withWord = (l: readonly string[]): Set<string> => new Set(all.filter((r) => r.print.blocks.some((b) => rootsOf(b.text).some((x) => l.includes(x)))).map((r) => r.printId));
  // "the internet contract", and the paper only says "broadband"
  const inside = new Map(called.map((w) => { const own = withWord([w]); return [w, own.size > 0 ? own : withWord(alikeTo(w))]; }));
  const hits = all
    .map((r) => {
      const w = wordsFor(r);
      const own = [...w.own].filter((x) => said.has(x)).length;
      const kind = [...w.kind].filter((x) => said.has(x)).length;
      const by = called.reduce((n, x) => n + (inside.get(x)!.has(r.printId) ? 2 / inside.get(x)!.size : 0), 0);
      return { r, v: own > 0 ? 3 * own + kind + by : by > 0 ? 2 + by + kind * 0.5 : kind, sure: own > 0 || by > 0 };
    })
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v);
  if (hits.length === 0) return [];
  // "the coffee contract", and no paper speaks of coffee
  if (called.length > 0 && !hits[0]!.sure) return [];
  return hits.filter((x) => x.v >= hits[0]!.v - 0.01).map((x) => x.r);
} // prettier-ignore
/** A word of its own name was said: "Beanstalk", "coffee". */
export const named = (t: string, r: KeptPrint): boolean => {
  const low = t.toLowerCase();
  if (low.startsWith(`${r.name.toLowerCase()}: `)) return true;
  const said = new Set(rootsOf(t));
  return [...wordsFor(r).own].some((w) => said.has(w));
};
/** "Is the router ours?": about somebody's own, and no question about the world. */
const OURS = /^(?:is|are|do|does|did|must|can|may|should|will|has|have)\b.*\b(?:ours?|we|us|my|mine|i)\b/i;
/** Asked without a name: the papers in which most of what was asked for stands, best first. `well`: more than one word of it stands in one sentence. */
export function askedOf(q: string, all: readonly KeptPrint[], well: boolean): readonly KeptPrint[] {
  const topic = topicOf(q);
  const l = all
    .map((r) => {
      const w = wholeOf(r);
      const s = seek(w, q, topic);
      const has = new Set(w.blocks.flatMap((b) => rootsOf(b.text)));
      return { r, s, has: new Set(s.words.filter((x) => has.has(x))), t: topic !== undefined && w.topics[topic].length > 0 ? 1 : 0 };
    })
    .filter(({ s }) => {
      const top = s.hits[0];
      if (top === undefined || s.words.length === 0 || top.n === 0) return false;
      if (well) return s.words.length >= 2 && top.n >= 2 && s.cover >= 0.66;
      // one word alone has to stand there as it is, and a day, a sum or the like has to be asked for
      return s.words.length === 1 ? s.cover >= 0.99 && s.exact === 1 && (s.wants !== 'any' || OURS.test(q)) : s.cover >= 0.5 && (top.n >= 2 || s.there >= 2 || (s.words.length === 2 && s.wants !== 'any'));
    })
    .map((x, _i, l) => ({ ...x, rare: [...x.has].reduce((n, w) => n + 1 / l.filter((y) => y.has.has(w)).length ** 0.5, 0) }))
    // a word that stands in one of them alone says which is meant
    .sort((a, b) => b.rare - a.rare || b.s.there - a.s.there || b.t - a.t || b.s.cover - a.s.cover || b.s.exact - a.s.exact || b.s.hits[0]!.v - a.s.hits[0]!.v);
  const top = l[0];
  if (top === undefined) return [];
  return l.filter((x) => x.rare >= top.rare - 0.2 && x.s.there >= top.s.there && x.t >= top.t && x.s.exact >= top.s.exact && x.s.cover >= top.s.cover - 0.15 && x.s.hits[0]!.v >= top.s.hits[0]!.v * 0.75).map((x) => x.r);
} // prettier-ignore
export const QUESTION =
  /\?\s*$|^(?:who|what|which|where|when|how|is|are|was|do|does|did|can|could|may|must|should|until|by when|any|show|tell|list|give me|remind)\b/i;
const OF_ALL =
  /\b(?:contracts|agreements|leases|letters|papers|subscriptions|licen[cs]es|policies|deadlines|notice (?:days|dates|periods)|renewals)\b/i;
/** "Which contracts renew this year?", "what deadlines do we have?": asked of all of them. */
export const asksAll = (q: string): boolean =>
  QUESTION.test(q.trim()) && OF_ALL.test(q) && !/\b(?:draft|write|template|compare)\b/i.test(q);
export const isTopical = (q: string): boolean => topicOf(q) !== undefined;

// ---- written to ------------------------------------------------------------------------------------------------------------------------------

export type LetterKind = 'ask' | 'notice' | 'yes';
/** A letter to whoever sent it, made of what stands there: a page to read, change and send by a person. */
export async function letterFor(
  c: Where,
  me: string,
  r: KeptPrint,
  o: {
    readonly kind: LetterKind;
    readonly say?: string;
    readonly asks?: readonly string[];
    readonly changes?: readonly string[];
    readonly now?: Date;
  },
): Promise<Draft> {
  const p: Print = wholeOf(r);
  // they know it by its own title, and not by what it is called here
  const own = r.print.name;
  const today = todayOf(r, o.now);
  const facts: Fact[] = [];
  const keep = (label: string, as: string, at?: Place): string => {
    if (as !== '' && !facts.some((f) => f.as === as)) facts.push({ id: `f${facts.length + 1}`, label, as, from: at === undefined || r.sourceId === undefined ? { kind: 'name' } : { kind: 'text', source: r.sourceId, sentence: quoteOf(p, at) } }); // prettier-ignore
    return as;
  };
  const person = p.contact?.split(', ').find((x) => /^\p{Lu}\p{L}+(?: \p{Lu}[\p{L}'’-]+)+$/u.test(x));
  const mail = /[\w.+-]+@[\w-]+\.[\w.-]*\w/.exec(p.contact ?? '')?.[0];
  const them = person ?? (p.parties.them.name !== undefined ? shortName(p.parties.them.name) : '');
  const day =
    p.day === undefined
      ? ''
      : ` of ${keep('The day of the paper', `${Number(p.day.slice(8))} ${MONTHS[Number(p.day.slice(5, 7)) - 1]!} ${p.day.slice(0, 4)}`)}`;
  const called = p.kind === 'letter' ? `your letter${day}` : `the ${low(own.split(', ')[0]!)}${day}`;
  const lines: string[] = [person !== undefined ? `Dear ${person},` : 'Hello,', ''];
  const sender = (c.workspace.name ?? '').trim();
  const it = p.kind === 'letter' ? 'your letter' : `the ${low(own.split(', ')[0]!)}`;
  let subject = own;
  if (o.kind === 'notice') {
    const s = standOf(p, r.turned, today);
    const way = s.out;
    if (way === undefined && s.any === undefined)
      return refuse('XO found nothing in it on how it can be ended, so it cannot write that letter. Ask them first.', 'no_way');
    const ends = way?.end ?? s.any!.ends;
    const long = (d: string): string => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]!} ${d.slice(0, 4)}`;
    subject = `Notice: ${own.split(', ')[0]!}`;
    lines.push(
      `we give notice to end ${called}. It is to end on ${keep('The last day', long(ends), p.term.end?.at ?? p.term.length?.at)}.`,
      '',
      'Please confirm in writing that you have received this, and on which day it ends.',
    );
  } else if (o.kind === 'yes') {
    const l = p.points.filter((x) => x.kind === 'do' && (x.who === 'us' || x.who === 'both') && r.done[x.id] !== undefined);
    lines.push(`thank you for ${called}.${l.length > 0 ? ' This is done:' : ''}`, ...(l.length > 0 ? ['', ...l.map((x) => `- ${lineOf(x)}`)] : []), '', o.say === undefined ? '[what you want to say]' : `${cap(squash(o.say)).replace(/[.!?\s]+$/, '')}.`); // prettier-ignore
    subject = `Re: ${own}`;
  } else {
    const opens = opensOf(p, r.turned, today);
    const some = o.asks === undefined ? opens : opens.filter((x) => o.asks!.includes(x.id));
    const own = (o.asks ?? []).filter((x) => !/^q\d+$/.test(x)).map((x) => squash(x).slice(0, 300));
    const asks = [...some.map((x) => x.ask), ...own];
    const pre = (o.changes ?? []).map((x) => squash(x).slice(0, 400));
    if (asks.length + pre.length === 0) return refuse('Tick what you want to ask, or write it.', 'nothing');
    lines.push(`thank you for ${called}.${asks.length > 0 ? ` Before we ${p.kind === 'letter' ? 'answer' : 'say yes'}, we have ${asks.length === 1 ? 'one question' : 'a few questions'}:` : ''}`); // prettier-ignore
    if (asks.length > 0) lines.push('', ...asks.map((q) => `- ${q}`));
    if (pre.length > 0)
      lines.push(
        '',
        'Some things are different from the version before, and we would like to talk about them:',
        '',
        ...pre.map((q) => `- ${q}`),
      );
    subject = asks.length > 0 ? `${asks.length === 1 ? 'A question' : 'Questions'} about ${it}` : `Changes in ${it}`; // prettier-ignore
  }
  lines.push('', p.kind === 'letter' && person !== undefined ? 'Kind regards,' : 'Thank you,', sender === '' ? 'We' : sender);
  return keepWritten(
    c,
    me,
    {
      what: 'message',
      called: 'letter',
      title: `To ${them === '' ? 'whoever sent it' : them}`,
      subject: cap(subject).slice(0, 140),
      to: { name: them === '' ? 'whoever sent it' : them, ...(mail !== undefined ? { email: mail } : {}) },
      text: lines.join('\n'),
      facts,
      blanks: ['what you want to say', 'your question']
        .filter((x) => lines.some((l) => l.includes(`[${x}]`)))
        .map((label) => ({ label, say: [] })),
    },
    `write to ${them === '' ? 'them' : them} about ${r.name}`,
    o.now,
  );
}
const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const lineOf = (x: Point): string => `${x.what}${x.when?.day !== undefined ? ` (${dayWords(x.when.day, x.when.day)})` : ''}`;
