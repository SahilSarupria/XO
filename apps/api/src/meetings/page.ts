/**
 * ADR 0166 — the page where somebody sees what they said they would do, and says that it is done, needs longer or is stuck: no account and no script. It shows
 * what was decided, and nothing of what anybody else has to do.
 */
import { carried } from '@xo/agreed';
import { dayNo, dayWords, isoOf, plural } from '@xo/roads';
import { ringSvg } from '../gather/page.js';
import { CSS as STEPS, type PageOut } from '../roads/page.js';
import { decidedLast, mineOf } from './letters.js';
import type { KeptMeeting } from './store.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const long = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const CSS = `${STEPS}
.st form.three{grid-template-columns:1fr 1fr}.st form.three button:first-of-type{grid-column:1/-1}
.dec{margin:1.8rem 0 0;padding:1rem;border-radius:14px;background:var(--card);border:1.5px solid var(--line)}
.dec h2{font-size:1rem;margin:0 0 .5rem;color:var(--soft);font-weight:600}.dec ul{margin:0;padding:0;list-style:none;display:grid;gap:.5rem}
.dec li{padding-left:1.6rem;position:relative;overflow-wrap:anywhere}.dec li::before{content:"";position:absolute;left:.1rem;top:.35em;width:.8rem;height:.8rem;border-radius:50%;background:var(--act)}`;
const top = (sender: string, r: KeptMeeting, who: string): string => {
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
export function agreedPage(r: KeptMeeting, who: string, sender: string, today: string, problem?: string): PageOut {
  const mine = mineOf(r, who);
  const open = mine.filter((s) => s.done === undefined).sort((a, b) => (a.by ?? '9').localeCompare(b.by ?? '9'));
  const done = mine.filter((s) => s.done !== undefined);
  const decided = decidedLast(r);
  const body = [
    top(sender, r, who),
    `<h1>${open.length === 0 ? 'Nothing is open for you' : 'What you said you would do'}</h1>`,
    `<p class="day"><b>${esc(r.name)}</b>, ${esc(long(r.sessions.at(-1)!.day))}${r.next !== undefined && r.next >= today ? ` · next time ${esc(long(r.next))}` : ''}</p>`,
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    open.length === 0
      ? '<p class="hint">Thank you. If something is not done after all, say so below.</p>'
      : `<ul class="st">${open
          .map((s) => {
            const n = carried(s, r.sessions);
            return `<li><h2>${esc(s.text)}</h2>${s.about !== undefined ? `<p class="note">${esc(s.about)}</p>` : ''}${s.by !== undefined ? `<p class="when${s.by <= today ? ' now' : ''}">${esc(near(s.by, today))}</p>` : s.byWords !== undefined ? `<p class="when">${esc(s.byWords)}</p>` : ''}${
              n >= 2 ? `<p class="note">Open since ${plural(n, 'meeting')}.</p>` : ''
            }${s.stuck !== undefined ? '<p class="said">You said: stuck</p>' : ''}<form class="three" method="post" action="?"><input type="hidden" name="s" value="${s.id}"><button name="do" value="done" aria-label="Done: ${esc(s.text)}">Done</button><button class="quiet" name="do" value="longer" aria-label="Needs longer: ${esc(s.text)}">Needs longer</button><button class="quiet" name="do" value="stuck" aria-label="Stuck: ${esc(s.text)}">Stuck</button></form></li>`;
          })
          .join('')}</ul>`,
    done.length > 0
      ? `<ul class="had">${done
          .map(
            (s) =>
              `<li><span>✓ ${esc(s.text)}</span><form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><button name="do" value="undone" aria-label="Not done after all: ${esc(s.text)}">Not done</button></form></li>`,
          )
          .join('')}</ul>`
      : '',
    decided.length > 0
      ? `<section class="dec"><h2>What was decided</h2><ul>${decided.map((d) => `<li>${esc(d)}</li>`).join('')}</ul></section>`
      : '',
    foot(sender),
  ].join('');
  return { title: `${r.name}: what you said you would do`, body, css: CSS };
}
/** Until when, then? The next working days as buttons, and any other day by hand. */
export function untilPage(r: KeptMeeting, who: string, id: string, sender: string, today: string, problem?: string): PageOut {
  const s = r.items.find((x) => x.id === id)!;
  const from = s.by === undefined || s.by < today ? today : s.by;
  const days = [1, 2, 3, 5, 10].map((n) => {
    let d = dayNo(from);
    for (let i = 0; i < n;) {
      d++;
      if (![0, 6].includes((((d + 4) % 7) + 7) % 7)) i++;
    }
    return { n, d: isoOf(d) };
  });
  const body = [
    top(sender, r, who),
    `<p class="of">${esc(s.text)}</p><h1>When will it be done?</h1>`,
    s.by !== undefined ? `<p class="hint">It was meant for ${esc(long(s.by))}.</p>` : '',
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="until"><div class="days">${days
      .map(
        (o) =>
          `<button name="on" value="${o.d}">${esc(dayWords(o.d))}<small>${plural(o.n, 'working day')} ${s.by !== undefined && s.by >= today ? 'later' : 'from now'}</small></button>`,
      )
      .join('')}</div></form>`,
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="until"><label class="or" for="on">Or another day</label><input type="date" id="on" name="on" min="${today}" max="${isoOf(dayNo(today) + 730)}" required><button class="go">Say this day</button></form>`,
    '<div class="else"><a href="?">Back</a></div>',
    foot(sender),
  ].join('');
  return { title: `${r.name}: until when`, body, css: CSS };
}
export function whyPage(r: KeptMeeting, who: string, id: string, sender: string, problem?: string): PageOut {
  const s = r.items.find((x) => x.id === id)!;
  const body = [
    top(sender, r, who),
    `<p class="of">${esc(s.text)}</p><h1>What is in the way?</h1>`,
    '<p class="hint">A few words are enough. Whoever keeps the notes sees them at once.</p>',
    problem !== undefined ? `<p class="box" role="alert">${esc(problem)}</p>` : '',
    `<form method="post" action="?"><input type="hidden" name="s" value="${s.id}"><input type="hidden" name="do" value="why"><textarea name="why" maxlength="200" aria-label="What is in the way" required></textarea><button class="go">Send</button></form>`,
    '<div class="else"><a href="?">Back</a></div>',
    foot(sender),
  ].join('');
  return { title: `${r.name}: stuck`, body, css: CSS };
}
