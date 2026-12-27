/**
 * ADR 0144 — the words papers use, of every trade: what a person calls something, and what papers print beside it. Data, not rules: a word
 * missing here is still found by itself where the paper prints the word the person said.
 */
export const STAFF_TITLE = /^(?:mr|mrs|ms|miss|dr|prof|sir|mx|attn|dear)\.?$/i;

const set = (s: string): ReadonlySet<string> => new Set(s.split(/[\s|]+/).filter((x) => x !== ''));
/** Words that begin with a capital on papers and are no part of a person's name. */
export const NOT_A_NAME = set(`
 a an and or of the to for from by on in at is are was be this that with your our you we us it its as per not no yes
 monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december
 date day month year time total sub subtotal net gross vat tax gst amount balance due paid pay payment price cost fee charge rate qty quantity unit units
 invoice bill receipt note notes order quote quotation estimate statement certificate report ticket voucher slip form letter agreement contract record card claim minutes
 number ref reference code id account sort bank iban name address phone telephone tel mobile email fax website page sheet table item items description details
 delivery delivered received ordered customer client supplier vendor company signed signature approved checked prepared issued valid until expires expiry
 street road lane avenue close way row drive court square terrace view house floor place park hill gardens city town county depot store café
 ltd limited inc llc plc gmbh bv corp co company trust services service school hospital clinic hotel bank group association club society studio centre center
 thank thanks please make sure if once when where what who how which each every all any
 first second third next last previous latest current new used
 pass fail none low high satisfactory yes monthly yearly weekly
 dear yours sincerely faithfully regards
 english maths science art history
 manager director engineer inspector technician officer landlord tenant employee employer
 emergency contact type start end begin
 visa mastercard contactless cash change
 `);
