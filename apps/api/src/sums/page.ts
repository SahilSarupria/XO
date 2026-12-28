/**
 * ADR 0163 — the page customers see: a few numbers to set, and what that would cost, with a way to ask for it. No account and no script. What stands on it is the
 * answer and nothing else: not how it is worked out, not what it costs the business, and that it is an estimate a person confirms.
 */
import { lineOf, lineWords, quantityOf, quantityWords, rangeOf, worked, type Quantity, type Sum } from '@xo/reckoning';
import type { PageOut } from '../roads/page.js';
import type { Asked, PricePage } from './store.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const CSS = `
label.n{display:block;font-weight:600;margin:0 0 .35rem;overflow-wrap:anywhere}.fld{margin:0 0 1.1rem}.fld small{display:block;color:var(--soft);margin:.35rem 0 0}
.in{position:relative}.in span{position:absolute;right:.9rem;top:50%;transform:translateY(-50%);color:var(--soft);pointer-events:none}
input[type=number]{font:inherit;font-size:1.35rem;font-weight:600;color:var(--ink);background:var(--card);width:100%;padding:.8rem .9rem;border:1.5px solid var(--line);border-radius:12px;-webkit-appearance:none;appearance:textfield;font-variant-numeric:tabular-nums}
.out{background:var(--card);border:1.5px solid var(--act);border-radius:16px;padding:1.2rem 1.1rem;margin:1.4rem 0 1.6rem;text-align:center}
.out b{display:block;font-size:2.3rem;line-height:1.15;letter-spacing:-.02em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.out p{margin:.4rem 0 0;color:var(--soft)}
h2{font-size:1.2rem;margin:0 0 .9rem}.bad{color:var(--warm)!important}textarea{min-height:5.5rem}`;
const top = (sender: string): string => `<div class="top"><div><b>${esc(sender)}</b></div></div>`;

export interface Field {
  readonly ask: Asked;
  readonly q: Quantity;
  readonly label: string;
  readonly low: number;
  readonly high: number;
}
export const fieldsOf = (s: Sum, p: Pick<PricePage, 'asks'>): Field[] =>
  p.asks.flatMap((ask) => {
    const q = quantityOf(s, ask.id);
    if (q === undefined) return [];
    return [{ ask, q, label: ask.label ?? q.name, low: ask.low ?? 0, high: ask.high ?? rangeOf(q, q.value ?? 0).high }];
  });
const plainNumber = (n: number): string => n.toLocaleString('en-GB', { maximumFractionDigits: 4 });
export interface Given {
  readonly values: Readonly<Record<string, number>>;
  readonly wrong: Readonly<Record<string, string>>;
  /** Something was given at all. */
  readonly some: boolean;
}
/** What was put in: each number within what may be set, in whole ones where there are only whole ones. */
export function givenOf(form: URLSearchParams, fields: readonly Field[]): Given {
  const values: Record<string, number> = {};
  const wrong: Record<string, string> = {};
  let some = false;
  for (const f of fields) {
    const raw = (form.get(`v_${f.ask.id}`) ?? '')
      .trim()
      .replace(/\s/g, '')
      .replace(/,(?=\d{3}(?:\D|$))/g, '')
      .replace(',', '.');
    if (form.has(`v_${f.ask.id}`)) some = true;
    if (raw === '') {
      wrong[f.ask.id] = 'Put in a number.';
      continue;
    }
    const n = Number(raw);
    if (!Number.isFinite(n)) wrong[f.ask.id] = 'Put in a number.';
    else if (n < f.low || n > f.high)
      wrong[f.ask.id] = `From ${plainNumber(f.low)} to ${plainNumber(f.high)}. For anything else, write to us.`;
    else if (f.q.whole === true && !Number.isInteger(n)) wrong[f.ask.id] = 'Only whole ones.';
    else values[f.ask.id] = n;
  }
  return { values, wrong, some };
}
/** What it would cost by that, and what was set, in words. */
export function estimate(
  s: Sum,
  fields: readonly Field[],
  values: Readonly<Record<string, number>>,
): { readonly words: string; readonly set: readonly { readonly label: string; readonly words: string }[] } | undefined {
  const next: Sum = { ...s, quantities: s.quantities.map((x) => (values[x.id] !== undefined ? { ...x, value: values[x.id]! } : x)) };
  const w = worked(next);
  const l = lineOf(next, next.answer);
  const v = w.values.get(next.answer);
  if (l === undefined || v === undefined || v < 0) return undefined;
  return {
    words: lineWords(l, v, next.currency),
    set: fields.map((f) => ({ label: f.label, words: quantityWords(quantityOf(next, f.ask.id)!, next.currency) })),
  };
}
const unitWords = (q: Quantity, currency: string | undefined): string =>
  q.kind === 'percent' ? '%' : q.kind === 'money' ? (currency ?? '') : (q.unit ?? '');
function field(f: Field, value: string, problem: string | undefined, currency: string | undefined): string {
  const id = `v_${f.ask.id}`;
  const unit = unitWords(f.q, currency);
  const same = unit !== '' && f.label.toLowerCase().includes(unit.toLowerCase());
  return `<div class="fld"><label class="n" for="${id}">${esc(f.label)}</label><div class="in"><input type="number" inputmode="decimal" id="${id}" name="${id}" min="${f.low}" max="${f.high}" step="${f.q.whole === true ? 1 : 'any'}" value="${esc(value)}" required${problem !== undefined ? ` aria-invalid="true" aria-describedby="${id}_p"` : ''}>${unit !== '' && !same ? `<span aria-hidden="true">${esc(unit)}</span>` : ''}</div>${problem !== undefined ? `<small class="bad" id="${id}_p" role="alert">${esc(problem)}</small>` : ''}</div>`;
}
export interface Shown {
  readonly given?: Given;
  readonly out?: { readonly words: string };
  readonly name?: string;
  readonly contact?: string;
  readonly note?: string;
  readonly problem?: string;
}
export function pricePage(s: Sum, p: PricePage, sender: string, o: Shown = {}): PageOut {
  const fields = fieldsOf(s, p);
  const body = [
    top(sender),
    `<h1>${esc(p.title)}</h1>`,
    p.note !== undefined ? `<p class="hint">${esc(p.note)}</p>` : '',
    '<form method="get" action="?">',
    ...fields.map((f) =>
      field(
        f,
        o.given === undefined ? (f.q.value === undefined ? '' : String(f.q.value)) : String(o.given.values[f.ask.id] ?? ''),
        o.given?.some === true ? o.given.wrong[f.ask.id] : undefined,
        s.currency,
      ),
    ),
    `<button class="${o.out === undefined ? 'go' : 'quiet'}">${o.out === undefined ? 'What would that cost?' : 'Work it out again'}</button></form>`,
    o.out !== undefined
      ? `<div class="out" role="status"><b>${esc(o.out.words)}</b><p>An estimate, by what you put in. ${esc(sender)} confirms the price.</p></div><h2>Ask for it</h2>${o.problem !== undefined ? `<p class="box" role="alert">${esc(o.problem)}</p>` : ''}<form method="post" action="?">${fields.map((f) => `<input type="hidden" name="v_${f.ask.id}" value="${esc(String(o.given!.values[f.ask.id] ?? ''))}">`).join('')}<div class="fld"><label class="n" for="name">Your name</label><input type="text" id="name" name="name" maxlength="80" autocomplete="name" value="${esc(o.name ?? '')}" required></div><div class="fld"><label class="n" for="contact">Your email or phone number</label><input type="text" id="contact" name="contact" maxlength="120" autocomplete="email" value="${esc(o.contact ?? '')}" required></div><div class="fld"><label class="n" for="note">Anything else? (if you like)</label><textarea id="note" name="note" maxlength="500">${esc(o.note ?? '')}</textarea></div><div class="hp" aria-hidden="true"><label for="website">Leave this empty</label><input type="text" id="website" name="website" tabindex="-1" autocomplete="off"></div><button class="go">Ask ${esc(sender)}</button></form>`
      : '',
    `<footer>Only ${esc(sender)} sees what you write here. Nothing is ordered with it.</footer>`,
  ].join('');
  return { title: `${p.title}: ${sender}`, body, css: CSS };
}
export function askedPage(p: PricePage, sender: string): PageOut {
  return {
    title: `Thank you: ${sender}`,
    body: `${top(sender)}<h1>Thank you</h1><p class="hint">${esc(sender)} has your question about ${esc(p.title.charAt(0).toLowerCase() + p.title.slice(1))} and gets back to you. Nothing is ordered with it.</p><p><a href="?">Work out another one</a></p>`,
    css: CSS,
  };
}
