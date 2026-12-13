/**
 * Phase 2.3 (ADR 0073) — improvement suggestions, found in the work itself.
 *
 * A suggestion is never written for a customer. It comes from a catalogue of generic patterns. Each pattern:
 *
 * - reads only the facts of the work: how each document arrived and when, what it is, whom it concerns, what people had to do;
 * - fires when its evidence is there;
 * - names the evidence (documents, dates, counts);
 * - estimates the saving on stated assumptions;
 * - says what would change.
 *
 * An adopted suggestion is measured again over a later period, with the same pattern and the same assumptions, so the saving is
 * seen rather than claimed.
 */
import { createHash } from 'node:crypto';

export type Channel = 'mailbox' | 'computer_folder' | 'server_folder' | 'cloud_drive' | 'upload' | 'web' | 'sample' | 'unknown';
/** Channels where a person puts the document there by hand. */
export const MANUAL_CHANNELS: ReadonlySet<Channel> = new Set(['computer_folder', 'server_folder', 'cloud_drive', 'upload']);

export interface DocumentFact {
  readonly sourceId: string;
  /** What kind of document it is (the schema it was read with), when known. */
  readonly kind?: string;
  /** Who it concerns (the party on its items). */
  readonly party?: string;
  readonly channel: Channel;
  readonly connectionId?: string;
  /** When it arrived in its channel (ISO). */
  readonly arrivedAt: string;
}

export interface ActivityFacts {
  readonly from: string;
  readonly to: string;
  readonly documents: readonly DocumentFact[];
  /** Ledger exceptions waiting for a person, with the party of the receipt where known. */
  readonly exceptions: readonly { readonly kind: string; readonly party?: string; readonly receivedId?: string }[];
  /** Matches a person made, with the receipt's party. */
  readonly personMatches: readonly { readonly party?: string; readonly at: string }[];
  /** Follow-up cases. */
  readonly cases: readonly { readonly party: string; readonly chasersSent: number; readonly replied: boolean; readonly status: string }[];
  /** The channel the workspace already receives documents by mail at, if any (a connected mailbox's address). */
  readonly mailboxAddresses: readonly string[];
  /**
   * Receipts with every document that told XO about them (one that came by mail, another saved by hand, …), when each arrived,
   * and when the receipt was first matched.
   */
  readonly receipts?: readonly {
    readonly id: string;
    readonly party?: string;
    readonly documents: readonly {
      readonly sourceId: string;
      readonly kind?: string;
      readonly channel: Channel;
      readonly arrivedAt: string;
    }[];
    readonly firstMatchedAt?: string;
  }[];
}

export interface Assumptions {
  /** Minutes a person spends fetching and filing one document by hand (logging in, downloading, saving it in the right place). */
  readonly minutesPerManualDocument: number;
  readonly minutesPerMatch: number;
  readonly minutesPerChaser: number;
}
export const DEFAULT_ASSUMPTIONS: Assumptions = { minutesPerManualDocument: 6, minutesPerMatch: 3, minutesPerChaser: 6 };

export type SuggestionKind =
  | 'manual_documents_hold_up_matching'
  | 'manual_intake_could_arrive_by_mail'
  | 'manual_intake_on_a_cadence'
  | 'receipts_without_references'
  | 'repeated_manual_matching'
  | 'unanswered_chasers';

export interface Suggestion {
  /** Stable for the same pattern and subject, so a person's decision on it is kept across runs. */
  readonly id: string;
  readonly kind: SuggestionKind;
  /** Who or what it is about (a party, a connection). */
  readonly subject: string;
  readonly title: string;
  /** What would change, concretely. */
  readonly action: string;
  /** The evidence, in sentences, each one a fact counted from the work. */
  readonly evidence: readonly string[];
  readonly sourceIds: readonly string[];
  /** Minutes a month it would save, and how that was worked out. */
  readonly saving: { readonly minutesPerMonth: number; readonly basis: string };
  /** The number the pattern watches (re-measured after adoption). */
  readonly measure: { readonly name: string; readonly value: number };
}

const months = (from: string, to: string): number => Math.max(1, (Date.parse(to) - Date.parse(from)) / (30.44 * 86_400_000));
const idOf = (kind: string, subject: string): string =>
  `sug_${createHash('sha256').update(`${kind}|${subject}`).digest('hex').slice(0, 16)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const CHANNEL_WORDS: Readonly<Record<Channel, string>> = {
  mailbox: 'by email',
  computer_folder: 'saved by hand into a folder on a computer',
  server_folder: 'saved by hand into a folder on the server',
  cloud_drive: 'saved by hand into a shared drive',
  upload: 'uploaded by hand',
  web: 'fetched from the web',
  sample: 'from a sample',
  unknown: 'by an unknown route',
};

/** The distinct calendar months a list of dates falls in. */
const monthsOf = (dates: readonly string[]): string[] => [...new Set(dates.map((d) => d.slice(0, 7)))].sort();

/**
 * Pattern: documents of one kind from one party arrive by hand, while the same kind from other parties arrives by mail. The people who
 * fetch and file them could stop, if the party sends them to the mailbox XO already reads.
 */
function manualIntakeCouldArriveByMail(f: ActivityFacts, a: Assumptions): Suggestion[] {
  const out: Suggestion[] = [];
  const kinds = new Set(f.documents.map((d) => d.kind).filter((k): k is string => k !== undefined));
  for (const kind of kinds) {
    const docs = f.documents.filter((d) => d.kind === kind);
    const byMailParties = new Set(docs.filter((d) => d.channel === 'mailbox' && d.party !== undefined).map((d) => d.party!));
    if (byMailParties.size === 0) continue;
    const manualByParty = new Map<string, DocumentFact[]>();
    for (const d of docs.filter((x) => MANUAL_CHANNELS.has(x.channel) && x.party !== undefined && !byMailParties.has(x.party)))
      manualByParty.set(d.party!, [...(manualByParty.get(d.party!) ?? []), d]);
    for (const [party, manual] of manualByParty) {
      // one stray document is not a habit: two or more, in at least two months, is
      const ms = monthsOf(manual.map((d) => d.arrivedAt));
      if (manual.length < 2 || ms.length < 2) continue;
      const perMonth = manual.length / months(f.from, f.to);
      const channels = [...new Set(manual.map((d) => d.channel))];
      out.push({
        id: idOf('manual_intake_could_arrive_by_mail', `${kind}|${party}`),
        kind: 'manual_intake_could_arrive_by_mail',
        subject: party,
        title: `Have ${party} email their ${kind} documents`,
        action:
          f.mailboxAddresses.length > 0
            ? `Ask ${party} to send these documents to ${f.mailboxAddresses[0]}. XO already reads that mailbox, so they would arrive and be read with no one fetching or filing them.`
            : `Ask ${party} to send these documents by email to a mailbox connected to XO.`,
        evidence: [
          `${plural(manual.length, `${kind} document`)} from ${party} were ${channels.map((c) => CHANNEL_WORDS[c]).join(' or ')}, in ${plural(ms.length, 'month')} (${ms.join(', ')}).`,
          `The same kind of document from ${plural(byMailParties.size, 'other party', 'other parties')} (${[...byMailParties].slice(0, 5).join(', ')}${byMailParties.size > 5 ? ', …' : ''}) already arrives by email.`,
        ],
        sourceIds: manual.map((d) => d.sourceId),
        saving: {
          minutesPerMonth: Math.round(perMonth * a.minutesPerManualDocument),
          basis: `${perMonth.toFixed(1)} documents a month × ${a.minutesPerManualDocument} minutes to fetch and file each (an assumption)`,
        },
        measure: { name: `${kind} documents from ${party} arriving by hand, per month`, value: Math.round(perMonth * 10) / 10 },
      });
    }
  }
  return out;
}

/**
 * Pattern: documents arrive by hand into one place on a regular cadence (every month, around the same days), and nothing from that
 * place arrives by mail. Fetching on a cadence is work a reminder, a scheduled export or a direct feed could take over.
 */
function manualIntakeOnACadence(f: ActivityFacts, a: Assumptions, already: ReadonlySet<string>): Suggestion[] {
  const out: Suggestion[] = [];
  const byPlace = new Map<string, DocumentFact[]>();
  for (const d of f.documents.filter((x) => MANUAL_CHANNELS.has(x.channel)))
    byPlace.set(`${d.channel}|${d.connectionId ?? ''}`, [...(byPlace.get(`${d.channel}|${d.connectionId ?? ''}`) ?? []), d]);
  for (const [, docs] of byPlace) {
    const remaining = docs.filter((d) => !already.has(d.sourceId));
    const ms = monthsOf(remaining.map((d) => d.arrivedAt));
    if (remaining.length < 3 || ms.length < 2) continue;
    const days = remaining.map((d) => Number(d.arrivedAt.slice(8, 10)));
    const spread = Math.max(...days) - Math.min(...days);
    const regular = ms.length >= 2 && spread <= 10;
    if (!regular) continue;
    const perMonth = remaining.length / months(f.from, f.to);
    const parties = [...new Set(remaining.map((d) => d.party).filter((p): p is string => p !== undefined))];
    const place = CHANNEL_WORDS[remaining[0]!.channel];
    out.push({
      id: idOf('manual_intake_on_a_cadence', `${remaining[0]!.channel}|${remaining[0]!.connectionId ?? ''}`),
      kind: 'manual_intake_on_a_cadence',
      subject: remaining[0]!.connectionId ?? remaining[0]!.channel,
      title: 'Documents fetched by hand on the same days each month',
      action: `These are ${place} between day ${Math.min(...days)} and day ${Math.max(...days)} of each month. Ask the senders to email them, or, where they can only be downloaded, set a monthly reminder for those days so they reach XO the day they are published.`,
      evidence: [
        `${plural(remaining.length, 'document')} ${place} in ${plural(ms.length, 'month')} (${ms.join(', ')}), always between day ${Math.min(...days)} and day ${Math.max(...days)}.`,
        ...(parties.length > 0 ? [`They concern ${parties.slice(0, 5).join(', ')}${parties.length > 5 ? ', …' : ''}.`] : []),
      ],
      sourceIds: remaining.map((d) => d.sourceId),
      saving: {
        minutesPerMonth: Math.round(perMonth * a.minutesPerManualDocument),
        basis: `${perMonth.toFixed(1)} documents a month × ${a.minutesPerManualDocument} minutes to fetch and file each (an assumption)`,
      },
      measure: { name: 'documents arriving by hand, per month', value: Math.round(perMonth * 10) / 10 },
    });
  }
  return out;
}

/**
 * Pattern: payments are known by mail first, but can only be matched once a document fetched by hand arrives days later. The wait is
 * measured from the receipts themselves: when the first document about each payment arrived, when the one fetched by hand arrived,
 * and when the payment was matched.
 */
function manualDocumentsHoldUpMatching(f: ActivityFacts, a: Assumptions): Suggestion[] {
  const out: Suggestion[] = [];
  const held = (f.receipts ?? [])
    .map((r) => {
      const byMail = r.documents.filter((d) => d.channel === 'mailbox').sort((x, y) => x.arrivedAt.localeCompare(y.arrivedAt))[0];
      const byHand = r.documents.filter((d) => MANUAL_CHANNELS.has(d.channel)).sort((x, y) => x.arrivedAt.localeCompare(y.arrivedAt))[0];
      if (byMail === undefined || byHand === undefined || byHand.arrivedAt <= byMail.arrivedAt) return undefined;
      // it held the payment up only if the payment was not matched before the hand-fetched document came
      if (r.firstMatchedAt !== undefined && r.firstMatchedAt < byHand.arrivedAt) return undefined;
      return { r, byMail, byHand, days: (Date.parse(byHand.arrivedAt) - Date.parse(byMail.arrivedAt)) / 86_400_000 };
    })
    .filter((x): x is NonNullable<typeof x> => x !== undefined);
  const byKind = new Map<string, typeof held>();
  for (const h of held) byKind.set(h.byHand.kind ?? 'document', [...(byKind.get(h.byHand.kind ?? 'document') ?? []), h]);
  for (const [kind, hs] of byKind) {
    if (hs.length < 3) continue;
    const avg = hs.reduce((s, h) => s + h.days, 0) / hs.length;
    if (avg < 1) continue;
    const perMonth = hs.length / months(f.from, f.to);
    const parties = [...new Set(hs.map((h) => h.r.party).filter((p): p is string => p !== undefined))];
    out.push({
      id: idOf('manual_documents_hold_up_matching', kind),
      kind: 'manual_documents_hold_up_matching',
      subject: kind,
      title: `Fetch each ${kind} when its payment arrives`,
      action: `Payments are known by email days before their ${kind} is fetched by hand, and they wait for it. Fetch the ${kind} the day its payment arrives: XO lists every payment still waiting for one, each morning.`,
      evidence: [
        `${plural(hs.length, 'payment')} could only be matched once a ${kind} fetched by hand arrived, on average ${avg.toFixed(1)} days after the payment was known by email.`,
        ...(parties.length > 0 ? [`They came from ${parties.slice(0, 6).join(', ')}${parties.length > 6 ? ', …' : ''}.`] : []),
      ],
      sourceIds: hs.map((h) => h.byHand.sourceId),
      saving: {
        minutesPerMonth: Math.round(perMonth * a.minutesPerMatch),
        basis: `${perMonth.toFixed(1)} payments a month left waiting, each looked at again by a person (${a.minutesPerMatch} minutes, an assumption); and each matched ${avg.toFixed(1)} days sooner`,
      },
      measure: { name: `days a payment waits for its ${kind}`, value: Math.round(avg * 10) / 10 },
    });
  }
  return out;
}

/** Pattern: one party's receipts keep arriving with no reference, so a person matches each one by hand. */
function receiptsWithoutReferences(f: ActivityFacts, a: Assumptions): Suggestion[] {
  const byParty = new Map<string, number>();
  for (const e of f.exceptions.filter((x) => x.kind === 'no_reference' && x.party !== undefined))
    byParty.set(e.party!, (byParty.get(e.party!) ?? 0) + 1);
  return [...byParty]
    .filter(([, n]) => n >= 3)
    .map(([party, n]) => {
      const perMonth = n / months(f.from, f.to);
      return {
        id: idOf('receipts_without_references', party),
        kind: 'receipts_without_references' as const,
        subject: party,
        title: `Ask ${party} to quote references with each payment`,
        action: `Ask ${party} to put the reference of what each payment is for in its remittance or payment description. XO then matches those payments by itself.`,
        evidence: [`${plural(n, 'payment')} from ${party} quoted no reference, so a person had to work out what each one paid.`],
        sourceIds: [],
        saving: {
          minutesPerMonth: Math.round(perMonth * a.minutesPerMatch),
          basis: `${perMonth.toFixed(1)} payments a month × ${a.minutesPerMatch} minutes to match each by hand (an assumption)`,
        },
        measure: { name: `payments from ${party} without a reference, per month`, value: Math.round(perMonth * 10) / 10 },
      };
    });
}

/** Pattern: people match the same party's receipts by hand again and again. */
function repeatedManualMatching(f: ActivityFacts, a: Assumptions): Suggestion[] {
  const byParty = new Map<string, number>();
  for (const m of f.personMatches.filter((x) => x.party !== undefined)) byParty.set(m.party!, (byParty.get(m.party!) ?? 0) + 1);
  return [...byParty]
    .filter(([, n]) => n >= 5)
    .map(([party, n]) => {
      const perMonth = n / months(f.from, f.to);
      return {
        id: idOf('repeated_manual_matching', party),
        kind: 'repeated_manual_matching' as const,
        subject: party,
        title: `Find out why ${party}'s payments need matching by hand`,
        action: `Look at how ${party} writes its payments (the name it uses, the reference format) and add that to the pack, so the rules recognise them.`,
        evidence: [`People matched ${plural(n, 'payment')} from ${party} by hand.`],
        sourceIds: [],
        saving: {
          minutesPerMonth: Math.round(perMonth * a.minutesPerMatch),
          basis: `${perMonth.toFixed(1)} matches a month × ${a.minutesPerMatch} minutes each (an assumption)`,
        },
        measure: { name: `payments from ${party} matched by hand, per month`, value: Math.round(perMonth * 10) / 10 },
      };
    });
}

/** Pattern: chasers to one party go unanswered: mail is not reaching the right person. */
function unansweredChasers(f: ActivityFacts, a: Assumptions): Suggestion[] {
  return f.cases
    .filter((c) => c.chasersSent >= 2 && !c.replied)
    .map((c) => ({
      id: idOf('unanswered_chasers', c.party),
      kind: 'unanswered_chasers' as const,
      subject: c.party,
      title: `Find the right contact at ${c.party}`,
      action: `${c.party} has not answered ${plural(c.chasersSent, 'chaser')}. Confirm who handles payments there and update the follow-up contacts.`,
      evidence: [`${plural(c.chasersSent, 'chaser')} to ${c.party}, no reply.`],
      sourceIds: [],
      saving: {
        minutesPerMonth: Math.round(c.chasersSent * a.minutesPerChaser),
        basis: `${c.chasersSent} chasers × ${a.minutesPerChaser} minutes each (an assumption)`,
      },
      measure: { name: `unanswered chasers to ${c.party}`, value: c.chasersSent },
    }));
}

/** Every suggestion the work supports, most saving first. */
export function findSuggestions(f: ActivityFacts, a: Assumptions = DEFAULT_ASSUMPTIONS): Suggestion[] {
  const byMail = manualIntakeCouldArriveByMail(f, a);
  // a document already covered by the more specific "send it by mail" suggestion is not counted again in a cadence suggestion
  const covered = new Set(byMail.flatMap((s) => s.sourceIds));
  return [
    ...manualDocumentsHoldUpMatching(f, a),
    ...byMail,
    ...manualIntakeOnACadence(f, a, covered),
    ...receiptsWithoutReferences(f, a),
    ...repeatedManualMatching(f, a),
    ...unansweredChasers(f, a),
  ].sort((x, y) => y.saving.minutesPerMonth - x.saving.minutesPerMonth || x.id.localeCompare(y.id));
}

/** For an adopted suggestion: the same pattern's measure over a later period (0 when the pattern no longer fires). */
export function remeasure(s: Pick<Suggestion, 'id'>, later: ActivityFacts, a: Assumptions = DEFAULT_ASSUMPTIONS): number {
  return findSuggestions(later, a).find((x) => x.id === s.id)?.measure.value ?? 0;
}
