/** ADR 0137 — a message to somebody, from what is known of them. */
import { stems } from '@xo/made-from';
import { type Table, type View } from '@xo/pictures';
import { toYou } from '@xo/ways';
import {
  justAbout,
  cap,
  cell,
  columnsIn,
  dayColumn,
  isMail,
  kindColumn,
  linesAbout,
  low,
  namedIn,
  newest,
  oneOf,
  personly,
  rowFrom,
  sharesWith,
  stateColumn,
  thingIn,
  whoIn,
  withDays,
} from './here.js';
import type { Making } from './making.js';
import { aboutThing, sentence, end, sign, rowsFor, lineOf, pickOf, pickIf, reach, saysOf, someone } from './making.js';
import { type Page, type Say } from './page.js';

export function message(m: Making): Page | undefined {
  const { a, w, o } = m;
  const people = whoIn(o.who ?? a.text, w.tables);
  const who = a.team === true ? undefined : people[0];
  // "write to somebody who is not in the records": their name is what was said
  const named =
    who === undefined && a.team !== true && a.every === undefined
      ? /\b(?:to|for|thank|with|from)\s+((?:(?:Mr|Mrs|Ms|Miss|Dr|Prof)\.?\s+)?\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){0,3})/u.exec(
          a.text,
        )?.[1]
      : undefined;
  if (a.loose === true && who === undefined) return undefined;
  const list =
    a.every === undefined || who !== undefined
      ? undefined
      : w.tables.find(
          (x) =>
            x.columns.some(isMail) &&
            sharesWith([...x.stems, ...x.columns.filter(personly).flatMap((c) => stems(c.name))], stems(a.every!)),
        );
  const all = a.team === true || (a.every !== undefined && who === undefined);
  const mine = who === undefined ? undefined : rowsFor(m, who);
  const row = mine === undefined ? undefined : o.row !== undefined && mine.table.cells[o.row] !== undefined ? o.row : mine.rows[0];
  const t = mine?.table;
  let what = '';
  let named1: string[] = [];
  if (t !== undefined && row !== undefined) {
    const cols = a.say !== undefined ? [] : columnsIn(a.text.replace(who!.name, ' '), t);
    if (mine!.meant || o.row !== undefined || cols.length > 0) what = lineOf(m, t, row, a.say ?? a.about);
    // "about her next shift": the line is what that heading says
    if (cols.length > 0) {
      named1 = saysOf(m, t, row, cols);
      if (!mine!.meant && o.row === undefined && !t.columns.some((c) => c === kindColumn(t) && mine!.rows.length > 1)) what = '';
    }
    // everything else that is known of them is one tap away
    for (const c of t.columns) if (!isMail(c) && !personly(c) && cell(t, c, row) !== '') m.value(t, c, row);
  }
  // what was said of it and the list says otherwise: a person looks before it goes out
  const kinds = t === undefined || row === undefined ? [] : mine!.said.filter((n) => n.column.kind === 'words' && n.column.says.size <= 12);
  const stands = t === undefined ? undefined : stateColumn(t);
  const against = kinds.find((n) => n.column === stands && n.no === n.rows.includes(row!));
  const like = kinds.filter((n) => n.column === stands || n.rows.includes(row!)).slice(0, 2);
  const name = who?.name ?? named;
  const hello = all
    ? 'Hello all,'
    : who !== undefined
      ? who.greet !== undefined
        ? `Hello ${m.facts.add(who.rows[0]!.column.name, who.greet, rowFrom(who.rows[0]!.table, who.rows[0]!.column, newest(who.rows[0]!.table, who.rows[0]!.rows)[0]!))},`
        : 'Hello,'
      : named !== undefined
        ? `Hello ${named.split(/\s+/).length >= 2 && !/^(?:Mr|Mrs|Ms|Miss|Dr|Prof)\b/.test(named) ? named.split(/\s+/)[0]! : named},`
        : `Hello ${m.blank('Name', someone(w))},`;
  const say = a.say !== undefined ? sentence(withDays(a.say, m.facts, w.today)) : undefined;
  const about = a.about !== undefined ? withDays(toYou(a.about.replace(/[.?!]+$/, '')), m.facts, w.today) : undefined;
  const paid = t !== undefined && row !== undefined ? stateColumn(t) : undefined;
  // what a sorting column says of it, where the words are about that column
  const near =
    t === undefined
      ? []
      : t.columns.filter(
          (c) => c.kind === 'words' && !personly(c) && !isMail(c) && (c === paid || sharesWith(stems(c.name), stems(a.text))),
        );
  const state = [...new Set([...near])]
    .filter((c) => cell(t!, c, row!) !== '' && namedIn(a.text, t!, [c]).length === 0 && !named1.some((x) => x.includes(low(c.name))))
    .slice(0, 2)
    .map((c): Say => ({ say: `${cap(low(c.name))}: ${m.value(t!, c, row!)}.`, why: 'from your records', from: rowFrom(t!, c, row!) }));
  const phone = reach(w);
  const open: Say[] = [
    { say: 'It is done.' },
    { say: `It will be done by ${m.day()}.` },
    { say: `Could you send us ${m.blank('what you need')}?` },
    { say: `Please call us on ${m.blank('your number', phone)}.` },
  ];
  const docs =
    about === undefined || (what !== '' && who !== undefined)
      ? []
      : linesAbout(about, w.docs, 3).map((l): Say => ({
          say: end(l.text),
          why: l.source,
          from: { kind: 'text', source: l.source, sentence: l.text },
        }));
  const body: string[] = [];
  const g = a.gist;
  const thing =
    who !== undefined && mine!.meant && g !== 'invite' ? undefined : thingIn(a.text.replace(who?.name ?? '\u0000', ' '), w.tables);
  const theirs = a.theirs === undefined ? undefined : ours(a.theirs.what.replace(/[.?!]+$/, ''));
  if (a.theirs !== undefined) {
    const sad =
      !a.theirs.asks &&
      /\b(?:too|not|never|no|late|slow|wrong|bad|poor|broke\w*|missing|damag\w*|dirty|cold|rude|long|unhappy|disappoint\w*|still|again|overcharg\w*|expensive|fault\w*)\b/i.test(
        theirs!,
      );
    body.push(
      a.theirs.asks
        ? /^(?:when|what|why|how|if|whether|where|which|who)\b/i.test(theirs!)
          ? `You asked ${theirs!}.`
          : `Thank you for asking about ${theirs!.replace(/^(?:for|about|to)\s+/i, '')}.`
        : `Thank you for telling us that ${theirs!}.${sad ? ' We are sorry about that.' : ''}`,
    );
    if (sad) body.push(...sorry(m));
    else
      body.push(
        m.blank('Your answer', [
          ...state,
          ...docs,
          ...linesAbout(theirs!, w.docs, 3).map((l): Say => ({
            say: end(l.text),
            why: l.source,
            from: { kind: 'text', source: l.source, sentence: l.text },
          })),
          ...open,
        ]),
      );
  } else if (g === 'sorry') {
    const why = /\b(?:for|about|that)\s+(?!(?:the\s+)?(?:customer|client)\b)([^,]{3,}?)$/i.exec(a.text.replace(name ?? '\u0000', ' '))?.[1];
    body.push(
      why !== undefined
        ? `We are sorry ${/\bthat\s/i.test(a.text) ? 'that' : 'for'} ${toYou(why.trim())}${what !== '' ? ` (${what})` : ''}.`
        : `We are sorry about ${what !== '' ? `your ${oneOf(t!)}: ${what}` : m.blank('what went wrong')}.`,
    );
    body.push(...sorry(m));
  } else if (g === 'thanks') {
    const why = /\bfor\s+(?!(?:me|us)\b)([^,]{3,}?)$/i.exec(a.text.replace(name ?? '\u0000', ' '))?.[1];
    const many = t !== undefined && mine!.rows.length > 1 ? since(m, t, mine!.rows) : undefined;
    body.push(
      `Thank you for ${why !== undefined ? toYou(why.trim()) : m.blank('what you are thankful for', [...(many !== undefined ? [many] : []), { say: 'your patience' }, { say: 'your help' }, { say: 'choosing us' }])}.`,
    );
    body.push(m.blank('Anything to add', [{ say: 'It means a lot to all of us.' }, { say: 'We hope to see you again soon.' }]));
  } else if (g === 'invite' || (thing !== undefined && a.say === undefined && !all)) {
    const its = thing === undefined ? [] : aboutThing(m, thing.table, thing.row, thing.column);
    const it =
      thing === undefined ? m.blank('What it is') : m.facts.add(thing.column.name, thing.as, rowFrom(thing.table, thing.column, thing.row));
    body.push(g === 'invite' ? `You are invited to our ${low(it)}.` : `This is about our ${low(it)}.`);
    if (its.length > 0) body.push(its.map((x) => `- ${x}`).join('\n'));
    else if (g === 'invite') body.push(`When and where: ${m.blank('Day and place')}`);
    body.push(g === 'invite' ? `Please let us know by ${m.day()} if you can come.` : m.blank('What you want to say', [...docs, ...open]));
  } else if (g === 'welcome') {
    body.push(`Welcome to ${w.business ?? m.blank('Your name')}. We are glad to have you with us.`, ...named1);
    body.push(
      m.blank(
        'What to know first',
        linesAbout(`${a.text} welcome before first start arrive contact`, w.docs, 6).map((l): Say => ({
          say: end(l.text),
          why: l.source,
          from: { kind: 'text', source: l.source, sentence: l.text },
        })),
      ),
    );
  } else {
    if (thing !== undefined && a.say === undefined)
      body.push(
        [
          `This is about our ${low(m.facts.add(thing.column.name, thing.as, rowFrom(thing.table, thing.column, thing.row)))}.`,
          ...aboutThing(m, thing.table, thing.row, thing.column).map((x) => `- ${x}`),
        ].join('\n'),
      );
    if (a.reply === true) body.push('Thank you for your message.');
    if (say !== undefined) {
      if (what !== '' && /\.$/.test(say)) body.push(`${say.slice(0, -1)}: ${what}.`);
      else body.push(say, ...(what !== '' ? [`This is about your ${oneOf(t!)}: ${what}.`] : []));
      body.push(...named1);
      if (docs.length > 0 && all) body.push(m.blank('What it says', docs));
    } else {
      if (named1.length > 0) body.push(...(what !== '' ? [`This is about your ${oneOf(t!)}: ${what}.`] : []), ...named1);
      else if (thing === undefined && (about !== undefined || what !== ''))
        body.push(
          `${all ? `This is about ${a.about!}` : `This is about ${about ?? `your ${oneOf(t!)}`}`}${what !== '' ? `: ${what}` : ''}.`,
        );
      const own = all && about !== undefined ? justAbout(about, w.docs, 4) : [];
      if (own.length > 0)
        body.push(own.map((l) => m.facts.add(l.source, end(l.text), { kind: 'text', source: l.source, sentence: l.text })).join('\n'));
      else if (named1.length === 0) body.push(m.blank('What you want to say', [...state, ...docs, ...open]));
    }
  }
  const subject =
    g === 'sorry' || a.theirs?.asks === false
      ? what !== ''
        ? `Your ${oneOf(t!)}`
        : 'Our apologies'
      : g === 'thanks'
        ? 'Thank you'
        : g === 'invite' && thing !== undefined
          ? `You are invited: ${thing.as}`
          : g === 'welcome'
            ? `Welcome to ${w.business ?? 'us'}`
            : about !== undefined && about.length <= 60
              ? cap(all ? a.about! : about)
              : say !== undefined
                ? brief(say)
                : what !== ''
                  ? `Your ${oneOf(t!)}`
                  : a.reply === true
                    ? 'Your message'
                    : `A message from ${w.business ?? 'us'}`;
  return m.page({
    what: 'message',
    title: `${cap(a.called)}${name !== undefined ? ` to ${name}` : a.team === true ? ' to the team' : list !== undefined ? ` to everybody in ${list.name.toLowerCase()}` : ''}`,
    subject,
    ...(name !== undefined || a.team === true
      ? {
          to: {
            name: name ?? 'the team',
            ...(who?.email !== undefined ? { email: who.email } : {}),
            ...(who?.emailAt !== undefined
              ? { row: t !== undefined && row !== undefined && who.emailAt.table === t.id ? { ...who.emailAt, row } : who.emailAt }
              : {}),
          },
        }
      : {}),
    text: [hello, ...body, sign(m)].join('\n\n'),
    ...(list !== undefined ? { every: { table: list.id, source: list.source } } : {}),
    ...(against !== undefined ? { against: { column: against.column.name, says: cell(t!, against.column, row!) } } : {}),
    ...(like.length > 0
      ? { like: like.map((n) => ({ column: n.column.name, value: n.as, ...(n.no ? { not: true as const } : {}) })) }
      : {}),
    // which of theirs it is, is asked where it can matter
    ...(t !== undefined && row !== undefined && (mine!.meant || o.row !== undefined || who!.company === false)
      ? pickIf(pickOf(t, [...new Set([row, ...mine!.rows])], row))
      : {}),
  });
}
/** The first part of a sentence that fits in a subject. */
const brief = (s: string): string => {
  const t = cap(s.replace(/[.?!]+$/, ''));
  return t.length <= 64 ? t : `${t.slice(0, 63).replace(/\s+\S*$/, '')}…`;
};
/** What they said of themselves and of us, said back to them. */
const ours = (s: string): string => toYou(s);
const sorry = (m: Making): string[] => [
  m.blank('What happened', [
    { say: 'It took us longer than we had planned.' },
    { say: 'We made a mistake, and it should not have happened.' },
    { say: 'We were waiting for something we needed to finish it.' },
    { say: 'We are finding out what happened.' },
  ]),
  m.blank('What happens now', [
    { say: `It will be put right by ${m.day()}.` },
    { say: `We will call you by ${m.day()}.` },
    { say: `To make up for it, ${m.blank('what you offer them')}.` },
    { say: 'Tell us how we can put it right for you.' },
  ]),
];
function since(m: Making, t: Table, rows: readonly number[]): Say {
  const d = dayColumn(t);
  const first = d === undefined ? undefined : [...rows].filter((i) => d.values[i] !== undefined).at(-1);
  const n = String(rows.length);
  const view: View = { table: t.id, as: 'number', of: 'count', where: [] };
  m.facts.add(`How many ${t.name.toLowerCase()}`, n, {
    kind: 'figure',
    source: t.source,
    view,
    read: `The rows of ${t.source} with this name, counted.`,
  });
  return {
    say: `the ${n} ${t.name.toLowerCase()}${first !== undefined ? ` since ${m.value(t, d!, first)}` : ''}`,
    why: 'counted in your records',
  };
}
