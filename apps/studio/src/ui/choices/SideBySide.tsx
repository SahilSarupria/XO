/** Everything that is known, as a table: for whoever wants to read it all, and for people, who are put in no order. */
import type { ChoiceWire } from '../../platform/wire-choices';
import { aspectName, slot, type Paint } from './Towers';

export function SideBySide(props: { r: ChoiceWire; paint: Paint; onSpot: (option: string, aspect: string) => void }) {
  const { r } = props;
  const rows = [...r.aspects].sort((a, b) => Number(b.counts > 0) - Number(a.counts > 0));
  return (
    <div className="ch-table" role="region" aria-label="Side by side" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <td />
            {r.options.map((o) => (
              <th key={o.id} scope="col" data-out={o.out !== undefined}>
                {o.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id} data-off={a.counts === 0}>
              <th scope="row">
                {r.people ? null : (
                  <i className="ch-swatch" data-c={a.counts > 0 ? (slot(props.paint, a.id) ?? 'x') : 0} aria-hidden="true" />
                )}
                {aspectName(a)}
              </th>
              {r.options.map((o) => {
                const c = o.cells[a.id];
                const words = a.id === 'cost' ? o.cost?.words : c?.words;
                return (
                  <td key={o.id} data-none={words === undefined}>
                    {c?.at !== undefined && a.id !== 'cost' ? (
                      <button
                        type="button"
                        aria-label={`Where ${o.name} says ${aspectName(a)}: ${words ?? ''}`}
                        onClick={() => props.onSpot(o.id, a.id)}
                      >
                        {words}
                      </button>
                    ) : (
                      (words ?? 'not said')
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
