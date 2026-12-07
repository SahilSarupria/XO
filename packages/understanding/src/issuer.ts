/**
 * Who a document is from, by its file name, when nothing inside it says so. Statements a business receives are usually named for
 * their sender among words every file of the batch shares ("FY26-27_APR2026_<SENDER>_STATEMENT.xlsx"), so the sender is what is
 * left once the period, the words shared by most sibling files and the words that only say what kind of document it is are taken
 * away. The answer is a proposal a person sees next to every value it fills; nothing here knows any sender.
 */

/** Words that say what a document is, never who it is from. A pack adds its own (its vocabulary's words). */
export const DOCUMENT_WORDS: ReadonlySet<string> = new Set([
  'statement',
  'statements',
  'stmt',
  'register',
  'report',
  'reports',
  'details',
  'detail',
  'list',
  'listing',
  'sheet',
  'summary',
  'wise',
  'data',
  'file',
  'export',
  'extract',
  'copy',
  'final',
  'draft',
  'revised',
  'new',
  'old',
  'month',
  'monthly',
  'cycle',
  'advice',
  'payment',
  'payments',
  'policy',
  'policies',
  'and',
  'of',
  'the',
  'for',
  'to',
]);

const MONTHS =
  /^(?:jan|january|feb|february|mar|march|apr|april|may|jun|june|jul|july|aug|august|sep|sept|september|oct|october|nov|november|dec|december)$/;

function tokensOf(filename: string): string[] {
  const base = filename.replace(/\.[a-z0-9]{1,5}$/i, '');
  return (
    base
      // ordinals ("1st", "2nd cycle") and financial years ("FY26-27", "FY2026") are periods
      .replace(/\b\d+(?:st|nd|rd|th)\b|(?<=\d)(?:st|nd|rd|th)(?=[a-z])/gi, ' ')
      .replace(/\bfy\s*\d{2,4}(?:\s*[-/]\s*\d{2,4})?/gi, ' ')
      // letters against digits are two words ("APR2026", "ALPHA1")
      .replace(/([a-z])(\d)|(\d)([a-z])/gi, '$1$3 $2$4')
      .split(/[^a-z0-9]+/i)
      .filter((t) => t !== '')
  );
}

/**
 * The sender a file name names, in the words it uses ("ALPHA", "Beta"), or undefined when nothing is left. `siblings` are the other
 * files of the same batch: a word in most of them describes the batch, not the sender.
 */
export function issuerOf(
  filename: string,
  siblings: readonly string[] = [],
  extraDocumentWords: readonly string[] = [],
): string | undefined {
  const others = siblings.filter((s) => s !== filename).map((s) => new Set(tokensOf(s).map((t) => t.toLowerCase())));
  const shared = (t: string) => others.length >= 3 && others.filter((o) => o.has(t)).length / others.length > 0.5;
  const extra = new Set(extraDocumentWords.map((w) => w.toLowerCase()));
  const left = tokensOf(filename).filter((t) => {
    const l = t.toLowerCase();
    return !/^\d+$/.test(l) && !MONTHS.test(l) && !DOCUMENT_WORDS.has(l) && !extra.has(l) && !shared(l) && l.length > 1;
  });
  return left.length === 0 || left.length > 3 ? undefined : left.join(' ');
}
