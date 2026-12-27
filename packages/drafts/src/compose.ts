/**
 * ADR 0137 — the page, written without a model from what is here: every figure, day and name out of the records, and a blank with sentences
 * to choose from where only a person knows. What is not known is never filled in, and what was left out is said.
 */
import type { Asked } from './ask.js';
import type { World } from './here.js';
import { Making, type Options } from './making.js';
import { message } from './message.js';
import { notice } from './notice.js';
import type { Page } from './page.js';
import { paper } from './paper.js';
import { steps } from './steps.js';
import { summary } from './summary.js';

/** The page for what was asked, or nothing where XO cannot write it from what is here. */
export function pageFor(a: Asked, w: World, o: Options = {}): Page | undefined {
  const m = new Making(a, w, o);
  return { message, paper, summary, steps, notice }[a.what](m);
}
