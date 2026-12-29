/** ADR 0172 — things somebody keeps track of: what is known of each, what each goes through, and one line for each of them. */
export type FieldKind = 'text' | 'person' | 'number' | 'date' | 'choice' | 'yes_no' | 'contact';
export const FIELD_KINDS: readonly FieldKind[] = ['text', 'person', 'number', 'date', 'choice', 'yes_no', 'contact'];
export interface Field {
  readonly id: string;
  readonly name: string;
  readonly kind: FieldKind;
  /** "£", "kg", "hours". */
  readonly unit?: string;
  readonly choices?: readonly string[];
  /** The day by which something has to happen: late is told by it. */
  readonly due?: true;
}
export interface Stage {
  readonly id: string;
  readonly name: string;
  /** Whoever is here is done, one way or another. */
  readonly end?: true;
}
export interface Track {
  /** "Repairs", and one of them: "repair". */
  readonly name: string;
  readonly one: string;
  readonly fields: readonly Field[];
  readonly stages: readonly Stage[];
  /** What people here say for a stage: "sorted" is Done. Learned with a tap. */
  readonly means?: Readonly<Record<string, string>>;
  /** Whoever adds one may add photos. */
  readonly photo?: true;
}
/** What was read, before anybody uses it. */
export interface Found extends Track {
  /** Nobody named the stages: these are what such things usually go through. */
  readonly guessed?: true;
  /** What such a list often has as well; on it only once it is tapped. */
  readonly ideas: readonly Omit<Field, 'id'>[];
  /** People from outside are to add to it themselves. */
  readonly door?: true;
  /** Words nothing was made of. */
  readonly left: readonly string[];
}
export interface Mark {
  readonly at: string;
  /** Who, as they are shown; nobody where it came through the open page. */
  readonly by?: string;
  /** "Claude", where an assistant passed it on. */
  readonly via?: string;
  readonly kind: 'made' | 'stage' | 'field' | 'note' | 'told' | 'word' | 'still' | 'off' | 'on';
  readonly from?: string;
  readonly to?: string;
  /** The field that was changed. */
  readonly field?: string;
  readonly text?: string;
}
export interface Line {
  readonly id: string;
  readonly no: number;
  readonly at: string;
  readonly values: Readonly<Record<string, string>>;
  readonly stage?: string;
  /** Since when it is where it is. */
  readonly since: string;
  /** When anybody last said anything about it. */
  readonly touched: string;
  readonly off?: true;
  readonly marks: readonly Mark[];
}
export const LIMITS = { fields: 16, stages: 10, choices: 12, name: 60, value: 400, note: 600, chars: 200_000, marks: 60 } as const;
/** Are the lines people (or firms), or things? A lead is called by its name, a repair by what is repaired. */
export const PEOPLE =
  /\b(?:leads?|applicants?|candidates?|customers?|clients?|members?|guests?|sponsors?|donors?|partners?|investors?|contacts?|person|people|volunteers?|suppliers?|freelancers?|students?|pupils?|speakers?|visitors?|tenants?|bookings?|reservations?|appointments?|deals?|enquir(?:y|ies)|prospects?|patients?|colleagues?|employees?|parents?|companies|company|talks?|viewings?|vendors?|contractors?|exhibitors?|drivers?|teachers?|trainers?|players?|interns?|apprentices?|caterers?|artists?|speakers?|landlords?|neighbours?|aiders?|helpers?|workers?|cleaners?|coaches|coach|testers?|children|child|kids?)$/i;
export const titleField = (t: Pick<Track, 'fields' | 'one'>): Field | undefined => {
  const l = t.fields.filter((x) => x.kind === 'text' || x.kind === 'person');
  return PEOPLE.test(t.one) ? (l.find((x) => x.kind === 'person') ?? l[0]) : (l.find((x) => x.kind === 'text') ?? l[0]);
};
export const lineTitle = (t: Pick<Track, 'fields' | 'one'>, l: Pick<Line, 'values' | 'no'>): string => {
  const own = titleField(t);
  const f =
    own !== undefined && (l.values[own.id] ?? '') !== ''
      ? own
      : t.fields.find((x) => (x.kind === 'text' || x.kind === 'person') && (l.values[x.id] ?? '') !== '');
  const any = f ?? t.fields.find((x) => (l.values[x.id] ?? '') !== '');
  return any === undefined ? `${t.one.charAt(0).toUpperCase()}${t.one.slice(1)} ${l.no}` : l.values[any.id]!;
};
export const dueField = (t: Pick<Track, 'fields'>): Field | undefined => t.fields.find((f) => f.due === true);
export const isOpen = (t: Pick<Track, 'stages'>, l: Line): boolean =>
  l.off !== true && t.stages.find((s) => s.id === l.stage)?.end !== true;
