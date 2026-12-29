/** ADR 0173 — which line is meant: "the lamp", "Mrs Kay's repair", "number 12", "the one from Acme". */
import { titleField, type Line, type Track } from './model.js';
import { rootsOf } from './names.js';

const WEAK = new Set(
  'back done ready still ask call bring brought return want need say said come came new line entry number today tomorrow yesterday friday monday tuesday wednesday thursday saturday sunday week month day time thing item piece pick collect fetch finish fix order send sent pay paid put move set mark add note update tell told know see look wait lent lend loan borrow took take taken give gave given has got our yes no not yet morning evening afternoon go goe went going make made more less than same other too really well good great thank sorry both all each every first last next'
    .split(' ')
    .flatMap((w) => rootsOf(w)),
);
export interface Hit {
  readonly line: Line;
  readonly v: number;
  /** The words of the line that were said. */
  readonly by: readonly string[];
}
export class Lines {
  private readonly own: readonly {
    readonly line: Line;
    readonly words: ReadonlyMap<string, number>;
    readonly low: readonly string[];
    readonly name: string;
  }[];
  private readonly often = new Map<string, number>();
  constructor(
    t: Pick<Track, 'fields' | 'one' | 'name'>,
    readonly all: readonly Line[],
  ) {
    const skip = new Set(rootsOf(`${t.one} ${t.name}`));
    const title = titleField(t);
    this.own = all.map((line) => {
      const words = new Map<string, number>();
      const low: string[] = [];
      let first = true;
      for (const f of t.fields) {
        const v = line.values[f.id];
        if (v === undefined || v === '' || f.kind === 'date' || f.kind === 'yes_no') continue;
        const w = f.kind === 'person' || first ? 1 : f.kind === 'text' ? 0.7 : 0.4;
        if (f.kind === 'text' || f.kind === 'person') {
          first = false;
          if (v.length >= 3 && v.length <= 80) low.push(v.toLowerCase());
        }
        for (const r of rootsOf(v)) if (!skip.has(r) || r.length > 3) words.set(r, Math.max(words.get(r) ?? 0, w));
      }
      return { line, words, low, name: (line.values[title?.id ?? ''] ?? '').toLowerCase() };
    });
    for (const o of this.own) for (const r of o.words.keys()) this.often.set(r, (this.often.get(r) ?? 0) + 1);
  }
  /** Best first; all that fit alike, and nothing where no word of a line was said. */
  in(text: string): Hit[] {
    const no = /(?:#|\b(?:number|no\.?|nr\.?)\s*)(\d{1,5})\b/i.exec(text);
    if (no !== null) {
      const hit = this.all.find((l) => l.no === Number(no[1]));
      if (hit !== undefined) return [{ line: hit, v: 9, by: [no[0]] }];
    }
    const said = new Set(rootsOf(text));
    const low = ` ${text.toLowerCase()} `;
    const end = low.replace(/[?!]/g, ' ');
    const n = Math.max(1, this.all.length);
    const hits = this.own
      .map((o): Hit => {
        const by: string[] = [];
        let v = 0;
        for (const [r, w] of o.words) {
          if (!said.has(r)) continue;
          const much = this.often.get(r)!;
          // a word half the lines have tells none of them apart
          const own = WEAK.has(r) ? 0.15 : 1;
          v += w * own * (much === 1 ? 1 : 1 / Math.sqrt(much)) * (much > 3 && much > n * 0.4 ? 0.3 : 1);
          by.push(r);
        }
        // the whole of what it is called
        for (const x of o.low)
          if (
            low.includes(` ${x} `) ||
            low.includes(` ${x}'s `) ||
            low.includes(` ${x},`) ||
            low.includes(` ${x}.`) ||
            (x === o.name && end.includes(` ${x} `))
          )
            v += 0.8;
        return { line: o.line, v, by };
      })
      .filter((x) => x.v >= 0.35)
      .sort((a, b) => b.v - a.v);
    return hits.filter((x) => x.v >= hits[0]!.v * 0.84);
  }
}
