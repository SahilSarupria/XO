/** ADR 0164 — a conversation written down: who said they would, who was asked and said yes, and what was settled by it. */
import { partOf, DECIDED, DROPPED, MAYBE, OPEN, VERB } from './lexicon/words.js';
import { cap } from './names.js';
import { doerIn } from './owner.js';
import { clauses, type Reader, sentences } from './read.js';
import type { Row } from './rows.js';

interface Turn {
  readonly who: string;
  readonly text: string;
  readonly no: number;
}
const STAMP = '(?:\\[?\\(?(?:\\d{1,2}[/.]\\d{1,2}[/.]\\d{2,4},?\\s+)?\\d{1,2}:\\d{2}(?::\\d{2})?(?:\\s*[AP]M)?\\)?\\]?)';
/** "Date: …", "Conclusion: …" is a form, and nobody speaking. */
const LABEL =
  /^(?:dates?|time|day|place|location|venue|where|when|who|attendees?|participants?|present|apologies|agenda(?: item)?s?|topics?|subject|discussions?|conclusions?|results?|actions?(?: items?)?|decisions?|tasks?|owners?|responsible|deadlines?|due(?: date)?|status|notes?|next(?: steps?)?|open|questions?|summary|info|goals?|budget|risks?|yesterday|today|blockers?|background|outcome|purpose|priority|type|title|name|from|to|cc|re|todo|ap|aob|project|result)$/i;
const LINE = new RegExp(`^\\s*(?:${STAMP}\\s*[-–]?\\s*)?([\\p{L}][\\p{L}'’. -]{0,30}?)\\s*(?:\\(?${STAMP}\\)?)?\\s*:\\s+(\\S.*)$`, 'u');
const OVER = new RegExp(`^\\s*([\\p{Lu}][\\p{L}'’. -]{0,30}?)\\s+${STAMP}\\s*$|^\\s*${STAMP}\\s+([\\p{Lu}][\\p{L}'’. -]{0,30}?)\\s*$`, 'u');
export function turnsOf(text: string): Turn[] {
  const out: Turn[] = [];
  let over: string | undefined;
  text
    .replace(/\r/g, '')
    .split('\n')
    .forEach((l, i) => {
      if (l.trim() === '') return;
      const m = LINE.exec(l);
      const h = OVER.exec(l);
      if (h !== null && m === null) {
        over = (h[1] ?? h[2])!.trim();
        return;
      }
      if (m !== null && m[1]!.trim().split(/\s+/).length <= 3) {
        out.push({ who: m[1]!.trim(), text: m[2]!.trim(), no: i + 1 });
        over = undefined;
        return;
      }
      if (over !== undefined) {
        out.push({ who: over, text: l.trim(), no: i + 1 });
        return;
      }
      const p = out.at(-1);
      if (p !== undefined) out[out.length - 1] = { ...p, text: `${p.text} ${l.trim()}` };
      else out.push({ who: '', text: l.trim(), no: i + 1 });
    });
  return out;
}
/** Most lines begin with who speaks, and at least two of them come back. */
export function isTalk(text: string): boolean {
  if (/^\s*#{1,4}\s|^\s*[-*•]\s/m.test(text)) return false;
  const t = turnsOf(text).filter((x) => x.who !== '' && !LABEL.test(x.who.trim()) && partOf(x.who) === undefined);
  const n = new Map<string, number>();
  for (const x of t) n.set(x.who.toLowerCase(), (n.get(x.who.toLowerCase()) ?? 0) + 1);
  const back = [...n.values()].filter((k) => k >= 2).length;
  const lines = text.split('\n').filter((l) => l.trim() !== '').length;
  return t.length >= 4 && back >= 2 && t.length >= lines * 0.4 && n.size <= Math.max(4, t.length * 0.6);
}
const YES =
  /^(?:(?:ok(?:ay)?|and|well|then|so)[,.]?\s+)*(?:yes|yep|yeah|yup|sure|ok(?:ay)?|will do|of course|no problem|happy to|fine|absolutely|got it|on it|i(?:'ll| will)|can do|gladly|definitely|right|👍|✅|deal|works for me|(?:fine|good|ok(?:ay)?) (?:with|by|for) me|sounds good|good idea|perfect|great|agreed|let's do (?:that|it)|consider it done|leave it (?:to|with) me)\b|^👍|^✅/iu;
const NO = /^(?:no|nope|sorry|can't|cannot|i can't|i'm afraid|not really|unfortunately|rather not)\b/i;
const GO =
  /\b(?:let's (?:do|go|take|use|keep|stick|say|make|stay|move|have|book|order|start|not|leave)|we(?:'ll| will)? (?:go|stick|stay|keep|take) |(?:ok|right|fine|good),? (?:so )?(?:we'?re?|it'?s|that'?s) |that's (?:settled|decided|agreed)|\bit is[.!]?$|agreed\b|decided\b|(?:so )?we said\b|we're (?:going|doing|having|taking)|^(?:good|ok(?:ay)?|right|fine|great)[,.]?\s+.{5,80}\bthen[.!]?$)/i;
const ASK =
  /^(?:(?:and|so|then|ok(?:ay)?|right|great|thanks|good|no worries)[,.]?\s+)*(?:((?!(?:can|could|will|would)\b)\p{L}[\p{L}'-]+)\s*,?\s+)?(?:(?:can|could|will|would)\s+you|you\s+(?:can|could|do|take|get|bring|handle|book|call|send))(?:\s+(?:please|maybe|also|then|just|perhaps))*\s*(.*?)\??\s*$/iu;
const LATER =
  /\b(?:let's (?:look at|talk about|decide|see|discuss) (?:that|this|it|them) (?:after|later|next|then|another|when|once)|come back to (?:that|this|it)|park (?:that|this|it)|decide (?:that|this|it)? ?(?:next|later|another)|next time|another time|leave (?:that|this|it) open|we(?:'ll| will)? (?:need to|have to|must) (?:decide|think|find out))\b/i;

export function talkIn(text: string, rd: Reader): void {
  const turns = turnsOf(text);
  for (const t of turns) if (t.who !== '') rd.names.add(t.who, true);
  turns.forEach((t, i) => {
    const r: Row = { no: t.no, raw: t.text, text: t.who === '' ? t.text : `${t.who}: ${t.text}`, depth: 0, bullet: false };
    const me = rd.names.known(t.who) ?? t.who;
    // "15%. I don't want to decide that alone, I'll ask Henrik"
    const all = sentences(t.text).flatMap((s) => (/\?\s*$/.test(s) ? [s] : clauses(s, rd.names)));
    let got = false;
    // "and the second half?" "Me."
    const asked = turns[i - 1];
    const call = turns
      .slice(Math.max(0, i - 3), i)
      .reverse()
      .flatMap((x) => sentences(x.text).reverse())
      .find((x) => /\bwho\b/i.test(x) || (/\?\s*$/.test(x) && /^(?:and|what about)\b/i.test(x)));
    if (
      call !== undefined &&
      /^(?:me|i do|i can|i will|i(?:'ll| will| can) do (?:it|that)|i(?:'ll| will) take (?:it|that)|i'm on it|mine)\b[\s.!]*$/i.test(t.text)
    ) {
      const q = call.replace(/\?+$/, '');
      const who = /^(?:and\s+|so\s+)?who(?:'s|\s+is|\s+will|\s+can|\s+could|\s+wants\s+to)?\s+(.+)$/i.exec(q);
      rd.task(who?.[1] ?? q.replace(/^(?:and|so)\s+/i, ''), r, { who: [me], before: turns[i - 2]?.text });
      const it = rd.items.at(-1);
      if (it !== undefined) rd.items[rd.items.length - 1] = { ...it, who: [me], ask: 'kind' };
      return;
    }
    all.forEach((s, k) => {
      if (/^(?:(?:ok(?:ay)?|yes|good|great|fine|right|perfect)[,.]?\s*)*(?:agreed|settled|deal|done|exactly)?[.!\s]*$/i.test(s)) return;
      // the last thing said that has something in it
      const before =
        [
          ...all.slice(0, k).reverse(),
          ...turns
            .slice(Math.max(0, i - 3), i)
            .reverse()
            .flatMap((x) => sentences(x.text).reverse()),
        ].find(
          (x) => x.split(/\s+/).length >= 2 && !ASK.test(x) && !YES.test(x) && !NO.test(x) && !(GO.test(x) && x.split(/\s+/).length <= 4),
        ) ?? (k > 0 ? all[k - 1]! : (turns[i - 1]?.text ?? ''));
      const a = ASK.exec(s);
      const named =
        a?.[1] !== undefined && !/^(?:and|so|then|maybe|when|how|what|where)$/i.test(a[1]) ? rd.names.one(a[1], false) : undefined;
      // "What about the evening of the 14th?" "Works for me."
      const idea =
        /^(?:(?:and|so|then|or|ok(?:ay)?)[,.]?\s+)?(?:what about|how about|shall we|should we|why don't we|do we want to)\s+(.{4,}?)\?+$/i.exec(
          s,
        );
      if (
        idea !== null &&
        turns.slice(i + 1, i + 4).filter((x) => x.who !== t.who && YES.test(x.text)).length >= 1 &&
        !turns.slice(i + 1, i + 3).some((x) => NO.test(x.text))
      ) {
        rd.plain('decision', idea[1]!, r, {});
        got = true;
        return;
      }
      if (a !== null && !/^(?:hear|see|say|tell|explain|repeat|imagine|believe)\b/i.test(a[2] ?? '')) {
        // the answer of the one who was asked
        const next = turns
          .slice(i + 1, i + 5)
          .find((x) => x.who !== t.who && (named === undefined || (rd.names.known(x.who) ?? x.who) === named));
        const said = next?.text ?? '';
        const who = named ?? (next !== undefined ? (rd.names.known(next.who) ?? next.who) : undefined);
        const verb = /\byou\s+(do|take|get|bring|handle|book|call|send)\b/i.exec(s)?.[1];
        const what = /^(?:can|could|will|would)\b/i.test(s.replace(/^.*?(?=(?:can|could|will|would)\s+you)/i, ''))
          ? a[2]!
          : `${verb ?? ''} ${a[2] ?? ''}`.trim();
        if (NO.test(said) && !YES.test(said)) return;
        if (what === '' || !VERB.test(what.split(/\s+/)[0]!)) return;
        const day = rd.when(what) ?? rd.when(said);
        // "Can you do that by Monday?": what was taken on just before gets its day
        const taken = /^(?:do|get|finish|manage)\s+(?:that|it|this)\b/i.test(what)
          ? rd.items
              .map((y) => y.kind === 'task' && who !== undefined && y.who.includes(who) && y.no >= (turns[i - 3]?.no ?? 0))
              .lastIndexOf(true)
          : -1;
        if (taken >= 0 && YES.test(said)) {
          if (day?.by !== undefined) rd.items[taken] = { ...rd.items[taken]!, by: day.by };
          got = true;
          return;
        }
        const at = rd.items.length;
        rd.task(what, r, {
          who: who === undefined ? [] : [who],
          before,
          ...(YES.test(said) || /\bwill do\b/i.test(said) ? {} : { ask: 'maybe' as const }),
        });
        const it = rd.items[at];
        // "send me the file" is to whoever asked
        const mine = (x: string): string => x.replace(/\bme\b/g, me).replace(/\bmy\b/g, `${me}'s`);
        if (it !== undefined)
          rd.items[at] = {
            ...it,
            text: mine(it.text),
            who: who === undefined ? it.who : [who],
            ...(it.by === undefined && (day?.by ?? rd.when(said)?.by) !== undefined ? { by: (day?.by ?? rd.when(said)?.by)! } : {}),
          };
        got = true;
        return;
      }
      // "so we said the 23rd, yes?" "yes"
      const put = /^(.{8,}?),?\s+(?:yes|right|ok(?:ay)?|correct|agreed|no)\s*\?+$/i.exec(s);
      if (put !== null && turns.slice(i + 1, i + 4).some((x) => x.who !== t.who && YES.test(x.text))) {
        rd.plain('decision', put[1]!.replace(/^(?:ok(?:ay)?|right|fine|good|so|then)[,.]?\s+(?:so\s+)?(?:we said\s+)?/i, ''), r, {});
        got = true;
        return;
      }
      if (/\?\s*$/.test(s)) return;
      if (LATER.test(s)) {
        rd.plain('open', /\?\s*$/.test(before) ? before : s, r, {});
        got = true;
        return;
      }
      const d = doerIn(s, rd.names);
      if (d?.strong === true && !DROPPED.test(s) && !(/^let's\b/i.test(s) && !/^let's\s+(?:each|all)\b/i.test(s))) {
        const who = d.who.map((w) => (w === 'me' ? me : w));
        const offer = /^I can\b|\bcould\b/i.test(s) || MAYBE.test(s);
        const on = turns.slice(i + 1, i + 3).find((x) => x.who !== t.who)?.text ?? '';
        const at = rd.items.length;
        rd.task(s, r, {
          before,
          ...(offer && !YES.test(on) && !/\b(?:please|great|perfect|thanks|good)\b/i.test(on) ? { ask: 'maybe' as const } : {}),
        });
        const it = rd.items[at];
        // it was asked for one line above, and this is the yes
        const same = rd.items.slice(0, at).findIndex((y) => y.no >= (turns[i - 2]?.no ?? 0) && y.who.join() === who.join());
        if (it !== undefined && same >= 0 && it.text.split(/\s+/).length <= 3) {
          rd.items[same] = { ...rd.items[same]!, ...(it.by !== undefined ? { by: it.by } : {}) };
          rd.items.length = at;
        } else if (it !== undefined) rd.items[at] = { ...it, who };
        got = true;
        return;
      }
      // a question of the one before, and a short answer to it
      const q =
        k === 0 && asked !== undefined && asked.who !== t.who
          ? sentences(asked.text)
              .filter((x) => /\?\s*$/.test(x))
              .at(-1)
          : undefined;
      if (
        q !== undefined &&
        /^(?:(?:and|so|ok(?:ay)?)[,]?\s+)?(?:do we|are we|will we|which|when|what|how many|how much|where|at what)\b/i.test(q) &&
        s.split(/\s+/).length <= 6 &&
        !/\?|^(?:no idea|not sure|maybe|don't know|hm+|good question|let me|i'll|depends)\b/i.test(s) &&
        !GO.test(s)
      ) {
        rd.plain('decision', `${cap(q)} ${cap(s)}`, r, { ask: 'kind' });
        got = true;
        return;
      }
      if ((GO.test(s) || (DECIDED.test(s) && !/^(?:yes|yeah|yep)\b/i.test(s))) && !MAYBE.test(s)) {
        const pron = /\b(?:do it|do that|that|it|this)\b/i.test(s) && s.split(/\s+/).length <= 6;
        // "let's leave it out": what "it" is stands in the last question
        const last = turns
          .slice(Math.max(0, i - 4), i)
          .reverse()
          .flatMap((x) => sentences(x.text).reverse())
          .find((x) => /\?\s*$/.test(x) && x.split(/\s+/).length >= 3);
        const about = last ?? before;
        rd.plain(
          'decision',
          pron && about !== ''
            ? `${cap(s.replace(/[.!]+$/, ''))} (${about.replace(/[.?!]+$/, '')})`
            : s.replace(/^(?:ok(?:ay)?|right|fine|good|so|then)[,.]?\s+(?:so\s+)?(?:we said\s+)?/i, ''),
          r,
          {},
        );
        got = true;
        return;
      }
      if (OPEN.test(s)) {
        rd.plain('open', s, r, {});
        got = true;
        return;
      }
      if (rd.weak(s, r, {})) got = true;
    });
    if (!got) rd.leave(r, 'talk');
  });
}
