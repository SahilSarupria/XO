/**
 * ADR 0156 to 0159 — a choice kept and changed. A person says or taps what counts; XO works out what follows and says it in a sentence. Only a person
 * decides, and what was decided stays with its reasons.
 */
import {
  aligned,
  applied,
  aspectOf,
  bestWords,
  choiceFrom,
  COST,
  costWords,
  firstWords,
  guessed,
  LEVELS,
  lookAt,
  money,
  movedWords,
  mustWords,
  needsAsked,
  needWords,
  offerOf,
  optionOf,
  thingOf,
  turnWords,
  type Change,
  type Choice,
  type OfferIn,
  type ReadRules,
} from '@xo/choosing';
import { ErrorCode, XoError } from '@xo/errors';
import { dayWords } from '@xo/roads';
import { nowIn } from '../whole-jobs/rows.js';
import type { Where } from '../ways/service.js';
import { sentOf } from './letters.js';
import {
  allChoices,
  changeChoice,
  CHOICES,
  choiceOf,
  getChoice,
  keepChoice,
  newChoiceId,
  newSecret,
  type KeptChoice,
  type View,
} from './store.js';
import { lineOf, shape, type ChoiceLine, type ChoiceShown } from './view.js';

export const refuse = (message: string, reason: string): never => {
  throw new XoError(ErrorCode.PRECONDITION_FAILED, message, { context: { reason } });
};
export const dayOf = (r: Pick<KeptChoice, 'timezone'>, now = new Date()): string => nowIn(r.timezone, now).day;

export interface Start {
  readonly asked: string;
  readonly timezone: string;
  readonly how: KeptChoice['how'];
  readonly handed?: string;
  readonly mail?: KeptChoice['mail'];
  readonly from?: string;
  readonly now?: Date;
}
export async function startChoice(c: Where, me: string, choice: Choice, o: Start): Promise<KeptChoice> {
  const at = (o.now ?? new Date()).toISOString();
  return keepChoice(c, {
    ...choiceOf(choice),
    schema: 'xo.choice.v1',
    choiceId: newChoiceId(),
    at,
    by: me,
    changed: at,
    timezone: o.timezone,
    asked: o.asked.slice(0, 2_000),
    how: o.how,
    ...(o.handed !== undefined ? { handed: o.handed.slice(0, 60) } : {}),
    mail: o.mail ?? {},
    past: [],
    secret: newSecret(),
    asks: [],
    views: [],
    rounds: [],
    ...(o.from !== undefined ? { from: o.from } : {}),
  });
}
export async function showChoice(
  c: Where,
  r: KeptChoice,
  me: string,
  o: { readonly now?: Date; readonly url?: (name: string) => string } = {},
): Promise<ChoiceShown> {
  const sent = await sentOf(c, r, me);
  return shape(r, dayOf(r, o.now), {
    ...(o.url !== undefined && r.asks.length > 0 ? { links: r.asks.map((name) => ({ name, url: o.url!(name) })) } : {}),
    ...(sent !== undefined ? { sent } : {}),
  });
}
/** Those still open that somebody works on, those to be looked at again, and what was decided last. */
export async function listChoices(c: Where, now = new Date()): Promise<ChoiceLine[]> {
  const all = await allChoices(c);
  const since = new Date(now.getTime() - 45 * 86_400_000).toISOString();
  return all
    .map((r) => ({ r, line: lineOf(r, dayOf(r, now)) }))
    .filter(
      ({ r, line }) =>
        line.due === true ||
        (r.decided !== undefined
          ? r.decided.at > since
          : (r.changed > since && (r.past.length > 0 || r.asks.length > 0 || r.how === 'again')) || r.handed !== undefined),
    )
    .sort((a, b) => Number(b.line.due === true) - Number(a.line.due === true) || b.r.changed.localeCompare(a.r.changed))
    .map((x) => x.line);
}

export interface Changed {
  readonly choice: KeptChoice;
  readonly said: string;
  readonly quiet?: true;
  readonly option?: string;
  readonly aspect?: string;
  readonly open?: 'turns' | 'gaps' | 'cost' | 'duel' | 'people' | 'letter' | 'decide' | 'why';
  /** The letter that was made for somebody to read. */
  readonly draft?: string;
}
const listOf = (all: readonly string[]): string => (all.length < 2 ? (all[0] ?? '') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)!}`);
const cap = (c: Choice, id: string): string => (id === COST ? 'The price' : (aspectOf(c, id)?.name ?? ''));

/** What was done, in a few words. */
function headOf(c: Choice, x: Change, next: Choice): string {
  const name = (id: string) => optionOf(next, id)?.name ?? optionOf(c, id)?.name ?? '';
  switch (x.kind) {
    case 'counts':
      return `${cap(c, x.aspect)} ${LEVELS[x.level]}.`;
    case 'only':
      return `Only ${listOf(x.aspects.map((a) => cap(c, a).toLowerCase()))} ${x.aspects.length === 1 ? 'counts' : 'count'}.`;
    case 'order':
      return `${cap(c, x.more)} counts more than ${cap(c, x.less).toLowerCase()}.`;
    case 'must': {
      const [before, after] = [lookAt(c).order, lookAt(next).order];
      const gone = after.filter(
        (o) => o.out?.why === 'must' && o.out.aspect === x.aspect && before.find((y) => y.id === o.id)?.out === undefined,
      );
      const back = after.filter((o) => o.out === undefined && before.find((y) => y.id === o.id)?.out !== undefined);
      return `${cap(c, x.aspect)}: ${mustWords(aspectOf(next, x.aspect)!, aspectOf(next, x.aspect)!.must!, c.currency)}.${gone.length > 0 ? ` ${listOf(gone.map((o) => name(o.id)))} ${gone.length === 1 ? 'is' : 'are'} out.` : ''}${back.length > 0 ? ` ${listOf(back.map((o) => name(o.id)))} ${back.length === 1 ? 'is' : 'are'} in it again.` : ''}`;
    }
    case 'may':
      return `${cap(c, x.aspect)} is no must.`;
    case 'better':
      return `${cap(c, x.aspect)}: ${x.better} is better.`;
    case 'need': {
      const n = (['head', 'unit', 'sum', 'hour', 'day', 'month'] as const).flatMap((k) =>
        x.need[k] !== undefined
          ? [
              `${needWords(k, x.need[k]!, thingOf(next), next.currency)}${(k === 'unit' || k === 'sum') && next.need.each !== undefined ? ` a ${next.need.each}` : ''}`,
            ]
          : [],
      );
      return [
        n.length > 0 ? `Worked out for ${listOf(n)}.` : '',
        x.need.tax !== undefined ? (x.need.tax === 'with' ? 'Tax is counted in.' : 'Tax is left out.') : '',
        x.need.rate !== undefined ? `Tax is ${x.need.rate}%.` : '',
      ]
        .filter((s) => s !== '')
        .join(' ');
    }
    case 'value':
      return x.value === null
        ? `${name(x.option)}: ${cap(c, x.aspect).toLowerCase()} is open.`
        : `${name(x.option)}: ${cap(c, x.aspect).toLowerCase()} is noted.`;
    case 'price':
      return `${name(x.option)} is ${costWords(next, x.option) ?? money(x.amount, c.currency)} now.`;
    case 'tax':
      return `${name(x.option)}: tax is ${x.tax === 'in' ? 'in the price' : 'on top'}.`;
    case 'part':
      return `${name(x.option)} is ${costWords(next, x.option) ?? ''} ${x.off ? 'without that' : 'with that'}.`;
    case 'add':
      return `${x.name} is in it.`;
    case 'aside':
      return `${listOf(x.options.map(name))} ${x.options.length === 1 ? 'is' : 'are'} left aside.`;
    case 'back':
      return `${listOf(x.options.map(name))} ${x.options.length === 1 ? 'is' : 'are'} in it again.`;
    case 'aspect':
      return `“${x.name}” counts too: say how good each of them is there.`;
    case 'drop':
      return `${cap(c, x.aspect)} is taken out.`;
    case 'rather':
      return next.other === true
        ? `Noted. Nothing that is here explains that ${name(x.win)} is better than ${name(x.lose)}: something else counts for you. Add it, and it can be weighed.`
        : weighedNow(c, next);
    case 'rename':
      return `It is called “${next.name}”.`;
    default:
      return '';
  }
}
/** What an answer says about what counts. */
function weighedNow(was: Choice, next: Choice): string {
  const moved = next.aspects.flatMap((a) => {
    const b = aspectOf(was, a.id);
    return b === undefined || b.counts === a.counts ? [] : [`${cap(next, a.id)} ${LEVELS[a.counts]}`];
  });
  return moved.length === 0
    ? 'That fits what you said counts.'
    : `Then ${listOf(moved.map((m, i) => (i === 0 ? m.charAt(0).toLowerCase() + m.slice(1) : m.charAt(0).toLowerCase() + m.slice(1))))}.`;
}
const CHANGES: ReadonlySet<Change['kind']> = new Set([
  'counts',
  'only',
  'order',
  'must',
  'may',
  'drop',
  'better',
  'need',
  'value',
  'price',
  'tax',
  'part',
  'add',
  'aside',
  'back',
  'aspect',
  'rather',
  'rename',
]);

const store = (c: Where, id: string, f: (r: Choice) => Choice, now: Date): Promise<KeptChoice> =>
  changeChoice(c, id, (x) => {
    if (x.decided !== undefined) return refuse('This is decided. Open it again to change it.', 'decided');
    const { other: _o, currency: _c, people: _p, ...kept } = x;
    return {
      ...kept,
      ...choiceOf(f(choiceOf(x))),
      changed: now.toISOString(),
      past: [...x.past, { at: now.toISOString(), choice: choiceOf(x) }].slice(-CHOICES.past),
    };
  });

/** Options that were only named, and now more is said of them: what is known of each is read anew, and what was set stays. */
export async function refill(
  c: Where,
  id: string,
  offers: readonly OfferIn[],
  text: string,
  rules: ReadRules,
  now = new Date(),
): Promise<Changed> {
  const choice = await store(
    c,
    id,
    (y) => {
      const next = choiceFrom(aligned(offers), text, rules, { rest: text });
      return {
        ...next,
        name: y.name,
        need: { ...next.need, ...y.need, tax: next.need.tax },
        ...(y.people === true ? { people: true as const } : {}),
      };
    },
    now,
  );
  return { choice, said: needsAsked(choice).length > 0 ? '' : firstWords(choice, lookAt(choice)) };
}

/** What a person said or tapped, done. */
export async function doTo(c: Where, me: string, id: string, x: Change, now = new Date()): Promise<Changed> {
  const r = await getChoice(c, id);
  if (CHANGES.has(x.kind)) {
    check(r, x);
    const was = lookAt(r);
    const choice = await store(c, id, (y) => guessed(applied(y, x)), now);
    const next = lookAt(choice);
    const head = headOf(r, x, choice);
    const after = x.kind === 'rename' || choice.other === true ? '' : needsAsked(choice).length > 0 ? '' : movedWords(choice, was, next);
    return {
      choice,
      said: `${head} ${after}`.trim(),
      ...('aspect' in x ? { aspect: x.aspect } : {}),
      ...('option' in x ? { option: x.option } : {}),
      ...(x.kind === 'aspect' ? { aspect: choice.aspects.at(-1)!.id } : {}),
      ...(x.kind === 'rather' && choice.other !== true ? { open: 'duel' as const } : {}),
    };
  }
  switch (x.kind) {
    case 'undo': {
      if (r.decided !== undefined) return { choice: await undecide(c, id, now), said: 'It is open again.' };
      if (r.past.length === 0) return refuse('There is nothing to take back.', 'nothing');
      const choice = await changeChoice(c, id, (y) => {
        const p = y.past.at(-1);
        if (p === undefined) return y;
        const { other: _o, ...kept } = y;
        return { ...kept, ...p.choice, past: y.past.slice(0, -1), changed: now.toISOString() };
      });
      return { choice, said: 'As it was before.' };
    }
    case 'take': {
      const choice = await decide(c, me, id, { option: x.option, ...(x.why !== undefined ? { why: x.why } : {}) }, now);
      return {
        choice,
        said: `Decided: ${optionOf(choice, x.option)!.name}.${x.why === undefined ? ' Say why in a few words, and it can be answered later.' : ''}`,
        open: 'decide',
      };
    }
    case 'look':
      return { choice: await lookOn(c, id, x.on, now), said: `XO brings this up again on ${dayWords(x.on)}.` };
    case 'tell':
      return {
        choice: r,
        said: 'Each says for themselves what counts, on a page that never shows what anybody else said.',
        quiet: true,
        open: 'people',
      };
    default:
      return answer(r, x);
  }
}
/** What is named has to be here: a card can be older than the choice. */
function check(r: Choice, x: Change): void {
  const options =
    'option' in x && x.option !== undefined ? [x.option] : 'options' in x ? x.options : x.kind === 'rather' ? [x.win, x.lose] : [];
  if (options.some((o) => optionOf(r, o) === undefined)) refuse('That one is not here any more.', 'no_option');
  const aspects = 'aspect' in x ? [x.aspect] : 'aspects' in x ? x.aspects : x.kind === 'order' ? [x.more, x.less] : [];
  if (aspects.some((a) => aspectOf(r, a) === undefined)) refuse('That is not here any more.', 'no_aspect');
}
/** Several things said in one message: each is done, what came of all of it is said once, and one step back takes all of it back. */
export async function doAll(
  c: Where,
  me: string,
  id: string,
  all: readonly Change[],
  missed: readonly string[] = [],
  now = new Date(),
): Promise<Changed> {
  const left = missed.length === 0 ? '' : ` Not clear: ${listOf(missed.map((x) => `“${x}”`))}.`;
  if (all.length === 1) {
    const did = await doTo(c, me, id, all[0]!, now);
    return { ...did, said: `${did.said}${left}` };
  }
  const r = await getChoice(c, id);
  const was = lookAt(r);
  const heads: string[] = [];
  const choice = await store(
    c,
    id,
    (y) =>
      guessed(
        all.reduce<Choice>((z, x) => {
          if (!CHANGES.has(x.kind)) return z;
          check(z, x);
          const next = applied(z, x);
          heads.push(headOf(z, x, next));
          return next;
        }, y),
      ),
    now,
  );
  return {
    choice,
    said: `${heads.join(' ')} ${needsAsked(choice).length > 0 ? '' : movedWords(choice, was, lookAt(choice))}${left}`
      .replace(/\s+/g, ' ')
      .trim(),
  };
}
/** Asked, and nothing changes. */
function answer(r: KeptChoice, x: Change): Changed {
  const now = lookAt(r);
  const name = (id: string) => optionOf(r, id)?.name ?? '';
  const quiet = { choice: r, quiet: true as const };
  const why = (id: string): string => {
    const o = now.order.find((y) => y.id === id)!;
    const best = [...o.blocks]
      .sort((a, b) => b.has - a.has)
      .filter((b) => b.has > b.most * 0.6)
      .slice(0, 3);
    return best.length === 0 ? '' : ` It is strong in ${listOf(best.map((b) => cap(r, b.aspect).toLowerCase()))}.`;
  };
  if (x.kind === 'first')
    return {
      ...quiet,
      said: `${firstWords(r, now)}${now.first !== undefined && now.level.length === 0 ? why(now.first) : ''}`,
      ...(now.first !== undefined ? { option: now.first } : {}),
    };
  if (x.kind === 'why') {
    if (r.decided !== undefined) return { ...quiet, said: whyWords(r), open: 'why' };
    const id = x.option ?? now.first;
    if (id === undefined) return { ...quiet, said: firstWords(r, now) };
    const o = now.order.find((y) => y.id === id)!;
    const place = now.order.findIndex((y) => y.id === id) + 1;
    return {
      ...quiet,
      option: id,
      said:
        o.out !== undefined
          ? outWords(r, id)
          : id === now.first
            ? `${name(id)} comes first by what you said counts.${why(id)}`
            : `${name(id)} is number ${place}.${why(id)}`,
    };
  }
  if (x.kind === 'turns')
    return {
      ...quiet,
      open: 'turns',
      said:
        now.turns.length === 0
          ? 'Nothing small changes the answer: it holds whichever way you turn one thing.'
          : `Another would be first: ${now.turns
              .slice(0, 2)
              .map((t) => turnWords(t, r))
              .join('; ')}.`,
    };
  if (x.kind === 'gaps') {
    const m = now.gaps.filter((g) => g.matters);
    return {
      ...quiet,
      open: 'gaps',
      said:
        now.gaps.length === 0
          ? 'Nothing that counts is missing.'
          : m.length === 0
            ? `${now.gaps.length === 1 ? 'One thing is' : `${now.gaps.length} things are`} not said, and none of them would change which one comes first.`
            : `${m.length === 1 ? 'One thing' : `${m.length} things`} could change the answer: ${listOf(m.slice(0, 3).map((g) => `${name(g.option)}, ${cap(r, g.aspect).toLowerCase()}`))}.`,
    };
  }
  if (x.kind === 'cost') {
    const said = (id: string) => `${name(id)}: ${costWords(r, id) ?? 'not known'}`;
    return {
      ...quiet,
      open: 'cost',
      ...(x.option !== undefined ? { option: x.option } : {}),
      said:
        x.option !== undefined
          ? `${said(x.option)}.`
          : `${now.order
              .map((o) => said(o.id))
              .slice(0, 6)
              .join('; ')}.`,
    };
  }
  if (x.kind === 'best') {
    const b = needsAsked(r).length > 0 && x.aspect === COST ? undefined : bestWords(r, x.aspect, x.way);
    if (b !== undefined) return { ...quiet, aspect: x.aspect, ...b };
    return x.aspect === COST
      ? { ...quiet, said: firstWords(r, now) }
      : { ...quiet, aspect: x.aspect, said: 'That is not said for any of them.' };
  }
  if (x.kind === 'between') {
    const a = x.a;
    const b = x.b ?? now.first;
    if (b === undefined || a === b) return { ...quiet, option: a, said: `${name(a)} comes first as it stands.` };
    const [p, q] = [now.order.find((y) => y.id === a)!, now.order.find((y) => y.id === b)!];
    if (p.out !== undefined) return { ...quiet, option: a, said: outWords(r, a) };
    if (q.out !== undefined) return { ...quiet, option: b, said: outWords(r, b) };
    const [top, low] = p.has >= q.has ? [a, b] : [b, a];
    return {
      ...quiet,
      option: x.b === undefined ? a : top,
      said: `${name(top)} has more of what counts than ${name(low)}.${now.order.find((y) => y.id === low)!.beaten !== undefined ? ` ${name(low)} is better in nothing that counts.` : ''}`,
    };
  }
  return refuse('XO did not see what to change.', 'not_read');
}
const outWords = (r: Choice, id: string): string => {
  const o = lookAt(r).order.find((y) => y.id === id)!;
  const n = optionOf(r, id)!.name;
  if (o.out === undefined) return '';
  return o.out.why === 'aside'
    ? `${n} was left aside.`
    : `${n} is out: ${cap(r, o.out.aspect).toLowerCase()} has to be ${mustWords(aspectOf(r, o.out.aspect)!, aspectOf(r, o.out.aspect)!.must!, r.currency)}.`;
};
/** Why it was decided so, months later. */
export function whyWords(r: KeptChoice): string {
  const d = r.decided;
  if (d === undefined) return '';
  const n = optionOf(r, d.option)?.name ?? '';
  const counted = r.aspects
    .filter((a) => a.counts >= 2 || a.must !== undefined)
    .map((a) => (a.id === COST ? 'price' : a.name.toLowerCase()));
  const others = r.options.filter((o) => o.id !== d.option).map((o) => o.name);
  return [
    `${n} was chosen on ${dayWords(d.at.slice(0, 10))}${d.why !== undefined ? `, because ${d.why.replace(/[.\s]+$/, '')}` : ''}.`,
    counted.length > 0 ? `What counted: ${listOf(counted.slice(0, 5))}.` : '',
    others.length > 0 ? `The others were ${listOf(others.slice(0, 5))}${others.length > 5 ? ` and ${others.length - 5} more` : ''}.` : '',
    d.first !== undefined && d.first !== d.option ? `By what counted, ${optionOf(r, d.first)?.name ?? ''} came first.` : '',
  ]
    .filter((s) => s !== '')
    .join(' ');
}

// ---- deciding, and after ---------------------------------------------------------------------------------------------------------------------

export async function decide(
  c: Where,
  me: string,
  id: string,
  o: { readonly option: string; readonly why?: string },
  now = new Date(),
): Promise<KeptChoice> {
  return changeChoice(c, id, (r) => {
    if (optionOf(r, o.option) === undefined) return refuse('That one is not here any more.', 'no_option');
    const at = lookAt(r);
    const cost = costWords(r, o.option);
    const { handed: _h, ...x } = r;
    const same = r.decided?.option === o.option ? r.decided : undefined;
    const why = o.why ?? same?.why;
    return {
      ...x,
      changed: now.toISOString(),
      decided: {
        at: same?.at ?? now.toISOString(),
        by: same?.by ?? me,
        option: o.option,
        ...(why !== undefined && why.trim() !== '' ? { why: why.trim().slice(0, 500) } : {}),
        // two that are as good as level: whichever is taken came first
        ...(at.first !== undefined ? { first: at.level.includes(o.option) ? o.option : at.first } : {}),
        ...(cost !== undefined ? { cost } : {}),
      },
    };
  });
}
export const undecide = (c: Where, id: string, now = new Date()): Promise<KeptChoice> =>
  changeChoice(c, id, ({ decided: _d, look: _l, went: _w, ...r }) => ({ ...r, changed: now.toISOString() }));
export const lookOn = (c: Where, id: string, on: string | undefined, now = new Date()): Promise<KeptChoice> =>
  changeChoice(c, id, ({ look: _l, went: _w, ...r }) => {
    if (on !== undefined && on <= dayOf(r, now)) return refuse('Choose a day that is still to come.', 'past');
    return { ...r, ...(on !== undefined ? { look: on } : {}), changed: now.toISOString() };
  });
export const wentHow = (
  c: Where,
  me: string,
  id: string,
  how: 'well' | 'so' | 'badly',
  note: string | undefined,
  now = new Date(),
): Promise<KeptChoice> =>
  changeChoice(c, id, (r) => {
    if (r.decided === undefined) return refuse('Nothing was decided here yet.', 'open');
    return {
      ...r,
      went: { at: now.toISOString(), by: me, how, ...(note !== undefined ? { note: note.slice(0, 300) } : {}) },
      changed: now.toISOString(),
    };
  });
/** The same question again: what counted then, with the options as they were, to be brought up to date. */
export async function againFrom(c: Where, me: string, id: string, now = new Date()): Promise<KeptChoice> {
  const r = await getChoice(c, id);
  const { other: _o, ...plain } = choiceOf(r);
  return startChoice(
    c,
    me,
    { ...plain, answers: [] },
    { asked: r.asked, timezone: r.timezone, how: 'again', mail: r.mail, from: r.choiceId, now },
  );
}

// ---- options from somewhere else -----------------------------------------------------------------------------------------------------------

export function fromOffers(
  offers: readonly OfferIn[],
  text: string,
  rules: ReadRules,
  o: { readonly people?: boolean; readonly name?: string } = {},
): Choice {
  const c = choiceFrom(aligned(offers), text, rules, { rest: text, ...(o.people !== undefined ? { people: o.people } : {}) });
  return o.name === undefined ? c : { ...c, name: o.name };
}
/** One more option read from a paper or typed in. */
export const readOffer = (text: string, rules: ReadRules) =>
  offerOf(
    text.split('\n').map((t) => [{ text: t }]),
    rules,
  );

// ---- colleagues ------------------------------------------------------------------------------------------------------------------------------

export const setPeople = (c: Where, id: string, names: readonly string[], now = new Date()): Promise<KeptChoice> =>
  changeChoice(c, id, (r) => {
    const all = [...new Set([...r.asks, ...names.map((n) => n.replace(/\s+/g, ' ').trim()).filter((n) => n !== '')])];
    if (all.length > CHOICES.people) return refuse(`Up to ${CHOICES.people} people can be asked.`, 'too_many');
    return { ...r, asks: all, changed: now.toISOString() };
  });
export const hearView = (c: Where, id: string, v: Omit<View, 'at'>, now = new Date()): Promise<KeptChoice> =>
  changeChoice(c, id, (r) => {
    if (r.decided !== undefined) return refuse('This is decided already.', 'decided');
    if (!r.asks.includes(v.who)) return refuse('That link is not yours any more.', 'not_yours');
    return { ...r, views: [...r.views.filter((x) => x.who !== v.who), { ...v, at: now.toISOString() }], changed: now.toISOString() };
  });
/** Decisions somebody made, each once: a finished piece of work. */
export const decisionsIn = async (c: Where): Promise<readonly { readonly at: string }[]> =>
  (await allChoices(c)).flatMap((r) => (r.decided !== undefined ? [{ at: r.decided.at }] : []));
