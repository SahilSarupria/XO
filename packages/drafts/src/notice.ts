/** ADR 0137 — something for everybody to read: a notice, a post, a vacancy, an agenda. */
import { justAbout, cap, linesAbout, low, rowFrom, soon, thingIn, withDays } from './here.js';
import type { Making } from './making.js';
import { aboutThing, sentence, end, reach } from './making.js';
import { type Page, type Say } from './page.js';
import { tells } from './steps.js';

export function notice(m: Making): Page | undefined {
  const { a, w } = m;
  const foot = w.business !== undefined ? m.facts.add('The business', w.business, { kind: 'name' }) : undefined;
  if (a.called === 'agenda') {
    const when = withDays(
      a.rest
        .replace(/^(?:for|of|to)\s+/i, '')
        .replace(/['’]s\b/g, '')
        .replace(/\s*\b(?:team\s+|weekly\s+)?meeting\b/i, ''),
      m.facts,
      w.today,
    );
    const say = (w.open ?? []).map((s): Say => ({ say: s, why: 'open in XO now' }));
    return m.page({
      what: 'notice',
      title: `Agenda: ${when}`,
      text: [
        `# Agenda: ${when}`,
        [
          `- ${m.blank('First point', say)}`,
          `- ${m.blank('Second point', say)}`,
          `- ${m.blank('Third point', say)}`,
          '- Who does what, and by when',
        ].join('\n'),
      ].join('\n\n'),
    });
  }
  // "for clients", "for the shop window": who reads it is not what it is about
  const forWhom =
    /^(?:for|to)\s+(?:all\s+|our\s+|the\s+|my\s+)*(?:customers?|clients?|members?|staff|team|public|everyone|everybody|visitors?|guests?|parents?|patients?|tenants?|residents?|students?|volunteers?|neighbours?|neighbors?|employees|website|web\s*site|window|door|(?:\p{L}+\s+)?(?:window|door|wall|board|page))\s*(?=$|about|that|on|of|to\s+say)/iu;
  const rest = a.rest.replace(forWhom, '').trim();
  const about0 = (a.about ?? rest.replace(/^(?:for|about|on|of|that|to\s+say(?:\s+that)?|saying(?:\s+that)?)\s+/i, ''))
    .replace(/[.?!]+$/, '')
    .trim();
  const about = about0 === '' ? (a.kind ?? a.called) : about0;
  const thing = thingIn(a.text, w.tables);
  const lines = linesAbout(about, w.docs, 5)
    .filter((l) => !tells(l))
    .map((l): Say => ({ say: end(l.text), why: l.source, from: { kind: 'text', source: l.source, sentence: l.text } }));
  if (/^(?:job\s|vacancy)/.test(a.called)) {
    // "for a mechanic" names who; "for the kitchen" names where, and who is said before it or is a person
    const role = cap(
      a.kind !== undefined
        ? `${a.kind}${about0 !== '' ? ` for ${about0.replace(/^an?\s+/i, '')}` : ''}`
        : /^the\s/i.test(about0)
          ? `person for ${about0}`
          : about.replace(/^an?\s+/i, ''),
    );
    return m.page({
      what: 'notice',
      title: `${cap(a.called)}: ${role}`,
      text: [
        `# ${role}`,
        foot !== undefined ? `${foot} is looking for ${/^[aeiou]/i.test(role) ? 'an' : 'a'} ${low(role)}.` : '',
        `What you will do: ${m.blank('What the work is', lines)}`,
        `Where and when: ${m.blank('Place and hours')}`,
        `Pay: ${m.blank('Pay')}`,
        `To apply: ${m.blank(
          'How to apply',
          reach(w).map((r) => ({ ...r, say: `write to or call ${r.say}` })),
        )}, by ${m.day('the last day')}.`,
      ]
        .filter((s) => s !== '')
        .join('\n\n'),
    });
  }
  const said = a.say !== undefined || /\b(?:that|to\s+say|saying)\b/i.test(rest) ? sentence(withDays(about, m.facts, w.today)) : undefined;
  // what a document says about just this is the notice, in its own words
  const own = justAbout(about, w.docs, 5).map((l) =>
    m.facts.add(l.source, end(l.text), { kind: 'text', source: l.source, sentence: l.text }),
  );
  const title = said !== undefined ? cap(a.called) : cap(about.replace(/^(?:our|the)\s+/i, ''));
  const body =
    said !== undefined
      ? [
          `# ${said.replace(/\.$/, '')}`,
          m.blank('What else they should know', [
            ...lines,
            { say: `We are open again as usual from ${m.day('the day')}.` },
            { say: 'We are sorry for the trouble.' },
          ]),
        ]
      : thing !== undefined
        ? [
            `# ${m.facts.add(thing.column.name, thing.as, rowFrom(thing.table, thing.column, thing.row))}`,
            aboutThing(m, thing.table, thing.row, thing.column).join('\n'),
            m.blank('What it says', lines),
          ]
        : own.length > 0
          ? [`# ${title}`, own.join('\n')]
          : [`# ${title}`, m.blank('What it says', lines), ...(lines.length > 0 ? [] : [m.blank('When', soon(w.today).slice(0, 3))])];
  return m.page({
    what: 'notice',
    title: said !== undefined ? said.replace(/\.$/, '').slice(0, 80) : `${cap(a.called)}: ${low(title)}`,
    text: [...body, `Questions? ${m.blank('How to reach you', reach(w))}`, foot ?? ''].filter((s) => s !== '').join('\n\n'),
  });
}
