import { createHash } from 'node:crypto';
import type { BankCredit, LedgerItem, ReconLabel } from './types.js';

/**
 * Makes a month of real exports safe to put through a free-tier model: payer names and references are replaced by stable
 * pseudonyms everywhere they appear (including inside narrations, in any spacing / case / punctuation), other long digit runs and
 * e-mail addresses are masked. Amounts and dates are kept, because the rules need them. It cannot remove a person's name typed
 * into free text: read the output before sending it anywhere.
 */
const h = (salt: string, s: string, n: number): string =>
  parseInt(
    createHash('sha256')
      .update(salt + s)
      .digest('hex')
      .slice(0, 12),
    16,
  )
    .toString()
    .padStart(n, '0')
    .slice(-n);

/**
 * Learns how each payer is abbreviated in narrations from the data alone: tokens present in at least half of a payer's own narrations
 * and at least five times as often as in any other payer's. Deliberately strict: a noise word mistaken for a payer name would change what
 * the engine decides, so callers verify that anonymisation preserves decisions (see verifyAnonymisation).
 */
export function learnPayerAliases(ledger: readonly LedgerItem[], bank: readonly BankCredit[]): Record<string, string[]> {
  const norm = (x: string): string => x.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const refs = ledger.filter((l) => norm(l.reference).length >= 4).map((l) => ({ key: norm(l.reference), payer: l.payer }));
  // letters that belong to the reference itself (a prefix like "NW-1234") are not a mention of the payer: never learn them as aliases
  const inReferences = new Set(ledger.flatMap((l) => l.reference.toUpperCase().match(/[A-Z]{2,12}/g) ?? []));
  const by = new Map<string, string[][]>(); // payer -> token lists of its narrations
  for (const b of bank) {
    const key = norm(b.narration);
    const hit = refs.find((r) => key.includes(r.key));
    if (hit === undefined) continue;
    const toks = [...new Set(b.narration.toUpperCase().match(/[A-Z]{2,12}/g) ?? [])].filter((t) => !inReferences.has(t));
    (by.get(hit.payer) ?? by.set(hit.payer, []).get(hit.payer)!).push(toks);
  }
  const freq = (lists: string[][]): Map<string, number> => {
    const m = new Map<string, number>();
    for (const l of lists) for (const t of l) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  };
  const out: Record<string, string[]> = {};
  for (const [payer, lists] of by) {
    const mine = freq(lists);
    const others = freq([...by.entries()].filter(([q]) => q !== payer).flatMap(([, l]) => l));
    const otherN = [...by.entries()].filter(([q]) => q !== payer).reduce((n, [, l]) => n + l.length, 0) || 1;
    out[payer] = [...mine.entries()]
      .filter(([t, c]) => c / lists.length >= 0.5 && c / lists.length >= 5 * ((others.get(t) ?? 0) / otherN))
      .map(([t]) => t);
  }
  return out;
}

const looseRegex = (s: string): RegExp =>
  new RegExp(
    s
      .replace(/[^A-Za-z0-9]/g, '')
      .split('')
      .map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('[^A-Za-z0-9]{0,2}'),
    'gi',
  );

export function anonymizeRecon(
  data: { ledger: readonly LedgerItem[]; bank: readonly BankCredit[]; labels: readonly ReconLabel[] },
  opts: { salt: string; payerAliases?: Readonly<Record<string, readonly string[]>> },
): { ledger: LedgerItem[]; bank: BankCredit[]; labels: ReconLabel[]; payerMap: Record<string, string> } {
  const payerMap: Record<string, string> = {};
  for (const p of new Set(data.ledger.map((l) => l.payer))) payerMap[p] = `Payer ${h(opts.salt, p, 3)}`;
  const refMap = new Map(data.ledger.map((l) => [l.reference, `R${h(opts.salt, l.reference, 9)}`]));
  const ledger = data.ledger.map((l) => ({ ...l, reference: refMap.get(l.reference)!, payer: payerMap[l.payer]! }));
  const refPairs = [...refMap.entries()].sort((a, b) => b[0].length - a[0].length);
  const learned = learnPayerAliases(data.ledger, data.bank);
  const payerPairs = Object.entries(payerMap)
    .flatMap(([real, fake]) =>
      [real, ...(opts.payerAliases?.[real] ?? []), ...(learned[real] ?? []), ...real.split(/\s+/).slice(0, 2)]
        .filter((t) => t.length >= 3)
        .map((t) => [t, fake] as const),
    )
    .sort((a, b) => b[0].length - a[0].length);
  const bank = data.bank.map((b) => {
    let t = b.narration;
    // references become placeholders first so the digit-run masking below cannot touch their pseudonyms, then are filled in
    refPairs.forEach(([real], i) => (t = t.replace(looseRegex(real), `\u0001${i}\u0001`)));
    for (const [real, fake] of payerPairs) t = t.replace(new RegExp(real.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), fake);
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, 'EMAIL').replace(/\d{8,}/g, (m) => h(opts.salt, m, m.length));
    t = t.replace(/\u0001(\d+)\u0001/g, (_m, i: string) => refPairs[Number(i)]![1]);
    return { ...b, narration: t };
  });
  return { ledger, bank, labels: [...data.labels], payerMap };
}

/** Anonymisation must not change behaviour: the engine has to reach the same decision on every credit before and after. */
export function verifyAnonymisation(
  before: ReadonlyArray<{ creditId: string; ledgerId: string; action: string }>,
  after: ReadonlyArray<{ creditId: string; ledgerId: string; action: string }>,
): { readonly changed: number; readonly examples: readonly string[] } {
  const a = new Map(after.map((d) => [d.creditId, d]));
  const diff = before.filter((d) => {
    const x = a.get(d.creditId);
    return x === undefined || x.action !== d.action || x.ledgerId !== d.ledgerId;
  });
  return { changed: diff.length, examples: diff.slice(0, 5).map((d) => d.creditId) };
}
