/**
 * ADR 0160 to 0163 — a sum kept and changed. Whatever is said or touched, a program works it out again and says it in a sentence; no figure in it was ever
 * written by a model. A sum worth having again is kept as a calculator of the team, with its numbers looked up in the lists here where that was asked for.
 */
import { ErrorCode, XoError } from '@xo/errors';
import { dayWords } from '@xo/roads';
import {
  changed,
  heardOf,
  LIMITS,
  lineOf,
  levers,
  lineWords,
  quantityOf,
  quantityWords,
  questionOf,
  says,
  stem,
  sumOf,
  worked,
  written,
  type Board,
  type Change,
  type Sum,
} from '@xo/reckoning';
import { keepWritten, type Draft } from '../drafts/service.js';
import { publicApi } from '../gather/store.js';
import type { Where } from '../ways/service.js';
import { nowIn } from '../whole-jobs/rows.js';
import { figureFor, freshened } from './figures.js';
import type { Do, PageAsked } from './shape.js';
import {
  allSums,
  changeSum,
  getSum,
  keepSum,
  newSecret,
  newSumId,
  pricePath,
  SUMS,
  type Enquiry,
  type KeptSum,
  type PricePage,
} from './store.js';
import { boardFor, lineFor, shape, type SumLine, type SumShown } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
const CAP = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
/** What a sum is called until somebody calls it something: what was asked, or what stands before the colon. */
export function nameFor(text: string, s: Sum): string {
  const colon = /^\s*([\p{L}][\p{L} '’-]{3,40}):/u.exec(text)?.[1];
  const q = colon ?? questionOf(text.replace(/\s+/g, ' ').trim()).replace(/[?.!\s]+$/, '');
  const own = q.replace(/^(?:so|and|ok|please|can you|could you|tell me)\s+/i, '').trim();
  const name = own.length > 56 ? `${own.slice(0, 56).replace(/\s+\S*$/, '')} …` : own;
  return CAP(name.length >= 4 && !/[=|\n]/.test(name) ? name : (lineOf(s, s.answer)?.name ?? 'Sum')).slice(0, LIMITS.name);
}
export interface Start {
  readonly asked: string;
  readonly timezone: string;
  readonly how: KeptSum['how'];
  readonly handed?: string;
  readonly byModel?: true;
  readonly board?: Board;
  readonly unsure?: true;
  readonly from?: string;
  readonly name?: string;
  readonly now?: Date;
}
export async function startSum(c: Where, me: string, s: Sum, o: Start): Promise<KeptSum> {
  const at = (o.now ?? new Date()).toISOString();
  return keepSum(c, {
    schema: 'xo.sum.v1',
    sumId: newSumId(),
    at,
    by: me,
    changed: at,
    timezone: o.timezone,
    asked: o.asked.slice(0, 4_000),
    how: o.how,
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    ...(o.byModel === true ? { byModel: true as const } : {}),
    sum: { ...s, name: o.name ?? (s.name === '' ? nameFor(o.asked, s) : s.name) },
    ...(o.board !== undefined ? { board: o.board } : {}),
    ...(o.unsure === true ? { unsure: true as const } : {}),
    past: [],
    ...(o.from !== undefined ? { from: o.from } : {}),
    enquiries: [],
  });
}
export const urlOf = (c: Where, r: KeptSum): string | undefined =>
  r.page === undefined ? undefined : `${publicApi(c.env) ?? ''}${pricePath(c, r, r.page.secret)}`;
export async function showSum(c: Where, r: KeptSum, o: { readonly url?: boolean; readonly now?: Date } = {}): Promise<SumShown> {
  const fresh = await freshened(c, r.sum, o.now);
  const from = r.from === undefined ? undefined : await getSum(c, r.from).catch(() => undefined);
  return shape(
    { ...r, sum: fresh.sum },
    {
      was: fresh.was,
      ...(o.url === true && r.page !== undefined ? { url: urlOf(c, r)! } : {}),
      ...(from !== undefined ? { calculator: { sumId: from.sumId, name: from.sum.name } } : {}),
    },
  );
}
/** The team's calculators, with who asked on their pages. */
export async function listSums(c: Where): Promise<SumLine[]> {
  const all = (await allSums(c)).filter((r) => r.kept !== undefined || r.enquiries.length > 0).map(lineFor);
  return all.sort((a, b) => b.waiting - a.waiting || b.at.localeCompare(a.at));
}

export interface Changed {
  readonly sum: KeptSum;
  readonly said: string;
  readonly quiet?: true;
  /** The number it is about: lit. */
  readonly tile?: string;
  readonly open?: 'most' | 'why' | 'board' | 'keep' | 'page';
}
const listed = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
const low = (s: string): string => (/^\p{Lu}\p{Lu}/u.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));

/** What was done, in a few words. */
function headOf(was: Sum, x: Change, next: Sum): string {
  const name = (id: string) => quantityOf(next, id)?.name ?? quantityOf(was, id)?.name ?? '';
  switch (x.kind) {
    case 'set':
      return `${name(x.id)}: ${quantityWords(quantityOf(next, x.id)!, next.currency)}.`;
    case 'add':
      return `${next.quantities.at(-1)!.name} is in it.`;
    case 'percent':
      return `${x.name}: ${x.value}% ${x.off === true ? 'off' : 'on top'}.`;
    case 'off':
      return `Without ${low(name(x.id))}.`;
    case 'on':
      return `${name(x.id)} is in it again.`;
    case 'name':
      return `It is called “${next.name}”.`;
    default:
      return '';
  }
}
const store = (c: Where, id: string, f: (s: Sum) => Sum, now: Date, more: Partial<KeptSum> = {}): Promise<KeptSum> =>
  changeSum(c, id, (r) => {
    const sum = f(r.sum);
    if (sum === r.sum && Object.keys(more).length === 0) return r;
    // whoever changes a number of it goes on with it as it was read
    const { unsure: _u, ...known } = r;
    return {
      ...known,
      ...more,
      sum,
      changed: now.toISOString(),
      past: [...r.past, { at: now.toISOString(), sum: r.sum, ...(r.board !== undefined ? { board: r.board } : {}) }].slice(-SUMS.past),
    };
  });
const has = (s: Sum, id: string): void => {
  if (quantityOf(s, id) === undefined) refuse('That number is not here any more.', 'no_number');
};
/** What moves the answer most, in a sentence. */
export function mostWords(s: Sum): string {
  const all = levers(s);
  if (all.length === 0) return 'Nothing in it can be moved yet.';
  const kind = lineOf(s, s.answer) ?? quantityOf(s, s.answer)!;
  const by = Math.max(Math.abs(all[0]!.up), Math.abs(all[0]!.down));
  const more = written(by, kind, s.currency);
  const same = all.filter((l) => l.size > 0.97).map((l) => low(quantityOf(s, l.id)!.name));
  const next = all.find((l) => l.size <= 0.97);
  return `What moves it most: ${listed(same)}. A tenth more or less is ${more}.${next !== undefined ? ` Then ${low(quantityOf(s, next.id)!.name)}.` : ''}`;
}
/** How it was worked out, line by line. */
export function whyWords(s: Sum): string {
  const w = worked(s);
  return s.lines
    .slice(0, 6)
    .flatMap((l) => {
      const v = w.values.get(l.id);
      return v === undefined ? [] : [`${l.name}: ${lineWords(l, v, s.currency)}`];
    })
    .join('. ')
    .concat('.');
}

/** What a person said or touched, done. */
export async function doTo(c: Where, me: string, id: string, x: Do, now = new Date()): Promise<Changed> {
  const r = await getSum(c, id);
  if ('id' in x) has(r.sum, x.id);
  switch (x.kind) {
    case 'sure': {
      const sum = await changeSum(c, id, ({ unsure: _u, ...y }) => ({ ...y, changed: now.toISOString() }));
      return { sum, said: says(sum.sum) };
    }
    case 'most':
      return { sum: r, said: mostWords(r.sum), quiet: true, open: 'most' };
    case 'why':
      return { sum: r, said: whyWords(r.sum), quiet: true, open: 'why' };
    case 'undo': {
      if (r.past.length === 0) return refuse('There is nothing to take back.', 'nothing');
      const sum = await changeSum(c, id, ({ board: _b, ...y }) => {
        const p = y.past.at(-1);
        return p === undefined
          ? y
          : {
              ...y,
              sum: p.sum,
              ...(p.board !== undefined ? { board: p.board } : {}),
              past: y.past.slice(0, -1),
              changed: now.toISOString(),
            };
      });
      return { sum, said: `As it was before. ${says(sum.sum)}` };
    }
    case 'keep':
      return { sum: await keep(c, me, id, x.name, now), said: '', open: 'keep' };
    case 'loose':
      return {
        sum: await changeSum(c, id, ({ kept: _k, ...y }) =>
          y.page?.on === true
            ? refuse('Its page for customers is open. Close that first.', 'page_open')
            : { ...y, changed: now.toISOString() },
        ),
        said: 'It is no calculator of the team any more.',
      };
    case 'call': {
      const sum = await changeSum(c, id, (y) => ({
        ...y,
        sum: { ...y.sum, quantities: y.sum.quantities.map((z) => (z.id === x.id ? { ...z, name: free(y.sum, x.name, x.id) } : z)) },
        changed: now.toISOString(),
      }));
      return { sum, said: '', quiet: true, tile: x.id };
    }
    case 'board': {
      const made = sumOf(x.board);
      if ('missing' in made) return refuse(made.missing, 'missing');
      await store(c, id, (s) => ({ ...made.sum, name: s.name }), now, {
        board: x.board,
        ...(r.how === 'said' ? { how: 'sorted' as const } : {}),
      });
      // laid out by a person, it is as it should be
      return doTo(c, me, id, { kind: 'sure' }, now);
    }
    case 'figure': {
      const f = await figureFor(c, x.ask, now);
      if (f === undefined) return refuse('Your lists do not say that as one number. Ask like “average hours in Jobs”.', 'no_figure');
      const q = quantityOf(r.sum, x.id)!;
      if (f.kind === 'percent' ? q.kind !== 'percent' : q.kind === 'percent')
        return refuse(`That is ${f.shown}, and no number for “${q.name}”.`, 'other_kind');
      const sum = await store(c, id, (s) => on(s, x.id, { value: f.value, from: f.from }), now);
      return { sum, said: `${q.name}: ${f.shown}, from ${f.from.list}. ${says(sum.sum)}`, tile: x.id };
    }
    case 'own': {
      const sum = await store(
        c,
        id,
        (s) => ({ ...s, quantities: s.quantities.map(({ from, ...z }) => (z.id === x.id || from === undefined ? z : { ...z, from })) }),
        now,
      );
      return { sum, said: `${quantityOf(sum.sum, x.id)!.name} is not looked up any more.`, tile: x.id };
    }
    default: {
      const sum = await store(c, id, (s) => changed(s, x), now);
      if (sum.sum === r.sum || (x.kind === 'turn' && sum.sum.free !== x.id)) return refuse('That cannot be done with this sum.', 'cannot');
      const head = headOf(r.sum, x, sum.sum);
      return {
        sum,
        said: `${head} ${x.kind === 'name' ? '' : says(sum.sum)}`.trim(),
        ...('id' in x ? { tile: x.id } : x.kind === 'add' || x.kind === 'percent' ? { tile: sum.sum.quantities.at(-1)!.id } : {}),
      };
    }
  }
}
const on = (s: Sum, id: string, o: { readonly value: number; readonly from: NonNullable<Sum['quantities'][number]['from']> }): Sum => ({
  ...s,
  quantities: s.quantities.map(({ guess: _g, off: _o, none: _n, ...z }) =>
    z.id === id ? { ...z, ...o } : s.quantities.find((y) => y.id === z.id)!,
  ),
});
const free = (s: Sum, name: string, id: string): string => {
  const taken = (n: string) =>
    [...s.quantities.filter((x) => x.id !== id), ...s.lines].some((x) => x.name.toLowerCase() === n.toLowerCase());
  for (let i = 1; ; i += 1) if (!taken(i === 1 ? name : `${name} ${i}`)) return i === 1 ? name : `${name} ${i}`;
};
/** Several things said in one message: each is done, what comes of all of it is said once, and one step back takes all of it back. */
export async function doAll(
  c: Where,
  me: string,
  id: string,
  all: readonly Change[],
  missed: readonly string[] = [],
  now = new Date(),
): Promise<Changed> {
  const left = missed.length === 0 ? '' : ` Not clear: ${listed(missed.map((x) => `“${x}”`))}.`;
  if (all.length === 1) {
    const did = await doTo(c, me, id, all[0]!, now);
    return { ...did, said: `${did.said}${left}` };
  }
  const heads: string[] = [];
  const sum = await store(
    c,
    id,
    (s) =>
      all.reduce<Sum>((z, x) => {
        const next = changed(z, x);
        const head = next === z ? '' : headOf(z, x, next);
        if (head !== '') heads.push(head);
        return next;
      }, s),
    now,
  );
  return { sum, said: `${heads.join(' ')} ${says(sum.sum)}${left}`.trim() };
}

// ---- the team's calculators --------------------------------------------------------------------------------------------------------------------

export async function keep(c: Where, me: string, id: string, name: string | undefined, now = new Date()): Promise<KeptSum> {
  const called = name?.replace(/\s+/g, ' ').trim();
  const other = (await allSums(c)).find(
    (r) => r.sumId !== id && r.kept !== undefined && called !== undefined && r.sum.name.toLowerCase() === called.toLowerCase(),
  );
  if (other !== undefined) return refuse(`There is a calculator called “${other.sum.name}” already.`, 'taken');
  return changeSum(c, id, ({ unsure: _u, ...r }) => ({
    ...r,
    sum: { ...r.sum, ...(called !== undefined && called !== '' ? { name: CAP(called) } : {}) },
    kept: r.kept ?? { at: now.toISOString(), by: me },
    changed: now.toISOString(),
  }));
}
const plain = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(
      (w) => w.length > 1 && !/^(?:a|an|the|for|of|our|my|to|with|what|how|much|is|does|do|it|in|on|and|new|one|calculator|sum)$/.test(w),
    )
    .map(stem);
export interface Meant {
  readonly r: KeptSum;
  readonly changes: readonly Change[];
  readonly missed: readonly string[];
}
/** "Price a job: 8 hours, £120 materials": the calculator that is called so, with the numbers that were said. */
export function calculatorIn(text: string, all: readonly KeptSum[]): Meant | undefined {
  if (text.length > 400) return undefined;
  const said = new Set(plain(text));
  const near = all
    .filter((r) => r.kept !== undefined)
    .map((r) => ({ r, own: plain(r.sum.name) }))
    .filter((x) => x.own.length > 0 && x.own.every((w) => said.has(w)))
    .sort((a, b) => b.own.length - a.own.length)[0];
  if (near === undefined) return undefined;
  // one word is said of many things: then it takes numbers as well, or "calculator"
  const lone = near.own.length === 1 && !/\bcalculat/i.test(text);
  const own = new Set(near.own);
  const rest = text
    .split(/(?<=[\s,:;])/)
    .filter((w) => !plain(w).some((p) => own.has(p)) || /\d/.test(w))
    .join('')
    .replace(
      /^[^\p{L}\p{N}£$€₹]*(?:(?:please|can you|the|a|an|our|my|use|with|run|open|for|of|calculator|what|does|do|is|would|much|how|it|cost|costs)\b[\s,:]*)*/iu,
      '',
    )
    .replace(/^[\s:,;-]+|[\s?!.]+$/g, '');
  if (!/\d/.test(rest)) return lone ? undefined : { r: near.r, changes: [], missed: [] };
  const h = heardOf(rest, near.r.sum);
  if (h.changes.length === 0) return lone ? undefined : { r: near.r, changes: [], missed: [rest] };
  return { r: near.r, changes: h.changes, missed: h.missed };
}
/** A calculator used: a sum of its own, with its numbers looked up anew. The calculator stays as it is. */
export async function useSum(
  c: Where,
  me: string,
  m: Meant,
  o: { readonly asked: string; readonly timezone: string; readonly now?: Date },
): Promise<Changed> {
  const fresh = await freshened(c, m.r.sum, o.now);
  const heads: string[] = [];
  const s = m.changes.reduce<Sum>((z, x) => {
    const next = changed(z, x);
    if (next !== z) heads.push(headOf(z, x, next));
    return next;
  }, fresh.sum);
  const sum = await startSum(c, me, s, {
    asked: o.asked,
    timezone: o.timezone,
    how: 'used',
    from: m.r.sumId,
    name: m.r.sum.name,
    ...(o.now !== undefined ? { now: o.now } : {}),
  });
  const left = m.missed.length === 0 ? '' : ` Not clear: ${listed(m.missed.map((x) => `“${x}”`))}.`;
  return { sum, said: `${says(s)}${left}` };
}
/** Calculators kept, each once: finished pieces of work; and whoever asked for a price on a page. */
export const sumsIn = async (c: Where): Promise<readonly { readonly at: string; readonly what: 'calculator' | 'enquiry' }[]> =>
  (await allSums(c)).flatMap((r) => [
    ...(r.kept !== undefined ? [{ at: r.kept.at, what: 'calculator' as const }] : []),
    ...r.enquiries.map((e) => ({ at: e.at, what: 'enquiry' as const })),
  ]);

// ---- the page for customers --------------------------------------------------------------------------------------------------------------------

/** What customers would set themselves, if nobody says: how many, how long, how large; never a price or a cost of ours. */
export const usualAsks = (s: Sum) =>
  s.quantities
    .filter((x) => x.kind === 'number' && x.id !== s.free && x.from === undefined && x.off !== true)
    .slice(0, SUMS.ask)
    .map((x) => ({ id: x.id }));
export const setPage = (c: Where, me: string, id: string, p: PageAsked, now = new Date()): Promise<KeptSum> =>
  changeSum(c, id, (r) => {
    const s = r.sum;
    const a = lineOf(s, s.answer);
    if (p.on && r.kept === undefined) return refuse('Keep it as a calculator first.', 'not_kept');
    if (p.on && (a === undefined || a.kind !== 'money' || worked(s).values.get(s.answer) === undefined))
      return refuse('A page for customers shows a price. This sum gives none.', 'no_price');
    if (p.on && /^(?:Left over|Difference)$/.test(a?.name ?? ''))
      return refuse('This sum says what is left for you, and no price. Customers would see your profit.', 'inside');
    const asks = p.asks ?? r.page?.asks ?? usualAsks(s);
    for (const x of asks)
      if (quantityOf(s, x.id) === undefined || x.id === s.free) return refuse('That number is not here any more.', 'no_number');
    if (p.on && asks.length === 0) return refuse('Choose at least one number customers can set.', 'nothing_asked');
    const note = p.note === null ? undefined : (p.note ?? r.page?.note);
    const page: PricePage = {
      secret: p.renew === true || r.page === undefined ? newSecret() : r.page.secret,
      on: p.on,
      at: r.page?.on === true && p.on ? r.page.at : now.toISOString(),
      by: r.page?.on === true && p.on ? r.page.by : me,
      title: p.title ?? r.page?.title ?? s.name,
      ...(note !== undefined ? { note } : {}),
      asks,
    };
    return { ...r, page, changed: now.toISOString() };
  });
/** Somebody asked for it on the page. */
export const hearEnquiry = (c: Where, id: string, e: Omit<Enquiry, 'id' | 'at'>, now = new Date()): Promise<KeptSum> =>
  changeSum(c, id, (r) => ({
    ...r,
    changed: now.toISOString(),
    enquiries: [...r.enquiries, { id: `en_${newSumId().slice(3, 15)}`, at: now.toISOString(), ...e }].slice(-SUMS.enquiries),
  }));
export const seen = (
  c: Where,
  me: string,
  id: string,
  enquiry: string,
  more: { readonly draftId?: string } = {},
  now = new Date(),
): Promise<KeptSum> =>
  changeSum(c, id, (r) => {
    if (!r.enquiries.some((e) => e.id === enquiry)) return refuse('That is not here any more.', 'no_enquiry');
    return {
      ...r,
      enquiries: r.enquiries.map((e) => (e.id === enquiry ? { ...e, seen: e.seen ?? { at: now.toISOString(), by: me }, ...more } : e)),
    };
  });
const isMail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
/** An answer to somebody who asked on the page: what they set and what it came to, to read, change and send by a person. */
export async function quoteFor(
  c: Where,
  me: string,
  id: string,
  enquiry: string,
  now = new Date(),
): Promise<{ readonly draft: Draft; readonly sum: KeptSum }> {
  const r = await getSum(c, id);
  const e = r.enquiries.find((x) => x.id === enquiry) ?? refuse('That is not here any more.', 'no_enquiry');
  const sender = (c.workspace.name ?? '').trim();
  const facts = [
    { id: 'f1', label: 'What the page said', as: e.answer, from: { kind: 'text' as const, source: r.sumId, sentence: e.answer } },
    ...e.set.map((x, i) => ({
      id: `f${i + 2}`,
      label: x.label,
      as: x.words,
      from: { kind: 'text' as const, source: r.sumId, sentence: `${x.label}: ${x.words}` },
    })),
  ];
  const text = [
    `Hello ${e.name},`,
    '',
    `thank you for asking about ${low(r.page?.title ?? r.sum.name)}. This is what you put in on ${dayWords(nowIn(r.timezone, new Date(e.at)).day)}:`,
    '',
    ...e.set.map((x) => `- ${x.label}: ${x.words}`),
    '',
    `By that it comes to ${e.answer}. This is an estimate. Before we fix the price, is there anything we should know?`,
    '',
    'Best wishes,',
    sender === '' ? 'We' : sender,
  ].join('\n');
  const draft = await keepWritten(
    c,
    me,
    {
      what: 'message',
      called: 'message',
      title: `To ${e.name}`,
      subject: `Your price for ${low(r.page?.title ?? r.sum.name)}`,
      to: { name: e.name, ...(isMail(e.contact) ? { email: e.contact } : {}) },
      text,
      facts,
      blanks: [],
    },
    `answer ${e.name}, who asked for a price`,
    now,
  );
  return { draft, sum: await seen(c, me, id, enquiry, { draftId: draft.draftId }, now) };
}
export { boardFor };
