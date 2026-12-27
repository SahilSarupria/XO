/** ADR 0133 — a want turned into the steps XO's one engine runs, and into the sentence a person reads. */
import {
  columnFacts,
  emailColumn,
  labelColumn,
  lookupForEmail,
  scheduleWords,
  type PlanProposal,
  type PlanWorkspace,
  type ProposedStep,
  type Dataset,
  type ColumnFact,
} from '@xo/understanding';
import { stem, type Cond } from './conditions.js';
import type { Want, When } from './want.js';

export interface Message {
  readonly subject: string;
  readonly body: string;
}
/** How far below or above: the column a comparison between two columns is worked out in. */
const gapOf = (c: Cond) => `${c.column} less ${c.than!}`;

export const listOf = (ws: PlanWorkspace, w: Want): Dataset => ws.datasets.find((d) => d.id === w.about)!;

/** The rows, as steps: the list, what is brought in for an address, and the conditions. */
export function rowSteps(
  w: Want,
  ws: PlanWorkspace,
): {
  readonly steps: ProposedStep[];
  readonly email?: string;
  /** The list the address comes from, where it is another one. */ readonly from?: string;
} {
  const d = listOf(ws, w);
  const steps: ProposedStep[] = [{ op: 'records', dataset: d.id }];
  let email = emailColumn(columnFacts(d))?.header;
  let from: string | undefined;
  if (email === undefined && w.act === 'reach') {
    const via = lookupForEmail(ws, d);
    if (via !== undefined) {
      steps.push({ op: 'lookup', dataset: via.dataset.id, match: { record: via.record, other: via.other }, columns: [via.email] });
      email = via.email;
      from = via.dataset.label;
    }
  }
  for (const c of w.where) {
    const { than, ...f } = c;
    if (than === undefined) steps.push({ op: 'filter', ...f });
    else {
      steps.push({ op: 'compute', column: gapOf(c), fn: 'difference', of: [c.column, than] });
      steps.push({ op: 'filter', column: gapOf(c), test: c.test, value: 0 });
    }
  }
  if (w.top !== undefined) steps.push({ op: 'sort', column: w.top.column, descending: w.top.least !== true, limit: w.top.n });
  return { steps, ...(email !== undefined ? { email } : {}), ...(from !== undefined ? { from } : {}) };
}
const trigger = (when: When): ProposedStep[] =>
  when.kind === 'every' ? [{ op: 'trigger', schedule: when.schedule }] : when.kind === 'new' ? [{ op: 'trigger', onNew: true }] : [];

/** Every way that runs on the engine, as a proposal: bound and measured like any other before anybody uses it. */
export function proposalOf(
  w: Want,
  ws: PlanWorkspace,
  o: { readonly message?: Message; readonly destination?: string; readonly sender?: string } = {},
): PlanProposal {
  const { steps, email } = rowSteps(w, ws);
  const out = [...steps];
  if (w.act === 'reach') {
    const m = o.message ?? messageOf(w, ws, o.sender);
    out.push(
      { op: 'draft_messages', to: email ?? '', subject: m.subject, body: m.body, attach: false },
      { op: 'approve' },
      { op: 'send_messages' },
    );
  } else if (w.act === 'hand' && o.destination !== undefined) out.push({ op: 'call_destination', destination: o.destination });
  else out.push({ op: 'report' });
  return { origin: 'person', name: nameOf(w, ws), steps: [...out, ...trigger(w.when)], notPossible: [] };
}

const low = (s: string) => (/^\p{Lu}[\p{Ll}\s]/u.test(s) ? `${s.charAt(0).toLowerCase()}${s.slice(1)}` : s);
export function condWords(c: Cond): string {
  const { column: k, value: v } = c;
  if (c.than !== undefined)
    return `${low(k)} is ${c.test === 'below' ? 'under' : c.test === 'above' ? 'over' : c.test === 'at_most' ? 'at most' : 'at least'} its ${low(c.than)}`;
  switch (c.test) {
    case 'equals':
      return `${low(k)} is ${(c.or ?? [String(v)]).join(' or ')}`;
    case 'not_equals':
      return `${low(k)} is not ${(c.or ?? [String(v)]).join(' or ')}`;
    case 'contains':
      return `${low(k)} has “${String(v)}” in it`;
    case 'empty':
      return `no ${low(k)}`;
    case 'not_empty':
      return `${low(k)} is filled in`;
    case 'above':
      return `${low(k)} is over ${String(v)}`;
    case 'below':
      return `${low(k)} is under ${String(v)}`;
    case 'at_least':
      return `${low(k)} is at least ${String(v)}`;
    case 'at_most':
      return `${low(k)} is at most ${String(v)}`;
    case 'date_past':
      return `${low(k)} has passed`;
    case 'date_within':
      return c.days === 1 ? `${low(k)} is today or tomorrow` : `${low(k)} is in the next ${c.days} days`;
    case 'date_older_than':
      return `${low(k)} was more than ${c.days} days ago`;
    case 'date_before':
      return `${low(k)} is before ${String(v)}`;
    case 'date_after':
      return `${low(k)} is after ${String(v)}`;
  }
}
export const topWords = (t: NonNullable<Want['top']>): string =>
  `the ${t.n} with the ${t.day === true ? (t.least === true ? 'oldest' : 'newest') : t.least === true ? 'lowest' : 'highest'} ${low(t.column)}`;
export const whenWords = (w: When): string =>
  w.kind === 'now' ? 'once' : w.kind === 'new' ? 'whenever the list changes' : scheduleWords(w.schedule);

/** The want in one sentence: what a design, a watch or a goal made from it is kept under. */
export function sentenceOf(w: Want, ws: PlanWorkspace): string {
  const d = listOf(ws, w);
  const which = `${w.where.length > 0 ? ` where ${w.where.map(condWords).join(' and ')}` : ''}${w.top !== undefined ? `, ${topWords(w.top)}` : ''}`;
  const rows = `every row of ${d.label}${which}`;
  const when = w.when.kind === 'now' ? '' : `, ${whenWords(w.when)}`;
  switch (w.act) {
    case 'reach':
      return `Email the person in ${rows}${w.say !== undefined ? `: ${w.say}` : ''}${when}`.slice(0, 480);
    case 'hand':
      return `Hand over ${rows}${when}`.slice(0, 480);
    case 'watch':
      return `Say when there is a new row of ${d.label}${which}`.slice(0, 480);
    case 'aim':
      return `${w.direction === 'up' ? 'More' : 'Fewer'} rows of ${d.label}${which}`.slice(0, 480);
    default:
      return `List ${rows}${when}`.slice(0, 480);
  }
}
function nameOf(w: Want, ws: PlanWorkspace): string {
  const d = listOf(ws, w);
  const which = w.where.map(condWords).join(', ');
  return `${{ reach: 'Email', hand: 'Hand over', list: 'List', watch: 'Watch', aim: 'Count', write: 'Write about' }[w.act]} ${d.label.toLowerCase()}${which !== '' ? `: ${which}` : ''}`.slice(
    0,
    80,
  );
}

/** "They can collect their bike", "her repair", "his bike is ready", said to the person it is about. */
export const toYou = (s: string): string =>
  s
    .replace(/\b(?:he|she)(?:'s|\s+is)\b/gi, 'you are')
    .replace(/\b(?:he|she)\s+has\b/gi, 'you have')
    .replace(/\b(?:he|she)\b/gi, 'you')
    .replace(/\bhis\b/gi, 'your')
    .replace(/\bher\s+(?!(?:that|to|when|if|about|and|or|for|by|with|on|in|at|as|but|because|again|now|so)\b)(?=\p{L})/giu, 'your ')
    .replace(/\b(?:him|her)\b/gi, 'you')
    .replace(/\bthey're\b/gi, "you're")
    .replace(/\bthey\b/gi, 'you')
    .replace(/\btheirs\b/gi, 'yours')
    .replace(/\btheir\b/gi, 'your')
    .replace(/\bthem\b/gi, 'you')
    .trim();
export const toThem = (s: string): string => {
  const t = toYou(s);
  return `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.?!]$/.test(t) ? '' : /^(?:could|can|would|will)\b/i.test(t) ? '?' : '.'}`;
};
/** A first wording, from what the person said and the row's own columns; nothing is made up. A person reads and changes it. */
export function messageOf(w: Want, ws: PlanWorkspace, sender?: string): Message {
  const d = listOf(ws, w);
  const facts = columnFacts(d);
  const name = personColumn(facts);
  const full = facts.filter((f) => f.filled >= 0.99 && f.email < 0.3 && f.header !== name);
  const thing = full.find((f) => (f.dominant === 'identifier' || f.dominant === 'code') && f.distinct >= 0.8);
  const kind = full.find(
    (f) =>
      f !== thing &&
      f.dominant === 'text' &&
      !/\b(?:phone|mobile|tel|telephone|cell)\b/i.test(f.header) &&
      f.date < 0.5 &&
      !w.where.some((c) => c.column === f.header),
  );
  const meant = w.where.flatMap((c) => (c.test === 'empty' ? [] : full.filter((f) => f.header === c.column || f.header === c.than)));
  const field = (f: ColumnFact) => (f.date >= 0.6 ? `{${f.header}:date}` : `{${f.header}}`);
  const line = [...new Set([kind, thing])].filter((f): f is ColumnFact => f !== undefined).map(field);
  // what the rows are chosen by is said with them, unless the person has said it in their own words
  if (w.say === undefined) line.push(...[...new Set(meant)].slice(0, 2).map((f) => `${low(f.header)}: ${field(f)}`));
  const one = d.label
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .toLowerCase()
    .replace(/(?:ies)$/, 'y')
    .replace(/([^s])s$/, '$1');
  // a row that is somebody is nothing they have: "your member" is said to nobody
  const somebody = PERSON.has(stem(one.split(/\s+/).at(-1) ?? ''));
  const lines = [
    name !== undefined ? `Hello {${name}|there},` : 'Hello,',
    '',
    w.say !== undefined ? toThem(w.say) : somebody ? 'We are writing to you about this:' : `This is about your ${one}.`,
    '',
    // everything of theirs is in one email, a line each
    ...(line.length > 0 ? [`{#each}- ${line.join(', ')}`, '{/each}'] : []),
    'Kind regards,',
    ...(sender !== undefined ? [sender] : []),
  ];
  return {
    subject: !somebody ? `About your ${one}` : sender !== undefined ? `A note from ${sender}` : 'A note for you',
    body: lines.join('\n'),
  };
}
/** What the one a row is about may be called. */
export const PERSON = new Set(
  'name customer client member donor patient guest tenant student parent employee staff contact volunteer buyer attendee participant applicant owner person subscriber user supplier vendor contractor landlord driver teacher tutor instructor coach engineer technician candidate buyer seller visitor resident pupil'
    .split(' ')
    .map(stem),
);
/** The column a row's person or company is called by. */
export function personColumn(facts: readonly ColumnFact[]): string | undefined {
  const words = facts.filter((f) => f.email < 0.5 && f.date < 0.5 && f.number < 0.6);
  // "Member no" is what somebody is numbered by, not called
  const plain = words.filter(
    (f) => f.dominant !== 'identifier' && f.dominant !== 'code' && !/\b(?:no|number|id|code|ref|phone|mobile|tel)\b/i.test(f.header),
  );
  return (
    plain.find((f) =>
      f.header
        .toLowerCase()
        .split(/[^\p{L}]+/u)
        .some((x) => PERSON.has(stem(x))),
    )?.header ?? labelColumn(plain)
  );
}
