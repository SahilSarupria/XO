import { useCallback, useEffect, useRef, type RefObject } from 'react';

/**
 * Home's two places, the chat (the greeting and the box) and the dashboard under it, are reached by one snapped move each way, like
 * paging between reels: one scroll down from the chat glides to the top of the dashboard; inside the dashboard the page scrolls as
 * usual; scrolling up stops at the dashboard's top, and one more scroll up glides back to the chat. Wheel, trackpad, touch and the
 * keyboard all do the same. A glide cannot be interrupted by the trackpad's own momentum, and a box that scrolls by itself (a long
 * message being typed) keeps its scroll.
 */
const GLIDE_MS = 560;
/** How long after a glide, or after stopping at the dashboard's top, a key or touch is taken as part of the same move. */
const SETTLE_MS = 300;
/**
 * ADR 0095: a wheel gesture ends when its events stop. A trackpad's momentum keeps sending events for a second or more after the
 * fingers lift, longer than any fixed settle time: those events used to arrive after SETTLE_MS and start a second move (a glide to the
 * dashboard, then straight back to the chat). Events closer together than this are one gesture; the first one moves, the rest rest.
 */
const GESTURE_GAP_MS = 140;

/** Fast away, soft landing: the curve of a page settling into place. */
const ease = (t: number) => 1 - Math.pow(1 - t, 4);

export function useHomeSnap(opts: {
  readonly enabled: boolean;
  readonly dash: RefObject<HTMLElement | null>;
  /** Height of what sticks to the top of the page once the chat is out of view. */
  readonly topOffset: number;
}): { readonly toDash: () => void; readonly toChat: () => void } {
  const anim = useRef<number | undefined>(undefined);
  const busyUntil = useRef(0);
  /** The wheel gesture that already moved the page, and when its last event came (ADR 0095). */
  const gesture = useRef({ moved: false, lastAt: -Infinity });
  const { enabled, dash, topOffset } = opts;

  const dashTop = useCallback(() => {
    const el = dash.current;
    if (el === null) return undefined;
    return Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY - topOffset));
  }, [dash, topOffset]);

  const glide = useCallback((to: number) => {
    if (anim.current !== undefined) cancelAnimationFrame(anim.current);
    const from = window.scrollY;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    if (reduce || Math.abs(to - from) < 2) {
      window.scrollTo(0, to);
      busyUntil.current = performance.now() + SETTLE_MS;
      return;
    }
    const start = performance.now();
    busyUntil.current = start + GLIDE_MS + SETTLE_MS;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / GLIDE_MS);
      window.scrollTo(0, Math.round(from + (to - from) * ease(t)));
      if (t < 1) anim.current = requestAnimationFrame(step);
      else anim.current = undefined;
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  const toDash = useCallback(() => {
    const top = dashTop();
    if (top !== undefined) glide(top);
  }, [dashTop, glide]);
  const toChat = useCallback(() => glide(0), [glide]);

  useEffect(() => {
    if (!enabled) return;
    /** An element under the pointer that scrolls by itself in this direction keeps the gesture. */
    const ownScroll = (target: EventTarget | null, down: boolean) => {
      for (let el = target instanceof Element ? target : null; el !== null && el !== document.body; el = el.parentElement) {
        const s = getComputedStyle(el);
        if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight + 1) continue;
        if (down ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
      }
      return false;
    };
    /** What a move in this direction should do: glide, stop at the dashboard's top, or nothing (scroll as usual). */
    const decide = (down: boolean, delta: number): 'toDash' | 'toChat' | 'holdAtDash' | undefined => {
      const top = dashTop();
      if (top === undefined || top < 8) return undefined;
      const y = window.scrollY;
      if (down) return y < top - 2 ? 'toDash' : undefined;
      if (y <= top + 2) return y > 2 ? 'toChat' : undefined;
      // scrolling up inside the dashboard: a move that would cross its top stops there first
      return y - Math.abs(delta) < top ? 'holdAtDash' : undefined;
    };
    const act = (d: 'toDash' | 'toChat' | 'holdAtDash') => {
      if (d === 'toDash') toDash();
      else if (d === 'toChat') toChat();
      else {
        const top = dashTop();
        if (top !== undefined) glide(top);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      const now = performance.now();
      const g = gesture.current;
      const sameGesture = now - g.lastAt < GESTURE_GAP_MS;
      g.lastAt = now;
      if (!sameGesture) g.moved = false;
      const down = e.deltaY > 0;
      if (ownScroll(e.target, down)) return;
      if (now < busyUntil.current || g.moved) {
        // the rest of the gesture (trackpad momentum) is absorbed: the page rests where the glide landed
        e.preventDefault();
        return;
      }
      const d = decide(down, e.deltaY);
      if (d === undefined) return;
      e.preventDefault();
      g.moved = true;
      act(d);
    };

    let touchY: number | undefined;
    let touchDecided = false;
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY;
      touchDecided = false;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (touchY === undefined) return;
      const y = e.touches[0]?.clientY ?? touchY;
      const dy = touchY - y; // > 0: the finger moved up, so the page moves down
      if (Math.abs(dy) < 6) return;
      const down = dy > 0;
      if (ownScroll(e.target, down)) return;
      const d = decide(down, dy);
      if (d === undefined && performance.now() >= busyUntil.current) return;
      if (e.cancelable) e.preventDefault();
      if (!touchDecided && Math.abs(dy) > 28 && d !== undefined && performance.now() >= busyUntil.current) {
        touchDecided = true;
        act(d);
      }
    };
    const onTouchEnd = () => {
      touchY = undefined;
    };

    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t !== null && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      const down = e.key === 'PageDown' || e.key === 'ArrowDown' || (e.key === ' ' && !e.shiftKey);
      const up = e.key === 'PageUp' || e.key === 'ArrowUp' || (e.key === ' ' && e.shiftKey);
      if (!down && !up) return;
      const d = decide(down, e.key.startsWith('Arrow') ? 40 : window.innerHeight * 0.8);
      if (d === undefined) return;
      e.preventDefault();
      act(d);
    };

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('touchstart', onTouchStart, { passive: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('keydown', onKey);
      if (anim.current !== undefined) cancelAnimationFrame(anim.current);
    };
  }, [enabled, dashTop, glide, toDash, toChat]);

  return { toDash, toChat };
}
