/** ADR 0161 — the words sums are said in. Whatever one trade calls its tax or its share stands here and nowhere else. */

/** Added on top of a sum. */
export const TAX = /\b(?:vat|v\.a\.t\.|sales tax|gst|tax|mwst|iva|tva)\b/i;
/** "How much of it is tax": what is in a sum already. */
export const TAX_WITHIN =
  /\bhow much (?:of (?:it|this|that) is (?:the )?)?(?:vat|tax|gst)(?:\s+(?:is|are|do i have))?\s*(?:included\s+)?(?:in\b|\?|$)/i;
/** What a sum is without it. */
export const TAX_OUT = /\bwithout (?:it|the|vat|tax|gst)\b|\bwhat is it without\b|\bbefore (?:vat|tax|gst)\b/i;
/** "What do I bill for it?" */
export const BILLED = /\bwhat (?:do|should|must|would|can|could) (?:i|we)\s+(?:have to\s+|need to\s+)?(?:invoice|bill)\b/i;
export const TOP =
  /\b(?:on top|extra|added|more|markup|mark[- ]up|service(?: charge)?|surcharge|tip|gratuity|increase|higher|increase|raise|rise|up)\b/i;
export const OFF = /\b(?:off|discount|less|cheaper|reduction|rebate|early payment|down|lower|reduced|cut)\b/i;
export const INSIDE = /\b(?:incl(?:uding|usive|udes|\.)?|contains?|with)\b/i;
/** Of each sale so much stays: a margin. */
export const KEEP = /\b(?:margin|keep|keeping|gross profit|stays? with (?:me|us)|earn(?:ing)?)\b/i;
/** Somebody else takes so much of it. */
export const CUT =
  /\b(?:commission|takes?|platform|fee|fees|keeps|after|cut|charges|tax|goes to|pay(?:s|ing)? (?:the|our|her|him|them))\b/i;
export const LOSE = /\b(?:lose|losing|lost|drop|drops|stop coming|leave|leaves|fewer|less)\b/i;
export const GROW = /\b(?:grow|grows|growing|growth|gain|gains|win|more|increase|rise|sell)\b/i;

/** What is spent: whatever the clause says of an amount before or after it. */
export const SPENT =
  /\b(?:costs?|cost us|rent|wages?|salar(?:y|ies)|pay|paying|paid|spend|spending|spent|hire|hiring|cover|expenses?|fees?|buy|buying|bought|make it|to make|goes out|go out|materials?|ingredients?|insurance|electricity|power|gas|petrol|fuel|travel|licen[cs]e|prizes?|design|stand|stall|set(?:ting)?[- ]?up|deposit|bill|owe|kitchen|teacher|trainer|room|hall|band|sound|food|petrol|loan|leasing|lease)\b/i;
/** What comes in. */
export const EARNED =
  /\b(?:sell|sells|selling|sold|tickets?|entry|entries|admission|charge|charging|members?|membership|subscribers?|takings|income|revenue|comes? in|came in|take in|earn|earning|price|sales|places?|bookings?|haircuts?|sessions?|saves?|saving|bill|billing|pays?)\b/i;
export const SELLS =
  /\b(?:sell|sells|selling|sold|charge|charging|at|price|entry|tickets?|admission|members?|subscribers?|saves?|earn|pays?)\b/i;

export const PROFIT = /\b(?:profit|left(?: over)?|make|earn|put (?:away|aside)|to live on|surplus|take home|gain)\b/i;

/** What one says instead of "each". */
export const EACH =
  /^(?:each|apiece|a head|per head|a person|per person|pp|p\.p\.|a piece|per piece|every one|a unit|per unit|each one|per item|an item)\b/i;
export const PERSON =
  /^(?:people|persons?|guests?|child|children|kids?|adults?|heads?|staff|employees?|workers?|cleaners?|drivers?|teachers?|volunteers?|students?|pupils?|visitors?|clients?|customers?|members?|partners?|colleagues?|friends?|families|family|households?|players?|attendees?|participants?|delegates?|us|men|women|chefs?|cooks?|helpers?|painters?|bakers?|subscribers?|users?|therapists?)$/i;
/** People who are paid, and do not pay. */
export const STAFF =
  /^(?:leaders?|staff|employees?|workers?|cleaners?|drivers?|teachers?|trainers?|guides?|helpers?|waiters?|waitress(?:es)?|chefs?|cooks?|painters?|musicians?|coach(?:es)?|instructors?|tutors?|assistants?|stewards?|guards?|carers?|nurses?)$/i;
export const COLLECTS =
  /^(?:class|classes|team|teams|group|groups|party|crew|staff|table|tables|pack|packs|box|boxes|bag|bags|tin|tins|jar|jars|tub|tubs|bucket|buckets|sack|sacks|crate|crates|bundle|bundles|reel|reels|set|sets|case|cases|batch|batches|sheet|sheets|roll|rolls|canister|bottle|bottles)$/i;

/** Measures and how much of the base one is. Hours and days are families of their own: a day's work is as long as somebody says. */
export const MEASURES: readonly (readonly [RegExp, string, number, string])[] = [
  [/^(?:seconds?|secs?)$/i, 'hour', 1 / 3600, 'seconds'],
  [/^(?:minutes?|mins?)$/i, 'hour', 1 / 60, 'minutes'],
  [/^(?:hours?|hrs?|h)$/i, 'hour', 1, 'hours'],
  [/^(?:days?|nights?)$/i, 'day', 1, 'days'],
  [/^(?:weeks?|wks?)$/i, 'day', 7, 'weeks'],
  [/^(?:months?|mths?)$/i, 'day', 365 / 12, 'months'],
  [/^(?:quarters?)$/i, 'day', 365 / 4, 'quarters'],
  [/^(?:years?|yrs?|annum|annually)$/i, 'day', 365, 'years'],
  [/^(?:g|grams?|grammes?|gr)$/i, 'gram', 1, 'g'],
  [/^(?:kg|kilos?|kilograms?)$/i, 'gram', 1000, 'kg'],
  [/^(?:tonnes?|tons?)$/i, 'gram', 1e6, 'tonnes'],
  [/^(?:lbs?|pound weight)$/i, 'gram', 453.592_37, 'lb'],
  [/^(?:oz|ounces?)$/i, 'gram', 28.349_523, 'oz'],
  [/^(?:ml|millilit(?:re|er)s?)$/i, 'litre', 0.001, 'ml'],
  [/^(?:cl|centilit(?:re|er)s?)$/i, 'litre', 0.01, 'cl'],
  [/^(?:l|lit(?:re|er)s?|ltr)$/i, 'litre', 1, 'litres'],
  [/^(?:mm|millimet(?:re|er)s?)$/i, 'metre', 0.001, 'mm'],
  [/^(?:cm|centimet(?:re|er)s?)$/i, 'metre', 0.01, 'cm'],
  [/^(?:m|met(?:re|er)s?)$/i, 'metre', 1, 'm'],
  [/^(?:km|kilomet(?:re|er)s?)$/i, 'metre', 1000, 'km'],
];
/** Measures that are only ever held against themselves. */
export const OWN_MEASURE =
  /^(?:miles?|gallons?|pints?|inch(?:es)?|feet|foot|yards?|acres?|kwh|pages?|words?|calories|kcal|cups?|spoons?)$/i;
export const SQUARE = /^(?:m²|m2|sqm|square met(?:re|er)s?|sq\.? ?m)$/i;
export const NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  dozen: 12,
  half: 0.5,
};
