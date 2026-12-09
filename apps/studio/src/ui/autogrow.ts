import { useLayoutEffect, type RefObject } from 'react';

/**
 * A text box that grows with what is typed, up to `maxPx`, then scrolls inside itself (the scroll bar is hidden by the `autogrow`
 * class; the wheel, the keyboard and the caret still scroll it). Like a chat box: no scroll bar while it still has room to grow.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxPx = 220): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) return;
    el.style.height = 'auto';
    const full = el.scrollHeight;
    el.style.height = `${Math.min(full, maxPx)}px`;
    el.style.overflowY = full > maxPx ? 'auto' : 'hidden';
    // keep the caret in view once it scrolls
    if (full > maxPx && document.activeElement === el && el.selectionEnd === value.length) el.scrollTop = el.scrollHeight;
  }, [ref, value, maxPx]);
}
