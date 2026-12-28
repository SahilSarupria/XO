/** ADR 0157 — whether somebody wants to choose, and between what. A question about their numbers, two lists to compare or the best way to do something is none. */
import { GAIN } from './lexicon/names.js';
import { OTHER, PEOPLE } from './lexicon/wishes.js';
import { knownAs } from './facts.js';
import { optionsIn, type Found } from './read.js';
import type { ReadRules } from './values.js';

const DECIDE =
  /\b(?:help\s+(?:me|us)\s+(?:to\s+)?(?:decide|choose|pick|select|make\s+(?:a|the|this)\s+(?:decision|choice))|(?:(?:i|we)\s+(?:really\s+|just\s+|still\s+)?(?:can't|cannot|can\s+not)|struggling\s+to|trying\s+to|need(?:s)?\s+to|have\s+to|want\s+to|how\s+(?:do|should)\s+(?:i|we))\s+(?:decide|choose|pick|agree\s+(?:on|about|which|who)|make\s+up\s+(?:my|our)\s+mind)|(?:torn|stuck|deciding|choosing|a\s+(?:choice|decision))\s+between|which\s+(?:(?:one|of\s+(?:these|them|the|those|our|my)|option|offer|quote|quotation|estimate|supplier|vendor|proposal|venue|deal|plan|place|provider|company|product|tool|bid)\b[^?.]{0,60})?\s*(?:should|shall|would|do|is|are|'s|to|looks?|gives?|makes?|fits?|suits?|wins?)\b[^?.]{0,60}?\b(?:take|choose|pick|go\s+(?:with|for)|buy|book|hire|get|use|recommend|prefer|accept|best|better|cheapest|cheaper|worth|right|value|sense|fits?|suits?|you|wins?|order)\b|(?:what|which)(?:'s|\s+is)?\s+(?:the\s+)?(?:best|better|cheapest|smartest|right)\s+(?:option|choice|deal|offer|quote|one|value|buy|pick|of\s+(?:these|the|them))|which\s+(?:[\w-]+\s+){1,3}(?:is|are|would\s+be)\s+the\s+best\s+(?:buy|choice|option|deal|pick|value)\b|weigh\s+(?:up\s+)?(?:these|the|our|my)|(?:pros\s+and\s+cons|advantages)\s+of\b.+\b(?:and|or|vs)\b|is\s+it\s+(?:better|cheaper|smarter|wiser|easier|safer|faster|more\s+sensible|worth\s+it)\s+to\b.+\bor\b|is\s+it\s+worth\s+(?:it\s+)?(?:\w+ing|to)\b.+\bor\b|(?:should|shall|do)\s+(?:we|i)\b.+\bor\b|who\s+(?:should|shall|do|would)\s+(?:we|i|you)\s+(?:give|use|take|go|pick|choose|book|get|let)\b|who\s+(?:has|gives|makes)\s+(?:us\s+|me\s+)?(?:the\s+)?best\s+(?:offer|deal|price)|(?:decide|choose|pick)\s+(?:between|from|among|the\s+best)|(?:put|lay|set)\s+(?:these|them|the\s+\w+)\s+side\s+by\s+side|my\s+options\s+are|our\s+options\s+are)\b/i;
/** "Which phone is the better deal?": only where options were read. */
const BETTER =
  /\bwhich\s+(?:[\p{L}-]+\s+){0,3}(?:is|are|looks?|gives?|comes? out|works? out|has|offers?)\s+(?:the\s+)?(?:\S+\s+)?(?:best|better|cheapest|cheaper|most|least|right|smartest|good)\b|\bwhich\s+(?:[\p{L}-]+\s+){0,3}(?:should|shall|would)\b|\bwhich\s+(?:[\p{L}-]+\s+){0,2}(?:for|to)\b[^.?!]{0,50}\?|\bwhich(?:\s+[\p{L}-]+)?\s*\?/iu;
const COMPARE =
  /^(?:(?:please|can\s+you|could\s+you|now|help\s+(?:me|us))\s+)*(?:compare|rank|evaluate|assess|score)\b(?![^.:?\n]{0,60}\b(?:with|against|to)\b)|\b(?:a\s+)?comparison\s+of\b|\bcompare\s+(?:these|our\s+(?:options|quotes|offers)|them)\b|^[^.?!\n]{2,40}\s(?:vs\.?|versus)\s[^.?!\n]{2,40}\??$/i;
/** Something is to be made of it, and nothing chosen: a poster, a menu, a letter. */
const MAKE =
  /\b(?:write|draft|make|create|send|turn|translate|summari[sz]e|print|design|price list|menu|poster|flyer|leaflet|email|letter)\b/i;
const ORDER = /(?:^|[\n.!?:]\s*)(?:please\s+)?(?:write|draft|make|create|turn|design|print|translate|summari[sz]e)\b/i;
const STEPS =
  /\b(?:choose|pick|select|decide on)\s+(?:the|a|an|our)\s+[^.,?!]{2,30},\s+(?!(?:and|or|the|a|an)\b)\w+\s+(?:the|a|an|our|everything)\b/i;
export interface Asked {
  readonly found?: Found;
  /** It is asked plainly; without that, a comparison may be meant for something else. */
  readonly plain: boolean;
  readonly people: boolean;
}
export const wantsChoice = (text: string): boolean => DECIDE.test(text) && !OTHER.test(text);
export const wantsCompare = (text: string): boolean => (DECIDE.test(text) || COMPARE.test(text)) && !OTHER.test(text);
export const arePeople = (text: string): boolean => PEOPLE.test(text);

/** What is said of each is what offers say: how long one is tied in, how fast it is there, how many it holds; and not whom to write to. */
const offers = (f: Found): boolean => {
  const labels = [...new Set(f.offers.flatMap((o) => o.offer.facts.map((x) => x.label)))];
  if (labels.some((l) => /\b(?:e-?mail|phone|mobile|address|due|paid|status|birthday)\b/i.test(l))) return false;
  const known = new Set(labels.flatMap((l) => knownAs(l)?.id ?? []));
  if (f.how === 'blocks') return f.offers.every((o) => o.offer.parts.length > 0 && o.offer.facts.length > 0);
  return known.size >= (f.named === true ? 1 : 2);
};
/** What somebody wants to choose between, or nothing where they want something else. */
export function choiceIn(text: string, c: ReadRules): Asked | undefined {
  const t = text.trim();
  if (t.length < 8 || t.length > 40_000) return undefined;
  const compares = wantsCompare(t);
  const found = optionsIn(t, c);
  const plain = wantsChoice(t) || (found !== undefined && BETTER.test(t) && !OTHER.test(t));
  const said = found?.offers.filter((o) => o.offer.facts.length + o.offer.parts.length > 0).length ?? 0;
  // "we need to choose the works, write the labels, print the catalogue": one step of several
  if (found === undefined && STEPS.test(t)) return undefined;
  if (found === undefined) return plain ? { plain, people: arePeople(t) } : undefined;
  if (!plain && !compares && found !== undefined && (MAKE.test(found.rest) || ORDER.test(t))) return undefined;
  // a comparison that was pasted speaks for itself: the options side by side, or a word that they are options
  const speaks =
    (found.how !== 'said' || (said >= 3 && found.offers.every((o) => o.offer.parts.length > 0))) &&
    found.how !== 'names' &&
    said >= 2 &&
    found.offers.length <= 12 &&
    found.offers.filter((o) => o.offer.parts.length > 0).length >= 2 &&
    (found.columns === true ||
      offers(found) ||
      found.how === 'said' ||
      /\b(?:compar\w+|options?|recommend\w*|verdict|best for|pick|choos\w+|quotes?|quotations?|estimates?|offers?|proposals?|bids?|replied|my take|winner)\b/i.test(
        t,
      )) &&
    !OTHER.test(found.rest) &&
    found.rest.length < 1_500;
  // "Two job offers. Marsh & Co: …": called what they are, with enough said of each
  const called =
    found.how !== 'names' &&
    /\b(?:offers?|options?|quotes?|quotations?|estimates?|choices?|proposals?|bids?)\b/i.test(found.rest) &&
    found.offers.length <= 12 &&
    found.offers.every((o) => o.offer.facts.length + o.offer.parts.length >= 2 || o.offer.facts[0]?.label === GAIN) &&
    !OTHER.test(found.rest);
  const either =
    (/^[^.?!\n]{2,60}\s+or\s+[^.?!\n]{2,80}\?/i.test(t) && found.how === 'said' && said >= 2) ||
    (found.how === 'said' && /\bor\b/i.test(t) && found.offers.every((o) => o.offer.parts.length > 0));
  // "Couriers for our parcels, about 200 a month:" and a line with its price for each
  const wanted =
    (found.how === 'lines' || found.how === 'blocks') &&
    found.offers.length <= 12 &&
    found.offers.every((o) => o.offer.parts.length > 0 && o.offer.facts.length + o.offer.parts.length >= 2) &&
    /\b(?:for\s+(?:our|my|the|a|an)\b|(?:we|i)\s+(?:need|want|are looking)|about\s+\d)/i.test(found.rest) &&
    found.rest.length < 300 &&
    !MAKE.test(found.rest) &&
    !OTHER.test(found.rest);
  if (called || either || wanted) return { found, plain: true, people: arePeople(t) };
  if (plain || (compares && (said >= 2 || found.how === 'names')) || speaks)
    return { found, plain: plain || compares, people: arePeople(t) };
  return undefined;
}
