/** ADR 0174 — a tracker as an Excel file: every line with its stage, and everything that was said of each. */
import { excel, type SheetOut } from '@xo/list-work';
import { lineTitle } from '@xo/tracks';
import { rowsOfTrack, plain } from './list.js';
import type { KeptTrack } from './store.js';
import { dayOf, marksShown } from './view.js';

export function trackFile(r: KeptTrack, now = new Date()): { readonly name: string; readonly bytes: Buffer } {
  const t = rowsOfTrack(r, true);
  const list: SheetOut = { name: plain(r.track.name).slice(0, 28), head: [...t.head], rows: t.rows.map((x) => [...x]) };
  const today = dayOf(r, now);
  const said: SheetOut = {
    name: 'What was said',
    head: ['No', 'Line', 'When', 'Who', 'What', 'From', 'To', 'Words'],
    rows: r.lines.flatMap((l) =>
      [...marksShown(r.track, l, today)].reverse().map((m) => [
        String(l.no),
        lineTitle(r.track, l),
        m.at.slice(0, 16).replace('T', ' '),
        [m.by ?? l.from ?? '', m.via !== undefined ? `through ${m.via}` : ''].filter((x) => x !== '').join(', '),
        m.kind === 'made' ? 'added' : m.kind === 'stage' ? 'stage' : m.kind === 'field' ? (m.field ?? 'changed') : m.kind === 'word' ? 'their words' : m.kind === 'told' ? 'told them' : m.kind === 'still' ? 'still true' : m.kind === 'off' ? 'off the list' : 'note', // prettier-ignore
        m.from ?? '',
        m.to ?? '',
        m.text ?? '',
      ]),
    ),
  };
  return { name: `${plain(r.track.name)}.xlsx`, bytes: excel([list, said]) };
}
