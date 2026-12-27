/** ADR 0150 — each one's own part of a plan, as it is said to them and to nobody else, and what is new since the last letter. */
import { dayNo, isoOf, type Place, type Placed } from './model.js';
import { placeWords, short, type PlanSpec, type RowHere } from './spec.js';
import { dayWords } from './when.js';

/** The columns that are only there while a letter is written. */
export const PART_COLUMN = 'Their part';
export const NEWS_COLUMN = 'What is new';

/** Those a letter goes to: whoever is put somewhere, or, where things are shared out, whoever gets them. */
export const toPlaces = (s: PlanSpec): boolean => s.kind === 'share';

const listed = (w: readonly string[]): string => (w.length <= 1 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} and ${w.at(-1)!}`);
const MANY = 40;
/** One line for each place of theirs. */
export function partOf(
  id: string,
  s: PlanSpec,
  places: readonly Place[],
  placed: Placed,
  people: ReadonlyMap<string, RowHere>,
  more: readonly string[] = [],
): readonly string[] {
  if (toPlaces(s)) {
    const mine = (placed[id] ?? []).flatMap((u) => (people.has(u) ? [people.get(u)!] : []));
    const line = (r: RowHere) => {
      const extra = more.map((c) => (r.values[c] ?? '').trim()).filter((v) => v !== '' && v !== r.label);
      return `${r.label}${extra.length > 0 ? ` (${extra.join(', ')})` : ''}`;
    };
    return mine.length > MANY ? [...mine.slice(0, MANY).map(line), `and ${mine.length - MANY} more`] : mine.map(line);
  }
  return places
    .filter((x) => (placed[x.id] ?? []).includes(id))
    .map((x) => {
      // with whom, where a few do something together; who else sits at a table is not told by letter
      const others =
        s.kind === 'shifts' || s.kind === 'turns'
          ? placed[x.id]!.filter((u) => u !== id).flatMap((u) => (people.has(u) ? [short(people.get(u)!.label)] : []))
          : [];
      return `${placeWords(x, s)}${others.length > 0 && others.length <= 6 ? `, with ${listed(others)}` : ''}`;
    });
}
export interface Differs {
  readonly now: readonly string[];
  readonly gone: readonly string[];
}
/** What is theirs, without whom it is with: another colleague beside them is no news they need a letter for. */
export function wordsOf(
  id: string,
  s: PlanSpec,
  places: readonly Place[],
  placed: Placed,
  people: ReadonlyMap<string, RowHere>,
): readonly string[] {
  return toPlaces(s)
    ? (placed[id] ?? []).map((u) => people.get(u)?.label ?? 'something')
    : places.filter((x) => (placed[x.id] ?? []).includes(id)).map((x) => placeWords(x, s));
}
/** What somebody was told, and how it stands: another hour of the same day is another thing. */
export const differs = (before: readonly string[], after: readonly string[]): Differs => ({
  now: after.filter((x) => !before.includes(x)),
  gone: before.filter((x) => !after.includes(x)),
});
export const newsWords = (d: Differs): string =>
  [...(d.now.length > 0 ? [`New: ${listed(d.now)}.`] : []), ...(d.gone.length > 0 ? [`No longer: ${listed(d.gone)}.`] : [])].join(' ');

export interface LetterOf {
  readonly subject: string;
  readonly body: string;
}
/** The letter with its fields; the same one for everybody. */
export function letterOf(
  s: PlanSpec,
  o: { readonly sender: string; readonly hello?: string; readonly changed?: boolean; readonly weeks?: string },
): LetterOf {
  const when =
    s.from === undefined || s.kind === 'groups' || s.kind === 'share'
      ? ''
      : s.from === (s.to ?? s.from)
        ? `, ${dayWords(s.from)}`
        : s.kind === 'turns'
          ? ` from ${dayWords(s.from)}`
          : `, ${dayWords(s.from)} to ${dayWords(s.to!)}`;
  const thing =
    s.kind === 'shifts'
      ? 'your shifts'
      : s.kind === 'slots'
        ? 'your time'
        : s.kind === 'turns'
          ? 'your turns'
          : s.kind === 'groups'
            ? `your ${(s.word ?? 'group').toLowerCase()}`
            : 'what is yours';
  const lead =
    o.changed === true
      ? `Something has changed for you in “${s.name}”. {${NEWS_COLUMN}}`
      : `Here ${thing === 'your shifts' || thing === 'your turns' ? 'are' : 'is'} ${thing} for “${s.name}”${when}:`;
  return {
    subject: `${o.changed === true ? 'Changed: ' : ''}${s.name}${when}`.slice(0, 120),
    body: [
      o.hello ?? 'Hello,',
      '',
      lead,
      ...(o.changed === true ? ['', `All of it as it stands now:`] : []),
      '',
      `{${PART_COLUMN}}`,
      '',
      'If something does not suit you, please answer this email soon.',
      '',
      'Kind regards,',
      o.sender,
    ].join('\n'),
  };
}
/** The days after this one that are as long: "the same again". */
export function nextSpan(s: PlanSpec): { readonly from: string; readonly to: string } | undefined {
  if (s.from === undefined) return undefined;
  const [a, b] = [dayNo(s.from), dayNo(s.to ?? s.from)];
  // a week stays a week, whichever day it began on
  const step = Math.ceil((b - a + 1) / 7) * 7;
  return { from: isoOf(a + step), to: isoOf(b + step) };
}
