/**
 * ADR 0169 — the page a routine is gone through on: one step at a time, made for a thumb, with no account, no script and no cookie. It shows the steps and what
 * came of what was said before; it names nobody, and shows no day but the one that is being done.
 */
import { asksWords, clock, dayWords, limitWords, whenWords, withUnit, type Answer, type Step } from '@xo/routines';
import { plural } from '@xo/roads';
import { ringSvg } from '../gather/page.js';
import type { PageOut } from '../roads/page.js';
import { TELLS } from './tells.js';
import type { KeptRoutine, KeptRun, Matter } from './store.js';
import { answerShown, askedOf, type Clock, type Turn } from './view.js';

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const CSS = `
.part{margin:0 0 .3rem;color:var(--act);font-weight:600;overflow-wrap:anywhere}
.big{display:flex;align-items:center;justify-content:center;gap:.8rem;min-height:6.2rem;font-size:1.35rem;border-radius:22px;margin-top:1.4rem}
.with{display:flex;align-items:center;gap:.7rem}.with input{flex:1;min-width:0;font-size:1.7rem!important;font-weight:600;text-align:center}.with span{flex:none;font-size:1.3rem;color:var(--soft)}
.zone{display:block;width:100%;height:auto;margin:1.1rem 0 .2rem}
.zone .bar{fill:var(--line)}.zone .ok{fill:var(--act)}.zone .at{fill:var(--warm)}.zone text{font:600 11px system-ui,sans-serif;fill:var(--soft)}
.note{margin:.6rem 0 0;color:var(--soft);overflow-wrap:anywhere}
.came{margin:1.4rem 0 0;padding:0;list-style:none;display:grid;gap:.7rem}
.came li{background:var(--card);border:1.5px solid var(--line);border-radius:14px;padding:.8rem 1rem;overflow-wrap:anywhere}
.came small{display:block;color:var(--soft)}.came b{display:block;font-weight:600}.came p{margin:.45rem 0 0;padding:.5rem .8rem;border-radius:12px 12px 12px 3px;background:var(--bg)}
.lab{display:block;margin:1.2rem 0 .4rem;font-weight:600}
.two{display:grid;grid-template-columns:1fr 1fr;gap:.6rem;margin-top:.8rem}
.all{list-style:none;margin:1.2rem 0 0;padding:0;background:var(--card);border-radius:14px;border:1.5px solid var(--line)}
.all li+li{border-top:1px solid var(--line)}.all a{display:flex;gap:.8rem;align-items:center;padding:.8rem 1rem;color:var(--ink);text-decoration:none;min-height:3.2rem}
.all span{flex:1;min-width:0;overflow-wrap:anywhere}.all small{display:block;color:var(--soft)}.all svg{flex:none}
.all .dot{fill:none;stroke:var(--line);stroke-width:2}.all .on{fill:var(--act)}.all .no{fill:var(--line)}.all .odd{fill:var(--warm)}.all .m{fill:none;stroke:var(--card);stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}
.thumb{margin:1rem 0 0;color:var(--soft)}`;
const TICK =
  '<svg width="30" height="30" viewBox="0 0 30 30" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16l6 6 12-14"/></svg>';
export const link = (run: string, hand: string, more: Readonly<Record<string, string>> = {}): string =>
  `?${new URLSearchParams({ r: run, h: hand, ...more }).toString().replace(/&/g, '&amp;')}`;

export interface Of {
  readonly r: KeptRoutine;
  readonly sender: string;
  readonly now: Clock;
}
export interface At extends Of {
  readonly run: KeptRun;
  readonly steps: readonly Step[];
  readonly hand: string;
}
const top = (o: Of, x?: { readonly run: KeptRun; readonly steps: readonly Step[] }, at?: string, over = false): string => {
  const asked = x === undefined ? [] : askedOf(x.run, x.steps);
  const parts = asked.map((s): 0 | 1 | 2 => (x!.run.answers[s.id] !== undefined ? 1 : s.id === at ? 2 : 0));
  const done = parts.filter((p) => p === 1).length;
  const of = x?.run.for ?? (x === undefined || x.run.day === o.now.day ? '' : dayWords(x.run.day, o.now.day));
  return `<div class="top">${ringSvg(parts.length === 0 ? [over ? 1 : 0] : parts, 40, over)}<div><b>${esc(o.r.name)}</b><span>${esc([of !== '' ? `For ${of}` : o.sender, ...(x !== undefined ? [`${done} of ${asked.length}`] : [])].join(' · '))}</span></div></div>`;
};
const foot = (o: Of): string => `<footer>Only ${esc(o.sender)} sees what you say here. Never write a password or bank details.</footer>`;
const form = (inner: string, action = ''): string => `<form method="post" enctype="multipart/form-data" action="${action}">${inner}</form>`;

/** Where the figure should be, drawn: the part of the line that is right, and where it was read. */
export function zoneSvg(s: Pick<Step, 'min' | 'max' | 'unit'>, at?: number): string {
  if (s.min === undefined && s.max === undefined) return '';
  const known = [s.min, s.max].filter((x) => x !== undefined);
  const wide = known.length === 2 ? Math.abs(known[1]! - known[0]!) : 0;
  const size = Math.max(wide * 0.7, Math.abs(known[0]!) * (wide > 0 ? 0 : 0.8), wide > 0 ? 0 : 2, 1e-6);
  let [lo, hi] = [Math.min(...known) - size, Math.max(...known) + size];
  if (Math.min(...known) >= 0 && lo < 0) lo = 0;
  if (at !== undefined) [lo, hi] = [Math.min(lo, at - size * 0.25), Math.max(hi, at + size * 0.25)];
  const W = 320;
  const x = (v: number): number => Math.round((8 + ((v - lo) / (hi - lo)) * (W - 16)) * 10) / 10;
  const [a, b] = [s.min === undefined ? 8 : x(s.min), s.max === undefined ? W - 8 : x(s.max)];
  const mark = (v: number, say: string): string =>
    `<text x="${Math.min(W - 24, Math.max(24, x(v)))}" y="42" text-anchor="middle">${esc(say)}</text>`;
  const one = s.min !== undefined && s.min === s.max;
  return `<svg class="zone" viewBox="0 0 ${W} 48" role="img" aria-label="Should be ${esc(limitWords(s))}${at !== undefined ? `, was ${esc(withUnit(at, s.unit))}` : ''}"><rect class="bar" x="8" y="18" width="${W - 16}" height="9" rx="4.5"/><rect class="ok" x="${one ? a - 4 : a}" y="18" width="${one ? 8 : Math.max(4, b - a)}" height="9" rx="4.5"/>${
    s.min !== undefined ? mark(s.min, withUnit(s.min, s.unit)) : ''
  }${s.max !== undefined && !one ? mark(s.max, withUnit(s.max, s.unit)) : ''}${at !== undefined ? `<circle class="at" cx="${x(at)}" cy="22.5" r="8"/>` : ''}</svg>`;
}
const cameOf = (l: readonly Matter[], today: string, about = true): string =>
  l.length === 0
    ? ''
    : `<ul class="came" aria-label="What was said before">${l
        .map(
          (m) =>
            `<li>${about && m.about !== undefined ? `<small>${esc(m.about)}</small>` : ''}<b>${esc([m.shown, m.text].filter((x) => x !== undefined && x !== '').join('. '))}</b><small>${m.answer === undefined ? `Known since ${esc(dayWords(m.day, today))}` : `Said ${esc(dayWords(m.day, today))}`}</small>${m.answer !== undefined ? `<p>${esc(m.answer.text)}</p>` : ''}</li>`,
        )
        .join('')}</ul>`;
const near = (m: Matter, now: number, days: number): boolean => now - Date.parse(m.answer?.at ?? m.at) < days * 86_400_000;
/** What was answered of late, and what is known and still waits. */
export const recent = (r: KeptRoutine, now: Date, step?: string): readonly Matter[] =>
  [...r.matters]
    .reverse()
    .filter(
      (m) => m.settled === undefined && (step === undefined || m.step === step) && near(m, now.getTime(), m.answer !== undefined ? 10 : 45),
    )
    .slice(0, step === undefined ? 4 : 1);

export function startPage(
  o: Of,
  t: Turn,
  at: Date,
  x: { readonly run?: { readonly run: KeptRun; readonly steps: readonly Step[] }; readonly problem?: string } = {},
): PageOut {
  const own = x.run ?? (t.run !== undefined ? { run: t.run, steps: o.r.steps } : undefined);
  const asked =
    own === undefined ? (t.slot === undefined ? o.r.steps : askedOf({ day: t.slot.day }, o.r.steps)) : askedOf(own.run, own.steps);
  const done = own === undefined ? 0 : asked.filter((s) => own.run.answers[s.id] !== undefined).length;
  const over = x.run === undefined ? t.state === 'next' : x.run.run.done !== undefined;
  const by = t.slot?.by !== undefined ? `, by ${clock(t.slot.by)}` : '';
  const says = over
    ? x.run !== undefined
      ? `Everything is done for ${x.run.run.for ?? dayWords(x.run.run.day, o.now.day)}.`
      : `It is done${t.next !== undefined ? `, and comes round again ${dayWords(t.next, o.now.day) === 'tomorrow' ? 'tomorrow' : `on ${dayWords(t.next, o.now.day)}`}` : ''}.`
    : x.run !== undefined
      ? `For ${x.run.run.for ?? dayWords(x.run.run.day, o.now.day)}`
      : t.state === 'late'
        ? `Left on ${dayWords(t.slot!.day, o.now.day)}. It can still be done.`
        : t.state === 'due'
          ? `For ${dayWords(t.slot!.day, o.now.day)}${by}`
          : t.state === 'each'
            ? whenWords(o.r.when)
            : 'Whenever it is needed';
  const body = [
    top(o, own, undefined, over),
    `<h1>${esc(o.r.name)}</h1><p class="hint">${esc(says)}${over ? '' : ` · ${done > 0 ? `${done} of ${asked.length} done` : plural(asked.length, 'step')}`}</p>`,
    x.problem !== undefined ? `<p class="box" role="alert">${esc(x.problem)}</p>` : '',
    over
      ? ''
      : form(
          `<input type="hidden" name="do" value="begin">${
            t.state === 'each' && x.run === undefined
              ? '<label class="lab" for="of">Whom or what is it for?</label><input type="text" id="of" name="for" maxlength="60" autocomplete="off" required>'
              : ''
          }<label class="lab" for="name">Your name</label><input type="text" id="name" name="name" maxlength="60" autocomplete="name" required><button class="go">${done > 0 ? 'Go on' : 'Begin'}</button>`,
          '?',
        ),
    o.r.needs !== undefined && !over ? `<p class="note"><b>Have at hand:</b> ${esc(o.r.needs)}</p>` : '',
    cameOf(recent(o.r, at), o.now.day),
    foot(o),
  ].join('');
  return { title: `${o.r.name} – ${o.sender}`, body, css: CSS };
}
const PHOTO =
  '<svg width="44" height="44" viewBox="0 0 44 44" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M7 14h7l3-4h10l3 4h7a2 2 0 0 1 2 2v17a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><circle cx="22" cy="24" r="6.5"/></svg>';
function field(s: Step, value: string, was: Answer | undefined): string {
  const v = esc(value);
  switch (s.kind) {
    case 'tick':
      return `<button class="big" name="v" value="1">${TICK}Done</button>`;
    case 'number':
      return `<div class="with"><input type="text" inputmode="${s.min !== undefined && s.min < 0 ? 'text' : 'decimal'}" name="v" aria-label="${esc(s.text)}${s.unit !== undefined ? ` in ${esc(s.unit)}` : ''}" maxlength="24" value="${v}" autocomplete="off" required>${s.unit !== undefined ? `<span aria-hidden="true">${esc(s.unit)}</span>` : ''}</div><button class="go">Next</button>`;
    case 'photo':
      return `${was?.files !== undefined ? '<p class="thumb">There is a photo already. A new one takes its place.</p>' : ''}<label class="drop">${PHOTO}<b>Take a photo or choose one</b><input type="file" name="file" accept="image/*" multiple required></label><button class="go">Send it</button>`;
    case 'words':
      return `<textarea name="v" rows="4" maxlength="1000" aria-label="${esc(s.text)}" required>${v}</textarea><button class="go">Next</button><button class="quiet go" name="none" value="1" formnovalidate>Nothing to say</button>`;
    default: {
      const all = s.kind === 'yes_no' ? ['Yes', 'No'] : (s.choices ?? []);
      return `<div class="pick">${all.map((c) => `<button name="v" value="${esc(c)}"${c === value ? ' class="was"' : ''}>${esc(c)}</button>`).join('')}</div>`;
    }
  }
}
export function stepPage(o: At, s: Step, at: Date, x: { readonly problem?: string; readonly said?: string } = {}): PageOut {
  const asked = askedOf(o.run, o.steps);
  const i = asked.findIndex((y) => y.id === s.id);
  const was = o.run.answers[s.id];
  const here = link(o.run.id, o.hand, { at: s.id });
  const limit = s.kind === 'number' ? limitWords(s) : '';
  const body = [
    top(o, o, s.id),
    s.part !== undefined ? `<p class="part">${esc(s.part)}</p>` : '',
    `<h1>${esc(s.text)}</h1>`,
    limit !== '' ? `<p class="hint">Should be ${esc(limit)}</p>${zoneSvg(s)}` : '',
    s.note !== undefined ? `<p class="note">${esc(s.note)}</p>` : '',
    was !== undefined && x.problem === undefined ? `<p class="note">You have: ${esc(answerShown(s, was).says)}</p>` : '',
    x.problem !== undefined ? `<p class="box" role="alert">${esc(x.problem)}.</p>` : '',
    form(field(s, x.said ?? was?.value ?? '', was), here),
    cameOf(recent(o.r, at, s.id), o.now.day, false),
    `<nav class="else" aria-label="Something else">${i > 0 ? `<a href="${link(o.run.id, o.hand, { at: asked[i - 1]!.id })}">Back</a>` : ''}<a href="${link(o.run.id, o.hand, { at: s.id, do: 'not' })}">Not today, because…</a><a href="${link(o.run.id, o.hand, { do: 'all' })}">All steps</a></nav>`,
    foot(o),
  ].join('');
  return { title: `${s.text} – ${o.r.name}`, body, css: CSS };
}
/** It is not as it should be: once more, or what was done about it. */
export function oddPage(o: At, s: Step, value: string, why: string): PageOut {
  const n = Number(value);
  const body = [
    top(o, o, s.id),
    `<p class="part">${esc(s.text)}</p><h1>${esc(s.kind === 'number' ? withUnit(value, s.unit) : cap(value))}</h1>`,
    s.kind === 'number' && Number.isFinite(n) ? zoneSvg(s, n) : '',
    `<p class="box" role="alert">${esc(s.kind === 'number' ? `${why}.` : 'That is worth a look.')}${s.otherwise !== undefined ? ` ${esc(cap(s.otherwise))}.` : ''}</p>`,
    form(
      `<input type="hidden" name="do" value="odd"><input type="hidden" name="v" value="${esc(value)}"><label class="lab" for="n">What did you do about it, or who should know?</label><textarea id="n" name="n" rows="3" maxlength="400"></textarea><button class="go">It is so</button>`,
      link(o.run.id, o.hand, { at: s.id }),
    ),
    `<a class="b quiet go" href="${link(o.run.id, o.hand, { at: s.id })}">Look once more</a>`,
    foot(o),
  ].join('');
  return { title: `${s.text} – ${o.r.name}`, body, css: CSS };
}
export function whyPage(o: At, s: Step): PageOut {
  const body = [
    top(o, o, s.id),
    `<p class="part">${esc(s.text)}</p><h1>Why not today?</h1><p class="hint">That is a proper answer. A few words help to make the list better.</p>`,
    form(
      `<input type="hidden" name="do" value="skip"><textarea name="v" rows="3" maxlength="300" aria-label="Why not today" required></textarea><button class="go">Next</button><button class="quiet go" name="none" value="1" formnovalidate>No reason</button>`,
      link(o.run.id, o.hand, { at: s.id }),
    ),
    `<nav class="else"><a href="${link(o.run.id, o.hand, { at: s.id })}">Back</a></nav>`,
    foot(o),
  ].join('');
  return { title: `Not today – ${o.r.name}`, body, css: CSS };
}
const dot = (a: Answer | undefined): string =>
  `<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">${
    a === undefined
      ? '<circle class="dot" cx="12" cy="12" r="9.5"/>'
      : a.skipped !== undefined
        ? '<circle class="no" cx="12" cy="12" r="10.5"/><path class="m" d="M7.5 12h9"/>'
        : a.odd === true
          ? '<circle class="odd" cx="12" cy="12" r="10.5"/><path class="m" d="M12 6.8v6.2M12 16.8v.1"/>'
          : '<circle class="on" cx="12" cy="12" r="10.5"/><path class="m" d="M7.4 12.6l3.1 3.1 6.2-7"/>'
  }</svg>`;
const listOf = (o: At): string => {
  let part = '';
  return `<ul class="all">${askedOf(o.run, o.steps)
    .map((s) => {
      const a = o.run.answers[s.id];
      const head = s.part !== undefined && s.part !== part ? `<small>${esc(s.part)}</small>` : '';
      part = s.part ?? part;
      return `<li><a href="${link(o.run.id, o.hand, { at: s.id })}">${dot(a)}<span>${head}${esc(s.text)}<small>${esc(a === undefined ? asksWords(s) : answerShown(s, a).says)}</small></span></a></li>`;
    })
    .join('')}</ul>`;
};
export function allPage(o: At): PageOut {
  return {
    title: `All steps – ${o.r.name}`,
    body: `${top(o, o)}<h1>All steps</h1>${listOf(o)}<a class="b go" href="${link(o.run.id, o.hand)}">Go on</a>${foot(o)}`,
    css: CSS,
  };
}
export function endPage(o: At, told: boolean): PageOut {
  const asked = askedOf(o.run, o.steps);
  const l = asked.map((s) => o.run.answers[s.id]);
  const odd = l.filter((a) => a?.odd === true).length;
  const body = [
    `<div class="end">${ringSvg(
      asked.map(() => 1 as const),
      132,
      true,
    )}<h1>${esc(o.run.for !== undefined ? `All done for ${o.run.for}` : 'All done. Thank you!')}</h1><p class="hint">${esc(odd > 0 ? `${o.sender} sees what you noticed, and you see here what comes of it.` : `${o.sender} sees that it was done.`)}</p></div>`,
    // the list asked already
    asked.some((x) => x.kind === 'words' && TELLS.test(x.text))
      ? ''
      : told
        ? '<p class="have">Passed on. The answer stands here next time.</p>'
        : form(
            '<input type="hidden" name="do" value="tell"><label class="lab" for="t">Anything the others should know?</label><textarea id="t" name="v" rows="2" maxlength="600" required></textarea><button class="go quiet">Pass it on</button>',
            link(o.run.id, o.hand),
          ),
    listOf(o),
    foot(o),
  ].join('');
  return { title: `Done – ${o.r.name}`, body, css: CSS };
}
