/**
 * What somebody typed or pasted, as it stands. A long one shows how it begins: the answer to it is what one came for. A table that was pasted out of another
 * chat is shown as a table, and not as the bars and dashes it travels in.
 */
import { useState } from 'react';

type Piece = { readonly text: string } | { readonly rows: readonly (readonly string[])[] };
const cells = (l: string): string[] =>
  l
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((x) => x.replace(/\*\*|__/g, '').trim());
export function piecesOf(text: string): readonly Piece[] {
  const out: Piece[] = [];
  let words: string[] = [];
  let rows: string[] = [];
  const bars = (l: string | undefined) => l !== undefined && /^\s*\|.*\|\s*$/.test(l);
  const line = (l: string | undefined) => bars(l) && /^[\s|:-]+$/.test(l!) && l!.includes('--');
  const put = () => {
    const t = words.join('\n').trim();
    if (t !== '') out.push({ text: t });
    words = [];
  };
  const all = text.split('\n');
  for (let i = 0; i < all.length; i += 1) {
    if (bars(all[i]) && line(all[i + 1])) {
      rows = [all[i]!];
      i += 2;
      while (bars(all[i])) rows.push(all[i++]!);
      i -= 1;
      put();
      out.push({ rows: rows.map(cells) });
    } else words.push(all[i]!);
  }
  put();
  return out;
}
export function Typed(props: { text: string }) {
  const [all, setAll] = useState(false);
  const pieces = piecesOf(props.text);
  const words = pieces.flatMap((p) => ('text' in p ? [p.text] : [])).join('\n');
  const long =
    words.length > 700 || words.split('\n').length > 9 || pieces.some((p) => 'rows' in p && (p.rows.length > 5 || p.rows[0]!.length > 4));
  const plain = pieces.length === 1 && 'text' in pieces[0]!;
  const shown = plain ? (
    <p>{props.text}</p>
  ) : (
    pieces.map((p, i) =>
      'text' in p ? <p key={i}>{p.text.replace(/\*\*|__/g, '')}</p> : <Pasted key={i} rows={p.rows} all={all || !long} />,
    )
  );
  if (!long) return plain ? shown : <div className="chat-pieces">{shown}</div>;
  return (
    <div className="chat-long" data-all={all}>
      {plain ? shown : <div className="chat-pieces">{shown}</div>}
      <button type="button" className="chat-link" aria-expanded={all} onClick={() => setAll((x) => !x)}>
        {all ? 'Show less' : 'Show all of it'}
      </button>
    </div>
  );
}
function Pasted(props: { rows: readonly (readonly string[])[]; all: boolean }) {
  const [head = [], ...body] = props.rows;
  const [wide, high] = props.all ? [head.length, body.length] : [3, 4];
  const left = [
    ...(body.length > high ? [`${body.length - high} more ${body.length - high === 1 ? 'row' : 'rows'}`] : []),
    ...(head.length > wide ? [`${head.length - wide} more ${head.length - wide === 1 ? 'column' : 'columns'}`] : []),
  ];
  return (
    <div className="chat-table">
      <table>
        <thead>
          <tr>
            {head.slice(0, wide).map((x, i) => (
              <th key={i} scope="col">
                {x}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.slice(0, high).map((r, i) => (
            <tr key={i}>
              {head.slice(0, wide).map((_, j) => (
                <td key={j}>{r[j] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {left.length > 0 ? <small>{left.join(', ')}</small> : null}
    </div>
  );
}
