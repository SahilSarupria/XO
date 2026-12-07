import { useLayoutEffect, useRef, type RefObject } from 'react';

/** How long the panel's open and close animations run. The stylesheet uses the same number. */
export const DOCK_MS = 260;

/**
 * The closed-chat to open-chat movement. The composer is one element throughout: after every render this remembers where it
 * is, and when `open` changes it plays it from where it was (a layout animation that measures the old and new boxes), so it
 * glides between the middle of the page and the bottom of the screen. Closing runs the same movement backwards. The slot it
 * sits in keeps its height while the composer is away, so nothing below it jumps.
 */
export function useDockFlip(form: RefObject<HTMLElement | null>, slot: RefObject<HTMLElement | null>, open: boolean): void {
  const slotHeight = useRef(0);
  const lastRect = useRef<DOMRect | undefined>(undefined);
  useLayoutEffect(() => {
    const el = form.current;
    const holder = slot.current;
    if (el === null || holder === null) return;
    if (!open) {
      holder.style.minHeight = '';
      slotHeight.current = holder.offsetHeight;
    } else holder.style.minHeight = `${slotHeight.current}px`;
    const next = el.getBoundingClientRect();
    const prev = lastRect.current;
    lastRect.current = next;
    if (prev === undefined || typeof el.animate !== 'function') return;
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(prev.width - next.width) < 1) return;
    el.animate(
      [
        { transformOrigin: 'top left', transform: `translate(${dx}px, ${dy}px) scale(${prev.width / next.width}, 1)` },
        { transformOrigin: 'top left', transform: 'none' },
      ],
      { duration: DOCK_MS * 1.4, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
    );
  }, [open]);
}
