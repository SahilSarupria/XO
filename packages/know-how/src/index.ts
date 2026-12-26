/**
 * What a business knows and has not written down (ADR 0110). Every time a person settles something with a company, or answers a
 * question no rule covers, they use what they know. When only one person ever does, that knowledge leaves with them. This says where
 * that is so, keeps the note they leave for the next person, and says what must be handed over.
 *
 * It is about subjects, not about people: no speed, no score, no ranking, and nothing about how often anybody was right.
 */
export interface Subject {
  /** `company`: dealing with one. `question`: judging one kind of case. */
  readonly kind: 'company' | 'question';
  readonly id: string;
  readonly label: string;
}
/** One thing a person settled. */
export interface Settled {
  readonly subject: Subject;
  readonly by: string;
  readonly at: string;
}
export interface Note {
  readonly subjectId: string;
  readonly text: string;
  readonly by: string;
  readonly at: string;
}
export type RestsOn =
  /** Two people here or more have settled it lately. */
  | 'shared'
  /** One person here, and nobody else, in the last year. */
  | 'one_person'
  /** Everyone who settled it has left. */
  | 'nobody_here';

export interface Standing {
  readonly subject: Subject;
  readonly times: number;
  readonly last: string;
  readonly restsOn: RestsOn;
  /** Everyone who settled it in the last year, the latest first. */
  readonly who: readonly { readonly id: string; readonly here: boolean; readonly last: string }[];
  readonly note?: Note;
  /** The note is older than the last year's work on it: worth a look. */
  readonly noteIsOld: boolean;
  /** Rests on one person or on nobody, and nothing is written down. */
  readonly atRisk: boolean;
}

export const KNOW_HOW = {
  /** Settled fewer times than this in a year, a subject says too little about anybody. */
  minTimes: 3,
  days: 365,
  /** A note this old, on something still being settled, is asked about again. */
  noteDays: 365,
  maxNote: 4_000,
} as const;

const back = (today: string, n: number) => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Where each subject stands, the ones at risk first, then the most settled. */
export function standings(settled: readonly Settled[], here: ReadonlySet<string>, notes: readonly Note[], today: string): Standing[] {
  const since = back(today, KNOW_HOW.days);
  const by = new Map<string, Settled[]>();
  for (const s of settled) if (s.at.slice(0, 10) >= since) by.set(s.subject.id, [...(by.get(s.subject.id) ?? []), s]);
  const noteOf = new Map(notes.map((n) => [n.subjectId, n]));
  const out: Standing[] = [];
  for (const [id, all] of by) {
    if (all.length < KNOW_HOW.minTimes) continue;
    const lastOf = new Map<string, string>();
    for (const s of all) if ((lastOf.get(s.by) ?? '') < s.at) lastOf.set(s.by, s.at);
    const who = [...lastOf].map(([p, last]) => ({ id: p, here: here.has(p), last })).sort((a, b) => b.last.localeCompare(a.last));
    const present = who.filter((w) => w.here).length;
    const restsOn: RestsOn = present === 0 ? 'nobody_here' : present === 1 ? 'one_person' : 'shared';
    const note = noteOf.get(id);
    out.push({
      subject: all.reduce((a, b) => (a.at >= b.at ? a : b)).subject,
      times: all.length,
      last: who[0]!.last,
      restsOn,
      who,
      ...(note !== undefined ? { note } : {}),
      noteIsOld: note !== undefined && note.at.slice(0, 10) < back(today, KNOW_HOW.noteDays),
      atRisk: restsOn !== 'shared' && note === undefined,
    });
  }
  const rank = (s: Standing) => (s.atRisk ? (s.restsOn === 'nobody_here' ? 0 : 1) : 2);
  return out.sort((a, b) => rank(a) - rank(b) || b.times - a.times || a.subject.label.localeCompare(b.subject.label));
}

// ---- handing over ---------------------------------------------------------------------------------------------------------------

export interface HandoverItem {
  /** Stable: the same thing is the same item. */
  readonly id: string;
  readonly kind: 'know_how' | 'permission' | 'goal' | 'due_date' | 'own_word';
  readonly label: string;
  /** Why it is on the list. */
  readonly why: string;
  /** Who takes it, once somebody has. */
  readonly takenBy?: string;
  readonly done?: { readonly at: string; readonly by: string; readonly how: 'note' | 'taken' | 'given_again' | 'ended' | 'not_needed' };
}

/** What rests on one person: what to write down, or show somebody, before they go. */
export const restingOn = (all: readonly Standing[], person: string): Standing[] =>
  all.filter((s) => s.restsOn === 'one_person' && s.who.some((w) => w.here && w.id === person));

/** A list written again later keeps what was done and what somebody took; what no longer applies and was not done is left out. */
export function merge(was: readonly HandoverItem[], now: readonly HandoverItem[]): HandoverItem[] {
  const had = new Map(was.map((x) => [x.id, x]));
  const still = new Set(now.map((x) => x.id));
  return [
    ...now.map((x) => {
      const h = had.get(x.id);
      return h === undefined
        ? x
        : { ...x, ...(h.takenBy !== undefined ? { takenBy: h.takenBy } : {}), ...(h.done !== undefined ? { done: h.done } : {}) };
    }),
    ...was.filter((x) => x.done !== undefined && !still.has(x.id)),
  ];
}
export const leftToDo = (items: readonly HandoverItem[]): number => items.filter((x) => x.done === undefined).length;
