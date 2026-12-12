/**
 * ADR 0095 §WS2C — Home's move between the chat and the dashboard keeps its logic (one move each way, the dashboard scrolls as
 * usual, a stop at its top) without the glitches: a trackpad's momentum is one gesture however long it lasts, and the top bar's
 * appearing does not move the page.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHomeSnap } from '../../src/ui/home/snap';

const DASH_TOP = 900;
let clock = 0;
let moves: number[] = [];

function Page() {
  const dash = useRef<HTMLElement | null>(null);
  useHomeSnap({ enabled: true, dash, topOffset: 56 });
  return (
    <main>
      <section
        ref={(el) => {
          dash.current = el;
          if (el !== null) el.getBoundingClientRect = () => ({ top: DASH_TOP + 56 - window.scrollY }) as DOMRect;
        }}
      />
    </main>
  );
}

/** One wheel event `ms` after the previous; true when the page took it (prevented the browser's own scroll). */
function wheel(deltaY: number, ms: number): boolean {
  clock += ms;
  const e = new WheelEvent('wheel', { deltaY, cancelable: true, bubbles: true });
  document.querySelector('main')!.dispatchEvent(e);
  return e.defaultPrevented;
}

beforeEach(() => {
  clock = 1000;
  moves = [];
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  // reduced motion: a glide lands at once, so where it lands is what is tested
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q })) as unknown as typeof window.matchMedia;
  Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });
  window.scrollTo = ((_x: number, y: number) => {
    (window as { scrollY: number }).scrollY = y;
    moves.push(y);
  }) as typeof window.scrollTo;
});
afterEach(() => vi.restoreAllMocks());

describe('Home: chat ↔ dashboard', () => {
  it('one gesture down glides to the dashboard once, however long the trackpad momentum lasts', () => {
    render(<Page />);
    expect(wheel(30, 0)).toBe(true);
    expect(moves).toEqual([DASH_TOP]);
    // 1.5 s of momentum, an event every 16 ms: absorbed, never a second move (it used to restart after 300 ms)
    for (let t = 0; t < 1500; t += 16) expect(wheel(8, 16)).toBe(true);
    expect(moves).toEqual([DASH_TOP]);
  });

  it('inside the dashboard the page scrolls as usual; scrolling up stops at its top, then one more gesture goes back', () => {
    render(<Page />);
    wheel(30, 0);
    clock += 500; // the gesture ended
    (window as { scrollY: number }).scrollY = DASH_TOP + 600; // read further down the dashboard
    expect(wheel(40, 0)).toBe(false); // the browser scrolls it
    expect(wheel(-40, 500)).toBe(false); // up, still well inside
    // up across the dashboard's top: stops there, and the same gesture's momentum does not carry on to the chat
    (window as { scrollY: number }).scrollY = DASH_TOP + 20;
    expect(wheel(-60, 500)).toBe(true);
    expect(moves.at(-1)).toBe(DASH_TOP);
    for (let t = 0; t < 1200; t += 16) wheel(-10, 16);
    expect(moves.at(-1)).toBe(DASH_TOP);
    // a new gesture after a pause goes back to the chat
    expect(wheel(-30, 400)).toBe(true);
    expect(moves.at(-1)).toBe(0);
  });

  it('the top bar hangs from an anchor of no height, so showing it never moves the page', () => {
    const css = readFileSync(join(__dirname, '../../src/styles/home.css'), 'utf8');
    const rule = (sel: string) => new RegExp(`${sel.replace('.', '\\.')} \\{([^}]*)\\}`).exec(css)?.[1] ?? '';
    expect(rule('.hm-top-anchor')).toMatch(/position: sticky/);
    expect(rule('.hm-top-anchor')).toMatch(/height: 0/);
    expect(rule('.hm-top')).toMatch(/position: absolute/);
  });
});
