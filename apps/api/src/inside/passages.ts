/**
 * ADR 0123 — what the documents themselves say, a passage at a time, for an assistant that answers from them. XO's own reading of a
 * document finds its rules, steps and figures; an assistant is asked about any sentence in it, so here the text is searched as it stands.
 */
import { documentInputOf } from '../document-fields/input.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import { terms } from '../team-memory/lines.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';
import type { Where } from './service.js';

const LIMITS = { passage: 900, rows: 5000, perDocument: 6000, bytes: 20 * 1024 * 1024, kept: 400 } as const;
export interface Passage {
  readonly source: string;
  readonly asOf: string;
  readonly text: string;
}
interface Read {
  /** `row`: a row of a sheet, each value with its column's name. */
  readonly passages: readonly { readonly text: string; readonly has: ReadonlySet<string>; readonly row: boolean }[];
  readonly problem?: string;
}
/** Paragraphs, short ones together, each under the heading it stands under; and a sheet's rows, each value with its column's name. */
export function passagesOf(
  text: string,
  tables: readonly { readonly name?: string; readonly rows: readonly (readonly string[])[] }[],
): string[] {
  const out: string[] = [];
  let [heading, held] = ['', ''];
  const flush = () => {
    if (held.trim() !== '') out.push(heading !== '' ? `${heading}\n${held.trim()}` : held.trim());
    held = '';
  };
  // a sheet's text is its rows again
  for (const p of tables.some((t) => t.name !== undefined) ? [] : text.split(/\n\s*\n/)) {
    let para = p.trim();
    const h = /^#{1,6}\s+(.+)(?:\n|$)/.exec(para);
    if (h !== null) {
      flush();
      heading = h[1]!.trim();
      para = para.slice(h[0].length).trim();
    }
    if (para === '') continue;
    for (let rest = para; rest !== '';) {
      const cut =
        rest.length <= LIMITS.passage
          ? rest.length
          : Math.max(rest.lastIndexOf('. ', LIMITS.passage) + 1, rest.lastIndexOf('\n', LIMITS.passage)) || LIMITS.passage;
      const part = rest.slice(0, cut).trim();
      rest = rest.slice(cut).trim();
      if (held.length + part.length > LIMITS.passage) flush();
      held += `${held !== '' ? '\n' : ''}${part}`;
    }
  }
  flush();
  for (const t of tables) {
    const [head = [], ...rows] = t.rows.filter((r) => r.some((c) => c.trim() !== ''));
    for (const r of rows.slice(0, LIMITS.rows)) {
      const cells = r.flatMap((c, i) => (c.trim() === '' ? [] : [`${head[i]?.trim() ? `${head[i]!.trim()}: ` : ''}${c.trim()}`]));
      if (cells.length > 0) out.push(cells.join('; ').slice(0, LIMITS.passage));
    }
  }
  return out.slice(0, LIMITS.perDocument);
}

/** By what the bytes are: a document is read once in this process, however often it is asked about. */
const read = new Map<string, Read>();
async function readOne(store: FsSourceStore, r: SourceRecord): Promise<Read> {
  const have = read.get(r.digestSha256);
  if (have !== undefined) return have;
  let out: Read = { passages: [], problem: 'it is too large' };
  if (r.byteSize <= LIMITS.bytes) {
    const bytes = await store.getContent(r.sourceId);
    if (!bytes.ok) return { passages: [], problem: 'it could not be opened' };
    try {
      const input = documentInputOf(r.extension, bytes.value, r.originalFilename);
      out =
        'problem' in input
          ? { passages: [], problem: input.problem }
          : {
              passages: [
                ...((input.tables ?? []).some((t) => t.name !== undefined)
                  ? []
                  : passagesOf(input.text, []).map((text) => ({ text, row: false }))),
                ...passagesOf('', input.tables ?? []).map((text) => ({ text, row: true })),
              ].map((p) => ({ ...p, has: new Set(terms(p.text)) })),
            };
    } catch {
      out = { passages: [], problem: 'it could not be read' };
    }
  }
  read.set(r.digestSha256, out);
  if (read.size > LIMITS.kept) read.delete(read.keys().next().value!);
  return out;
}

/** Every document that came after a moment, with its passages, for whoever has to look at all of them. */
export async function allPassages(
  c: Where,
  since: string,
): Promise<{ readonly source: string; readonly asOf: string; readonly passages: Read['passages'] }[]> {
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const listed = await store.list();
  const out = [];
  for (const r of listed.ok ? listed.value.filter((x) => x.retired === undefined && x.createdAt > since) : [])
    out.push({ source: r.originalFilename, asOf: r.createdAt, passages: (await readOne(store, r)).passages });
  return out;
}

/** The passages that say most of what is asked, best first, and the documents that could not be read, which the answer has to say. */
export async function passagesFor(
  c: Where,
  question: string,
  limit: number,
): Promise<{ readonly found: Passage[]; readonly unread: string[] }> {
  const asked = [...new Set(terms(question))];
  const store = new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
  const listed = await store.list();
  const live = listed.ok ? listed.value.filter((r) => r.retired === undefined) : [];
  const all: { p: Passage; has: ReadonlySet<string> }[] = [];
  const unread: string[] = [];
  for (const r of live) {
    const d = await readOne(store, r);
    if (d.problem !== undefined) unread.push(r.originalFilename);
    // the name counts as said in every passage: "the price list" is asked for by its name
    const name = terms(r.originalFilename.replace(/\.[a-z0-9]+$/i, ''));
    for (const x of d.passages) {
      const has = new Set([...x.has, ...name]);
      if (asked.some((t) => x.has.has(t))) all.push({ p: { source: r.originalFilename, asOf: r.createdAt, text: x.text }, has });
    }
  }
  const weight = new Map(asked.map((t) => [t, Math.log(1 + all.length / (1 + all.filter((x) => x.has.has(t)).length)) + 0.1] as const));
  return {
    found: all
      .map((x) => ({ p: x.p, score: asked.reduce((n, t) => n + (x.has.has(t) ? weight.get(t)! : 0), 0) }))
      .sort((a, b) => b.score - a.score || a.p.text.length - b.p.text.length)
      .slice(0, limit)
      .map((x) => x.p),
    unread,
  };
}
