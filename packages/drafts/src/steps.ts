/** ADR 0137 — what to do, line by line, out of the documents that say so. */
import { stems } from '@xo/made-from';
import { cap, docIn, linesAbout, linesOf, low, nameStems, sharesWith, type Line } from './here.js';
import type { Making } from './making.js';
import { type Page, type Say } from './page.js';

const DO = new Set(
  'archive assign back bake brush burn chop click cool decorate dial dry dust email encourage fasten fetch fold gather hang heat insert iron issue knock lower mop peel polish pour protect rake refill refresh refuse reheat replenish respect respond restart restock rotate scrub search sit slice smile soak sow spray spread stack stand stick stir sweep taste tie top touch trim unpack verify water weed add agree allow answer apply arrange ask attach avoid begin book bring build buy call carry change charge check choose clean clear close collect come complete confirm contact cook copy count cover create cut decide deliver dispose do draw drive empty enter explain feed file fill find finish fit follow get give go greet hand have help hold inform inspect invite keep label lay leave let lift list load lock log look make mark measure meet mix move note notify offer open order pack park pass pay phone pick place plan plug post prepare press print pull push put read receive record refund register remember remind remove repair repeat replace reply report request reset return review rinse run save scan schedule seal see select send serve set share show shut sign sort speak start stay stop store submit supply switch take talk tell test thank throw tick tidy tighten track train transfer treat try turn type unlock unload update upload use vacuum visit wait walk warm wash wear weigh welcome wipe work wrap write'.split(
    ' ',
  ),
);
/** A line that tells somebody to do something: it begins with what to do, or with never, always or make sure. */
export function tells(l: Pick<Line, 'text' | 'item'>): boolean {
  const t = l.text.replace(
    /^(?:(?:when|if|after|before|once|at|in|on|every|each)\b[^,]{2,80},\s*|(?:first|then|next|finally|now|also)[,\s]+)/i,
    '',
  );
  if (/^(?:never|always|do\s+not|don['’]t|make\s+sure|please|ensure|remember|be\s+(?:sure|careful|polite))\b/i.test(t)) return true;
  const w = /^[\p{L}]+/u.exec(t)?.[0].toLowerCase() ?? '';
  // "Cash up, lock the till …": what it goes on with is something to do
  const next = /^\p{Lu}\p{L}+(?:\s+\p{L}+){0,3},\s+(?:and\s+|then\s+)?(\p{L}+)/u.exec(t)?.[1]?.toLowerCase();
  if (next !== undefined && DO.has(next) && !/^(?:the|a|an|our|we|it|this|there|they)\b/i.test(t)) return true;
  return DO.has(w) || (l.item && !/^(?:the|a|an|our|we|it|this|there|they|he|she|i)\b/i.test(t) && t.split(/\s+/).length <= 14);
}
export function steps(m: Making): Page | undefined {
  const { a, w } = m;
  const doc = docIn(a.rest, w.docs);
  const topic = a.rest
    .replace(/^(?:for|of|on|about|to|from|how\s+to)\s+/i, '')
    .replace(
      /\bfor\s+(?:the\s+|our\s+|my\s+)?(?:new\s+)?(?:staff|starters?|people|employees|members?|volunteers?|joiners?|team|colleagues|everyone)\b.*$/i,
      '',
    )
    .trim();
  const all = (doc !== undefined ? [doc] : w.docs).flatMap(linesOf);
  const words = stems(topic).filter((s) => s.length > 2 && (doc === undefined || !nameStems(doc.name).includes(s)));
  // the part of a document that is called like it, or the sentences that say something about it
  const part = words.length === 0 ? [] : all.filter((l) => sharesWith(stems(l.heading), words));
  const about = part.length > 0 ? part : words.length === 0 ? all : linesAbout(topic, doc !== undefined ? [doc] : w.docs, 12);
  const lines = about.filter(tells).slice(0, 40);
  const head = `# ${cap(a.called)}${topic !== '' ? `: ${low(topic)}` : ''}`;
  if (lines.length < (part.length > 0 ? 1 : 2)) {
    if (a.loose === true) return undefined;
    const say = about
      .slice(0, 6)
      .map((l): Say => ({ say: l.text, why: l.source, from: { kind: 'text', source: l.source, sentence: l.text } }));
    return m.page({
      what: 'steps',
      title: `${cap(a.called)}${topic !== '' ? `: ${low(topic)}` : ''}`,
      text: [head, ['☐ ' + m.blank('First step', say), '☐ ' + m.blank('Next step', say), '☐ ' + m.blank('Last step', say)].join('\n')].join(
        '\n\n',
      ),
    });
  }
  // what the part gives a figure for is worth knowing before starting
  const know = part.filter((l) => !lines.includes(l) && /\d/.test(l.text)).slice(0, 3);
  const parts = new Map<string, Line[]>();
  for (const l of lines) parts.set(l.heading, [...(parts.get(l.heading) ?? []), l]);
  return m.page({
    what: 'steps',
    title: `${cap(a.called)}${topic !== '' ? `: ${low(topic)}` : ''}`,
    text: [
      head,
      ...(know.length > 0
        ? [know.map((l) => m.facts.add(l.source, l.text, { kind: 'text', source: l.source, sentence: l.text })).join(' ')]
        : []),
      ...[...parts].map(([h, ls]) =>
        [
          ...(h !== '' && parts.size > 1 ? [`## ${h}`] : []),
          ...ls.map((l) => `☐ ${m.facts.add(l.source, l.text, { kind: 'text', source: l.source, sentence: l.text })}`),
        ].join('\n'),
      ),
    ].join('\n\n'),
  });
}
