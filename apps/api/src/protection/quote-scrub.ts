/**
 * S18: quoted source sentences are scrubbed wherever the API shows them, not only in the workflows component.
 *
 * A quote is a sentence copied from a customer document so a person can see what a value, rule or answer rests on. It can carry
 * personal data that the viewer has no need to read (someone's email in a policy sentence, a card or Aadhaar number in a reply).
 * Every JSON response passes through `scrubResponseBody` at the one place responses become bytes (`http/respond.ts`), so a new
 * route cannot forget it:
 *
 * - A quote that looks like a credential is withheld whole (as the workflows component always did).
 * - Personal identifiers (email, phone, card, Aadhaar, PAN, passport, voter id, UPI, bank account and similar, from the same
 *   pattern packs the model-egress guard uses) are replaced by a label such as `[EMAIL]`.
 * - The value the quote supports is kept: when an object carries both a quote and its `value`, that value stays readable in the
 *   quote (the viewer sees it in `value` anyway, and the quote must still visibly contain it).
 *
 * Only fields that hold quotations are touched (`QUOTE_KEYS`); values, names and the rest of a response are not. Downloads
 * (exports, packages, files) are bytes and pass untouched: they are the customer's own data, taken out on purpose.
 */
import { BUILTIN_PACKS, ProtectionScanner } from '@xo/ai-core';
import { looksLikeSecret } from '@xo/workflow-ir';

/** Field names that hold text quoted from a source document. */
export const QUOTE_KEYS: ReadonlySet<string> = new Set([
  'quote',
  'quotes',
  'excerpt',
  'sourceQuote',
  'sourceSentence',
  'quotedSentence',
  'provenance',
]);

/** Business identifiers that are not personal data and that people need to read in a quote. */
const NOT_PERSONAL: ReadonlySet<string> = new Set(['GSTIN', 'IFSC']);

export const QUOTE_WITHHELD = '(quoted sentence withheld: it looks like a credential)';

let scanner: ProtectionScanner | undefined;
function scannerOf(): ProtectionScanner {
  scanner ??= new ProtectionScanner({ packs: BUILTIN_PACKS });
  return scanner;
}

const norm = (s: string): string => s.replace(/[\s.-]/g, '').toLowerCase();

/** Scrubs one quoted sentence. `keep` lists values the viewer is entitled to see in it (the value the quote supports). */
export function scrubQuote(text: string, keep: readonly string[] = []): string {
  if (text.length === 0) return text;
  if (looksLikeSecret(text)) return QUOTE_WITHHELD;
  const hits = scannerOf()
    .scan(text)
    .filter((h) => h.encoded === undefined && h.end > h.start && !NOT_PERSONAL.has(h.entity))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  if (hits.length === 0) return text;
  const kept = new Set(keep.filter((k) => k.length > 0).map(norm));
  let out = '';
  let at = 0;
  for (const h of hits) {
    if (h.start < at) continue; // overlapping detectors: the first, widest span wins
    const found = text.slice(h.start, h.end);
    if (kept.has(norm(found))) continue;
    out += text.slice(at, h.start) + `[${h.entity}]`;
    at = h.end;
  }
  return out + text.slice(at);
}

function keepOf(o: Record<string, unknown>): string[] {
  const keep: string[] = [];
  for (const k of ['value', 'normalized', 'raw', 'asWritten']) {
    const v = o[k];
    if (typeof v === 'string' || typeof v === 'number') keep.push(String(v));
  }
  return keep;
}

function scrubQuoteValue(v: unknown, keep: readonly string[]): unknown {
  if (typeof v === 'string') return scrubQuote(v, keep);
  if (Array.isArray(v)) {
    const out = v.map((x) => (typeof x === 'string' ? scrubQuote(x, keep) : scrubResponseBody(x)));
    return out.every((x, i) => x === v[i]) ? v : out;
  }
  return scrubResponseBody(v);
}

/** Returns a copy of a JSON response body with every quotation field scrubbed (the input is not changed). */
export function scrubResponseBody(body: unknown, depth = 0): unknown {
  if (depth > 64 || body === null || typeof body !== 'object') return body;
  if (Array.isArray(body)) {
    let changed = false;
    const out = body.map((x) => {
      const y = scrubResponseBody(x, depth + 1);
      if (y !== x) changed = true;
      return y;
    });
    return changed ? out : body;
  }
  if (Buffer.isBuffer(body) || body instanceof Uint8Array || body instanceof Date) return body;
  const o = body as Record<string, unknown>;
  let copy: Record<string, unknown> | undefined;
  let keep: string[] | undefined;
  for (const [k, v] of Object.entries(o)) {
    let next: unknown;
    if (QUOTE_KEYS.has(k)) {
      keep ??= keepOf(o);
      next = scrubQuoteValue(v, keep);
    } else next = scrubResponseBody(v, depth + 1);
    if (next !== v) {
      copy ??= { ...o };
      copy[k] = next;
    }
  }
  return copy ?? body;
}
