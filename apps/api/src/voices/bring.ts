/** ADR 0180 — where a pile comes from: a file of rows, a document with one voice after the other, or the words pasted into the chat. */
import { pastedPile, squash, voicesFromTable, voicesOf, wordsOf, type Voice } from '@xo/voices';
import { LIST_FILES, listsIn } from '../list-jobs/lists.js';
import { textOf } from '../small-print/text.js';
import { FsSourceStore } from '../sources/fs-source-store.js';
import type { SourceRecord } from '../sources/source.js';
import type { Where } from '../ways/service.js';
import { workspaceSourcesStore } from '../workspace/workspace-context.js';

export interface Brought {
  readonly name: string;
  readonly voices: readonly Voice[];
  /** Without a word of what it is there is no doubt about it. */
  readonly sure: boolean;
  readonly from: {
    readonly head?: readonly string[];
    readonly columns?: readonly string[];
    readonly source?: string;
    readonly digest?: string;
  };
  readonly file?: string;
}
export const calledAfter = (file: string): string => {
  const s = squash(file.replace(/(?:\.[a-z0-9]{2,5})+$/i, '').replace(/[_-]+/g, ' ').replace(/\s*\(\d+\)$/, '')); // prettier-ignore
  return (s.charAt(0).toUpperCase() + s.slice(1)).slice(0, 80) || 'What people say';
};
const sources = (c: Pick<Where, 'workspace' | 'dataConfig'>) => new FsSourceStore(workspaceSourcesStore(c.workspace, c.dataConfig));
/** The words that stand in the rows of a stored list: in the column, or the columns, where somebody wrote freely. */
export async function fromList(c: Where, rec: SourceRecord, today: string): Promise<Brought | undefined> {
  const found = (await listsIn(c, rec)).flatMap((l) => {
    const t = voicesFromTable(l.head, l.rows.filter((r) => r.no === undefined).map((r) => r.cells), today); // prettier-ignore
    return t === undefined ? [] : [{ l, t }];
  });
  const best = found.sort((a, b) => Number(b.t.sure) - Number(a.t.sure) || b.t.voices.length - a.t.voices.length)[0];
  if (best === undefined) return undefined;
  return {
    name: calledAfter(rec.originalFilename),
    voices: best.t.voices,
    sure: best.t.sure,
    from: { head: best.l.head, columns: best.t.columns, source: rec.sourceId, digest: rec.digestSha256 },
    file: rec.originalFilename,
  };
}
export async function fromSource(c: Where, id: string, today: string): Promise<Brought | undefined> {
  const rec = await sources(c).get(id);
  if (!rec.ok) return undefined;
  if (LIST_FILES.has(rec.value.extension)) {
    const l = await fromList(c, rec.value, today);
    if (l !== undefined || rec.value.extension !== '.csv') return l;
    // a table without anybody's words in it is no pile of lines
    if ((await listsIn(c, rec.value)).some((x) => x.head.length > 1)) return undefined;
  }
  const t = await textOf(c, id);
  // a file with one line for each is no table of anything
  const raw = t?.text ?? (rec.value.extension === '.csv' ? await plainLines(c, id) : undefined);
  if (raw === undefined) return undefined;
  const p = fromText(underTitle(raw, rec.value.originalFilename), today);
  return p === undefined
    ? undefined
    : { name: calledAfter(rec.value.originalFilename), voices: p.voices, sure: p.sure, from: { source: id, digest: rec.value.digestSha256 }, file: rec.value.originalFilename }; // prettier-ignore
}
/** A document begins with what it is called, and nobody said that. */
function underTitle(raw: string, file: string): string {
  const [first = '', ...rest] = raw.replace(/^\s+/, '').split('\n');
  const words = (s: string): string[] => wordsOf(s).map((w) => w.w.toLowerCase());
  const [t, name] = [words(first), new Set(words(calledAfter(file)))];
  const called = t.length > 0 && t.length <= 6 && !/[.!?:]\s*$/.test(first) && (t.every((w) => name.has(w)) || /\b(?:comments?|reviews?|feed ?back|survey|answers|responses|testimonials|visitors?['’]? book)\b/i.test(first)); // prettier-ignore
  return called ? rest.join('\n') : raw;
}
async function plainLines(c: Where, id: string): Promise<string | undefined> {
  const b = await sources(c).getContent(id);
  return b.ok ? new TextDecoder().decode(b.value) : undefined;
}
export function fromText(
  text: string,
  today: string,
): { readonly ask: string; readonly voices: readonly Voice[]; readonly sure: boolean } | undefined {
  const p = pastedPile(text, today);
  if (p !== undefined) return p;
  const v = voicesOf(text, today).filter((x) => wordsOf(x.text).length > 0);
  return v.length < 3 ? undefined : { ask: '', voices: v.map((x, i) => ({ id: `v${i + 1}`, text: x.text, ...(x.day !== undefined ? { day: x.day } : {}), ...(x.mark !== undefined ? { mark: x.mark } : {}), ...(x.who !== undefined ? { who: x.who } : {}) })), sure: false }; // prettier-ignore
}
/** Lists of the workspace somebody wrote into freely. */
export async function listsWithWords(c: Where, today: string): Promise<Brought[]> {
  const all = await sources(c).list();
  if (!all.ok) return [];
  const out: Brought[] = [];
  for (const rec of [...all.value]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .filter((r) => LIST_FILES.has(r.extension) && !/ by what it is about\.csv$/.test(r.originalFilename))
    .slice(0, 60)) {
    // the same file twice is one, and of several by one name the latest counts
    if (out.some((b) => b.from.digest === rec.digestSha256 || b.file === rec.originalFilename)) continue;
    const b = await fromList(c, rec, today).catch(() => undefined);
    if (b !== undefined) out.push(b);
  }
  return out;
}
