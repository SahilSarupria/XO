/** ADR 0176 — who the two are, what the paper calls them, and which of them reads it. */
import { GIVES, PARTY_WORD, RECEIVES } from './lexicon/words.js';
import type { Block, Parties, Party } from './model.js';
import { squash } from './text.js';

const norm = (s: string): string => s.toLowerCase().replace(/\b(?:ltd|limited|inc|llc|llp|plc|gmbh|co|company|pvt|the)\b\.?/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // prettier-ignore
/** Is it this business, or somebody here? */
export const isOurs = (name: string, ours: readonly string[]): boolean => {
  const n = norm(name);
  return n.length > 2 && ours.some((o) => norm(o).length > 2 && (n.includes(norm(o)) || norm(o).includes(n)));
};
const NAME = `[^()\\n;]{2,200}?`;
/** `Beanstalk Roasters Ltd ("the Supplier")`, `Harbour Café (the "Customer")`, `(hereinafter "we")`. */
const DEFINED = new RegExp(`(${NAME})\\s*\\((?:[^()"“”]{0,60})["“']\\s*(?:the\\s+)?([^"”“']{2,30})["”'](?:[^()]{0,60})\\)`, 'giu');
const PLAIN = new RegExp(`(${NAME})\\s*\\(\\s*(?:the\\s+)?((?:${PARTY_WORD}))\\s*\\)`, 'giu');
/** `Landlord: Northgate`, `Client – Harbour Café`. */
const LINE = new RegExp(`^(?:the\\s+)?((?:${PARTY_WORD}))(?:\\s+(?:name|details))?\\s*(?::|–|—|\\s-\\s)\\s*(.{2,120})$`, 'iu');
const tidy = (s: string): string => {
  const t = squash(s)
    .replace(/^.*?\b(?:between|among|by and between|parties are)\s*:?\s*/i, '')
    .replace(/^(?:and|between|by|with|the parties|\(?\d\)|\(?[a-z]\)|[-–•:,.])\s*/gi, '')
    .replace(/^(?:and|between|with)\b\s*/i, '')
    .replace(/^[\s:,.–-]+/, '');
  const cut =
    /^(.{2,80}?)(?:,\s|\s+(?:of(?=\s+\d)|whose|a company|a private|a limited|registered|with (?:its )?registered|having|located|at|trading|incorporated|company number|dated|made)\b)/i.exec(
      t,
    );
  return (cut?.[1] ?? t).replace(/[\s,:–-]+$/, '').trim();
};
const KNOWN = new RegExp(`^(?:${PARTY_WORD}|you|we|us|our)$`, 'iu');
/** A name goes into a pattern as the letters it is made of. */
const safe = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+');
const NAMED = /^\p{Lu}[\p{L}\d ]{1,24}$/u;
interface Found {
  readonly name?: string;
  readonly term: string;
}
export interface PartyHints {
  /** Names of this business and of whoever reads it. */
  readonly ours: readonly string[];
  readonly swapped?: boolean;
}
/** "I have received one key and I agree that …": whoever signs it says I, and nobody wrote a letter. */
const signs = (blocks: readonly Block[]): boolean =>
  !blocks.some((b) => /^(?:dear|hello|hi|yours|kind regards|best regards|sincerely|regards)\b/i.test(b.text)) &&
  (
    blocks
      .map((b) => b.text)
      .join('\n')
      .match(/\bI (?:hereby )?(?:agree|accept|confirm|understand|undertake|promise|have (?:received|read)|will|must|shall)\b/g) ?? []
  ).length >= 2;
export function partiesOf(blocks: readonly Block[], kind: 'letter' | 'other', h: PartyHints): Parties {
  const p = bothOf(blocks, kind, h);
  if (!signs(blocks) || p.us.terms.includes('we')) return p;
  return { ...p, us: { ...p.us, terms: [...p.us.terms, 'I'] } };
}
function bothOf(blocks: readonly Block[], kind: 'letter' | 'other', h: PartyHints): Parties {
  const found: Found[] = [];
  const text = blocks.map((b) => b.text).join('\n');
  // "the Designer" is one of the two where the paper has her do something
  const acts = (t: string): boolean =>
    (NAMED.test(t) &&
      new RegExp(`\\b(?:the\\s+)?${safe(t)}\\s+(?:shall|must|will|may|agrees|is\\s+responsible|undertakes|has\\s+to)\\b`, 'u').test(
        text,
      )) ||
    (text.match(new RegExp(`(?:^|[\\n.] ?)(?:The\\s+)?${safe(t)}\\s+\\p{Ll}+s\\b`, 'gu')) ?? []).length >= 2;
  const put = (name: string | undefined, term: string): void => {
    const t = squash(term).replace(/^the\s+/i, '');
    if (!(KNOWN.test(t) || (name !== undefined && acts(t))) || /^(?:agreement|contract|goods|services|services?|premises|term|price|fee|parties|equipment|property|products?|event|project|work|deposit|effective date|confidential information)$/i.test(t)) return;
    if (found.some((f) => f.term.toLowerCase() === t.toLowerCase())) return;
    const n = name === undefined ? '' : tidy(name);
    found.push({ term: t, ...(n.length >= 2 && n.length <= 80 && !/\b(?:shall|must|will|agrees?)\b/i.test(n) ? { name: n } : {}) });
  }; // prettier-ignore
  for (const b0 of blocks.slice(0, 40)) {
    // "Quayside Estates Limited (company number 08812345) whose registered office is at …"
    const b = { text: b0.text.replace(/\s*\((?![^()]*["“'])[^()]*(?:number|no\.?|reg|\d{5,})[^()]*\)/gi, '') };
    for (const m of b.text.matchAll(DEFINED)) put(m[1], m[2]!);
    for (const m of b.text.matchAll(PLAIN)) put(m[1], m[2]!);
    const l = LINE.exec(b.text);
    if (l !== null && !/\b(?:shall|must|will|may)\b/i.test(l[2]!)) put(l[2], l[1]!);
    // "Photographer: Lena Brook", and then "The Photographer covers …"
    const own = l === null ? /^(?:name of (?:the )?)?(\p{L}{3,20}(?: \p{L}{3,20})?):\s+(\p{Lu}.{1,100})$/u.exec(b.text) : null;
    if (
      own !== null &&
      !/^(?:date|price|fee|item|subject|from|to|ref|term|period|total|address|place|location|start|end|note|deposit)/i.test(own[1]!)
    )
      put(own[2], own[1]!.charAt(0).toUpperCase() + own[1]!.slice(1));
  }
  // `"Provider" means Ledgerly Inc.`
  for (const b of blocks.slice(0, 60)) for (const m of b.text.matchAll(/["“]([^"”]{2,30})["”]\s+(?:means|refers to|is)\s+([^"“;]{2,120}?)(?:\.\s|\.?$|;|(?=\s*["“]))/giu)) if (KNOWN.test(m[1]!.trim())) put(m[2]!.replace(/^the\s+(?:business|person|company|party|individual|organi[sz]ation)\b.*$/i, ''), m[1]!); // prettier-ignore
  // words for the two that nobody defined: "The Tenant shall …"
  if (found.length < 2)
    for (const m of text.matchAll(
      new RegExp(`\\bthe\\s+(${PARTY_WORD})\\s+(?:shall|must|will|may|agrees|is\\s+responsible|has\\s+to|pays|undertakes)\\b`, 'giu'),
    ))
      // prettier-ignore
      if (/^[A-Z]/.test(m[1]!) || kind === 'other') put(undefined, m[1]!);
  const you = (text.match(/\b(?:you|your)\b/gi) ?? []).length;
  const we = (text.match(/\b(?:we|us|our)\b/gi) ?? []).length;
  const side = (f: Found | undefined, more: readonly string[] = []): Party => ({
    ...(f?.name !== undefined ? { name: f.name } : {}),
    terms: [...new Set([...(f !== undefined ? [f.term] : []), ...more])],
  });
  const two = found.filter((f) => !/^(?:you|we|us|our)$/i.test(f.term));
  const swap = (p: Parties): Parties => (h.swapped === true ? { us: p.them, them: p.us } : p);
  if (two.length >= 2) {
    const ours = two.findIndex((f) => f.name !== undefined && isOurs(f.name, h.ours));
    const guess = two.findIndex((f) => RECEIVES.test(f.term));
    const i = ours >= 0 ? ours : guess >= 0 ? guess : 1;
    const other = two.find((f, k) => k !== i && (GIVES.test(f.term) || RECEIVES.test(f.term))) ?? two.find((_f, k) => k !== i);
    const p: Parties = { us: side(two[i], you > 4 ? ['you'] : []), them: side(other, you > 4 && we > 2 ? ['we'] : []), ...(ours >= 0 || h.swapped === true ? {} : { guessed: true as const }) }; // prettier-ignore
    return swap(p);
  }
  const one = two[0];
  // "Riverside Hall – Conditions of Hire"
  const top = kind === 'other' ? /^(\p{Lu}[^:|–—]{2,50}?)\s*(?:[–—|:]|\s-\s)\s*\S/u.exec(blocks[0]?.text ?? '')?.[1] : undefined;
  if (one !== undefined && you + we < 4) {
    const mine = one.name !== undefined ? isOurs(one.name, h.ours) : RECEIVES.test(one.term);
    const other: Party = { ...(top !== undefined && !isOurs(top, h.ours) ? { name: top } : {}), terms: we > 0 ? ['we'] : [] };
    return swap({
      us: mine ? side(one, you > 0 ? ['you'] : []) : { terms: you > 0 ? ['you'] : [] },
      them: mine ? other : side(one, other.terms),
      ...(mine && one.name !== undefined ? {} : { guessed: true as const }),
    });
  }
  const from = found.find((f) => /^(?:we|us|our)$/i.test(f.term)) ?? (one !== undefined && GIVES.test(one.term) ? one : undefined);
  const to = found.find((f) => /^you$/i.test(f.term)) ?? (one !== undefined && RECEIVES.test(one.term) ? one : undefined);
  const wrote = kind === 'letter' ? senderOf(blocks) : undefined;
  const p: Parties = {
    us: { ...side(to), terms: [...new Set(['you', ...(to !== undefined ? [to.term] : [])])] },
    them: { ...side(from), ...(from?.name === undefined && wrote !== undefined ? { name: wrote } : {}), terms: [...new Set(['we', ...(from !== undefined ? [from.term] : [])])] }, // prettier-ignore
  };
  // a letter this business wrote itself: whoever reads "we" is meant
  const own = wrote !== undefined && isOurs(wrote, h.ours);
  return swap(own ? { us: p.them, them: p.us } : p);
}
const FIRM =
  /\b(?:ltd|limited|llc|llp|plc|inc|gmbh|council|school|bank|insurance|association|trust|university|college|department|office|agency|services|group|partners|management|centre|center|club|society|authority|ministry|company|co\.|foundation|clinic|hospital|studio|roasters?|energy|water|telecom)\b/i;
/** Whose head stands on a letter, or who signed it. */
export function senderOf(blocks: readonly Block[]): string | undefined {
  const dear = blocks.findIndex((b) => /^dear\b|^hello\b|^hi\b|^to whom\b/i.test(b.text));
  const top = blocks.slice(0, dear < 0 ? 3 : dear).map((b) => b.text.split(/,\s|\s[|·•]\s/)[0]!.trim());
  const ok = (t: string): boolean =>
    t.length >= 3 &&
    t.length <= 60 &&
    !/\d{3}|@|^(?:re|subject|date|ref|from|to)\b|\b20\d{2}\b/i.test(t) &&
    /^\p{Lu}/u.test(t) &&
    !/[.!?:]$/.test(t);
  const from = blocks
    .slice(0, 12)
    .map((b) => /^from:\s*([^<(@]{2,60})/i.exec(b.text)?.[1]?.trim())
    .find((x) => x !== undefined && x !== '');
  if (from !== undefined && !/^[a-z0-9._-]+$/.test(from)) return from;
  const firm = top.find((t) => ok(t) && FIRM.test(t));
  if (firm !== undefined) return firm;
  // "billing@cloudtill.example", and further down "your CloudTill plan"
  const host = /@(?:[\w-]+\.)*([\w-]{3,})\.\w{2,}/.exec(
    blocks
      .slice(0, 12)
      .map((b) => b.text)
      .join(' '),
  )?.[1];
  const spelt =
    host === undefined
      ? undefined
      : new RegExp(`\\b${host.replace(/-/g, '[ -]?')}\\b`, 'i').exec(blocks.map((b) => b.text.replace(/\S*@\S*/g, ' ')).join(' '))?.[0];
  if (spelt !== undefined && /^[A-Z]/.test(spelt)) return spelt;
  const bye = blocks.findIndex((b) =>
    /^(?:yours|kind regards|best (?:regards|wishes)|regards|sincerely|with (?:kind|best)|many thanks|best,)/i.test(b.text),
  );
  if (bye >= 0) {
    const rest = [blocks[bye]!.text.replace(/^(?:yours (?:sincerely|faithfully|truly)|kind regards|best (?:regards|wishes)|regards|sincerely|with (?:kind|best) (?:regards|wishes)|many thanks|best),?\s*/i, ''), ...blocks.slice(bye + 1, bye + 5).map((b) => b.text)].filter((t) => ok(t)); // prettier-ignore
    return rest.find((t) => FIRM.test(t)) ?? (ok(top[0] ?? '') ? top[0] : undefined) ?? rest[0];
  }
  return ok(top[0] ?? '') && dear > 1 ? top[0] : undefined;
}
