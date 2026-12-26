/** ADR 0127 — finished documents as others are given them: whoever searches, an assistant that goes on with one, the morning's brief. */
import type { Place } from '@xo/made-from';
import { writeLike, groupingOf, figuresIn } from '@xo/made-from';
import { terms } from '../team-memory/lines.js';
import { fileOf, listFinished, outOfDate, piecesOf, standingsOf, wrongIn, type FinishedDoc, type Where } from './service.js';

const OF: Readonly<Record<string, string>> = {
  cell: '',
  sum: 'total ',
  average: 'average ',
  highest: 'highest ',
  lowest: 'lowest ',
  count: 'number of rows',
  kinds: 'number of different ',
  share: 'share of ',
  share_of_rows: 'share of the rows',
};
export const placeInWords = (p: Place): string =>
  p.kind === 'text'
    ? `“${p.sentence.slice(0, 160)}”`
    : `${OF[p.of]}${p.column}${p.where.map((w, i) => `${i === 0 ? ' where ' : ' and '}${w.column} is ${w.is}`).join('')}`.trim();

export interface Said {
  readonly piece: number;
  readonly text: string;
  /** What is not true any more in it, in words. */
  readonly doubt?: string;
}
/** What a document says, each paragraph or row with what is not true in it any more. */
export async function textOf(c: Where, d: FinishedDoc): Promise<{ readonly said: Said[]; readonly wrong: number }> {
  const { pieces } = piecesOf(d.extension, await fileOf(c, d), d.title);
  const usual = groupingOf(pieces.map((p) => p.text));
  const wrong = wrongIn(d, await standingsOf(c, d));
  return {
    wrong: wrong.length,
    said: pieces.map((p) => {
      const here = wrong.flatMap((s) => {
        const f = s.of.piece === p.id && s.now.is === 'wrong' ? figuresIn(p.text).find((x) => x.from === s.of.from) : undefined;
        return f === undefined || s.now.is !== 'wrong'
          ? []
          : [`“${f.raw}” is ${writeLike(f, s.now.n, usual)} now, by “${s.source.name}” of ${s.source.asOf.slice(0, 10)}`];
      });
      const cells = p.cells?.map((x) => p.text.slice(x.from, x.to).replace(/\s+/g, ' ').trim());
      return {
        piece: p.id,
        text: cells !== undefined ? `| ${cells.join(' | ')} |` : p.text.trim(),
        ...(here.length > 0 ? { doubt: here.join('; ') } : {}),
      };
    }),
  };
}
export interface FinishedPassage {
  readonly source: string;
  readonly asOf: string;
  readonly text: string;
}
/** The parts of finished documents that speak of what is asked. */
export async function finishedAbout(c: Where, question: string, limit: number): Promise<FinishedPassage[]> {
  const asked = [...new Set(terms(question))];
  const out: { p: FinishedPassage; n: number }[] = [];
  for (const d of (await listFinished(c)).filter((x) => x.waiting === undefined).slice(0, 200)) {
    const named = terms(d.title);
    const { said } = await textOf(c, d).catch(() => ({ said: [] as Said[] }));
    for (const s of said) {
      const has = new Set([...terms(s.text), ...named]);
      const n = asked.filter((t) => has.has(t)).length;
      if (n === 0 || !asked.some((t) => terms(s.text).includes(t))) continue;
      out.push({
        n,
        p: {
          source: `${d.title}, a finished document${d.ofItsDay !== undefined ? ', a record of its day' : ''}`,
          asOf: d.versions.at(-1)!.at,
          text: s.doubt !== undefined ? `${s.text}\nIN DOUBT: ${s.doubt}` : s.text,
        },
      });
    }
  }
  return out
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.p);
}
/** For whoever looks after documents: the ones with figures that are not true any more, and those an assistant handed over. */
export async function finishedFor(
  c: Where,
): Promise<{ readonly wrong: { title: string; docId: string; figures: number }[]; readonly waiting: number }> {
  return {
    wrong: (await outOfDate(c)).map((x) => ({ title: x.doc.title, docId: x.doc.docId, figures: x.wrong })),
    waiting: (await listFinished(c)).filter((d) => d.waiting !== undefined).length,
  };
}
