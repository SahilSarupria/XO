/**
 * ADR 0154 — the page where somebody says how far they are: only their own steps, one tap for each, with no account and no script. It shows
 * nothing of anybody else, and says when others wait for a step without saying who.
 */
import { Calendar, dayNo, dayWords, isoOf, lookAt, plural, type Step } from '@xo/roads';
import { ringSvg } from '../gather/page.js';
import { mineOf } from './letters.js';
import type { KeptRoad } from './store.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const long = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
export const CSS = `
.day{margin:0 0 1.4rem;color:var(--soft)}.day b{color:var(--ink)}
.st{list-style:none;margin:0;padding:0;display:grid;gap:.9rem}
.st>li{background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:1rem}
.st h2{font-size:1.2rem;line-height:1.25;margin:0;overflow-wrap:anywhere}
.when{margin:.25rem 0 0;color:var(--soft)}.when.now{color:var(--warm);font-weight:600}
.note{margin:.5rem 0 0;color:var(--soft);font-size:.95rem;overflow-wrap:anywhere}
.said{margin:.7rem 0 0;display:flex;gap:.5rem;align-items:center;font-weight:600;color:var(--act)}
.st form{margin:.9rem 0 0;display:grid;grid-template-columns:1fr 1fr;gap:.6rem}
.st form button{min-height:3rem;padding:.7rem .6rem}
.st form button.wide{grid-column:1/-1}
.had{list-style:none;margin:1.4rem 0 0;padding:0}.had li{display:flex;gap:.8rem;align-items:center;justify-content:space-between;padding:.6rem 0;border-top:1px solid var(--line);color:var(--soft);overflow-wrap:anywhere}
.had form{margin:0;flex:none}.had button{width:auto;min-height:2.75rem;padding:.4rem .9rem;background:none;color:var(--act);border-color:transparent;font-weight:500}
.days{display:grid;grid-template-columns:repeat(auto-fit,minmax(8rem,1fr));gap:.6rem}
.days button{background:var(--card);color:var(--ink);border-color:var(--line)}.days small{display:block;font-weight:400;color:var(--soft)}
.or{margin:1.2rem 0 .5rem;color:var(--soft)}`;

const top = (sender: string, r: KeptRoad, who: string): string => {
  const mine = mineOf(r, who);
  const parts = mine.map((s): 0 | 1 => (s.done !== undefined ? 1 : 0));
  return `<div class="top">${ringSvg(parts, 40)}<div><b>${esc(sender)}</b><span>For ${esc(who)} · ${parts.filter((x) => x === 1).length} of ${mine.length} done</span></div></div>`;
};
const foot = (sender: string): string =>
  `<footer>Only ${esc(sender)} sees what you say here. Never write a password or bank details. You can come back with the same link at any time.</footer>`;
const near = (iso: string, today: string): string => {
  const n = dayNo(iso) - dayNo(today);
  return n < 0 ? `was due ${long(iso)}` : n === 0 ? 'today' : n === 1 ? 'tomorrow' : `by ${long(iso)}`;
};
const saidOf = (r: KeptRoad, s: Step, who: string): string => {
  const n = [...r.news].reverse().find((x) => x.step === s.id && x.who === who);
  if (n === undefined || s.done !== undefined) return '';
  const t =
    n.did === 'ok'
      ? 'You said: on track'
      : n.did === 'until'
        ? `You said: done ${long(n.until!)}`
        : n.did === 'stuck'
          ? 'You said: stuck'
          : '';
  return t === '' ? '' : `<p class="said">${esc(t)}</p>`;
};
export interface PageOut {
  readonly title: string;
  readonly body: string;
  readonly css: string;
}
/** All that is theirs, what comes first at the top. */
export function stepsPage(r: KeptRoad, who: string, sender: string, today: string, problem?: string): PageOut {
  const now = lookAt(r, today);
  const mine = mineOf(r, who);
  const open = mine.filter((s) => s.done === undefined).sort((a, b) => now.steps.get(a.id)!.to.localeCompare(now.steps.get(b.id)!.to));
  const done = mine.filter((s) => s.done !== undefined);
  const left = r.day === undefined ? undefined : dayNo(r.day) - dayNo(today);
  const waits = (s: Step) => r.steps.some((y) => y.off !== true && y.done === undefined && y.after.some((l) => l.on === s.id));
  const body = [
    top(sender, r, who),
    `<h1>${open.length === 0 ? 'Nothing is open for you' : 'How far are you?'}</h1>`,
    `<p class="day"><b>${esc(r.name)}</b>${r.day !== undefined ? `, ${esc(long(r.day))}${left! > 1 ? ` · ${plural(left!, 'day')} to go` : left === 1 ? ' · tomorrow' : left === 0 ? ' · today' : ''}` : ''}</p>`,
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    open.length === 0
      ? `<p class="hint">Thank you. If something is not done after all, say so below.</p>`
      : `<ul class="st">${open
          .map((s) => {
            const x = now.steps.get(s.id)!;
            const soon = x.to <= today;
            return `<li><h2>${esc(s.title)}</h2><p class="when${soon ? ' now' : ''}">${esc(s.hard === true || s.event === true ? long(x.from) : near(s.until === undefined && x.due ? (s.was?.to ?? x.to) : x.to, today))}</p>${
              waits(s) ? '<p class="note">Another step waits for this one.</p>' : ''
            }${
              s.notes !== undefined
                ? s.notes
                    .slice(0, 3)
                    .map((n) => `<p class="note">${esc(n)}</p>`)
                    .join('')
                : ''
            }${saidOf(r, s, who)}<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><button name="do" value="done" aria-label="Done: ${esc(s.title)}">Done</button><button class="quiet" name="do" value="ok" aria-label="On track: ${esc(s.title)}">On track</button><button class="quiet" name="do" value="longer" aria-label="Needs longer: ${esc(s.title)}">Needs longer</button><button class="quiet" name="do" value="stuck" aria-label="Stuck: ${esc(s.title)}">Stuck</button></form></li>`;
          })
          .join('')}</ul>`,
    done.length > 0
      ? `<ul class="had">${done
          .map(
            (s) =>
              `<li><span>✓ ${esc(s.title)}</span><form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><button name="do" value="undone" aria-label="Not done after all: ${esc(s.title)}">Not done</button></form></li>`,
          )
          .join('')}</ul>`
      : '',
    foot(sender),
  ].join('');
  return { title: `${r.name}: your steps`, body, css: CSS };
}
/** Until when, then? The next working days as buttons, and any other day by hand. */
export function longerPage(r: KeptRoad, who: string, s: Step, sender: string, today: string, problem?: string): PageOut {
  const c = new Calendar(r);
  const x = lookAt(r, today).steps.get(s.id)!;
  const from = x.to < today ? c.back(today) : x.to;
  const days = [1, 2, 3, 5, 10].map((n) => {
    let d = from;
    for (let i = 0; i < n; i++) d = c.after(d);
    return { n, d };
  });
  const body = [
    top(sender, r, who),
    `<p class="of">${esc(s.title)}</p><h1>When will it be done?</h1>`,
    `<p class="hint">It was meant for ${esc(long(x.due ? (s.was?.to ?? x.to) : x.to))}.</p>`,
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="until"><div class="days">${days
      .map((o) => `<button name="on" value="${o.d}">${esc(dayWords(o.d))}<small>${plural(o.n, 'working day')} later</small></button>`)
      .join('')}</div></form>`,
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="until"><label class="or" for="on">Or another day</label><input type="date" id="on" name="on" min="${today}" max="${isoOf(dayNo(today) + 730)}" required><button class="go">Say this day</button></form>`,
    '<div class="else"><a href="?">Back</a></div>',
    foot(sender),
  ].join('');
  return { title: `${r.name}: until when`, body, css: CSS };
}
export function stuckPage(r: KeptRoad, who: string, s: Step, sender: string, problem?: string): PageOut {
  const body = [
    top(sender, r, who),
    `<p class="of">${esc(s.title)}</p><h1>What is in the way?</h1>`,
    '<p class="hint">A few words are enough. Whoever keeps the plan sees them at once.</p>',
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="why"><textarea name="why" maxlength="200" aria-label="What is in the way" required></textarea><button class="go">Send</button></form>`,
    '<div class="else"><a href="?">Back</a></div>',
    foot(sender),
  ].join('');
  return { title: `${r.name}: stuck`, body, css: CSS };
}
