/** ADR 0154 — some steps are things XO does itself: a rota, letters, asking people for something, a page to write, a list to put right. */
export type Means = 'plan' | 'ask' | 'write' | 'page' | 'list';
const KINDS: readonly (readonly [Means, RegExp])[] = [
  [
    'plan',
    /\b(?:rotas?|rosters?|shift\s*(?:plan|schedule|times)?s?|seating(?:\s+plan)?|table\s+plan|time\s*slots?|staff(?:ing)?\s+(?:plan|schedule))\b/i,
  ],
  [
    'ask',
    /\b(?:collect|gather|get|ask\s+(?:for|everyone|people|them|members|guests|staff|volunteers)|chase|find\s+out|request)\b.*\b(?:rsvps?|sizes?|certificates?|forms?|photos?|documents?|details|availability|addresses|confirmations?|answers|feedback|preferences|numbers|receipts|consents?|who\s+(?:can|is)|when\s+(?:they|people)|everyone's|from\s+(?:every|the|all|members|guests|staff|volunteers|departments|suppliers))\b/i,
  ],
  [
    'write',
    /\b(?:e-?mail|invite|notify|inform|tell|remind|announce\s+(?:it\s+)?to|thank|send\s+(?:the\s+|out\s+|an?\s+|all\s+|\d+\s+)*(?:invit\w+|save-the-dates|reminders?|thank-?you\w*|e-?mails?|letters?|updates?|confirmations?|welcome\w*|notices?|volunteers|guests|members|customers|everyone))\b/i,
  ],
  [
    'page',
    /\b(?:write|draft|prepare|create|produce)\b.*\b(?:letter|notice|agenda|brief|report|announcement|post|job\s+(?:ad|advert|description)|quote|proposal|welcome|press\s+release|instructions?|handbook|guide|checklist|programme|program|text|speech|minutes|policy|invitations?|menu|flyers?|leaflets?|script|blog|newsletter|description|copy)\b/i,
  ],
  [
    'list',
    /\b(?:clean\s*up|clean|sort|merge|tidy|de-?duplicate|remove\s+duplicates|export|check)\b.*\b(?:list|spreadsheet|contacts|database|data|addresses|members|duplicates)\b/i,
  ],
];
export const meansFor = (title: string): Means | undefined => KINDS.find(([, re]) => re.test(title))?.[0];
