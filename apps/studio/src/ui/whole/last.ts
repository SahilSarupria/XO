import { useEffect, useState } from 'react';

/** Every card of one plan in a conversation; the last of them is the plan, the others say what was done to it then. */
interface Shown {
  readonly el: HTMLElement;
  readonly look: () => void;
}
const cards = new Map<string, Set<Shown>>();
export function useLast(id: string): { readonly ref: (el: HTMLElement | null) => void; readonly last: boolean } {
  const [last, setLast] = useState(true);
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const log = el?.closest('.chat-log');
    if (el === null || log === null || log === undefined) return;
    const all = cards.get(id) ?? new Set<Shown>();
    cards.set(id, all);
    const me: Shown = {
      el,
      look: () =>
        setLast(
          ![...all].some(
            (x) => x !== me && log.contains(x.el) && (el.compareDocumentPosition(x.el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
          ),
        ),
    };
    all.add(me);
    for (const x of all) x.look();
    return () => {
      all.delete(me);
      for (const x of all) x.look();
    };
  }, [id, el]);
  return { ref: setEl, last };
}
