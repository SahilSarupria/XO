/** ADR 0142 — a first wording for each letter of a line, from what the person said and the columns of the row. A person reads and changes it. */
import type { PlanWorkspace } from '@xo/understanding';
import { messageOf, PERSON, stemsOf, toThem, type Message } from '@xo/ways';
import type { Plan, Stop } from './plan.js';
import { doneWords, openWords } from './words.js';

const one = (label: string) =>
  label
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .toLowerCase()
    .replace(/ies$/, 'y')
    .replace(/([^s])s$/, '$1');

export function letterFor(p: Plan, s: Stop, ws: PlanWorkspace, sender?: string): Message | undefined {
  if (s.do !== 'write' || p.about === undefined) return undefined;
  if (s.message !== undefined) return s.message;
  const d = ws.datasets.find((x) => x.id === p.about);
  if (d === undefined) return undefined;
  const m = messageOf(
    {
      about: p.about,
      where: [...p.where, ...(s.only ?? [])],
      act: 'reach',
      when: { kind: 'now' },
      ...(s.say !== undefined ? { say: s.say } : {}),
    },
    ws,
    sender,
  );
  const [hello, , , , ...rest] = m.body.split('\n');
  const lines = rest.join('\n');
  const bye = lines.slice(lines.indexOf('Kind regards,'));
  const each = lines.slice(0, Math.max(0, lines.indexOf('Kind regards,'))).trimEnd();
  const thing = one(d.label);
  // a list of people is about them, not about "your member"
  const own = stemsOf(thing).some((w) => PERSON.has(w)) ? undefined : thing;
  const said = s.say !== undefined ? toThem(s.say) : undefined;
  // what is still open is what it is about, said once and not again on every line
  const c = p.open?.[0];
  const standing = c === undefined ? undefined : openWords(p);
  const down =
    standing === undefined || said !== undefined || s.who === 'done' || s.letter === 'order'
      ? undefined
      : /^no /.test(standing)
        ? `We have ${standing.replace(/ yet$/, '')} from you yet`
        : /^(?:not|still) /.test(standing) && !/^still .*\b(?:under|over|at (?:least|most))\b/.test(standing)
          ? `We have ${own !== undefined ? `your ${own}` : 'you'} down as “${standing}”`
          : undefined;
  const lean =
    c === undefined
      ? each
      : each
          .split('\n')
          .map((l) =>
            l
              .replace(new RegExp(`(?:, )?[^,{}]*\\{${c.column.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?::[a-z]+)?\\}`), '')
              .replace(/^- , /, '- '),
          )
          .join('\n');
  const put = (subject: string, text: string, withRows = true): Message => ({
    subject,
    body: [hello, '', text, '', ...(withRows && each !== '' ? [each, ''] : []), bye].join('\n'),
  });
  if (down !== undefined && (s.letter === 'first' || s.letter === 'remind')) {
    const rows = /\{(?!#|\/)/.test(lean) ? [lean.trimEnd(), ''] : [];
    return {
      subject:
        s.letter === 'remind'
          ? own !== undefined
            ? `Reminder: your ${own}`
            : 'A friendly reminder'
          : sender !== undefined
            ? `A note from ${sender}`
            : 'A note for you',
      body: [
        hello,
        '',
        `${s.letter === 'remind' ? 'A friendly reminder. ' : ''}${down}${rows.length > 0 ? ':' : '.'}`,
        '',
        ...rows,
        'If that is not right, just tell us.',
        '',
        bye,
      ].join('\n'),
    };
  }
  // by a day of their own: that day is what it is about
  if (s.when.kind === 'day' && said === undefined && (s.letter === 'remind' || s.letter === 'first')) {
    const { column } = s.when;
    return put(
      s.letter === 'remind' ? 'A friendly reminder' : sender !== undefined ? `A note from ${sender}` : 'A note for you',
      `${s.letter === 'remind' ? 'A friendly reminder. ' : ''}${column}: {${column}:date}`,
      false,
    );
  }
  switch (s.letter) {
    case 'remind':
      return put(
        own !== undefined ? `Reminder: your ${own}` : 'A friendly reminder',
        said !== undefined
          ? `A friendly reminder. ${said}`
          : own !== undefined
            ? `A friendly reminder about your ${own}.`
            : 'A friendly reminder about this:',
      );
    case 'thank':
      return put(
        'Thank you',
        said !== undefined
          ? `Thank you. ${said}`
          : p.open !== undefined && /^not /.test(openWords(p))
            ? `Thank you. We now have ${own !== undefined ? `your ${own}` : 'you'} down as “${doneWords(p)}”, so there is nothing more to do.`
            : 'Thank you. There is nothing more for you to do.',
        false,
      );
    case 'welcome':
      return put(
        sender !== undefined ? `Welcome to ${sender}` : 'Welcome',
        said !== undefined ? `Welcome! ${said}` : 'Welcome! It is good to have you with us.',
        false,
      );
    case 'sorry':
      return put(
        sender !== undefined ? `Sorry, from ${sender}` : 'We are sorry',
        said !== undefined ? `We are sorry. ${said}` : 'We are sorry about this:',
      );
    case 'order':
      return put(
        sender !== undefined ? `An order from ${sender}` : 'An order',
        said ?? 'We would like to order the following. Could you tell us the price, and when it can be here?',
      );
    default:
      return own !== undefined || said !== undefined
        ? own !== undefined
          ? m
          : { ...m, subject: sender !== undefined ? `A note from ${sender}` : 'A note for you' }
        : put(sender !== undefined ? `A note from ${sender}` : 'A note for you', 'We are writing to you about this:');
  }
}
