/** ADR 0176 — is a paper to be read, are two to be held against each other, and is what was pasted a paper at all? */
import { CONTRACT_HEAD } from './lexicon/words.js';
import { kindOf, readBlocks } from './read.js';
import { blocksOf, squash } from './text.js';

const PAPER =
  'letter|contract|agreement|lease|tenancy|licen[cs]e|offer|policy|terms(?: and conditions| & conditions| of (?:use|service|business))?|t&cs?|small print|fine print|document|paper|e-?mail|notice|statement|form|quote|permit|deed|nda|sow|order|booking|conditions|rules|message|text|clause|version|draft|file|pdf|thing';
/** What somebody says who has a paper before them. */
const READ = new RegExp(
  [
    `\\bwhat (?:does|do|did) (?:this|that|the|it|they|these)\\b.{0,40}\\b(?:want|say|mean|ask|expect|need|require|commit|bind|tell)`,
    `\\bwhat(?:'s| is| are)? (?:in|the (?:catch|gist|key (?:points|dates|terms)|important))\\b`,
    `\\bwhat (?:do|must|should|does) (?:i|we)\\b.{0,30}\\b(?:do|send|pay|agree|sign|know|look|watch|check|ask|reply)\\b`,
    `\\bwhat (?:am i|are we|would (?:i|we) be) (?:signing|agreeing|committing|getting into|letting)`,
    `\\b(?:explain|read|go through|look (?:at|over|through)|check|review|summari[sz]e|sum up|break down|walk me through|analy[sz]e|understand)\\b.{0,30}\\b(?:(?:this|these|that|it)\\b|(?:the|my|our|their|your|an?)\\s+(?:\\p{L}+\\s+){0,2}(?:${PAPER})\\b)`,
    `\\b(?:should|can|shall) (?:i|we) (?:sign|agree|accept)`,
    `\\b(?:safe|ok|okay|fine|fair) to sign\\b`,
    `\\b(?:anything|something) (?:i|we)? ?(?:should|need to|must|have to|odd|unusual|important)\\b.{0,30}`,
    `\\b(?:deadlines?|due dates?|dates|obligations|duties|red flags?|risks?|key (?:points|dates|terms)|to-?dos?)\\b.{0,24}\\b(?:in|from|of|out of)\\b.{0,20}\\b(?:this|the|it|here)`,
    `\\b(?:when|how|can|until when|by when)\\b.{0,30}\\b(?:cancel|get out|end|leave|terminate|renew|reply|pay)\\b`,
    `\\b(?:tl;?dr|the catch|obligations|deadlines?|(?:important|key) dates|urgent)\\b`,
    `\\bdo (?:i|we) (?:have|need) to (?:do|send|pay|reply|answer|sign|worry)\\b`,
    `\\bwhat(?:'s|s| is| does)\\b.{0,12}\\b(?:it cost|this cost|catch)\\b`,
    `\\bin (?:plain|simple|normal|everyday) (?:english|words|language)\\b`,
    `\\b(?:pull|take|get|list|find|extract)\\b.{0,20}\\b(?:dates?|deadlines?|obligations|duties|costs?|terms)\\b`,
  ].join('|'),
  'iu',
);
export const COMPARE =
  /\b(?:what(?:'?s| has| did| have| is)?\b.{0,30}\b(?:chang|differ|new\b|alter)|which\b.{0,24}\b(?:chang|differ|new\b)|(?:any|are there)\b.{0,12}\b(?:changes|differences)|(?:sneak|slip)(?:ped)?\b.{0,16}\bin\b|(?:did|have|has) (?:they|he|she|it|anything|something)\b.{0,24}\b(?:chang|alter)|compare|differences?|redline|(?:is|are) (?:this|these|it|they|both)\b.{0,24}\b(?:the )?same|(?:new|latest|revised|updated|second|other|old|previous) version|against (?:the|our) (?:old|last|signed|first|previous)|spot the)/i;
export const wantsRead = (text: string): boolean => READ.test(text);
export const wantsCompare = (text: string): boolean => COMPARE.test(text);
export interface PaperAsk {
  /** What was asked of it, before or after the paper itself. */
  readonly ask: string;
  readonly body: string;
}
/** A paper pasted with a word before or after it, or with none. */
export function pastedPaper(text: string): PaperAsk | undefined {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (t.length < 160 || t.length > 200_000) return undefined;
  const lines = t.split('\n');
  const cut = (n: number): PaperAsk => ({ ask: squash(lines.slice(0, n).join(' ')), body: lines.slice(n).join('\n').trim() });
  const first = lines.findIndex((l) => l.trim() !== '');
  const head = lines[first] ?? '';
  // "What does this letter want from me?" and then the letter
  if (
    head.length <= 260 &&
    !/^\s*(?:[-*•#☐☑|]|\d+[.)]|\p{Lu}\p{L}+(?: \p{Lu}\p{L}*)?:\s)/u.test(head) &&
    lines.length > first + 1 &&
    (READ.test(head) ||
      (new RegExp(`\\b(?:this|the|my|our|here(?:'s| is))\\b.{0,30}\\b(?:${PAPER})\\b`, 'iu').test(head) && /[:?]\s*$/.test(head)))
  ) {
    const c = cut(first + 1);
    if (c.body.length >= 120 && isPaper(c.body, true)) return c;
  }
  // any short question over something that is a letter or a contract by itself
  if (head.trim().length <= 160 && /[?:]\s*$/.test(head) && !/^\s*(?:[-*•#☐☑|]|\d+[.)])/.test(head) && lines.length > first + 2) {
    const c = cut(first + 1);
    if (isPaper(c.body, false)) return c;
  }
  let last = lines.length - 1;
  while (last > 0 && lines[last]!.trim() === '') last--;
  const foot = lines[last] ?? '';
  if (
    foot.length <= 200 &&
    last > 3 &&
    !/^\s*(?:[-*•#☐☑|]|\d+[.)])/.test(foot) &&
    READ.test(foot) &&
    /\?\s*$|^(?:please|can|could|explain|summ|what)/i.test(foot.trim())
  ) {
    const body = lines.slice(0, last).join('\n').trim();
    if (isPaper(body, true)) return { ask: squash(foot), body };
  }
  // a question over it that is none about a paper: the rest is for somebody else
  if (/\?\s*$/.test(head)) return undefined;
  return isPaper(t, false) ? { ask: '', body: t } : undefined;
}
/** Told of what was talked about: notes, whoever they are addressed to. */
const REPORTS =
  /\b(?:minutes|outcome of|yesterday['’]s|(?:our|this morning['’]s|today['’]s|last \p{L}+['’]s) (?:meeting|discussion|call|talk|workshop)|we (?:talked|discussed|decided|agreed that)|(?:took|takes|take) over|attendees|present:|action items|decisions)\b/iu;
/** A way of working somebody wrote down for their own people. */
const HOW_TO = /\b(?:procedure|checklist|routine|sop|manual|runbook|playbook|guide|how to|instructions for|weekly|daily|monthly|test)\b/i;
/** Papers with a name of their own that are no agreement: from an office, a seller, a maker. */
const OFFICIAL =
  /\b(?:notice|quotation|quote|estimate|permit|penalty|reminder|summons|decision|statement|confirmation|renewal|recall|safety information|offer|rules for|conditions|terms|agreement|contract|to all (?:owners|members|tenants|residents|parents))\b/i;
/** Does it look like something others sent, that wants something of whoever reads it? `said`: somebody called it one. */
export function isPaper(text: string, said: boolean): boolean {
  const blocks = blocksOf(text);
  if (blocks.length < 2) return false;
  const p = readBlocks(blocks, { today: '2026-01-01' });
  if (said) return p.points.length >= 1;
  const act = p.points.filter((x) => x.kind !== 'day');
  // somebody has to do something, or it costs something, and more than one thing is said
  if (act.length < 2 || p.left.length > 2 * p.points.length + 4) return false;
  const top = blocks.slice(0, 4).map((b) => b.text);
  // what stands over it, and is no sentence of its own
  const over = top.slice(0, 3).filter((x) => x.length < 90 && /^[\p{Lu}\d]/u.test(x) && !/[.!?;:,]$/.test(x) && !/^\p{Lu}[\p{L} ]{1,20}: \p{L}+ /u.test(x));
  const agreement = over.some((x) => CONTRACT_HEAD.test(x));
  if (!agreement && (REPORTS.test(top.join(' ')) || over.some((x) => HOW_TO.test(x)))) return false;
  if (p.kind === 'letter') return /\b(?:you|your)\b/i.test(blocks.map((b) => b.text).join(' ')) && p.points.length >= 2;
  if (p.kind === 'contract') return act.length >= 3;
  // a list of things to do has no sentences around it
  if (p.kind !== 'terms' && blocks.filter((b) => b.item === true).length > blocks.length * 0.55) return false;
  return act.length >= 3 && over.some((x) => OFFICIAL.test(x)) && !/^(?:we|our) \p{L}+ (?:policy|rules)/iu.test(top[0]!);
} // prettier-ignore
/** So much like one that no other reader need be asked first: an agreement, or a letter to "you" that reports of no talk. */
export function surelyPaper(text: string): boolean {
  if (!isPaper(text, false)) return false;
  const blocks = blocksOf(text);
  const kind = kindOf(blocks);
  return kind === 'contract' || kind === 'letter' || (kind === 'terms' && /\byou\b/i.test(text));
}
