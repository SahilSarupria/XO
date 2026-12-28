/** ADR 0161 — the English a sum is held against a second time: words that change it, what comes in and goes out, and the words of plain sums. */
/** Words that change a sum. */
export const CHANGES =
  /[£$€₹]\s?[\d.,]*\d\s+(?:less|fewer|extra|cheaper|dearer)\b(?!\s+(?:than|[£$€₹\d]))|\b(?:becomes?|turns? into)\s+\d|\brather than\b|\b(?:the )?first (?:\d+|year|month|week|one)\b|\bafter the first\b|\bminimum\b|\bmaximum\b|\bat (?:least|most)\s+[£$€₹\d]|\bup to\s+\d|\b(?:is|are|for) free\b(?!\s*\?)|\bfree (?:one|of|over|under|from)\b|\bthe (?:rest|others?)\b|\bthe other half\b|\bbecause\b|\bof each\b(?!\s+\p{L})|\b(?:doubles?|halves?|half as|twice as|usually|normally|sometimes|on average|split)\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:\p{L}+\s+)?(?:more|extra|fewer)\b(?!\s+than)|\b(?:over|under|above|below)\s+[£$€₹]\s?\d/iu;
export const WORK = /^(?:one|of|pay|pays|cost|costs|other|others|time|night|extra|additional|more|working|sale|and|if|but|side|way)$/i;
export const IN =
  /\b(?:sell(?:s|ing)?|sold|tickets?|entry|entrance|admission|brings?(?: in)?|earn(?:s|ing)?|income|took|takings|takes? in|sales|raised?|comes? in|(?:we|i) (?:ask|get|take|make|charge)|(?:to|and|should|must) charge|charging|rent out)\b(?:(?!\b(?:cover|pay|for the|and|to)\b)[^,;.£$€₹]){0,30}$/i;
/** "The school pays £600", "each customer pays £35": somebody else pays. */
export const THEY_PAY = /(\p{L}+)\s+(?:who\s+)?(?:each\s+)?pay(?:s|ing)?\s*(?:us\s*)?$/iu;
export const OUT =
  /\b(?:costs?|buy(?:ing)?|bought|rent|wages|hire|hiring|spend(?:ing)?|spent|wants?|bills?|we pay|i pay|pay (?:the|a|an|for)|paying)\b[^,;.£$€₹]{0,24}$/i;

/**
 * The words of plain sums. Only where every word of a sum is one of these, or names one of its numbers, is it sure that nothing was passed over: "manages",
 * "gives", "again" or "each way" may say anything.
 */
export const PLAIN = new Set(
  `a an the this that these those it its it's they them i i'm i'd i've me my we we're we'd we've us our ours you your one of in on at to for from with by and plus per each every apiece head
  is are was were be been being do does did done have has had having got get will would can could should must may let
  what what's how much many long when which where there there's here
  cost costs costing cost's price prices priced charge charges charged charging fee fees sell sells selling sold pay pays paying paid buy buys buying bought hire hired hiring spend spent spending
  need needs needed want wants wanted like make makes making made earn earns earning take took bring brings come comes came coming
  break breaks even cover covers covering profit loss margin markup money total totals altogether together sum overall all bill invoice quote estimate amount
  left over remain remains remaining have still up down off out if until after before itself sales income takings percentage
  vat tax discount deposit commission percent top added add adding including include
  hour hours day days week weeks month months year years minute minutes hourly daily weekly monthly yearly annual annually today
  ticket tickets entry entrance admission seat seats place places rent wages materials material parts part labour labor travel delivery postage
  job jobs work works working worked long hourly rate rates
  people person guest guests adult adults child children kid kids staff customer customers client clients visitor visitors member members
  split divide share between among
  please tell calculate so then now just about roughly around`
    .split(/\s+/)
    .filter((w) => w !== ''),
);

/** What is plain where two are held against each other, where something changes, or where it is about how long, and may say anything elsewhere. */
export const PLAIN_IN: Readonly<Record<string, string>> = {
  change: 'raise raised raising lose loses losing drop drops go goes going better worse than now putting stop stops more less am same as',
  against: 'or cheaper dearer than more less difference better which other flat save',
  difference: 'more less difference than extra went go goes going increase rise rises rose raise',
  become: 'become becomes raise raises raised rise rises grow grows go goes keep keeps lose loses extra more less get gets',
  percent: 'went rise rose risen grow grown growth gone increase raise difference more less full share',
  left: 'keep keeps set aside spend',
  sales: 'keep keeps sale more to',
  lasts: 'last lasts empty goes comes save saves saved saving set aside itself',
  same: 'same more lose drop drops go cut raise put now as at moment',
  average: 'average averages',
  instead: 'instead',
  mix: 'mix ratio water to in',
  enough: 'more live keeps keep raise raised',
  total: 'set setting front',
  hands: 'more less with without',
};
/** Who gives, keeps or manages something says more than what a number is called. */
export const DOES =
  /^(?:gives?|giving|takes?|adds?|contributes?|pays?|keeps?|manages?|handles?|provides?|offers?|donates?|refunds?|deducts?|saves?|loses?|covers?|says?|gets?)$/i;
