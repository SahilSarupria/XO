/**
 * ADR 0161, 0162 — a sum asked in the chat: said in a sentence, pasted as formulas, worked out with a calculator of the team, or something said of the one that
 * stands there. A program works it out; what it could not place is named, and can be put where it belongs by hand.
 */
import { askedIn, boardOf, heardOf, readFormulas, readSum, sumOf, termsIn, worked, type Board, type Sum } from '@xo/reckoning';
import { XoError } from '@xo/errors';
import type { GovernedDeps } from '../chat/governed.js';
import { recordSum } from '../sums/audit.js';
import { figureFor } from '../sums/figures.js';
import { sumByModel } from '../sums/model.js';
import { calculatorIn, doAll, doTo, showSum, startSum, useSum, type Changed } from '../sums/service.js';
import { allSums, type KeptSum } from '../sums/store.js';
import type { Where } from '../ways/service.js';
import type { AskAnswer } from './ask-types.js';

export interface SumAskOptions {
  readonly timezone: string;
  readonly last?: string | undefined;
  /** The model this workspace chose, if one can be used: it only writes again what was said. */
  readonly model?: () => Promise<GovernedDeps | undefined>;
  readonly onModel?: () => void;
  readonly now?: Date;
}
export async function sumAnswer(c: Where, r: KeptSum, more: Partial<Omit<Changed, 'sum'>> = {}, now = new Date()): Promise<AskAnswer> {
  return {
    kind: 'sum',
    sumId: r.sumId,
    name: r.sum.name,
    ...(more.said !== undefined && more.said !== '' ? { said: more.said } : {}),
    ...(more.quiet === true ? { quiet: true as const } : {}),
    ...(more.tile !== undefined ? { tile: more.tile } : {}),
    ...(more.open !== undefined ? { open: more.open } : {}),
    sum: await showSum(c, r, { now }),
  };
}
const numbers = (s: Sum): number => s.quantities.filter((x) => x.value !== undefined && x.guess === undefined).length;
/** The currency this workspace counts in, as its last sums had it; the words say it where they say one. */
const usual = (all: readonly KeptSum[]): { readonly currency?: string } => {
  const c = all.find((r) => r.sum.currency !== undefined)?.sum.currency;
  return c === undefined ? {} : { currency: c };
};
export async function askForSum(c: Where, me: string, text: string, o: SumAskOptions): Promise<AskAnswer | undefined> {
  const now = o.now ?? new Date();
  const all = await allSums(c);
  const last = o.last === undefined ? undefined : all.find((r) => r.sumId === o.last);
  const rules = usual(all);
  const pasted = text.length > 4_000 ? undefined : readFormulas(text);
  const read = text.length > 4_000 || pasted !== undefined ? undefined : readSum(text, rules);
  const fresh = pasted ?? read?.sum;
  // said in words nothing of which was passed over: only then it is an answer, and otherwise a person says whether it was meant so
  const sure = pasted !== undefined || read === undefined || read.doubts.length === 0;
  const whole = fresh !== undefined && fresh.unused === undefined && numbers(fresh) >= 2;
  // "price a job: 8 hours, £120 materials": a calculator of the team, where its numbers were understood
  const meant = calculatorIn(text, all);
  if (meant !== undefined && (meant.missed.length === 0 || !whole)) {
    const did = await useSum(c, me, meant, { asked: text, timezone: o.timezone, now });
    await recordSum(c, me, 'sum.used', did.sum.sumId, { how: 'words' });
    return sumAnswer(c, did.sum, { said: did.said }, now);
  }
  if (last !== undefined && text.length <= 400) {
    const h = heardOf(text, last.sum);
    const known = h.changes.length > 0 && (h.missed.length === 0 || !whole);
    // "and a £50 stall" is said of the sum; a whole new question is one of its own
    const next = whole && h.changes.length > 0 && numbers(fresh) >= 3 && !/^\W*(?:and|but|then|now|ok|make|with|what if|if)\b/i.test(text);
    if (known && !next) {
      try {
        const did = await (h.changes.length === 1 && h.missed.length === 0
          ? doTo(c, me, last.sumId, h.changes[0]!, now)
          : doAll(c, me, last.sumId, h.changes, h.missed, now));
        if (did.quiet !== true)
          await recordSum(c, me, h.changes[0]!.kind === 'keep' ? 'sum.kept' : 'sum.changed', last.sumId, {
            how: h.changes.length === 1 ? h.changes[0]!.kind : 'several',
          });
        return await sumAnswer(c, did.sum, did, now);
      } catch (e) {
        // it was plainly meant for this sum, and cannot be done: that is the answer
        if (e instanceof XoError) return sumAnswer(c, last, { said: e.message, quiet: true }, now);
        throw e;
      }
    }
    // "use our average hours": a number out of the lists here, for the number that is called so
    const own = /^(?:use|take|with|make it|put in)\s+(our\s+.{3,120})$/i.exec(text.replace(/[.!\s]+$/, ''));
    if (own !== null) {
      const f = await figureFor(c, own[1]!, now);
      const q = f === undefined ? undefined : tileFor(own[1]!, last.sum, f.kind);
      if (q !== undefined) {
        const did = await doTo(c, me, last.sumId, { kind: 'figure', id: q, ask: own[1]! }, now);
        await recordSum(c, me, 'sum.changed', last.sumId, { how: 'figure' });
        return sumAnswer(c, did.sum, did, now);
      }
    }
  }
  if (whole && sure) return begin(c, me, text, fresh, o, now);
  // read in part, or not at all: a model may write the lines, and the program works them out
  if (text.length <= 2_000 && (fresh !== undefined || asksForSum(text))) {
    const model = await o.model?.();
    if (model !== undefined) {
      o.onModel?.();
      const s = await sumByModel(model, text);
      // two who read it on their own and come to the same: that is how it was meant
      if (whole && s !== undefined && s.unused === undefined)
        return begin(c, me, text, sameAnswer(fresh, s) ? fresh : s, o, now, sameAnswer(fresh, s) ? {} : { byModel: true, unsure: true });
      if (s !== undefined && !whole && (fresh === undefined || (s.unused ?? []).length < (fresh.unused ?? []).length))
        return begin(c, me, text, s, o, now, { byModel: true });
    }
  }
  if (whole) return begin(c, me, text, fresh, o, now, { unsure: true });
  // what was left out has a place where the numbers are laid out: then it is shown so, and asked whether it is right
  if (fresh?.unused !== undefined) {
    const board = boardOf(text, rules);
    const made = board === undefined ? undefined : sumOf(board);
    if (
      board !== undefined &&
      made !== undefined &&
      'sum' in made &&
      made.sum.unused === undefined &&
      worked(made.sum).values.has(made.sum.answer)
    )
      return laid(c, me, text, board, made.sum, o, now);
  }
  // a sum with something left out is shown with what was left out, and one number alone is no sum
  return fresh === undefined || numbers(fresh) < 2 ? undefined : begin(c, me, text, fresh, o, now);
}
function sameAnswer(a: Sum, b: Sum): boolean {
  const [x, y] = [worked(a).values.get(a.answer), worked(b).values.get(b.answer)];
  return x !== undefined && y !== undefined && Math.abs(x - y) <= Math.max(0.005, Math.abs(x) * 1e-6);
}
async function begin(
  c: Where,
  me: string,
  text: string,
  s: Sum,
  o: SumAskOptions,
  now: Date,
  more: { readonly byModel?: true; readonly unsure?: true } = {},
): Promise<AskAnswer> {
  const how = /[=]/.test(text) && readFormulas(text) !== undefined ? 'formulas' : 'said';
  const r = await startSum(c, me, s, { asked: text, timezone: o.timezone, how, ...more, now });
  await recordSum(c, me, 'sum.made', r.sumId, { how, numbers: s.quantities.length, ...more });
  if (more.unsure === true) return sumAnswer(c, r, { said: 'XO read it like this. Is that how you meant it?', quiet: true }, now);
  return sumAnswer(c, r, (s.unused ?? []).length > 0 ? { open: 'board' } : {}, now);
}
/** The number a figure of the lists is for: the one that is called like it, or the only one of its kind. */
function tileFor(text: string, s: Sum, kind: string): string | undefined {
  const words = new Set(
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .map((w) => w.replace(/s$/, '')),
  );
  const same = s.quantities.filter((x) => x.id !== s.free && (x.kind === kind || (kind === 'number' && x.kind === 'money')));
  const near = same
    .map((x) => ({
      x,
      n: `${x.name} ${x.unit ?? ''}`
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((w) => w.length > 2 && words.has(w.replace(/s$/, ''))).length,
    }))
    .sort((a, b) => b.n - a.n);
  return near[0] !== undefined && near[0].n > 0 ? near[0].x.id : same.length === 1 ? same[0]!.id : undefined;
}
/** It asks for a figure and gives at least two, one of them money or a share: a sum, whoever works it out. */
export function asksForSum(text: string): boolean {
  if (text.length > 2_000 || askedIn(text) === undefined) return false;
  const t = termsIn(text);
  return t.length >= 2 && t.length <= 12 && t.some((x) => x.kind !== 'number');
}
/** Where nothing else has an answer: the numbers of the words as chips, laid out as far as XO can guess, for a person to put right. */
export async function sortForSum(c: Where, me: string, text: string, o: SumAskOptions): Promise<AskAnswer | undefined> {
  if (!asksForSum(text)) return undefined;
  const board = boardOf(text, usual(await allSums(c)));
  if (board === undefined) return undefined;
  const made = sumOf(board);
  // with something missing there is no sum yet: every sum of money added up, to begin with
  const found =
    'sum' in made
      ? { board, sum: made.sum }
      : (() => {
          const all = { ...board, find: 'total' as const };
          const x = sumOf(all);
          return 'sum' in x ? { board: all, sum: x.sum } : undefined;
        })();
  if (found === undefined || worked(found.sum).values.size === 0) return undefined;
  return laid(c, me, text, found.board, found.sum, o, o.now ?? new Date());
}
/** Laid out by XO as far as it can guess: no answer yet, until a person says that it is right. */
async function laid(c: Where, me: string, text: string, board: Board, s: Sum, o: SumAskOptions, now: Date): Promise<AskAnswer> {
  const r = await startSum(c, me, s, { asked: text, timezone: o.timezone, how: 'sorted', board, unsure: true, now });
  await recordSum(c, me, 'sum.made', r.sumId, { how: 'sorted', numbers: board.chips.length });
  return sumAnswer(c, r, { said: 'XO is not sure how these belong together. Is it like this?', quiet: true, open: 'board' }, now);
}
