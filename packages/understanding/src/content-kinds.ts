/**
 * K1 — kinds of document told by what they say, for files their names and folders do not tell apart ("scan_0042.pdf", "IMG_2210.jpg",
 * a folder called "Documents"). Documents of one kind are filled in from one form: they share its labels ("Ref:", "Bill to:") and its
 * headings, while what is filled in (names, amounts, dates) differs. So a document is read as the set of words in its labels and short
 * headings, the words only one document has are set aside, and documents whose sets overlap closely are one kind. Nothing here knows
 * any trade's words: the kinds and their names come from the documents themselves.
 */

/** What a document's own form says: the words of its labels and headings, and the headings near its top (a title). */
export interface ContentReading {
  readonly sourceId: string;
  /** Lower-case words of its labels and short headings. */
  readonly words: ReadonlySet<string>;
  /** Short headings in its first lines, as written, in order (a title is among them). */
  readonly headings: readonly string[];
  /** Its labels, as written ("Quote No", "Deliver to"). */
  readonly labels: readonly string[];
}

/** A kind found by content: its documents, the words of the form they share, and the name its documents give it. */
export interface ContentKind {
  readonly sourceIds: readonly string[];
  /** The words most of its documents share (sorted): its signature. */
  readonly content: readonly string[];
  /** A heading most of its documents carry and other kinds do not ("Quotation"), when there is one. */
  readonly title?: string;
  /** Otherwise a label most of them carry. */
  readonly label?: string;
}

const READ_CHARS = 8000;
const MAX_LINES = 200;
const STOP = new Set(
  'the and for with from that this your our you are was were will have has had not but all any can may per via into onto upon its their them they his her him she who whom which what when where why how also than then there here been being such each other more most some only very same just over under about above below after before between during through within without ours yours please thank thanks dear regards sincerely kindly yes'.split(
    ' ',
  ),
);
/** "Ref No:", "Deliver to :", "Total amount：" — a label is a few words before a colon. */
const LABEL = /([\p{L}][\p{L}\p{N} .'&/-]{0,38}?)\s*[:：]/gu;
const ENUMERATOR = /^\s*(?:\(?\d{1,3}[.)]|\(?[ivx]{1,4}[.)]|\(?[a-h][.)])\s+/i;

const wordsOf = (s: string): string[] =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');

/** A document's form, read from its text; undefined when it says too little to tell (a photo with a line of text, an empty page). */
export function readContent(sourceId: string, text: string): ContentReading | undefined {
  const lines = text
    .slice(0, READ_CHARS)
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l !== '')
    .slice(0, MAX_LINES);
  const words = new Set<string>();
  const headings: string[] = [];
  const labels: string[] = [];
  const keep = (phrase: string, into: string[]): void => {
    const ws = wordsOf(phrase).filter((w) => !/\d/.test(w));
    if (ws.length === 0 || ws.length > 5 || !ws.some((w) => w.length >= 3)) return;
    into.push(phrase.trim());
    for (const w of ws) if (w.length >= 3 && !STOP.has(w)) words.add(w);
  };
  for (const [i, raw] of lines.entries()) {
    const found = [...raw.matchAll(LABEL)].map((m) => m[1]!);
    if (found.length > 0) {
      for (const l of found) keep(l, labels);
      continue;
    }
    // a heading: a short line of words with no figures in it ("QUOTATION", "Terms and conditions", "3. Delivery")
    const line = raw.replace(ENUMERATOR, '');
    const ws = wordsOf(line);
    if (ws.length >= 1 && ws.length <= 5 && ws.every((w) => !/\d/.test(w)) && !/@/.test(line)) keep(line, i < 12 ? headings : []);
  }
  return words.size >= 3 ? { sourceId, words, headings, labels } : undefined;
}

const jaccard = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => {
  if (a.size === 0 || b.size === 0) return 0;
  let both = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const w of small) if (large.has(w)) both++;
  return both / (a.size + b.size - both);
};

/** How alike two signatures are (shared words over all words): 1 for the same form, 0 for nothing in common. */
export function contentSimilarity(a: readonly string[], b: readonly string[]): number {
  return jaccard(new Set(a), new Set(b));
}

function groupsAt(items: readonly { id: string; words: ReadonlySet<string> }[], at: number): number[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++)
      if (jaccard(items[i]!.words, items[j]!.words) >= at) {
        const a = find(i);
        const b = find(j);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
  const by = new Map<number, number[]>();
  for (let i = 0; i < items.length; i++) by.set(find(i), [...(by.get(find(i)) ?? []), i]);
  return [...by.values()];
}

const caseOf = (s: string): string => (s === s.toUpperCase() ? s.charAt(0) + s.slice(1).toLowerCase() : s);

/**
 * Documents grouped into kinds by the form they share: at least `min` documents (default three, as for kinds told by name) whose
 * label and heading words overlap closely, sharing at least three words most of them carry. Documents that fit no kind are left out.
 * The same readings give the same kinds, in any order.
 */
export function kindsByContent(readings: readonly ContentReading[], opts: { readonly min?: number } = {}): ContentKind[] {
  const min = opts.min ?? 3;
  const sorted = [...readings].sort((a, b) => a.sourceId.localeCompare(b.sourceId));
  // words only one document has are what was filled in, not the form
  const df = new Map<string, number>();
  for (const r of sorted) for (const w of r.words) df.set(w, (df.get(w) ?? 0) + 1);
  const items = sorted
    .map((r) => ({ id: r.sourceId, reading: r, words: new Set([...r.words].filter((w) => (df.get(w) ?? 0) >= 2)) }))
    .filter((x) => x.words.size >= 3);
  const coreOf = (members: readonly (typeof items)[number][]): string[] => {
    const c = new Map<string, number>();
    for (const m of members) for (const w of m.words) c.set(w, (c.get(w) ?? 0) + 1);
    return [...c]
      .filter(([, k]) => k >= Math.ceil(members.length * 0.6))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([w]) => w);
  };
  const found: { members: (typeof items)[number][]; core: string[] }[] = [];
  for (const g of groupsAt(items, 0.4)) {
    const members = g.map((i) => items[i]!);
    if (members.length < min) continue;
    const core = coreOf(members);
    if (core.length >= 3) {
      found.push({ members, core });
      continue;
    }
    // a loose chain of documents: tighten once, and keep what holds together
    for (const h of groupsAt(members, 0.6)) {
      const sub = h.map((i) => members[i]!);
      const c = coreOf(sub);
      if (sub.length >= min && c.length >= 3) found.push({ members: sub, core: c });
    }
  }
  // a title is a heading most of a kind's documents carry, that most of another kind's do not; shorter headings first
  const majority = (members: readonly (typeof items)[number][], pick: (r: ContentReading) => readonly string[]) => {
    const c = new Map<string, { n: number; as: string; words: number; first: number }>();
    for (const m of members) {
      const seen = new Set<string>();
      for (const [i, h] of pick(m.reading).entries()) {
        const k = wordsOf(h).join(' ');
        if (k === '' || seen.has(k)) continue;
        seen.add(k);
        const was = c.get(k);
        c.set(k, { n: (was?.n ?? 0) + 1, as: was?.as ?? h, words: wordsOf(h).length, first: Math.min(was?.first ?? i, i) });
      }
    }
    return [...c]
      .filter(([, v]) => v.n >= Math.ceil(members.length * 0.5))
      .sort((a, b) => b[1].n - a[1].n || a[1].words - b[1].words || a[1].first - b[1].first || a[0].localeCompare(b[0]));
  };
  const titles = found.map((f) => majority(f.members, (r) => r.headings));
  return found
    .map((f, i) => {
      const elsewhere = new Set(titles.flatMap((t, j) => (j === i ? [] : t.map(([k]) => k))));
      const title = titles[i]!.find(([k]) => !elsewhere.has(k))?.[1].as;
      const label = title === undefined ? majority(f.members, (r) => r.labels)[0]?.[1].as : undefined;
      return {
        sourceIds: f.members.map((m) => m.id).sort(),
        content: f.core.slice(0, 24).sort(),
        ...(title !== undefined ? { title: caseOf(title) } : {}),
        ...(label !== undefined ? { label: label.trim() } : {}),
      };
    })
    .sort((a, b) => b.sourceIds.length - a.sourceIds.length || a.sourceIds[0]!.localeCompare(b.sourceIds[0]!));
}
